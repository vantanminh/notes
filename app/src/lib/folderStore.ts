export type Folder = { id: string; name: string };
export type FolderIndex = { folders: Folder[]; assignments: Record<string, string> };
export type FolderSnapshot = { vault: string; version: number; data: string | null };
export type FolderReply = FolderSnapshot | { unchanged: true };
type Mutation = (index: FolderIndex) => FolderIndex;

export const UNFILED = 'unfiled';
export const FOLDER_NAME_LIMIT = 80;
export const emptyFolders: FolderIndex = { folders: [], assignments: {} };

export class FolderError extends Error {
  constructor(public code: 'name_required' | 'name_exists' | 'folder_missing' | 'folder_vault_changed') {
    super(code);
  }
}

export const folderErrorMessages = {
  name_required: 'Nhập tên thư mục từ 1 đến 80 ký tự.',
  name_exists: 'Tên thư mục này đã được sử dụng.',
  folder_missing: 'Thư mục này đã bị xóa.',
  folder_vault_changed: 'Kho ghi chú đã thay đổi. Hãy đăng nhập lại để mở thư mục.',
};

export const sortedFolders = (index: FolderIndex) => [...index.folders].sort((a, b) => a.name.localeCompare(b.name, 'vi'));
export const noteFolder = (index: FolderIndex, noteId: string) =>
  Object.hasOwn(index.assignments, noteId) ? index.assignments[noteId] : UNFILED;

type Options = {
  pull: (snapshot?: FolderSnapshot) => Promise<FolderReply>;
  push: (snapshot: FolderSnapshot, data: string) => Promise<{ version: number }>;
  open: (data: string, aad: string) => FolderIndex;
  seal: (index: FolderIndex, aad: string) => string;
  isConflict: (error: unknown) => boolean;
  cache?: { get: () => FolderSnapshot | null; set: (snapshot: FolderSnapshot) => void };
};

export function createFolderStore(options: Options) {
  let remote: FolderSnapshot | undefined;
  let index = emptyFolders;
  let generation = 0;
  let pulling: Promise<void> | null = null;
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((listener) => listener());
  const aad = (vault: string) => `folders:v1:${vault}`;

  const check = (request: number) => {
    if (request !== generation) throw new FolderError('folder_vault_changed');
  };

  const apply = (snapshot: FolderSnapshot) => {
    if (remote && snapshot.vault !== remote.vault) throw new FolderError('folder_vault_changed');
    if (remote && remote.version >= snapshot.version) return;
    const next = snapshot.data === null ? emptyFolders : options.open(snapshot.data, aad(snapshot.vault));
    options.cache?.set(snapshot);
    remote = snapshot;
    index = next;
    emit();
  };

  const refresh = () => {
    if (pulling) return pulling;
    const request = generation;
    const task = options.pull(remote).then((reply) => {
      check(request);
      if (!('unchanged' in reply)) apply(reply);
    }).finally(() => {
      if (pulling === task) pulling = null;
    });
    pulling = task;
    return task;
  };

  const change = async (mutation: Mutation) => {
    const request = generation;
    for (let attempt = 0; ; attempt++) {
      await refresh();
      check(request);
      const base = remote!;
      const next = mutation(index);
      if (next === index) return;
      const data = options.seal(next, aad(base.vault));
      try {
        const { version } = await options.push(base, data);
        check(request);
        apply({ vault: base.vault, version, data });
        return;
      } catch (e) {
        if (!options.isConflict(e) || attempt >= 4) throw e;
      }
    }
  };

  const saveFolder = (id: string, value: string, create: boolean) => change((state) => {
    const name = value.trim();
    if (!name || name.length > FOLDER_NAME_LIMIT) throw new FolderError('name_required');
    const current = state.folders.find((f) => f.id === id);
    const normalized = name.normalize('NFC').toLocaleLowerCase('vi');
    if (state.folders.some((f) => f.id !== id && f.name.normalize('NFC').toLocaleLowerCase('vi') === normalized)) {
      throw new FolderError('name_exists');
    }
    if (current?.name === name) return state;
    if (!current && !create) throw new FolderError('folder_missing');
    const folder = { id, name };
    return { ...state, folders: current ? state.folders.map((f) => f.id === id ? folder : f) : [...state.folders, folder] };
  });

  return {
    snapshot: () => index,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    hydrate() {
      const cached = options.cache?.get();
      if (cached) apply(cached);
    },
    reset() {
      generation++;
      remote = undefined;
      pulling = null;
      index = emptyFolders;
      emit();
    },
    refresh,
    saveFolder,
    deleteFolder: (id: string) => change((state) => {
      if (!state.folders.some((f) => f.id === id)) return state;
      return {
        folders: state.folders.filter((f) => f.id !== id),
        assignments: Object.fromEntries(Object.entries(state.assignments).filter(([, folder]) => folder !== id)),
      };
    }),
    move: (noteId: string, folderId: string, initialPlacement = false) => change((state) => {
      const current = noteFolder(state, noteId);
      if (current === folderId || (initialPlacement && current !== UNFILED)) return state;
      if (folderId !== UNFILED && !state.folders.some((f) => f.id === folderId)) throw new FolderError('folder_missing');
      const assignments = { ...state.assignments, [noteId]: folderId };
      if (folderId === UNFILED) delete assignments[noteId];
      return { ...state, assignments };
    }),
  };
}
