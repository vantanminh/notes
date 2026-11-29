import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, Icon } from '@/components/ui';
import { Api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Notes } from '@/lib/db';
import { formatBytes, formatDate } from '@/lib/format';
import { useSyncState } from '@/lib/hooks';
import { syncNow } from '@/lib/sync';
import { useTheme } from '@/lib/theme';

export default function Settings() {
  const t = useTheme();
  const { email, signOut } = useAuth();
  const sync = useSyncState();
  const [usage, setUsage] = useState<{ used: number; limit: number } | null>(null);

  useEffect(() => {
    Api.me()
      .then((m) => setUsage({ used: m.storageUsed, limit: m.storageLimit }))
      .catch(() => {});
  }, [sync.lastSync]);

  const confirmSignOut = () => {
    const pending = Notes.dirtyCount();
    Alert.alert(
      'Đăng xuất?',
      pending
        ? `Còn ${pending} ghi chú chưa đồng bộ và sẽ bị mất trên thiết bị này.`
        : 'Ghi chú sẽ được xoá khỏi thiết bị này. Đăng nhập lại và nhập mã bảo mật để xem lại.',
      [
        { text: 'Huỷ', style: 'cancel' },
        { text: 'Đăng xuất', style: 'destructive', onPress: () => void signOut() },
      ],
    );
  };

  const pct = usage ? Math.min(1, usage.used / usage.limit) : 0;
  const syncText = sync.syncing
    ? 'Đang đồng bộ…'
    : sync.error
      ? sync.error === 'network'
        ? 'Ngoại tuyến – sẽ đồng bộ khi có mạng'
        : sync.error === 'quota_exceeded'
          ? 'Hết dung lượng – xoá bớt ảnh/tệp để đồng bộ tiếp'
          : 'Đồng bộ lỗi'
      : sync.lastSync
        ? `Đã đồng bộ ${formatDate(sync.lastSync)}`
        : 'Chưa đồng bộ';

  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={s.wrap}>
      <Section t={t} title="Tài khoản">
        <Row t={t} icon="person.crop.circle" label={email ?? ''} />
      </Section>

      <Section t={t} title="Dung lượng">
        <View style={s.row}>
          <Text style={[s.label, { color: t.text }]}>{usage ? `${formatBytes(usage.used)} / ${formatBytes(usage.limit)}` : '—'}</Text>
        </View>
        <View style={[s.track, { backgroundColor: t.border }]}>
          <View style={[s.fill, { backgroundColor: pct > 0.9 ? t.danger : t.accent, width: `${Math.max(pct * 100, usage?.used ? 1 : 0)}%` }]} />
        </View>
        <Text style={[s.hint, { color: t.muted }]}>Ảnh và tệp đính kèm. Miễn phí 1 GB.</Text>
      </Section>

      <Section t={t} title="Đồng bộ">
        <Row t={t} icon={sync.error ? 'icloud.slash' : 'checkmark.icloud'} label={syncText} />
        <Button variant="plain" title="Đồng bộ ngay" onPress={() => void syncNow()} loading={sync.syncing} />
      </Section>

      <Section t={t} title="Web">
        <Row t={t} icon="desktopcomputer" label="Đọc ghi chú trên máy tính" />
        <Button variant="secondary" title="Đăng nhập trên web" onPress={() => router.push('/web-login')} />
      </Section>

      <Section t={t} title="Bảo mật">
        <Row t={t} icon="lock.shield" label="Mã hoá đầu cuối đang bật" />
        <Text style={[s.hint, { color: t.muted }]}>
          Ghi chú, ảnh và tệp được mã hoá trên thiết bị trước khi tải lên. Máy chủ không thể đọc nội dung của bạn.
        </Text>
      </Section>

      <Button variant="danger" title="Đăng xuất" onPress={confirmSignOut} />
    </ScrollView>
  );
}

function Section({ t, title, children }: { t: ReturnType<typeof useTheme>; title: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={[s.sectionTitle, { color: t.muted }]}>{title.toUpperCase()}</Text>
      <View style={[s.card, { backgroundColor: t.surface }]}>{children}</View>
    </View>
  );
}

function Row({ t, icon, label }: { t: ReturnType<typeof useTheme>; icon: Parameters<typeof Icon>[0]['name']; label: string }) {
  return (
    <View style={s.row}>
      <Icon name={icon} size={20} color={t.accent} />
      <Text style={[s.label, { color: t.text }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { padding: 20, gap: 24, paddingBottom: 60 },
  sectionTitle: { fontSize: 12, fontWeight: '600', letterSpacing: 0.5, marginLeft: 4 },
  card: { borderRadius: 14, padding: 14, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 28 },
  label: { fontSize: 16, flexShrink: 1 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
  hint: { fontSize: 13, lineHeight: 18 },
});
