import type { Folder } from '@shared/folders';
import { FOLDER_NAME_LIMIT, UNFILED } from '@shared/folders';
import { useState } from 'preact/hooks';
import { errorMessage } from './api';
import { folders, newId } from './vault';

type Props = { items: Folder[]; selected: string; onSelect: (id: string) => void };

export function FolderPicker({ items, selected, onSelect }: Props) {
  const current = items.find((folder) => folder.id === selected);
  const [form, setForm] = useState<{ id: string; create: boolean; name: string } | null>(null);
  const [deleting, setDeleting] = useState<Folder | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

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

  return (
    <section class="folder-panel" aria-label="Thư mục">
      <div class="folder-row">
        <select aria-label="Lọc theo thư mục" value={selected} onChange={(e) => onSelect(e.currentTarget.value)}>
          <option value="">Tất cả ghi chú</option>
          <option value={UNFILED}>Chưa phân loại</option>
          {items.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
        </select>
        <button class="note-action" disabled={busy} onClick={() => {
          setDeleting(null);
          setError('');
          setForm({ id: newId(), name: '', create: true });
        }}>Tạo thư mục</button>
      </div>
      {current && !form && !deleting && (
        <div class="folder-row">
          <button class="link" onClick={() => { setError(''); setForm({ ...current, create: false }); }}>Đổi tên</button>
          <button class="link folder-danger" onClick={() => { setError(''); setDeleting(current); }}>Xóa thư mục</button>
        </div>
      )}
      {form && (
        <form class="folder-form" onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await folders.saveFolder(form.id, form.name, form.create);
            setForm(null);
            onSelect(form.id);
          });
        }}>
          <input class="input" aria-label="Tên thư mục" placeholder="Tên thư mục" autoFocus maxLength={FOLDER_NAME_LIMIT} required
            value={form.name} disabled={busy} onInput={(event) => setForm({ ...form, name: event.currentTarget.value })} />
          <div class="folder-row">
            <button class="note-action primary" disabled={busy || !form.name.trim()}>{form.create ? 'Tạo' : 'Lưu tên'}</button>
            <button type="button" class="link" disabled={busy} onClick={() => setForm(null)}>Hủy</button>
          </div>
        </form>
      )}
      {deleting && (
        <div class="folder-form">
          <p class="muted small">Ghi chú trong “{deleting.name}” sẽ chuyển về Chưa phân loại.</p>
          <div class="folder-row">
            <button class="note-action folder-danger" disabled={busy} onClick={() => void run(async () => {
              await folders.deleteFolder(deleting.id);
              setDeleting(null);
              onSelect(UNFILED);
            })}>Xác nhận xóa thư mục</button>
            <button class="link" disabled={busy} onClick={() => setDeleting(null)}>Hủy</button>
          </div>
        </div>
      )}
      {error && <p role="alert" class="small error">{error}</p>}
    </section>
  );
}

export function MoveNote({ options, value, onMove }: { options: Folder[]; value: string; onMove: (id: string) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <div class="move-note">
      <label for="note-folder" class="muted small">Thư mục</label>
      <select id="note-folder" disabled={busy} value={value} onChange={(event) => {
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
