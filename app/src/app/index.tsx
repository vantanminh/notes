import { router, Stack } from 'expo-router';
import { useMemo, useState, useSyncExternalStore } from 'react';
import { ActionSheetIOS, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FolderColumn, FolderDrawer, SIDEBAR_MIN_WIDTH } from '@/components/FolderSidebar';
import { LockedFolder } from '@/components/LockedNote';
import { Icon } from '@/components/ui';
import { Api, ApiError } from '@/lib/api';
import { FolderJobs, newId, Notes, type Note } from '@/lib/db';
import { newEditHolder, registerEdit, releaseEdit } from '@/lib/editSession';
import { errorMessage } from '@/lib/errors';
import { chooseNoteFolder, folders } from '@/lib/folders';
import { FolderError, noteFolder, sortedFolders, UNFILED, type Folder } from '@/lib/folderStore';
import { promptText } from '@/lib/prompt';
import { formatDate } from '@/lib/format';
import { lockWithPassword } from '@/lib/noteLock';
import { useNotes, useSyncState } from '@/lib/hooks';
import { applyEditSnapshot, flushEdits, syncNow } from '@/lib/sync';
import { useTheme } from '@/lib/theme';

export default function NotesList() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const notes = useNotes();
  const sync = useSyncState();
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const folderIndex = useSyncExternalStore(folders.subscribe, folders.snapshot);
  const [filter, setFilter] = useState('');
  const activeFolder = folderIndex.folders.find((folder) => folder.id === filter);
  const scopeLocked = folders.isLocked(activeFolder);
  const ready = folders.isReady();
  const scope = activeFolder?.id ?? (filter === UNFILED ? UNFILED : '');
  const orderedFolders = useMemo(() => sortedFolders(folderIndex), [folderIndex]);
  const [drawer, setDrawer] = useState(false);
  const wide = useWindowDimensions().width >= SIDEBAR_MIN_WIDTH;
  const available = useMemo(() => {
    if (!ready) return [];
    const closed = new Set(folderIndex.folders.filter(folders.isLocked).map((folder) => folder.id));
    if (!closed.size) return notes;
    const pending = FolderJobs.pendingAssignments();
    return notes.filter((note) => {
      const folder = noteFolder(folderIndex, note.id);
      return !closed.has(folder === UNFILED ? pending.get(note.id) ?? folder : folder);
    });
  }, [notes, folderIndex, ready]);
  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const n of available) {
      const folder = noteFolder(folderIndex, n.id);
      result.set(folder, (result.get(folder) ?? 0) + 1);
    }
    return result;
  }, [available, folderIndex]);
  const scopeName = activeFolder?.name ?? (scope === UNFILED ? 'Chưa phân loại' : 'Notes');

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return available.filter((n) => (!scope || noteFolder(folderIndex, n.id) === scope) &&
      (!q || (n.locked ? n.title : n.body).toLowerCase().includes(q) || n.files.some((f) => f.name.toLowerCase().includes(q))));
  }, [available, query, folderIndex, scope]);

  const create = async () => {
    if (creating) return;
    setCreating(true);
    const id = newId();
    try {
      if (activeFolder) await folders.move(id, activeFolder.id);
      Notes.create(id);
      router.push({ pathname: '/note/[id]', params: { id, isNew: '1' } });
    } catch (error) {
      Alert.alert(errorMessage(error));
    } finally {
      setCreating(false);
    }
  };

  const nameFolder = async (existing?: Folder) => {
    const name = await promptText(existing ? 'Đổi tên thư mục' : 'Thư mục mới', undefined, existing?.name, 'plain-text');
    if (name === null) return;
    try {
      const id = existing?.id ?? newId();
      await folders.saveFolder(id, name, !existing);
      setFilter(id);
    } catch (error) {
      Alert.alert(errorMessage(error));
    }
  };

  const changeFolderPassword = async (folder: Folder) => {
    const password = await promptText(folder.lock ? 'Bỏ mật khẩu thư mục' : 'Khoá thư mục',
      folder.lock ? folder.name : 'Mật khẩu ẩn ghi chú trong ứng dụng. Nội dung vẫn dùng khoá mã hoá của tài khoản.');
    if (!password) return;
    try {
      if (folder.lock) {
        await folders.unprotect(folder, password);
        return;
      }
      const again = await promptText('Nhập lại mật khẩu');
      if (again === null) return;
      if (password !== again) return Alert.alert('Mật khẩu không khớp', 'Hãy thử lại.');
      await folders.protect(folder.id, password);
      setFilter(folder.id);
    } catch (error) {
      Alert.alert(errorMessage(error));
    }
  };

  const manageFolder = (folder: Folder) => {
    const locked = folders.isLocked(folder);
    const options = ['Đổi tên', folder.lock ? 'Bỏ mật khẩu' : 'Khoá thư mục',
      ...(folder.lock && !locked ? ['Khoá lại ngay'] : []), ...(!locked ? ['Xóa thư mục'] : []), 'Hủy'];
    ActionSheetIOS.showActionSheetWithOptions(
      { title: folder.name, options, cancelButtonIndex: options.length - 1, destructiveButtonIndex: locked ? undefined : options.indexOf('Xóa thư mục') },
      (index) => {
        if (index === 0) void nameFolder(folder);
        if (index === 1) void changeFolderPassword(folder);
        if (options[index] === 'Khoá lại ngay') folders.relock(folder.id);
        if (options[index] === 'Xóa thư mục') Alert.alert('Xóa thư mục?', 'Ghi chú trong thư mục sẽ chuyển về Chưa phân loại.', [
          { text: 'Hủy', style: 'cancel' },
          { text: 'Xóa thư mục', style: 'destructive', onPress: () => {
            void folders.deleteFolder(folder.id).then(() => setFilter((current) => current === folder.id ? '' : current))
              .catch((error) => Alert.alert(errorMessage(error)));
          } },
        ]);
      },
    );
  };

  type Change = { kind: 'pin' } | { kind: 'remove' } | { kind: 'lock'; password: string };
  const updateNote = async (id: string, change: Change) => {
    const remove = change.kind === 'remove';
    const holder = newEditHolder();
    let acquired = false;
    try {
      const lease = await Api.acquireEdit(id, holder);
      acquired = true;
      registerEdit(id, holder);
      if (lease.change) applyEditSnapshot(lease.change);
      if (folders.lockedFolderFor(id, FolderJobs.pending(id))) throw new FolderError('folder_locked');
      const note = Notes.get(id);
      if (!note) return;
      if (remove) Notes.remove(id);
      else if (change.kind === 'pin') Notes.update(id, { pinned: !note.pinned });
      else if (!note.locked) Notes.update(id, { body: '', locked: (await lockWithPassword(id, change.password, note.body)).box });
      await flushEdits();
      if (remove && !Notes.raw(id)) void folders.forgetNote(id).catch(() => {});
    } catch (e) {
      if (e instanceof ApiError && e.code === 'note_editing') {
        Alert.alert('Ghi chú đang được chỉnh sửa', 'Hãy thoát ghi chú trên thiết bị kia trước.', [
          { text: 'Đóng', style: 'cancel' },
          { text: 'Yêu cầu thoát', onPress: () => void Api.requestEditRelease(id, holder)
            .then(({ requested }) => Alert.alert(requested ? 'Đã gửi yêu cầu' : 'Phiên kia đã thoát. Hãy thử lại.'))
            .catch((err) => Alert.alert(errorMessage(err))) },
        ]);
      } else Alert.alert(errorMessage(e));
    } finally {
      if (acquired) await releaseEdit(id, holder).catch(() => {});
    }
  };

  const lockNote = async (id: string) => {
    const password = await promptText('Đặt mật khẩu', 'Mật khẩu dùng để mở ghi chú này. Không thể khôi phục nếu quên.');
    if (!password) return;
    const again = await promptText('Nhập lại mật khẩu', undefined);
    if (again === null) return;
    if (again !== password) return Alert.alert('Mật khẩu không khớp', 'Hãy thử lại.');
    await updateNote(id, { kind: 'lock', password });
  };

  const actions = (n: Note) => {
    const options = ['Chuyển thư mục', n.pinned ? 'Bỏ ghim' : 'Ghim lên đầu', ...(n.locked ? [] : ['Khoá bằng mật khẩu']), 'Xoá ghi chú', 'Huỷ'];
    ActionSheetIOS.showActionSheetWithOptions(
      { options, destructiveButtonIndex: options.length - 2, cancelButtonIndex: options.length - 1, title: n.title || 'Ghi chú mới' },
      (i) => {
        const choice = options[i];
        if (choice === 'Chuyển thư mục') chooseNoteFolder(n.id);
        if (choice === 'Bỏ ghim' || choice === 'Ghim lên đầu') void updateNote(n.id, { kind: 'pin' });
        if (choice === 'Khoá bằng mật khẩu') void lockNote(n.id);
        if (choice === 'Xoá ghi chú') void updateNote(n.id, { kind: 'remove' });
      },
    );
  };

  const refresh = async () => {
    setRefreshing(true);
    await syncNow();
    setRefreshing(false);
  };

  const sidebarProps = {
    folders: orderedFolders, counts, total: available.length, selected: scope,
    onSelect: setFilter, onCreate: () => void nameFolder(), onManage: manageFolder,
  };

  const list = scopeLocked && activeFolder ? <LockedFolder folder={activeFolder} /> : (
    <FlatList
      data={shown}
      keyExtractor={(n) => n.id}
      style={{ backgroundColor: t.bg }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="on-drag"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      contentContainerStyle={{ paddingBottom: insets.bottom + 24, flexGrow: 1 }}
      ItemSeparatorComponent={() => <View style={[s.sep, { backgroundColor: t.border }]} />}
      ListHeaderComponent={
        <>
          {sync.error === 'network' && (
            <View style={s.offline}>
              <Icon name="icloud.slash" size={14} color={t.muted} />
              <Text style={{ color: t.muted, fontSize: 13 }}>Ngoại tuyến – sẽ đồng bộ khi có mạng</Text>
            </View>
          )}
        </>
      }
      ListEmptyComponent={
        <View style={s.empty}>
          <Icon name={query ? 'magnifyingglass' : 'note.text'} size={40} color={t.muted} />
          <Text style={[s.emptyText, { color: t.muted }]}>{!ready ? 'Đang chờ đồng bộ thư mục.' : query ? 'Không tìm thấy ghi chú' : scope ? 'Thư mục này chưa có ghi chú.' : 'Chưa có ghi chú nào.\nNhấn nút bút ở dưới để bắt đầu viết.'}</Text>
        </View>
      }
      renderItem={({ item: n }) => (
        <Pressable
          onPress={() => router.push({ pathname: '/note/[id]', params: { id: n.id } })}
          onLongPress={() => actions(n)}
          style={({ pressed }) => [s.item, pressed && { backgroundColor: t.surface }]}
        >
          <View style={s.titleRow}>
            {n.pinned && <Icon name="pin.fill" size={13} color={t.accent} />}
            {n.locked && <Icon name="lock.fill" size={13} color={t.muted} />}
            <Text numberOfLines={1} style={[s.title, { color: t.text }]}>
              {n.title || 'Ghi chú mới'}
            </Text>
          </View>
          <Text numberOfLines={1} style={[s.preview, { color: t.muted }]}>
            <Text style={{ color: t.text }}>{formatDate(n.updatedAt)}</Text>
            {'  '}
            {n.locked ? 'Đã khoá' : n.preview || (n.files.length ? `${n.files.length} tệp đính kèm` : 'Không có nội dung')}
          </Text>
        </Pressable>
      )}
    />
  );

  // On iPhone the list must be the screen's first native child so the large title collapses while scrolling.
  // Search + compose live in the native bottom toolbar (iOS 26 style), so nothing floats over the list.
  return (
    <>
      <Stack.Title large={!wide}>{scopeName}</Stack.Title>
      <Stack.SearchBar placeholder="Tìm kiếm" onChangeText={(e) => setQuery(e.nativeEvent.text)} hideWhenScrolling={false} />
      {!wide && (
        <Stack.Toolbar placement="left">
          <Stack.Toolbar.Button icon="sidebar.left" onPress={() => setDrawer(true)}>Thư mục</Stack.Toolbar.Button>
        </Stack.Toolbar>
      )}
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="gearshape" onPress={() => router.push('/settings')} />
      </Stack.Toolbar>
      <Stack.Toolbar placement="bottom">
        <Stack.Toolbar.SearchBarSlot />
        <Stack.Toolbar.Spacer />
        <Stack.Toolbar.Button icon="square.and.pencil" disabled={!ready || scopeLocked || creating} onPress={() => void create()} />
      </Stack.Toolbar>
      {wide ? (
        <View style={s.split}>
          <FolderColumn {...sidebarProps} />
          <View style={{ flex: 1 }}>{list}</View>
        </View>
      ) : (
        list
      )}
      {!wide && <FolderDrawer {...sidebarProps} open={drawer} onClose={() => setDrawer(false)} />}
    </>
  );
}

const s = StyleSheet.create({
  split: { flex: 1, flexDirection: 'row' },
  item: { paddingHorizontal: 20, paddingVertical: 14 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { fontSize: 17, fontWeight: '600', flexShrink: 1 },
  preview: { fontSize: 15, marginTop: 3 },
  sep: { height: StyleSheet.hairlineWidth, marginLeft: 20 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, paddingBottom: 120 },
  offline: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 20, paddingVertical: 8 },
  emptyText: { fontSize: 16, textAlign: 'center', lineHeight: 22 },
});
