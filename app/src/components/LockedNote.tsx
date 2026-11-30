import { useState } from 'react';
import { KeyboardAvoidingView, StyleSheet, Text, View } from 'react-native';
import { Button, ErrorText, Icon, Input } from '@/components/ui';
import type { LockBox } from '@/lib/db';
import type { Folder } from '@/lib/folderStore';
import { requestFolderUnlock } from '@/lib/folders';
import { unlockWithPassword, type NoteKey } from '@/lib/noteLock';
import { useTheme } from '@/lib/theme';

export function LockedFolder({ folder }: { folder: Folder }) {
  const t = useTheme();
  return (
    <View style={[s.wrap, { backgroundColor: t.bg }]}>
      <View style={[s.badge, { backgroundColor: t.surface }]}>
        <Icon name="lock.fill" size={26} color={t.accent} />
      </View>
      <Text style={[s.title, { color: t.text }]}>Thư mục đã khoá</Text>
      <View style={s.form}>
        <Button title="Mở khoá" onPress={() => void requestFolderUnlock(folder)} />
      </View>
    </View>
  );
}

export function LockedNote({ noteId, box, onUnlocked }: { noteId: string; box: LockBox; onUnlocked: (u: { body: string; nk: NoteKey }) => void }) {
  const t = useTheme();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      onUnlocked(await unlockWithPassword(noteId, password, box));
    } catch {
      setError('Mật khẩu không đúng.');
      setPassword('');
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={[s.wrap, { backgroundColor: t.bg }]}>
      <View style={[s.badge, { backgroundColor: t.surface }]}>
        <Icon name="lock.fill" size={26} color={t.accent} />
      </View>
      <Text numberOfLines={2} style={[s.title, { color: t.text }]}>
        {box.title || 'Ghi chú đã khoá'}
      </Text>
      <Text style={[s.sub, { color: t.muted }]}>Nhập mật khẩu để xem ghi chú này.</Text>
      <View style={s.form}>
        <Input
          value={password}
          onChangeText={setPassword}
          placeholder="Mật khẩu"
          secureTextEntry
          autoFocus
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={() => password && void submit()}
        />
        <Button title="Mở khoá" onPress={submit} disabled={!password} loading={busy} />
        <ErrorText>{error}</ErrorText>
      </View>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, paddingBottom: 80 },
  badge: { width: 56, height: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  title: { fontSize: 20, fontWeight: '700', textAlign: 'center' },
  sub: { fontSize: 15, marginTop: 6, textAlign: 'center' },
  form: { alignSelf: 'stretch', gap: 12, marginTop: 28 },
});
