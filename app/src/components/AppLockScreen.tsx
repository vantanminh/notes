import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Platform, StyleSheet, Text, View } from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CodeInput } from '@/components/CodeInput';
import { Button, ErrorText, Icon } from '@/components/ui';
import { authenticateBiometric, biometry, lockedUntil, unlockApp, useAppLock, verifyAppCode, type Biometry } from '@/lib/appLock';
import { useAuth } from '@/lib/auth';
import { useTheme } from '@/lib/theme';

const countdown = (ms: number) => {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
};

/** Covers every screen, including modals, while the app is locked or in the app switcher. */
export function AppLockGate() {
  const { status } = useAuth();
  const lock = useAppLock();
  if (status !== 'ready' || !lock.config || (!lock.locked && !lock.covered)) return null;
  const content = lock.locked ? <LockScreen /> : <Cover />;
  return Platform.OS === 'ios' ? <FullWindowOverlay unstable_accessibilityContainerViewIsModal>{content}</FullWindowOverlay> : content;
}

function Cover() {
  const t = useTheme();
  return (
    <View style={[StyleSheet.absoluteFill, s.center, { backgroundColor: t.bg }]}>
      <View style={[s.badge, { backgroundColor: t.surface }]}>
        <Icon name="lock.fill" size={26} color={t.accent} />
      </View>
    </View>
  );
}

function LockScreen() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { config } = useAppLock();
  const { signOut } = useAuth();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [bio, setBio] = useState<Biometry | null>(null);
  const [until, setUntil] = useState(lockedUntil);
  const [now, setNow] = useState(Date.now);
  const prompted = useRef(false);
  const blocked = until > now;

  useEffect(() => {
    if (!until) return;
    const timer = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n >= until) {
        setUntil(0);
        setError('');
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [until]);

  const tryBiometric = async (label: string) => {
    if (await authenticateBiometric(`Mở khoá Notes bằng ${label}`)) unlockApp();
  };

  // Offer Face ID / Touch ID each time the locked app comes back on screen (the prompt itself only makes it inactive).
  useEffect(() => {
    if (!config?.biometric) return;
    let alive = true;
    let found: Biometry | null = null;
    const go = () => {
      if (!found || prompted.current || AppState.currentState !== 'active') return;
      prompted.current = true;
      void tryBiometric(found.label);
    };
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'background') prompted.current = false;
      if (next === 'active') go();
    });
    void biometry().then((b) => {
      if (!alive || !b.available) return;
      found = b;
      setBio(b);
      go();
    }).catch(() => {});
    return () => {
      alive = false;
      sub.remove();
    };
  }, [config?.biometric]);

  const onChange = async (value: string) => {
    setCode(value);
    if (value.length < 6 || busy || blocked) return;
    setBusy(true);
    setError('');
    const result = await verifyAppCode(value).catch(() => null);
    if (result?.ok) return unlockApp();
    setBusy(false);
    setCode('');
    if (!result) return setError('Không kiểm tra được mật mã. Thử lại nhé.');
    if (result.lockedUntil) {
      setNow(Date.now());
      setUntil(result.lockedUntil);
    } else setError(result.remaining ? `Mật mã không đúng. Còn ${result.remaining} lần thử.` : 'Mật mã không đúng.');
  };

  const forgot = () =>
    Alert.alert(
      'Quên mật mã ứng dụng?',
      'Bạn có thể đăng xuất để gỡ khoá. Ghi chú vẫn an toàn trên máy chủ: đăng nhập lại và nhập mã bảo mật 6 số (hoặc dùng iCloud Keychain) để mở lại. Ghi chú chưa đồng bộ trên máy này sẽ bị mất.',
      [
        { text: 'Huỷ', style: 'cancel' },
        { text: 'Đăng xuất', style: 'destructive', onPress: () => void signOut() },
      ],
    );

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: t.bg, paddingTop: insets.top + 72, paddingBottom: insets.bottom + 12, paddingHorizontal: 24 }]}>
      <View style={{ flex: 1, alignItems: 'center' }}>
        <View style={[s.badge, { backgroundColor: t.surface }]}>
          <Icon name="lock.fill" size={26} color={t.accent} />
        </View>
        <Text style={[s.title, { color: t.text }]}>Notes đã khoá</Text>
        <Text style={[s.sub, { color: t.muted }]}>Nhập mật mã ứng dụng{bio ? ` hoặc dùng ${bio.label}` : ''} để mở.</Text>
        <View style={s.code}>
          <CodeInput key={String(blocked)} value={code} onChange={(v) => void onChange(v)} secure autoFocus={!config?.biometric} disabled={busy || blocked} />
          {busy ? (
            <ActivityIndicator style={{ marginTop: 20 }} />
          ) : blocked ? (
            <View style={s.wait}>
              <Icon name="hourglass" size={22} color={t.danger} />
              <Text style={[s.waitText, { color: t.danger }]}>Nhập sai quá nhiều lần.</Text>
              <Text style={{ color: t.muted }}>Thử lại sau {countdown(until - now)}</Text>
            </View>
          ) : (
            <ErrorText>{error}</ErrorText>
          )}
        </View>
      </View>
      <View>
        {bio && (
          <Button variant="secondary" title={`Dùng ${bio.label}`} icon={<Icon name={bio.icon} size={20} color={t.text} />}
            onPress={() => void tryBiometric(bio.label)} />
        )}
        <Button variant="plain" title="Quên mật mã?" onPress={forgot} />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  badge: { width: 56, height: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginBottom: 20 },
  title: { fontSize: 26, fontWeight: '700', letterSpacing: -0.4 },
  sub: { fontSize: 15, marginTop: 6, textAlign: 'center' },
  code: { marginTop: 36, alignSelf: 'stretch' },
  wait: { alignItems: 'center', gap: 8, marginTop: 20 },
  waitText: { fontSize: 15, fontWeight: '600' },
});
