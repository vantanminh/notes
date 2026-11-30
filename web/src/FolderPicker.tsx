import type { Folder } from '@shared/folders';
import { FOLDER_NAME_LIMIT, UNFILED } from '@shared/folders';
import { useEffect, useState } from 'preact/hooks';
import { errorMessage } from './api';
import { Icon, type IconName } from './icons';
import { folders, newId } from './vault';

export const NOTE_DRAG_TYPE = 'application/x-dymini-note';

type Props = {
  items: Folder[];
  counts: Map<string, number>;
  total: number;
  selected: string;
  open: boolean;
  onSelect: (id: string) => void;
  onClose: () => void;
  onProtect: (folder: Folder) => void;
  onRelock: (folder: Folder) => void;
  onUnprotect: (folder: Folder) => void;
  /** Moves a note dropped on a folder row. */
  onDropNote: (noteId: string, folderId: string) => Promise<void>;
};

/** Folder column on wide screens; a slide-in drawer on narrow ones. */
export function FolderSidebar({ items, counts, total, selected, open, onSelect, onClose, onDropNote, onProtect, onRelock, onUnprotect }: Props) {
  const [form, setForm] = useState<{ id: string; create: boolean; name: string } | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!menu) return;
    const close = (event: Event) => {
      if (!(event.target instanceof Element && event.target.closest('.folder-menu-wrap'))) setMenu(null);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [menu]);

  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [open]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = (folder: Folder) => {
    setMenu(null);
    if (!window.confirm(`Xoá thư mục “${folder.name}”? Ghi chú trong thư mục sẽ chuyển về Chưa phân loại.`)) return;
    void run(async () => {
      await folders.deleteFolder(folder.id);
      if (selected === folder.id) onSelect('');
    });
  };

  const save = (event: Event) => {
    event.preventDefault();
    if (!form) return;
    void run(async () => {
      await folders.saveFolder(form.id, form.name, form.create);
      setForm(null);
      if (form.create) onSelect(form.id);
    });
  };

  const dropProps = (id: string) => ({
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes(NOTE_DRAG_TYPE)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      setDropTarget(id);
    },
    onDragLeave: () => setDropTarget((current) => (current === id ? null : current)),
    onDrop: (event: DragEvent) => {
      const noteId = event.dataTransfer?.getData(NOTE_DRAG_TYPE);
      setDropTarget(null);
      if (!noteId) return;
      event.preventDefault();
      void run(() => onDropNote(noteId, id));
    },
  });

  const row = (id: string, name: string, icon: IconName, count: number | undefined, droppable: boolean) => (
    <button class={`folder-item${id === selected ? ' on' : ''}${dropTarget === id ? ' drop' : ''}`} aria-current={id === selected ? 'page' : undefined}
      onClick={() => onSelect(id)} {...(droppable ? dropProps(id) : {})}>
      <Icon name={icon} size={18} />
      <span class="folder-name">{name}</span>
      {count !== undefined && <span class="folder-count">{count}</span>}
    </button>
  );

  const nameForm = (
    <form class="folder-form" onSubmit={save}>
      <input class="input" aria-label="Tên thư mục" placeholder="Tên thư mục" autoFocus maxLength={FOLDER_NAME_LIMIT} required
        value={form?.name ?? ''} disabled={busy} onInput={(event) => form && setForm({ ...form, name: event.currentTarget.value })}
        onKeyDown={(event) => event.key === 'Escape' && (event.stopPropagation(), setForm(null))} />
      <div class="folder-form-actions">
        <button type="button" class="link" disabled={busy} onClick={() => setForm(null)}>Huỷ</button>
        <button class="note-action primary" disabled={busy || !form?.name.trim()}>{form?.create ? 'Tạo' : 'Lưu'}</button>
      </div>
    </form>
  );

  return (
    <>
      {open && <div class="folders-backdrop" onClick={onClose} />}
      <nav class={`folders${open ? ' open' : ''}`} aria-label="Thư mục">
        <header class="bar folders-bar">
          <h3>Thư mục</h3>
          <button class="icon-btn" title="Thư mục mới" aria-label="Thư mục mới" disabled={busy} onClick={() => {
            setError('');
            setForm({ id: newId(), name: '', create: true });
          }}>
            <Icon name="folderPlus" size={20} />
          </button>
        </header>
        <ul class="folder-list">
          <li>{row('', 'Tất cả ghi chú', 'notes', total, false)}</li>
          <li>{row(UNFILED, 'Chưa phân loại', 'tray', counts.get(UNFILED) ?? 0, true)}</li>
          {items.map((folder) => (
            <li key={folder.id} class="folder-menu-wrap">
              {form && !form.create && form.id === folder.id ? nameForm : (
                <>
                  {row(folder.id, folder.name, folders.isLocked(folder) ? 'lock' : folder.lock ? 'unlock' : 'folder',
                    folders.isLocked(folder) ? undefined : counts.get(folder.id) ?? 0, !folders.isLocked(folder))}
                  <button class="folder-more" aria-label={`Tuỳ chọn thư mục ${folder.name}`} title="Tuỳ chọn" aria-haspopup="menu"
                    aria-expanded={menu === folder.id} onClick={() => setMenu(menu === folder.id ? null : folder.id)}>
                    <Icon name="more" size={16} />
                  </button>
                  {menu === folder.id && (
                    <div class="menu folder-menu" role="menu">
                      <button role="menuitem" onClick={() => {
                        setMenu(null);
                        setError('');
                        setForm({ id: folder.id, name: folder.name, create: false });
                      }}>
                        <Icon name="edit" size={16} /> Đổi tên
                      </button>
                      {!folder.lock && <button role="menuitem" onClick={() => { setMenu(null); onProtect(folder); }}>
                        <Icon name="padlock" size={16} /> Khoá thư mục
                      </button>}
                      {folder.lock && !folders.isLocked(folder) && <button role="menuitem" onClick={() => { setMenu(null); onRelock(folder); }}>
                        <Icon name="lock" size={16} /> Khoá lại ngay
                      </button>}
                      {folder.lock && <button role="menuitem" onClick={() => { setMenu(null); onUnprotect(folder); }}>
                        <Icon name="unlock" size={16} /> Bỏ mật khẩu
                      </button>}
                      <button role="menuitem" class="danger" disabled={folders.isLocked(folder)} onClick={() => remove(folder)}>
                        <Icon name="trash" size={16} /> Xoá thư mục
                      </button>
                    </div>
                  )}
                </>
              )}
            </li>
          ))}
          {form?.create && <li>{nameForm}</li>}
        </ul>
        {error && <p role="alert" class="small error pad">{error}</p>}
        {!items.length && !form && <p class="muted small pad">Bấm + để tạo thư mục, rồi kéo ghi chú vào thư mục đó.</p>}
      </nav>
    </>
  );
}

export function MoveNote({ options, value, onMove }: { options: Folder[]; value: string; onMove: (id: string) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <div class="move-note">
      <label for="note-folder" class="muted" title="Thư mục"><Icon name="folder" size={17} /></label>
      <select id="note-folder" aria-label="Chuyển thư mục" disabled={busy} value={value} onChange={(event) => {
        const target = event.currentTarget;
        const destination = target.value;
        setBusy(true);
        setError('');
        void onMove(destination).catch((e) => {
          target.value = value;
          setError(errorMessage(e));
        }).finally(() => setBusy(false));
      }}>
        <option value={UNFILED}>Chưa phân loại</option>
        {options.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
      </select>
      {error && <p role="alert" class="error small">{error}</p>}
    </div>
  );
}
