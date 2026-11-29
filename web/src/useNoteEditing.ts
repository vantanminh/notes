import { useEffect, useRef, useState } from 'preact/hooks';
import { Api, ApiError, errorMessage } from './api';
import { applySnapshot, getNote, matchesLock, newId, readLocked, saveNote, withEditedBody, type FileRef, type Note, type NoteKey } from './vault';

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
};
const RENEW_MS = 10_000;

export function useNoteEditing(note: Note, isNew: boolean, key: NoteKey | null, onSaved: () => void, leave: { current: (() => Promise<boolean>) | null }) {
  const [phase, setPhase] = useState<'read' | 'starting' | 'edit' | 'finishing' | 'lost'>('read');
  const [error, setError] = useState('');
  const [blocked, setBlocked] = useState(false);
  const [requested, setRequested] = useState(false);
  const [releaseRequested, setReleaseRequested] = useState(false);
  const [files, setFiles] = useState(note.files);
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
      if (!mounted.current) return;
      if (lease.change) {
        applySnapshot(lease.change);
        onSaved();
      }
      const latest = lease.change ? getNote(note.id) : isNew ? note : null;
      if (!latest || (latest.locked && !matchesLock(key, latest.locked))) return;
      const body = latest.locked ? readLocked(latest.locked, key!) : latest.body;
      session.current = {
        holder, expiresAt: lease.expiresAt, base: lease.change?.version ?? 0, note: latest,
        body, initialBody: body, key, revision: 0, saved: 0, pending: null,
      };
      setFiles(latest.files);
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

  const finish = async () => {
    if (mode.current === 'read') return true;
    const active = session.current;
    if (!active || uploadInProgress.current || mode.current !== 'edit') return false;
    changePhase('finishing');
    setError('');
    clearTimeout(timer.current);
    try {
      await flush(active);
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
      await Api.acquireEdit(id, holder);
      const now = Date.now();
      await saveNote(withEditedBody({ ...active.note, id, createdAt: now }, active.body, active.key), 0, holder);
      session.current = null;
      changePhase('read');
      setError('');
      onSaved();
    } catch (e) {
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
    phase, error, blocked, requested, releaseRequested, files, uploading, initialBody: session.current?.initialBody,
    start, finish, recover, requestRelease, updateBody, updateFiles,
    onUploading: (value: boolean) => { uploadInProgress.current = value; setUploading(value); },
    discard: () => { session.current = null; setError(''); changePhase('read'); },
  };
}
