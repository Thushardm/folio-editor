const SLASH_COMMANDS = [
  {
    id: 'h1',
    label: 'Heading 1',
    desc: 'Large section title',
    keywords: ['h1', 'heading', 'title', 'large'],
    execute: () => document.execCommand('formatBlock', false, 'H1')
  },
  {
    id: 'h2',
    label: 'Heading 2',
    desc: 'Medium section heading',
    keywords: ['h2', 'heading', 'subtitle'],
    execute: () => document.execCommand('formatBlock', false, 'H2')
  },
  {
    id: 'h3',
    label: 'Heading 3',
    desc: 'Small subsection heading',
    keywords: ['h3', 'heading', 'small'],
    execute: () => document.execCommand('formatBlock', false, 'H3')
  },
  {
    id: 'todo',
    label: 'To-do Checklist',
    desc: 'Trackable task checkbox',
    keywords: ['todo', 'task', 'checkbox', 'check', 'list'],
    execute: () =>
      document.execCommand(
        'insertHTML',
        false,
        '<div class="checklist-item"><input type="checkbox" /> <span>Task item</span></div><p><br></p>'
      )
  },
  {
    id: 'callout',
    label: 'Callout Box',
    desc: 'Highlighted note or tip block',
    keywords: ['callout', 'note', 'tip', 'info', 'box', 'alert'],
    execute: (editorEl, helpers) => helpers?.insertCalloutBlock?.()
  },
  {
    id: 'table',
    label: 'Table',
    desc: 'Insert a Quip-style extendable table',
    keywords: ['table', 'grid', 'columns', 'rows'],
    execute: (_editorEl, helpers) => helpers?.insertTableBlock?.()
  },
  {
    id: 'image',
    label: 'Insert Local Image',
    desc: 'Embed an image into .folio/assets/',
    keywords: ['image', 'img', 'photo', 'picture', 'asset'],
    execute: (_editorEl, helpers) => helpers?.triggerImagePicker?.()
  },
  {
    id: 'bullet',
    label: 'Bulleted List',
    desc: 'Simple unordered list',
    keywords: ['bullet', 'ul', 'list', 'unordered'],
    execute: () => document.execCommand('insertUnorderedList', false, null)
  },
  {
    id: 'numbered',
    label: 'Numbered List',
    desc: 'Ordered step-by-step list',
    keywords: ['numbered', 'ol', 'list', 'ordered', '1'],
    execute: () => document.execCommand('insertOrderedList', false, null)
  },
  {
    id: 'quote',
    label: 'Quote Block',
    desc: 'Highlight a citation or quote',
    keywords: ['quote', 'blockquote', 'cite'],
    execute: () => document.execCommand('formatBlock', false, 'BLOCKQUOTE')
  },
  {
    id: 'code',
    label: 'Code Block',
    desc: 'Monospace preformatted snippet',
    keywords: ['code', 'pre', 'snippet', 'terminal'],
    execute: () => document.execCommand('formatBlock', false, 'PRE')
  },
  {
    id: 'divider',
    label: 'Divider Line',
    desc: 'Visual horizontal separator',
    keywords: ['divider', 'hr', 'line', 'separator'],
    execute: () => document.execCommand('insertHTML', false, '<hr><p><br></p>')
  }
];

export function initSlashCommands(editorEl, onCommandExecuted, helpers = {}) {
  const menu = document.createElement('div');
  menu.className = 'slash-menu hidden';
  menu.setAttribute('role', 'listbox');
  document.body.appendChild(menu);

  let isOpen = false;
  let selectedIndex = 0;
  let filtered = [...SLASH_COMMANDS];
  let slashRange = null;

  function closeMenu() {
    isOpen = false;
    slashRange = null;
    menu.classList.add('hidden');
  }

  function renderMenu() {
    menu.innerHTML = '';
    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'slash-empty';
      empty.textContent = 'No matching commands';
      menu.appendChild(empty);
      return;
    }

    filtered.forEach((cmd, idx) => {
      const item = document.createElement('div');
      item.className = `slash-item ${idx === selectedIndex ? 'selected' : ''}`;
      item.innerHTML = `
        <div class="slash-item-title">${cmd.label}</div>
        <div class="slash-item-desc">${cmd.desc}</div>
      `;
      item.onmousedown = (e) => {
        e.preventDefault();
        applyCommand(cmd);
      };
      menu.appendChild(item);
    });
  }

  function positionMenu() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    const top = Math.min(window.innerHeight - 280, rect.bottom + 6);
    const left = Math.min(window.innerWidth - 260, Math.max(16, rect.left));
    menu.style.top = `${top}px`;
    menu.style.left = `${left}px`;
  }

  function applyCommand(cmd) {
    if (!cmd) return;
    if (slashRange) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(slashRange);
      slashRange.deleteContents();
    }
    closeMenu();
    editorEl.focus();
    cmd.execute(editorEl, helpers);
    if (onCommandExecuted) onCommandExecuted();
  }

  function detectSlashTrigger() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) {
      closeMenu();
      return;
    }

    const range = sel.getRangeAt(0);
    const node = range.startContainer;
    if (node.nodeType !== Node.TEXT_NODE || !editorEl.contains(node)) {
      closeMenu();
      return;
    }

    const textBeforeCaret = node.textContent.slice(0, range.startOffset);
    const match = textBeforeCaret.match(/(?:^|\s)\/([a-zA-Z0-9-]*)$/);

    if (!match) {
      closeMenu();
      return;
    }

    const query = match[1].toLowerCase();
    const slashOffset = textBeforeCaret.lastIndexOf('/');

    const triggerRange = document.createRange();
    triggerRange.setStart(node, slashOffset);
    triggerRange.setEnd(node, range.startOffset);
    slashRange = triggerRange;

    filtered = SLASH_COMMANDS.filter(
      (c) =>
        c.id.includes(query) ||
        c.label.toLowerCase().includes(query) ||
        c.keywords.some((k) => k.includes(query))
    );
    selectedIndex = 0;
    isOpen = true;
    renderMenu();
    positionMenu();
    menu.classList.remove('hidden');
  }

  editorEl.addEventListener('keyup', (e) => {
    if (['ArrowUp', 'ArrowDown', 'Enter', 'Escape'].includes(e.key)) return;
    detectSlashTrigger();
  });

  editorEl.addEventListener('keydown', (e) => {
    if (!isOpen) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length > 0) {
        selectedIndex = (selectedIndex + 1) % filtered.length;
        renderMenu();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length > 0) {
        selectedIndex = (selectedIndex - 1 + filtered.length) % filtered.length;
        renderMenu();
      }
    } else if (e.key === 'Enter') {
      if (filtered.length > 0) {
        e.preventDefault();
        applyCommand(filtered[selectedIndex]);
      } else {
        closeMenu();
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeMenu();
    }
  });

  document.addEventListener('click', (e) => {
    if (isOpen && !menu.contains(e.target) && !editorEl.contains(e.target)) {
      closeMenu();
    }
  });
}