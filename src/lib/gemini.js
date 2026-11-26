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
    if (e.name === 'AbortError') throw new Error(`O Gemini não respondeu em ${timeoutSec} s. Tente de novo, reduza as imagens ou o orçamento de raciocínio.`);
    throw new Error(`Falha de rede ao chamar o Gemini: ${e.message}`);
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new Error(json?.error?.message || `Gemini respondeu HTTP ${res.status}`);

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
