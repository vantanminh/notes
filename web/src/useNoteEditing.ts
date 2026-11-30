import { useEffect, useRef, useState } from 'preact/hooks';
import { imageIds } from '@shared/markdown';
import { noteFolder, UNFILED } from '@shared/folders';
import { Api, ApiError, errorMessage } from './api';
import {
  applySnapshot, deleteNote, folders, getNote, matchesLock, newId, newLockKey, readLocked, removeFiles, saveNote, withEditedBody,
  type FileRef, type Note, type NoteKey,
} from './vault';

type Editing = {
  holder: string;
  expiresAt: number;
  base: number;
  note: Note;
  body: string;
  initialBody: string;
  key: NoteKey | null;
  revision: number;
  saved: number;
  pending: Promise<void> | null;
  /** Attachments taken out of the note; their blobs are deleted once the note no longer references them. */
  removed: FileRef[];
};
type Hooks = { onSaved: () => void; onKey: (key: NoteKey | null) => void; onDeleted: () => void };
const RENEW_MS = 10_000;

export function useNoteEditing(note: Note, isNew: boolean, key: NoteKey | null, hooks: Hooks, leave: { current: (() => Promise<boolean>) | null }) {
  const { onSaved } = hooks;
  const [phase, setPhase] = useState<'read' | 'starting' | 'edit' | 'finishing' | 'lost'>('read');
  const [error, setError] = useState('');
  const [blocked, setBlocked] = useState(false);
  const [requested, setRequested] = useState(false);
  const [releaseRequested, setReleaseRequested] = useState(false);
  const [files, setFiles] = useState(note.files);
  const [pinned, setPinned] = useState(note.pinned);
  const [locked, setLocked] = useState(!!note.locked);
  const [uploading, setUploading] = useState(false);
  const session = useRef<Editing | null>(null);
  const mode = useRef(phase);
  const mounted = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const uploadInProgress = useRef(false);

  const changePhase = (next: typeof phase) => {
    mode.current = next;
    setPhase(next);
  };

  const start = async () => {
    if (mode.current !== 'read') return;
    changePhase('starting');
    setError('');
    setBlocked(false);
    setRequested(false);
    const holder = newId();
    let acquired = false;
    try {
      const lease = await Api.acquireEdit(note.id, holder);
      acquired = true;
      if (!mounted.current || folders.lockedFolderFor(note.id)) return;
      if (lease.change) {
        applySnapshot(lease.change);
        onSaved();
      }
      const latest = lease.change ? getNote(note.id) : isNew ? note : null;
      if (!latest || (latest.locked && !matchesLock(key, latest.locked))) return;
      const body = latest.locked ? readLocked(latest.locked, key!) : latest.body;
      session.current = {
        holder, expiresAt: lease.expiresAt, base: lease.change?.version ?? 0, note: latest,
        body, initialBody: body, key, revision: 0, saved: 0, pending: null, removed: [],
      };
      setFiles(latest.files);
      setPinned(latest.pinned);
      setLocked(!!latest.locked);
      setReleaseRequested(lease.releaseRequested);
      changePhase('edit');
    } catch (e) {
      if (!mounted.current) return;
      if (e instanceof ApiError && e.code === 'note_editing') setBlocked(true);
      else setError(errorMessage(e));
    } finally {
      if (session.current?.holder !== holder) {
        if (acquired) void Api.releaseEdit(note.id, holder).catch(() => {});
        if (mounted.current) changePhase('read');
      }
    }
  };

  const lost = (active: Editing) => {
    if (session.current !== active) return;
    clearTimeout(timer.current);
    void Api.releaseEdit(note.id, active.holder).catch(() => {});
    setError('Phiên chỉnh sửa đã kết thúc. Bạn có thể lưu phần chưa đồng bộ vào một ghi chú mới.');
    setReleaseRequested(false);
    changePhase('lost');
  };

  const flush = async (active: Editing): Promise<void> => {
    while (active.pending) await active.pending;
    if (session.current !== active || active.saved === active.revision) return;
    const revision = active.revision;
    const snapshot = withEditedBody(active.note, active.body, active.key);
    const request = (async () => {
      try {
        active.base = await saveNote(snapshot, active.base, active.holder);
        active.saved = revision;
        if (mounted.current) onSaved();
      } catch (e) {
        if (e instanceof ApiError && (e.code === 'edit_lease_lost' || e.code === 'edit_conflict')) lost(active);
        throw e;
      }
    })();
    active.pending = request;
    try {
      await request;
    } finally {
      if (active.pending === request) active.pending = null;
    }
  };

  const reportSaveFailure = (e: unknown) => {
    if (mode.current !== 'lost') setError(errorMessage(e));
  };
  const schedule = (active: Editing) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(active).catch(reportSaveFailure), 900);
  };
  const updateBody = (body: string) => {
    const active = session.current;
    if (!active || mode.current !== 'edit' || body === active.body) return;
    active.body = body;
    active.revision++;
    schedule(active);
  };
  const updateFiles = (update: (current: FileRef[]) => FileRef[]) => {
    const active = session.current;
    if (!active || mode.current !== 'edit') return;
    const next = update(active.note.files);
    active.note = { ...active.note, files: next };
    active.revision++;
    setFiles(next);
    schedule(active);
  };

  const removeFile = (file: FileRef) => {
    updateFiles((current) => current.filter((f) => f.id !== file.id));
    session.current?.removed.push(file);
  };

  const mutate = (update: (current: Note) => Note, nextKey?: NoteKey | null) => {
    const active = session.current;
    if (!active || mode.current !== 'edit') return null;
    active.note = update(active.note);
    if (nextKey !== undefined) active.key = nextKey;
    active.revision++;
    return active;
  };
  const togglePin = () => {
    const active = mutate((current) => ({ ...current, pinned: !current.pinned }));
    if (!active) return;
    setPinned(active.note.pinned);
    schedule(active);
  };
  const lock = async (password: string) => {
    const nextKey = await newLockKey(password);
    const active = mutate((current) => ({ ...current, locked: { salt: nextKey.salt, v: 2, data: '', title: '' } }), nextKey);
    if (!active) return;
    setLocked(true);
    hooks.onKey(nextKey);
    clearTimeout(timer.current);
    await flush(active).catch(reportSaveFailure);
  };
  const unlock = async () => {
    const active = mutate((current) => ({ ...current, locked: null }), null);
    if (!active) return;
    setLocked(false);
    hooks.onKey(null);
    clearTimeout(timer.current);
    await flush(active).catch(reportSaveFailure);
  };

  const remove = async () => {
    const active = session.current;
    if (!active || uploadInProgress.current || mode.current !== 'edit') return;
    changePhase('finishing');
    setError('');
    clearTimeout(timer.current);
    try {
      while (active.pending) await active.pending.catch(() => {});
      await deleteNote(active.note, active.base, active.holder);
      removeFiles(active.removed);
      session.current = null;
      void Api.releaseEdit(note.id, active.holder).catch(() => {});
      void folders.forgetNote(note.id).catch(() => {});
      changePhase('read');
      hooks.onDeleted();
    } catch (e) {
      if (e instanceof ApiError && (e.code === 'edit_lease_lost' || e.code === 'edit_conflict')) return lost(active);
      reportSaveFailure(e);
      if (session.current === active) changePhase('edit');
    }
  };

  const finish = async () => {
    if (mode.current === 'read') return true;
    const active = session.current;
    if (!active || uploadInProgress.current || mode.current !== 'edit') return false;
    changePhase('finishing');
    setError('');
    clearTimeout(timer.current);
    try {
      const used = new Set(imageIds(active.body));
      const dropped = active.note.files.filter((f) => f.kind === 'image' && !used.has(f.id));
      if (dropped.length) {
        active.note = { ...active.note, files: active.note.files.filter((f) => !dropped.includes(f)) };
        active.removed.push(...dropped);
        active.revision++;
        setFiles(active.note.files);
      }
      await flush(active);
      removeFiles(active.removed);
      active.removed = [];
      await Api.releaseEdit(note.id, active.holder);
      session.current = null;
      setReleaseRequested(false);
      changePhase('read');
      return true;
    } catch (e) {
      reportSaveFailure(e);
      if (session.current === active && active.expiresAt > Date.now() && (mode.current as string) !== 'lost') changePhase('edit');
      else lost(active);
      return false;
    }
  };

  /** Runs a note action from reading mode: takes the edit lease, applies the action, saves and hands the lease back. */
  const quick = async (action: () => Promise<void> | void) => {
    const reading = mode.current === 'read';
    if (reading) await start();
    if (mode.current !== 'edit') return;
    await action();
    if (reading && mode.current === 'edit') await finish();
  };

  const requestRelease = async () => {
    try {
      const result = await Api.requestEditRelease(note.id, newId());
      setRequested(result.requested);
      if (!result.requested) {
        setBlocked(false);
        setError('Phiên kia đã thoát. Bạn có thể thử chỉnh sửa lại.');
      }
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const recover = async () => {
    const active = session.current;
    if (!active || mode.current !== 'lost') return;
    const id = newId();
    const holder = newId();
    changePhase('finishing');
    try {
      const folder = noteFolder(folders.snapshot(), note.id);
      if (folder !== UNFILED) await folders.move(id, folder);
      await Api.acquireEdit(id, holder);
      const now = Date.now();
      await saveNote(withEditedBody({ ...active.note, id, createdAt: now }, active.body, active.key), 0, holder);
      session.current = null;
      changePhase('read');
      setError('');
      onSaved();
    } catch (e) {
      if (!getNote(id)) void folders.forgetNote(id).catch(() => {});
      changePhase('lost');
      setError(errorMessage(e));
    } finally {
      void Api.releaseEdit(id, holder).catch(() => {});
    }
  };

  useEffect(() => { leave.current = finish; });
  const lifecycle = useRef({ start, lost });
  useEffect(() => { lifecycle.current = { start, lost }; });

  useEffect(() => {
    if (isNew) void lifecycle.current.start();
    const beforeUnload = (event: BeforeUnloadEvent) => {
      const active = session.current;
      if (active && (active.saved !== active.revision || uploadInProgress.current)) event.preventDefault();
    };
    const pageHide = () => {
      const active = session.current;
      if (active && active.saved === active.revision) void Api.releaseEdit(note.id, active.holder).catch(() => {});
    };
    window.addEventListener('beforeunload', beforeUnload);
    window.addEventListener('pagehide', pageHide);
    return () => {
      mounted.current = false;
      leave.current = null;
      clearTimeout(timer.current);
      window.removeEventListener('beforeunload', beforeUnload);
      window.removeEventListener('pagehide', pageHide);
      const active = session.current;
      if (active && active.saved === active.revision) void Api.releaseEdit(note.id, active.holder).catch(() => {});
    };
  }, [isNew, leave, note.id]);

  useEffect(() => {
    if (phase !== 'edit' && phase !== 'finishing') return;
    let pending = false;
    const renew = async () => {
      const active = session.current;
      if (!active || pending) return;
      if (Date.now() >= active.expiresAt) return lifecycle.current.lost(active);
      pending = true;
      try {
        const lease = await Api.renewEdit(note.id, active.holder);
        if (session.current !== active || !mounted.current) return;
        active.expiresAt = lease.expiresAt;
        setReleaseRequested(lease.releaseRequested);
      } catch (e) {
        if (e instanceof ApiError && e.code === 'edit_lease_lost') lifecycle.current.lost(active);
      } finally {
        pending = false;
      }
    };
    const interval = setInterval(() => void renew(), RENEW_MS);
    const onVisible = () => { if (!document.hidden) void renew(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [note.id, phase]);

  return {
    phase, error, blocked, requested, releaseRequested, files, uploading, pinned, locked, initialBody: session.current?.initialBody,
    start, finish, quick, recover, requestRelease, updateBody, updateFiles, removeFile, togglePin, lock, unlock, remove,
    onUploading: (value: boolean) => { uploadInProgress.current = value; setUploading(value); },
    discard: () => { session.current = null; setError(''); changePhase('read'); },
  };
}
