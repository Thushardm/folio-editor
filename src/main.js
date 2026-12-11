import { LocalFsProvider, loadPersistedHandle } from './storage/LocalFsProvider.js';
import { OpfsProvider } from './storage/OpfsProvider.js';
import {
  htmlToMarkdown,
  markdownToHtml,
  buildQuipTableHtml,
  buildStandaloneImageHtml
} from './editor/markdownSerializer.js';
import { initSlashCommands } from './editor/slashCommands.js';

const state = {
  provider: null,
  tree: [],
  targetFolder: '',        // '' = root, or 'Projects/Q4'
  activeDocPath: null,
  versions: [],
  selectedVersion: null,
  historyTab: 'rendered',
  saveTimer: null,
  selectedTableWrap: null, // Tracks table selected via top-left diagonal corner handle
  hoveredBlock: null,      // Top-level logical block currently hovered for '⋮⋮' drag handle
  draggedBlock: null,      // Top-level logical block currently being dragged
  dropTargetBlock: null,
  dropPosition: 'after',   // 'before' | 'after'
  autoScrollRaf: null,
  autoScrollVelocity: 0
};

// DOM References
const el = {
  storageBadge: document.getElementById('storageBadge'),
  rootFolderLabel: document.getElementById('rootFolderLabel'),
  reconnectBanner: document.getElementById('reconnectBanner'),
  reconnectFolderName: document.getElementById('reconnectFolderName'),
  btnReconnect: document.getElementById('btnReconnect'),
  targetFolderLabel: document.getElementById('targetFolderLabel'),
  treeContainer: document.getElementById('treeContainer'),
  searchInput: document.getElementById('searchInput'),
  breadcrumbs: document.getElementById('breadcrumbs'),
  saveStatus: document.getElementById('saveStatus'),
  versionCount: document.getElementById('versionCount'),
  emptyState: document.getElementById('emptyState'),
  editorScrollArea: document.getElementById('editorScrollArea'),
  editorSheet: document.getElementById('editorSheet'),
  docTitleInput: document.getElementById('docTitleInput'),
  docMeta: document.getElementById('docMeta'),
  editorBody: document.getElementById('editorBody'),
  wordCount: document.getElementById('wordCount'),
  activeDocPath: document.getElementById('activeDocPath'),
  historyDrawer: document.getElementById('historyDrawer'),
  versionList: document.getElementById('versionList'),
  versionPreviewMeta: document.getElementById('versionPreviewMeta'),
  versionPreviewContent: document.getElementById('versionPreviewContent'),
  btnRestoreVersion: document.getElementById('btnRestoreVersion'),
  imageFileInput: document.getElementById('imageFileInput'),
  blockDragHandle: document.getElementById('blockDragHandle'),
  blockDropIndicator: document.getElementById('blockDropIndicator')
};

function serializeForPath(relPath, html) {
  return relPath.endsWith('.md') ? htmlToMarkdown(html) : html;
}

function deserializeForPath(relPath, rawContent) {
  return relPath.endsWith('.md') ? markdownToHtml(rawContent) : rawContent;
}

// Lightweight fallback if OPFS is unavailable
function createMemoryFallbackProvider() {
  const files = new Map([
    [
      'Notes/Welcome.md',
      '# Welcome to Folio\n\nClick **Open Folder** on `http://localhost:5173` in Chrome or Edge to connect a real local directory.\n'
    ]
  ]);
  const assets = new Map();
  const versions = new Map();

  return {
    id: 'memory-sandbox',
    label: 'Memory Sandbox',
    rootName: 'Temp Workspace',
    async listTree() {
      const folders = new Map();
      const rootItems = [];
      for (const path of files.keys()) {
        const parts = path.split('/');
        if (parts.length > 1) {
          const dir = parts[0];
          if (!folders.has(dir)) {
            const folderNode = { type: 'folder', name: dir, path: dir, children: [] };
            folders.set(dir, folderNode);
            rootItems.push(folderNode);
          }
          folders.get(dir).children.push({ type: 'doc', name: parts.slice(1).join('/'), path });
        } else {
          rootItems.push({ type: 'doc', name: path, path });
        }
      }
      return rootItems;
    },
    async readDoc(relPath) { return files.get(relPath) || ''; },
    async writeDoc(relPath, content) { files.set(relPath, content); },
    async writeAsset(relPath, blob) {
      const url = URL.createObjectURL(blob);
      assets.set(relPath, url);
      return url;
    },
    async readAssetUrl(relPath) { return assets.get(relPath) || ''; },
    async createFolder(relPath) { files.set(`${relPath}/.keep`, ''); },
    async deleteEntry(relPath) {
      for (const k of Array.from(files.keys())) {
        if (k === relPath || k.startsWith(`${relPath}/`)) files.delete(k);
      }
    },
    async renameEntry(oldPath, newPath) {
      const c = files.get(oldPath) || '';
      files.set(newPath, c);
      files.delete(oldPath);
    },
    async listVersions(docKey) { return versions.get(docKey) || []; },
    async saveVersion(docKey, snap) {
      const list = versions.get(docKey) || [];
      list.unshift(snap);
      versions.set(docKey, list);
    },
    async readVersion(docKey, versionId) {
      return (versions.get(docKey) || []).find((v) => v.id === versionId);
    }
  };
}

// --- Caret Placement & Empty-Space Click Recovery ---
function placeCaretAtStart(elTarget) {
  const sel = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(elTarget);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

function placeCaretAtEnd(elTarget) {
  const sel = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(elTarget);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

/**
 * Resolves the last available editable insertion point in the document.
 * If the document is empty or ends with a non-editable block (such as an image),
 * appends a fresh paragraph so the user can type immediately and press Enter for new blocks.
 */
function focusLastAvailablePoint() {
  el.editorBody.focus();

  let blocks = Array.from(el.editorBody.children);
  if (blocks.length === 0) {
    const p = document.createElement('p');
    p.innerHTML = '<br>';
    el.editorBody.appendChild(p);
    placeCaretAtStart(p);
    return;
  }

  const lastBlock = blocks[blocks.length - 1];

  // If the last block is an image figure or horizontal rule, create/focus a trailing paragraph after it
  if (lastBlock.classList.contains('folio-image-block') || lastBlock.tagName === 'HR') {
    const p = document.createElement('p');
    p.innerHTML = '<br>';
    lastBlock.after(p);
    placeCaretAtStart(p);
    scheduleSave();
    return;
  }

  // If the last block is a table, place cursor at the end of its bottom-right cell
  if (lastBlock.classList.contains('folio-table-wrap')) {
    const cells = lastBlock.querySelectorAll('td, th');
    const lastCell = cells[cells.length - 1];
    if (lastCell) {
      placeCaretAtEnd(lastCell);
      return;
    }
  }

  // If the last block is a callout, place cursor at the end of its callout-body
  if (lastBlock.classList.contains('folio-callout')) {
    const body = lastBlock.querySelector('.callout-body');
    if (body) {
      placeCaretAtEnd(body);
      return;
    }
  }

  // If the last block is a list, place cursor at the end of its last <li>
  if (lastBlock.tagName === 'UL' || lastBlock.tagName === 'OL') {
    const items = lastBlock.querySelectorAll('li');
    const lastLi = items[items.length - 1];
    if (lastLi) {
      placeCaretAtEnd(lastLi);
      return;
    }
  }

  // If the last block is a checklist item, place cursor at the end of its text span
  if (lastBlock.classList.contains('checklist-item')) {
    const span = lastBlock.querySelector('span') || lastBlock;
    placeCaretAtEnd(span);
    return;
  }

  // Otherwise (paragraph, heading, blockquote, pre), place cursor at the end of that last block
  placeCaretAtEnd(lastBlock);
}

/**
 * Ensures clicking empty space below the last block (either inside editorBody's min-height
 * padding or in the scroll canvas below editorSheet) jumps straight to the last available point.
 */
function initEmptySpaceFocus() {
  el.editorScrollArea.addEventListener('mousedown', (e) => {
    if (!state.activeDocPath || el.editorSheet.classList.contains('hidden')) return;
    if (e.target.closest('button, input, select, .block-drag-handle, .table-resize-handle, .img-resize-handle')) {
      return;
    }

    const blocks = Array.from(el.editorBody.children);
    if (blocks.length === 0) {
      if (e.target === el.editorScrollArea || e.target === el.editorSheet || e.target === el.editorBody) {
        e.preventDefault();
        focusLastAvailablePoint();
      }
      return;
    }

    const lastRect = blocks[blocks.length - 1].getBoundingClientRect();
    // Clicked strictly below the bottom-most logical block
    if (e.clientY > lastRect.bottom + 4) {
      e.preventDefault();
      clearTableSelection();
      focusLastAvailablePoint();
    }
  });
}

// --- Top-Level Logical Block Helpers & Bidirectional Notion-Style Reordering ('⋮⋮') ---
function getTopLevelBlock(node) {
  if (!node) return null;
  let cur = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
  while (cur && cur !== el.editorBody && cur.parentElement !== el.editorBody) {
    cur = cur.parentElement;
  }
  return cur && cur.parentElement === el.editorBody ? cur : null;
}

function positionDragHandleForBlock(block) {
  if (!block || !el.editorBody.contains(block)) {
    state.hoveredBlock = null;
    el.blockDragHandle.classList.add('hidden');
    return;
  }
  state.hoveredBlock = block;
  const rect = block.getBoundingClientRect();
  const scrollRect = el.editorScrollArea.getBoundingClientRect();
  if (rect.bottom < scrollRect.top || rect.top > scrollRect.bottom) {
    el.blockDragHandle.classList.add('hidden');
    return;
  }
  el.blockDragHandle.style.left = `${Math.max(8, rect.left - 28)}px`;
  el.blockDragHandle.style.top = `${rect.top + 3}px`;
  el.blockDragHandle.classList.remove('hidden');
}

function stopAutoScroll() {
  state.autoScrollVelocity = 0;
  if (state.autoScrollRaf) {
    cancelAnimationFrame(state.autoScrollRaf);
    state.autoScrollRaf = null;
  }
}

function startAutoScrollLoop() {
  if (state.autoScrollRaf) return;
  const step = () => {
    if (!state.draggedBlock || state.autoScrollVelocity === 0) {
      state.autoScrollRaf = null;
      return;
    }
    el.editorScrollArea.scrollTop += state.autoScrollVelocity;
    state.autoScrollRaf = requestAnimationFrame(step);
  };
  state.autoScrollRaf = requestAnimationFrame(step);
}

/**
 * Checks whether dropping `draggedBlock` at (`targetBlock`, `position`) would actually move it,
 * enforcing the boundary rule that the first block cannot move further up and the last block
 * cannot move further down, while allowing any block to move freely in both valid directions.
 */
function isValidBlockDrop(draggedBlock, targetBlock, position) {
  if (!draggedBlock || !targetBlock || draggedBlock === targetBlock) return false;
  const blocks = Array.from(el.editorBody.children);
  const dragIdx = blocks.indexOf(draggedBlock);
  const targetIdx = blocks.indexOf(targetBlock);
  if (dragIdx === -1 || targetIdx === -1) return false;

  // Already first component: cannot move higher
  if (dragIdx === 0 && targetIdx === 0 && position === 'before') return false;
  // Already last component: cannot move lower
  if (dragIdx === blocks.length - 1 && targetIdx === blocks.length - 1 && position === 'after') {
    return false;
  }

  const destIdx = position === 'before' ? targetIdx : targetIdx + 1;
  // Dropping right before or right after its current slot is a no-op
  return destIdx !== dragIdx && destIdx !== dragIdx + 1;
}

function updateDragAutoScroll(clientY) {
  if (!state.draggedBlock) {
    stopAutoScroll();
    return;
  }
  const blocks = Array.from(el.editorBody.children);
  const dragIdx = blocks.indexOf(state.draggedBlock);
  const isFirst = dragIdx === 0;
  const isLast = dragIdx === blocks.length - 1;

  const scrollRect = el.editorScrollArea.getBoundingClientRect();
  const hotZone = 72;
  const maxSpeed = 16;

  if (clientY < scrollRect.top + hotZone && !isFirst) {
    const ratio = Math.min(1, (scrollRect.top + hotZone - clientY) / hotZone);
    state.autoScrollVelocity = -Math.ceil(ratio * maxSpeed);
    startAutoScrollLoop();
  } else if (clientY > scrollRect.bottom - hotZone && !isLast) {
    const ratio = Math.min(1, (clientY - (scrollRect.bottom - hotZone)) / hotZone);
    state.autoScrollVelocity = Math.ceil(ratio * maxSpeed);
    startAutoScrollLoop();
  } else {
    stopAutoScroll();
  }
}

function initBlockDragAndDrop() {
  // Show '⋮⋮' handle beside whichever logical block the pointer hovers over
  el.editorScrollArea.addEventListener('mousemove', (e) => {
    if (state.draggedBlock) return;
    if (e.target === el.blockDragHandle) return;

    const directBlock = getTopLevelBlock(e.target);
    if (directBlock) {
      positionDragHandleForBlock(directBlock);
      return;
    }

    const sheetRect = el.editorSheet.getBoundingClientRect();
    if (e.clientX >= sheetRect.left - 42 && e.clientX <= sheetRect.right) {
      const blocks = Array.from(el.editorBody.children);
      const match = blocks.find((b) => {
        const r = b.getBoundingClientRect();
        return e.clientY >= r.top - 4 && e.clientY <= r.bottom + 4;
      });
      if (match) {
        positionDragHandleForBlock(match);
        return;
      }
    }

    el.blockDragHandle.classList.add('hidden');
    state.hoveredBlock = null;
  });

  el.editorScrollArea.addEventListener('scroll', () => {
    if (state.hoveredBlock && !state.draggedBlock) {
      positionDragHandleForBlock(state.hoveredBlock);
    }
  });

  el.blockDragHandle.addEventListener('dragstart', (e) => {
    if (!state.hoveredBlock) {
      e.preventDefault();
      return;
    }
    const blocks = Array.from(el.editorBody.children);
    // If there is only 1 component in the entire doc, nothing to reorder
    if (blocks.length <= 1) {
      e.preventDefault();
      return;
    }

    state.draggedBlock = state.hoveredBlock;
    state.draggedBlock.classList.add('block-dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', 'folio-block-move');
  });

  el.blockDragHandle.addEventListener('dragend', () => {
    stopAutoScroll();
    if (state.draggedBlock) {
      state.draggedBlock.classList.remove('block-dragging');
    }
    state.draggedBlock = null;
    state.dropTargetBlock = null;
    el.blockDropIndicator.classList.add('hidden');
  });

  // Listen on window during dragover so auto-scroll works even near top/bottom viewport edges
  window.addEventListener('dragover', (e) => {
    if (!state.draggedBlock) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';

    updateDragAutoScroll(e.clientY);

    const allBlocks = Array.from(el.editorBody.children);
    const dragIdx = allBlocks.indexOf(state.draggedBlock);
    const otherBlocks = allBlocks.filter((b) => b !== state.draggedBlock);
    if (otherBlocks.length === 0) return;

    let target = getTopLevelBlock(e.target);
    if (!target || target === state.draggedBlock) {
      let minDist = Infinity;
      for (const b of otherBlocks) {
        const r = b.getBoundingClientRect();
        const mid = (r.top + r.bottom) / 2;
        const d = Math.abs(e.clientY - mid);
        if (d < minDist) {
          minDist = d;
          target = b;
        }
      }
    }

    if (!target) return;
    const rect = target.getBoundingClientRect();
    let position = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';

    // Clamp top/bottom edge cases:
    // - Topmost block (dragIdx === 0) can only move downward
    // - Bottommost block (dragIdx === allBlocks.length - 1) can only move upward
    if (dragIdx === 0 && target === otherBlocks[0] && position === 'before') {
      position = 'after';
    }
    if (
      dragIdx === allBlocks.length - 1 &&
      target === otherBlocks[otherBlocks.length - 1] &&
      position === 'after'
    ) {
      position = 'before';
    }

    if (!isValidBlockDrop(state.draggedBlock, target, position)) {
      state.dropTargetBlock = null;
      el.blockDropIndicator.classList.add('hidden');
      return;
    }

    state.dropTargetBlock = target;
    state.dropPosition = position;

    const lineY = position === 'before' ? rect.top - 2 : rect.bottom + 2;
    el.blockDropIndicator.style.left = `${rect.left}px`;
    el.blockDropIndicator.style.width = `${rect.width}px`;
    el.blockDropIndicator.style.top = `${lineY}px`;
    el.blockDropIndicator.classList.remove('hidden');
  });

  window.addEventListener('drop', (e) => {
    if (!state.draggedBlock) return;
    e.preventDefault();
    e.stopPropagation();
    stopAutoScroll();

    const { draggedBlock, dropTargetBlock, dropPosition } = state;
    el.blockDropIndicator.classList.add('hidden');
    draggedBlock.classList.remove('block-dragging');

    if (dropTargetBlock && isValidBlockDrop(draggedBlock, dropTargetBlock, dropPosition)) {
      if (dropPosition === 'before') {
        dropTargetBlock.before(draggedBlock);
      } else {
        dropTargetBlock.after(draggedBlock);
      }
      positionDragHandleForBlock(draggedBlock);
      updateCounts();
      scheduleSave();
    }

    state.draggedBlock = null;
    state.dropTargetBlock = null;
  });
}

// --- Interactive Resizing for Tables (Horizontal) & Images (Corner Width) ---
function initResizableBlocks() {
  el.editorBody.addEventListener('mousedown', (e) => {
    const tableHandle = e.target.closest('.table-resize-handle');
    if (tableHandle) {
      e.preventDefault();
      e.stopPropagation();
      const wrap = tableHandle.closest('.folio-table-wrap');
      if (!wrap) return;

      const startX = e.clientX;
      const startWidth = wrap.getBoundingClientRect().width;
      const maxParentWidth = el.editorBody.getBoundingClientRect().width;

      const onMove = (moveEvt) => {
        const nextWidth = Math.max(260, Math.min(maxParentWidth, startWidth + (moveEvt.clientX - startX)));
        wrap.style.width = `${Math.round(nextWidth)}px`;
      };

      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        scheduleSave();
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
      return;
    }

    const imgHandle = e.target.closest('.img-resize-handle');
    if (imgHandle) {
      e.preventDefault();
      e.stopPropagation();
      const container = imgHandle.closest('.folio-image-frame, .folio-cell-img-wrap');
      const img = container?.querySelector('img');
      if (!img) return;

      const startX = e.clientX;
      const startWidth = img.getBoundingClientRect().width;
      const maxContainer =
        img.closest('td, th')?.getBoundingClientRect().width - 24 ||
        el.editorBody.getBoundingClientRect().width;

      const onMove = (moveEvt) => {
        const nextWidth = Math.max(64, Math.min(maxContainer, startWidth + (moveEvt.clientX - startX)));
        const px = `${Math.round(nextWidth)}px`;
        img.style.width = px;
        img.setAttribute('data-width', px);
      };

      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        scheduleSave();
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    }
  });
}

// --- Block Insertion & Exit-on-Enter Handling ---
function insertTopLevelBlock(blockEl) {
  el.editorBody.focus();
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0 && el.editorBody.contains(sel.anchorNode)) {
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const block = getTopLevelBlock(range.startContainer);
    if (block) {
      block.after(blockEl);
      if (!block.textContent.trim() && block.tagName === 'P') {
        block.remove();
      }
    } else {
      el.editorBody.appendChild(blockEl);
    }
  } else {
    el.editorBody.appendChild(blockEl);
  }

  if (!blockEl.nextElementSibling) {
    const afterP = document.createElement('p');
    afterP.innerHTML = '<br>';
    blockEl.after(afterP);
  }
}

function exitBlockToNewParagraph(topBlock) {
  if (!topBlock) return;
  let nextEl = topBlock.nextElementSibling;
  if (!nextEl || nextEl.tagName !== 'P') {
    const p = document.createElement('p');
    p.innerHTML = '<br>';
    topBlock.after(p);
    nextEl = p;
  }
  placeCaretAtStart(nextEl);
  scheduleSave();
}

function insertCalloutBlock() {
  const callout = document.createElement('div');
  callout.className = 'folio-callout';
  callout.setAttribute('data-callout-type', 'NOTE');

  const icon = document.createElement('span');
  icon.className = 'callout-icon';
  icon.setAttribute('contenteditable', 'false');
  icon.textContent = '💡';

  const body = document.createElement('div');
  body.className = 'callout-body';
  body.setAttribute('data-placeholder', 'Write a callout note...');

  callout.appendChild(icon);
  callout.appendChild(body);

  insertTopLevelBlock(callout);
  placeCaretAtStart(body);
  updateCounts();
  scheduleSave();
}

function getActiveCalloutBody() {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  let node = sel.anchorNode;
  if (node && node.nodeType === Node.TEXT_NODE) node = node.parentElement;
  return node?.closest?.('.callout-body') || null;
}

function isCaretOnLastVisualLine(calloutBody) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return false;

  const range = sel.getRangeAt(0);
  const bodyRect = calloutBody.getBoundingClientRect();

  const afterRange = document.createRange();
  afterRange.setStart(range.endContainer, range.endOffset);
  afterRange.setEnd(calloutBody, calloutBody.childNodes.length);
  const trailingText = afterRange.toString();
  const fragment = afterRange.cloneContents();
  const hasTrailingBr = fragment.querySelector('br') !== null;

  if (hasTrailingBr) return false;
  if (trailingText.length === 0) return true;

  let caretRect = range.getBoundingClientRect();
  if (caretRect.height === 0) {
    const marker = document.createElement('span');
    marker.textContent = '\u200b';
    const clone = range.cloneRange();
    clone.insertNode(marker);
    caretRect = marker.getBoundingClientRect();
    marker.remove();
    calloutBody.normalize();
  }

  const lineHeight = parseFloat(getComputedStyle(calloutBody).lineHeight) || 24;
  return bodyRect.bottom - caretRect.bottom < lineHeight * 0.9;
}

function handleCalloutKeydown(e) {
  const calloutBody = getActiveCalloutBody();
  if (!calloutBody) return false;

  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return true;
    const range = sel.getRangeAt(0);
    range.deleteContents();

    // If the user presses Enter on an already-empty trailing line inside a callout,
    // move out of the callout onto a new paragraph below for the next component.
    const rawHtml = calloutBody.innerHTML;
    if (
      sel.isCollapsed &&
      isCaretOnLastVisualLine(calloutBody) &&
      (rawHtml === '' || rawHtml === '<br>' || rawHtml.endsWith('<br><br>'))
    ) {
      calloutBody.innerHTML = rawHtml.replace(/(<br>)+$/i, '');
      const calloutBox = calloutBody.closest('.folio-callout');
      exitBlockToNewParagraph(calloutBox);
      return true;
    }

    const br = document.createElement('br');
    range.insertNode(br);

    const afterRange = document.createRange();
    afterRange.setStartAfter(br);
    afterRange.setEnd(calloutBody, calloutBody.childNodes.length);
    if (afterRange.toString().length === 0 && !afterRange.cloneContents().querySelector('br')) {
      const trailingBr = document.createElement('br');
      br.after(trailingBr);
    }

    const nextRange = document.createRange();
    nextRange.setStartAfter(br);
    nextRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(nextRange);

    updateCounts();
    scheduleSave();
    return true;
  }

  if (e.key === 'ArrowDown' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
    if (!isCaretOnLastVisualLine(calloutBody)) {
      return false;
    }

    e.preventDefault();
    const calloutBox = calloutBody.closest('.folio-callout');
    exitBlockToNewParagraph(calloutBox);
    return true;
  }

  return false;
}

/**
 * Handles Enter inside tables:
 * - Ctrl/Cmd+Enter anywhere in a table exits out below the table to a new line.
 * - Pressing Enter when the caret is at the very end of the table's last cell moves out
 *   below the table onto a new line for the next component.
 */
function handleTableEnterKeydown(e) {
  if (e.key !== 'Enter' || e.shiftKey) return false;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return false;

  const activeCell = getCellElement(sel.anchorNode);
  if (!activeCell) return false;

  const wrap = activeCell.closest('.folio-table-wrap');
  if (!wrap) return false;

  if (e.ctrlKey || e.metaKey) {
    e.preventDefault();
    exitBlockToNewParagraph(wrap);
    return true;
  }

  const cells = Array.from(wrap.querySelectorAll('td, th'));
  const isLastCell = cells[cells.length - 1] === activeCell;
  if (isLastCell && sel.isCollapsed) {
    const range = sel.getRangeAt(0);
    const afterRange = document.createRange();
    afterRange.setStart(range.endContainer, range.endOffset);
    afterRange.setEnd(activeCell, activeCell.childNodes.length);
    if (afterRange.toString().trim().length === 0) {
      e.preventDefault();
      exitBlockToNewParagraph(wrap);
      return true;
    }
  }

  return false;
}

// --- Native Selection Highlighting & Deletion for Rows, Columns, or Entire Tables ---
function clearCellHighlights() {
  el.editorBody.querySelectorAll('.cell-selected').forEach((cell) => {
    cell.classList.remove('cell-selected');
  });
}

function clearTableSelection() {
  if (state.selectedTableWrap) {
    state.selectedTableWrap.classList.remove('table-selected');
    state.selectedTableWrap = null;
  }
  clearCellHighlights();
}

function selectWholeTable(tableWrap) {
  clearTableSelection();
  if (!tableWrap) return;
  window.getSelection()?.removeAllRanges();
  state.selectedTableWrap = tableWrap;
  tableWrap.classList.add('table-selected');
}

function getCellElement(node) {
  if (!node) return null;
  const elNode = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
  return elNode?.closest?.('td, th') || null;
}

function getSelectedTableBounds() {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;

  const range = sel.getRangeAt(0);
  const startCell = getCellElement(range.startContainer);
  const endCell = getCellElement(range.endContainer);

  if (!startCell || !endCell || startCell === endCell) return null;

  const wrap = startCell.closest('.folio-table-wrap');
  const table = wrap?.querySelector('table');
  if (!wrap || !table || endCell.closest('.folio-table-wrap') !== wrap) return null;

  const rows = Array.from(table.querySelectorAll('tr'));
  const totalRows = rows.length;
  const totalCols = rows[0]?.children.length || 0;

  const startRow = startCell.closest('tr');
  const endRow = endCell.closest('tr');
  const r1 = rows.indexOf(startRow);
  const r2 = rows.indexOf(endRow);
  const c1 = Array.from(startRow.children).indexOf(startCell);
  const c2 = Array.from(endRow.children).indexOf(endCell);

  if (r1 === -1 || r2 === -1 || c1 === -1 || c2 === -1) return null;

  return {
    wrap,
    table,
    rows,
    totalRows,
    totalCols,
    minRow: Math.min(r1, r2),
    maxRow: Math.max(r1, r2),
    minCol: Math.min(c1, c2),
    maxCol: Math.max(c1, c2)
  };
}

function syncVisibleCellSelectionHighlight() {
  clearCellHighlights();
  const bounds = getSelectedTableBounds();
  if (!bounds) return;

  const { rows, totalCols, minRow, maxRow, minCol, maxCol } = bounds;
  const isFullRowSpan = minCol === 0 && maxCol === totalCols - 1;

  for (let r = minRow; r <= maxRow; r++) {
    const tr = rows[r];
    if (!tr) continue;
    const colStart = isFullRowSpan ? 0 : minCol;
    const colEnd = isFullRowSpan ? tr.children.length - 1 : maxCol;
    for (let c = colStart; c <= colEnd; c++) {
      const cell = tr.children[c];
      if (cell) cell.classList.add('cell-selected');
    }
  }
}

function tryDeleteSelectedTableStructure() {
  if (state.selectedTableWrap && el.editorBody.contains(state.selectedTableWrap)) {
    const wrap = state.selectedTableWrap;
    clearTableSelection();
    wrap.remove();
    updateCounts();
    scheduleSave();
    return true;
  }

  const bounds = getSelectedTableBounds();
  if (!bounds) return false;

  const { wrap, table, rows, totalRows, totalCols, minRow, maxRow, minCol, maxCol } = bounds;
  const sel = window.getSelection();
  const selectedRowCount = maxRow - minRow + 1;
  const selectedColCount = maxCol - minCol + 1;

  if (selectedRowCount === totalRows && selectedColCount === totalCols) {
    clearCellHighlights();
    sel?.removeAllRanges();
    wrap.remove();
    updateCounts();
    scheduleSave();
    return true;
  }

  if (minCol === 0 && maxCol === totalCols - 1) {
    clearCellHighlights();
    sel?.removeAllRanges();
    if (selectedRowCount >= totalRows) {
      wrap.remove();
    } else {
      for (let r = maxRow; r >= minRow; r--) {
        rows[r].remove();
      }
      const remainingRows = table.querySelectorAll('tr');
      const focusRow = remainingRows[Math.min(minRow, remainingRows.length - 1)];
      if (focusRow?.firstElementChild) placeCaretAtStart(focusRow.firstElementChild);
    }
    updateCounts();
    scheduleSave();
    return true;
  }

  if (minRow === 0 && maxRow === totalRows - 1) {
    clearCellHighlights();
    sel?.removeAllRanges();
    if (selectedColCount >= totalCols) {
      wrap.remove();
    } else {
      table.querySelectorAll('tr').forEach((tr) => {
        for (let c = maxCol; c >= minCol; c--) {
          if (tr.children[c]) tr.children[c].remove();
        }
      });
      const firstRow = table.querySelector('tr');
      const focusCell = firstRow?.children[Math.min(minCol, (firstRow?.children.length || 1) - 1)];
      if (focusCell) placeCaretAtStart(focusCell);
    }
    updateCounts();
    scheduleSave();
    return true;
  }

  return false;
}

function insertTableBlock() {
  const temp = document.createElement('div');
  temp.innerHTML = buildQuipTableHtml(['', ''], [['', ''], ['', '']]);
  const wrap = temp.firstElementChild;
  insertTopLevelBlock(wrap);

  const firstHeader = wrap.querySelector('th');
  if (firstHeader) placeCaretAtStart(firstHeader);
  updateCounts();
  scheduleSave();
}

function appendTableRow(tableWrap) {
  const table = tableWrap?.querySelector('table');
  if (!table) return;
  clearTableSelection();
  const colCount = table.querySelector('tr')?.children.length || 2;
  const newRow = document.createElement('tr');
  for (let i = 0; i < colCount; i++) {
    const td = document.createElement('td');
    td.innerHTML = '<br>';
    newRow.appendChild(td);
  }
  const tbody = table.querySelector('tbody') || table;
  tbody.appendChild(newRow);
  placeCaretAtStart(newRow.firstElementChild);
  updateCounts();
  scheduleSave();
}

function appendTableColumn(tableWrap) {
  const table = tableWrap?.querySelector('table');
  if (!table) return;
  clearTableSelection();
  let firstNewHeader = null;
  table.querySelectorAll('tr').forEach((tr) => {
    const isHeader = tr.parentElement?.tagName.toLowerCase() === 'thead';
    const newCell = document.createElement(isHeader ? 'th' : 'td');
    newCell.innerHTML = '<br>';
    tr.appendChild(newCell);
    if (isHeader && !firstNewHeader) firstNewHeader = newCell;
  });
  if (firstNewHeader) placeCaretAtStart(firstNewHeader);
  updateCounts();
  scheduleSave();
}

// --- Image Embedding (Allowed ONLY inside Table Cells OR as Standalone Single Centered Blocks) ---
async function insertLocalImageFile(file) {
  if (!state.activeDocPath || !file || !file.type.startsWith('image/')) return;
  const ext = (file.name && file.name.split('.').pop()) || file.type.split('/')[1] || 'png';
  const safeName = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
  const assetRelPath = `.folio/assets/${safeName}`;

  const objectUrl = await state.provider.writeAsset(assetRelPath, file);
  const alt = file.name ? file.name.replace(/\.[^.]+$/, '') : 'pasted-image';

  el.editorBody.focus();
  const sel = window.getSelection();
  const anchorNode = sel && sel.rangeCount > 0 ? sel.anchorNode : null;
  const activeCell = getCellElement(anchorNode);

  if (activeCell && el.editorBody.contains(activeCell)) {
    const spanWrap = document.createElement('span');
    spanWrap.className = 'folio-cell-img-wrap';
    spanWrap.setAttribute('contenteditable', 'false');
    spanWrap.innerHTML =
      `<img class="folio-cell-img" src="${objectUrl}" data-asset-path="${assetRelPath}" alt="${alt}" />` +
      '<span class="img-resize-handle" title="Drag to resize image"></span>';

    const range = sel.getRangeAt(0);
    range.deleteContents();
    range.insertNode(spanWrap);

    const afterRange = document.createRange();
    afterRange.setStartAfter(spanWrap);
    afterRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(afterRange);
  } else {
    const temp = document.createElement('div');
    temp.innerHTML = buildStandaloneImageHtml(objectUrl, assetRelPath, alt);
    const figureEl = temp.firstElementChild;
    insertTopLevelBlock(figureEl);

    const nextBlock = figureEl.nextElementSibling;
    if (nextBlock) placeCaretAtStart(nextBlock);
  }

  updateCounts();
  scheduleSave();
}

function enforceImagePlacementRules() {
  const forbiddenParents = el.editorBody.querySelectorAll(
    'p img, h1 img, h2 img, h3 img, li img, blockquote img, .folio-callout img'
  );
  if (forbiddenParents.length === 0) return;

  forbiddenParents.forEach((img) => {
    const topBlock = getTopLevelBlock(img);
    if (!topBlock || topBlock.classList.contains('folio-table-wrap')) return;

    const src = img.getAttribute('src') || '';
    const assetPath = img.getAttribute('data-asset-path') || '';
    const alt = img.getAttribute('alt') || 'image';
    const customWidth = img.getAttribute('data-width') || img.style?.width || '';

    img.remove();

    const temp = document.createElement('div');
    temp.innerHTML = buildStandaloneImageHtml(src, assetPath, alt, customWidth);
    const figureEl = temp.firstElementChild;
    topBlock.after(figureEl);

    if (!topBlock.textContent.trim() && topBlock.tagName === 'P') {
      topBlock.remove();
    }
  });
}

async function hydrateLocalAssets() {
  const imgs = el.editorBody.querySelectorAll('img[data-asset-path]');
  for (const img of imgs) {
    const assetPath = img.getAttribute('data-asset-path');
    if (!assetPath) continue;
    try {
      const url = await state.provider.readAssetUrl(assetPath);
      if (url) img.src = url;
    } catch (err) {
      console.warn('Could not load local asset:', assetPath, err);
    }
  }
}

function bindEvents() {
  document.getElementById('btnConnectFolder').onclick = handleConnectFolder;
  document.getElementById('btnEmptyOpenFolder').onclick = handleConnectFolder;
  document.getElementById('btnNewDoc').onclick = () => createNewDoc();
  document.getElementById('btnEmptyNewDoc').onclick = () => createNewDoc();
  document.getElementById('btnNewFolder').onclick = () => createNewFolder();
  document.getElementById('btnSaveVersion').onclick = () => createVersionCheckpoint();
  document.getElementById('btnToggleHistory').onclick = () => el.historyDrawer.classList.toggle('hidden');
  document.getElementById('btnCloseHistory').onclick = () => el.historyDrawer.classList.add('hidden');

  document.getElementById('tabRendered').onclick = (e) => {
    state.historyTab = 'rendered';
    e.target.classList.add('active');
    document.getElementById('tabDiff').classList.remove('active');
    if (state.selectedVersion) inspectVersion(state.selectedVersion.id);
  };

  document.getElementById('tabDiff').onclick = (e) => {
    state.historyTab = 'diff';
    e.target.classList.add('active');
    document.getElementById('tabRendered').classList.remove('active');
    if (state.selectedVersion) inspectVersion(state.selectedVersion.id);
  };

  el.btnRestoreVersion.onclick = async () => {
    if (!state.selectedVersion || !state.activeDocPath) return;
    await createVersionCheckpoint('Auto-backup before restore');
    el.editorBody.innerHTML = state.selectedVersion.content;
    enforceImagePlacementRules();
    await hydrateLocalAssets();
    await state.provider.writeDoc(
      state.activeDocPath,
      serializeForPath(state.activeDocPath, state.selectedVersion.content)
    );
    updateCounts();
    el.saveStatus.textContent = 'Restored';
  };

  document.getElementById('btnExportMd').onclick = () => {
    if (!state.activeDocPath) return;
    const md = htmlToMarkdown(el.editorBody.innerHTML);
    const blob = new Blob([md], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${el.docTitleInput.value || 'document'}.md`;
    a.click();
  };

  document.addEventListener('selectionchange', syncVisibleCellSelectionHighlight);

  el.editorBody.addEventListener('mousedown', (e) => {
    const cornerBtn = e.target.closest('.table-corner-handle');
    if (cornerBtn) {
      e.preventDefault();
      selectWholeTable(cornerBtn.closest('.folio-table-wrap'));
      return;
    }

    const addColBtn = e.target.closest('.table-add-col-rail');
    if (addColBtn) {
      e.preventDefault();
      appendTableColumn(addColBtn.closest('.folio-table-wrap'));
      return;
    }

    const addRowBtn = e.target.closest('.table-add-row-rail');
    if (addRowBtn) {
      e.preventDefault();
      appendTableRow(addRowBtn.closest('.folio-table-wrap'));
      return;
    }

    if (state.selectedTableWrap) {
      clearTableSelection();
    }
  });

  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      createVersionCheckpoint();
      return;
    }

    if (e.key === 'Backspace' || e.key === 'Delete') {
      if (tryDeleteSelectedTableStructure()) {
        e.preventDefault();
      }
    }
  });

  // Handle Enter & ArrowDown inside callouts and tables so users can exit to a new line cleanly
  el.editorBody.addEventListener('keydown', (e) => {
    if (e.defaultPrevented) return;
    if (handleCalloutKeydown(e)) return;
    handleTableEnterKeydown(e);
  });

  el.editorBody.addEventListener('input', () => {
    clearCellHighlights();
    enforceImagePlacementRules();
    const calloutBody = getActiveCalloutBody();
    if (calloutBody && calloutBody.innerHTML === '<br>') {
      calloutBody.innerHTML = '';
    }
    updateCounts();
    scheduleSave();
  });

  el.editorBody.addEventListener('change', () => {
    scheduleSave();
  });

  // Paste local image from clipboard (Ctrl+V)
  el.editorBody.addEventListener('paste', async (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const file = item.getAsFile();
        if (file) await insertLocalImageFile(file);
        return;
      }
    }
  });

  // Drag and drop local image file from OS into editor
  el.editorBody.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
  });

  el.editorBody.addEventListener('drop', async (e) => {
    if (state.draggedBlock) return;
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;
    const imageFile = Array.from(files).find((f) => f.type.startsWith('image/'));
    if (imageFile) {
      e.preventDefault();
      await insertLocalImageFile(imageFile);
    }
  });

  // Toolbar block insertions
  document.getElementById('btnInsertCallout').onclick = insertCalloutBlock;
  document.getElementById('btnInsertTable').onclick = insertTableBlock;

  document.getElementById('btnInsertImage').onclick = () => el.imageFileInput.click();
  el.imageFileInput.onchange = async (e) => {
    const file = e.target.files?.[0];
    if (file) await insertLocalImageFile(file);
    el.imageFileInput.value = '';
  };

  el.docTitleInput.addEventListener('change', async () => {
    if (!state.activeDocPath) return;
    const newTitle = el.docTitleInput.value.trim().replace(/[\\/]/g, '-');
    if (!newTitle) return;
    const extMatch = state.activeDocPath.match(/\.(md|html|txt)$/i);
    const ext = extMatch ? extMatch[0] : '.md';
    const parts = state.activeDocPath.split('/');
    parts[parts.length - 1] = `${newTitle}${ext}`;
    const newPath = parts.join('/');
    if (newPath !== state.activeDocPath) {
      await state.provider.renameEntry(state.activeDocPath, newPath);
      state.activeDocPath = newPath;
      await refreshTree();
      await openDocument(newPath);
    }
  });

  el.searchInput.addEventListener('input', renderTree);

  document.getElementById('blockFormat').onchange = (e) => {
    document.execCommand('formatBlock', false, e.target.value);
    el.editorBody.focus();
  };

  document.querySelectorAll('.tool-btn[data-cmd]').forEach((btn) => {
    btn.onclick = () => {
      document.execCommand(btn.dataset.cmd, false, null);
      el.editorBody.focus();
    };
  });

  document.getElementById('btnChecklist').onclick = () => {
    document.execCommand('insertHTML', false, '<div class="checklist-item"><input type="checkbox" /> <span>Task item</span></div>');
  };

  initEmptySpaceFocus();
  initBlockDragAndDrop();
  initResizableBlocks();
}

async function init() {
  bindEvents();

  initSlashCommands(
    el.editorBody,
    () => {
      updateCounts();
      scheduleSave();
    },
    {
      triggerImagePicker: () => el.imageFileInput.click(),
      insertCalloutBlock,
      insertTableBlock
    }
  );

  try {
    const fallback = await OpfsProvider.create();
    await mountProvider(fallback);
  } catch (err) {
    console.warn('OPFS unavailable, falling back to memory store:', err);
    await mountProvider(createMemoryFallbackProvider());
  }

  if (LocalFsProvider.isSupported()) {
    try {
      const savedHandle = await loadPersistedHandle();
      if (savedHandle) {
        const perm = await savedHandle.queryPermission({ mode: 'readwrite' });
        if (perm === 'granted') {
          await mountProvider(new LocalFsProvider(savedHandle));
        } else {
          el.reconnectFolderName.textContent = savedHandle.name;
          el.reconnectBanner.classList.remove('hidden');
          el.btnReconnect.onclick = async () => {
            const req = await savedHandle.requestPermission({ mode: 'readwrite' });
            if (req === 'granted') {
              el.reconnectBanner.classList.add('hidden');
              await mountProvider(new LocalFsProvider(savedHandle));
            }
          };
        }
      }
    } catch (err) {
      console.warn('Could not inspect persisted folder handle:', err);
    }
  }
}

async function mountProvider(provider) {
  state.provider = provider;
  state.targetFolder = '';
  state.activeDocPath = null;
  el.storageBadge.textContent = provider.label;
  el.rootFolderLabel.textContent = provider.rootName;
  updateTargetLabel();
  await refreshTree();
}

function updateTargetLabel() {
  el.targetFolderLabel.textContent = state.targetFolder ? `/${state.targetFolder}` : '/';
}

async function refreshTree() {
  if (!state.provider) return;
  state.tree = await state.provider.listTree();
  renderTree();
}

function renderTree() {
  const query = el.searchInput.value.trim().toLowerCase();
  el.treeContainer.innerHTML = '';

  const rootRow = document.createElement('div');
  rootRow.className = `tree-row ${state.targetFolder === '' ? 'target-folder' : ''}`;
  rootRow.innerHTML = `<span class="tree-label">📁 <strong>${state.provider.rootName}</strong> (root)</span>`;
  rootRow.onclick = () => {
    state.targetFolder = '';
    updateTargetLabel();
    renderTree();
  };
  el.treeContainer.appendChild(rootRow);

  const renderNodes = (nodes, depth) => {
    for (const node of nodes) {
      const matches = !query || node.name.toLowerCase().includes(query);
      if (node.type === 'folder') {
        const row = document.createElement('div');
        row.className = `tree-row ${state.targetFolder === node.path ? 'target-folder' : ''}`;
        row.style.paddingLeft = `${depth * 14 + 8}px`;
        row.innerHTML = `
          <span class="tree-label">📂 ${node.name}</span>
          <span class="tree-actions">
            <button class="icon-btn" data-act="new-doc" title="New doc inside">+Doc</button>
            <button class="icon-btn" data-act="new-dir" title="New subfolder">+Dir</button>
            <button class="icon-btn danger" data-act="del" title="Delete folder">✕</button>
          </span>
        `;
        row.onclick = (e) => {
          const act = e.target.dataset?.act;
          if (act === 'new-doc') return createNewDoc(node.path);
          if (act === 'new-dir') return createNewFolder(node.path);
          if (act === 'del') return deleteItem(node.path);
          state.targetFolder = node.path;
          updateTargetLabel();
          renderTree();
        };
        if (matches || (node.children && node.children.length)) {
          el.treeContainer.appendChild(row);
        }
        if (node.children) renderNodes(node.children, depth + 1);
      } else if (matches && !node.name.endsWith('.keep')) {
        const cleanName = node.name.replace(/\.(html|md|txt)$/i, '');
        const row = document.createElement('div');
        row.className = `tree-row ${state.activeDocPath === node.path ? 'active-doc' : ''}`;
        row.style.paddingLeft = `${depth * 14 + 8}px`;
        row.innerHTML = `
          <span class="tree-label">📄 ${cleanName}</span>
          <span class="tree-actions">
            <button class="icon-btn danger" data-act="del" title="Delete doc">✕</button>
          </span>
        `;
        row.onclick = (e) => {
          if (e.target.dataset?.act === 'del') return deleteItem(node.path);
          openDocument(node.path);
        };
        el.treeContainer.appendChild(row);
      }
    }
  };

  renderNodes(state.tree, 1);
}

async function handleConnectFolder() {
  if (!window.isSecureContext) {
    alert(`Local folder access requires a secure URL (http://localhost:5173 or https://). You are currently on: ${window.location.origin}`);
    return;
  }
  if (!LocalFsProvider.isSupported()) {
    alert('Your browser does not support window.showDirectoryPicker(). Please open Folio in desktop Chrome, Edge, or Brave.');
    return;
  }
  try {
    const provider = await LocalFsProvider.pickDirectory();
    el.reconnectBanner.classList.add('hidden');
    await mountProvider(provider);
  } catch (err) {
    if (err.name !== 'AbortError') {
      alert(`Could not open folder: ${err.message}`);
    }
  }
}

async function createNewFolder(parentPath = state.targetFolder) {
  const name = prompt(`New folder name inside /${parentPath || ''}:`);
  if (!name || !name.trim()) return;
  const safeName = name.trim().replace(/[\\/]/g, '-');
  const fullPath = parentPath ? `${parentPath}/${safeName}` : safeName;
  await state.provider.createFolder(fullPath);
  state.targetFolder = fullPath;
  updateTargetLabel();
  await refreshTree();
}

async function createNewDoc(parentPath = state.targetFolder) {
  const title = prompt(`New document title inside /${parentPath || ''}:`);
  if (!title || !title.trim()) return;
  const cleanTitle = title.trim();
  const fileName = `${cleanTitle.replace(/[\\/]/g, '-')}.md`;
  const fullPath = parentPath ? `${parentPath}/${fileName}` : fileName;
  const initialHtml = `<p>Start writing <b>${cleanTitle}</b>... (Type <code>/</code> for commands)</p>`;
  const diskContent = serializeForPath(fullPath, initialHtml);

  await state.provider.writeDoc(fullPath, diskContent);
  await state.provider.saveVersion(fullPath, {
    id: `v_${Date.now()}`,
    label: 'Initial version',
    timestamp: Date.now(),
    wordCount: 3,
    content: initialHtml
  });

  await refreshTree();
  await openDocument(fullPath);
}

async function deleteItem(relPath) {
  if (!confirm(`Delete "${relPath}"?`)) return;
  await state.provider.deleteEntry(relPath);
  if (state.activeDocPath === relPath) {
    state.activeDocPath = null;
    el.editorSheet.classList.add('hidden');
    el.emptyState.classList.remove('hidden');
    el.blockDragHandle.classList.add('hidden');
  }
  if (state.targetFolder === relPath || state.targetFolder.startsWith(`${relPath}/`)) {
    state.targetFolder = '';
    updateTargetLabel();
  }
  await refreshTree();
}

async function openDocument(relPath) {
  const rawContent = await state.provider.readDoc(relPath);
  state.activeDocPath = relPath;
  clearTableSelection();
  el.blockDragHandle.classList.add('hidden');

  const parts = relPath.split('/');
  const fileName = parts.pop();
  state.targetFolder = parts.join('/');
  updateTargetLabel();

  el.emptyState.classList.add('hidden');
  el.editorSheet.classList.remove('hidden');
  el.docTitleInput.value = fileName.replace(/\.(html|md|txt)$/i, '');
  el.editorBody.innerHTML = deserializeForPath(relPath, rawContent);
  enforceImagePlacementRules();
  await hydrateLocalAssets();

  el.breadcrumbs.textContent = `${state.provider.rootName} / ${relPath}`;
  el.activeDocPath.textContent = relPath;
  el.docMeta.textContent = `Stored in ${state.provider.label} · Path: /${relPath}`;

  updateCounts();
  await refreshVersions();
  renderTree();
}

function scheduleSave() {
  if (!state.activeDocPath) return;
  el.saveStatus.textContent = 'Saving...';
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(async () => {
    const diskContent = serializeForPath(state.activeDocPath, el.editorBody.innerHTML);
    await state.provider.writeDoc(state.activeDocPath, diskContent);
    el.saveStatus.textContent = 'Saved';
  }, 400);
}

async function createVersionCheckpoint(customLabel) {
  if (!state.activeDocPath) return;
  const label = customLabel || prompt('Version checkpoint label:', `Checkpoint ${state.versions.length + 1}`);
  if (!label) return;

  const htmlContent = el.editorBody.innerHTML;
  await state.provider.writeDoc(state.activeDocPath, serializeForPath(state.activeDocPath, htmlContent));
  const words = el.editorBody.innerText.trim().split(/\s+/).filter(Boolean).length;

  await state.provider.saveVersion(state.activeDocPath, {
    id: `v_${Date.now()}`,
    label,
    timestamp: Date.now(),
    wordCount: words,
    content: htmlContent
  });

  el.saveStatus.textContent = 'Version saved';
  await refreshVersions();
}

async function refreshVersions() {
  if (!state.activeDocPath) return;
  state.versions = await state.provider.listVersions(state.activeDocPath);
  el.versionCount.textContent = state.versions.length;
  renderVersionList();
}

function renderVersionList() {
  el.versionList.innerHTML = '';
  for (const v of state.versions) {
    const item = document.createElement('div');
    item.className = `version-item ${state.selectedVersion?.id === v.id ? 'selected' : ''}`;
    item.innerHTML = `
      <div><strong>${v.label}</strong></div>
      <div class="preview-meta">${new Date(v.timestamp).toLocaleString()} · ${v.wordCount} words</div>
    `;
    item.onclick = () => inspectVersion(v.id);
    el.versionList.appendChild(item);
  }
}

async function inspectVersion(versionId) {
  const full = await state.provider.readVersion(state.activeDocPath, versionId);
  state.selectedVersion = full;
  renderVersionList();
  el.versionPreviewMeta.textContent = `${full.label} (${new Date(full.timestamp).toLocaleString()})`;
  el.btnRestoreVersion.classList.remove('hidden');

  if (state.historyTab === 'rendered') {
    el.versionPreviewContent.innerHTML = full.content;
  } else {
    el.versionPreviewContent.innerHTML = computeWordDiff(stripHtml(full.content), el.editorBody.innerText);
  }
}

function stripHtml(html) {
  const div = document.createElement('div');
  div.innerHTML = html;
  return div.innerText || '';
}

function computeWordDiff(oldText, newText) {
  const oldWords = oldText.split(/\s+/);
  const newWords = newText.split(/\s+/);
  const oldSet = new Set(oldWords);
  const newSet = new Set(newWords);
  const removed = oldWords.filter((w) => w && !newSet.has(w)).map((w) => `<span class="diff-del">${w}</span>`).join(' ');
  const added = newWords.filter((w) => w && !oldSet.has(w)).map((w) => `<span class="diff-add">${w}</span>`).join(' ');
  return `<p><strong>Removed:</strong> ${removed || '<em>None</em>'}</p><hr style="margin:8px 0"/><p><strong>Added:</strong> ${added || '<em>None</em>'}</p>`;
}

function updateCounts() {
  const text = el.editorBody.innerText.trim();
  const words = text ? text.split(/\s+/).length : 0;
  el.wordCount.textContent = `${words} words · ${text.length} chars`;
}

init();