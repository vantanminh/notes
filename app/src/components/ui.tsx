import { SymbolView, type SFSymbol } from 'expo-symbols';
import { forwardRef, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type TextInputInstance, type TextInputProps, type ViewStyle } from 'react-native';
import { useTheme } from '@/lib/theme';

export function Screen({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const t = useTheme();
  return <View style={[{ flex: 1, backgroundColor: t.bg }, style]}>{children}</View>;
}

export function Title({ children }: { children: ReactNode }) {
  const t = useTheme();
  return <Text style={[s.title, { color: t.text }]}>{children}</Text>;
}

export function Subtitle({ children }: { children: ReactNode }) {
  const t = useTheme();
  return <Text style={[s.subtitle, { color: t.muted }]}>{children}</Text>;
}

export function Button({
  title,
  onPress,
  variant = 'primary',
  loading,
  disabled,
  icon,
}: {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'plain' | 'danger';
  loading?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
}) {
  const t = useTheme();
  const bg = variant === 'primary' ? t.text : variant === 'secondary' ? t.surface : 'transparent';
  const fg = variant === 'primary' ? t.bg : variant === 'danger' ? t.danger : variant === 'plain' ? t.muted : t.text;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [s.button, { backgroundColor: bg, opacity: disabled ? 0.4 : pressed ? 0.7 : 1 }, variant === 'plain' && s.plain]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <View style={s.row}>
          {icon}
          <Text style={[s.buttonText, { color: fg }, variant === 'plain' && s.plainText]}>{title}</Text>
        </View>
      )}
    </Pressable>
  );
}

export const Input = forwardRef<TextInputInstance, TextInputProps>(function Input(props, ref) {
  const t = useTheme();
  return (
    <TextInput
      ref={ref}
      placeholderTextColor={t.muted}
      {...props}
      style={[s.input, { backgroundColor: t.surface, color: t.text }, props.style]}
    />
  );
});

export function Icon({ name, size = 22, color }: { name: SFSymbol; size?: number; color?: string }) {
  const t = useTheme();
  return <SymbolView name={name} size={size} tintColor={color ?? t.text} />;
}

export function IconButton({ name, onPress, color, size = 22, active }: { name: SFSymbol; onPress: () => void; color?: string; size?: number; active?: boolean }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} hitSlop={8} style={({ pressed }) => [s.iconBtn, active && { backgroundColor: t.surface }, { opacity: pressed ? 0.5 : 1 }]}>
      <Icon name={name} size={size} color={color ?? (active ? t.accent : t.text)} />
    </Pressable>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  const t = useTheme();
  if (!children) return null;
  return <Text style={[s.error, { color: t.danger }]}>{children}</Text>;
}

const s = StyleSheet.create({
  title: { fontSize: 30, fontWeight: '700', letterSpacing: -0.5 },
  subtitle: { fontSize: 16, lineHeight: 22, marginTop: 8 },
  button: { height: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  plain: { height: 44 },
  buttonText: { fontSize: 17, fontWeight: '600' },
  plainText: { fontSize: 15, fontWeight: '500' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  input: { height: 52, borderRadius: 14, paddingHorizontal: 16, fontSize: 17 },
  iconBtn: { width: 40, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  error: { fontSize: 14, marginTop: 12, textAlign: 'center' },
});
