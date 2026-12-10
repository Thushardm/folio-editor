import { LocalFsProvider } from './LocalFsProvider.js';

/**
 * Automatic fallback using Origin Private File System (OPFS).
 * Works across Chrome, Edge, Firefox, and Safari without user prompts.
 */
export class OpfsProvider extends LocalFsProvider {
  get id() { return 'opfs-sandbox'; }
  get label() { return 'Browser Sandbox'; }
  get rootName() { return 'Browser Workspace'; }

  static async create() {
    const root = await navigator.storage.getDirectory();
    const workspaceDir = await root.getDirectoryHandle('folio-workspace', { create: true });
    const provider = new OpfsProvider(workspaceDir);

    // Seed starter folder & welcome doc if empty
    const tree = await provider.listTree();
    if (tree.length === 0) {
      await provider.createFolder('Notes');
      await provider.writeDoc(
        'Notes/Welcome.html',
        '<h1>Welcome to Folio</h1><p>Click <b>Open Folder</b> in the top-left to connect a real local directory on your computer, or start writing right here.</p>'
      );
    }
    return provider;
  }
}