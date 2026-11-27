// Preparo do envio manual para o claude.ai: texto para colar e prints agrupados em folhas.
// A extensão só monta o conteúdo e coloca na área de transferência; quem cola e envia é você.

export function buildClaudeText({ baseInstruction, prompt, payload, imageIds = [] }) {
  const lines = [baseInstruction, '', prompt, '', 'CHAMADO (JSON):', payload];
  if (imageIds.length) {
    lines.push('', `Prints: ${imageIds.join(', ')}. Estão nas imagens anexadas a esta mensagem, agrupados; cada print tem no topo a etiqueta com o mesmo nome citado no texto como [img:N].`);
  }
  return lines.join('\n');
}

async function loadBitmap(url) {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  if (!blob.type.startsWith('image/')) throw new Error(`tipo ${blob.type || 'desconhecido'}`);
  return createImageBitmap(blob);
}

const LABEL = 30;
const GAP = 10;

// Distribui as imagens em folhas de largura fixa, empilhadas, sem passar da altura máxima.
export function layoutSheets(sizes, { maxWidth, maxHeight }) {
  const width = Math.max(200, Math.min(maxWidth, Math.max(...sizes.map((s) => s.width), 200)));
  const sheets = [];
  let cur = null;
  sizes.forEach((s, i) => {
    let scale = Math.min(1, width / s.width);
    let h = Math.round(s.height * scale);
    if (h + LABEL > maxHeight) {
      scale *= (maxHeight - LABEL) / h;
      h = maxHeight - LABEL;
    }
    const item = { index: i, w: Math.max(1, Math.round(s.width * scale)), h: Math.max(1, h) };
    const need = (cur && cur.items.length ? GAP : 0) + LABEL + item.h;
    if (!cur || cur.height + need > maxHeight) {
      cur = { width, height: 0, items: [] };
      sheets.push(cur);
    }
    item.y = cur.height + (cur.items.length ? GAP : 0);
    cur.height = item.y + LABEL + item.h;
    cur.items.push(item);
  });
  return sheets;
}

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// imagens: [{ id, url }]. Devolve { parts: [base64 JPEG], ids, skipped }.
export async function buildSheets(imagens, { maxWidth, maxHeight, quality = 0.85, onProgress } = {}) {
  const loaded = [];
  const skipped = [];
  for (let i = 0; i < imagens.length; i++) {
    await onProgress?.(`Baixando prints ${i + 1}/${imagens.length}`);
    try {
      loaded.push({ id: imagens[i].id, bmp: await loadBitmap(imagens[i].url) });
    } catch (e) {
      skipped.push(`${imagens[i].id}: ${e.message}`);
    }
  }
  if (!loaded.length) return { parts: [], ids: [], skipped };

  const layout = layoutSheets(loaded.map((l) => ({ width: l.bmp.width, height: l.bmp.height })), { maxWidth, maxHeight });
  const parts = [];
  for (let si = 0; si < layout.length; si++) {
    await onProgress?.(`Montando imagem ${si + 1}/${layout.length}`);
    const sheet = layout[si];
    const canvas = new OffscreenCanvas(sheet.width, sheet.height);
    const g = canvas.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, sheet.width, sheet.height);
    for (const it of sheet.items) {
      const { id, bmp } = loaded[it.index];
      g.fillStyle = '#1f1f1f';
      g.fillRect(0, it.y, sheet.width, LABEL);
      g.fillStyle = '#ffffff';
      g.font = 'bold 18px sans-serif';
      g.textBaseline = 'middle';
      g.fillText(id, 10, it.y + LABEL / 2);
      g.drawImage(bmp, 0, it.y + LABEL, it.w, it.h);
    }
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    parts.push(toBase64(await blob.arrayBuffer()));
  }
  loaded.forEach((l) => l.bmp.close());
  return { parts, ids: loaded.map((l) => l.id), skipped };
}
