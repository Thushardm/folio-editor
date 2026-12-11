/**
 * Converts Folio's contenteditable HTML into clean, portable Markdown.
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
      case 'br':
        return '\n';
      default:
        return inner;
    }
  }

  function serializeBlock(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent.trim();
      return text ? text + '\n\n' : '';
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const tag = node.tagName.toLowerCase();

    // Checklist item: <div class="checklist-item"><input type="checkbox"> <span>Task</span></div>
    if (tag === 'div' && node.classList.contains('checklist-item')) {
      const checked = node.querySelector('input[type="checkbox"]')?.checked ? 'x' : ' ';
      const text = Array.from(node.childNodes)
        .filter((n) => n.tagName?.toLowerCase() !== 'input')
        .map(serializeInline)
        .join('')
        .trim();
      return '- [' + checked + '] ' + text + '\n';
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
 * Parses clean Markdown from disk into Folio's editor HTML.
 */
export function markdownToHtml(md) {
  if (!md || !md.trim()) return '<p><br></p>';

  const escapeHtml = (str) =>
    str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const formatInline = (raw) => {
    let s = raw.replace(/<u>(.*?)<\/u>/gi, '%%U_OPEN%%$1%%U_CLOSE%%');
    s = escapeHtml(s);
    s = s
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/\*([^*]+)\*/g, '<i>$1</i>')
      .replace(/~~([^~]+)~~/g, '<s>$1</s>')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')
      .replace(/%%U_OPEN%%(.*?)%%U_CLOSE%%/g, '<u>$1</u>');
    return s;
  };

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
      i++; // skip closing fence
      out.push('<pre>' + codeLines.join('\n') + '</pre>');
      continue;
    }

    // Empty line
    if (!line.trim()) {
      i++;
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

    // Blockquote
    if (line.startsWith('> ')) {
      const quoteLines = [];
      while (i < lines.length && lines[i].startsWith('> ')) {
        quoteLines.push(formatInline(lines[i].slice(2)));
        i++;
      }
      out.push('<blockquote>' + quoteLines.join('<br>') + '</blockquote>');
      continue;
    }

    // Checklist items: - [ ] or - [x]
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