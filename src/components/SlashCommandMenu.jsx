import React, { useState, useEffect } from 'react';

const COMMANDS = [
  { id: 'h1', label: 'Heading 1', desc: 'Large section heading', run: (ed) => ed.chain().focus().toggleHeading({ level: 1 }).run() },
  { id: 'h2', label: 'Heading 2', desc: 'Medium section heading', run: (ed) => ed.chain().focus().toggleHeading({ level: 2 }).run() },
  { id: 'h3', label: 'Heading 3', desc: 'Small subheading', run: (ed) => ed.chain().focus().toggleHeading({ level: 3 }).run() },
  { id: 'bullet', label: 'Bullet List', desc: 'Unordered list', run: (ed) => ed.chain().focus().toggleBulletList().run() },
  { id: 'number', label: 'Numbered List', desc: 'Ordered list', run: (ed) => ed.chain().focus().toggleOrderedList().run() },
  { id: 'task', label: 'Task Checklist', desc: 'Trackable to-do items', run: (ed) => ed.chain().focus().toggleTaskList().run() },
  { id: 'callout', label: 'Callout Block', desc: 'Highlighted note box', run: (ed) => ed.chain().focus().wrapIn('callout').run() },
  { id: 'table', label: 'Table (2×3)', desc: 'Resizable Quip-style table', run: (ed) => ed.chain().focus().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run() },
  { id: 'code', label: 'Code Block', desc: 'Monospace code snippet', run: (ed) => ed.chain().focus().toggleCodeBlock().run() },
  { id: 'quote', label: 'Quote', desc: 'Blockquote', run: (ed) => ed.chain().focus().toggleBlockquote().run() },
  { id: 'hr', label: 'Divider', desc: 'Horizontal rule', run: (ed) => ed.chain().focus().setHorizontalRule().run() },
  { id: 'image', label: 'Local Image', desc: 'Insert image from disk', isImage: true },
];

export default function SlashCommandMenu({ editor, onPickImage }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [coords, setCoords] = useState({ top: 0, left: 0 });
  const [selectedIndex, setSelectedIndex] = useState(0);

  const filtered = COMMANDS.filter(
    (c) =>
      c.label.toLowerCase().includes(query.toLowerCase()) ||
      c.desc.toLowerCase().includes(query.toLowerCase())
  );

  useEffect(() => {
    if (!editor) return;

    const handleUpdate = () => {
      const { state } = editor;
      const { $from, empty } = state.selection;
      if (!empty) {
        setOpen(false);
        return;
      }
      const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\0', '\0');
      const match = textBefore.match(/(?:^|\s)\/([a-zA-Z0-9_-]*)$/);
      if (match) {
        const pos = editor.view.coordsAtPos($from.pos);
        setCoords({ top: pos.bottom + 6, left: pos.left });
        setQuery(match[1]);
        setSelectedIndex(0);
        setOpen(true);
      } else {
        setOpen(false);
      }
    };

    editor.on('update', handleUpdate);
    editor.on('selectionUpdate', handleUpdate);
    return () => {
      editor.off('update', handleUpdate);
      editor.off('selectionUpdate', handleUpdate);
    };
  }, [editor]);

  const executeItem = (item) => {
    if (!editor || !item) return;
    const { $from } = editor.state.selection;
    const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\0', '\0');
    const match = textBefore.match(/(?:^|\s)(\/[a-zA-Z0-9_-]*)$/);
    if (match) {
      const slashLen = match[1].length;
      editor
        .chain()
        .focus()
        .deleteRange({ from: $from.pos - slashLen, to: $from.pos })
        .run();
    }
    setOpen(false);
    if (item.isImage) {
      onPickImage();
    } else {
      item.run(editor);
    }
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
      } else if (e.key === 'Enter') {
        if (filtered[selectedIndex]) {
          e.preventDefault();
          executeItem(filtered[selectedIndex]);
        }
      } else if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, filtered, selectedIndex]);

  if (!open) return null;

  return (
    <div
      style={{ top: coords.top, left: coords.left }}
      className="fixed z-50 w-64 max-h-68 overflow-y-auto bg-white border border-gray-200 rounded-lg shadow-xl p-1.5"
    >
      {filtered.length === 0 ? (
        <div className="px-3 py-2 text-xs text-gray-400 text-center">No matching commands</div>
      ) : (
        filtered.map((item, idx) => (
          <button
            key={item.id}
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              executeItem(item);
            }}
            className={`w-full text-left px-2.5 py-1.5 rounded-md transition-colors ${
              idx === selectedIndex ? 'bg-blue-50 text-blue-600' : 'hover:bg-gray-50 text-gray-900'
            }`}
          >
            <div className="text-xs font-semibold">{item.label}</div>
            <div className="text-[11px] text-gray-500">{item.desc}</div>
          </button>
        ))
      )}
    </div>
  );
}