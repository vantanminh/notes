import {
  CoreBridge,
  EditorKeyboardAvoidingView,
  PlaceholderBridge,
  RichText,
  TenTapStartKit,
  useEditorBridge,
  type EditorBridgeOptions,
} from '@10play/tentap-editor';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActionSheetIOS, ActivityIndicator, Alert, Keyboard, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { editorCss } from '@/components/editorCss';
import { FormatBar } from '@/components/FormatBar';
import { LockedNote } from '@/components/LockedNote';
import { Icon } from '@/components/ui';
import { FileJobs, Notes, type FileRef, type Note } from '@/lib/db';
import { notesChanged } from '@/lib/events';
import { dataUri, FileTooLargeError, pickDocument, pickImage, previewFile } from '@/lib/files';
import { formatBytes } from '@/lib/format';
import { htmlToMd, imageIds, mdToHtml } from '@/lib/markdown';
import { lockWithPassword, sealBody, unlockFromSession, type NoteKey } from '@/lib/noteLock';
import { promptText } from '@/lib/prompt';
import { scheduleSync } from '@/lib/sync';
import { useTheme, type Theme } from '@/lib/theme';

const SAVE_DEBOUNCE_MS = 600;

type Unlocked = { body: string; nk: NoteKey };
type Loaded = { note: Note; body: string; version: number; html: string; srcToId: Map<string, string>; nk: NoteKey | null };

async function loadNote(id: string, unlocked: Unlocked | null): Promise<Loaded | null> {
  const note = Notes.get(id);
  if (!note) return null;
  const body = unlocked?.body ?? note.body;
  const srcToId = new Map<string, string>();
  const idToSrc = new Map<string, string>();
  const used = new Set(imageIds(body));
  await Promise.all(
    note.files
      .filter((f) => f.kind === 'image' && used.has(f.id))
      .map(async (f) => {
        try {
          const src = await dataUri(f);
          srcToId.set(src, f.id);
          idToSrc.set(f.id, src);
        } catch {}
      }),
  );
  return { note, body, nk: unlocked?.nk ?? null, version: Notes.raw(id)?.version ?? 0, srcToId, html: mdToHtml(body, (i) => idToSrc.get(i)) };
}

export default function NoteScreen() {
  const { id, isNew } = useLocalSearchParams<{ id: string; isNew?: string }>();
  const t = useTheme();
  const [initial] = useState(() => Notes.get(id));
  const [unlocked, setUnlocked] = useState<Unlocked | null>(() => (initial?.locked ? unlockFromSession(id, initial.locked) : null));
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [missing, setMissing] = useState(!initial);
  const [busyEditing, setBusyEditing] = useState(false);
  const knownBody = useRef<string | null>(null);
  const needsPassword = !!initial?.locked && !unlocked;

  useEffect(() => {
    if (needsPassword) return;
    void loadNote(id, unlocked).then((l) => {
      if (!l) return setMissing(true);
      knownBody.current = l.body;
      setLoaded(l);
    });
  }, [id, unlocked, needsPassword]);

  // Another device changed this note: reload it, unless there are local edits still pending.
  useEffect(
    () =>
      notesChanged.on(() => {
        if (!loaded || busyEditing) return;
        const raw = Notes.raw(id);
        if (!raw || raw.deleted) return setMissing(true);
        if (raw.locked || raw.version === loaded.version || raw.rev !== raw.synced_rev || raw.body === knownBody.current) return;
        void loadNote(id, null).then((l) => {
          if (!l) return;
          knownBody.current = l.body;
          setLoaded(l);
        });
      }),
    [id, loaded, busyEditing],
  );

  if (missing)
    return (
      <View style={[s.center, { backgroundColor: t.bg }]}>
        <Text style={{ color: t.muted }}>Ghi chú này đã bị xoá.</Text>
      </View>
    );
  if (needsPassword) return <LockedNote noteId={id} box={initial!.locked!} onUnlocked={setUnlocked} />;
  if (!loaded)
    return (
      <View style={[s.center, { backgroundColor: t.bg }]}>
        <ActivityIndicator />
      </View>
    );
  return (
    <Editor
      key={loaded.version}
      {...loaded}
      isNew={isNew === '1'}
      t={t}
      onDirty={setBusyEditing}
      onSaved={(md) => (knownBody.current = md)}
    />
  );
}

type EditorProps = Loaded & { isNew: boolean; t: Theme; onDirty: (v: boolean) => void; onSaved: (md: string) => void };

function Editor({ note, body, html, srcToId, nk, isNew, t, onDirty, onSaved }: EditorProps) {
  const insets = useSafeAreaInsets();
  const [files, setFiles] = useState<FileRef[]>(note.files);
  const [pinned, setPinned] = useState(note.pinned);
  const [isLocked, setIsLocked] = useState(!!nk);
  const [keyboard, setKeyboard] = useState(false);
  const lastMd = useRef(body);
  const lockKey = useRef<NoteKey | null>(nk);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deleted = useRef(false);

  /** Locked notes keep their text sealed with the note password; the plain body column stays empty. */
  const persistBody = (md: string) => {
    const changed = lockKey.current ? Notes.update(note.id, { locked: sealBody(lockKey.current, md) }) : Notes.update(note.id, { body: md });
    if (changed) scheduleSync();
  };

  const save = async () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    if (deleted.current) return;
    const md = htmlToMd(await editor.getHTML(), (src) => srcToId.get(src));
    onDirty(false);
    // Only write when the text really changed (formatting round-trips are a no-op).
    if (md === lastMd.current) return;
    lastMd.current = md;
    onSaved(md);
    persistBody(md);
  };

  const bridges = useMemo<EditorBridgeOptions['bridgeExtensions']>(
    () => [...TenTapStartKit, CoreBridge.configureCSS(editorCss(t)), PlaceholderBridge.configureExtension({ placeholder: 'Tiêu đề' })],
    [t],
  );
  const editor = useEditorBridge({
    initialContent: html,
    autofocus: isNew,
    avoidIosKeyboard: true,
    bridgeExtensions: bridges,
    onChange: () => {
      onDirty(true);
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => void save(), SAVE_DEBOUNCE_MS);
    },
  });

  useEffect(() => {
    const show = Keyboard.addListener('keyboardWillShow', () => setKeyboard(true));
    const hide = Keyboard.addListener('keyboardWillHide', () => setKeyboard(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  // On leave: flush, drop images removed from the text, discard if empty.
  useEffect(
    () => () => {
      void (async () => {
        try {
          await save();
        } catch {}
        if (deleted.current) return;
        const cur = Notes.get(note.id);
        if (!cur) return;
        const inText = new Set(imageIds(lastMd.current));
        const dropped = cur.files.filter((f) => f.kind === 'image' && !inText.has(f.id));
        if (dropped.length) {
          dropped.forEach((f) => FileJobs.add(f.id, 'delete'));
          Notes.update(note.id, { files: cur.files.filter((f) => !dropped.includes(f)) });
        }
        Notes.discardIfEmpty(note.id);
        scheduleSync();
      })();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const setFileList = (fn: (cur: FileRef[]) => FileRef[]) => {
    const next = fn(Notes.get(note.id)?.files ?? []);
    setFiles(next);
    if (Notes.update(note.id, { files: next })) scheduleSync();
  };

  const insertImage = async (camera: boolean) => {
    try {
      const ref = await pickImage(camera);
      if (!ref) return;
      const src = await dataUri(ref);
      srcToId.set(src, ref.id);
      setFileList((cur) => [...cur, ref]);
      editor.setImage(src);
    } catch (e) {
      Alert.alert(e instanceof FileTooLargeError ? 'Ảnh quá lớn (tối đa 50 MB).' : 'Không thể thêm ảnh.');
    }
  };

  const onImage = () =>
    ActionSheetIOS.showActionSheetWithOptions({ options: ['Thư viện ảnh', 'Chụp ảnh', 'Huỷ'], cancelButtonIndex: 2 }, (i) => {
      if (i === 0 || i === 1) void insertImage(i === 1);
    });

  const onFile = async () => {
    try {
      const ref = await pickDocument();
      if (ref) setFileList((cur) => [...cur, ref]);
    } catch (e) {
      Alert.alert(e instanceof FileTooLargeError ? 'Tệp quá lớn (tối đa 50 MB).' : 'Không thể thêm tệp.');
    }
  };

  const fileActions = (f: FileRef) =>
    ActionSheetIOS.showActionSheetWithOptions(
      { title: f.name, options: ['Mở', 'Xoá tệp', 'Huỷ'], destructiveButtonIndex: 1, cancelButtonIndex: 2 },
      (i) => {
        if (i === 0) previewFile(f).catch(() => Alert.alert('Không thể mở tệp.'));
        if (i === 1) {
          FileJobs.add(f.id, 'delete');
          setFileList((cur) => cur.filter((x) => x.id !== f.id));
        }
      },
    );

  const togglePin = () => {
    setPinned(!pinned);
    Notes.update(note.id, { pinned: !pinned });
    scheduleSync();
  };

  const lock = async () => {
    const pw = await promptText('Đặt mật khẩu', 'Mật khẩu dùng để mở ghi chú này. Không thể khôi phục nếu quên.');
    if (!pw) return;
    const again = await promptText('Nhập lại mật khẩu', undefined);
    if (again === null) return;
    if (again !== pw) return Alert.alert('Mật khẩu không khớp', 'Hãy thử lại.');
    await save();
    const { nk: key, box } = await lockWithPassword(note.id, pw, lastMd.current);
    lockKey.current = key;
    Notes.update(note.id, { body: '', locked: box });
    scheduleSync();
    setIsLocked(true);
    Alert.alert('Đã khoá ghi chú', 'Lần sau mở ghi chú này sẽ cần mật khẩu.');
  };

  const unlockPermanently = () =>
    Alert.alert('Bỏ khoá ghi chú?', 'Ghi chú sẽ mở được mà không cần mật khẩu.', [
      { text: 'Huỷ', style: 'cancel' },
      {
        text: 'Bỏ khoá',
        onPress: async () => {
          await save();
          lockKey.current = null;
          Notes.update(note.id, { body: lastMd.current, locked: null });
          scheduleSync();
          setIsLocked(false);
        },
      },
    ]);

  const remove = () =>
    Alert.alert('Xoá ghi chú?', 'Ghi chú sẽ bị xoá trên mọi thiết bị.', [
      { text: 'Huỷ', style: 'cancel' },
      {
        text: 'Xoá',
        style: 'destructive',
        onPress: () => {
          deleted.current = true;
          Notes.remove(note.id);
          scheduleSync();
          router.back();
        },
      },
    ]);

  const attachments = useMemo(() => files.filter((f) => f.kind === 'file'), [files]);

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Stack.Toolbar placement="right">
        {keyboard ? (
          <Stack.Toolbar.Button onPress={() => editor.blur()}>Xong</Stack.Toolbar.Button>
        ) : (
          <Stack.Toolbar.Menu icon="ellipsis.circle">
            <Stack.Toolbar.MenuAction icon={pinned ? 'pin.slash' : 'pin'} onPress={togglePin}>
              {pinned ? 'Bỏ ghim' : 'Ghim lên đầu'}
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction icon={isLocked ? 'lock.open' : 'lock'} onPress={isLocked ? unlockPermanently : () => void lock()}>
              {isLocked ? 'Bỏ khoá' : 'Khoá bằng mật khẩu'}
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction icon="trash" destructive onPress={remove}>
              Xoá ghi chú
            </Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
        )}
      </Stack.Toolbar>
      <EditorKeyboardAvoidingView style={{ flex: 1 }}>
        <View style={{ flex: 1 }}>
          <RichText editor={editor} style={{ backgroundColor: t.bg }} />
        </View>
        {attachments.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.chipsWrap} contentContainerStyle={s.chips}>
            {attachments.map((f) => (
              <Pressable key={f.id} onPress={() => fileActions(f)} style={[s.chip, { backgroundColor: t.surface }]}>
                <Icon name="doc" size={16} color={t.accent} />
                <View style={{ maxWidth: 160 }}>
                  <Text numberOfLines={1} style={[s.chipName, { color: t.text }]}>
                    {f.name}
                  </Text>
                  <Text style={[s.chipSize, { color: t.muted }]}>{formatBytes(f.size)}</Text>
                </View>
              </Pressable>
            ))}
          </ScrollView>
        )}
        <View style={{ paddingBottom: keyboard ? 0 : insets.bottom }}>
          <FormatBar editor={editor} onImage={onImage} onFile={onFile} onDone={keyboard ? () => editor.blur() : undefined} />
        </View>
      </EditorKeyboardAvoidingView>
    </View>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  chipsWrap: { flexGrow: 0 },
  chips: { paddingHorizontal: 16, paddingVertical: 8, gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12 },
  chipName: { fontSize: 14, fontWeight: '500' },
  chipSize: { fontSize: 12 },
});
