import { ext as chrome } from '../lib/ext.js';
import { $, h, send, isMovidesk, trackJob, stepText, openFull, flash, usageLine, hasHosts, requestHosts, startClaude, openClaude, claudePanel } from './common.js';
import { getSettings, getPresets } from '../lib/store.js';
import { toHtml, estimateTokens } from '../lib/format.js';

let tab = null;
let selected = null;
let job = null;
let presets = [];

const show = (el, on = true) => el.classList.toggle('hidden', !on);

function renderPresets() {
  const box = $('#presets');
  box.replaceChildren(...presets.map((p) => h('button', {
    class: 'preset',
    'aria-pressed': String(p.id === selected),
    onclick: () => { selected = p.id; renderPresets(); }
  }, h('span', {}, p.name), h('span', { class: 'muted small' }, p.actionType === 'internal' ? 'interna' : p.actionType === 'public' ? 'pública' : ''))));
}

function renderJob() {
  const running = job?.status === 'running';
  show($('#status'), running);
  $('#status-text').textContent = stepText(job);
  $('#btn-run').disabled = running;
  show($('#error'), job?.status === 'error');
  $('#error').textContent = job?.error || '';
  const done = job?.status === 'done';
  show($('#result-area'), done);
  if (done && document.activeElement !== $('#result')) {
    $('#result').value = job.text;
    $('#usage').textContent = usageLine(job);
  }
}

async function init() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const settings = await getSettings();
  presets = await getPresets();
  selected = presets[0]?.id;

  $('#btn-full').onclick = () => openFull(tab && isMovidesk(tab.url) ? tab.id : null);
  $('#btn-settings').onclick = () => openFull(null, '#config');
  $('#link-key').onclick = (e) => { e.preventDefault(); openFull(null, '#config'); };

  const onTicket = tab && isMovidesk(tab.url);
  claudePanel($('#claude'), {
    autoCopy: true,
    tabId: onTicket ? tab.id : null,
    insert: (text, actionType) => send({ type: 'tr:insert', tabId: tab.id, html: toHtml(text), actionType })
  });

  if (!(await hasHosts())) {
    show($('#no-perm'));
    $('#btn-perm').onclick = () => requestHosts().then((ok) => { if (ok) location.reload(); });
    return;
  }
  if (!tab || !isMovidesk(tab.url)) { show($('#no-ticket')); return; }
  show($('#no-key'), !settings.apiKey);

  const res = await send({ type: 'tr:extract', tabId: tab.id });
  if (!res?.ok) {
    $('#no-ticket').textContent = res?.error || 'Não foi possível ler o ticket.';
    show($('#no-ticket'));
    return;
  }
  const { data, payload } = res;
  $('#t-number').textContent = data.ticket.numero ? `#${data.ticket.numero}` : '';
  $('#t-subject').textContent = data.ticket.assunto || '';
  const imgs = Math.min(data.imagens.length, Number(settings.maxImages));
  const est = estimateTokens(payload.length, imgs, Number(settings.maxImageSide));
  $('#t-stats').textContent = `${data.acoes.length} ações · ${data.imagens.length} imagens · ~${est.toLocaleString('pt-BR')} tokens de entrada`;
  show($('#ticket'));
  show($('#run-area'));
  renderPresets();

  const tracker = trackJob(tab.id, (j) => { job = j; renderJob(); });
  job = await tracker.ready;
  if (job?.presetId && presets.some((p) => p.id === job.presetId)) { selected = job.presetId; renderPresets(); }
  renderJob();

  $('#btn-run').onclick = async () => {
    if (!selected) return;
    tracker.setLocal({ status: 'running', step: 'Iniciando', presetId: selected, startedAt: Date.now() });
    await send({ type: 'tr:run', tabId: tab.id, presetId: selected });
  };

  $('#btn-claude').onclick = async () => {
    if (!selected) return;
    const btn = $('#btn-claude');
    btn.disabled = true;
    show($('#error'), false);
    try {
      const r = await startClaude(tab.id, selected);
      await openClaude(r.url);
    } catch (e) {
      $('#error').textContent = e.message;
      show($('#error'));
    } finally {
      btn.disabled = false;
    }
  };

  $('#btn-copy').onclick = async () => {
    await navigator.clipboard.writeText($('#result').value);
    flash($('#btn-copy'), 'Copiado');
  };

  $('#btn-insert').onclick = async () => {
    const preset = presets.find((p) => p.id === job?.presetId);
    const r = await send({ type: 'tr:insert', tabId: tab.id, html: toHtml($('#result').value), actionType: preset?.actionType || 'none' });
    if (r?.ok) flash($('#btn-insert'), 'Inserido');
    else { $('#error').textContent = r?.error || 'Falha ao inserir.'; show($('#error')); }
  };
}

init();
