import { ext as chrome } from '../lib/ext.js';
// Funções compartilhadas entre o popup e a página completa.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const send = (msg) => chrome.runtime.sendMessage(msg);

// No Firefox o acesso aos sites pode não vir concedido na instalação.
const HOSTS = chrome.runtime.getManifest().host_permissions || [];
export const hasHosts = () => chrome.permissions.contains({ origins: HOSTS });
// Precisa ser chamada direto no clique, sem await antes.
export const requestHosts = () => chrome.permissions.request({ origins: HOSTS });

export const isMovidesk = (url) => /^https:\/\/[^/]+\.movidesk\.com\//.test(url || '');

export async function movideskTabs() {
  const tabs = await chrome.tabs.query({ url: 'https://*.movidesk.com/*' });
  return tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
}

export const jobKey = (tabId) => `job:${tabId}`;

export async function getJob(tabId) {
  const key = jobKey(tabId);
  return (await chrome.storage.session.get(key))[key] || null;
}

export function watchJob(tabId, cb) {
  const key = jobKey(tabId);
  const fn = (changes, area) => {
    if (area === 'session' && changes[key]) cb(changes[key].newValue || null);
  };
  chrome.storage.onChanged.addListener(fn);
  return () => chrome.storage.onChanged.removeListener(fn);
}

const STALE_MS = 25000;
const INTERRUPTED = 'A execução foi interrompida antes de terminar (o navegador encerrou o processo da extensão). Clique em Executar para tentar de novo.';

// Acompanha a execução de uma aba: status, tempo decorrido e execução que morreu no meio.
export function trackJob(tabId, cb) {
  const jk = jobKey(tabId);
  const bk = `beat:${tabId}`;
  let job = null;
  let beat = 0;

  const check = async () => {
    if (job?.status !== 'running') return;
    const last = Math.max(beat || 0, job.startedAt || 0);
    if (Date.now() - last > STALE_MS) {
      job = { ...job, status: 'error', step: '', error: INTERRUPTED };
      await chrome.storage.session.set({ [jk]: job });
    }
  };

  const onChange = (changes, area) => {
    if (area !== 'session') return;
    if (changes[jk]) job = changes[jk].newValue || null;
    if (changes[bk]) beat = changes[bk].newValue || 0;
    if (changes[jk]) cb(job);
  };
  chrome.storage.onChanged.addListener(onChange);

  const timer = setInterval(async () => {
    await check();
    if (job?.status === 'running' || job?.status === 'error') cb(job);
  }, 1000);

  const ready = chrome.storage.session.get([jk, bk]).then(async (r) => {
    job = r[jk] || null;
    beat = r[bk] || 0;
    await check();
    return job;
  });

  return {
    ready,
    setLocal(j) { job = j; beat = Date.now(); cb(job); },
    stop() { clearInterval(timer); chrome.storage.onChanged.removeListener(onChange); }
  };
}

export function stepText(job) {
  if (job?.status !== 'running') return '';
  const secs = job.startedAt ? Math.max(0, Math.round((Date.now() - job.startedAt) / 1000)) : 0;
  return `${job.step || 'Processando'} · ${secs} s`;
}

export function openFull(tabId, hash = '') {
  const url = chrome.runtime.getURL(`src/ui/app.html${tabId ? `?tab=${tabId}` : ''}${hash}`);
  return chrome.tabs.create({ url });
}

export function flash(el, text, ms = 1600) {
  const old = el.textContent;
  el.textContent = text;
  el.disabled = true;
  setTimeout(() => { el.textContent = old; el.disabled = false; }, ms);
}

export function usageLine(job) {
  if (!job?.usage) return '';
  const u = job.usage;
  const parts = [`entrada ${u.input.toLocaleString('pt-BR')}`, `saída ${u.output.toLocaleString('pt-BR')}`];
  if (u.thinking) parts.push(`raciocínio ${u.thinking.toLocaleString('pt-BR')}`);
  const model = job.model ? `${job.model}${job.fallback ? ' (reserva)' : ''} · ` : '';
  return `${model}${parts.join(' · ')} tokens`;
}

/* ---------- envio para o claude.ai (cópia manual em dois Ctrl+V) ---------- */

const CLAUDE_KEY = 'claude:sheets';
const CLAUDE_TTL = 60 * 60 * 1000;
const CLAUDE_STALE = 60 * 1000;

// Prepara o texto, copia e abre o claude.ai. Os prints ficam prontos em seguida.
export async function startClaude(tabId, presetId) {
  const r = await send({ type: 'tr:claude', tabId, presetId });
  if (!r?.ok) throw new Error(r?.error || 'Não foi possível preparar o envio.');
  await navigator.clipboard.writeText(r.text);
  return r;
}

export const openClaude = (url) => chrome.tabs.create({ url: url || 'https://claude.ai/new' });

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Coloca uma folha de prints na área de transferência como imagem.
export function copySheet(b64) {
  const bytes = b64ToBytes(b64);
  // Firefox: API própria, aceita JPEG direto.
  if (typeof chrome.clipboard?.setImageData === 'function') return chrome.clipboard.setImageData(bytes.buffer, 'jpeg');
  // Chrome: só PNG; a conversão vai como promessa para a escrita acontecer ainda no clique.
  const png = createImageBitmap(new Blob([bytes], { type: 'image/jpeg' })).then((bmp) => {
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    c.getContext('2d').drawImage(bmp, 0, 0);
    bmp.close();
    return c.convertToBlob({ type: 'image/png' });
  });
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
}

// Painel com o passo dos prints e o campo para colar a resposta do Claude.
// autoCopy: copia o próximo print ao abrir (popup). tabId: aba do Movidesk em foco.
export function claudePanel(box, { autoCopy = false, tabId = null, insert } = {}) {
  let state = null;
  let tried = false;
  let note = '';
  const answer = h('textarea', { class: 'result', rows: 6, spellcheck: 'false', placeholder: 'Cole aqui a resposta do Claude' });

  const save = (patch) => chrome.storage.session.set({ [CLAUDE_KEY]: { ...state, ...patch, updatedAt: Date.now() } });

  const copy = async (i) => {
    try {
      await copySheet(state.parts[i]);
      note = '';
      await save({ copied: i });
    } catch (e) {
      note = `Não deu para copiar a imagem (${e.message}). Tente pelo botão.`;
      render();
    }
  };

  const render = () => {
    const live = state && Date.now() - (state.createdAt || 0) < CLAUDE_TTL;
    box.classList.toggle('hidden', !live);
    if (!live) { box.replaceChildren(); return; }
    let status = state.status;
    if (status === 'building' && Date.now() - (state.updatedAt || 0) > CLAUDE_STALE) status = 'stale';

    const total = state.parts?.length || 0;
    const next = (state.copied ?? -1) + 1;
    const rows = [h('div', { class: 'row between' },
      h('strong', {}, `Claude · #${state.ticket || '?'} · ${state.presetName || ''}`),
      h('button', { class: 'ghost small', onclick: () => chrome.storage.session.remove(CLAUDE_KEY) }, 'Descartar'))];

    if (status === 'none') rows.push(h('div', { class: 'small muted' }, 'Sem prints. Cole o texto no Claude e envie.'));
    if (status === 'building') rows.push(h('div', { class: 'row small muted' }, h('span', { class: 'spinner' }), h('span', {}, state.step || 'Preparando os prints')));
    if (status === 'stale') rows.push(h('div', { class: 'small error' }, 'A montagem dos prints foi interrompida. Clique em "Enviar para o Claude" de novo.'));
    if (status === 'error') rows.push(h('div', { class: 'small error' }, state.error || 'Falha ao montar os prints.'));
    if (status === 'ready') {
      const done = next >= total;
      rows.push(h('div', { class: 'small' }, next === 0
        ? `1. Cole o texto no Claude (Ctrl+V). 2. Copie os prints (${total} ${total > 1 ? 'imagens' : 'imagem'}).`
        : done
          ? `Imagem ${total}/${total} copiada. Clique no campo do Claude, Ctrl+V e envie.`
          : `Imagem ${next}/${total} copiada. Cole no Claude (Ctrl+V) e copie a próxima.`));
      rows.push(h('div', { class: 'row end' },
        next > 0 ? h('button', { onclick: () => copy(next - 1) }, 'Copiar de novo') : null,
        !done ? h('button', { class: 'primary', onclick: () => copy(next) }, `Copiar imagem ${next + 1}/${total}`) : null));
      if (state.skipped?.length) rows.push(h('div', { class: 'small muted' }, `Não baixados: ${state.skipped.join('; ')}`));
    }
    if (note) rows.push(h('div', { class: 'small error' }, note));
    if (insert && tabId && tabId === state.tabId) {
      const btn = h('button', { class: 'primary', onclick: async () => {
        if (!answer.value.trim()) return;
        const r = await insert(answer.value, state.actionType || 'none');
        if (r?.ok) flash(btn, 'Inserido');
        else { note = r?.error || 'Falha ao inserir.'; render(); }
      } }, 'Inserir no chamado');
      rows.push(answer, h('div', { class: 'row end' }, btn));
    }
    box.replaceChildren(...rows);

    if (autoCopy && !tried && status === 'ready' && next < total && document.hasFocus()) {
      tried = true;
      copy(next);
    }
  };

  const onChange = (changes, area) => {
    if (area === 'session' && changes[CLAUDE_KEY]) { state = changes[CLAUDE_KEY].newValue || null; render(); }
  };
  chrome.storage.onChanged.addListener(onChange);
  const timer = setInterval(() => { if (state?.status === 'building') render(); }, 5000);
  chrome.storage.session.get(CLAUDE_KEY).then((r) => { state = r[CLAUDE_KEY] || null; render(); });
  return { stop() { clearInterval(timer); chrome.storage.onChanged.removeListener(onChange); } };
}
