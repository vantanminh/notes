import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Button, ErrorText, Icon } from '@/components/ui';
import { Api } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { useTheme } from '@/lib/theme';

const format = (raw: string) => {
  const c = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
};

/** Approves a browser sign-in: the web page shows a code, the user types it here (like signing in to YouTube on a TV). */
export default function WebLogin() {
  const t = useTheme();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const complete = code.replace('-', '').length === 8;

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const { client } = await Api.deviceLookup(code);
      Alert.alert('Cho phép đăng nhập?', `${client}\n\nChỉ xác nhận nếu chính bạn đang đăng nhập trên trình duyệt này.`, [
        { text: 'Huỷ', style: 'cancel', onPress: () => setBusy(false) },
        {
          text: 'Cho phép',
          onPress: async () => {
            try {
              await Api.deviceApprove(code);
              Alert.alert('Đã đăng nhập', 'Hãy nhập mã bảo mật 6 số trên trình duyệt để giải mã ghi chú.', [{ text: 'OK', onPress: () => router.back() }]);
            } catch (e) {
              setError(errorMessage(e));
              setBusy(false);
            }
          },
        },
      ]);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={s.wrap} keyboardShouldPersistTaps="handled">
      <View style={[s.badge, { backgroundColor: t.surface }]}>
        <Icon name="desktopcomputer" size={26} color={t.accent} />
      </View>
      <Text style={[s.text, { color: t.muted }]}>
        Mở trang Notes trên máy tính, chọn <Text style={{ color: t.text, fontWeight: '600' }}>Dùng điện thoại</Text> rồi nhập mã hiển thị ở đó.
      </Text>
      <TextInput
        value={code}
        onChangeText={(v) => setCode(format(v))}
        placeholder="XXXX-XXXX"
        placeholderTextColor={t.muted}
        autoCapitalize="characters"
        autoCorrect={false}
        autoFocus
        maxLength={9}
        returnKeyType="go"
        onSubmitEditing={() => complete && void submit()}
        style={[s.input, { backgroundColor: t.surface, color: t.text }]}
      />
      <Button title="Tiếp tục" onPress={submit} disabled={!complete} loading={busy} />
      <ErrorText>{error}</ErrorText>
      <Text style={[s.hint, { color: t.muted }]}>Trình duyệt vẫn cần mã bảo mật 6 số để giải mã. Máy chủ không bao giờ thấy nội dung ghi chú.</Text>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  wrap: { padding: 24, gap: 16 },
  badge: { width: 56, height: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  text: { fontSize: 16, lineHeight: 22 },
  input: { height: 64, borderRadius: 14, fontSize: 30, fontWeight: '600', letterSpacing: 6, textAlign: 'center', fontVariant: ['tabular-nums'] },
  hint: { fontSize: 13, lineHeight: 18, textAlign: 'center' },
});
