import { AppState, type AppStateStatus } from 'react-native';
import { Api, ApiError, type Change } from './api';
import { hashText, openJSON, sealJSON } from './crypto';
import { FolderJobs, Meta, Notes, toPayload, type NotePayload } from './db';
import { editHolder } from './editSession';
import { notesChanged, syncStatusChanged } from './events';
import { deleteLocalFiles, runFileJobs } from './files';
import { noteFolder, UNFILED } from './folderStore';
import { folders, syncFolders } from './folders';
import { getMasterKey, hasMasterKey } from './keyring';

/**
 * Write-minimizing sync:
 *  - Edits are saved locally right away; the network push is debounced (IDLE_MS after the last
 *    edit, at most MAX_WAIT_MS after the first) so a typing session becomes a single write.
 *  - All dirty notes go up in one request = one D1 transaction, one seq bump.
 *  - Notes whose content hash equals the last synced hash are never re-sent.
 *  - Pulls use a server cursor; an idle pull costs a single indexed point read.
 *  - Own pushes advance the cursor directly so they are not downloaded again.
 */
const IDLE_MS = 2500;
const MAX_WAIT_MS = 15000;
const POLL_MS = 30000;
const PUSH_BATCH = 40;

const aad = (id: string) => `note:${id}`;
const payloadHash = (p: NotePayload) => hashText(JSON.stringify([p.body, p.files, p.pinned, p.locked?.data ?? null]));

export type SyncState = { syncing: boolean; error: string | null; lastSync: number | null };
let state: SyncState = { syncing: false, error: null, lastSync: null };
const setState = (s: Partial<SyncState>) => {
  state = { ...state, ...s };
  syncStatusChanged.emit();
};
export const getSyncState = () => state;

let idleTimer: ReturnType<typeof setTimeout> | null = null;
let firstEditAt = 0;
let running: Promise<void> | null = null;
let again = false;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let appStateSub: { remove(): void } | null = null;

const cursor = () => Number(Meta.get('cursor') ?? 0);

function decrypt(c: Change): NotePayload {
  return openJSON<NotePayload>(getMasterKey(), c.data, aad(c.id));
}

function applyChange(c: Change) {
  const local = Notes.raw(c.id);
  if (local && local.version >= c.version) return;
  const dirty = !!local && local.rev > local.synced_rev;
  if (dirty && !local!.deleted) {
    const folder = noteFolder(folders.snapshot(), c.id);
    Notes.forkLocal(c.id, folder === UNFILED ? FolderJobs.pending(c.id) : folder);
  }
  if (c.deleted) {
    if (local) deleteLocalFiles((JSON.parse(local.files) as { id: string }[]).map((f) => f.id));
    Notes.applyRemote(c.id, c.version, null, null);
  } else {
    const p = decrypt(c);
    Notes.applyRemote(c.id, c.version, p, payloadHash(p));
  }
}

export function applyEditSnapshot(change: Change) {
  applyChange(change);
  notesChanged.emit();
}

async function push() {
  const blocked = new Set<string>();
  for (;;) {
    const rows = Notes.dirty(PUSH_BATCH, blocked);
    if (!rows.length) return;
    const sent: { id: string; rev: number; hash: string | null; base: number }[] = [];
    const changes: { id: string; base: number; deleted?: boolean; data?: string; holder?: string }[] = [];
    for (const r of rows) {
      if (r.deleted) {
        changes.push({ id: r.id, base: r.version, holder: editHolder(r.id), deleted: true });
        sent.push({ id: r.id, rev: r.rev, hash: null, base: r.version });
        continue;
      }
      const p = toPayload(r);
      const hash = payloadHash(p);
      if (hash === r.synced_hash) {
        Notes.markSynced(r.id, r.version, r.rev, hash);
        continue;
      }
      changes.push({ id: r.id, base: r.version, holder: editHolder(r.id), data: sealJSON(getMasterKey(), p, aad(r.id)) });
      sent.push({ id: r.id, rev: r.rev, hash, base: r.version });
    }
    if (!changes.length) continue;

    const before = cursor();
    const res = await Api.push(changes);
    for (const a of res.accepted) {
      const s = sent.find((x) => x.id === a.id)!;
      if (s.hash === null) Notes.applyRemote(a.id, a.version, null, null);
      else Notes.markSynced(a.id, a.version, s.rev, s.hash);
    }
    for (const id of res.blocked ?? []) blocked.add(id);
    for (const c of res.conflicts) applyChange(c);
    // Nobody else wrote in between: skip re-downloading what we just pushed.
    if (res.seq === before + 1) Meta.set('cursor', String(res.seq));
    if (res.conflicts.length) notesChanged.emit();
    if (rows.length < PUSH_BATCH) return;
  }
}

async function pull() {
  let changed = false;
  for (;;) {
    const res = await Api.pull(cursor());
    if (res.reset) {
      Meta.set('cursor', '0');
      continue;
    }
    for (const c of res.changes) {
      applyChange(c);
      changed = true;
    }
    Meta.set('cursor', String(res.cursor));
    if (!res.more) break;
  }
  if (changed) notesChanged.emit();
}

async function run() {
  if (!hasMasterKey()) return;
  setState({ syncing: true });
  try {
    await runFileJobs();
    if (FolderJobs.ready().length) await syncFolders().catch(() => {});
    await push();
    await pull();
    await syncFolders().catch(() => {});
    setState({ syncing: false, error: null, lastSync: Date.now() });
  } catch (e) {
    setState({ syncing: false, error: e instanceof ApiError ? e.code : String(e) });
  }
}

/** Single-flight: concurrent callers share the running sync; a request made mid-run triggers one more pass. */
export function syncNow(): Promise<void> {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  firstEditAt = 0;
  if (running) {
    again = true;
    return running;
  }
  running = run().finally(() => {
    running = null;
    if (again) {
      again = false;
      void syncNow();
    }
  });
  return running;
}

/** Wait for an in-progress sync, then flush any edits saved while it was running. */
export async function flushEdits() {
  while (running) await running;
  await syncNow();
}

/** Call after every local edit. */
export function scheduleSync() {
  const now = Date.now();
  if (!firstEditAt) firstEditAt = now;
  if (idleTimer) clearTimeout(idleTimer);
  const wait = Math.min(IDLE_MS, Math.max(0, firstEditAt + MAX_WAIT_MS - now));
  idleTimer = setTimeout(() => void syncNow(), wait);
}

export function startSync() {
  stopSync();
  void syncNow();
  pollTimer = setInterval(() => AppState.currentState === 'active' && void syncNow(), POLL_MS);
  appStateSub = AppState.addEventListener('change', (s: AppStateStatus) => {
    // Flush pending edits when leaving, catch up when coming back.
    if (s === 'background' || s === 'active') void syncNow();
  });
}

export function stopSync() {
  if (pollTimer) clearInterval(pollTimer);
  if (idleTimer) clearTimeout(idleTimer);
  appStateSub?.remove();
  pollTimer = idleTimer = appStateSub = null;
}
