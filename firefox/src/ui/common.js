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
