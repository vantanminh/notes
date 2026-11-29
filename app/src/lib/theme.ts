import { useColorScheme } from 'react-native';

const light = {
  bg: '#FFFFFF',
  surface: '#F4F4F5',
  text: '#111111',
  muted: '#8A8A8E',
  border: '#E5E5EA',
  accent: '#E8A33D',
  onAccent: '#FFFFFF',
  danger: '#FF3B30',
};

const dark: typeof light = {
  bg: '#000000',
  surface: '#1C1C1E',
  text: '#F5F5F7',
  muted: '#8E8E93',
  border: '#2C2C2E',
  accent: '#F0B35A',
  onAccent: '#1A1A1A',
  danger: '#FF453A',
};

export type Theme = typeof light;
export const useTheme = () => (useColorScheme() === 'dark' ? dark : light);
