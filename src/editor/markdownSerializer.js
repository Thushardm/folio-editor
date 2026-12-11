/**
 * Converts Folio's contenteditable HTML into clean, portable Markdown.
 * Supports headings, inline styles, lists, checklists, resizable Quip-style tables,
 * callouts, and resizable local images.
 */
export function htmlToMarkdown(html) {
  const container = document.createElement('div');
  container.innerHTML = html;

  function serializeInline(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const tag = node.tagName.toLowerCase();
    const inner = Array.from(node.childNodes).map(serializeInline).join('');

    switch (tag) {
      case 'b':
      case 'strong':
        return inner.trim() ? '**' + inner + '**' : '';
      case 'i':
      case 'em':
        return inner.trim() ? '*' + inner + '*' : '';
      case 'u':
        return inner.trim() ? '<u>' + inner + '</u>' : '';
      case 's':
      case 'strike':
      case 'del':
        return inner.trim() ? '~~' + inner + '~~' : '';
      case 'code':
        return inner ? '`' + inner + '`' : '';
      case 'a':
        return '[' + inner + '](' + (node.getAttribute('href') || '') + ')';
      case 'img': {
        const assetPath = node.getAttribute('data-asset-path') || node.getAttribute('src') || '';
        const alt = node.getAttribute('alt') || 'image';
        const customWidth = node.getAttribute('data-width') || node.style?.width || '';
        const widthSuffix = customWidth ? `<!-- width:${customWidth} -->` : '';
        return '![' + alt + '](' + assetPath + ')' + widthSuffix;
      }
      case 'br':
        return '\n';
      default:
        return inner;
    }
  }

  function serializeTable(tableEl, customWidth = '') {
    const rows = Array.from(tableEl.querySelectorAll('tr'));
    if (rows.length === 0) return '';

    const matrix = rows.map((tr) =>
      Array.from(tr.querySelectorAll('th, td')).map((cell) =>
        serializeInline(cell).replace(/\|/g, '\\|').replace(/\n+/g, ' ').trim()
      )
    );

    const colCount = Math.max(...matrix.map((r) => r.length));
    const normalized = matrix.map((r) => {
      const copy = [...r];
      while (copy.length < colCount) copy.push('');
      return copy;
    });

    const header = '| ' + normalized[0].map((c) => c || ' ').join(' | ') + ' |';
    const separator = '| ' + normalized[0].map(() => '---').join(' | ') + ' |';
    const body = normalized
      .slice(1)
      .map((r) => '| ' + r.map((c) => c || ' ').join(' | ') + ' |')
      .join('\n');

    const widthMeta = customWidth ? `<!-- table-width:${customWidth} -->\n` : '';
    return widthMeta + header + '\n' + separator + (body ? '\n' + body : '') + '\n\n';
  }

  function serializeBlock(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent.trim();
      return text ? text + '\n\n' : '';
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const tag = node.tagName.toLowerCase();

    // Resizable Quip-style table wrapper
    if (tag === 'div' && node.classList.contains('folio-table-wrap')) {
      const innerTable = node.querySelector('table');
      const customWidth = node.style?.width || '';
      return innerTable ? serializeTable(innerTable, customWidth) : '';
    }

    // Standalone single-image block
    if (tag === 'figure' && node.classList.contains('folio-image-block')) {
      const img = node.querySelector('img');
      if (img) return serializeInline(img) + '\n\n';
      return '';
    }

    // Checklist item
    if (tag === 'div' && node.classList.contains('checklist-item')) {
      const checked = node.querySelector('input[type="checkbox"]')?.checked ? 'x' : ' ';
      const text = Array.from(node.childNodes)
        .filter((n) => n.tagName?.toLowerCase() !== 'input')
        .map(serializeInline)
        .join('')
        .trim();
      return '- [' + checked + '] ' + text + '\n';
    }

    // Callout block
    if (tag === 'div' && node.classList.contains('folio-callout')) {
      const kind = (node.getAttribute('data-callout-type') || 'NOTE').toUpperCase();
      const bodyEl = node.querySelector('.callout-body') || node;
      const rawText = serializeInline(bodyEl).replace(/\n+$/, '');
      const lines = rawText ? rawText.split('\n') : [''];
      return '> [!' + kind + ']\n' + lines.map((l) => '> ' + l).join('\n') + '\n\n';
    }

    if (tag === 'img') {
      return serializeInline(node) + '\n\n';
    }

    if (tag === 'table') {
      return serializeTable(node);
    }

    switch (tag) {
      case 'h1':
        return '# ' + serializeInline(node).trim() + '\n\n';
      case 'h2':
        return '## ' + serializeInline(node).trim() + '\n\n';
      case 'h3':
        return '### ' + serializeInline(node).trim() + '\n\n';
      case 'blockquote': {
        const lines = serializeInline(node).trim().split('\n');
        return lines.map((line) => '> ' + line).join('\n') + '\n\n';
      }
      case 'pre': {
        const codeText = node.textContent.replace(/\n$/, '');
        return '```\n' + codeText + '\n```\n\n';
      }
      case 'ul': {
        const items = Array.from(node.children)
          .filter((li) => li.tagName.toLowerCase() === 'li')
          .map((li) => '- ' + serializeInline(li).trim())
          .join('\n');
        return items + '\n\n';
      }
      case 'ol': {
        const items = Array.from(node.children)
          .filter((li) => li.tagName.toLowerCase() === 'li')
          .map((li, idx) => (idx + 1) + '. ' + serializeInline(li).trim())
          .join('\n');
        return items + '\n\n';
      }
      case 'hr':
        return '---\n\n';
      case 'p':
      case 'div': {
        const content = serializeInline(node).trim();
        return content ? content + '\n\n' : '';
      }
      default:
        return serializeInline(node);
    }
  }

  return (
    Array.from(container.childNodes)
      .map(serializeBlock)
      .join('')
      .replace(/\n{3,}/g, '\n\n')
      .trim() + '\n'
  );
}

/**
 * Helper to build the resizable Quip-style interactive table wrapper HTML.
 */
export function buildQuipTableHtml(
  headers = ['', ''],
  bodyRows = [['', ''], ['', '']],
  formatCell = (v) => v || '<br>',
  customWidth = ''
) {
  const thead =
    '<thead><tr>' +
    headers.map((h) => '<th>' + (h ? formatCell(h) : '<br>') + '</th>').join('') +
    '</tr></thead>';
  const tbody =
    '<tbody>' +
    bodyRows
      .map(
        (r) =>
          '<tr>' +
          r.map((c) => '<td>' + (c ? formatCell(c) : '<br>') + '</td>').join('') +
          '</tr>'
      )
      .join('') +
    '</tbody>';

  const widthAttr = customWidth ? ` style="width: ${customWidth};"` : '';

  return (
    `<div class="folio-table-wrap"${widthAttr}>` +
    '<button type="button" class="table-corner-handle" contenteditable="false" title="Click to select table, then press Delete"></button>' +
    '<table class="folio-table">' +
    thead +
    tbody +
    '</table>' +
    '<button type="button" class="table-add-col-rail" contenteditable="false" title="Add column">+</button>' +
    '<button type="button" class="table-add-row-rail" contenteditable="false" title="Add row">+</button>' +
    '<div class="table-resize-handle" contenteditable="false" title="Drag to resize table width"></div>' +
    '</div>'
  );
}

/**
 * Helper to build a single centered standalone image figure with resize handle.
 */
export function buildStandaloneImageHtml(src, assetRelPath = '', alt = 'image', customWidth = '') {
  const srcAttr = src ? ` src="${src}"` : ' src=""';
  const assetAttr = assetRelPath ? ` data-asset-path="${assetRelPath}"` : '';
  const widthAttr = customWidth ? ` data-width="${customWidth}" style="width: ${customWidth};"` : '';
  return (
    '<figure class="folio-image-block" contenteditable="false">' +
    '<div class="folio-image-frame">' +
    `<img class="folio-embedded-img"${srcAttr}${assetAttr}${widthAttr} alt="${alt}" />` +
    '<div class="img-resize-handle" title="Drag to resize image"></div>' +
    '</div>' +
    '</figure>'
  );
}

/**
 * Parses clean Markdown from disk into Folio's editor HTML.
 */
export function markdownToHtml(md) {
  if (!md || !md.trim()) return '<p><br></p>';

  const escapeHtml = (str) =>
    str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const renderImgTag = (alt, src, width = '', inlineInTable = false) => {
    const isLocalAsset = src.startsWith('.folio/assets/');
    const resolvedSrc = isLocalAsset ? '' : src;
    const assetPath = isLocalAsset ? src : '';
    if (inlineInTable) {
      const assetAttr = assetPath ? ` data-asset-path="${assetPath}"` : '';
      const widthAttr = width ? ` data-width="${width}" style="width: ${width};"` : '';
      return (
        '<span class="folio-cell-img-wrap" contenteditable="false">' +
        `<img class="folio-cell-img" src="${resolvedSrc}"${assetAttr}${widthAttr} alt="${alt}" />` +
        '<span class="img-resize-handle" title="Drag to resize image"></span>' +
        '</span>'
      );
    }
    return buildStandaloneImageHtml(resolvedSrc, assetPath, alt, width);
  };

  const formatInline = (raw, insideTable = false) => {
    let s = raw.replace(/<u>(.*?)<\/u>/gi, '%%U_OPEN%%$1%%U_CLOSE%%');
    s = s.replace(
      /!\[([^\]]*)\]\(([^)]+)\)(?:<!--\s*width:([0-9.]+(?:px|%))\s*-->)?/g,
      (_, alt, src, w) =>
        `%%IMG_TOKEN%%${encodeURIComponent(alt)}|${encodeURIComponent(src)}|${encodeURIComponent(w || '')}%%END_IMG%%`
    );
    s = escapeHtml(s);
    s = s
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/\*([^*]+)\*/g, '<i>$1</i>')
      .replace(/~~([^~]+)~~/g, '<s>$1</s>')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')
      .replace(/%%U_OPEN%%(.*?)%%U_CLOSE%%/g, '<u>$1</u>')
      .replace(/%%IMG_TOKEN%%([^|]*)\|([^|]*)\|([^%]*)%%END_IMG%%/g, (_, eAlt, eSrc, eW) =>
        renderImgTag(decodeURIComponent(eAlt), decodeURIComponent(eSrc), decodeURIComponent(eW), insideTable)
      );
    return s;
  };

  const parsePipeRow = (line) =>
    line
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((cell) => cell.trim());

  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trim().startsWith('```')) {
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(escapeHtml(lines[i]));
        i++;
      }
      i++;
      out.push('<pre>' + codeLines.join('\n') + '</pre>');
      continue;
    }

    // Empty line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Optional table width comment followed by GFM Pipe Table
    let pendingTableWidth = '';
    const tableWidthMatch = line.trim().match(/^<!--\s*table-width:([0-9.]+(?:px|%))\s*-->$/);
    if (tableWidthMatch && i + 1 < lines.length && lines[i + 1].trim().startsWith('|')) {
      pendingTableWidth = tableWidthMatch[1];
      i++;
    }

    // GFM Pipe Table
    if (
      lines[i].trim().startsWith('|') &&
      i + 1 < lines.length &&
      /^\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1].trim())
    ) {
      const headers = parsePipeRow(lines[i]);
      i += 2;
      const bodyRows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        bodyRows.push(parsePipeRow(lines[i]));
        i++;
      }
      out.push(
        buildQuipTableHtml(
          headers,
          bodyRows,
          (cell) => formatInline(cell, true),
          pendingTableWidth
        )
      );
      continue;
    }

    // Standalone Image line (single centered block, never wrapped in <p>)
    const standaloneImgMatch = line
      .trim()
      .match(/^!\[([^\]]*)\]\(([^)]+)\)(?:<!--\s*width:([0-9.]+(?:px|%))\s*-->)?$/);
    if (standaloneImgMatch) {
      out.push(
        renderImgTag(
          standaloneImgMatch[1],
          standaloneImgMatch[2],
          standaloneImgMatch[3] || '',
          false
        )
      );
      i++;
      continue;
    }

    // Callout block: > [!NOTE] followed by > lines
    const calloutMatch = line.match(/^>\s*\[!([A-Z]+)\]\s*$/i);
    if (calloutMatch) {
      const kind = calloutMatch[1].toUpperCase();
      i++;
      const bodyLines = [];
      while (i < lines.length && lines[i].startsWith('>')) {
        bodyLines.push(formatInline(lines[i].replace(/^>\s?/, '')));
        i++;
      }
      const joined = bodyLines.join('<br>');
      const cleanBody = joined.replace(/^(<br>)+$/g, '') ? joined : '';
      out.push(
        '<div class="folio-callout" data-callout-type="' +
          kind +
          '"><span class="callout-icon" contenteditable="false">💡</span><div class="callout-body" data-placeholder="Write a callout note...">' +
          cleanBody +
          '</div></div>'
      );
      continue;
    }

    // Headings
    if (line.startsWith('### ')) {
      out.push('<h3>' + formatInline(line.slice(4)) + '</h3>');
      i++;
      continue;
    }
    if (line.startsWith('## ')) {
      out.push('<h2>' + formatInline(line.slice(3)) + '</h2>');
      i++;
      continue;
    }
    if (line.startsWith('# ')) {
      out.push('<h1>' + formatInline(line.slice(2)) + '</h1>');
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      out.push('<hr>');
      i++;
      continue;
    }

    // Standard Blockquote
    if (line.startsWith('> ')) {
      const quoteLines = [];
      while (i < lines.length && lines[i].startsWith('> ')) {
        quoteLines.push(formatInline(lines[i].slice(2)));
        i++;
      }
      out.push('<blockquote>' + quoteLines.join('<br>') + '</blockquote>');
      continue;
    }

    // Checklist items
    if (/^- \[[ xX]\] /.test(line)) {
      while (i < lines.length && /^- \[[ xX]\] /.test(lines[i])) {
        const checked = lines[i][3].toLowerCase() === 'x' ? ' checked' : '';
        const text = formatInline(lines[i].slice(6));
        out.push('<div class="checklist-item"><input type="checkbox"' + checked + ' /> <span>' + text + '</span></div>');
        i++;
      }
      continue;
    }

    // Unordered list
    if (/^[-*] /.test(line)) {
      const items = [];
      while (i < lines.length && /^[-*] /.test(lines[i]) && !/^- \[[ xX]\] /.test(lines[i])) {
        items.push('<li>' + formatInline(lines[i].slice(2)) + '</li>');
        i++;
      }
      out.push('<ul>' + items.join('') + '</ul>');
      continue;
    }

    // Ordered list
    if (/^\d+\. /.test(line)) {
      const items = [];
      while (i < lines.length && /^\d+\. /.test(lines[i])) {
        items.push('<li>' + formatInline(lines[i].replace(/^\d+\. /, '')) + '</li>');
        i++;
      }
      out.push('<ol>' + items.join('') + '</ol>');
      continue;
    }

    // Standard paragraph
    out.push('<p>' + formatInline(line) + '</p>');
    i++;
  }

  return out.join('');
}