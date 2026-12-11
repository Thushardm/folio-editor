import React, { useEffect, useRef, useState } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Placeholder from '@tiptap/extension-placeholder';
import {
  StandaloneImage,
  CellImage,
  FolioTable,
  FolioTableRow,
  FolioTableHeader,
  FolioTableCell,
  Callout,
} from '../editor/extensions.jsx';
import SlashCommandMenu from './SlashCommandMenu.jsx';

export default function FolioEditor({
  docPath,
  initialHtml,
  provider,
  onChangeHtml,
  onStatsChange,
  editorRefOut,
  imageInputRef,
}) {
  const scrollContainerRef = useRef(null);
  const sheetRef = useRef(null);

  const [hoveredBlockIndex, setHoveredBlockIndex] = useState(null);
  const [handlePos, setHandlePos] = useState(null);
  const dragStateRef = useRef({
    draggedIdx: null,
    targetIdx: null,
    position: 'after',
    rafId: null,
    velocity: 0,
  });
  const [dropLine, setDropLine] = useState(null);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
      }),
      Underline,
      TaskList,
      TaskItem.configure({ nested: true }),
      Callout,
      FolioTable.configure({
        resizable: true,
        cellMinWidth: 96,
        lastColumnResizable: true,
      }),
      FolioTableRow,
      FolioTableHeader,
      FolioTableCell,
      StandaloneImage.configure({ getProvider: () => provider }),
      CellImage.configure({ getProvider: () => provider }),
      Placeholder.configure({
        placeholder: "Start writing or type '/' for commands...",
      }),
    ],
    content: initialHtml || '<p></p>',
    editorProps: {
      attributes: {
        class: 'folio-prosemirror',
      },
      handleKeyDown(view, event) {
        const { state } = view;
        const { $from } = state.selection;

        // 1. Delete whole table when all cells are spanned and Backspace/Delete is pressed
        if ((event.key === 'Backspace' || event.key === 'Delete') && state.selection?.$anchorCell) {
          const sel = state.selection;
          if (sel.$anchorCell && sel.$headCell && sel.$anchorCell.pos !== sel.$headCell.pos) {
            const tableNode = sel.$anchorCell.node(-2);
            const totalCells = tableNode
              ? tableNode.content.content.reduce((acc, r) => acc + r.childCount, 0)
              : 0;
            let selectedCount = 0;
            sel.forEachCell(() => {
              selectedCount += 1;
            });
            if (totalCells > 0 && selectedCount >= totalCells) {
              event.preventDefault();
              editor?.chain().focus().deleteTable().run();
              return true;
            }
          }
        }

        // 2. Exit Callout or Table onto a clean paragraph below on Ctrl/Cmd+Enter,
        //    or on ArrowDown when at the very end of the document
        let enclosingBlockDepth = -1;
        for (let d = $from.depth; d >= 1; d--) {
          const name = $from.node(d).type.name;
          if (name === 'callout' || name === 'table') {
            enclosingBlockDepth = d;
            break;
          }
        }

        if (enclosingBlockDepth !== -1) {
          const afterPos = $from.after(enclosingBlockDepth);
          const isLastBlockInDoc = afterPos >= state.doc.content.size;
          const isAtEndOfInnerText = $from.parentOffset === $from.parent.content.size;

          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
            event.preventDefault();
            editor
              ?.chain()
              .focus()
              .insertContentAt(afterPos, { type: 'paragraph' })
              .setTextSelection(afterPos + 1)
              .run();
            return true;
          }

          if (event.key === 'ArrowDown' && isLastBlockInDoc && isAtEndOfInnerText) {
            event.preventDefault();
            editor
              ?.chain()
              .focus()
              .insertContentAt(afterPos, { type: 'paragraph' })
              .setTextSelection(afterPos + 1)
              .run();
            return true;
          }
        }

        return false;
      },
      handlePaste(view, event) {
        const items = event.clipboardData?.items;
        if (!items) return false;
        for (const item of items) {
          if (item.type.startsWith('image/')) {
            event.preventDefault();
            const file = item.getAsFile();
            if (file) insertLocalImage(file);
            return true;
          }
        }
        return false;
      },
      handleDrop(view, event) {
        if (dragStateRef.current.draggedIdx !== null) return false;
        const files = event.dataTransfer?.files;
        if (!files || files.length === 0) return false;
        const imgFile = Array.from(files).find((f) => f.type.startsWith('image/'));
        if (imgFile) {
          event.preventDefault();
          insertLocalImage(imgFile);
          return true;
        }
        return false;
      },
    },
    onUpdate({ editor: ed }) {
      const html = ed.getHTML();
      const text = ed.getText().trim();
      const words = text ? text.split(/\s+/).length : 0;
      onStatsChange?.({ words, chars: text.length });
      onChangeHtml?.(html);
    },
  });

  useEffect(() => {
    if (editorRefOut) editorRefOut.current = editor;
  }, [editor, editorRefOut]);

  useEffect(() => {
    if (!editor) return;
    editor.commands.setContent(initialHtml || '<p></p>', false);
    const text = editor.getText().trim();
    onStatsChange?.({ words: text ? text.split(/\s+/).length : 0, chars: text.length });
  }, [docPath, editor]);

  const insertLocalImage = async (file) => {
    if (!editor || !provider || !file?.type.startsWith('image/')) return;
    const ext = (file.name && file.name.split('.').pop()) || file.type.split('/')[1] || 'png';
    const safeName = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
    const assetRelPath = `.folio/assets/${safeName}`;

    const objectUrl = await provider.writeAsset(assetRelPath, file);
    const alt = file.name ? file.name.replace(/\.[^.]+$/, '') : 'pasted-image';

    const { $from } = editor.state.selection;
    let inTableCell = false;
    for (let d = $from.depth; d > 0; d--) {
      const name = $from.node(d).type.name;
      if (name === 'tableCell' || name === 'tableHeader') {
        inTableCell = true;
        break;
      }
    }

    if (inTableCell) {
      editor
        .chain()
        .focus()
        .insertContent({
          type: 'cellImage',
          attrs: { src: objectUrl, assetPath: assetRelPath, alt },
        })
        .run();
    } else {
      const topEndPos = $from.depth >= 1 ? $from.after(1) : editor.state.doc.content.size;
      editor
        .chain()
        .focus()
        .insertContentAt(topEndPos, [
          {
            type: 'standaloneImage',
            attrs: { src: objectUrl, assetPath: assetRelPath, alt },
          },
          { type: 'paragraph' },
        ])
        .run();
    }
  };

  /**
   * Clicking empty space below the last block:
   * - If the last top-level node is already a paragraph or heading, places the vertical text cursor at its end.
   * - If the last top-level node is a container/non-text block (callout, table, image, rule, list),
   *   appends a clean top-level paragraph below it so the cursor is always vertical (never a horizontal GapCursor).
   */
  const handleCanvasMouseDown = (e) => {
    if (!editor) return;
    if (e.target.closest('button, input, select, .ProseMirror')) return;

    const pmEl = sheetRef.current?.querySelector('.folio-prosemirror');
    const children = pmEl ? Array.from(pmEl.children) : [];
    const lastRect = children.length > 0 ? children[children.length - 1].getBoundingClientRect() : null;

    if (!lastRect || e.clientY > lastRect.bottom + 4) {
      e.preventDefault();
      const { doc } = editor.state;
      const lastNode = doc.lastChild;

      if (!lastNode) {
        editor.chain().focus('end').run();
        return;
      }

      if (lastNode.type.name === 'paragraph' || lastNode.type.name === 'heading') {
        const insideEndPos = Math.max(1, doc.content.size - 1);
        editor.chain().focus().setTextSelection(insideEndPos).run();
      } else {
        const endPos = doc.content.size;
        editor
          .chain()
          .focus()
          .insertContentAt(endPos, { type: 'paragraph' })
          .setTextSelection(endPos + 1)
          .run();
      }
    }
  };

  // Hover tracking for Notion-style '⋮⋮' drag handle
  const handleScrollMouseMove = (e) => {
    if (dragStateRef.current.draggedIdx !== null) return;
    const pmEl = sheetRef.current?.querySelector('.folio-prosemirror');
    if (!pmEl) return;

    const blocks = Array.from(pmEl.children);
    const sheetRect = sheetRef.current.getBoundingClientRect();
    if (e.clientX < sheetRect.left - 44 || e.clientX > sheetRect.right) {
      setHoveredBlockIndex(null);
      setHandlePos(null);
      return;
    }

    const idx = blocks.findIndex((b) => {
      const r = b.getBoundingClientRect();
      return e.clientY >= r.top - 4 && e.clientY <= r.bottom + 4;
    });

    if (idx !== -1) {
      const r = blocks[idx].getBoundingClientRect();
      setHoveredBlockIndex(idx);
      setHandlePos({ left: Math.max(8, r.left - 28), top: r.top + 3 });
    } else {
      setHoveredBlockIndex(null);
      setHandlePos(null);
    }
  };

  const stopAutoScroll = () => {
    dragStateRef.current.velocity = 0;
    if (dragStateRef.current.rafId) {
      cancelAnimationFrame(dragStateRef.current.rafId);
      dragStateRef.current.rafId = null;
    }
  };

  const startAutoScroll = () => {
    if (dragStateRef.current.rafId) return;
    const step = () => {
      const scroller = scrollContainerRef.current;
      if (!scroller || dragStateRef.current.draggedIdx === null || dragStateRef.current.velocity === 0) {
        dragStateRef.current.rafId = null;
        return;
      }
      scroller.scrollTop += dragStateRef.current.velocity;
      dragStateRef.current.rafId = requestAnimationFrame(step);
    };
    dragStateRef.current.rafId = requestAnimationFrame(step);
  };

  const handleDragStart = (e) => {
    if (!editor || hoveredBlockIndex === null || editor.state.doc.childCount <= 1) {
      e.preventDefault();
      return;
    }
    dragStateRef.current.draggedIdx = hoveredBlockIndex;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', 'folio-block');
  };

  useEffect(() => {
    const onWindowDragOver = (e) => {
      const draggedIdx = dragStateRef.current.draggedIdx;
      if (draggedIdx === null || !editor) return;
      e.preventDefault();

      const pmEl = sheetRef.current?.querySelector('.folio-prosemirror');
      const scroller = scrollContainerRef.current;
      if (!pmEl || !scroller) return;

      const blocks = Array.from(pmEl.children);
      const isFirst = draggedIdx === 0;
      const isLast = draggedIdx === blocks.length - 1;

      const sRect = scroller.getBoundingClientRect();
      const hotZone = 72;
      if (e.clientY < sRect.top + hotZone && !isFirst) {
        dragStateRef.current.velocity = -Math.ceil(((sRect.top + hotZone - e.clientY) / hotZone) * 16);
        startAutoScroll();
      } else if (e.clientY > sRect.bottom - hotZone && !isLast) {
        dragStateRef.current.velocity = Math.ceil(((e.clientY - (sRect.bottom - hotZone)) / hotZone) * 16);
        startAutoScroll();
      } else {
        stopAutoScroll();
      }

      let bestIdx = -1;
      let minDist = Infinity;
      blocks.forEach((b, i) => {
        if (i === draggedIdx) return;
        const r = b.getBoundingClientRect();
        const dist = Math.abs(e.clientY - (r.top + r.bottom) / 2);
        if (dist < minDist) {
          minDist = dist;
          bestIdx = i;
        }
      });

      if (bestIdx === -1) return;
      const rect = blocks[bestIdx].getBoundingClientRect();
      let pos = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';

      if (isFirst && bestIdx === 1 && pos === 'before') pos = 'after';
      if (isLast && bestIdx === blocks.length - 2 && pos === 'after') pos = 'before';

      const destIdx = pos === 'before' ? bestIdx : bestIdx + 1;
      if (destIdx === draggedIdx || destIdx === draggedIdx + 1) {
        dragStateRef.current.targetIdx = null;
        setDropLine(null);
        return;
      }

      dragStateRef.current.targetIdx = bestIdx;
      dragStateRef.current.position = pos;
      setDropLine({
        left: rect.left,
        width: rect.width,
        top: pos === 'before' ? rect.top - 2 : rect.bottom + 2,
      });
    };

    const onWindowDrop = (e) => {
      const { draggedIdx, targetIdx, position } = dragStateRef.current;
      if (draggedIdx === null || !editor) return;
      e.preventDefault();
      stopAutoScroll();
      setDropLine(null);
      dragStateRef.current.draggedIdx = null;

      if (targetIdx === null || targetIdx === draggedIdx) return;

      const { doc, tr } = editor.state;
      const offsets = [];
      let curOffset = 0;
      doc.forEach((child) => {
        offsets.push({ node: child, start: curOffset, end: curOffset + child.nodeSize });
        curOffset += child.nodeSize;
      });

      const moving = offsets[draggedIdx];
      const target = offsets[targetIdx];
      if (!moving || !target) return;

      const rawInsertPos = position === 'before' ? target.start : target.end;
      tr.delete(moving.start, moving.end);
      const mappedPos = tr.mapping.map(rawInsertPos);
      tr.insert(mappedPos, moving.node);
      editor.view.dispatch(tr);
    };

    const onWindowDragEnd = () => {
      stopAutoScroll();
      dragStateRef.current.draggedIdx = null;
      setDropLine(null);
    };

    window.addEventListener('dragover', onWindowDragOver);
    window.addEventListener('drop', onWindowDrop);
    window.addEventListener('dragend', onWindowDragEnd);
    return () => {
      window.removeEventListener('dragover', onWindowDragOver);
      window.removeEventListener('drop', onWindowDrop);
      window.removeEventListener('dragend', onWindowDragEnd);
    };
  }, [editor]);

  return (
    <div
      ref={scrollContainerRef}
      onMouseDown={handleCanvasMouseDown}
      onMouseMove={handleScrollMouseMove}
      onScroll={() => {
        setHoveredBlockIndex(null);
        setHandlePos(null);
      }}
      className="flex-1 overflow-y-auto px-14 py-9 relative"
    >
      <div ref={sheetRef} className="max-w-3xl mx-auto">
        <EditorContent editor={editor} />
      </div>

      <input
        id="folio-image-upload"
        name="folio-image-upload"
        ref={imageInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) insertLocalImage(file);
          e.target.value = '';
        }}
      />

      <SlashCommandMenu
        editor={editor}
        onPickImage={() => imageInputRef.current?.click()}
      />

      {handlePos && (
        <button
          type="button"
          draggable
          onDragStart={handleDragStart}
          style={{ left: handlePos.left, top: handlePos.top }}
          title="Drag to reorder block"
          className="fixed z-40 w-5 h-6 rounded hover:bg-gray-100 text-gray-400 hover:text-gray-800 text-sm tracking-tighter flex items-center justify-center cursor-grab active:cursor-grabbing select-none"
        >
          ⋮⋮
        </button>
      )}

      {dropLine && (
        <div
          style={{ left: dropLine.left, width: dropLine.width, top: dropLine.top }}
          className="fixed z-50 h-[3px] bg-blue-600 rounded pointer-events-none shadow-xs"
        />
      )}
    </div>
  );
}