import {
  createKeyBundle as jsCreateKeyBundle,
  derivePasswordKeyV1 as jsDerivePasswordKeyV1,
  derivePasswordKeyV2 as jsDerivePasswordKeyV2,
  derivePin as jsDerivePin,
  newSalt,
  open as jsOpen,
  openJSON,
  seal as jsSeal,
  sealJSON,
  unwrapMasterKey as jsUnwrapMasterKey,
} from '@shared/crypto';
import { createFolderStore } from '@shared/folders';
import { summarize } from './render';
import { Api, ApiError, type Change } from './api';
import { nativeCrypto } from './platform';

export type FileRef = { id: string; name: string; size: number; mime: string; kind: 'image' | 'file' };
export type LockBox = { salt: string; data: string; title: string; v?: 2 };
export type Note = { id: string; body: string; files: FileRef[]; pinned: boolean; createdAt: number; updatedAt: number; locked?: LockBox | null };

/** The master key only lives in memory: reloading the tab asks for the PIN again. */
let masterKey: Uint8Array | null = null;
const mk = () => {
  if (!masterKey) throw new Error('locked');
  return masterKey;
};
export const folders = createFolderStore({
  masterKey: mk,
  pull: Api.pullFolders,
  push: Api.pushFolders,
  open: (data, aad) => openJSON(mk(), data, aad),
  seal: (index, aad) => sealJSON(mk(), index, aad),
  isConflict: (error) => error instanceof ApiError && error.code === 'folder_conflict',
});

export const isUnlocked = () => !!masterKey;

const derivePin = (pin: string, salt: string) => nativeCrypto().derivePin?.(pin, salt) ?? jsDerivePin(pin, salt);
const derivePasswordKeyV1 = (password: string, salt: string) =>
  nativeCrypto().derivePasswordKeyV1?.(password, salt) ?? jsDerivePasswordKeyV1(password, salt);
const derivePasswordKeyV2 = (password: string, salt: string, key: Uint8Array) =>
  nativeCrypto().derivePasswordKeyV2?.(password, salt, key) ?? jsDerivePasswordKeyV2(password, salt, key);
const createKeyBundle = (pin: string, serverShare: string) =>
  nativeCrypto().createKeyBundle?.(pin, serverShare) ?? jsCreateKeyBundle(pin, serverShare);

async function unwrapMasterKeyEither(pinKey: Uint8Array, serverShare: string, salt: string, wrappedKey: string) {
  return nativeCrypto().unwrapMasterKey?.(pinKey, serverShare, salt, wrappedKey) ?? jsUnwrapMasterKey(pinKey, serverShare, salt, wrappedKey);
}

async function sealBytes(key: Uint8Array, plaintext: Uint8Array, aad: string) {
  return nativeCrypto().sealBytes?.(key, plaintext, aad) ?? jsSeal(key, plaintext, aad);
}

async function openBytes(key: Uint8Array, sealed: Uint8Array, aad: string) {
  return nativeCrypto().openBytes?.(key, sealed, aad) ?? jsOpen(key, sealed, aad);
}

export async function unlockVault(pin: string, salt: string) {
  const { authKey, pinKey } = await derivePin(pin, salt);
  const { wrappedKey, serverShare } = await Api.unlockKey(authKey);
  masterKey = await unwrapMasterKeyEither(pinKey, serverShare, salt, wrappedKey);
}

/** Creates the account encryption key on desktop, using the same escrow format as iOS. */
export async function setupVault(pin: string) {
  const status = await Api.keyStatus();
  if (status.hasKey) throw new ApiError(409, 'key_exists');
  const bundle = await createKeyBundle(pin, status.serverShare);
  await Api.setupKey({ salt: bundle.salt, authKey: bundle.authKey, wrappedKey: bundle.wrappedKey });
  masterKey = bundle.masterKey;
}

export function lockVault() {
  masterKey = null;
  folders.reset();
  notes.clear();
  versions.clear();
  generation++;
  pulling = null;
  cursor = 0;
  for (const url of fileUrls.values()) URL.revokeObjectURL(url);
  fileUrls.clear();
}

// ---------- Encrypted notes ----------

const notes = new Map<string, Note>();
const versions = new Map<string, number>();
let cursor = 0;
let generation = 0;
let pulling: Promise<boolean> | null = null;

export function applySnapshot(c: Change) {
  if (c.version <= (versions.get(c.id) ?? 0)) return;
  if (c.deleted) notes.delete(c.id);
  else notes.set(c.id, { ...openJSON<Omit<Note, 'id'>>(mk(), c.data, `note:${c.id}`), id: c.id });
  versions.set(c.id, c.version);
}

async function pull(account: number): Promise<boolean> {
  let changed = false;
  for (;;) {
    const res = await Api.pull(cursor);
    if (account !== generation) return false;
    if (res.reset) {
      notes.clear();
      versions.clear();
      cursor = 0;
      changed = true;
      continue;
    }
    res.changes.forEach(applySnapshot);
    changed ||= res.changes.length > 0;
    cursor = res.cursor;
    if (!res.more) return changed;
  }
}

export function refresh(): Promise<boolean> {
  if (pulling) return pulling;
  const request = pull(generation).finally(() => {
    if (pulling === request) pulling = null;
  });
  pulling = request;
  return request;
}

export const allNotes = () => [...notes.values()].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
export const getNote = (id: string) => notes.get(id);
export const newId = () => crypto.randomUUID().replace(/-/g, '');

export async function saveNote(note: Note, base: number, holder: string) {
  const { id, ...payload } = note;
  const data = sealJSON(mk(), payload, `note:${id}`);
  if (data.length > 512 * 1024) throw new ApiError(413, 'note_too_large');
  const account = generation;
  const result = await Api.push([{ id, base, holder, data }]);
  if (account !== generation) throw new ApiError(401, 'unauthorized');
  const saved = result.accepted[0];
  if (!saved) {
    result.conflicts.forEach(applySnapshot);
    throw new ApiError(409, result.blocked?.includes(id) ? 'edit_lease_lost' : 'edit_conflict');
  }
  if (saved.version > (versions.get(id) ?? 0)) {
    versions.set(id, saved.version);
    notes.set(id, note);
  }
  return saved.version;
}

/** Tombstones the note on the server; attachments are removed afterwards on a best-effort basis. */
export async function deleteNote(note: Note, base: number, holder: string) {
  if (base > 0) {
    const account = generation;
    const result = await Api.push([{ id: note.id, base, holder, deleted: true }]);
    if (account !== generation) throw new ApiError(401, 'unauthorized');
    const saved = result.accepted[0];
    if (!saved) {
      result.conflicts.forEach(applySnapshot);
      throw new ApiError(409, result.blocked?.includes(note.id) ? 'edit_lease_lost' : 'edit_conflict');
    }
    versions.set(note.id, saved.version);
  }
  notes.delete(note.id);
  removeFiles(note.files);
}

export const removeFiles = (files: FileRef[]) => {
  for (const file of files) {
    void Api.deleteFile(file.id).catch(() => {});
    const url = fileUrls.get(file.id);
    if (url) URL.revokeObjectURL(url);
    fileUrls.delete(file.id);
  }
};

// ---------- Password-locked notes ----------

export type NoteKey = { salt: string; version?: 2; key: Uint8Array };
const LOCK_AAD = 'note-lock:v1';
export const matchesLock = (key: NoteKey | null, box: LockBox) => key?.salt === box.salt && key.version === box.v;
export const readLocked = (box: LockBox, key: NoteKey) => openJSON<{ body: string }>(key.key, box.data, LOCK_AAD).body;

export async function newLockKey(password: string): Promise<NoteKey> {
  const salt = newSalt();
  return { salt, version: 2, key: await derivePasswordKeyV2(password, salt, mk()) };
}

export async function openLocked(box: LockBox, password: string): Promise<NoteKey> {
  const key = box.v === 2 ? await derivePasswordKeyV2(password, box.salt, mk()) : await derivePasswordKeyV1(password, box.salt);
  const unlocked = { salt: box.salt, version: box.v, key };
  readLocked(box, unlocked);
  return unlocked;
}

export function withEditedBody(note: Note, body: string, key: NoteKey | null): Note {
  return {
    ...note,
    body: note.locked ? '' : body,
    updatedAt: Date.now(),
    locked: note.locked && key ? { ...note.locked, data: sealJSON(key.key, { body }, LOCK_AAD), title: summarize(body).title } : note.locked,
  };
}

export async function attach(file: File, kind: FileRef['kind']): Promise<FileRef> {
  if (file.size > 50 * 1024 * 1024 - 64) throw new ApiError(413, 'file_too_large');
  const ref = { id: newId(), name: file.name, size: file.size, mime: file.type || 'application/octet-stream', kind };
  const encrypted = await sealBytes(mk(), new Uint8Array(await file.arrayBuffer()), `file:${ref.id}`);
  await Api.uploadFile(ref.id, encrypted as Uint8Array<ArrayBuffer>);
  fileUrls.set(ref.id, URL.createObjectURL(file));
  return ref;
}

// ---------- Attachments ----------

const fileUrls = new Map<string, string>();

export async function fileBytes(ref: Pick<FileRef, 'id'>) {
  return openBytes(mk(), await Api.file(ref.id), `file:${ref.id}`);
}

export async function fileUrl(ref: Pick<FileRef, 'id' | 'mime'>) {
  const cached = fileUrls.get(ref.id);
  if (cached) return cached;
  const plain = await fileBytes(ref);
  const url = URL.createObjectURL(new Blob([plain as Uint8Array<ArrayBuffer>], { type: ref.mime }));
  fileUrls.set(ref.id, url);
  return url;
}
