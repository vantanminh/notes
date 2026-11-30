import { randomUUID } from 'expo-crypto';
import * as SQLite from 'expo-sqlite';
import { notesChanged } from './events';
import { summarize } from './markdown';

export type FileRef = { id: string; name: string; size: number; mime: string; kind: 'image' | 'file' };

/** Password-locked note: `data` is the body sealed with a key derived from the note password. */
export type LockBox = { salt: string; data: string; title: string; v?: 2 };

/** What gets encrypted and synced. */
export type NotePayload = { body: string; files: FileRef[]; pinned: boolean; createdAt: number; updatedAt: number; locked?: LockBox | null };

export type Note = Omit<NotePayload, 'locked'> & { id: string; title: string; preview: string; locked: LockBox | null };

type Row = {
  id: string;
  body: string;
  files: string;
  pinned: number;
  created_at: number;
  updated_at: number;
  deleted: number;
  version: number;
  rev: number;
  synced_rev: number;
  synced_hash: string | null;
  locked: string | null;
};

export const db = SQLite.openDatabaseSync('notes.db');

db.execSync(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    files TEXT NOT NULL DEFAULT '[]',
    pinned INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 0,
    rev INTEGER NOT NULL DEFAULT 0,
    synced_rev INTEGER NOT NULL DEFAULT 0,
    synced_hash TEXT
  );
  CREATE INDEX IF NOT EXISTS notes_dirty ON notes (rev, synced_rev);
  CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY NOT NULL, v TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS folder_jobs (
    note_id TEXT PRIMARY KEY,
    folder_id TEXT NOT NULL
  );
  CREATE TRIGGER IF NOT EXISTS clear_folder_job AFTER DELETE ON notes
  BEGIN
    DELETE FROM folder_jobs WHERE note_id = OLD.id;
  END;
  CREATE TABLE IF NOT EXISTS file_jobs (id TEXT PRIMARY KEY NOT NULL, op TEXT NOT NULL);
`);
if (!db.getAllSync<{ name: string }>('PRAGMA table_info(notes)').some((c) => c.name === 'locked')) {
  db.execSync('ALTER TABLE notes ADD COLUMN locked TEXT');
}

const toNote = (r: Row): Note => {
  const files = JSON.parse(r.files) as FileRef[];
  const locked: LockBox | null = r.locked ? JSON.parse(r.locked) : null;
  const summary = locked ? { title: locked.title, preview: '' } : summarize(r.body);
  return { id: r.id, body: r.body, files, pinned: !!r.pinned, createdAt: r.created_at, updatedAt: r.updated_at, locked, ...summary };
};

export const toPayload = (r: Pick<Row, 'body' | 'files' | 'pinned' | 'created_at' | 'updated_at' | 'locked'>): NotePayload => ({
  body: r.body,
  files: JSON.parse(r.files),
  pinned: !!r.pinned,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  locked: r.locked ? JSON.parse(r.locked) : null,
});

export const newId = () => randomUUID().replace(/-/g, '');

export const Meta = {
  get: (k: string) => db.getFirstSync<{ v: string }>('SELECT v FROM meta WHERE k = ?', k)?.v ?? null,
  set: (k: string, v: string) => db.runSync('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', k, v),
};

export const Notes = {
  list(): Note[] {
    return db.getAllSync<Row>('SELECT * FROM notes WHERE deleted = 0 ORDER BY pinned DESC, updated_at DESC').map(toNote);
  },
  get(id: string): Note | null {
    const r = db.getFirstSync<Row>('SELECT * FROM notes WHERE id = ? AND deleted = 0', id);
    return r ? toNote(r) : null;
  },
  raw: (id: string) => db.getFirstSync<Row>('SELECT * FROM notes WHERE id = ?', id),
  create(id = newId()): string {
    const now = Date.now();
    db.runSync('INSERT INTO notes (id, created_at, updated_at, rev) VALUES (?, ?, ?, 0)', id, now, now);
    return id;
  },
  /** Local write; only bumps `rev` (marks dirty) when something actually changed. */
  update(id: string, patch: Partial<Pick<NotePayload, 'body' | 'files' | 'pinned' | 'locked'>>) {
    const cur = db.getFirstSync<Row>('SELECT * FROM notes WHERE id = ?', id);
    if (!cur) return false;
    const body = patch.body ?? cur.body;
    const files = patch.files ? JSON.stringify(patch.files) : cur.files;
    const pinned = patch.pinned === undefined ? cur.pinned : patch.pinned ? 1 : 0;
    const locked = patch.locked === undefined ? cur.locked : patch.locked ? JSON.stringify(patch.locked) : null;
    if (body === cur.body && files === cur.files && pinned === cur.pinned && locked === cur.locked) return false;
    const touched = body !== cur.body || files !== cur.files || locked !== cur.locked;
    db.runSync(
      'UPDATE notes SET body = ?, files = ?, pinned = ?, locked = ?, updated_at = ?, rev = rev + 1 WHERE id = ?',
      body,
      files,
      pinned,
      locked,
      touched ? Date.now() : cur.updated_at,
      id,
    );
    notesChanged.emit();
    return true;
  },
  remove(id: string) {
    const cur = db.getFirstSync<Row>('SELECT * FROM notes WHERE id = ?', id);
    if (!cur) return;
    for (const f of JSON.parse(cur.files) as FileRef[]) FileJobs.add(f.id, 'delete');
    if (cur.version === 0) db.runSync('DELETE FROM notes WHERE id = ?', id);
    else db.runSync("UPDATE notes SET deleted = 1, body = '', files = '[]', locked = NULL, rev = rev + 1 WHERE id = ?", id);
    notesChanged.emit();
  },
  /** A note created but left empty is discarded instead of synced. */
  discardIfEmpty(id: string) {
    const cur = db.getFirstSync<Row>('SELECT * FROM notes WHERE id = ?', id);
    if (!cur || cur.deleted || cur.locked || cur.body.trim() || cur.files !== '[]') return false;
    this.remove(id);
    return cur.version === 0;
  },
  dirty: (limit: number, skip: Set<string>) =>
    db.getAllSync<Row>(`SELECT * FROM notes WHERE rev > synced_rev AND id NOT IN (SELECT value FROM json_each(?))
      AND (version > 0 OR id NOT IN (SELECT note_id FROM folder_jobs)) LIMIT ?`, JSON.stringify([...skip]), limit),
  dirtyCount: () => db.getFirstSync<{ n: number }>('SELECT COUNT(*) AS n FROM notes WHERE rev > synced_rev')?.n ?? 0,
  markSynced(id: string, version: number, rev: number, hash: string | null) {
    db.runSync('UPDATE notes SET version = ?, synced_rev = MAX(synced_rev, ?), synced_hash = ? WHERE id = ?', version, rev, hash, id);
  },
  /** Applies a decrypted server version (no local pending changes). */
  applyRemote(id: string, version: number, p: NotePayload | null, hash: string | null) {
    if (!p) db.runSync('DELETE FROM notes WHERE id = ?', id);
    else
      db.runSync(
        `INSERT INTO notes (id, body, files, pinned, created_at, updated_at, deleted, version, rev, synced_rev, synced_hash, locked)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, 0, 0, ?, ?)
         ON CONFLICT(id) DO UPDATE SET body = excluded.body, files = excluded.files, pinned = excluded.pinned, locked = excluded.locked,
           created_at = excluded.created_at, updated_at = excluded.updated_at, deleted = 0,
           version = excluded.version, synced_rev = notes.rev, synced_hash = excluded.synced_hash`,
        id,
        p.body,
        JSON.stringify(p.files),
        p.pinned ? 1 : 0,
        p.createdAt,
        p.updatedAt,
        version,
        hash,
        p.locked ? JSON.stringify(p.locked) : null,
      );
  },
  /** Keeps a local edit that lost a conflict as a separate note so nothing is ever lost. */
  forkLocal(id: string, folderId?: string) {
    const cur = db.getFirstSync<Row>('SELECT * FROM notes WHERE id = ?', id);
    if (!cur || cur.deleted) return;
    const copyId = newId();
    db.withTransactionSync(() => {
      db.runSync(
        'INSERT INTO notes (id, body, files, pinned, created_at, updated_at, locked, rev) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
        copyId, cur.body, cur.files, cur.pinned, cur.created_at, Date.now(), cur.locked,
      );
      if (folderId) FolderJobs.queue(copyId, folderId);
    });
  },
};

export const FolderJobs = {
  pending: (noteId: string) =>
    db.getFirstSync<{ folder_id: string }>('SELECT folder_id FROM folder_jobs WHERE note_id = ?', noteId)?.folder_id,
  pendingAssignments: () => new Map(db.getAllSync<{ note_id: string; folder_id: string }>('SELECT * FROM folder_jobs')
    .map(({ note_id, folder_id }) => [note_id, folder_id])),
  queue: (noteId: string, folderId: string) =>
    db.runSync('INSERT OR REPLACE INTO folder_jobs (note_id, folder_id) VALUES (?, ?)', noteId, folderId),
  ready: () => db.getAllSync<{ note_id: string; folder_id: string }>(
    'SELECT folder_jobs.* FROM folder_jobs JOIN notes ON notes.id = folder_jobs.note_id WHERE (notes.version > 0 OR notes.rev > 0) AND notes.deleted = 0',
  ),
  done: (noteId: string, folderId: string) => db.runSync('DELETE FROM folder_jobs WHERE note_id = ? AND folder_id = ?', noteId, folderId),
};

export const FileJobs = {
  add: (id: string, op: 'upload' | 'delete') => db.runSync('INSERT OR REPLACE INTO file_jobs (id, op) VALUES (?, ?)', id, op),
  all: () => db.getAllSync<{ id: string; op: 'upload' | 'delete' }>('SELECT * FROM file_jobs'),
  done: (id: string) => db.runSync('DELETE FROM file_jobs WHERE id = ?', id),
  pendingUpload: (id: string) => !!db.getFirstSync("SELECT 1 FROM file_jobs WHERE id = ? AND op = 'upload'", id),
};

export function wipeLocal() {
  db.execSync('DELETE FROM notes; DELETE FROM meta; DELETE FROM file_jobs; DELETE FROM folder_jobs;');
  notesChanged.emit();
}
