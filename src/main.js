import { LocalFsProvider, loadPersistedHandle } from './storage/LocalFsProvider.js';
import { OpfsProvider } from './storage/OpfsProvider.js';
import { htmlToMarkdown, markdownToHtml } from './editor/markdownSerializer.js';
import { initSlashCommands } from './editor/slashCommands.js';

const state = {
  provider: null,
  tree: [],
  targetFolder: '',        // '' = root, or 'Projects/Q4'
  activeDocPath: null,
  versions: [],
  selectedVersion: null,
  historyTab: 'rendered',
  saveTimer: null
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
  btnRestoreVersion: document.getElementById('btnRestoreVersion')
};

function serializeForPath(relPath, html) {
  return relPath.endsWith('.md') ? htmlToMarkdown(html) : html;
}

function deserializeForPath(relPath, rawContent) {
  return relPath.endsWith('.md') ? markdownToHtml(rawContent) : rawContent;
}

async function init() {
  // Initialize Notion-style slash command menu on editor
  initSlashCommands(el.editorBody, () => {
    updateCounts();
    scheduleSave();
  });

  // 1. Start in OPFS fallback immediately so the UI is interactive right away
  const fallback = await OpfsProvider.create();
  await mountProvider(fallback);

  // 2. Check if user previously linked a real local directory in IndexedDB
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
  state.tree = await state.provider.listTree();
  renderTree();
}

function renderTree() {
  const query = el.searchInput.value.trim().toLowerCase();
  el.treeContainer.innerHTML = '';

  // Root selector row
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
      } else if (matches) {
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
  if (!LocalFsProvider.isSupported()) {
    alert('Your browser does not support direct local disk access. Please use Chrome, Edge, or Brave on desktop.');
    return;
  }
  try {
    const provider = await LocalFsProvider.pickDirectory();
    el.reconnectBanner.classList.add('hidden');
    await mountProvider(provider);
  } catch (err) {
    if (err.name !== 'AbortError') alert(`Could not open folder: ${err.message}`);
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

  // Set target folder to this document's parent folder
  const parts = relPath.split('/');
  const fileName = parts.pop();
  state.targetFolder = parts.join('/');
  updateTargetLabel();

  el.emptyState.classList.add('hidden');
  el.editorSheet.classList.remove('hidden');
  el.docTitleInput.value = fileName.replace(/\.(html|md|txt)$/i, '');
  el.editorBody.innerHTML = deserializeForPath(relPath, rawContent);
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

// Event Bindings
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

el.editorBody.addEventListener('input', () => {
  updateCounts();
  scheduleSave();
});

el.editorBody.addEventListener('change', () => {
  scheduleSave();
});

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

window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    createVersionCheckpoint();
  }
});

init();