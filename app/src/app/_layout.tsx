import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, useColorScheme, View } from 'react-native';
import { AppLockGate } from '@/components/AppLockScreen';
import { AuthProvider, useAuth } from '@/lib/auth';
import { useTheme } from '@/lib/theme';

function RootStack() {
  const { status } = useAuth();
  const t = useTheme();
  if (status === 'loading')
    return (
      <View style={{ flex: 1, backgroundColor: t.bg, justifyContent: 'center' }}>
        <ActivityIndicator />
      </View>
    );
  // Where a blocked route sends the user; without it the router falls back to the first available route (/code).
  const home = status === 'signedOut' ? '/login' : status === 'locked' ? '/pin' : '/';
  return (
    <Stack
      screenOptions={{
        headerShadowVisible: false,
        headerTintColor: t.accent,
        headerTitleStyle: { color: t.text },
        headerLargeTitleStyle: { color: t.text },
        contentStyle: { backgroundColor: t.bg },
      }}
    >
      <Stack.Protected guard={status === 'signedOut'} redirectTo={home}>
        <Stack.Screen name="login" options={{ headerShown: false }} />
        <Stack.Screen name="code" options={{ title: '', headerBackTitle: 'Quay lại', headerTransparent: true }} />
      </Stack.Protected>
      <Stack.Protected guard={status === 'locked'} redirectTo={home}>
        <Stack.Screen name="pin" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={status === 'ready'} redirectTo={home}>
        <Stack.Screen name="index" options={{ title: 'Notes', headerLargeTitle: true, headerLargeTitleShadowVisible: false }} />
        {/* Opaque header: the editor (a WebView) can't inset itself under a translucent Liquid Glass bar. */}
        <Stack.Screen
          name="note/[id]"
          options={{ title: '', headerBackTitle: 'Notes', headerTransparent: false, headerStyle: { backgroundColor: t.bg } }}
        />
        <Stack.Screen name="settings" options={{ title: 'Cài đặt', presentation: 'modal' }} />
        <Stack.Screen name="web-login" options={{ title: 'Đăng nhập trên web', presentation: 'modal' }} />
        <Stack.Screen name="app-lock" options={{ title: 'Khoá ứng dụng', presentation: 'modal' }} />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  const scheme = useColorScheme();
  return (
    <ThemeProvider value={scheme === 'dark' ? DarkTheme : DefaultTheme}>
      <AuthProvider>
        <RootStack />
        <AppLockGate />
      </AuthProvider>
      <StatusBar style="auto" />
    </ThemeProvider>
  );
}
