import { derivePasswordKeyV2, newSalt, openJSON, sealJSON } from './crypto';

type FolderLock = { salt: string; check: string };
export type Folder = { id: string; name: string; lock?: FolderLock };
export type FolderIndex = { folders: Folder[]; assignments: Record<string, string> };
export type FolderSnapshot = { vault: string; version: number; data: string | null };
export type FolderReply = FolderSnapshot | { unchanged: true };
type Mutation = (index: FolderIndex) => FolderIndex;

export const UNFILED = 'unfiled';
export const FOLDER_NAME_LIMIT = 80;
export const emptyFolders: FolderIndex = { folders: [], assignments: {} };

export class FolderError extends Error {
  constructor(public code: 'name_required' | 'name_exists' | 'folder_missing' | 'folder_vault_changed' | 'folder_locked' | 'folder_lock_changed' | 'folder_password_wrong') {
    super(code);
  }
}

export const folderErrorMessages = {
  name_required: 'Nhập tên thư mục từ 1 đến 80 ký tự.',
  name_exists: 'Tên thư mục này đã được sử dụng.',
  folder_missing: 'Thư mục này đã bị xóa.',
  folder_vault_changed: 'Kho ghi chú đã thay đổi. Hãy đăng nhập lại để mở thư mục.',
  folder_locked: 'Hãy mở khóa thư mục trước.',
  folder_lock_changed: 'Khóa thư mục đã thay đổi. Hãy thử lại.',
  folder_password_wrong: 'Mật khẩu không đúng.',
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
  masterKey: () => Uint8Array;
  cache?: { get: () => FolderSnapshot | null; set: (snapshot: FolderSnapshot) => void };
};

export function createFolderStore(options: Options) {
  let remote: FolderSnapshot | undefined;
  let index = emptyFolders;
  let generation = 0;
  let pulling: Promise<void> | null = null;
  let accessGeneration = 0;
  const unlocked = new Map<string, string>();
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((listener) => listener());
  const aad = (vault: string) => `folders:v1:${vault}`;
  const lockAad = (id: string) => `folder-lock:v1:${id}`;
  const isLocked = (folder?: Folder) => !!folder?.lock && unlocked.get(folder.id) !== folder.lock.salt;
  const updateAccess = () => {
    index = { ...index };
    emit();
  };
  const requireAccess = (folder?: Folder) => {
    if (isLocked(folder)) throw new FolderError('folder_locked');
  };

  const check = (request: number) => {
    if (request !== generation) throw new FolderError('folder_vault_changed');
  };

  const apply = (snapshot: FolderSnapshot) => {
    if (remote && snapshot.vault !== remote.vault) throw new FolderError('folder_vault_changed');
    if (remote && remote.version >= snapshot.version) return;
    const next = snapshot.data === null ? { ...emptyFolders } : options.open(snapshot.data, aad(snapshot.vault));
    options.cache?.set(snapshot);
    remote = snapshot;
    index = next;
    for (const [id, salt] of unlocked) {
      if (next.folders.find((folder) => folder.id === id)?.lock?.salt !== salt) unlocked.delete(id);
    }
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
    const folder = { ...current, id, name };
    return { ...state, folders: current ? state.folders.map((f) => f.id === id ? folder : f) : [...state.folders, folder] };
  });

  const setFolderLock = (id: string, expectedSalt: string | undefined, lock?: FolderLock) => change((state) => {
    const folder = state.folders.find((f) => f.id === id);
    if (!folder) throw new FolderError('folder_missing');
    if (folder.lock?.salt !== expectedSalt) throw new FolderError('folder_lock_changed');
    return { ...state, folders: state.folders.map((f) => f.id === id ? { ...f, lock } : f) };
  });

  const verify = async (folder: Folder, password: string) => {
    const lock = folder.lock;
    if (!lock) throw new FolderError('folder_lock_changed');
    const request = generation;
    const access = accessGeneration;
    const key = await derivePasswordKeyV2(password, lock.salt, options.masterKey());
    check(request);
    if (access !== accessGeneration || index.folders.find((f) => f.id === folder.id)?.lock?.salt !== lock.salt) {
      throw new FolderError('folder_lock_changed');
    }
    try {
      openJSON(key, lock.check, lockAad(folder.id));
    } catch {
      throw new FolderError('folder_password_wrong');
    }
    return lock.salt;
  };

  return {
    snapshot: () => index,
    isReady: () => remote !== undefined,
    isLocked,
    lockedFolderFor(noteId: string, pending?: string) {
      const id = noteFolder(index, noteId);
      const folder = index.folders.find((f) => f.id === (id === UNFILED && pending ? pending : id));
      return isLocked(folder) ? folder : undefined;
    },
    async protect(id: string, password: string) {
      const request = generation;
      const salt = newSalt();
      const key = await derivePasswordKeyV2(password, salt, options.masterKey());
      check(request);
      await setFolderLock(id, undefined, { salt, check: sealJSON(key, true, lockAad(id)) });
    },
    async unlock(folder: Folder, password: string) {
      const salt = await verify(folder, password);
      unlocked.set(folder.id, salt);
      updateAccess();
    },
    async unprotect(folder: Folder, password: string) {
      const salt = await verify(folder, password);
      await setFolderLock(folder.id, salt);
    },
    relock(id: string) {
      accessGeneration++;
      if (unlocked.delete(id)) updateAccess();
    },
    clearUnlocks() {
      accessGeneration++;
      if (!unlocked.size) return;
      unlocked.clear();
      updateAccess();
    },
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
      accessGeneration++;
      unlocked.clear();
      index = emptyFolders;
      emit();
    },
    refresh,
    saveFolder,
    deleteFolder: (id: string) => change((state) => {
      const folder = state.folders.find((f) => f.id === id);
      if (!folder) return state;
      requireAccess(folder);
      return {
        folders: state.folders.filter((f) => f.id !== id),
        assignments: Object.fromEntries(Object.entries(state.assignments).filter(([, folder]) => folder !== id)),
      };
    }),
    forgetNote: (noteId: string) => change((state) => {
      if (noteFolder(state, noteId) === UNFILED) return state;
      const assignments = { ...state.assignments };
      delete assignments[noteId];
      return { ...state, assignments };
    }),
    move: (noteId: string, folderId: string, initialPlacement = false) => change((state) => {
      const current = noteFolder(state, noteId);
      if (current === folderId || (initialPlacement && current !== UNFILED)) return state;
      const destination = state.folders.find((f) => f.id === folderId);
      if (folderId !== UNFILED && !destination) throw new FolderError('folder_missing');
      requireAccess(state.folders.find((f) => f.id === current));
      if (!initialPlacement) requireAccess(destination);
      const assignments = { ...state.assignments, [noteId]: folderId };
      if (folderId === UNFILED) delete assignments[noteId];
      return { ...state, assignments };
    }),
  };
}
