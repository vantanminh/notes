import { Redirect, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CodeInput } from '@/components/CodeInput';
import { Button, ErrorText, Screen, Subtitle, Title } from '@/components/ui';
import { Api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/errors';

const RESEND_S = 45;

export default function Code() {
  const { email } = useLocalSearchParams<{ email: string }>();
  const insets = useSafeAreaInsets();
  const { signIn } = useAuth();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [wait, setWait] = useState(RESEND_S);

  useEffect(() => {
    const t = setInterval(() => setWait((w) => Math.max(0, w - 1)), 1000);
    return () => clearInterval(t);
  }, []);

  const submit = async (value: string) => {
    setBusy(true);
    setError('');
    try {
      await signIn(await Api.verifyEmail(email, value));
    } catch (e) {
      setError(errorMessage(e));
      setCode('');
      setBusy(false);
    }
  };

  const onChange = (v: string) => {
    setCode(v);
    if (v.length === 6) void submit(v);
  };

  const resend = async () => {
    setError('');
    try {
      await Api.startEmail(email);
      setWait(RESEND_S);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  if (!email) return <Redirect href="/login" />;

  return (
    <Screen style={{ paddingTop: insets.top + 72, paddingHorizontal: 24 }}>
      <Title>Nhập mã</Title>
      <Subtitle>Mã 6 số đã được gửi tới {email}</Subtitle>
      <View style={s.code}>
        <CodeInput value={code} onChange={onChange} disabled={busy} oneTimeCode />
        {busy ? <ActivityIndicator style={{ marginTop: 20 }} /> : <ErrorText>{error}</ErrorText>}
      </View>
      <Button variant="plain" title={wait ? `Gửi lại mã sau ${wait}s` : 'Gửi lại mã'} disabled={!!wait} onPress={resend} />
    </Screen>
  );
}

const s = StyleSheet.create({ code: { marginTop: 36, marginBottom: 16 } });
