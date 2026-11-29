import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { errorMessage } from './api';
import { Icon } from './icons';
import { renderMarkdown, summarize } from './render';
import { allNotes, fileUrl, openLocked, refresh, type FileRef, type Note } from './vault';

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
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    let first = true;
    const load = async () => {
      try {
        const changed = await refresh();
        if (alive && (changed || first)) setNotes(allNotes());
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
    if (!q) return notes;
    return notes.filter((n) => (n.locked ? n.locked.title : n.body).toLowerCase().includes(q) || n.files.some((f) => f.name.toLowerCase().includes(q)));
  }, [notes, query]);
  const current = notes.find((n) => n.id === selected) ?? null;

  return (
    <div class={`layout${current ? ' has-note' : ''}`}>
      <aside class="sidebar">
        <header class="bar">
          <h2>Notes</h2>
          <button class="icon-btn" title={`Đăng xuất (${email})`} onClick={onSignOut}>
            <Icon name="logout" />
          </button>
        </header>
        <div class="search">
          <Icon name="search" size={16} />
          <input placeholder="Tìm kiếm" value={query} onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
        </div>
        {error && <p class="error small pad">{error}</p>}
        <ul class="list">
          {loading && <li class="muted pad">Đang tải…</li>}
          {!loading && !shown.length && <li class="muted pad">{query ? 'Không tìm thấy ghi chú' : 'Chưa có ghi chú nào'}</li>}
          {shown.map((n) => (
            <li key={n.id}>
              <button class={`item${n.id === selected ? ' on' : ''}`} onClick={() => setSelected(n.id)}>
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
          <NotePane key={current.id + current.updatedAt} note={current} onBack={() => setSelected(null)} />
        ) : (
          <div class="empty muted">Chọn một ghi chú để đọc</div>
        )}
      </section>
    </div>
  );
}

function NotePane({ note, onBack }: { note: Note; onBack: () => void }) {
  const [body, setBody] = useState<string | null>(note.locked ? null : note.body);
  const html = useMemo(() => (body === null ? '' : renderMarkdown(body)), [body]);
  const ref = useRef<HTMLDivElement>(null);
  const attachments = note.files.filter((f) => f.kind === 'file');

  // Fill decrypted images into the placeholders produced by the renderer.
  useEffect(() => {
    ref.current?.querySelectorAll<HTMLImageElement>('img[data-att]').forEach((img) => {
      const f = note.files.find((x) => x.id === img.dataset.att);
      if (f) fileUrl(f).then((u) => (img.src = u)).catch(() => img.classList.add('broken'));
    });
  }, [html, note.files]);

  return (
    <article class="note">
      <header class="bar note-bar">
        <button class="icon-btn back" onClick={onBack} title="Quay lại">
          <Icon name="back" />
        </button>
        <span class="muted small">Sửa lần cuối {formatDate(note.updatedAt)}</span>
      </header>
      {body === null ? (
        <LockedPrompt note={note} onOpen={setBody} />
      ) : (
        <>
          <div class="md" ref={ref} dangerouslySetInnerHTML={{ __html: html }} />
          {attachments.length > 0 && (
            <div class="files">
              {attachments.map((f) => (
                <FileChip key={f.id} file={f} />
              ))}
            </div>
          )}
        </>
      )}
    </article>
  );
}

function LockedPrompt({ note, onOpen }: { note: Note; onOpen: (body: string) => void }) {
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
