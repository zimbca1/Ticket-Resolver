import { ext as chrome } from './lib/ext.js';
import { getSettings, getPresets, addHistory, applyVariables, BASE_INSTRUCTION } from './lib/store.js';
import { buildPayload, loadImage, generate, listModels } from './lib/gemini.js';

const jobKey = (tabId) => `job:${tabId}`;

async function setJob(tabId, patch) {
  const key = jobKey(tabId);
  const cur = (await chrome.storage.session.get(key))[key] || {};
  await chrome.storage.session.set({ [key]: { ...cur, ...patch, updatedAt: Date.now() } });
}

// Garante que o content script está na aba (abas abertas antes da instalação).
async function sendToTab(tabId, msg) {
  try {
    return await chrome.tabs.sendMessage(tabId, msg);
  } catch {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['src/content/movidesk.js'] });
    return chrome.tabs.sendMessage(tabId, msg);
  }
}

async function extract(tabId) {
  const settings = await getSettings();
  const data = await sendToTab(tabId, { type: 'tr:extract', options: { stripSignatures: settings.stripSignatures } });
  if (!data?.ok) throw new Error(data?.error || 'Não foi possível ler o ticket.');
  return data;
}

async function run(tabId, presetId) {
  const settings = await getSettings();
  const presets = await getPresets();
  const preset = presets.find((p) => p.id === presetId);
  if (!preset) throw new Error('Preset não encontrado.');

  await chrome.storage.session.set({
    [jobKey(tabId)]: { status: 'running', step: 'Lendo o ticket', presetId, presetName: preset.name, startedAt: Date.now() }
  });

  try {
    const data = await extract(tabId);
    const payload = buildPayload(data);

    const images = [];
    const skipped = [];
    if (preset.images !== false) {
      const list = data.imagens.slice(0, Number(settings.maxImages) || 0);
      for (let i = 0; i < list.length; i++) {
        await setJob(tabId, { step: `Preparando imagens ${i + 1}/${list.length}` });
        try {
          const img = await loadImage(list[i].url, { maxSide: Number(settings.maxImageSide), quality: Number(settings.jpegQuality) });
          images.push({ id: list[i].id, ...img });
        } catch (e) {
          skipped.push(`${list[i].id}: ${e.message}`);
        }
      }
      if (data.imagens.length > list.length) skipped.push(`${data.imagens.length - list.length} imagem(ns) acima do limite`);
    }

    await setJob(tabId, { step: 'Aguardando o Gemini' });
    const result = await generate({
      settings: { ...settings, baseInstruction: BASE_INSTRUCTION },
      preset: { ...preset, prompt: applyVariables(preset.prompt, { ticket: data.ticket.numero }) },
      payload,
      images
    });

    const done = {
      status: 'done',
      step: '',
      ticket: data.ticket.numero,
      subject: data.ticket.assunto,
      text: result.text,
      usage: result.usage,
      sent: { chars: payload.length, images: images.length, imageBytes: images.reduce((s, i) => s + i.bytes, 0) },
      skipped,
      actionType: preset.actionType,
      finishedAt: Date.now()
    };
    await setJob(tabId, done);
    await addHistory({
      ticket: done.ticket,
      subject: done.subject,
      preset: preset.name,
      text: done.text,
      usage: done.usage,
      model: settings.model,
      date: done.finishedAt
    });
    return done;
  } catch (e) {
    await setJob(tabId, { status: 'error', step: '', error: e.message });
    throw e;
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  const handle = async () => {
    switch (msg?.type) {
      case 'tr:extract': {
        const data = await extract(msg.tabId);
        return { ok: true, data, payload: buildPayload(data) };
      }
      case 'tr:run':
        run(msg.tabId, msg.presetId).catch(() => {});
        return { ok: true };
      case 'tr:insert':
        return sendToTab(msg.tabId, { type: 'tr:insert', html: msg.html, actionType: msg.actionType });
      case 'tr:models':
        return { ok: true, models: await listModels(msg.apiKey) };
      default:
        return { ok: false, error: 'Mensagem desconhecida.' };
    }
  };
  handle().then(reply, (e) => reply({ ok: false, error: e.message }));
  return true;
});
