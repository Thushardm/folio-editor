import React, { useState, useEffect } from 'react';
import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer, NodeViewWrapper } from '@tiptap/react';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';

function useResolvedAssetSrc(src, assetPath, provider) {
  const [resolved, setResolved] = useState(src || '');

  useEffect(() => {
    let cancelled = false;
    if (assetPath && provider?.readAssetUrl) {
      provider.readAssetUrl(assetPath).then((url) => {
        if (!cancelled && url) setResolved(url);
      });
    } else {
      setResolved(src || '');
    }
    return () => {
      cancelled = true;
    };
  }, [src, assetPath, provider]);

  return resolved;
}

/**
 * 1. StandaloneImage NodeView:
 *    - Always a full-width centered horizontal block (`group: 'block'`)
 *    - Never sits side-by-side with other images or wraps text
 */
function StandaloneImageView({ node, updateAttributes, extension }) {
  const { src, assetPath, alt, width } = node.attrs;
  const provider = extension.options.getProvider?.();
  const displaySrc = useResolvedAssetSrc(src, assetPath, provider);

  const startResize = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const imgEl = e.currentTarget.parentElement?.querySelector('img');
    if (!imgEl) return;

    const startX = e.clientX;
    const startW = imgEl.getBoundingClientRect().width;
    const maxW = imgEl.closest('.folio-prosemirror')?.getBoundingClientRect().width || 720;

    const onMove = (moveEvt) => {
      const nextW = Math.max(80, Math.min(maxW, Math.round(startW + (moveEvt.clientX - startX))));
      updateAttributes({ width: `${nextW}px` });
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <NodeViewWrapper as="figure" className="folio-image-block group">
      <div className="relative inline-block max-w-full leading-none">
        <img
          src={displaySrc}
          data-asset-path={assetPath || undefined}
          alt={alt || 'image'}
          style={width ? { width } : undefined}
          className="folio-embedded-img block max-w-full min-w-[80px] h-auto rounded-lg border border-gray-200"
        />
        <button
          type="button"
          onMouseDown={startResize}
          title="Drag to resize image"
          className="opacity-0 group-hover:opacity-100 transition-opacity absolute right-1.5 bottom-1.5 w-3 h-3 rounded-xs bg-blue-600 border-2 border-white shadow cursor-nwse-resize"
        />
      </div>
    </NodeViewWrapper>
  );
}

export const StandaloneImage = Node.create({
  name: 'standaloneImage',
  group: 'block',
  atom: true,
  draggable: true,

  addOptions() {
    return { getProvider: () => null };
  },

  addAttributes() {
    return {
      src: { default: '' },
      assetPath: { default: '' },
      alt: { default: 'image' },
      width: { default: '' },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'figure.folio-image-block',
        getAttrs: (dom) => {
          const img = dom.querySelector('img');
          return {
            src: img?.getAttribute('src') || '',
            assetPath: img?.getAttribute('data-asset-path') || '',
            alt: img?.getAttribute('alt') || 'image',
            width: img?.getAttribute('data-width') || img?.style?.width || '',
          };
        },
      },
      {
        tag: 'img:not(.folio-cell-img)',
        getAttrs: (dom) => ({
          src: dom.getAttribute('src') || '',
          assetPath: dom.getAttribute('data-asset-path') || '',
          alt: dom.getAttribute('alt') || 'image',
          width: dom.getAttribute('data-width') || dom.style?.width || '',
        }),
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'figure',
      { class: 'folio-image-block' },
      [
        'img',
        mergeAttributes({
          class: 'folio-embedded-img',
          src: HTMLAttributes.src,
          'data-asset-path': HTMLAttributes.assetPath || undefined,
          'data-width': HTMLAttributes.width || undefined,
          style: HTMLAttributes.width ? `width: ${HTMLAttributes.width};` : undefined,
          alt: HTMLAttributes.alt || 'image',
        }),
      ],
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(StandaloneImageView);
  },
});

/**
 * 2. CellImage NodeView (allowed ONLY inside TableCell / TableHeader)
 */
function CellImageView({ node, updateAttributes, extension }) {
  const { src, assetPath, alt, width } = node.attrs;
  const provider = extension.options.getProvider?.();
  const displaySrc = useResolvedAssetSrc(src, assetPath, provider);

  const startResize = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const imgEl = e.currentTarget.parentElement?.querySelector('img');
    if (!imgEl) return;

    const startX = e.clientX;
    const startW = imgEl.getBoundingClientRect().width;
    const maxW = (imgEl.closest('td, th')?.getBoundingClientRect().width || 240) - 20;

    const onMove = (moveEvt) => {
      const nextW = Math.max(48, Math.min(maxW, Math.round(startW + (moveEvt.clientX - startX))));
      updateAttributes({ width: `${nextW}px` });
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <NodeViewWrapper as="div" className="relative inline-block max-w-full my-1 leading-none group">
      <img
        src={displaySrc}
        data-asset-path={assetPath || undefined}
        alt={alt || 'cell-image'}
        style={width ? { width } : undefined}
        className="folio-cell-img block max-w-full min-w-[48px] h-auto rounded-md border border-gray-200"
      />
      <button
        type="button"
        onMouseDown={startResize}
        title="Drag to resize image"
        className="opacity-0 group-hover:opacity-100 transition-opacity absolute right-1 bottom-1 w-2.5 h-2.5 rounded-xs bg-blue-600 border border-white shadow cursor-nwse-resize"
      />
    </NodeViewWrapper>
  );
}

export const CellImage = Node.create({
  name: 'cellImage',
  group: 'block',
  atom: true,

  addOptions() {
    return { getProvider: () => null };
  },

  addAttributes() {
    return {
      src: { default: '' },
      assetPath: { default: '' },
      alt: { default: 'image' },
      width: { default: '' },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'img.folio-cell-img',
        getAttrs: (dom) => ({
          src: dom.getAttribute('src') || '',
          assetPath: dom.getAttribute('data-asset-path') || '',
          alt: dom.getAttribute('alt') || 'image',
          width: dom.getAttribute('data-width') || dom.style?.width || '',
        }),
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'img',
      mergeAttributes({
        class: 'folio-cell-img',
        src: HTMLAttributes.src,
        'data-asset-path': HTMLAttributes.assetPath || undefined,
        'data-width': HTMLAttributes.width || undefined,
        style: HTMLAttributes.width ? `width: ${HTMLAttributes.width};` : undefined,
        alt: HTMLAttributes.alt || 'image',
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(CellImageView);
  },
});

/**
 * 3. Callout Block Extension (`> [!NOTE]`):
 *    - Schema restricts inner content to text/list/code blocks (NO nested tables, callouts, or standalone images)
 */
export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: '(paragraph | bulletList | orderedList | taskList | codeBlock | blockquote)+',
  draggable: true,

  addAttributes() {
    return {
      calloutType: { default: 'NOTE' },
    };
  },

  parseHTML() {
    return [{ tag: 'div.folio-callout' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes({
        class: 'folio-callout',
        'data-callout-type': HTMLAttributes.calloutType,
      }),
      ['span', { class: 'select-none text-base leading-7', contenteditable: 'false' }, '💡'],
      ['div', { class: 'folio-callout-body' }, 0],
    ];
  },
});

/**
 * 4. TableRow, TableCell, TableHeader & Native TipTap Table
 *    - Keep TipTap's native `TableView` untouched so `prosemirror-tables` manages `<colgroup>` and
 *      unbounded column widths cleanly without React re-render conflicts.
 *    - Top-left corner selector button + Bottom-right drag-to-expand handle (drag down to add rows
 *      matching last row's height, drag right to add columns matching last column's width).
 */
export const FolioTableRow = TableRow.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      height: {
        default: null,
        parseHTML: (el) => el.style?.height || el.getAttribute('data-height') || null,
        renderHTML: (attrs) =>
          attrs.height ? { style: `height: ${attrs.height};`, 'data-height': attrs.height } : {},
      },
    };
  },
});

export const FolioTableCell = TableCell.extend({
  content: 'block+',
});

export const FolioTableHeader = TableHeader.extend({
  content: 'block+',
});

const tableControlsPluginKey = new PluginKey('folioTableControls');

export const FolioTable = Table.extend({
  draggable: true,

  addProseMirrorPlugins() {
    const parentPlugins = this.parent?.() || [];
    const tiptapEditor = this.editor;

    const controlsPlugin = new Plugin({
      key: tableControlsPluginKey,
      view(editorView) {
        let activeWrapper = null;
        let selectedWrapper = null;
        let isExpanding = false;

        // Top-left corner whole-table selector
        const cornerBtn = document.createElement('button');
        cornerBtn.type = 'button';
        cornerBtn.className = 'folio-tbl-corner-btn';
        cornerBtn.title = 'Select entire table (press Delete to remove)';

        // Bottom-right drag-to-expand handle (drag down for rows, drag right for columns)
        const expandHandle = document.createElement('button');
        expandHandle.type = 'button';
        expandHandle.className = 'folio-tbl-expand-handle';
        expandHandle.title = 'Drag down to add rows, drag right to add columns (click to add 1 row)';

        const hideControls = () => {
          if (isExpanding) return;
          cornerBtn.style.display = 'none';
          expandHandle.style.display = 'none';
          activeWrapper = null;
        };

        const positionControls = (wrapper) => {
          if (!wrapper || !document.body.contains(wrapper)) {
            hideControls();
            return;
          }
          activeWrapper = wrapper;
          const r = wrapper.getBoundingClientRect();

          cornerBtn.style.display = 'block';
          cornerBtn.style.left = `${r.left - 14}px`;
          cornerBtn.style.top = `${r.top - 14}px`;

          expandHandle.style.display = 'flex';
          expandHandle.style.left = `${r.right - 7}px`;
          expandHandle.style.top = `${r.bottom - 7}px`;
        };

        const clearSelectedTable = () => {
          if (selectedWrapper) {
            selectedWrapper.classList.remove('table-selected');
            selectedWrapper = null;
          }
        };

        const findTableInfo = (wrapper) => {
          if (!wrapper) return null;
          const tableEl = wrapper.querySelector('table');
          if (!tableEl) return null;
          const pos = editorView.posAtDOM(tableEl, 0);
          if (pos == null) return null;
          const $pos = editorView.state.doc.resolve(pos);
          for (let d = $pos.depth; d >= 1; d--) {
            if ($pos.node(d).type.name === 'table') {
              return { pos: $pos.before(d), node: $pos.node(d) };
            }
          }
          return null;
        };

        const appendRowWithHeight = (wrapper, targetHeightPx) => {
          const info = findTableInfo(wrapper);
          if (!info) return;
          const endCellPos = info.pos + info.node.nodeSize - 3;
          editorView.dispatch(
            editorView.state.tr.setSelection(
              TextSelection.near(editorView.state.doc.resolve(endCellPos))
            )
          );
          tiptapEditor.chain().focus().addRowAfter().run();

          if (targetHeightPx) {
            const updatedInfo = findTableInfo(wrapper);
            if (updatedInfo) {
              let offset = updatedInfo.pos + 1;
              const lastIdx = updatedInfo.node.childCount - 1;
              updatedInfo.node.forEach((rowNode, _off, idx) => {
                if (idx === lastIdx) {
                  editorView.dispatch(
                    editorView.state.tr.setNodeMarkup(offset, undefined, {
                      ...rowNode.attrs,
                      height: `${Math.round(targetHeightPx)}px`,
                    })
                  );
                }
                offset += rowNode.nodeSize;
              });
            }
          }
        };

        const appendColumnWithWidth = (wrapper, targetWidthPx) => {
          const info = findTableInfo(wrapper);
          if (!info) return;
          const endCellPos = info.pos + info.node.nodeSize - 3;
          editorView.dispatch(
            editorView.state.tr.setSelection(
              TextSelection.near(editorView.state.doc.resolve(endCellPos))
            )
          );
          tiptapEditor.chain().focus().addColumnAfter().run();

          if (targetWidthPx) {
            const updatedInfo = findTableInfo(wrapper);
            if (updatedInfo) {
              const w = Math.round(targetWidthPx);
              let tr = editorView.state.tr;
              let rowOffset = updatedInfo.pos + 1;
              updatedInfo.node.forEach((rowNode) => {
                let cellOffset = rowOffset + 1;
                const lastCellIdx = rowNode.childCount - 1;
                rowNode.forEach((cellNode, _cOff, cIdx) => {
                  if (cIdx === lastCellIdx) {
                    tr = tr.setNodeMarkup(cellOffset, undefined, {
                      ...cellNode.attrs,
                      colwidth: [w],
                    });
                  }
                  cellOffset += cellNode.nodeSize;
                });
                rowOffset += rowNode.nodeSize;
              });
              editorView.dispatch(tr);
            }
          }
        };

        cornerBtn.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!activeWrapper) return;
          if (selectedWrapper === activeWrapper) {
            clearSelectedTable();
          } else {
            clearSelectedTable();
            selectedWrapper = activeWrapper;
            selectedWrapper.classList.add('table-selected');
          }
        });

        // Bottom-right corner drag-to-expand listener
        expandHandle.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!activeWrapper) return;

          const wrapper = activeWrapper;
          const tableEl = wrapper.querySelector('table');
          if (!tableEl) return;

          isExpanding = true;
          expandHandle.classList.add('active');

          const rows = Array.from(tableEl.querySelectorAll('tr'));
          const lastRow = rows[rows.length - 1];
          const lastRowCells = lastRow ? Array.from(lastRow.children) : [];
          const lastCell = lastRowCells[lastRowCells.length - 1];

          // Capture template dimensions from the bottom-right row & column
          const templateRowHeight = Math.max(36, lastRow?.getBoundingClientRect().height || 40);
          const templateColWidth = Math.max(96, lastCell?.getBoundingClientRect().width || 150);

          const startX = e.clientX;
          const startY = e.clientY;
          let addedRows = 0;
          let addedCols = 0;
          let moved = false;

          const onDragMove = (moveEvt) => {
            const dx = moveEvt.clientX - startX;
            const dy = moveEvt.clientY - startY;
            if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;

            const desiredRows = Math.max(0, Math.floor(dy / templateRowHeight));
            const desiredCols = Math.max(0, Math.floor(dx / templateColWidth));

            while (addedRows < desiredRows) {
              appendRowWithHeight(wrapper, templateRowHeight);
              addedRows += 1;
            }
            while (addedCols < desiredCols) {
              appendColumnWithWidth(wrapper, templateColWidth);
              addedCols += 1;
              // Auto-scroll horizontal wrapper rightward so newly added columns stay in view
              wrapper.scrollLeft = wrapper.scrollWidth;
            }

            requestAnimationFrame(() => positionControls(wrapper));
          };

          const onDragUp = () => {
            window.removeEventListener('mousemove', onDragMove);
            window.removeEventListener('mouseup', onDragUp);
            isExpanding = false;
            expandHandle.classList.remove('active');

            // Plain click without dragging appends 1 row matching the last row's height
            if (!moved) {
              appendRowWithHeight(wrapper, templateRowHeight);
            }
            requestAnimationFrame(() => positionControls(wrapper));
          };

          window.addEventListener('mousemove', onDragMove);
          window.addEventListener('mouseup', onDragUp);
        });

        document.body.appendChild(cornerBtn);
        document.body.appendChild(expandHandle);
        hideControls();

        const onMouseMove = (e) => {
          if (isExpanding) return;
          const wrapper = e.target.closest?.('.tableWrapper');
          if (wrapper && editorView.dom.contains(wrapper)) {
            positionControls(wrapper);
          } else if (e.target !== cornerBtn && e.target !== expandHandle) {
            hideControls();
          }

          // Show row-resize cursor near bottom edge of any cell
          const cell = e.target.closest?.('td, th');
          if (cell && editorView.dom.contains(cell)) {
            const rect = cell.getBoundingClientRect();
            if (rect.bottom - e.clientY <= 4 && rect.bottom - e.clientY >= 0) {
              cell.style.cursor = 'row-resize';
            } else if (!editorView.dom.classList.contains('resize-cursor')) {
              cell.style.cursor = '';
            }
          }
        };

        const onMouseDown = (e) => {
          if (
            selectedWrapper &&
            e.target !== cornerBtn &&
            !selectedWrapper.contains(e.target)
          ) {
            clearSelectedTable();
          }

          // Row bottom-border height drag
          const cell = e.target.closest?.('td, th');
          const tr = cell?.closest('tr');
          const wrapper = cell?.closest('.tableWrapper');
          if (!cell || !tr || !wrapper || !editorView.dom.contains(cell)) return;

          const rect = cell.getBoundingClientRect();
          if (rect.bottom - e.clientY > 4 || rect.bottom - e.clientY < 0) return;

          e.preventDefault();
          e.stopPropagation();

          const startY = e.clientY;
          const startH = tr.getBoundingClientRect().height;
          const info = findTableInfo(wrapper);
          const allRows = Array.from(wrapper.querySelectorAll('tr'));
          const rowIndex = allRows.indexOf(tr);

          const onDragMove = (moveEvt) => {
            const nextH = Math.max(36, Math.round(startH + (moveEvt.clientY - startY)));
            tr.style.height = `${nextH}px`;
            positionControls(wrapper);
          };

          const onDragUp = (upEvt) => {
            window.removeEventListener('mousemove', onDragMove);
            window.removeEventListener('mouseup', onDragUp);
            const finalH = Math.max(36, Math.round(startH + (upEvt.clientY - startY)));

            if (info && rowIndex !== -1) {
              let offset = info.pos + 1;
              info.node.forEach((rowNode, _off, idx) => {
                if (idx === rowIndex) {
                  editorView.dispatch(
                    editorView.state.tr.setNodeMarkup(offset, undefined, {
                      ...rowNode.attrs,
                      height: `${finalH}px`,
                    })
                  );
                }
                offset += rowNode.nodeSize;
              });
            }
          };

          window.addEventListener('mousemove', onDragMove);
          window.addEventListener('mouseup', onDragUp);
        };

        const onKeyDown = (e) => {
          if (selectedWrapper && (e.key === 'Backspace' || e.key === 'Delete')) {
            e.preventDefault();
            const info = findTableInfo(selectedWrapper);
            clearSelectedTable();
            hideControls();
            if (info) {
              editorView.dispatch(
                editorView.state.tr.delete(info.pos, info.pos + info.node.nodeSize)
              );
            }
          } else if (selectedWrapper && e.key === 'Escape') {
            clearSelectedTable();
          }
        };

        const scrollContainer = editorView.dom.closest('.overflow-y-auto');
        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mousedown', onMouseDown, true);
        window.addEventListener('keydown', onKeyDown);
        scrollContainer?.addEventListener('scroll', hideControls);

        return {
          update() {
            if (activeWrapper) positionControls(activeWrapper);
          },
          destroy() {
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mousedown', onMouseDown, true);
            window.removeEventListener('keydown', onKeyDown);
            scrollContainer?.removeEventListener('scroll', hideControls);
            cornerBtn.remove();
            expandHandle.remove();
          },
        };
      },
    });

    return [...parentPlugins, controlsPlugin];
  },
});