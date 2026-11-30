import { useEffect, useState } from 'react';
import { Animated, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { SFSymbol } from 'expo-symbols';
import { Icon } from '@/components/ui';
import { UNFILED, type Folder } from '@/lib/folderStore';
import { folders as folderStore } from '@/lib/folders';
import { useTheme } from '@/lib/theme';

type ListProps = {
  folders: Folder[];
  counts: Map<string, number>;
  total: number;
  selected: string;
  onSelect: (id: string) => void;
  onCreate: () => void;
  onManage: (folder: Folder) => void;
};

/** iPad and wide windows show the folder list as a column; iPhone opens it as a drawer. */
export const SIDEBAR_MIN_WIDTH = 768;

function FolderList({ folders, counts, total, selected, onSelect, onCreate, onManage, inset }: ListProps & { inset: boolean }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const row = (id: string, name: string, icon: SFSymbol, count: number, folder?: Folder) => {
    const on = id === selected;
    return (
      <Pressable
        key={id || 'all'}
        accessibilityRole="button"
        accessibilityState={{ selected: on }}
        accessibilityHint={folder ? 'Nhấn giữ để mở tuỳ chọn thư mục' : undefined}
        onPress={() => onSelect(id)}
        onLongPress={folder ? () => onManage(folder) : undefined}
        style={({ pressed }) => [s.row, { backgroundColor: on ? t.bg : pressed ? t.border : 'transparent' }]}
      >
        <Icon name={icon} size={19} color={t.accent} />
        <Text numberOfLines={1} style={[s.name, { color: t.text, fontWeight: on ? '600' : '400' }]}>{name}</Text>
        {!folderStore.isLocked(folder) && <Text style={[s.count, { color: t.muted }]}>{count}</Text>}
        {folder && (
          <Pressable accessibilityRole="button" accessibilityLabel={`Tuỳ chọn thư mục ${folder.name}`} hitSlop={8} onPress={() => onManage(folder)} style={s.more}>
            <Icon name="ellipsis" size={15} color={t.muted} />
          </Pressable>
        )}
      </Pressable>
    );
  };
  return (
    <ScrollView
      style={{ flex: 1 }}
      contentInsetAdjustmentBehavior={inset ? 'automatic' : 'never'}
      contentContainerStyle={{ paddingTop: inset ? 8 : insets.top + 12, paddingBottom: insets.bottom + 16, paddingHorizontal: 10 }}
    >
      {!inset && <Text style={[s.heading, { color: t.text }]}>Thư mục</Text>}
      {row('', 'Tất cả ghi chú', 'note.text', total)}
      {row(UNFILED, 'Chưa phân loại', 'tray', counts.get(UNFILED) ?? 0)}
      {folders.length > 0 && <View style={[s.sep, { backgroundColor: t.border }]} />}
      {folders.map((folder) => row(folder.id, folder.name, folderStore.isLocked(folder) ? 'lock.fill' : folder.lock ? 'lock.open' : 'folder',
        counts.get(folder.id) ?? 0, folder))}
      <Pressable accessibilityRole="button" onPress={onCreate} style={({ pressed }) => [s.row, { opacity: pressed ? 0.5 : 1 }]}>
        <Icon name="folder.badge.plus" size={19} color={t.accent} />
        <Text style={[s.name, { color: t.accent, fontWeight: '500' }]}>Thư mục mới</Text>
      </Pressable>
    </ScrollView>
  );
}

export function FolderColumn(props: ListProps) {
  const t = useTheme();
  return (
    <View style={[s.column, { backgroundColor: t.surface, borderRightColor: t.border }]}>
      <FolderList {...props} inset />
    </View>
  );
}

export function FolderDrawer({ open, onClose, ...props }: ListProps & { open: boolean; onClose: () => void }) {
  const t = useTheme();
  const { width } = useWindowDimensions();
  const drawerWidth = Math.min(320, width * 0.82);
  const [progress] = useState(() => new Animated.Value(0));
  const [mounted, setMounted] = useState(open);
  // Stay mounted while the close animation runs.
  if (open && !mounted) setMounted(true);

  useEffect(() => {
    Animated.spring(progress, { toValue: open ? 1 : 0, useNativeDriver: true, bounciness: 0, speed: 18 }).start(({ finished }) => {
      if (finished && !open) setMounted(false);
    });
  }, [open, progress]);

  return (
    <Modal visible={mounted} transparent animationType="none" onRequestClose={onClose} supportedOrientations={['portrait', 'landscape']}>
      <Animated.View style={[StyleSheet.absoluteFill, s.backdrop, { opacity: progress }]}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="Đóng thư mục" onPress={onClose} />
      </Animated.View>
      <Animated.View
        accessibilityViewIsModal
        style={[s.drawer, { width: drawerWidth, backgroundColor: t.surface, transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [-drawerWidth, 0] }) }] }]}
      >
        <FolderList {...props} onSelect={(id) => { props.onSelect(id); onClose(); }} inset={false} />
      </Animated.View>
    </Modal>
  );
}

const s = StyleSheet.create({
  column: { width: 280, borderRightWidth: StyleSheet.hairlineWidth },
  drawer: { position: 'absolute', top: 0, bottom: 0, left: 0, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 24 },
  backdrop: { backgroundColor: 'rgba(0,0,0,0.35)' },
  heading: { fontSize: 28, fontWeight: '700', letterSpacing: -0.4, marginHorizontal: 10, marginBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44, paddingHorizontal: 12, borderRadius: 11 },
  name: { flex: 1, fontSize: 17 },
  count: { fontSize: 15, fontVariant: ['tabular-nums'] },
  more: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center', marginRight: -6 },
  sep: { height: StyleSheet.hairlineWidth, marginVertical: 8, marginHorizontal: 12 },
});
