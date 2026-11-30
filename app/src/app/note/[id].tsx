import {
  CoreBridge,
  EditorKeyboardAvoidingView,
  PlaceholderBridge,
  RichText,
  TenTapStartKit,
  useEditorBridge,
  type EditorBridgeOptions,
} from '@10play/tentap-editor';
import { router, Stack, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ActionSheetIOS, ActivityIndicator, Alert, AppState, Keyboard, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { editorCss } from '@/components/editorCss';
import { FormatBar } from '@/components/FormatBar';
import { LockedFolder, LockedNote } from '@/components/LockedNote';
import { Icon } from '@/components/ui';
import { Api, ApiError } from '@/lib/api';
import { FileJobs, FolderJobs, Notes, type FileRef, type Note } from '@/lib/db';
import { newEditHolder, registerEdit, releaseEdit, RENEW_EDIT_MS } from '@/lib/editSession';
import { errorMessage } from '@/lib/errors';
import { notesChanged } from '@/lib/events';
import { dataUri, FileTooLargeError, pickDocument, pickImage, previewFile } from '@/lib/files';
import { chooseNoteFolder, folders } from '@/lib/folders';
import { formatBytes } from '@/lib/format';
import { htmlToMd, imageIds, mdToHtml } from '@/lib/markdown';
import { lockWithPassword, sealBody, unlockFromSession, type NoteKey } from '@/lib/noteLock';
import { promptText } from '@/lib/prompt';
import { applyEditSnapshot, flushEdits, scheduleSync } from '@/lib/sync';
import { useTheme, type Theme } from '@/lib/theme';

const SAVE_DEBOUNCE_MS = 600;

type Unlocked = { body: string; nk: NoteKey };
type Loaded = { note: Note; body: string; version: number; html: string; srcToId: Map<string, string>; nk: NoteKey | null };

async function loadNote(id: string, unlocked: Unlocked | null): Promise<Loaded | null> {
  const note = Notes.get(id);
  if (!note) return null;
  const version = Notes.raw(id)?.version ?? 0;
  const body = unlocked?.body ?? note.body;
  const srcToId = new Map<string, string>();
  const idToSrc = new Map<string, string>();
  const used = new Set(imageIds(body));
  for (const imageId of used) {
    const placeholder = `data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7#${imageId}`;
    srcToId.set(placeholder, imageId);
    idToSrc.set(imageId, placeholder);
  }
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
  return { note, body, nk: unlocked?.nk ?? null, version, srcToId, html: mdToHtml(body, (i) => idToSrc.get(i)) };
}

export default function NoteScreen() {
  const { id, isNew } = useLocalSearchParams<{ id: string; isNew?: string }>();
  const t = useTheme();
  useSyncExternalStore(folders.subscribe, folders.snapshot);
  const ready = folders.isReady();
  const lockedFolder = folders.lockedFolderFor(id, FolderJobs.pending(id));
  const [snapshot, setSnapshot] = useState(() => Notes.get(id));
  const [unlockRevision, setUnlockRevision] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const editing = useRef(false);
  const unlocked = snapshot?.locked ? unlockFromSession(id, snapshot.locked) : null;
  const needsPassword = !!snapshot?.locked && !unlocked;

  useEffect(() => notesChanged.on(() => {
    if (!editing.current) setSnapshot(Notes.get(id));
  }), [id]);

  useEffect(() => {
    if (!snapshot || needsPassword || lockedFolder || !ready) return;
    let alive = true;
    const current = snapshot.locked ? unlockFromSession(id, snapshot.locked) : null;
    void loadNote(id, current).then((value) => {
      if (alive && !editing.current) setLoaded(value);
    });
    return () => { alive = false; };
  }, [id, snapshot, needsPassword, unlockRevision, lockedFolder, ready]);

  if (!snapshot)
    return (
      <View style={[s.center, { backgroundColor: t.bg }]}>
        <Text style={{ color: t.muted }}>Ghi chú này đã bị xoá.</Text>
      </View>
    );
  if (lockedFolder && !loaded) return <LockedFolder folder={lockedFolder} />;
  if (needsPassword && !lockedFolder) return <LockedNote noteId={id} box={snapshot.locked!} onUnlocked={() => setUnlockRevision((n) => n + 1)} />;
  if (!ready || !loaded)
    return (
      <View style={[s.center, { backgroundColor: t.bg }]}>
        <ActivityIndicator />
      </View>
    );
  return (
    <>
      {lockedFolder && <LockedFolder folder={lockedFolder} />}
      <Editor
        key={loaded.note.id}
        {...loaded}
        isNew={isNew === '1'}
        t={t}
        hidden={!!lockedFolder}
        onSession={(active) => {
          editing.current = active;
          if (!active) setSnapshot(Notes.get(id));
        }}
      />
    </>
  );
}

type EditorProps = Loaded & { isNew: boolean; hidden: boolean; t: Theme; onSession: (active: boolean) => void };

function Editor({ note, body, html, srcToId, nk, isNew, hidden, t, onSession }: EditorProps) {
  const insets = useSafeAreaInsets();
  const [files, setFiles] = useState<FileRef[]>(note.files);
  const [pinned, setPinned] = useState(note.pinned);
  const [isLocked, setIsLocked] = useState(!!nk);
  const [keyboard, setKeyboard] = useState(false);
  const [phase, setPhase] = useState<'read' | 'starting' | 'edit' | 'finishing'>('read');
  const [releaseRequested, setReleaseRequested] = useState(false);
  const phaseRef = useRef(phase);
  const session = useRef<{ holder: string; expiresAt: number } | null>(null);
  const mounted = useRef(true);
  const picking = useRef(false);
  const imageSources = useRef(srcToId);
  const pendingSave = useRef(Promise.resolve());
  const changedSinceSave = useRef(false);
  const lastMd = useRef(body);
  const lockKey = useRef<NoteKey | null>(nk);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deleted = useRef(false);

  /** Locked notes keep their text sealed with the note password; the plain body column stays empty. */
  const persistBody = (md: string) => {
    const changed = lockKey.current ? Notes.update(note.id, { locked: sealBody(lockKey.current, md) }) : Notes.update(note.id, { body: md });
    if (changed) scheduleSync();
  };

  const save = () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const next = pendingSave.current.catch(() => {}).then(async () => {
      if (deleted.current || !changedSinceSave.current) return;
      changedSinceSave.current = false;
      try {
        const md = htmlToMd(await editor.getHTML(), (src) => imageSources.current.get(src));
        if (md !== lastMd.current) {
          persistBody(md);
          lastMd.current = md;
        }
      } catch (e) {
        changedSinceSave.current = true;
        throw e;
      }
    });
    pendingSave.current = next;
    return next;
  };

  const bridges = useMemo<EditorBridgeOptions['bridgeExtensions']>(
    () => [...TenTapStartKit, CoreBridge.configureCSS(editorCss(t)), PlaceholderBridge.configureExtension({ placeholder: 'Tiêu đề' })],
    [t],
  );
  const editor = useEditorBridge({
    initialContent: html,
    editable: phase === 'edit',
    avoidIosKeyboard: true,
    bridgeExtensions: bridges,
    onChange: () => {
      if (phaseRef.current !== 'edit') return;
      changedSinceSave.current = true;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => void save().catch(() => {}), SAVE_DEBOUNCE_MS);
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

  const changePhase = (next: typeof phase) => {
    phaseRef.current = next;
    setPhase(next);
  };

  const start = async () => {
    if (hidden || phaseRef.current !== 'read') return;
    changePhase('starting');
    onSession(true);
    const holder = newEditHolder();
    let acquired = false;
    try {
      const lease = await Api.acquireEdit(note.id, holder);
      acquired = true;
      if (!mounted.current || AppState.currentState === 'background' || folders.lockedFolderFor(note.id, FolderJobs.pending(note.id))) return;
      if (lease.change) applyEditSnapshot(lease.change);
      const latest = Notes.get(note.id);
      if (!latest) return;
      const unlocked = latest.locked ? unlockFromSession(note.id, latest.locked) : null;
      if (latest.locked && !unlocked) return;
      const fresh = await loadNote(note.id, unlocked);
      if (!fresh || !mounted.current || AppState.currentState === 'background') return;
      const currentLease = await Api.renewEdit(note.id, holder);
      if (!mounted.current) return;
      imageSources.current = fresh.srcToId;
      lastMd.current = fresh.body;
      lockKey.current = fresh.nk;
      setFiles(fresh.note.files);
      setPinned(fresh.note.pinned);
      setIsLocked(!!fresh.nk);
      editor.setContent(fresh.html, { emitUpdate: false });
      registerEdit(note.id, holder);
      session.current = { holder, expiresAt: currentLease.expiresAt };
      setReleaseRequested(currentLease.releaseRequested);
      changePhase('edit');
    } catch (e) {
      if (!mounted.current) return;
      if (e instanceof ApiError && e.code === 'note_editing') {
        Alert.alert('Ghi chú đang được chỉnh sửa', 'Hãy thoát ghi chú trên thiết bị kia trước khi chỉnh sửa ở đây.', [
          { text: 'Đóng', style: 'cancel' },
          { text: 'Yêu cầu thoát', onPress: () => void Api.requestEditRelease(note.id, holder)
            .then(({ requested }) => Alert.alert(requested ? 'Đã gửi yêu cầu' : 'Phiên kia đã thoát. Hãy thử chỉnh sửa lại.'))
            .catch((err) => Alert.alert(errorMessage(err))) },
        ]);
      } else Alert.alert(errorMessage(e));
    } finally {
      if (session.current?.holder !== holder) {
        if (acquired) void releaseEdit(note.id, holder).catch(() => {});
        if (mounted.current) {
          changePhase('read');
          onSession(false);
        }
      }
    }
  };

  const finish = async (lost = false, background = false) => {
    const active = session.current;
    if (!active || phaseRef.current !== 'edit' || (picking.current && !lost)) return false;
    changePhase('finishing');
    editor.blur();
    try {
      await save();
      // Finish the local save before releasing so a later device can load the latest server revision.
      if (!lost) {
        const cur = Notes.get(note.id);
        if (cur && !deleted.current) {
          const inText = new Set(imageIds(lastMd.current));
          const dropped = cur.files.filter((f) => f.kind === 'image' && !inText.has(f.id));
          if (dropped.length) {
            dropped.forEach((f) => FileJobs.add(f.id, 'delete'));
            Notes.update(note.id, { files: cur.files.filter((f) => !dropped.includes(f)) });
          }
          if (isNew && Notes.discardIfEmpty(note.id)) void folders.forgetNote(note.id).catch(() => {});
        }
        await flushEdits();
        const row = Notes.raw(note.id);
        if (deleted.current && !row) void folders.forgetNote(note.id).catch(() => {});
        if (row && row.rev > row.synced_rev && !background && Date.now() < active.expiresAt) {
          Alert.alert('Chưa đồng bộ được ghi chú', 'Thay đổi đã được lưu trên iPhone. Hãy thử bấm Xong lần nữa.');
          changePhase('edit');
          return false;
        }
      }
    } catch {
      if (!lost && !background && Date.now() < active.expiresAt) {
        Alert.alert('Không thể lưu ghi chú. Hãy thử lại.');
        changePhase('edit');
        return false;
      }
    }
    session.current = null;
    const releasing = releaseEdit(note.id, active.holder).catch(() => {});
    if (!lost && !background) await releasing;
    changePhase('read');
    setReleaseRequested(false);
    onSession(false);
    if (lost) {
      scheduleSync();
      Alert.alert('Phiên chỉnh sửa đã hết hạn', 'Các thay đổi đã lưu trên iPhone sẽ được đồng bộ khi có thể.');
    }
    return true;
  };

  const actions = useRef({ start, finish });
  useEffect(() => { actions.current = { start, finish }; });
  useEffect(() => {
    if (hidden) void actions.current.finish(false, true);
  }, [hidden]);
  useEffect(() => {
    if (isNew) void actions.current.start();
    mounted.current = true;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background' && !picking.current) void actions.current.finish(false, true);
      if (state === 'active' && session.current && Date.now() >= session.current.expiresAt) void actions.current.finish(true);
    });
    return () => {
      mounted.current = false;
      subscription.remove();
      if (saveTimer.current) clearTimeout(saveTimer.current);
      const active = session.current;
      if (active) void releaseEdit(note.id, active.holder).catch(() => {});
      if (isNew && Notes.discardIfEmpty(note.id)) void folders.forgetNote(note.id).catch(() => {});
    };
  }, [isNew, note.id]);

  useEffect(() => {
    if (phase !== 'edit') return;
    editor.focus('end');
  }, [editor, phase]);

  // Renew while flushing as well, since an attachment upload can take longer than the lease.
  useEffect(() => {
    if (phase === 'read' || phase === 'starting') return;
    let pending = false;
    const timer = setInterval(() => {
      const active = session.current;
      if (!active || pending) return;
      if (Date.now() >= active.expiresAt) {
        void actions.current.finish(true);
        return;
      }
      pending = true;
      void Api.renewEdit(note.id, active.holder).then((lease) => {
        if (session.current !== active) return;
        active.expiresAt = lease.expiresAt;
        setReleaseRequested(lease.releaseRequested);
      }).catch((err) => {
        if (session.current === active && err instanceof ApiError && err.code === 'edit_lease_lost') {
          active.expiresAt = 0;
          void actions.current.finish(true);
        }
      }).finally(() => { pending = false; });
    }, RENEW_EDIT_MS);
    return () => clearInterval(timer);
  }, [note.id, phase]);

  usePreventRemove(phase === 'edit' || phase === 'finishing', ({ repeat }) => {
    void finish().then((ok) => { if (ok) repeat(); });
  });

  useEffect(() => {
    if (phaseRef.current !== 'read') return;
    imageSources.current = srcToId;
    lastMd.current = body;
    lockKey.current = nk;
    setFiles(note.files);
    setPinned(note.pinned);
    setIsLocked(!!nk);
    editor.setContent(html, { emitUpdate: false });
  }, [body, editor, html, nk, note, srcToId]);

  const setFileList = (fn: (cur: FileRef[]) => FileRef[]) => {
    const next = fn(Notes.get(note.id)?.files ?? []);
    setFiles(next);
    if (Notes.update(note.id, { files: next })) scheduleSync();
  };

  const insertImage = async (camera: boolean) => {
    try {
      picking.current = true;
      const ref = await pickImage(camera);
      if (!ref) return;
      const src = await dataUri(ref);
      if (phaseRef.current !== 'edit') {
        FileJobs.add(ref.id, 'delete');
        scheduleSync();
        return;
      }
      imageSources.current.set(src, ref.id);
      setFileList((cur) => [...cur, ref]);
      editor.setImage(src);
    } catch (e) {
      Alert.alert(e instanceof FileTooLargeError ? 'Ảnh quá lớn (tối đa 50 MB).' : 'Không thể thêm ảnh.');
    } finally {
      picking.current = false;
    }
  };

  const onImage = () =>
    ActionSheetIOS.showActionSheetWithOptions({ options: ['Thư viện ảnh', 'Chụp ảnh', 'Huỷ'], cancelButtonIndex: 2 }, (i) => {
      if (i === 0 || i === 1) void insertImage(i === 1);
    });

  const onFile = async () => {
    try {
      picking.current = true;
      const ref = await pickDocument();
      if (!ref) return;
      if (phaseRef.current === 'edit') setFileList((cur) => [...cur, ref]);
      else {
        FileJobs.add(ref.id, 'delete');
        scheduleSync();
      }
    } catch (e) {
      Alert.alert(e instanceof FileTooLargeError ? 'Tệp quá lớn (tối đa 50 MB).' : 'Không thể thêm tệp.');
    } finally {
      picking.current = false;
    }
  };

  const fileActions = (f: FileRef) => {
    if (phaseRef.current !== 'edit') {
      void previewFile(f).catch(() => Alert.alert('Không thể mở tệp.'));
      return;
    }
    ActionSheetIOS.showActionSheetWithOptions(
      { title: f.name, options: ['Mở', 'Xoá tệp', 'Huỷ'], destructiveButtonIndex: 1, cancelButtonIndex: 2 },
      (i) => {
        if (i === 0) previewFile(f).catch(() => Alert.alert('Không thể mở tệp.'));
        if (i === 1 && phaseRef.current === 'edit') {
          FileJobs.add(f.id, 'delete');
          setFileList((cur) => cur.filter((x) => x.id !== f.id));
        }
      },
    );
  };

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
    if (phaseRef.current !== 'edit') return;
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
          if (phaseRef.current !== 'edit') return;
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
          if (phaseRef.current !== 'edit') return;
          deleted.current = true;
          Notes.remove(note.id);
          scheduleSync();
          router.back();
        },
      },
    ]);

  const attachments = useMemo(() => files.filter((f) => f.kind === 'file'), [files]);

  return (
    <View style={{ flex: 1, backgroundColor: t.bg, display: hidden ? 'none' : 'flex' }}>
      {!hidden && <Stack.Toolbar placement="right">
        {phase === 'edit' && <Stack.Toolbar.Button onPress={() => void finish()}>Xong</Stack.Toolbar.Button>}
        {phase === 'read' && (!isNew || (Notes.raw(note.id)?.version ?? 0) > 0) && (
          <Stack.Toolbar.Button icon="folder" onPress={() => chooseNoteFolder(note.id)}>Chuyển thư mục</Stack.Toolbar.Button>
        )}
        {phase === 'read' && <Stack.Toolbar.Button icon="square.and.pencil" onPress={() => void start()} />}
        {phase === 'edit' && !keyboard && (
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
      </Stack.Toolbar>}
      {releaseRequested && phase !== 'read' && (
        <Text style={[s.notice, { color: t.text, backgroundColor: t.surface }]}>
          Thiết bị khác yêu cầu bạn thoát ghi chú. Bấm Xong để lưu và nhường quyền chỉnh sửa.
        </Text>
      )}
      {(phase === 'starting' || phase === 'finishing') && <ActivityIndicator style={s.notice} />}
      <EditorKeyboardAvoidingView style={{ flex: 1 }}>
        <View style={{ flex: 1 }}>
          <RichText
            editor={editor}
            style={{ backgroundColor: t.bg }}
            exclusivelyUseCustomOnMessage={false}
            onLoad={() => editor.webviewRef.current?.injectJavaScript(`
              document.addEventListener('click', (event) => {
                const target = event.target;
                if (!(target instanceof Element) || target.closest('a, img') || getSelection()?.toString()) return;
                if (document.querySelector('.ProseMirror[contenteditable="false"]')) {
                  window.ReactNativeWebView.postMessage('notes-request-edit');
                }
              });
              true;
            `)}
            onMessage={(event) => {
              if (event.nativeEvent.data === 'notes-request-edit') void start();
            }}
          />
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
        {phase === 'edit' && (
          <View style={{ paddingBottom: keyboard ? 0 : insets.bottom }}>
            <FormatBar editor={editor} onImage={onImage} onFile={onFile} onDone={keyboard ? () => void finish() : undefined} />
          </View>
        )}
      </EditorKeyboardAvoidingView>
    </View>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  notice: { paddingHorizontal: 16, paddingVertical: 10 },
  chipsWrap: { flexGrow: 0 },
  chips: { paddingHorizontal: 16, paddingVertical: 8, gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12 },
  chipName: { fontSize: 14, fontWeight: '500' },
  chipSize: { fontSize: 12 },
});
