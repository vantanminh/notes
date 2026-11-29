import { Alert } from 'react-native';

/** Secure text prompt (iOS). Resolves null when cancelled. */
export const promptText = (title: string, message?: string) =>
  new Promise<string | null>((resolve) =>
    Alert.prompt(
      title,
      message,
      [
        { text: 'Huỷ', style: 'cancel', onPress: () => resolve(null) },
        { text: 'OK', onPress: (v?: string) => resolve(v ?? '') },
      ],
      'secure-text',
    ),
  );
