import { AppState } from 'react-native';
import { derivePasswordKeyV1, derivePasswordKeyV2, newSalt, openJSON, sealJSON } from './crypto';
import { Notes, type LockBox } from './db';
import { getMasterKey } from './keyring';
import { summarize } from './markdown';
import { scheduleSync } from './sync';

/** Key material for an unlocked note; lives only in memory. */
export type NoteKey = { key: Uint8Array; salt: string };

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
  v: 2,
  salt: nk.salt,
  data: sealJSON(nk.key, { body }, AAD),
  title: summarize(body).title,
});

async function newKey(password: string): Promise<NoteKey> {
  const salt = newSalt();
  return { key: await derivePasswordKeyV2(password, salt, getMasterKey()), salt };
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

/** Throws if the password is wrong (AEAD authentication fails). Upgrades v1 boxes to the fast v2 format. */
export async function unlockWithPassword(noteId: string, password: string, box: LockBox) {
  if (box.v === 2) {
    const nk: NoteKey = { key: await derivePasswordKeyV2(password, box.salt, getMasterKey()), salt: box.salt };
    const body = open(nk, box);
    session.set(noteId, nk);
    return { nk, body };
  }
  const body = open({ key: await derivePasswordKeyV1(password, box.salt), salt: box.salt }, box);
  const nk = await newKey(password);
  if (Notes.update(noteId, { locked: sealBody(nk, body) })) scheduleSync();
  session.set(noteId, nk);
  return { nk, body };
}
