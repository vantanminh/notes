import { useEffect, useRef } from 'react';
import type { TextInputInstance } from 'react-native';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useTheme } from '@/lib/theme';

/** 6 boxes backed by one hidden input (supports iOS one-time-code autofill). */
export function CodeInput({
  value,
  onChange,
  secure,
  autoFocus = true,
  disabled,
  oneTimeCode,
}: {
  value: string;
  onChange: (v: string) => void;
  secure?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
  oneTimeCode?: boolean;
}) {
  const t = useTheme();
  const ref = useRef<TextInputInstance>(null);
  useEffect(() => {
    if (!disabled && autoFocus) setTimeout(() => ref.current?.focus(), 150);
  }, [disabled, autoFocus]);

  return (
    <Pressable onPress={() => ref.current?.focus()} style={s.row}>
      {Array.from({ length: 6 }, (_, i) => {
        const ch = value[i];
        const focused = i === value.length || (i === 5 && value.length === 6);
        return (
          <View key={i} style={[s.box, { backgroundColor: t.surface, borderColor: focused && !disabled ? t.accent : 'transparent' }]}>
            <Text style={[s.char, { color: t.text }]}>{ch ? (secure ? '●' : ch) : ''}</Text>
          </View>
        );
      })}
      <TextInput
        ref={ref}
        value={value}
        onChangeText={(v) => onChange(v.replace(/\D/g, '').slice(0, 6))}
        keyboardType="number-pad"
        textContentType={oneTimeCode ? 'oneTimeCode' : 'none'}
        autoComplete={oneTimeCode ? 'one-time-code' : 'off'}
        maxLength={6}
        editable={!disabled}
        caretHidden
        style={s.hidden}
      />
    </Pressable>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', gap: 10, justifyContent: 'center' },
  box: { width: 48, height: 58, borderRadius: 12, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  char: { fontSize: 24, fontWeight: '600' },
  hidden: { position: 'absolute', opacity: 0, width: 1, height: 1 },
});
