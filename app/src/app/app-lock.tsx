import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, View } from 'react-native';
import { CodeInput } from '@/components/CodeInput';
import { ErrorText, Icon, Screen, Subtitle, Title } from '@/components/ui';
import { authenticateBiometric, biometry, disableAppLock, enableAppLock, getAppLock, verifyAppCode } from '@/lib/appLock';
import { useTheme } from '@/lib/theme';

type Mode = 'create' | 'change' | 'disable';
type Step = 'current' | 'new' | 'confirm';

const askBiometric = (label: string) =>
  new Promise<boolean>((resolve) =>
    Alert.alert(`Dùng ${label}?`, `Mở khoá Notes bằng ${label} thay vì nhập mật mã mỗi lần.`, [
      { text: 'Không', style: 'cancel', onPress: () => resolve(false) },
      { text: `Dùng ${label}`, onPress: () => resolve(true) },
    ]),
  );

/** Sets, changes or removes the app passcode. Changing or removing it needs the current code first. */
export default function AppLockSetup() {
  const t = useTheme();
  const { mode = 'create' } = useLocalSearchParams<{ mode?: Mode }>();
  const [step, setStep] = useState<Step>(mode === 'create' ? 'new' : 'current');
  const [code, setCode] = useState('');
  const [first, setFirst] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const finish = async (value: string) => {
    let biometric = getAppLock().config?.biometric ?? false;
    if (mode === 'create') {
      const b = await biometry().catch(() => null);
      biometric = !!b?.available && (await askBiometric(b.label)) && (await authenticateBiometric(`Bật ${b.label} cho Notes`));
    }
    await enableAppLock(value, biometric);
    router.back();
  };

  const onChange = async (value: string) => {
    setCode(value);
    if (value.length < 6 || busy) return;
    setError('');
    if (step === 'current') {
      setBusy(true);
      const result = await verifyAppCode(value).catch(() => null);
      setBusy(false);
      setCode('');
      if (!result) return setError('Không kiểm tra được mật mã. Thử lại nhé.');
      if (!result.ok) {
        return setError(result.lockedUntil ? 'Nhập sai quá nhiều lần. Hãy thử lại sau ít phút.'
          : result.remaining ? `Mật mã không đúng. Còn ${result.remaining} lần thử.` : 'Mật mã không đúng.');
      }
      if (mode === 'disable') {
        await disableAppLock();
        return router.back();
      }
      return setStep('new');
    }
    if (step === 'new') {
      setFirst(value);
      setCode('');
      return setStep('confirm');
    }
    if (value !== first) {
      setFirst('');
      setCode('');
      setStep('new');
      return setError('Hai mật mã không khớp. Hãy nhập lại.');
    }
    setBusy(true);
    try {
      await finish(value);
    } catch {
      setBusy(false);
      setCode('');
      setError('Không lưu được mật mã. Thử lại nhé.');
    }
  };

  const heading = step === 'current' ? 'Nhập mật mã hiện tại' : step === 'new' ? (mode === 'change' ? 'Mật mã mới' : 'Tạo mật mã ứng dụng') : 'Nhập lại mật mã';
  const sub = step === 'current'
    ? mode === 'disable' ? 'Nhập mật mã ứng dụng để tắt khoá.' : 'Nhập mật mã ứng dụng để đổi sang mật mã mới.'
    : step === 'new'
      ? 'Mật mã 6 số dùng để mở Notes trên thiết bị này. Khác với mã bảo mật dùng để giải mã ghi chú.'
      : 'Nhập lại 6 số để xác nhận.';

  return (
    <Screen style={{ paddingTop: 32, paddingHorizontal: 24 }}>
      <View style={[s.badge, { backgroundColor: t.surface }]}>
        <Icon name="lock.app.dashed" size={26} color={t.accent} />
      </View>
      <Title>{heading}</Title>
      <Subtitle>{sub}</Subtitle>
      <View style={s.code}>
        <CodeInput key={step} value={code} onChange={(v) => void onChange(v)} secure disabled={busy} />
        {busy ? <ActivityIndicator style={{ marginTop: 20 }} /> : <ErrorText>{error}</ErrorText>}
      </View>
    </Screen>
  );
}

const s = StyleSheet.create({
  badge: { width: 56, height: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginBottom: 20 },
  code: { marginTop: 36 },
});
