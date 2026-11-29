export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'https://notes.dymini.com').replace(/\/$/, '');
export const GOOGLE_IOS_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? '';
export const GOOGLE_WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? '';
export const MAX_FILE_BYTES = 50 * 1024 * 1024 - 64;
