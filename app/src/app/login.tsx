import { isRunningInExpoGo } from 'expo';
import { router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, ErrorText, Icon, Input, Screen, Subtitle, Title } from '@/components/ui';
import { Api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { GOOGLE_IOS_CLIENT_ID, GOOGLE_WEB_CLIENT_ID } from '@/lib/config';
import { errorMessage } from '@/lib/errors';
import { useTheme } from '@/lib/theme';

// Google Sign-In is native code that Expo Go doesn't ship: hide it there and load it lazily elsewhere.
const googleEnabled = !!GOOGLE_IOS_CLIENT_ID && !isRunningInExpoGo();

async function googleIdToken() {
  const { GoogleSignin, isSuccessResponse } = await import('@react-native-google-signin/google-signin');
  GoogleSignin.configure({ iosClientId: GOOGLE_IOS_CLIENT_ID, webClientId: GOOGLE_WEB_CLIENT_ID || undefined });
  const res = await GoogleSignin.signIn();
  return isSuccessResponse(res) ? res.data.idToken : null;
}

export default function Login() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState<'email' | 'google' | null>(null);
  const [error, setError] = useState('');
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  const continueEmail = async () => {
    setBusy('email');
    setError('');
    try {
      const e = email.trim().toLowerCase();
      await Api.startEmail(e);
      router.push({ pathname: '/code', params: { email: e } });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const continueGoogle = async () => {
    setBusy('google');
    setError('');
    try {
      const idToken = await googleIdToken();
      if (!idToken) return;
      const s = await Api.google(idToken);
      await signIn(s);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen>
      <KeyboardAvoidingView behavior="padding" style={[s.wrap, { paddingTop: insets.top + 48, paddingBottom: insets.bottom + 16 }]}>
        <View style={s.top}>
          <View style={[s.logo, { backgroundColor: t.accent }]}>
            <Icon name="note.text" size={34} color={t.onAccent} />
          </View>
          <Title>Notes</Title>
          <Subtitle>Ghi chú đơn giản, riêng tư.{'\n'}Đăng nhập hoặc tạo tài khoản bằng email.</Subtitle>
        </View>

        <View style={s.form}>
          <Input
            value={email}
            onChangeText={setEmail}
            placeholder="email@example.com"
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            textContentType="emailAddress"
            returnKeyType="go"
            onSubmitEditing={() => valid && continueEmail()}
          />
          <Button title="Tiếp tục" onPress={continueEmail} disabled={!valid} loading={busy === 'email'} />
          {googleEnabled && (
            <>
              <View style={s.divider}>
                <View style={[s.line, { backgroundColor: t.border }]} />
                <Text style={{ color: t.muted }}>hoặc</Text>
                <View style={[s.line, { backgroundColor: t.border }]} />
              </View>
              <Button
                title="Tiếp tục với Google"
                variant="secondary"
                onPress={continueGoogle}
                loading={busy === 'google'}
                icon={<Text style={[s.g, { color: t.text }]}>G</Text>}
              />
            </>
          )}
          <ErrorText>{error}</ErrorText>
        </View>

        <Text style={[s.footer, { color: t.muted }]}>Không cần mật khẩu. Ghi chú được mã hoá đầu cuối.</Text>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, paddingHorizontal: 24, justifyContent: 'space-between' },
  top: { alignItems: 'flex-start' },
  logo: { width: 64, height: 64, borderRadius: 18, alignItems: 'center', justifyContent: 'center', marginBottom: 20 },
  form: { gap: 12 },
  divider: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 4 },
  line: { flex: 1, height: StyleSheet.hairlineWidth },
  g: { fontSize: 18, fontWeight: '700' },
  footer: { fontSize: 13, textAlign: 'center' },
});
