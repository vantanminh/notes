import { FolderError, noteFolder, sortedFolders, UNFILED } from '@shared/folders';
import { lazy, Suspense, useSyncExternalStore } from 'preact/compat';
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { errorMessage } from './api';
import { FolderPicker, MoveNote } from './FolderPicker';
import { Icon } from './icons';
import { useNoteEditing } from './useNoteEditing';
import { renderMarkdown, summarize } from './render';
import { allNotes, fileUrl, folders, getNote, matchesLock, newId, openLocked, readLocked, refresh, type FileRef, type Note, type NoteKey } from './vault';

const NoteEditor = lazy(() => import('./NoteEditor').then((module) => ({ default: module.NoteEditor })));
const POLL_MS = 30000;

const formatDate = (ts: number) => {
  const d = new Date(ts);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('vi-VN', { day: 'numeric', month: 'numeric', year: 'numeric' });
};
const formatBytes = (n: number) => (n < 1024 ** 2 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`);
const titleOf = (n: Note) => (n.locked ? n.locked.title : summarize(n.body).title) || 'Ghi chú mới';

export function NotesView({ email, onSignOut }: { email: string; onSignOut: () => void }) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const folderIndex = useSyncExternalStore(folders.subscribe, folders.snapshot);
  const [filter, setFilter] = useState('');
  const [folderError, setFolderError] = useState('');
  const scope = filter === UNFILED || folderIndex.folders.some((folder) => folder.id === filter) ? filter : '';
  const options = useMemo(() => sortedFolders(folderIndex), [folderIndex]);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Note | null>(null);
  const leave = useRef<(() => Promise<boolean>) | null>(null);
  const leaving = useRef(false);
  const placements = useRef(new Map<string, string>());
  const placing = useRef(new Set<string>());
  const placeNewNotes = () => {
    for (const [id, folder] of placements.current) {
      if (!getNote(id) || placing.current.has(id)) continue;
      placing.current.add(id);
      void folders.move(id, folder, true).then(() => {
        placements.current.delete(id);
      }).catch((e) => {
        if (e instanceof FolderError && e.code === 'folder_missing') placements.current.delete(id);
        setFolderError(errorMessage(e));
      }).finally(() => placing.current.delete(id));
    }
  };
  const updateNotes = () => {
    setNotes(allNotes());
    placeNewNotes();
  };

  const afterLeave = async (action: () => void) => {
    if (leaving.current) return;
    leaving.current = true;
    try {
      if (!leave.current || await leave.current()) action();
    } finally {
      leaving.current = false;
    }
  };
  const select = (id: string | null) => {
    if (id === selected) return;
    void afterLeave(() => {
      if (draft && !getNote(draft.id)) placements.current.delete(draft.id);
      setDraft(null);
      setSelected(id);
    });
  };
  const create = () => void afterLeave(() => {
    const now = Date.now();
    const note = { id: newId(), body: '', files: [], pinned: false, createdAt: now, updatedAt: now };
    if (draft && !getNote(draft.id)) placements.current.delete(draft.id);
    if (scope && scope !== UNFILED) placements.current.set(note.id, scope);
    setDraft(note);
    setSelected(note.id);
  });

  const selectFolder = (folder: string) => {
    if (folder === scope) return;
    void afterLeave(() => {
      if (draft && !getNote(draft.id)) placements.current.delete(draft.id);
      setFilter(folder);
      setSelected(null);
      setDraft(null);
    });
  };

  useEffect(() => {
    let alive = true;
    let first = true;
    const load = async () => {
      void folders.refresh().then(() => {
        if (!alive) return;
        setFolderError('');
        placeNewNotes();
      }, (e) => { if (alive) setFolderError(errorMessage(e)); });
      try {
        const changed = await refresh();
        if (alive && (changed || first)) updateNotes();
        first = false;
        alive && setError('');
      } catch (e) {
        alive && setError(errorMessage(e));
      } finally {
        alive && setLoading(false);
      }
    };
    void load();
    // Poll only while the tab is visible; catch up right away when it becomes visible again.
    const timer = setInterval(() => !document.hidden && void load(), POLL_MS);
    const onVisible = () => !document.hidden && void load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return notes.filter((n) => (!scope || noteFolder(folderIndex, n.id) === scope) &&
      (!q || (n.locked ? n.locked.title : n.body).toLowerCase().includes(q) || n.files.some((f) => f.name.toLowerCase().includes(q))));
  }, [notes, query, folderIndex, scope]);
  const current = notes.find((n) => n.id === selected) ?? draft;

  return (
    <div class={`layout${current ? ' has-note' : ''}`}>
      <aside class="sidebar">
        <header class="bar">
          <h2>Notes</h2>
          <div class="bar-actions">
            <button class="icon-btn" title="Ghi chú mới" aria-label="Ghi chú mới" onClick={create}>
              <Icon name="edit" />
            </button>
            <button class="icon-btn" title={`Đăng xuất (${email})`} aria-label="Đăng xuất" onClick={() => void afterLeave(onSignOut)}>
              <Icon name="logout" />
            </button>
          </div>
        </header>
        <FolderPicker items={options} selected={scope} onSelect={selectFolder} />
        {folderError && <p class="error small pad" role="alert">{folderError}</p>}
        <div class="search">
          <Icon name="search" size={16} />
          <input placeholder="Tìm kiếm" value={query} onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
        </div>
        {error && <p class="error small pad">{error}</p>}
        <ul class="list">
          {loading && <li class="muted pad">Đang tải…</li>}
          {!loading && !shown.length && <li class="muted pad">{query ? 'Không tìm thấy ghi chú' : scope ? 'Thư mục này chưa có ghi chú' : 'Chưa có ghi chú nào'}</li>}
          {shown.map((n) => (
            <li key={n.id}>
              <button class={`item${n.id === selected ? ' on' : ''}`} onClick={() => select(n.id)}>
                <span class="item-title">
                  {n.pinned && <Icon name="pin" size={12} />}
                  {n.locked && <Icon name="lock" size={12} />}
                  <span>{titleOf(n)}</span>
                </span>
                <span class="item-sub">
                  <b>{formatDate(n.updatedAt)}</b> {n.locked ? 'Đã khoá' : summarize(n.body).preview || (n.files.length ? `${n.files.length} tệp đính kèm` : '')}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <footer class="muted small pad">{email}</footer>
      </aside>
      <section class="pane">
        {current ? (
          <NotePane key={current.id} note={current} isNew={draft?.id === current.id} onBack={() => select(null)} onSaved={updateNotes} leave={leave}
            folderControl={getNote(current.id) && options.length > 0 && (
              <MoveNote key={current.id} options={options} value={noteFolder(folderIndex, current.id)} onMove={async (destination) => {
                placements.current.delete(current.id);
                await folders.move(current.id, destination);
              }} />
            )} />
        ) : (
          <div class="empty muted">Chọn một ghi chú để đọc</div>
        )}
      </section>
    </div>
  );
}

function NotePane({ note, isNew, onBack, onSaved, leave, folderControl }: {
  note: Note;
  isNew: boolean;
  onBack: () => void;
  onSaved: () => void;
  leave: { current: (() => Promise<boolean>) | null };
  folderControl?: ComponentChildren;
}) {
  const [key, setKey] = useState<NoteKey | null>(null);
  const edit = useNoteEditing(note, isNew, key, onSaved, leave);
  const body = useMemo(() => {
    if (!note.locked) return note.body;
    if (!matchesLock(key, note.locked)) return null;
    try { return readLocked(note.locked, key!); } catch { return null; }
  }, [key, note.body, note.locked]);
  const html = useMemo(() => (body === null ? '' : renderMarkdown(body)), [body]);
  const ref = useRef<HTMLDivElement>(null);
  const attachments = note.files.filter((f) => f.kind === 'file');
  const hasEditor = edit.initialBody !== undefined;

  // Fill decrypted images into the placeholders produced by the reader.
  useEffect(() => {
    if (hasEditor) return;
    ref.current?.querySelectorAll<HTMLImageElement>('img[data-att]').forEach((img) => {
      const f = note.files.find((x) => x.id === img.dataset.att);
      if (f) void fileUrl(f).then((u) => (img.src = u)).catch(() => img.classList.add('broken'));
    });
  }, [html, note.files, hasEditor]);

  return (
    <article class="note">
      <header class="bar note-bar">
        <button class="icon-btn back" onClick={onBack} title="Quay lại" aria-label="Quay lại">
          <Icon name="back" />
        </button>
        <span class="muted small note-date">Sửa lần cuối {formatDate(note.updatedAt)}</span>
        {edit.phase === 'read' && body !== null && <button class="note-action" onClick={() => void edit.start()}>Chỉnh sửa</button>}
        {edit.phase === 'edit' && <button class="note-action primary" disabled={edit.uploading} onClick={() => void edit.finish()}>Xong</button>}
        {edit.phase === 'starting' && <span class="small muted" role="status">Đang mở trình chỉnh sửa…</span>}
        {edit.phase === 'finishing' && <span class="small muted" role="status">Đang lưu…</span>}
      </header>
      {folderControl}
      {edit.blocked && (
        <div class="edit-notice" role="status">
          <span>{edit.requested ? 'Đã gửi yêu cầu. Hãy thử lại sau khi thiết bị kia thoát ghi chú.' : 'Ghi chú đang được chỉnh sửa ở thiết bị khác. Thiết bị đó cần thoát ghi chú trước.'}</span>
          <button class="note-action" disabled={edit.requested} onClick={() => void edit.requestRelease()}>Yêu cầu thoát</button>
        </div>
      )}
      {edit.releaseRequested && (
        <div class="edit-notice" role="status">
          <span>Thiết bị khác yêu cầu bạn thoát ghi chú này.</span>
          <button class="note-action" disabled={edit.phase !== 'edit' || edit.uploading} onClick={() => void edit.finish()}>Lưu và nhường quyền</button>
        </div>
      )}
      {edit.error && <p class="error edit-error" role="alert">{edit.error}</p>}
      {edit.phase === 'lost' && (
        <div class="bar-actions edit-error">
          <button class="note-action" onClick={() => void edit.recover()}>Lưu thành ghi chú mới</button>
          <button class="note-action" onClick={() => { if (window.confirm('Bỏ phần chỉnh sửa chưa đồng bộ?')) edit.discard(); }}>Bỏ bản nháp</button>
        </div>
      )}
      {hasEditor ? (
        <Suspense fallback={<p class="muted" role="status">Đang tải trình chỉnh sửa…</p>}>
          <NoteEditor
            initialBody={edit.initialBody!}
            files={edit.files}
            editable={edit.phase === 'edit'}
            onChange={edit.updateBody}
            onAttach={(file) => edit.updateFiles((files) => [...files, file])}
            onRemove={(file) => edit.updateFiles((files) => files.filter((f) => f.id !== file.id))}
            onUploading={edit.onUploading}
          />
        </Suspense>
      ) : body === null ? (
        <LockedPrompt key={note.locked?.salt} note={note} onOpen={setKey} />
      ) : (
        <>
          <div class="md note-reader" ref={ref} onClick={(event) => {
            const target = event.target;
            if (target instanceof Element && !target.closest('a, button') && !window.getSelection()?.toString()) void edit.start();
          }} dangerouslySetInnerHTML={{ __html: html }} />
          {attachments.length > 0 && (
            <div class="files">
              {attachments.map((f) => <FileChip key={f.id} file={f} />)}
            </div>
          )}
        </>
      )}
    </article>
  );
}

function LockedPrompt({ note, onOpen }: { note: Note; onOpen: (key: NoteKey) => void }) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      onOpen(await openLocked(note.locked!, pw));
    } catch {
      setError('Mật khẩu không đúng.');
      setPw('');
      setBusy(false);
    }
  };
  return (
    <form class="locked stack" onSubmit={submit}>
      <div class="logo">
        <Icon name="lock" size={26} />
      </div>
      <h3>{note.locked!.title || 'Ghi chú đã khoá'}</h3>
      <p class="muted">Nhập mật khẩu để xem ghi chú này.</p>
      <input class="input" type="password" placeholder="Mật khẩu" autoFocus value={pw} onInput={(e) => setPw((e.target as HTMLInputElement).value)} />
      <button class="btn" disabled={!pw || busy}>
        {busy ? 'Đang mở…' : 'Mở khoá'}
      </button>
      {error && <p class="error">{error}</p>}
    </form>
  );
}

function FileChip({ file }: { file: FileRef }) {
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const a = document.createElement('a');
      a.href = await fileUrl(file);
      a.download = file.name;
      a.click();
    } finally {
      setBusy(false);
    }
  };
  return (
    <button class="chip" onClick={download} disabled={busy}>
      <Icon name="file" size={16} />
      <span>
        <b>{file.name}</b>
        <small class="muted">{busy ? 'Đang giải mã…' : formatBytes(file.size)}</small>
      </span>
    </button>
  );
}
