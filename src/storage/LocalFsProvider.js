import { StorageProvider } from './StorageProvider.js';

const DB_NAME = 'folio-fs-handles';
const STORE_NAME = 'handles';
const HANDLE_KEY = 'primary-root';

function openHandleDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE_NAME);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function savePersistedHandle(dirHandle) {
  const db = await openHandleDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(dirHandle, HANDLE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadPersistedHandle() {
  const db = await openHandleDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(HANDLE_KEY);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export class LocalFsProvider extends StorageProvider {
  constructor(rootHandle) {
    super();
    this.rootHandle = rootHandle;
    this._assetUrlCache = new Map();
  }

  get id() { return 'local-fs'; }
  get label() { return 'Local Disk'; }
  get rootName() { return this.rootHandle.name; }

  static isSupported() {
    return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
  }

  static async pickDirectory() {
    const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
    await savePersistedHandle(handle);
    return new LocalFsProvider(handle);
  }

  async _resolveDir(parts, create = false) {
    let current = this.rootHandle;
    for (const part of parts) {
      if (!part) continue;
      current = await current.getDirectoryHandle(part, { create });
    }
    return current;
  }

  _splitPath(relPath) {
    const clean = relPath.replace(/^\/+|\/+$/g, '');
    const parts = clean ? clean.split('/') : [];
    const name = parts.pop();
    return { dirParts: parts, name };
  }

  async listTree(dirHandle = this.rootHandle, prefix = '') {
    const entries = [];
    for await (const [name, handle] of dirHandle.entries()) {
      if (name.startsWith('.')) continue; // Hide .folio metadata folder
      const relPath = prefix ? `${prefix}/${name}` : name;
      if (handle.kind === 'directory') {
        const children = await this.listTree(handle, relPath);
        entries.push({ type: 'folder', name, path: relPath, children });
      } else if (name.endsWith('.md') || name.endsWith('.html') || name.endsWith('.txt')) {
        entries.push({ type: 'doc', name, path: relPath });
      }
    }
    return entries.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  async readDoc(relPath) {
    const { dirParts, name } = this._splitPath(relPath);
    const dir = await this._resolveDir(dirParts, false);
    const fileHandle = await dir.getFileHandle(name);
    const file = await fileHandle.getFile();
    return await file.text();
  }

  async writeDoc(relPath, content) {
    const { dirParts, name } = this._splitPath(relPath);
    const dir = await this._resolveDir(dirParts, true);
    const fileHandle = await dir.getFileHandle(name, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(content);
    await writable.close();
  }

  async writeAsset(relPath, blob) {
    const { dirParts, name } = this._splitPath(relPath);
    const dir = await this._resolveDir(dirParts, true);
    const fileHandle = await dir.getFileHandle(name, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();
    const url = URL.createObjectURL(blob);
    this._assetUrlCache.set(relPath, url);
    return url;
  }

  async readAssetUrl(relPath) {
    if (this._assetUrlCache.has(relPath)) {
      return this._assetUrlCache.get(relPath);
    }
    const { dirParts, name } = this._splitPath(relPath);
    const dir = await this._resolveDir(dirParts, false);
    const fileHandle = await dir.getFileHandle(name);
    const file = await fileHandle.getFile();
    const url = URL.createObjectURL(file);
    this._assetUrlCache.set(relPath, url);
    return url;
  }

  async createFolder(relPath) {
    const parts = relPath.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
    await this._resolveDir(parts, true);
  }

  async deleteEntry(relPath) {
    const { dirParts, name } = this._splitPath(relPath);
    const dir = await this._resolveDir(dirParts, false);
    await dir.removeEntry(name, { recursive: true });
  }

  async renameEntry(oldPath, newPath) {
    const content = await this.readDoc(oldPath);
    await this.writeDoc(newPath, content);
    await this.deleteEntry(oldPath);
  }

  // --- On-disk Versioning (.folio/history/<encoded-doc-key>/) ---
  _safeKey(docKey) {
    return btoa(encodeURIComponent(docKey)).replace(/[/+=]/g, '_');
  }

  async listVersions(docKey) {
    try {
      const historyDir = await this._resolveDir(['.folio', 'history', this._safeKey(docKey)], false);
      const versions = [];
      for await (const [name, handle] of historyDir.entries()) {
        if (handle.kind === 'file' && name.endsWith('.json')) {
          const file = await handle.getFile();
          const data = JSON.parse(await file.text());
          versions.push({
            id: data.id,
            label: data.label,
            timestamp: data.timestamp,
            wordCount: data.wordCount
          });
        }
      }
      return versions.sort((a, b) => b.timestamp - a.timestamp);
    } catch {
      return [];
    }
  }

  async saveVersion(docKey, snapshot) {
    const historyDir = await this._resolveDir(['.folio', 'history', this._safeKey(docKey)], true);
    const fileHandle = await historyDir.getFileHandle(`${snapshot.id}.json`, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(JSON.stringify(snapshot, null, 2));
    await writable.close();
  }

  async readVersion(docKey, versionId) {
    const historyDir = await this._resolveDir(['.folio', 'history', this._safeKey(docKey)], false);
    const fileHandle = await historyDir.getFileHandle(`${versionId}.json`);
    const file = await fileHandle.getFile();
    return JSON.parse(await file.text());
  }
}