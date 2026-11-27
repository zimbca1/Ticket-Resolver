import { ext as chrome } from '../lib/ext.js';
import { $, $$, h, send, movideskTabs, trackJob, stepText, flash, usageLine, hasHosts, requestHosts, startClaude, openClaude, claudePanel } from './common.js';
import {
  getSettings, saveSettings, getPresets, savePresets, getHistory, clearHistory, newId, DEFAULT_PRESETS, PRESET_VARIABLES, BASE_INSTRUCTION
} from '../lib/store.js';
import { toHtml, estimateTokens } from '../lib/format.js';

const show = (el, on = true) => el.classList.toggle('hidden', !on);
const params = new URLSearchParams(location.search);

/* ---------- navegação ---------- */

function route() {
  const view = (location.hash || '#analise').slice(1);
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${view}`));
  $$('nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === view));
  if (view === 'historico') renderHistory();
  if (view === 'presets') renderPresetList();
}
window.addEventListener('hashchange', route);

/* ---------- análise ---------- */

let tabId = Number(params.get('tab')) || null;
let presets = [];
let selected = null;
let job = null;
let tracker = null;
let panel = null;

function renderRunPresets() {
  $('#a-presets').replaceChildren(...presets.map((p) => h('button', {
    class: 'preset',
    'aria-pressed': String(p.id === selected),
    onclick: () => { selected = p.id; renderRunPresets(); }
  }, h('span', {}, p.name), h('span', { class: 'muted small' }, p.images === false ? 'sem imagens' : ''))));
}

function renderJob() {
  const running = job?.status === 'running';
  show($('#a-status'), running);
  $('#a-status-text').textContent = stepText(job);
  $('#btn-run').disabled = running || !tabId;
  $('#btn-claude').disabled = !tabId;
  show($('#a-error'), job?.status === 'error');
  $('#a-error').textContent = job?.error || '';
  const done = job?.status === 'done';
  show($('#a-result-card'), done);
  if (done && document.activeElement !== $('#a-result')) {
    $('#a-result').value = job.text;
    $('#a-usage').textContent = usageLine(job);
    const skipped = job.skipped || [];
    $('#a-skipped').textContent = skipped.length ? `Imagens não enviadas: ${skipped.join('; ')}` : '';
    show($('#a-skipped'), skipped.length > 0);
  }
}

async function fillTabSelect() {
  const tabs = await movideskTabs();
  const sel = $('#tab-select');
  sel.replaceChildren(...tabs.map((t) => h('option', { value: t.id }, t.title || t.url)));
  if (!tabs.length) {
    sel.append(h('option', { value: '' }, 'Nenhuma aba do Movidesk aberta'));
    tabId = null;
  } else if (!tabId || !tabs.some((t) => t.id === tabId)) {
    tabId = tabs[0].id;
  }
  if (tabId) sel.value = String(tabId);
}

async function loadTicket() {
  const settings = await getSettings();
  show($('#a-empty'), false);
  const allowed = await hasHosts();
  show($('#a-perm'), !allowed);
  show($('#a-body'), allowed);
  if (!allowed) return;
  if (!tabId) {
    $('#a-empty').textContent = 'Abra um ticket do Movidesk em outra aba e clique em "Ler novamente".';
    show($('#a-empty'));
    show($('#a-body'), false);
    return;
  }
  const res = await send({ type: 'tr:extract', tabId });
  if (!res?.ok) {
    $('#a-empty').textContent = res?.error || 'Não foi possível ler o ticket.';
    show($('#a-empty'));
    show($('#a-body'), false);
    return;
  }
  const { data, payload } = res;
  $('#a-title').textContent = `#${data.ticket.numero || '?'} ${data.ticket.assunto || ''}`;
  const imgs = Math.min(data.imagens.length, Number(settings.maxImages));
  const est = estimateTokens(payload.length, imgs, Number(settings.maxImageSide));
  $('#a-stats').textContent = `${data.acoes.length} ações · ${data.imagens.length} imagens · ${payload.length.toLocaleString('pt-BR')} caracteres · ~${est.toLocaleString('pt-BR')} tokens de entrada`;

  $('#a-fields').replaceChildren(...Object.entries(data.ticket.campos).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));

  $('#a-actions').replaceChildren(...data.acoes.map((a) => h('div', { class: `action ${a.tipo}` },
    h('div', { class: 'meta' }, `${a.n ?? ''} · ${a.tipo} · ${a.autor || ''} · ${a.data || ''}`),
    h('div', { class: 'body' }, a.texto || ''),
    a.anexos ? h('div', { class: 'meta' }, `Anexos: ${a.anexos.join(', ')}`) : null
  )));

  show($('#a-images-card'), data.imagens.length > 0);
  $('#a-images').replaceChildren(...data.imagens.map((img) => h('figure', {},
    h('a', { href: img.url, target: '_blank' }, h('img', { src: img.url, alt: img.alt || img.id, loading: 'lazy' })),
    h('figcaption', {}, img.alt ? `${img.id} · ${img.alt}` : img.id)
  )));

  $('#a-payload').textContent = payload;

  panel?.stop();
  panel = claudePanel($('#a-claude'), {
    tabId,
    insert: (text, actionType) => send({ type: 'tr:insert', tabId, html: toHtml(text), actionType })
  });

  tracker?.stop();
  tracker = trackJob(tabId, (j) => { job = j; renderJob(); });
  job = await tracker.ready;
  renderJob();
}

function initAnalysis() {
  $('#btn-perm').onclick = () => requestHosts().then((ok) => { if (ok) loadTicket(); });
  $('#tab-select').onchange = (e) => { tabId = Number(e.target.value) || null; loadTicket(); };
  $('#btn-reload').onclick = async () => { await fillTabSelect(); loadTicket(); };
  $('#btn-run').onclick = async () => {
    if (!tabId || !selected) return;
    tracker?.setLocal({ status: 'running', step: 'Iniciando', presetId: selected, startedAt: Date.now() });
    await send({ type: 'tr:run', tabId, presetId: selected });
  };
  $('#btn-claude').onclick = async () => {
    if (!tabId || !selected) return;
    const btn = $('#btn-claude');
    btn.disabled = true;
    show($('#a-error'), false);
    try {
      const r = await startClaude(tabId, selected);
      await openClaude(r.url);
    } catch (e) {
      $('#a-error').textContent = e.message;
      show($('#a-error'));
    } finally {
      btn.disabled = false;
    }
  };
  $('#btn-copy').onclick = async () => {
    await navigator.clipboard.writeText($('#a-result').value);
    flash($('#btn-copy'), 'Copiado');
  };
  $('#btn-insert').onclick = async () => {
    const preset = presets.find((p) => p.id === job?.presetId);
    const r = await send({ type: 'tr:insert', tabId, html: toHtml($('#a-result').value), actionType: preset?.actionType || 'none' });
    if (r?.ok) flash($('#btn-insert'), 'Inserido');
    else { $('#a-error').textContent = r?.error || 'Falha ao inserir.'; show($('#a-error')); }
  };
}

/* ---------- presets ---------- */

let editing = null;

function renderPresetList() {
  $('#p-list').replaceChildren(...presets.map((p) => h('button', {
    class: p.id === editing ? 'active' : '',
    onclick: () => { editing = p.id; renderPresetList(); }
  }, p.name || '(sem nome)')));
  const p = presets.find((x) => x.id === editing);
  show($('#p-editor'), !!p);
  if (!p) return;
  $('#p-name').value = p.name;
  $('#p-action').value = p.actionType || 'none';
  $('#p-images').checked = p.images !== false;
  $('#p-prompt').value = p.prompt;
  $('#p-saved').textContent = '';
}

async function persistPresets(msg) {
  await savePresets(presets);
  renderPresetList();
  renderRunPresets();
  if (msg) $('#p-saved').textContent = msg;
}

function initPresets() {
  $('#p-vars').textContent = `Variáveis: ${Object.entries(PRESET_VARIABLES).map(([k, v]) => `${k} (${v})`).join(' · ')}. Um bloco "MODELO:" no fim da instrução faz a resposta seguir esse formato.`;
  $('#p-save').onclick = () => {
    const p = presets.find((x) => x.id === editing);
    if (!p) return;
    p.name = $('#p-name').value.trim() || 'Sem nome';
    p.actionType = $('#p-action').value;
    p.images = $('#p-images').checked;
    p.prompt = $('#p-prompt').value;
    persistPresets('Salvo');
  };
  $('#p-new').onclick = () => {
    const p = { id: newId(), name: 'Novo preset', actionType: 'internal', images: true, prompt: '' };
    presets.push(p);
    editing = p.id;
    persistPresets();
  };
  $('#p-duplicate').onclick = () => {
    const src = presets.find((x) => x.id === editing);
    if (!src) return;
    const p = { ...structuredClone(src), id: newId(), name: `${src.name} (cópia)` };
    presets.push(p);
    editing = p.id;
    persistPresets();
  };
  $('#p-delete').onclick = () => {
    const p = presets.find((x) => x.id === editing);
    if (!p || !confirm(`Excluir o preset "${p.name}"?`)) return;
    presets = presets.filter((x) => x.id !== editing);
    editing = presets[0]?.id || null;
    if (selected === p.id) selected = presets[0]?.id || null;
    persistPresets();
  };
  $('#p-reset').onclick = () => {
    if (!confirm('Substituir todos os presets pelos padrão?')) return;
    presets = structuredClone(DEFAULT_PRESETS);
    editing = presets[0].id;
    selected = presets[0].id;
    persistPresets();
  };
  $('#p-export').onclick = () => {
    const blob = new Blob([JSON.stringify(presets, null, 2)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: 'ticket-resolver-presets.json' });
    a.click();
    URL.revokeObjectURL(a.href);
  };
  $('#p-import').onclick = () => $('#p-file').click();
  $('#p-file').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const list = JSON.parse(await file.text());
      if (!Array.isArray(list)) throw new Error('formato inválido');
      const valid = list.filter((p) => p && p.name && typeof p.prompt === 'string')
        .map((p) => ({ id: p.id || newId(), name: p.name, prompt: p.prompt, actionType: p.actionType || 'internal', images: p.images !== false }));
      const ids = new Set(presets.map((p) => p.id));
      for (const p of valid) {
        if (ids.has(p.id)) presets = presets.map((x) => (x.id === p.id ? p : x));
        else presets.push(p);
      }
      editing = valid[0]?.id || editing;
      persistPresets(`${valid.length} importado(s)`);
    } catch (err) {
      alert(`Não foi possível importar: ${err.message}`);
    }
    e.target.value = '';
  };
}

/* ---------- configurações ---------- */

async function initConfig() {
  const s = await getSettings();
  $('#c-key').value = s.apiKey;
  $('#c-model').value = s.model;
  $('#c-side').value = s.maxImageSide;
  $('#c-quality').value = s.jpegQuality;
  $('#c-max').value = s.maxImages;
  $('#c-media').value = s.mediaResolution;
  $('#c-thinking').value = s.thinkingBudget;
  $('#c-temp').value = s.temperature;
  $('#c-timeout').value = s.timeoutSec;
  $('#c-fallback').value = s.fallbackModels;
  $('#c-retries').value = s.retries;
  $('#c-signature').checked = s.stripSignatures;
  $('#c-guideline').value = s.guideline;
  $('#c-claude-url').value = s.claudeUrl;
  $('#c-sheet').value = s.claudeSheetHeight;

  $('#c-copy-project').onclick = async () => {
    const text = [BASE_INSTRUCTION, $('#c-guideline').value.trim()].filter(Boolean).join('\n\n');
    await navigator.clipboard.writeText(text);
    flash($('#c-copy-project'), 'Copiado');
  };

  $('#c-save').onclick = async () => {
    await saveSettings({
      apiKey: $('#c-key').value.trim(),
      model: $('#c-model').value.trim() || 'gemini-2.5-flash',
      maxImageSide: Number($('#c-side').value) || 1280,
      jpegQuality: Math.min(1, Math.max(0.1, Number($('#c-quality').value) || 0.75)),
      maxImages: Math.max(0, Number($('#c-max').value) || 0),
      mediaResolution: $('#c-media').value,
      thinkingBudget: Number($('#c-thinking').value),
      temperature: Number($('#c-temp').value) || 0,
      timeoutSec: Math.min(600, Math.max(30, Number($('#c-timeout').value) || 180)),
      fallbackModels: $('#c-fallback').value.split(/[\s,;]+/).filter(Boolean).join(', '),
      retries: Math.min(5, Math.max(0, Math.round(Number($('#c-retries').value) || 0))),
      stripSignatures: $('#c-signature').checked,
      guideline: $('#c-guideline').value,
      claudeUrl: /^https:\/\/claude\.ai\//.test($('#c-claude-url').value.trim()) ? $('#c-claude-url').value.trim() : 'https://claude.ai/new',
      claudeSheetHeight: Math.min(8000, Math.max(800, Number($('#c-sheet').value) || 2400))
    });
    $('#c-saved').textContent = 'Salvo';
    setTimeout(() => { $('#c-saved').textContent = ''; }, 1600);
  };

  $('#c-load-models').onclick = async () => {
    const key = $('#c-key').value.trim();
    if (!key) { alert('Informe a chave primeiro.'); return; }
    const btn = $('#c-load-models');
    btn.disabled = true;
    const r = await send({ type: 'tr:models', apiKey: key });
    btn.disabled = false;
    if (!r?.ok) { alert(r?.error || 'Falha ao carregar modelos.'); return; }
    $('#c-models').replaceChildren(...r.models.map((m) => h('option', { value: m })));
    $('#c-models-hint').textContent = `Disponíveis para esta chave: ${r.models.join(', ')}`;
    flash(btn, `${r.models.length} modelos`);
  };
}

/* ---------- histórico ---------- */

async function renderHistory() {
  const list = await getHistory();
  const box = $('#h-list');
  if (!list.length) { box.replaceChildren(h('div', { class: 'muted' }, 'Nada por aqui ainda.')); return; }
  box.replaceChildren(...list.map((e) => {
    const pre = h('pre', { class: 'hidden' }, e.text);
    const copy = h('button', { class: 'ghost small', onclick: async (ev) => { ev.stopPropagation(); await navigator.clipboard.writeText(e.text); flash(copy, 'Copiado'); } }, 'Copiar');
    return h('div', { class: 'history-item' },
      h('div', { class: 'row between' },
        h('button', { class: 'ghost grow', style: 'text-align:left', onclick: () => pre.classList.toggle('hidden') },
          h('strong', {}, `#${e.ticket || '?'} `), e.subject || '',
          h('div', { class: 'muted small' }, `${e.preset} · ${new Date(e.date).toLocaleString('pt-BR')} · ${e.model || ''} · ${e.usage?.total?.toLocaleString('pt-BR') || 0} tokens`)),
        copy),
      pre);
  }));
}

/* ---------- início ---------- */

async function init() {
  presets = await getPresets();
  selected = presets[0]?.id || null;
  editing = selected;
  renderRunPresets();
  initAnalysis();
  initPresets();
  await initConfig();
  $('#h-clear').onclick = async () => {
    if (!confirm('Apagar todo o histórico?')) return;
    await clearHistory();
    renderHistory();
  };
  route();
  await fillTabSelect();
  await loadTicket();
}

init();
