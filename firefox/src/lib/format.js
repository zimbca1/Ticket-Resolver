// Conversões de texto: markdown simples -> HTML do editor do Movidesk.

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

export function toHtml(text) {
  const out = [];
  let list = null;
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };

  for (const raw of (text || '').split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      closeList();
      if (out.length && out[out.length - 1] !== '<p><br></p>') out.push('<p><br></p>');
      continue;
    }
    let m;
    if ((m = line.match(/^#{1,6}\s+(.*)$/))) {
      closeList();
      out.push(`<p><strong>${inline(m[1])}</strong></p>`);
    } else if ((m = line.match(/^\s*[-*]\s+\[( |x)\]\s+(.*)$/i))) {
      closeList();
      out.push(`<p>${m[1].trim() ? '☑' : '☐'} ${inline(m[2])}</p>`);
    } else if ((m = line.match(/^\s*[-*]\s+(.*)$/))) {
      if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul'; }
      out.push(`<li>${inline(m[1])}</li>`);
    } else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
      if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol'; }
      out.push(`<li>${inline(m[1])}</li>`);
    } else {
      closeList();
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  closeList();
  return out.join('');
}

// Estimativa grosseira para mostrar antes de enviar (≈4 caracteres por token).
export function estimateTokens(chars, imageCount, maxSide) {
  const tilesPerImage = Math.max(1, Math.ceil(maxSide / 768)) ** 2;
  return Math.round(chars / 4) + imageCount * 258 * Math.min(tilesPerImage, 4);
}

export function fmtNumber(n) {
  return (n ?? 0).toLocaleString('pt-BR');
}
