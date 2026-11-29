import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CodeInput } from '@/components/CodeInput';
import { Button, ErrorText, Icon, Screen, Subtitle, Title } from '@/components/ui';
import { Api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { createKeyBundle, derivePin, unwrapMasterKey } from '@/lib/crypto';
import { errorMessage } from '@/lib/errors';
import { removePreviousICloudRecoveryKey, restoreICloudRecoveryKey, supportsICloudRecovery } from '@/lib/icloudRecovery';
import { useTheme } from '@/lib/theme';

type Mode = { kind: 'loading' } | { kind: 'create'; serverShare: string } | { kind: 'unlock'; salt: string } | { kind: 'error' };

const countdown = (ms: number) => {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, '0');
  return h ? `${h} giờ ${m} phút` : `${m}:${s}`;
};

export default function Pin() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { email, unlock, signOut } = useAuth();
  const [mode, setMode] = useState<Mode>({ kind: 'loading' });
  const [pin, setPin] = useState('');
  const [first, setFirst] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [error, setError] = useState('');
  const [lockedUntil, setLockedUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const locked = lockedUntil > now;

  // Tick only while locked; the input stays disabled and nothing is derived or sent until it expires.
  useEffect(() => {
    if (!lockedUntil) return;
    const timer = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n >= lockedUntil) {
        setLockedUntil(0);
        setError('');
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [lockedUntil]);

  const lockFor = (until: number) => {
    setNow(Date.now());
    setLockedUntil(until);
    setError('');
  };

  const load = useCallback(
    () =>
      Api.keyStatus().then(
        (k) => {
          if (k.hasKey) {
            setMode({ kind: 'unlock', salt: k.salt });
            if (k.lockedUntil > Date.now()) lockFor(k.lockedUntil);
          } else setMode({ kind: 'create', serverShare: k.serverShare });
        },
        (e) => {
          setError(errorMessage(e));
          setMode({ kind: 'error' });
        },
      ),
    [],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const reload = () => {
    setMode({ kind: 'loading' });
    void load();
  };

  const create = async (value: string, serverShare: string) => {
    setBusy(true);
    try {
      const b = await createKeyBundle(value, serverShare);
      await Api.setupKey({ salt: b.salt, authKey: b.authKey, wrappedKey: b.wrappedKey });
      await unlock(b.masterKey);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'key_exists') return reload();
      setError(errorMessage(e));
      setFirst(null);
      setPin('');
      setBusy(false);
    }
  };

  const open = async (value: string, salt: string) => {
    // Locked: reject immediately, without running scrypt or calling the server.
    if (lockedUntil > Date.now()) return setPin('');
    setBusy(true);
    setError('');
    try {
      const { authKey, pinKey } = await derivePin(value, salt);
      const { wrappedKey, serverShare } = await Api.unlockKey(authKey);
      await unlock(unwrapMasterKey(pinKey, serverShare, salt, wrappedKey));
    } catch (e) {
      const d = e instanceof ApiError ? e.data : {};
      if (typeof d.lockedUntil === 'number' && d.lockedUntil > Date.now()) lockFor(d.lockedUntil);
      else if (e instanceof ApiError && e.code === 'wrong_pin' && typeof d.remaining === 'number' && d.remaining > 0)
        setError(`Mã bảo mật không đúng. Còn ${d.remaining} lần thử.`);
      else setError(errorMessage(e));
      setPin('');
      setBusy(false);
    }
  };

  const restore = async (salt: string) => {
    setRecovering(true);
    setError('');
    try {
      const key = await restoreICloudRecoveryKey(salt);
      if (key) await unlock(key);
      else setError('Chưa thấy bản sao khóa. Hãy kiểm tra iCloud Keychain trên cả hai iPhone, hoặc nhập mã bảo mật.');
    } catch (e) {
      setError(e instanceof ApiError ? errorMessage(e) : 'Không thể lấy khóa từ iCloud Keychain. Bạn có thể nhập mã bảo mật.');
    } finally {
      setRecovering(false);
    }
  };

  const onChange = (v: string) => {
    setPin(v);
    if (v.length < 6 || busy || recovering) return;
    if (mode.kind === 'unlock') return void open(v, mode.salt);
    if (mode.kind !== 'create') return;
    if (!first) {
      setFirst(v);
      setPin('');
      setError('');
    } else if (first === v) void create(v, mode.serverShare);
    else {
      setFirst(null);
      setPin('');
      setError('Hai mã không khớp. Hãy tạo lại.');
    }
  };

  const forgot = () =>
    Alert.alert(
      'Quên mã bảo mật?',
      supportsICloudRecovery
        ? 'Nếu đã lưu khóa vào iCloud Keychain, hãy thử khôi phục trước. Xóa để tạo mã mới sẽ xóa toàn bộ ghi chú và tệp.'
        : 'Vì ghi chú được mã hoá đầu cuối, không ai có thể khôi phục mã. Bạn có thể xoá toàn bộ ghi chú và tệp để bắt đầu lại với mã mới.',
      [
        { text: 'Huỷ', style: 'cancel' },
        {
          text: 'Xoá tất cả và tạo lại',
          style: 'destructive',
          onPress: async () => {
            try {
              await Api.resetKey();
              if (mode.kind === 'unlock') void removePreviousICloudRecoveryKey(mode.salt).catch(() => {});
              setError('');
              setPin('');
              reload();
            } catch (e) {
              setError(errorMessage(e));
            }
          },
        },
      ],
    );

  const creating = mode.kind === 'create';
  const heading = creating ? (first ? 'Nhập lại mã' : 'Tạo mã bảo mật') : 'Nhập mã bảo mật';
  const sub = creating
    ? first
      ? 'Nhập lại 6 số để xác nhận.'
      : 'Mã 6 số này khoá toàn bộ ghi chú bằng mã hoá đầu cuối. Bạn sẽ cần nó khi đăng nhập trên thiết bị khác.'
    : `Nhập mã 6 số bạn đã tạo để giải mã ghi chú trên thiết bị này.`;

  return (
    <Screen style={{ paddingTop: insets.top + 56, paddingBottom: insets.bottom + 12, paddingHorizontal: 24 }}>
      {mode.kind === 'loading' ? (
        <ActivityIndicator style={{ flex: 1 }} />
      ) : mode.kind === 'error' ? (
        <View style={{ flex: 1, justifyContent: 'center' }}>
          <ErrorText>{error}</ErrorText>
          <Button variant="plain" title="Thử lại" onPress={reload} />
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <View style={[s.badge, { backgroundColor: t.surface }]}>
            <Icon name="lock.fill" size={26} color={t.accent} />
          </View>
          <Title>{heading}</Title>
          <Subtitle>{sub}</Subtitle>
          <View style={s.code}>
            <CodeInput key={`${mode.kind}-${first ? 2 : 1}-${locked}`} value={pin} onChange={onChange} secure disabled={busy || recovering || locked} />
            {busy ? (
              <View style={s.busy}>
                <ActivityIndicator />
                <Text style={{ color: t.muted }}>{creating ? 'Đang tạo khoá mã hoá…' : 'Đang giải mã…'}</Text>
              </View>
            ) : recovering ? (
              <View style={s.busy}>
                <ActivityIndicator />
                <Text style={{ color: t.muted }}>Đang tìm khóa trong iCloud Keychain…</Text>
              </View>
            ) : locked ? (
              <View style={s.busy}>
                <Icon name="hourglass" size={22} color={t.danger} />
                <Text style={[s.lockText, { color: t.danger }]}>Nhập sai quá nhiều lần.</Text>
                <Text style={{ color: t.muted }}>Thử lại sau {countdown(lockedUntil - now)}</Text>
                <ErrorText>{error}</ErrorText>
              </View>
            ) : (
              <ErrorText>{error}</ErrorText>
            )}
          </View>
          {creating && !first && (
            <Text style={[s.warn, { color: t.muted }]}>Hãy ghi nhớ mã này để mở ghi chú trên web hoặc khi cần khôi phục bằng mã.</Text>
          )}
        </View>
      )}
      <View>
        {mode.kind === 'unlock' && supportsICloudRecovery && (
          <Button variant="secondary" title="Khôi phục bằng iCloud Keychain" disabled={busy || recovering} onPress={() => void restore(mode.salt)} />
        )}
        {mode.kind === 'unlock' && <Button variant="plain" title="Quên mã?" disabled={busy || recovering} onPress={forgot} />}
        <Button variant="plain" title={email ? `Đăng xuất (${email})` : 'Đăng xuất'} disabled={busy || recovering} onPress={signOut} />
      </View>
    </Screen>
  );
}

const s = StyleSheet.create({
  badge: { width: 56, height: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginBottom: 20 },
  code: { marginTop: 36 },
  busy: { alignItems: 'center', gap: 8, marginTop: 20 },
  lockText: { fontSize: 15, fontWeight: '600' },
  warn: { fontSize: 13, textAlign: 'center', marginTop: 24 },
});
