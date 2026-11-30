import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActionSheetIOS, Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Button, ErrorText, Icon } from '@/components/ui';
import { Api, ApiError } from '@/lib/api';
import { authenticateBiometric, biometry, LOCK_DELAYS, updateAppLock, useAppLock, type Biometry } from '@/lib/appLock';
import { useAuth } from '@/lib/auth';
import { Notes } from '@/lib/db';
import { errorMessage } from '@/lib/errors';
import { formatBytes, formatDate } from '@/lib/format';
import { useSyncState } from '@/lib/hooks';
import { hasICloudRecoveryKey, removeICloudRecoveryKey, saveICloudRecoveryKey, supportsICloudRecovery } from '@/lib/icloudRecovery';
import { promptText } from '@/lib/prompt';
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
        : 'Ghi chú sẽ được xoá khỏi thiết bị này. Đăng nhập lại để mở ghi chú bằng mã bảo mật hoặc iCloud Keychain nếu đã bật.',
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

      <AppLockSection t={t} />

      {supportsICloudRecovery && <ICloudRecoverySection t={t} />}

      <Button variant="danger" title="Đăng xuất" onPress={confirmSignOut} />
    </ScrollView>
  );
}

function AppLockSection({ t }: { t: ReturnType<typeof useTheme> }) {
  const { config } = useAppLock();
  const [bio, setBio] = useState<Biometry | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    void biometry().then(setBio, () => {});
  }, []);

  const setBiometric = async (on: boolean) => {
    setError('');
    // Turning it on asks once, so iOS shows the Face ID permission prompt and we know it works.
    if (on && bio && !(await authenticateBiometric(`Bật ${bio.label} cho Notes`))) return;
    await updateAppLock({ biometric: on }).catch(() => setError('Không lưu được cài đặt. Thử lại nhé.'));
  };

  const chooseDelay = () => ActionSheetIOS.showActionSheetWithOptions(
    { title: 'Tự động khoá khi rời ứng dụng', options: [...LOCK_DELAYS.map((d) => d.label), 'Huỷ'], cancelButtonIndex: LOCK_DELAYS.length },
    (i) => {
      const delay = LOCK_DELAYS[i];
      if (delay) void updateAppLock({ delay: delay.seconds }).catch(() => setError('Không lưu được cài đặt. Thử lại nhé.'));
    },
  );

  if (!config)
    return (
      <Section t={t} title="Khoá ứng dụng">
        <Row t={t} icon="lock.app.dashed" label="Đang tắt" />
        <Text style={[s.hint, { color: t.muted }]}>
          Yêu cầu mật mã 6 số{bio?.available ? ` hoặc ${bio.label}` : ''} mỗi khi mở Notes. Nội dung cũng được che trong trình chuyển ứng dụng.
        </Text>
        <Button variant="secondary" title="Bật khoá ứng dụng" onPress={() => router.push({ pathname: '/app-lock', params: { mode: 'create' } })} />
      </Section>
    );

  const delay = LOCK_DELAYS.find((d) => d.seconds === config.delay) ?? LOCK_DELAYS[0];
  return (
    <Section t={t} title="Khoá ứng dụng">
      <Row t={t} icon="lock.app.dashed" label="Đang bật" />
      {bio?.available && (
        <View style={s.row}>
          <Icon name={bio.icon} size={20} color={t.accent} />
          <Text style={[s.label, { color: t.text, flex: 1 }]}>Mở bằng {bio.label}</Text>
          <Switch value={config.biometric} onValueChange={(on) => void setBiometric(on)} />
        </View>
      )}
      {bio && !bio.available && config.biometric && (
        <Text style={[s.hint, { color: t.muted }]}>{bio.label} chưa được thiết lập trên máy này, Notes sẽ hỏi mật mã.</Text>
      )}
      <Pressable accessibilityRole="button" onPress={chooseDelay} style={({ pressed }) => [s.row, pressed && { opacity: 0.6 }]}>
        <Icon name="timer" size={20} color={t.accent} />
        <Text style={[s.label, { color: t.text, flex: 1 }]}>Tự động khoá</Text>
        <Text style={{ color: t.muted, fontSize: 16 }}>{delay.label}</Text>
        <Icon name="chevron.up.chevron.down" size={14} color={t.muted} />
      </Pressable>
      <ErrorText>{error}</ErrorText>
      <Button variant="secondary" title="Đổi mật mã" onPress={() => router.push({ pathname: '/app-lock', params: { mode: 'change' } })} />
      <Button variant="plain" title="Tắt khoá ứng dụng" onPress={() => router.push({ pathname: '/app-lock', params: { mode: 'disable' } })} />
    </Section>
  );
}

function ICloudRecoverySection({ t }: { t: ReturnType<typeof useTheme> }) {
  const [saved, setSaved] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const statusError = 'Không thể kiểm tra bản sao khóa trong iCloud Keychain.';

  useEffect(() => {
    let active = true;
    void hasICloudRecoveryKey().then(
      (value) => { if (active) setSaved(value); },
      (e) => { if (active) setError(e instanceof ApiError ? errorMessage(e) : statusError); },
    ).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [statusError]);

  const run = async (action: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof ApiError ? errorMessage(e) : fallback);
    } finally {
      setBusy(false);
    }
  };

  const refresh = () => run(async () => {
    setSaved(await hasICloudRecoveryKey());
  }, statusError);

  const enable = () => run(async () => {
    const pin = await promptText('Bật khôi phục khóa', 'Nhập mã bảo mật 6 số để lưu khóa mã hóa vào iCloud Keychain.');
    if (pin === null) return;
    if (!/^\d{6}$/.test(pin)) {
      setError('Nhập đúng 6 chữ số của mã bảo mật.');
      return;
    }
    await saveICloudRecoveryKey(pin);
    setSaved(true);
  }, 'Không thể lưu khóa. Kiểm tra iCloud Keychain và thử lại.');

  const disable = () => Alert.alert(
    'Xóa bản sao khóa?',
    'Sau khi iCloud đồng bộ việc xóa, bạn sẽ cần mã bảo mật để mở ghi chú trên iPhone mới.',
    [
      { text: 'Huỷ', style: 'cancel' },
      {
        text: 'Xóa bản sao',
        style: 'destructive',
        onPress: () => void run(async () => {
          await removeICloudRecoveryKey();
          setSaved(false);
        }, 'Không thể xóa bản sao khóa. Hãy thử lại.'),
      },
    ],
  );

  return (
    <Section t={t} title="Khôi phục khóa">
      <Row t={t} icon="icloud" label="iCloud Keychain" />
      <Text style={[s.hint, { color: t.muted }]}>
        {saved
          ? 'Đã lưu khóa trên iPhone này. Để khôi phục trên iPhone khác, hãy bật đồng bộ iCloud Keychain trên cả hai máy và dùng cùng Apple Account.'
          : 'Lưu khóa mã hóa vào iCloud Keychain để mở ghi chú trên iPhone khác mà không cần nhập lại mã bảo mật.'}
      </Text>
      <ErrorText>{error}</ErrorText>
      <Button
        variant="secondary"
        title={saved === null ? 'Kiểm tra lại' : saved ? 'Xóa bản sao khóa' : 'Lưu khóa vào iCloud Keychain'}
        loading={busy}
        onPress={saved === null ? refresh : saved ? disable : enable}
      />
    </Section>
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
