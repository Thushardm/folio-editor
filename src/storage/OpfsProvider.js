import { LocalFsProvider } from './LocalFsProvider.js';

export class OpfsProvider extends LocalFsProvider {
  get id() { return 'opfs-sandbox'; }
  get label() { return 'Browser Sandbox'; }
  get rootName() { return 'Browser Workspace'; }

  static async create() {
    const root = await navigator.storage.getDirectory();
    const workspaceDir = await root.getDirectoryHandle('folio-workspace', { create: true });
    const provider = new OpfsProvider(workspaceDir);

    const tree = await provider.listTree();
    if (tree.length === 0) {
      await provider.createFolder('Notes');
      await provider.writeDoc(
        'Notes/Welcome.md',
        '# Welcome to Folio\n\nClick **Open Folder** in the top-left to connect a real local directory on your computer, or start writing right here.\n\n- [x] Local-first storage\n- [ ] Native Markdown round-trip\n'
      );
    }
    return provider;
  }
}