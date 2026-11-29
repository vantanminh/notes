import { router, Stack } from 'expo-router';
import { useMemo, useState, useSyncExternalStore } from 'react';
import { ActionSheetIOS, Alert, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui';
import { Api, ApiError } from '@/lib/api';
import { FolderJobs, newId, Notes, type Note } from '@/lib/db';
import { newEditHolder, registerEdit, releaseEdit } from '@/lib/editSession';
import { errorMessage } from '@/lib/errors';
import { chooseNoteFolder, folders } from '@/lib/folders';
import { noteFolder, sortedFolders, UNFILED, type Folder } from '@/lib/folderStore';
import { promptText } from '@/lib/prompt';
import { formatDate } from '@/lib/format';
import { useNotes, useSyncState } from '@/lib/hooks';
import { applyEditSnapshot, flushEdits, syncNow } from '@/lib/sync';
import { useTheme } from '@/lib/theme';

export default function NotesList() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const notes = useNotes();
  const sync = useSyncState();
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const folderIndex = useSyncExternalStore(folders.subscribe, folders.snapshot);
  const [filter, setFilter] = useState('');
  const activeFolder = folderIndex.folders.find((folder) => folder.id === filter);
  const scope = activeFolder?.id ?? (filter === UNFILED ? UNFILED : '');
  const orderedFolders = useMemo(() => sortedFolders(folderIndex), [folderIndex]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return notes.filter((n) => (!scope || noteFolder(folderIndex, n.id) === scope) &&
      (!q || (n.locked ? n.title : n.body).toLowerCase().includes(q) || n.files.some((f) => f.name.toLowerCase().includes(q))));
  }, [notes, query, folderIndex, scope]);

  const create = () => {
    const id = Notes.create();
    if (activeFolder) FolderJobs.queue(id, activeFolder.id);
    router.push({ pathname: '/note/[id]', params: { id, isNew: '1' } });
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

  const manageFolder = (folder: Folder) => ActionSheetIOS.showActionSheetWithOptions(
    { title: folder.name, options: ['Đổi tên', 'Xóa thư mục', 'Hủy'], cancelButtonIndex: 2, destructiveButtonIndex: 1 },
    (index) => {
      if (index === 0) void nameFolder(folder);
      if (index === 1) Alert.alert('Xóa thư mục?', 'Ghi chú trong thư mục sẽ chuyển về Chưa phân loại.', [
        { text: 'Hủy', style: 'cancel' },
        { text: 'Xóa thư mục', style: 'destructive', onPress: () => {
          void folders.deleteFolder(folder.id).then(() => setFilter((current) => current === folder.id ? '' : current))
            .catch((error) => Alert.alert(errorMessage(error)));
        } },
      ]);
    },
  );

  const updateNote = async (id: string, remove: boolean) => {
    const holder = newEditHolder();
    let acquired = false;
    try {
      const lease = await Api.acquireEdit(id, holder);
      acquired = true;
      registerEdit(id, holder);
      if (lease.change) applyEditSnapshot(lease.change);
      const note = Notes.get(id);
      if (!note) return;
      if (remove) Notes.remove(id);
      else Notes.update(id, { pinned: !note.pinned });
      await flushEdits();
      if (remove && !Notes.raw(id)) void folders.move(id, UNFILED).catch(() => {});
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

  const actions = (n: Note) =>
    ActionSheetIOS.showActionSheetWithOptions(
      { options: ['Chuyển thư mục', n.pinned ? 'Bỏ ghim' : 'Ghim lên đầu', 'Xoá ghi chú', 'Huỷ'], destructiveButtonIndex: 2, cancelButtonIndex: 3, title: n.title || 'Ghi chú mới' },
      (i) => {
        if (i === 0) chooseNoteFolder(n.id);
        if (i === 1 || i === 2) void updateNote(n.id, i === 2);
      },
    );

  const refresh = async () => {
    setRefreshing(true);
    await syncNow();
    setRefreshing(false);
  };

  // The list must be the screen's first native child so the large title collapses while scrolling.
  // Search + compose live in the native bottom toolbar (iOS 26 style), so nothing floats over the list.
  return (
    <>
      <Stack.SearchBar placeholder="Tìm kiếm" onChangeText={(e) => setQuery(e.nativeEvent.text)} hideWhenScrolling={false} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="gearshape" onPress={() => router.push('/settings')} />
      </Stack.Toolbar>
      <Stack.Toolbar placement="bottom">
        <Stack.Toolbar.SearchBarSlot />
        <Stack.Toolbar.Spacer />
        <Stack.Toolbar.Button icon="square.and.pencil" onPress={create} />
      </Stack.Toolbar>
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
            <View style={[s.folders, { borderBottomColor: t.border }]}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.folderChips}>
                {[{ id: '', name: 'Tất cả' }, { id: UNFILED, name: 'Chưa phân loại' }, ...orderedFolders].map((folder) => (
                  <Pressable key={folder.id} accessibilityRole="button" accessibilityState={{ selected: folder.id === scope }}
                    onPress={() => setFilter(folder.id)}
                    style={[s.folderChip, { backgroundColor: t.surface }]}>
                    <Text style={{ color: folder.id === scope ? t.accent : t.text, fontWeight: folder.id === scope ? '700' : '500' }}>{folder.name}</Text>
                  </Pressable>
                ))}
              </ScrollView>
              {activeFolder && (
                <Pressable accessibilityRole="button" accessibilityLabel="Quản lý thư mục" style={s.folderButton} onPress={() => manageFolder(activeFolder)}>
                  <Icon name="ellipsis" color={t.accent} size={19} />
                </Pressable>
              )}
              <Pressable accessibilityRole="button" accessibilityLabel="Tạo thư mục" style={s.folderButton} onPress={() => void nameFolder()}>
                <Icon name="folder.badge.plus" color={t.accent} size={20} />
              </Pressable>
            </View>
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
            <Text style={[s.emptyText, { color: t.muted }]}>{query ? 'Không tìm thấy ghi chú' : scope ? 'Thư mục này chưa có ghi chú.' : 'Chưa có ghi chú nào.\nNhấn nút bút ở dưới để bắt đầu viết.'}</Text>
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
    </>
  );
}

const s = StyleSheet.create({
  folders: { flexDirection: 'row', alignItems: 'center', paddingVertical: 7, paddingRight: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  folderChips: { paddingHorizontal: 16, alignItems: 'center', gap: 6 },
  folderChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 15 },
  folderButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  item: { paddingHorizontal: 20, paddingVertical: 14 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { fontSize: 17, fontWeight: '600', flexShrink: 1 },
  preview: { fontSize: 15, marginTop: 3 },
  sep: { height: StyleSheet.hairlineWidth, marginLeft: 20 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, paddingBottom: 120 },
  offline: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 20, paddingVertical: 8 },
  emptyText: { fontSize: 16, textAlign: 'center', lineHeight: 22 },
});
