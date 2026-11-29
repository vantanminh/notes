import { Editor } from '@tiptap/core';
import Image from '@tiptap/extension-image';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import StarterKit from '@tiptap/starter-kit';
import { Selection } from '@tiptap/pm/state';
import { htmlToMd, mdToHtml } from '@shared/markdown';
import { useEffect, useRef, useState } from 'preact/hooks';
import { errorMessage } from './api';
import { attach, fileUrl, type FileRef } from './vault';

const IMAGE_TYPES = /^(image\/(jpeg|png|gif|webp|avif|heic|heif))$/i;
const attachmentSource = (id: string) => `data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7#${id}`;

export function NoteEditor({ initialBody, files, editable, onChange, onAttach, onRemove, onUploading }: {
  initialBody: string;
  files: FileRef[];
  editable: boolean;
  onChange: (md: string) => void;
  onAttach: (file: FileRef) => void;
  onRemove: (file: FileRef) => void;
  onUploading: (v: boolean) => void;
}) {
  const mount = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const instance = useRef<Editor | null>(null);
  const editableRef = useRef(editable);
  editableRef.current = editable;
  const [, setRevision] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const initial = useRef({ body: initialBody, onChange });
  const imageIds = useRef(new Map<string, string>());
  const fileRefs = useRef(new Map(files.map((file) => [file.id, file])));
  fileRefs.current = new Map(files.map((file) => [file.id, file]));

  useEffect(() => {
    const node = mount.current;
    if (!node) return;
    const content = mdToHtml(initial.current.body, (id) => {
      const src = attachmentSource(id);
      imageIds.current.set(src, id);
      return src;
    }, true);
    const editor = new Editor({
      element: node,
      content,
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
              img.src = src;
              img.alt = node.attrs.alt ?? '';
              if (node.attrs.title) img.title = node.attrs.title;
              const file = fileRefs.current.get(imageIds.current.get(src) ?? '');
              if (file) void fileUrl(file).then((url) => {
                if (active) img.srcset = url;
              }).catch(() => { if (active) img.classList.add('broken'); });
              // Preview URLs are display-only. Keep the encrypted attachment ID in the editor document.
              return { dom: img, ignoreMutation: () => true, destroy: () => { active = false; } };
            };
          },
        }).configure({ allowBase64: true }),
        TaskList,
        TaskItem.configure({ nested: true }),
      ],
      editorProps: { attributes: { class: 'md note-editor', 'aria-label': 'Nội dung ghi chú' } },
      onUpdate: ({ editor }) => {
        if (editableRef.current) initial.current.onChange(htmlToMd(editor.getHTML(), (src) => imageIds.current.get(src)));
      },
      onTransaction: () => setRevision((r) => r + 1),
    });
    instance.current = editor;
    setRevision((r) => r + 1);
    const focus = requestAnimationFrame(() => {
      if (!editableRef.current || editor.isDestroyed) return;
      const { state, view } = editor;
      view.dispatch(state.tr.setSelection(Selection.atEnd(state.doc)));
      view.focus();
    });
    return () => {
      cancelAnimationFrame(focus);
      instance.current = null;
      editor.destroy();
    };
  }, []);

  useEffect(() => {
    instance.current?.setEditable(editable, false);
  }, [editable]);

  const addFile = async (file: File | undefined) => {
    if (!file || !editableRef.current) return;
    setError('');
    setUploading(true);
    onUploading(true);
    try {
      const kind = IMAGE_TYPES.test(file.type) ? 'image' : 'file';
      const ref = await attach(file, kind);
      if (!instance.current || !editableRef.current) return;
      onAttach(ref);
      if (kind === 'image') {
        const src = attachmentSource(ref.id);
        imageIds.current.set(src, ref.id);
        fileRefs.current.set(ref.id, ref);
        instance.current.chain().focus().setImage({ src, alt: file.name }).run();
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setUploading(false);
      onUploading(false);
    }
  };

  const editor = instance.current;
  const formats = editor ? [
    { label: 'In đậm', text: 'B', active: editor.isActive('bold'), apply: () => editor.chain().focus().toggleBold().run() },
    { label: 'In nghiêng', text: 'I', active: editor.isActive('italic'), apply: () => editor.chain().focus().toggleItalic().run() },
    { label: 'Gạch ngang', text: 'S', active: editor.isActive('strike'), apply: () => editor.chain().focus().toggleStrike().run() },
    { label: 'Tiêu đề', text: 'H', active: editor.isActive('heading'), apply: () => editor.chain().focus().toggleHeading({ level: 2 }).run() },
    { label: 'Danh sách kiểm tra', text: '☑', active: editor.isActive('taskList'), apply: () => editor.chain().focus().toggleTaskList().run() },
    { label: 'Danh sách', text: '•', active: editor.isActive('bulletList'), apply: () => editor.chain().focus().toggleBulletList().run() },
    { label: 'Danh sách có thứ tự', text: '1.', active: editor.isActive('orderedList'), apply: () => editor.chain().focus().toggleOrderedList().run() },
    { label: 'Trích dẫn', text: '❝', active: editor.isActive('blockquote'), apply: () => editor.chain().focus().toggleBlockquote().run() },
    { label: 'Khối mã', text: '</>', active: editor.isActive('codeBlock'), apply: () => editor.chain().focus().toggleCodeBlock().run() },
  ] : [];

  return (
    <>
      <div class="format-bar" role="toolbar" aria-label="Định dạng ghi chú">
        {formats.map((format) => (
          <button key={format.label} type="button" aria-label={format.label} title={format.label}
            aria-pressed={format.active} disabled={!editable} onMouseDown={(event) => event.preventDefault()} onClick={format.apply}>
            {format.text}
          </button>
        ))}
        <button disabled={!editable || uploading} onClick={() => picker.current?.click()}>{uploading ? 'Đang tải tệp…' : 'Đính kèm'}</button>
        <input type="file" hidden ref={picker} onChange={(event) => {
          const input = event.currentTarget;
          void addFile(input.files?.[0]);
          input.value = '';
        }} />
      </div>
      {error && <p class="error" role="alert">{error}</p>}
      <div ref={mount} />
      <div class="files">
        {files.filter((file) => file.kind === 'file').map((file) => (
          <button class="chip" key={file.id} disabled={!editable} onClick={() => onRemove(file)} aria-label={`Gỡ tệp ${file.name}`}>
            <b>{file.name}</b> ×
          </button>
        ))}
      </div>
    </>
  );
}
