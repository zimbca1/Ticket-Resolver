// Chamada à API do Gemini (generateContent) e preparo das imagens.

const API = 'https://generativelanguage.googleapis.com/v1beta';

// Remove campos vazios e a lista de imagens; o resto vai como JSON minificado.
export function buildPayload(data) {
  const prune = (v) => {
    if (Array.isArray(v)) {
      const a = v.map(prune).filter((x) => x !== undefined);
      return a.length ? a : undefined;
    }
    if (v && typeof v === 'object') {
      const o = {};
      for (const [k, val] of Object.entries(v)) {
        const p = prune(val);
        if (p !== undefined) o[k] = p;
      }
      return Object.keys(o).length ? o : undefined;
    }
    if (v === null || v === '' || v === undefined) return undefined;
    return v;
  };
  const { ticket, pessoas, acoes } = data;
  return JSON.stringify(prune({ ticket, pessoas, acoes }) || {});
}

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

// Baixa, reduz e converte para JPEG. Devolve { mime, data } em base64.
export async function loadImage(url, { maxSide, quality }) {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  if (!blob.type.startsWith('image/')) throw new Error(`tipo ${blob.type || 'desconhecido'}`);
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
  g.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const out = await canvas.convertToBlob({ type: 'image/jpeg', quality });
  return { mime: 'image/jpeg', data: toBase64(await out.arrayBuffer()), width: w, height: h, bytes: out.size };
}

// Erro da API com a informação de que vale tentar de novo (sobrecarga, cota, instabilidade).
export class GeminiError extends Error {
  constructor(message, { status = 0, retriable = false, timeout = false, retryAfter = 0 } = {}) {
    super(message);
    this.status = status;
    this.retriable = retriable;
    this.timeout = timeout;
    this.retryAfter = retryAfter;
  }
}

const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);
const RETRY_TEXT = /overload|high demand|unavailable|try again|resource.?exhausted|capacity|rate limit/i;

function parseRetryDelay(json) {
  const info = (json?.error?.details || []).find((d) => String(d['@type'] || '').includes('RetryInfo'));
  const m = String(info?.retryDelay || '').match(/([\d.]+)s/);
  return m ? Number(m[1]) : 0;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function parseModelList(text) {
  return String(text || '').split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
}

// Tenta o modelo principal com repetições e espera crescente; se continuar
// sobrecarregado, passa para os modelos reserva, na ordem.
export async function generateWithRetry(args, { onWait, onAttempt } = {}) {
  const { settings } = args;
  const models = [settings.model, ...parseModelList(settings.fallbackModels)]
    .filter((m, i, arr) => m && arr.indexOf(m) === i);
  const retries = Math.max(0, Math.min(5, Number(settings.retries ?? 2)));
  const backoff = [4, 10, 20, 30, 30];
  let last;

  for (let mi = 0; mi < models.length; mi++) {
    const model = models[mi];
    for (let attempt = 0; attempt <= retries; attempt++) {
      await onAttempt?.({ model, fallback: mi > 0, attempt });
      try {
        const result = await generate({ ...args, settings: { ...settings, model } });
        return { ...result, model, fallback: mi > 0 };
      } catch (e) {
        last = e;
        if (!(e instanceof GeminiError) || !e.retriable) throw e;
        if (e.timeout || attempt === retries) break;
        const secs = Math.min(30, Math.max(e.retryAfter || 0, backoff[attempt]));
        await onWait?.({ model, attempt: attempt + 1, of: retries, secs, reason: e.message });
        await sleep(secs * 1000);
      }
    }
  }
  const tried = models.join(', ');
  throw new GeminiError(`${last?.message || 'Falha no Gemini.'} (modelos tentados: ${tried})`, { status: last?.status });
}

export async function generate({ settings, preset, payload, images }) {
  if (!settings.apiKey) throw new Error('Informe a chave da API do Gemini nas configurações.');

  const parts = [{ text: preset.prompt }, { text: `CHAMADO:${payload}` }];
  for (const img of images) {
    parts.push({ text: `[${img.id}]` });
    parts.push({ inline_data: { mime_type: img.mime, data: img.data } });
  }

  const system = [settings.baseInstruction, settings.guideline].filter(Boolean).join('\n\n');
  const generationConfig = { temperature: Number(settings.temperature) };
  if (settings.mediaResolution) generationConfig.mediaResolution = settings.mediaResolution;
  const budget = Number(settings.thinkingBudget);
  if (Number.isFinite(budget) && budget >= 0) generationConfig.thinkingConfig = { thinkingBudget: budget };

  const body = {
    system_instruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts }],
    generationConfig
  };

  const timeoutSec = Number(settings.timeoutSec) || 180;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutSec * 1000);
  let res;
  let json;
  try {
    res = await fetch(`${API}/models/${encodeURIComponent(settings.model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': settings.apiKey },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
    json = await res.json().catch(() => ({}));
  } catch (e) {
    if (e.name === 'AbortError') {
      throw new GeminiError(`O Gemini (${settings.model}) não respondeu em ${timeoutSec} s.`, { retriable: true, timeout: true });
    }
    throw new GeminiError(`Falha de rede ao chamar o Gemini: ${e.message}`, { retriable: true });
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    const msg = json?.error?.message || `Gemini respondeu HTTP ${res.status}`;
    const retriable = RETRY_STATUS.has(res.status) || RETRY_TEXT.test(msg);
    throw new GeminiError(msg, { status: res.status, retriable, retryAfter: parseRetryDelay(json) });
  }

  const cand = json.candidates?.[0];
  const text = (cand?.content?.parts || [])
    .filter((p) => p.text && !p.thought)
    .map((p) => p.text)
    .join('')
    .trim();
  if (!text) {
    const reason = cand?.finishReason || json.promptFeedback?.blockReason || 'sem texto';
    throw new Error(`Resposta vazia (${reason}).`);
  }
  const u = json.usageMetadata || {};
  return {
    text,
    usage: {
      input: u.promptTokenCount || 0,
      output: u.candidatesTokenCount || 0,
      thinking: u.thoughtsTokenCount || 0,
      total: u.totalTokenCount || 0
    }
  };
}

export async function listModels(apiKey) {
  const res = await fetch(`${API}/models?pageSize=200`, { headers: { 'x-goog-api-key': apiKey } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error?.message || `HTTP ${res.status}`);
  return (json.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''))
    .filter((n) => n.startsWith('gemini'))
    .sort();
}
