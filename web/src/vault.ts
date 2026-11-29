import { derivePasswordKeyV1, derivePasswordKeyV2, derivePin, open, openJSON, unwrapMasterKey } from '@shared/crypto';
import { Api, type Change } from './api';

export type FileRef = { id: string; name: string; size: number; mime: string; kind: 'image' | 'file' };
export type LockBox = { salt: string; data: string; title: string; v?: 2 };
export type Note = { id: string; body: string; files: FileRef[]; pinned: boolean; createdAt: number; updatedAt: number; locked?: LockBox | null };

/** The master key only lives in memory: reloading the tab asks for the PIN again. */
let masterKey: Uint8Array | null = null;
const mk = () => {
  if (!masterKey) throw new Error('locked');
  return masterKey;
};
export const isUnlocked = () => !!masterKey;

export async function unlockVault(pin: string, salt: string) {
  const { authKey, pinKey } = await derivePin(pin, salt);
  const { wrappedKey, serverShare } = await Api.unlockKey(authKey);
  masterKey = unwrapMasterKey(pinKey, serverShare, salt, wrappedKey);
}

export function lockVault() {
  masterKey = null;
  notes.clear();
  cursor = 0;
  for (const url of fileUrls.values()) URL.revokeObjectURL(url);
  fileUrls.clear();
}

// ---------- Notes (read-only mirror of the server, decrypted in memory) ----------

const notes = new Map<string, Note>();
let cursor = 0;

const apply = (c: Change) => {
  if (c.deleted) notes.delete(c.id);
  else notes.set(c.id, { ...openJSON<Omit<Note, 'id'>>(mk(), c.data, `note:${c.id}`), id: c.id });
};

/** Pulls changes since the last cursor; an idle call is a single cheap request. */
export async function refresh(): Promise<boolean> {
  let changed = false;
  for (;;) {
    const res = await Api.pull(cursor);
    if (res.reset) {
      notes.clear();
      cursor = 0;
      changed = true;
      continue;
    }
    res.changes.forEach(apply);
    changed ||= res.changes.length > 0;
    cursor = res.cursor;
    if (!res.more) return changed;
  }
}

export const allNotes = () => [...notes.values()].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);

// ---------- Password-locked notes ----------

export async function openLocked(box: LockBox, password: string): Promise<string> {
  const key = box.v === 2 ? await derivePasswordKeyV2(password, box.salt, mk()) : await derivePasswordKeyV1(password, box.salt);
  return openJSON<{ body: string }>(key, box.data, 'note-lock:v1').body;
}

// ---------- Attachments ----------

const fileUrls = new Map<string, string>();

export async function fileUrl(ref: Pick<FileRef, 'id' | 'mime'>) {
  const cached = fileUrls.get(ref.id);
  if (cached) return cached;
  const plain = open(mk(), await Api.file(ref.id), `file:${ref.id}`);
  const url = URL.createObjectURL(new Blob([plain as Uint8Array<ArrayBuffer>], { type: ref.mime }));
  fileUrls.set(ref.id, url);
  return url;
}
