/**
 * Unified StorageProvider interface.
 * Implemented by LocalFsProvider (real disk), OpfsProvider (browser fallback),
 * and S3Provider (future AWS S3 / R2 cloud adapter).
 */
export class StorageProvider {
  get id() { throw new Error('Not implemented'); }
  get label() { throw new Error('Not implemented'); }
  get rootName() { throw new Error('Not implemented'); }

  async listTree() { throw new Error('Not implemented'); }
  async readDoc(relPath) { throw new Error('Not implemented'); }
  async writeDoc(relPath, content) { throw new Error('Not implemented'); }
  async createFolder(relPath) { throw new Error('Not implemented'); }
  async renameEntry(oldPath, newPath) { throw new Error('Not implemented'); }
  async deleteEntry(relPath) { throw new Error('Not implemented'); }

  // Binary asset helpers (stored in .folio/assets/)
  async writeAsset(relPath, blob) { throw new Error('Not implemented'); }
  async readAssetUrl(relPath) { throw new Error('Not implemented'); }

  // Versioning stored in .folio/history/<docKey>/
  async listVersions(docKey) { throw new Error('Not implemented'); }
  async saveVersion(docKey, snapshot) { throw new Error('Not implemented'); }
  async readVersion(docKey, versionId) { throw new Error('Not implemented'); }
}