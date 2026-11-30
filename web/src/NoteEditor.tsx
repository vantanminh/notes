import { Editor } from '@tiptap/core';
import Image from '@tiptap/extension-image';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { Placeholder } from '@tiptap/extensions';
import StarterKit from '@tiptap/starter-kit';
import { Selection, TextSelection } from '@tiptap/pm/state';
import { htmlToMd, mdToHtml } from '@shared/markdown';
import { useEffect, useRef, useState } from 'preact/hooks';
import { errorMessage } from './api';
import { Icon, type IconName } from './icons';
import { attach, fileUrl, type FileRef } from './vault';

const IMAGE_TYPES = /^(image\/(jpeg|png|gif|webp|avif|heic|heif))$/i;
const attachmentSource = (id: string) => `data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7#${id}`;
const formatBytes = (n: number) => (n < 1024 ** 2 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`);
const safeHref = (href: string) => (/^(https?:|mailto:)/i.test(href) ? href : null);

type Props = {
  content: string;
  files: FileRef[];
  editable: boolean;
  onChange: (md: string) => void;
  onAttach: (file: FileRef) => void;
  onRemove: (file: FileRef) => void;
  onUploading: (v: boolean) => void;
  onRequestEdit: () => void;
};

/** One TipTap instance renders the note both while reading and while editing, so both look the same (as on iOS). */
export function NoteEditor({ content, files, editable, onChange, onAttach, onRemove, onUploading, onRequestEdit }: Props) {
  const mount = useRef<HTMLDivElement>(null);
  const imagePicker = useRef<HTMLInputElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const instance = useRef<Editor | null>(null);
  const editableRef = useRef(editable);
  editableRef.current = editable;
  const [, setRevision] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const callbacks = useRef({ onChange, onRequestEdit, addFile: (_file: File, _image: boolean) => {} });
  const imageIds = useRef(new Map<string, string>());
  const fileRefs = useRef(new Map<string, FileRef>());
  fileRefs.current = new Map(files.map((file) => [file.id, file]));
  const clickPos = useRef<number | null>(null);

  // Images are blocks in the editor: unwrap `<p><img></p>` so TipTap doesn't leave an empty paragraph above each one.
  const toHtml = (md: string) => mdToHtml(md, (id) => {
    const src = attachmentSource(id);
    imageIds.current.set(src, id);
    return src;
  }, true).replace(/<p>((?:<img [^>]*>)+)<\/p>/g, '$1');
  const toMd = (editor: Editor) => htmlToMd(editor.getHTML(), (src) => imageIds.current.get(src));

  useEffect(() => {
    const node = mount.current;
    if (!node) return;
    const editor = new Editor({
      element: node,
      content: toHtml(content),
      editable: editableRef.current,
      injectCSS: false,
      extensions: [
        StarterKit.configure({ link: { openOnClick: false }, underline: false }),
        Image.extend({
          addNodeView() {
            return ({ node }) => {
              const img = document.createElement('img');
              let active = true;
              const src = String(node.attrs.src ?? '');
              const file = fileRefs.current.get(imageIds.current.get(src) ?? '');
              // Remote images are never fetched: loading them would leak that the note was opened.
              if (file || src.startsWith('data:')) img.src = src;
              img.alt = node.attrs.alt ?? '';
              img.classList.add('loading');
              if (node.attrs.title) img.title = node.attrs.title;
              if (file) void fileUrl(file).then((url) => {
                if (!active) return;
                img.srcset = url;
                img.classList.remove('loading');
              }).catch(() => { if (active) img.classList.replace('loading', 'broken'); });
              else img.classList.replace('loading', 'broken');
              // Preview URLs are display-only. Keep the encrypted attachment ID in the editor document.
              return { dom: img, ignoreMutation: () => true, destroy: () => { active = false; } };
            };
          },
        }).configure({ allowBase64: true }),
        TaskList,
        TaskItem.configure({ nested: true }),
        Placeholder.configure({ placeholder: ({ pos }) => (pos === 0 ? 'Tiêu đề' : '') }),
      ],
      editorProps: {
        attributes: { class: 'md note-editor', 'aria-label': 'Nội dung ghi chú' },
        handlePaste: (_view, event) => {
          const pasted = [...(event.clipboardData?.files ?? [])];
          if (!pasted.length || !editableRef.current) return false;
          pasted.forEach((file) => callbacks.current.addFile(file, true));
          return true;
        },
        handleDrop: (_view, event) => {
          const dropped = [...((event as DragEvent).dataTransfer?.files ?? [])];
          if (!dropped.length || !editableRef.current) return false;
          event.preventDefault();
          dropped.forEach((file) => callbacks.current.addFile(file, true));
          return true;
        },
        handleDOMEvents: {
          click: (view, event) => {
            const target = event.target;
            if (!(target instanceof Element)) return false;
            const link = target.closest('a');
            if (link && (!editableRef.current || event.metaKey || event.ctrlKey)) {
              const href = safeHref(link.getAttribute('href') ?? '');
              if (href) window.open(href, '_blank', 'noopener,noreferrer');
              event.preventDefault();
              return true;
            }
            if (editableRef.current || target.closest('img, label') || window.getSelection()?.toString()) return false;
            clickPos.current = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? null;
            callbacks.current.onRequestEdit();
            return false;
          },
        },
      },
      onUpdate: ({ editor }) => {
        if (editableRef.current) callbacks.current.onChange(toMd(editor));
      },
      onTransaction: () => setRevision((r) => r + 1),
    });
    instance.current = editor;
    setRevision((r) => r + 1);
    return () => {
      instance.current = null;
      editor.destroy();
    };
  }, []);

  // Remote updates while reading (or a discarded draft) replace the document; typing never round-trips through here.
  useEffect(() => {
    const editor = instance.current;
    if (editor && toMd(editor) !== content) editor.commands.setContent(toHtml(content), { emitUpdate: false });
  }, [content]);

  useEffect(() => {
    const editor = instance.current;
    if (!editor) return;
    editor.setEditable(editable, false);
    if (!editable) return;
    const focus = requestAnimationFrame(() => {
      if (editor.isDestroyed || !editableRef.current) return;
      const { state, view } = editor;
      const pos = clickPos.current;
      clickPos.current = null;
      const selection = pos === null ? Selection.atEnd(state.doc) : TextSelection.near(state.doc.resolve(Math.min(pos, state.doc.content.size)));
      view.dispatch(state.tr.setSelection(selection));
      view.focus();
    });
    return () => cancelAnimationFrame(focus);
  }, [editable]);

  const addFile = async (file: File | undefined, asImage: boolean) => {
    if (!file || !editableRef.current) return;
    setError('');
    setUploading(true);
    onUploading(true);
    try {
      const kind = asImage && IMAGE_TYPES.test(file.type) ? 'image' : 'file';
      const ref = await attach(file, kind);
      if (!instance.current || !editableRef.current) return;
      if (kind === 'image') {
        const src = attachmentSource(ref.id);
        imageIds.current.set(src, ref.id);
        fileRefs.current.set(ref.id, ref);
      }
      onAttach(ref);
      if (kind === 'image') instance.current.chain().focus().setImage({ src: attachmentSource(ref.id), alt: file.name }).run();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setUploading(false);
      onUploading(false);
    }
  };
  callbacks.current = { onChange, onRequestEdit, addFile: (file, image) => void addFile(file, image) };

  const editor = instance.current;
  const level = editor?.getAttributes('heading').level as number | undefined;
  type Tool = { label: string; icon: IconName; badge?: string; active?: boolean; disabled?: boolean; apply: () => unknown };
  const groups: Tool[][] = editor && editable ? [
    [
      { label: 'Hoàn tác', icon: 'undo', disabled: !editor.can().undo(), apply: () => editor.chain().focus().undo().run() },
      { label: 'Làm lại', icon: 'redo', disabled: !editor.can().redo(), apply: () => editor.chain().focus().redo().run() },
    ],
    [
      {
        label: level === 1 ? 'Tiêu đề phụ' : level === 2 ? 'Văn bản thường' : 'Tiêu đề', icon: 'heading', badge: level ? String(level) : undefined, active: !!level,
        apply: () => editor.chain().focus().toggleHeading({ level: level === 1 || level === 2 ? 2 : 1 }).run(),
      },
      { label: 'In đậm', icon: 'bold', active: editor.isActive('bold'), apply: () => editor.chain().focus().toggleBold().run() },
      { label: 'In nghiêng', icon: 'italic', active: editor.isActive('italic'), apply: () => editor.chain().focus().toggleItalic().run() },
      { label: 'Gạch ngang', icon: 'strike', active: editor.isActive('strike'), apply: () => editor.chain().focus().toggleStrike().run() },
    ],
    [
      { label: 'Danh sách kiểm tra', icon: 'checklist', active: editor.isActive('taskList'), apply: () => editor.chain().focus().toggleTaskList().run() },
      { label: 'Danh sách', icon: 'bullets', active: editor.isActive('bulletList'), apply: () => editor.chain().focus().toggleBulletList().run() },
      { label: 'Danh sách có thứ tự', icon: 'numbers', active: editor.isActive('orderedList'), apply: () => editor.chain().focus().toggleOrderedList().run() },
      { label: 'Trích dẫn', icon: 'quote', active: editor.isActive('blockquote'), apply: () => editor.chain().focus().toggleBlockquote().run() },
      { label: 'Khối mã', icon: 'code', active: editor.isActive('codeBlock'), apply: () => editor.chain().focus().toggleCodeBlock().run() },
    ],
    [
      { label: 'Chèn ảnh', icon: 'image', disabled: uploading, apply: () => imagePicker.current?.click() },
      { label: 'Đính kèm tệp', icon: 'clip', disabled: uploading, apply: () => filePicker.current?.click() },
    ],
  ] : [];
  const attachments = files.filter((file) => file.kind === 'file');
  const pick = (image: boolean) => (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    [...(input.files ?? [])].forEach((file) => void addFile(file, image));
    input.value = '';
  };

  return (
    <>
      {editable && (
        <div class="format-bar" role="toolbar" aria-label="Định dạng ghi chú">
          {groups.map((group, i) => (
            <div class="format-group" key={i}>
              {group.map((tool) => (
                <button key={tool.icon} type="button" class="tool" aria-label={tool.label} title={tool.label} aria-pressed={tool.active}
                  disabled={tool.disabled} onMouseDown={(event) => event.preventDefault()} onClick={tool.apply}>
                  <Icon name={tool.icon} size={18} />
                  {tool.badge && <sub>{tool.badge}</sub>}
                </button>
              ))}
            </div>
          ))}
          {uploading && <span class="small muted uploading" role="status">Đang tải lên…</span>}
          <input type="file" hidden multiple accept="image/*" ref={imagePicker} onChange={pick(true)} />
          <input type="file" hidden multiple ref={filePicker} onChange={pick(false)} />
        </div>
      )}
      {error && <p class="error edit-error" role="alert">{error}</p>}
      <div ref={mount} />
      {attachments.length > 0 && (
        <div class="files">
          {attachments.map((file) => <FileChip key={file.id} file={file} onRemove={editable ? () => onRemove(file) : undefined} />)}
        </div>
      )}
    </>
  );
}

function FileChip({ file, onRemove }: { file: FileRef; onRemove?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const download = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const a = document.createElement('a');
      a.href = await fileUrl(file);
      a.download = file.name;
      a.click();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="chip">
      <button class="chip-open" onClick={() => void download()} disabled={busy} title={`Tải ${file.name}`}>
        <span class="chip-icon"><Icon name="file" size={18} /></span>
        <span class="chip-text">
          <b>{file.name}</b>
          <small class={failed ? 'error' : 'muted'}>{busy ? 'Đang giải mã…' : failed ? 'Không tải được tệp' : formatBytes(file.size)}</small>
        </span>
      </button>
      {onRemove && (
        <button class="chip-remove" onClick={onRemove} aria-label={`Gỡ tệp ${file.name}`} title="Gỡ tệp">
          <Icon name="close" size={14} />
        </button>
      )}
    </div>
  );
}
