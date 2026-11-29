import { Alert } from 'react-native';

/** Text prompt (iOS). Resolves null when cancelled. */
export const promptText = (title: string, message?: string, defaultValue?: string, type: 'secure-text' | 'plain-text' = 'secure-text') =>
  new Promise<string | null>((resolve) =>
    Alert.prompt(
      title,
      message,
      [
        { text: 'Huỷ', style: 'cancel', onPress: () => resolve(null) },
        { text: 'OK', onPress: (v?: string) => resolve(v ?? '') },
      ],
      type,
      defaultValue,
    ),
  );
