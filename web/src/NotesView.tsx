import { noteFolder, sortedFolders, UNFILED, type Folder } from '@shared/folders';
import { lazy, Suspense, useSyncExternalStore } from 'preact/compat';
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { errorMessage } from './api';
import { FolderSidebar, MoveNote, NOTE_DRAG_TYPE } from './FolderPicker';
import { Icon } from './icons';
import { useNoteEditing } from './useNoteEditing';
import { summarize } from './render';
import { allNotes, folders, getNote, matchesLock, newId, openLocked, readLocked, refresh, type Note, type NoteKey } from './vault';

const NoteEditor = lazy(() => import('./NoteEditor').then((module) => ({ default: module.NoteEditor })));
const POLL_MS = 30000;
type FolderPassword = { folder: Folder; action: 'protect' | 'unlock' | 'unprotect' };

const formatDate = (ts: number) => {
  const d = new Date(ts);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('vi-VN', { day: 'numeric', month: 'numeric', year: 'numeric' });
};
const titleOf = (n: Note) => (n.locked ? n.locked.title : summarize(n.body).title) || 'Ghi chú mới';

export function NotesView({ email, onSignOut }: { email: string; onSignOut: () => void }) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const folderIndex = useSyncExternalStore(folders.subscribe, folders.snapshot);
  const [filter, setFilter] = useState('');
  const [folderError, setFolderError] = useState('');
  const [foldersOpen, setFoldersOpen] = useState(false);
  const [folderPassword, setFolderPassword] = useState<FolderPassword | null>(null);
  const activeFolder = folderIndex.folders.find((folder) => folder.id === filter);
  const scope = activeFolder?.id ?? (filter === UNFILED ? UNFILED : '');
  const scopeLocked = folders.isLocked(activeFolder);
  const ready = folders.isReady();
  const options = useMemo(() => sortedFolders(folderIndex), [folderIndex]);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Note | null>(null);
  const leave = useRef<(() => Promise<boolean>) | null>(null);
  const leaving = useRef(false);
  const forgetEmptyDraft = () => {
    if (draft && !getNote(draft.id) && noteFolder(folderIndex, draft.id) !== UNFILED) {
      return folders.forgetNote(draft.id).catch(() => {});
    }
  };
  const updateNotes = () => setNotes(allNotes());

  const afterLeave = async (action: () => void | Promise<void>) => {
    if (leaving.current) return;
    leaving.current = true;
    try {
      if (!leave.current || await leave.current()) await action();
    } finally {
      leaving.current = false;
    }
  };
  const select = (id: string | null) => {
    if (id === selected) return;
    void afterLeave(() => {
      void forgetEmptyDraft();
      setDraft(null);
      setSelected(id);
    });
  };
  const create = () => void afterLeave(async () => {
    const now = Date.now();
    const note = { id: newId(), body: '', files: [], pinned: false, createdAt: now, updatedAt: now };
    if (activeFolder) {
      try {
        await folders.move(note.id, activeFolder.id);
      } catch (e) {
        return setFolderError(errorMessage(e));
      }
    }
    void forgetEmptyDraft();
    setDraft(note);
    setSelected(note.id);
  });

  const selectFolder = (folder: string) => {
    setFoldersOpen(false);
    if (folder === scope) return;
    void afterLeave(() => {
      void forgetEmptyDraft();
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

  const available = useMemo(() => {
    if (!ready) return [];
    const closed = new Set(folderIndex.folders.filter(folders.isLocked).map((folder) => folder.id));
    return notes.filter((note) => !closed.has(noteFolder(folderIndex, note.id)));
  }, [notes, folderIndex, ready]);
  const shown = useMemo(() => {
    if (scopeLocked) return [];
    const q = query.trim().toLowerCase();
    return available.filter((n) => (!scope || noteFolder(folderIndex, n.id) === scope) &&
      (!q || (n.locked ? n.locked.title : n.body).toLowerCase().includes(q) || n.files.some((f) => f.name.toLowerCase().includes(q))));
  }, [available, query, folderIndex, scope, scopeLocked]);
  const current = notes.find((n) => n.id === selected) ?? draft;
  const currentLocked = current && folders.lockedFolderFor(current.id);
  useEffect(() => {
    if (currentLocked) void leave.current?.();
  }, [currentLocked]);
  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const n of available) {
      const folder = noteFolder(folderIndex, n.id);
      result.set(folder, (result.get(folder) ?? 0) + 1);
    }
    return result;
  }, [available, folderIndex]);
  const scopeName = activeFolder?.name ?? (scope === UNFILED ? 'Chưa phân loại' : 'Notes');
  const askFolderPassword = (folder: Folder, action: FolderPassword['action']) => {
    setFoldersOpen(false);
    setFolderPassword({ folder, action });
  };

  return (
    <div class={`layout${current ? ' has-note' : ''}`}>
      <FolderSidebar items={options} counts={counts} total={available.length} selected={scope} open={foldersOpen}
        onSelect={selectFolder} onClose={() => setFoldersOpen(false)}
        onProtect={(folder) => askFolderPassword(folder, 'protect')}
        onRelock={(folder) => void afterLeave(() => folders.relock(folder.id))}
        onUnprotect={(folder) => askFolderPassword(folder, 'unprotect')}
        onDropNote={(id, destination) => (getNote(id) && noteFolder(folderIndex, id) !== destination ? folders.move(id, destination) : Promise.resolve())} />
      <aside class="sidebar">
        <header class="bar">
          <button class="icon-btn folders-toggle" title="Thư mục" aria-label="Mở danh sách thư mục" aria-expanded={foldersOpen}
            onClick={() => setFoldersOpen(true)}>
            <Icon name="sidebar" size={20} />
          </button>
          <h2 class="list-title">{scopeName}</h2>
          <div class="bar-actions">
            <button class="icon-btn" title="Ghi chú mới" aria-label="Ghi chú mới" disabled={!ready || scopeLocked} onClick={create}>
              <Icon name="edit" />
            </button>
            <button class="icon-btn" title={`Đăng xuất (${email})`} aria-label="Đăng xuất" onClick={() => void afterLeave(async () => {
              await forgetEmptyDraft();
              onSignOut();
            })}>
              <Icon name="logout" />
            </button>
          </div>
        </header>
        {folderError && <p class="error small pad" role="alert">{folderError}</p>}
        {!scopeLocked && <div class="search">
          <Icon name="search" size={16} />
          <input placeholder="Tìm kiếm" value={query} onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
        </div>}
        {error && <p class="error small pad">{error}</p>}
        {scopeLocked && activeFolder ? (
          <FolderLocked onOpen={() => askFolderPassword(activeFolder, 'unlock')} />
        ) : <ul class="list">
          {(loading || (!ready && !folderError)) && <li class="muted pad">Đang tải…</li>}
          {!loading && ready && !shown.length && <li class="muted pad">{query ? 'Không tìm thấy ghi chú' : scope ? 'Thư mục này chưa có ghi chú' : 'Chưa có ghi chú nào'}</li>}
          {shown.map((n) => (
            <li key={n.id}>
              <button class={`item${n.id === selected ? ' on' : ''}`} onClick={() => select(n.id)} draggable={!!getNote(n.id)}
                onDragStart={(event) => {
                  event.dataTransfer?.setData(NOTE_DRAG_TYPE, n.id);
                  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
                }}>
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
        </ul>}
        <footer class="muted small pad">{email}</footer>
      </aside>
      <section class="pane">
        {current ? (
          <>
            {currentLocked && <FolderLocked onOpen={() => askFolderPassword(currentLocked, 'unlock')} onBack={() => select(null)} />}
            <NotePane key={current.id} note={current} hidden={!!currentLocked} isNew={draft?.id === current.id}
              onBack={() => select(null)} onSaved={updateNotes} leave={leave}
              onDeleted={() => {
                setDraft(null);
                setSelected(null);
                updateNotes();
              }}
              folderControl={getNote(current.id) && options.length > 0 && (
                <MoveNote key={current.id} options={options.filter((folder) => !folders.isLocked(folder))}
                  value={noteFolder(folderIndex, current.id)} onMove={(destination) => folders.move(current.id, destination)} />
              )} />
          </>
        ) : (
          <div class="empty muted">Chọn một ghi chú để đọc</div>
        )}
      </section>
      {folderPassword && <PasswordDialog
        key={folderPassword.folder.id}
        mode={folderPassword.action}
        title={folderPassword.action === 'protect' ? 'Khoá thư mục' : folderPassword.action === 'unlock' ? 'Mở khoá thư mục' : 'Bỏ mật khẩu thư mục'}
        description={folderPassword.action === 'protect'
          ? 'Mật khẩu ẩn ghi chú trong ứng dụng. Nội dung vẫn dùng khoá mã hoá của tài khoản.'
          : folderPassword.folder.name}
        onClose={() => setFolderPassword(null)}
        onSubmit={async (password) => {
          const { folder, action } = folderPassword;
          if (action === 'protect') {
            await folders.protect(folder.id, password);
            selectFolder(folder.id);
          } else if (action === 'unlock') {
            await folders.unlock(folder, password);
          } else {
            await folders.unprotect(folder, password);
          }
        }} />}
    </div>
  );
}

function FolderLocked({ onOpen, onBack }: { onOpen: () => void; onBack?: () => void }) {
  return (
    <div class="locked stack">
      <div class="logo"><Icon name="lock" size={26} /></div>
      <h3>Thư mục đã khoá</h3>
      <button class="btn" onClick={onOpen}>Mở khoá</button>
      {onBack && <button class="link" onClick={onBack}>Quay lại</button>}
    </div>
  );
}

function NotePane({ note, hidden, isNew, onBack, onSaved, onDeleted, leave, folderControl }: {
  note: Note;
  hidden: boolean;
  isNew: boolean;
  onBack: () => void;
  onSaved: () => void;
  onDeleted: () => void;
  leave: { current: (() => Promise<boolean>) | null };
  folderControl?: ComponentChildren;
}) {
  const [key, setKey] = useState<NoteKey | null>(null);
  const [menu, setMenu] = useState(false);
  const [locking, setLocking] = useState(false);
  const edit = useNoteEditing(note, isNew, key, { onSaved, onKey: setKey, onDeleted }, leave);
  const body = useMemo(() => {
    if (!note.locked) return note.body;
    if (!matchesLock(key, note.locked)) return null;
    try { return readLocked(note.locked, key!); } catch { return null; }
  }, [key, note.body, note.locked]);
  const editing = edit.phase === 'edit';
  const reading = edit.phase === 'read';
  const content = edit.initialBody ?? body;
  const pinned = editing ? edit.pinned : note.pinned;
  const locked = editing ? edit.locked : !!note.locked;
  const saved = !!getNote(note.id);

  useEffect(() => {
    if (!editing && !reading) setMenu(false);
    if (!menu) return;
    const close = (event: Event) => {
      if (!(event.target instanceof Element && event.target.closest('.menu-wrap'))) setMenu(false);
    };
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && setMenu(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', escape);
    };
  }, [menu, editing, reading]);

  const act = (action: () => void) => () => {
    setMenu(false);
    action();
  };

  return (
    <article class="note" style={hidden ? { display: 'none' } : undefined}>
      <header class="note-bar">
        <button class="icon-btn back" onClick={onBack} title="Quay lại" aria-label="Quay lại">
          <Icon name="back" size={22} />
        </button>
        <span class="muted small note-date">
          {edit.phase === 'starting' ? 'Đang mở trình chỉnh sửa…' : edit.phase === 'finishing' ? 'Đang lưu…' : `Sửa lần cuối ${formatDate(note.updatedAt)}`}
        </span>
        {edit.phase === 'read' && folderControl}
        {edit.phase === 'read' && content !== null && (
          <button class="icon-btn" onClick={() => void edit.start()} title="Chỉnh sửa" aria-label="Chỉnh sửa">
            <Icon name="compose" size={20} />
          </button>
        )}
        {(editing || (reading && content !== null && saved)) && (
          <div class="menu-wrap">
            <button class="icon-btn" aria-label="Tuỳ chọn" title="Tuỳ chọn" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
              <Icon name="more" size={20} />
            </button>
            {menu && (
              <div class="menu" role="menu">
                <button role="menuitem" onClick={act(() => void edit.quick(edit.togglePin))}>
                  <Icon name="pushpin" size={17} /> {pinned ? 'Bỏ ghim' : 'Ghim lên đầu'}
                </button>
                {locked && key && (
                  <button role="menuitem" disabled={edit.uploading} onClick={act(() => void edit.finish().then((done) => done && setKey(null)))}>
                    <Icon name="lock" size={17} /> Khoá lại ngay
                  </button>
                )}
                <button role="menuitem" onClick={act(() => locked
                  ? window.confirm('Bỏ khoá ghi chú? Ghi chú sẽ mở được mà không cần mật khẩu.') && void edit.quick(edit.unlock)
                  : setLocking(true))}>
                  <Icon name={locked ? 'unlock' : 'padlock'} size={17} /> {locked ? 'Bỏ khoá' : 'Khoá bằng mật khẩu'}
                </button>
                <hr />
                <button role="menuitem" class="danger" disabled={edit.uploading}
                  onClick={act(() => window.confirm('Xoá ghi chú? Ghi chú sẽ bị xoá trên mọi thiết bị.') && void edit.quick(edit.remove))}>
                  <Icon name="trash" size={17} /> Xoá ghi chú
                </button>
              </div>
            )}
          </div>
        )}
        {editing && <button class="note-action primary" disabled={edit.uploading} onClick={() => void edit.finish()}>Xong</button>}
      </header>
      {edit.blocked && (
        <div class="edit-notice" role="status">
          <span>{edit.requested ? 'Đã gửi yêu cầu. Hãy thử lại sau khi thiết bị kia thoát ghi chú.' : 'Ghi chú đang được chỉnh sửa ở thiết bị khác. Thiết bị đó cần thoát ghi chú trước.'}</span>
          <button class="note-action" disabled={edit.requested} onClick={() => void edit.requestRelease()}>Yêu cầu thoát</button>
        </div>
      )}
      {edit.releaseRequested && (
        <div class="edit-notice" role="status">
          <span>Thiết bị khác yêu cầu bạn thoát ghi chú này.</span>
          <button class="note-action" disabled={!editing || edit.uploading} onClick={() => void edit.finish()}>Lưu và nhường quyền</button>
        </div>
      )}
      {edit.error && <p class="error edit-error" role="alert">{edit.error}</p>}
      {edit.phase === 'lost' && (
        <div class="bar-actions edit-error">
          <button class="note-action" onClick={() => void edit.recover()}>Lưu thành ghi chú mới</button>
          <button class="note-action" onClick={() => { if (window.confirm('Bỏ phần chỉnh sửa chưa đồng bộ?')) edit.discard(); }}>Bỏ bản nháp</button>
        </div>
      )}
      {locking && <PasswordDialog mode="protect" title="Đặt mật khẩu"
        description="Mật khẩu dùng để mở ghi chú này. Không thể khôi phục nếu quên."
        onClose={() => setLocking(false)} onSubmit={(password) => edit.quick(() => edit.lock(password))} />}
      {content === null ? (
        <LockedPrompt key={note.locked?.salt} note={note} onOpen={setKey} />
      ) : (
        <Suspense fallback={<p class="muted" role="status">Đang tải…</p>}>
          <NoteEditor
            content={content}
            files={edit.initialBody !== undefined ? edit.files : note.files}
            editable={editing}
            onChange={edit.updateBody}
            onAttach={(file) => edit.updateFiles((files) => [...files, file])}
            onRemove={edit.removeFile}
            onUploading={edit.onUploading}
            onRequestEdit={() => void edit.start()}
          />
        </Suspense>
      )}
    </article>
  );
}

function PasswordDialog({ mode, title, description, onClose, onSubmit }: {
  mode: FolderPassword['action'];
  title: string;
  description: string;
  onClose: () => void;
  onSubmit: (password: string) => Promise<void>;
}) {
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const confirm = mode === 'protect';
  const action = confirm ? 'Khoá' : mode === 'unlock' ? 'Mở khoá' : 'Bỏ mật khẩu';
  const submit = async (e: Event) => {
    e.preventDefault();
    if (confirm && pw !== again) return setError('Mật khẩu không khớp.');
    setBusy(true);
    setError('');
    try {
      await onSubmit(pw);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };
  return (
    <div class="dialog-backdrop" role="dialog" aria-modal="true" aria-labelledby="lock-title" onClick={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <form class="dialog stack" aria-labelledby="lock-title" onSubmit={submit}
        onKeyDown={(e) => e.key === 'Escape' && !busy && onClose()}>
        <h3 id="lock-title">{title}</h3>
        <p class="muted small">{description}</p>
        <input class="input" type="password" placeholder="Mật khẩu" autoFocus autoComplete={confirm ? 'new-password' : 'current-password'} value={pw} disabled={busy}
          onInput={(e) => setPw(e.currentTarget.value)} />
        {confirm && <input class="input" type="password" placeholder="Nhập lại mật khẩu" autoComplete="new-password" value={again} disabled={busy}
          onInput={(e) => setAgain(e.currentTarget.value)} />}
        {error && <p class="error" role="alert">{error}</p>}
        <div class="dialog-actions">
          <button type="button" class="note-action" disabled={busy} onClick={onClose}>Huỷ</button>
          <button class="note-action primary" disabled={busy || !pw || (confirm && !again)}>{busy ? 'Đang xử lý…' : action}</button>
        </div>
      </form>
    </div>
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

