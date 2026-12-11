import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  FolderOpen,
  FilePlus,
  FolderPlus,
  Search,
  History,
  Download,
  Save,
  Trash2,
  Bold,
  Italic,
  Underline,
  Strikethrough,
  List,
  ListOrdered,
  CheckSquare,
  Lightbulb,
  Table as TableIcon,
  Image as ImageIcon,
  ChevronRight,
  ChevronDown,
  X,
} from 'lucide-react';
import { LocalFsProvider, loadPersistedHandle } from './storage/LocalFsProvider.js';
import { OpfsProvider } from './storage/OpfsProvider.js';
import { htmlToMarkdown, markdownToHtml } from './editor/markdownSerializer.js';
import FolioEditor from './components/FolioEditor.jsx';

export default function App() {
  const [provider, setProvider] = useState(null);
  const [reconnectHandle, setReconnectHandle] = useState(null);
  const [tree, setTree] = useState([]);
  const [targetFolder, setTargetFolder] = useState('');
  const [collapsedFolders, setCollapsedFolders] = useState(() => new Set());
  const [searchQuery, setSearchQuery] = useState('');

  const [activeDocPath, setActiveDocPath] = useState(null);
  const [docTitle, setDocTitle] = useState('');
  const [initialHtml, setInitialHtml] = useState('<p></p>');
  const [saveStatus, setSaveStatus] = useState('Saved');
  const [stats, setStats] = useState({ words: 0, chars: 0 });

  // Version History Drawer State
  const [historyOpen, setHistoryOpen] = useState(false);
  const [versions, setVersions] = useState([]);
  const [selectedVersion, setSelectedVersion] = useState(null);
  const [historyTab, setHistoryTab] = useState('rendered');

  const editorRef = useRef(null);
  const imageInputRef = useRef(null);
  const saveTimerRef = useRef(null);

  const refreshTree = useCallback(async (activeProv) => {
    if (!activeProv) return;
    const nodes = await activeProv.listTree();
    setTree(nodes);
  }, []);

  const mountProvider = useCallback(async (newProv) => {
    setProvider(newProv);
    setTargetFolder('');
    setCollapsedFolders(new Set());
    setActiveDocPath(null);
    const nodes = await newProv.listTree();
    setTree(nodes);
  }, []);

  // Run once on initial boot (with StrictMode cancellation guard)
  useEffect(() => {
    let cancelled = false;

    (async () => {
      let initialProv = null;
      try {
        initialProv = await OpfsProvider.create();
      } catch (err) {
        console.warn('OPFS init warning:', err);
      }

      if (LocalFsProvider.isSupported()) {
        try {
          const saved = await loadPersistedHandle();
          if (saved) {
            const perm = await saved.queryPermission({ mode: 'readwrite' });
            if (perm === 'granted') {
              initialProv = new LocalFsProvider(saved);
            } else if (!cancelled) {
              setReconnectHandle(saved);
            }
          }
        } catch (err) {
          console.warn('Persisted handle check warning:', err);
        }
      }

      if (!cancelled && initialProv) {
        await mountProvider(initialProv);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [mountProvider]);

  const handleConnectFolder = async () => {
    if (!LocalFsProvider.isSupported()) {
      alert('Your browser does not support window.showDirectoryPicker(). Use desktop Chrome, Edge, or Brave.');
      return;
    }
    try {
      const localProv = await LocalFsProvider.pickDirectory();
      setReconnectHandle(null);
      await mountProvider(localProv);
    } catch (err) {
      if (err.name !== 'AbortError') alert(`Could not open folder: ${err.message}`);
    }
  };

  const handleGrantReconnect = async () => {
    if (!reconnectHandle) return;
    const req = await reconnectHandle.requestPermission({ mode: 'readwrite' });
    if (req === 'granted') {
      const h = reconnectHandle;
      setReconnectHandle(null);
      await mountProvider(new LocalFsProvider(h));
    }
  };

  const expandAncestorFolders = (folderPath) => {
    if (!folderPath) return;
    const parts = folderPath.split('/');
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      let acc = '';
      for (const part of parts) {
        acc = acc ? `${acc}/${part}` : part;
        next.delete(acc);
      }
      return next;
    });
  };

  const handleToggleFolder = (folderPath) => {
    setTargetFolder(folderPath);
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) {
        next.delete(folderPath);
      } else {
        next.add(folderPath);
      }
      return next;
    });
  };

  const serializeForPath = (relPath, html) => (relPath.endsWith('.md') ? htmlToMarkdown(html) : html);
  const deserializeForPath = (relPath, raw) => (relPath.endsWith('.md') ? markdownToHtml(raw) : raw);

  const openDocument = async (relPath) => {
    if (!provider) return;
    const raw = await provider.readDoc(relPath);
    const parts = relPath.split('/');
    const fileName = parts.pop();
    const parentDir = parts.join('/');

    setActiveDocPath(relPath);
    setTargetFolder(parentDir);
    expandAncestorFolders(parentDir);
    setDocTitle(fileName.replace(/\.(md|html|txt)$/i, ''));
    setInitialHtml(deserializeForPath(relPath, raw));
    setSaveStatus('Saved');

    const vList = await provider.listVersions(relPath);
    setVersions(vList);
    setSelectedVersion(null);
  };

  const handleCreateFolder = async (parentPath = targetFolder) => {
    if (!provider) return;
    const name = prompt(`New folder name inside /${parentPath || ''}:`);
    if (!name?.trim()) return;
    const safe = name.trim().replace(/[\\/]/g, '-');
    const fullPath = parentPath ? `${parentPath}/${safe}` : safe;
    await provider.createFolder(fullPath);
    expandAncestorFolders(parentPath);
    setTargetFolder(fullPath);
    await refreshTree(provider);
  };

  const handleCreateDoc = async (parentPath = targetFolder) => {
    if (!provider) return;
    const title = prompt(`New document title inside /${parentPath || ''}:`);
    if (!title?.trim()) return;
    const clean = title.trim();
    const fileName = `${clean.replace(/[\\/]/g, '-')}.md`;
    const fullPath = parentPath ? `${parentPath}/${fileName}` : fileName;
    const starterHtml = `<p>Start writing <b>${clean}</b>... (Type <code>/</code> for commands)</p>`;

    await provider.writeDoc(fullPath, serializeForPath(fullPath, starterHtml));
    await provider.saveVersion(fullPath, {
      id: `v_${Date.now()}`,
      label: 'Initial version',
      timestamp: Date.now(),
      wordCount: 3,
      content: starterHtml,
    });

    expandAncestorFolders(parentPath);
    await refreshTree(provider);
    await openDocument(fullPath);
  };

  const handleDeleteEntry = async (relPath) => {
    if (!provider || !confirm(`Delete "${relPath}"?`)) return;
    await provider.deleteEntry(relPath);
    if (activeDocPath === relPath) setActiveDocPath(null);
    if (targetFolder === relPath || targetFolder.startsWith(`${relPath}/`)) setTargetFolder('');
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      next.delete(relPath);
      return next;
    });
    await refreshTree(provider);
  };

  const handleEditorHtmlChange = (html) => {
    if (!activeDocPath || !provider) return;
    setSaveStatus('Saving...');
    clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(async () => {
      await provider.writeDoc(activeDocPath, serializeForPath(activeDocPath, html));
      setSaveStatus('Saved');
    }, 400);
  };

  const handleSaveCheckpoint = async (customLabel) => {
    if (!activeDocPath || !provider || !editorRef.current) return;
    const label = customLabel || prompt('Version checkpoint label:', `Checkpoint ${versions.length + 1}`);
    if (!label) return;

    const html = editorRef.current.getHTML();
    await provider.writeDoc(activeDocPath, serializeForPath(activeDocPath, html));
    await provider.saveVersion(activeDocPath, {
      id: `v_${Date.now()}`,
      label,
      timestamp: Date.now(),
      wordCount: stats.words,
      content: html,
    });

    setSaveStatus('Version saved');
    setVersions(await provider.listVersions(activeDocPath));
  };

  const handleRenameTitle = async () => {
    if (!activeDocPath || !provider) return;
    const safeTitle = docTitle.trim().replace(/[\\/]/g, '-');
    if (!safeTitle) return;
    const ext = activeDocPath.match(/\.(md|html|txt)$/i)?.[0] || '.md';
    const parts = activeDocPath.split('/');
    parts[parts.length - 1] = `${safeTitle}${ext}`;
    const nextPath = parts.join('/');

    if (nextPath !== activeDocPath) {
      await provider.renameEntry(activeDocPath, nextPath);
      await refreshTree(provider);
      await openDocument(nextPath);
    }
  };

  const handleExportMd = () => {
    if (!activeDocPath || !editorRef.current) return;
    const md = htmlToMarkdown(editorRef.current.getHTML());
    const blob = new Blob([md], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${docTitle || 'document'}.md`;
    a.click();
  };

  const renderTreeNodes = (nodes, depth = 1) => {
    const q = searchQuery.trim().toLowerCase();
    return nodes.map((node) => {
      const matches = !q || node.name.toLowerCase().includes(q);
      if (node.type === 'folder') {
        const isTarget = targetFolder === node.path;
        // When filtering via search query, temporarily expand matching branches; otherwise respect individual folder state
        const isExpanded = q ? true : !collapsedFolders.has(node.path);

        return (
          <div key={node.path}>
            {(matches || node.children?.length > 0) && (
              <div
                onClick={() => handleToggleFolder(node.path)}
                style={{ paddingLeft: `${depth * 14 + 6}px` }}
                className={`group flex items-center justify-between py-1.5 pr-2 rounded-md cursor-pointer text-xs select-none ${
                  isTarget ? 'bg-slate-100 outline-1 outline-dashed outline-blue-300 font-medium' : 'hover:bg-gray-100'
                }`}
              >
                <span className="flex items-center gap-1 truncate">
                  {isExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                  )}
                  <span className="truncate">
                    {isExpanded ? '📂' : '📁'} {node.name}
                  </span>
                </span>
                <span className="hidden group-hover:flex items-center gap-1">
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); handleCreateDoc(node.path); }}
                    className="px-1.5 py-0.5 text-[10px] rounded hover:bg-gray-200 text-gray-600"
                    title="New doc inside"
                  >
                    +Doc
                  </button>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); handleCreateFolder(node.path); }}
                    className="px-1.5 py-0.5 text-[10px] rounded hover:bg-gray-200 text-gray-600"
                    title="New subfolder"
                  >
                    +Dir
                  </button>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); handleDeleteEntry(node.path); }}
                    className="p-0.5 rounded hover:bg-red-100 text-gray-400 hover:text-red-600"
                    title="Delete folder"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </span>
              </div>
            )}
            {isExpanded && node.children && renderTreeNodes(node.children, depth + 1)}
          </div>
        );
      }

      if (!matches || node.name.endsWith('.keep')) return null;
      const cleanName = node.name.replace(/\.(md|html|txt)$/i, '');
      const isActive = activeDocPath === node.path;

      return (
        <div
          key={node.path}
          onClick={() => openDocument(node.path)}
          style={{ paddingLeft: `${depth * 14 + 20}px` }}
          className={`group flex items-center justify-between py-1.5 pr-2 rounded-md cursor-pointer text-xs select-none ${
            isActive ? 'bg-blue-50 text-blue-600 font-semibold' : 'hover:bg-gray-100 text-gray-700'
          }`}
        >
          <span className="truncate">📄 {cleanName}</span>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); handleDeleteEntry(node.path); }}
            className="hidden group-hover:block p-0.5 rounded hover:bg-red-100 text-gray-400 hover:text-red-600"
            title="Delete document"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      );
    });
  };

  const ed = editorRef.current;

  return (
    <div className="flex h-screen w-screen bg-white text-gray-900">
      {/* Left Sidebar */}
      <aside className="w-72 bg-gray-50/90 border-r border-gray-200 flex flex-col shrink-0">
        <div className="p-3.5 border-b border-gray-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-md bg-gray-900 text-white grid place-items-center font-bold text-sm">
              F
            </div>
            <div>
              <div className="font-bold text-sm leading-tight">Folio</div>
              <div className="text-[11px] font-medium text-blue-600">
                {provider?.label || 'Initializing...'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleConnectFolder}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-gray-900 hover:bg-gray-700 text-white text-xs font-medium cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            Open Folder
          </button>
        </div>

        {reconnectHandle && (
          <div className="bg-blue-50 border-b border-blue-200 px-3.5 py-2 flex items-center justify-between text-xs">
            <span className="truncate">
              Reconnect <strong>{reconnectHandle.name}</strong>?
            </span>
            <button
              type="button"
              onClick={handleGrantReconnect}
              className="px-2 py-0.5 rounded bg-blue-600 text-white text-[11px] font-medium cursor-pointer"
            >
              Grant
            </button>
          </div>
        )}

        <div className="px-3.5 py-2 bg-slate-100 border-b border-gray-200 text-[11px] flex items-center gap-1.5">
          <span className="text-gray-500 font-semibold uppercase">Target:</span>
          <span className="font-mono text-blue-600 truncate">
            {targetFolder ? `/${targetFolder}` : '/'}
          </span>
        </div>

        <div className="px-3.5 pt-2.5 pb-1.5 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => handleCreateDoc()}
            className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md bg-white border border-gray-200 hover:bg-gray-100 text-xs font-medium cursor-pointer"
          >
            <FilePlus className="w-3.5 h-3.5" />
            New Doc
          </button>
          <button
            type="button"
            onClick={() => handleCreateFolder()}
            className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md bg-white border border-gray-200 hover:bg-gray-100 text-xs font-medium cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            New Folder
          </button>
        </div>

        <div className="px-3.5 py-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-2" />
            <input
              id="folio-doc-search"
              name="folio-doc-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter documents..."
              aria-label="Filter documents"
              className="w-full pl-8 pr-2.5 py-1 text-xs bg-white border border-gray-200 rounded-md focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-2 py-1 space-y-0.5">
          <div
            onClick={() => setTargetFolder('')}
            className={`flex items-center gap-1.5 px-2 py-1.5 rounded-md cursor-pointer text-xs select-none ${
              targetFolder === '' ? 'bg-slate-100 outline-1 outline-dashed outline-blue-300' : 'hover:bg-gray-100'
            }`}
          >
            <span>📁</span>
            <strong className="truncate">{provider?.rootName || 'Workspace'}</strong>
            <span className="text-gray-400">(root)</span>
          </div>
          {renderTreeNodes(tree, 1)}
        </nav>

        <div className="px-3.5 py-2.5 border-t border-gray-200 flex items-center justify-between text-[11px] text-gray-500">
          <span className="truncate">{provider?.rootName || 'No folder mounted'}</span>
          <span className="px-1.5 py-0.5 rounded bg-gray-200 text-gray-700 font-medium">React + TipTap</span>
        </div>
      </aside>

      {/* Main Workspace */}
      <main className="flex-1 flex flex-col min-w-0">
        {/* Topbar */}
        <header className="h-12 border-b border-gray-200 px-5 flex items-center justify-between">
          <div className="text-xs text-gray-500 truncate">
            {activeDocPath ? `${provider?.rootName} / ${activeDocPath}` : 'Select or create a document'}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-gray-400 mr-1">{saveStatus}</span>
            <button
              type="button"
              onClick={() => handleSaveCheckpoint()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white border border-gray-200 hover:bg-gray-100 text-xs font-medium cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              Save Version
            </button>
            <button
              type="button"
              onClick={() => setHistoryOpen((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white border border-gray-200 hover:bg-gray-100 text-xs font-medium cursor-pointer"
            >
              <History className="w-3.5 h-3.5" />
              History ({versions.length})
            </button>
            <button
              type="button"
              onClick={handleExportMd}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md hover:bg-gray-100 text-gray-600 text-xs cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export .md
            </button>
          </div>
        </header>

        {/* Formatting Toolbar */}
        <div className="px-5 py-1.5 border-b border-gray-200 bg-gray-50/80 flex items-center gap-1 flex-wrap">
          <select
            id="folio-block-format"
            name="folio-block-format"
            aria-label="Block format"
            onChange={(e) => {
              const val = e.target.value;
              if (!ed) return;
              if (val === 'P') ed.chain().focus().setParagraph().run();
              else if (val === 'H1') ed.chain().focus().toggleHeading({ level: 1 }).run();
              else if (val === 'H2') ed.chain().focus().toggleHeading({ level: 2 }).run();
              else if (val === 'H3') ed.chain().focus().toggleHeading({ level: 3 }).run();
              else if (val === 'BLOCKQUOTE') ed.chain().focus().toggleBlockquote().run();
              else if (val === 'PRE') ed.chain().focus().toggleCodeBlock().run();
            }}
            className="px-2 py-1 border border-gray-200 rounded bg-white text-xs"
          >
            <option value="P">Paragraph</option>
            <option value="H1">Heading 1</option>
            <option value="H2">Heading 2</option>
            <option value="H3">Heading 3</option>
            <option value="BLOCKQUOTE">Quote</option>
            <option value="PRE">Code Block</option>
          </select>

          <div className="w-px h-4 bg-gray-200 mx-1" />

          <button type="button" onClick={() => ed?.chain().focus().toggleBold().run()} className="p-1.5 rounded hover:bg-gray-200" title="Bold">
            <Bold className="w-3.5 h-3.5" />
          </button>
          <button type="button" onClick={() => ed?.chain().focus().toggleItalic().run()} className="p-1.5 rounded hover:bg-gray-200" title="Italic">
            <Italic className="w-3.5 h-3.5" />
          </button>
          <button type="button" onClick={() => ed?.chain().focus().toggleUnderline().run()} className="p-1.5 rounded hover:bg-gray-200" title="Underline">
            <Underline className="w-3.5 h-3.5" />
          </button>
          <button type="button" onClick={() => ed?.chain().focus().toggleStrike().run()} className="p-1.5 rounded hover:bg-gray-200" title="Strikethrough">
            <Strikethrough className="w-3.5 h-3.5" />
          </button>

          <div className="w-px h-4 bg-gray-200 mx-1" />

          <button type="button" onClick={() => ed?.chain().focus().toggleBulletList().run()} className="p-1.5 rounded hover:bg-gray-200" title="Bullet List">
            <List className="w-3.5 h-3.5" />
          </button>
          <button type="button" onClick={() => ed?.chain().focus().toggleOrderedList().run()} className="p-1.5 rounded hover:bg-gray-200" title="Numbered List">
            <ListOrdered className="w-3.5 h-3.5" />
          </button>
          <button type="button" onClick={() => ed?.chain().focus().toggleTaskList().run()} className="p-1.5 rounded hover:bg-gray-200" title="Checklist">
            <CheckSquare className="w-3.5 h-3.5" />
          </button>

          <div className="w-px h-4 bg-gray-200 mx-1" />

          <button
            type="button"
            onClick={() => ed?.chain().focus().wrapIn('callout').run()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-gray-200 text-xs"
          >
            <Lightbulb className="w-3.5 h-3.5 text-amber-500" />
            Callout
          </button>
          <button
            type="button"
            onClick={() => ed?.chain().focus().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-gray-200 text-xs"
          >
            <TableIcon className="w-3.5 h-3.5 text-blue-600" />
            Table
          </button>
          <button
            type="button"
            onClick={() => imageInputRef.current?.click()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-gray-200 text-xs"
          >
            <ImageIcon className="w-3.5 h-3.5 text-emerald-600" />
            Image
          </button>
        </div>

        {/* Editor Canvas + Snapshot History Drawer */}
        <div className="flex-1 flex overflow-hidden">
          {!activeDocPath ? (
            <div className="flex-1 flex items-center justify-center p-8">
              <div className="max-w-md text-center">
                <h2 className="text-xl font-bold mb-2">Local-First Folderized Docs</h2>
                <p className="text-sm text-gray-500 leading-relaxed mb-5">
                  Open any folder on your device to read and write real <code className="text-gray-800">.md</code> files
                  directly on disk, backed by a Notion-style schema editor and snapshot history.
                </p>
                <div className="flex gap-2.5 justify-center">
                  <button
                    type="button"
                    onClick={handleConnectFolder}
                    className="px-4 py-2 rounded-md bg-gray-900 hover:bg-gray-700 text-white text-xs font-medium cursor-pointer"
                  >
                    Open Local Folder
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCreateDoc()}
                    className="px-4 py-2 rounded-md bg-white border border-gray-200 hover:bg-gray-100 text-xs font-medium cursor-pointer"
                  >
                    Create Quick Note
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="max-w-3xl w-full mx-auto px-14 pt-9">
                <input
                  id="folio-doc-title"
                  name="folio-doc-title"
                  type="text"
                  value={docTitle}
                  onChange={(e) => setDocTitle(e.target.value)}
                  onBlur={handleRenameTitle}
                  placeholder="Untitled Document"
                  aria-label="Document title"
                  className="w-full text-3xl font-bold text-gray-900 outline-none mb-2 text-left"
                />
                <div className="text-xs text-gray-400 pb-3 border-b border-gray-200 text-left">
                  Stored in {provider?.label} · Path: /{activeDocPath}
                </div>
              </div>

              <FolioEditor
                docPath={activeDocPath}
                initialHtml={initialHtml}
                provider={provider}
                onChangeHtml={handleEditorHtmlChange}
                onStatsChange={setStats}
                editorRefOut={editorRef}
                imageInputRef={imageInputRef}
              />
            </div>
          )}

          {/* Version History Drawer */}
          {historyOpen && (
            <aside className="w-80 border-l border-gray-200 bg-gray-50/60 flex flex-col shrink-0">
              <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wide text-gray-700">Version History</h3>
                <button type="button" onClick={() => setHistoryOpen(false)} className="p-1 rounded hover:bg-gray-200">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex border-b border-gray-200 text-xs">
                <button
                  type="button"
                  onClick={() => setHistoryTab('rendered')}
                  className={`flex-1 py-2 font-medium border-b-2 ${
                    historyTab === 'rendered' ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500'
                  }`}
                >
                  Snapshot Preview
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryTab('diff')}
                  className={`flex-1 py-2 font-medium border-b-2 ${
                    historyTab === 'diff' ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500'
                  }`}
                >
                  Raw HTML / Text
                </button>
              </div>
              <div className="max-h-52 overflow-y-auto border-b border-gray-200">
                {versions.map((v) => (
                  <div
                    key={v.id}
                    onClick={async () => {
                      const full = await provider.readVersion(activeDocPath, v.id);
                      setSelectedVersion(full);
                    }}
                    className={`px-4 py-2.5 border-b border-gray-100 cursor-pointer text-xs ${
                      selectedVersion?.id === v.id ? 'bg-blue-50' : 'hover:bg-gray-100'
                    }`}
                  >
                    <div className="font-semibold">{v.label}</div>
                    <div className="text-[11px] text-gray-400">
                      {new Date(v.timestamp).toLocaleString()} · {v.wordCount} words
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex-1 p-3.5 overflow-y-auto flex flex-col gap-2.5">
                {selectedVersion ? (
                  <>
                    <div className="text-[11px] text-gray-500">{selectedVersion.label}</div>
                    <div
                      className="flex-1 bg-white border border-gray-200 rounded-md p-2.5 text-xs overflow-y-auto"
                      dangerouslySetInnerHTML={
                        historyTab === 'rendered'
                          ? { __html: selectedVersion.content }
                          : undefined
                      }
                    >
                      {historyTab === 'diff' ? selectedVersion.content : null}
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await handleSaveCheckpoint('Auto-backup before restore');
                        editorRef.current?.commands.setContent(selectedVersion.content, true);
                      }}
                      className="w-full py-1.5 rounded-md bg-gray-900 hover:bg-gray-700 text-white text-xs font-medium cursor-pointer"
                    >
                      Restore This Version
                    </button>
                  </>
                ) : (
                  <div className="text-xs text-gray-400">Select a snapshot to inspect</div>
                )}
              </div>
            </aside>
          )}
        </div>

        {/* Status Bar */}
        <footer className="h-7 border-t border-gray-200 px-5 flex items-center justify-between text-[11px] text-gray-500 bg-gray-50">
          <span>
            {stats.words} words · {stats.chars} chars
          </span>
          <span>{activeDocPath || '—'}</span>
        </footer>
      </main>
    </div>
  );
}