import { AppState } from 'react-native';
import { derivePasswordKeyV1, derivePasswordKeyV2, newSalt, openJSON, sealJSON } from './crypto';
import type { LockBox } from './db';
import { getMasterKey } from './keyring';
import { summarize } from './markdown';

/** Key material for an unlocked note; lives only in memory. */
export type NoteKey = { key: Uint8Array; salt: string; v?: 2 };

const AAD = 'note-lock:v1';

/**
 * Unlocked notes stay unlocked until the app goes to the background (like Apple Notes),
 * so reopening a note costs one fast symmetric decrypt instead of a key derivation.
 */
const session = new Map<string, NoteKey>();
AppState.addEventListener('change', (s) => s === 'background' && session.clear());
export const clearNoteKeys = () => session.clear();

const open = (nk: NoteKey, box: LockBox) => openJSON<{ body: string }>(nk.key, box.data, AAD).body;

export const sealBody = (nk: NoteKey, body: string): LockBox => ({
  v: nk.v,
  salt: nk.salt,
  data: sealJSON(nk.key, { body }, AAD),
  title: summarize(body).title,
});

async function newKey(password: string): Promise<NoteKey> {
  const salt = newSalt();
  return { v: 2, key: await derivePasswordKeyV2(password, salt, getMasterKey()), salt };
}

export async function lockWithPassword(noteId: string, password: string, body: string) {
  const nk = await newKey(password);
  session.set(noteId, nk);
  return { nk, box: sealBody(nk, body) };
}

/** Instant unlock with the key cached for this app session, if any. */
export function unlockFromSession(noteId: string, box: LockBox) {
  const nk = session.get(noteId);
  if (!nk || nk.salt !== box.salt) return null;
  try {
    return { nk, body: open(nk, box) };
  } catch {
    session.delete(noteId);
    return null;
  }
}

/** Reading a password-protected note never writes to the note. */
export async function unlockWithPassword(noteId: string, password: string, box: LockBox) {
  const key = box.v === 2 ? await derivePasswordKeyV2(password, box.salt, getMasterKey()) : await derivePasswordKeyV1(password, box.salt);
  const nk: NoteKey = { key, salt: box.salt, v: box.v };
  const body = open(nk, box);
  session.set(noteId, nk);
  return { nk, body };
}
