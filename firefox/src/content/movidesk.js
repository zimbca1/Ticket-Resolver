// Lê o ticket aberto no Movidesk direto do DOM e insere texto no editor de ação.
// Roda como content script em *.movidesk.com.

(() => {
  if (window.__ticketResolverLoaded) return;
  window.__ticketResolverLoaded = true;

  const BLOCK_TAGS = new Set([
    'P', 'DIV', 'BR', 'LI', 'UL', 'OL', 'TR', 'TABLE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
    'BLOCKQUOTE', 'PRE', 'SECTION', 'ARTICLE', 'HR'
  ]);
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'BUTTON', 'INPUT', 'TEXTAREA', 'SELECT']);
  const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp)$/i;
  const SIGNOFF = /^(atenciosamente|att\.?|cordialmente|abraços|grato|grata|obrigad[oa])[,.!]?$/i;
  const PLACEHOLDER = /^(-\s*)?(selecione|buscar|pesquisar|digite)\b.*?(\s*-)?$/i;
  const IGNORED_FIELDS = /^visualizar:?$/i;
  const CHAT_NOISE = /^(entrou na conversa|saiu da conversa|fuso horário:.*|conversa encerrada.*|chat (iniciado|finalizado|transferido).*)$/i;

  const clean = (s) => (s || '').replace(/ /g, ' ').replace(/[ \t]+/g, ' ').trim();
  const visible = (el) => !!el && (el.offsetParent !== null || el.getClientRects().length > 0);

  // Movidesk abre vários tickets em abas internas; pega a aba ativa.
  function findTicketRoot() {
    const panes = [...document.querySelectorAll('.tab-pane[class*="tab-pane-number-"]')];
    const active = panes.find((p) => p.classList.contains('active') && p.querySelector('.action-list'));
    if (active) return active;
    const shown = panes.find((p) => visible(p) && p.querySelector('.action-list'));
    if (shown) return shown;
    const list = [...document.querySelectorAll('.action-list')].find(visible);
    return list ? list.closest('form, .tab-pane') || document.body : null;
  }

  function stripSignature(text) {
    const lines = text.split('\n');
    const idx = lines.findIndex((l) => SIGNOFF.test(l.trim()));
    return idx > 0 ? lines.slice(0, idx).join('\n').trim() : text;
  }

  function isContentImage(img) {
    if (img.classList.contains('picture') || img.classList.contains('action-list-item-thumbnail')) return false;
    const src = img.getAttribute('data-src') || img.getAttribute('src') || '';
    if (!src || src.startsWith('data:image/svg') || /default-avatar/.test(src)) return false;
    const w = parseInt(img.getAttribute('width') || img.style.width || '0', 10);
    if (w && w < 40) return false;
    return true;
  }

  function absUrl(u) {
    try { return new URL(u, location.href).href; } catch { return null; }
  }

  // Converte um nó em texto simples, trocando imagens por marcadores [img:N].
  function nodeToText(root, ctx) {
    let out = '';
    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) { out += node.nodeValue; return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const tag = node.tagName;
      if (SKIP_TAGS.has(tag)) return;
      if (node.classList.contains('message-show-more')) return;
      if (tag === 'IMG') {
        if (isContentImage(node)) {
          const ref = ctx.addImage(node.getAttribute('data-src') || node.getAttribute('src'), node.getAttribute('alt'));
          if (ref) out += ` [${ref}] `;
        }
        return;
      }
      const block = BLOCK_TAGS.has(tag);
      if (block) out += '\n';
      if (tag === 'LI') out += '- ';
      if (tag === 'TD' || tag === 'TH') out += ' | ';
      for (const child of node.childNodes) walk(child);
      if (block) out += '\n';
    };
    walk(root);
    return out
      .split('\n')
      .map(clean)
      .filter(Boolean)
      .join('\n');
  }

  function readFields(root) {
    const fields = {};
    const labels = root.querySelectorAll('label.lbl-input-text');
    for (const label of labels) {
      if (label.closest('.modal, .action-list, .ticket-description-container, .select2-drop')) continue;
      const name = clean(label.textContent).replace(/\*$/, '').trim();
      if (!name || fields[name] || IGNORED_FIELDS.test(name)) continue;
      const box = label.parentElement;
      if (!box) continue;
      const values = new Set();
      box.querySelectorAll('.select2-chosen').forEach((e) => values.add(clean(e.textContent)));
      box.querySelectorAll('.select2-search-choice > div').forEach((e) => values.add(clean(e.textContent)));
      box.querySelectorAll('.md-select-treeview-dropdown-field').forEach((e) => {
        const n = clean(e.querySelector('.name')?.textContent);
        const p = clean(e.querySelector('.path')?.textContent);
        values.add(p ? `${n} (${p})` : n);
      });
      box.querySelectorAll('.md-select-client-name').forEach((e) => {
        const item = e.closest('.md-select-item-name');
        const path = clean(item?.querySelector('.md-select-client-path')?.textContent);
        const contact = clean(item?.querySelector('.md-select-client-contact')?.textContent);
        let v = clean(e.textContent);
        if (path) v += ` (${path})`;
        if (contact) v += `; contato: ${contact}`;
        values.add(v);
      });
      box.querySelectorAll('input:checked').forEach((e) => {
        const t = clean(e.closest('label')?.textContent);
        if (t) values.add(t);
      });
      box.querySelectorAll('input[type="text"], input:not([type]), textarea').forEach((e) => {
        if (e.classList.contains('select2-input') || e.classList.contains('select2-focusser')) return;
        if (e.closest('.select2-drop')) return;
        if (visible(e) && clean(e.value)) values.add(clean(e.value));
      });
      const list = [...values].filter((v) => v && v !== '-' && !PLACEHOLDER.test(v));
      if (list.length) fields[name] = list.join('; ');
    }
    const status = clean(root.querySelector('.ticket-select-status .select2-chosen')?.textContent);
    return status ? { Status: status, ...fields } : fields;
  }

  function readAttachments(itemEl, ctx) {
    const files = [];
    itemEl.querySelectorAll('[data-testid="file-card"]').forEach((card) => {
      const name = clean(card.querySelector('p')?.textContent) || 'arquivo';
      const media = card.querySelector('[data-testid="file-card-media"]');
      const bg = media?.style.backgroundImage || '';
      const m = bg.match(/url\(["']?(.+?)["']?\)/);
      if (m && IMAGE_EXT.test(name)) {
        const ref = ctx.addImage(m[1], name);
        files.push(ref ? `${name} [${ref}]` : name);
      } else {
        files.push(name);
      }
    });
    return files;
  }

  function readChat(contentEl, people, ctx) {
    const lines = [];
    contentEl.querySelectorAll('.message-container').forEach((msg) => {
      const who = clean(msg.querySelector('.user')?.textContent) || 'Sistema';
      const time = clean(msg.querySelector('.time')?.textContent);
      const body = msg.querySelector('.message');
      const text = body ? nodeToText(body, ctx).replace(/\n/g, ' ') : '';
      if (!text || CHAT_NOISE.test(text)) return;
      const role = msg.getAttribute('data-person-role');
      if (who !== 'Sistema' && role) people[who] = role === 'agent' ? 'agente' : 'cliente';
      lines.push(`${time} ${who}: ${text}`);
    });
    return lines.join('\n');
  }

  function extract(opts = {}) {
    const root = findTicketRoot();
    if (!root) return { ok: false, error: 'Nenhum ticket aberto nesta aba.' };

    const images = [];
    const seen = new Map();
    const ctx = {
      addImage(src, alt) {
        const url = absUrl(src);
        if (!url) return null;
        const key = url.split('?')[0];
        if (seen.has(key)) return seen.get(key);
        const id = `img:${images.length + 1}`;
        images.push({ id, url, alt: clean(alt) || null });
        seen.set(key, id);
        return id;
      }
    };

    const number = root.querySelector('input.field-ticket-number')?.value
      || (root.id.match(/tab-pane(\d+)/) || [])[1] || null;
    const subject = clean(root.querySelector('input[name="Subject"]')?.value);
    const fields = readFields(root);
    const people = {};
    const actions = [];

    const items = [...root.querySelectorAll('.action-list > .action-item')];
    for (const item of items) {
      const cls = item.classList;
      const n = parseInt(clean(item.querySelector('.action-item-number')?.textContent), 10) || null;
      const author = clean(item.querySelector('.createdBy')?.textContent);
      const date = clean(item.querySelector('.createdDate')?.textContent);
      const type = cls.contains('chat') ? 'chat' : cls.contains('internal') ? 'interna' : 'publica';
      if (author) people[author] = people[author] || (cls.contains('client') ? 'cliente' : 'agente');

      const contentEl = item.querySelector('.action-item-content');
      let text = '';
      if (contentEl) {
        text = contentEl.querySelector('.chat-discussion')
          ? readChat(contentEl, people, ctx)
          : nodeToText(contentEl, ctx);
      }
      if (opts.stripSignatures !== false && type !== 'chat') text = stripSignature(text);
      const files = readAttachments(item, ctx);

      const action = { n, tipo: type, autor: author, data: date, texto: text };
      if (files.length) action.anexos = files;
      actions.push(action);
    }
    actions.sort((a, b) => (a.n || 0) - (b.n || 0));

    return {
      ok: true,
      url: location.href,
      ticket: { numero: number, assunto: subject, campos: fields },
      pessoas: people,
      acoes: actions,
      imagens: images
    };
  }

  // Troca as marcas [img:N] da resposta pelos prints do próprio chamado.
  // Os ids saem da mesma leitura do DOM usada no envio, então batem com o que o modelo viu.
  function withImages(html) {
    if (!/img:\d+/.test(html)) return html;
    const urls = new Map((extract().imagens || []).map((i) => [i.id, i.url]));
    const tag = (id) => {
      const url = urls.get(id);
      return url ? `<img src="${url.replace(/"/g, '&quot;')}" style="max-width:100%;">` : '';
    };
    return html
      .replace(/\[\s*(img:\d+(?:\s*[,;e]\s*img:\d+)*)\s*\]/g, (_m, list) => (list.match(/img:\d+/g) || []).map(tag).join('<br>'))
      .replace(/<p>\s*<\/p>/g, '');
  }

  function insert({ html, actionType }) {
    const root = findTicketRoot();
    if (!root) return { ok: false, error: 'Nenhum ticket aberto nesta aba.' };
    html = withImages(html);
    if (actionType === 'internal' || actionType === 'public') {
      const label = root.querySelector(actionType === 'internal' ? '.ticket-action-type-select .labelInternal' : '.ticket-action-type-select .labelPublic');
      label?.click();
    }
    const editor = root.querySelector('.ticket-description-container .fr-element') || root.querySelector('.fr-element[contenteditable="true"]');
    if (!editor) return { ok: false, error: 'Editor de ação não encontrado.' };
    const empty = !clean(editor.textContent);
    editor.focus();
    if (empty) editor.innerHTML = html;
    else editor.insertAdjacentHTML('beforeend', html);
    editor.closest('.fr-wrapper')?.classList.remove('show-placeholder');
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    editor.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
    editor.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return { ok: true };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    try {
      if (msg?.type === 'tr:extract') reply(extract(msg.options));
      else if (msg?.type === 'tr:insert') reply(insert(msg));
      else if (msg?.type === 'tr:ping') reply({ ok: true });
    } catch (e) {
      reply({ ok: false, error: e.message });
    }
    return false;
  });

  // Exposto para testes manuais no console.
  window.__ticketResolverExtract = extract;
})();
