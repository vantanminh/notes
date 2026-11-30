import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { b64u, derivePasswordKeyV2, newSalt } from './crypto';
import { folders } from './folders';
import { getMasterKey } from './keyring';
import { clearNoteKeys } from './noteLock';

/**
 * App lock: a 6-digit app passcode (and optionally Face ID / Touch ID) in front of the whole app.
 * The passcode check is bound to the account master key, so it can't be brute-forced without the Keychain.
 * Everything lives in the device Keychain and is removed on sign-out.
 */
export type AppLockConfig = { salt: string; check: string; biometric: boolean; delay: number };
type Failures = { count: number; until: number };
type State = { config: AppLockConfig | null; locked: boolean; covered: boolean };

const opts: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const CONFIG = 'applock';
const FAILURES = 'applock_failures';
const FREE_ATTEMPTS = 5;
const AAD = 'app-lock-v1';

export const LOCK_DELAYS = [
  { seconds: 0, label: 'Ngay lập tức' },
  { seconds: 60, label: 'Sau 1 phút' },
  { seconds: 300, label: 'Sau 5 phút' },
  { seconds: 900, label: 'Sau 15 phút' },
];

let state: State = { config: null, locked: false, covered: false };
let failures: Failures = { count: 0, until: 0 };
let backgroundAt: number | null = null;
let paused = 0;
const listeners = new Set<() => void>();

const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
export const useAppLock = () => useSyncExternalStore(subscribe, () => state);
export const getAppLock = () => state;

const checkOf = async (code: string, salt: string) => b64u.encode(await derivePasswordKeyV2(`${AAD}:${code}`, salt, getMasterKey()));

const saveConfig = async (config: AppLockConfig | null) => {
  if (config) await SecureStore.setItemAsync(CONFIG, JSON.stringify(config), opts);
  else await SecureStore.deleteItemAsync(CONFIG, opts);
  set({ config });
};
const saveFailures = (next: Failures) => {
  failures = next;
  return SecureStore.setItemAsync(FAILURES, JSON.stringify(next), opts);
};

/** Called once the master key is available. An enabled lock starts locked (cold start). */
export async function loadAppLock() {
  const [config, saved] = await Promise.all([SecureStore.getItemAsync(CONFIG, opts), SecureStore.getItemAsync(FAILURES, opts)]);
  failures = saved ? JSON.parse(saved) : { count: 0, until: 0 };
  const parsed: AppLockConfig | null = config ? JSON.parse(config) : null;
  set({ config: parsed, locked: !!parsed, covered: false });
}

export async function resetAppLock() {
  failures = { count: 0, until: 0 };
  backgroundAt = null;
  set({ config: null, locked: false, covered: false });
  await Promise.all([SecureStore.deleteItemAsync(CONFIG, opts), SecureStore.deleteItemAsync(FAILURES, opts)]);
}

export async function enableAppLock(code: string, biometric: boolean) {
  const salt = newSalt();
  await saveConfig({ salt, check: await checkOf(code, salt), biometric, delay: state.config?.delay ?? 0 });
  await saveFailures({ count: 0, until: 0 });
}

export async function updateAppLock(patch: Partial<Pick<AppLockConfig, 'biometric' | 'delay'>>) {
  if (state.config) await saveConfig({ ...state.config, ...patch });
}

export const disableAppLock = () => resetAppLock();

/** Seconds of lockout after `count` wrong codes: 30s after the 5th, doubling up to one hour. */
const lockoutMs = (count: number) => (count < FREE_ATTEMPTS ? 0 : Math.min(3600, 30 * 2 ** (count - FREE_ATTEMPTS)) * 1000);

export type VerifyResult = { ok: true } | { ok: false; remaining: number; lockedUntil: number };
export const lockedUntil = () => (failures.until > Date.now() ? failures.until : 0);

/** Checks the app passcode. Wrong codes are counted in the Keychain, so restarting the app doesn't reset them. */
export async function verifyAppCode(code: string): Promise<VerifyResult> {
  const config = state.config;
  if (!config) return { ok: true };
  if (lockedUntil()) return { ok: false, remaining: 0, lockedUntil: failures.until };
  if ((await checkOf(code, config.salt)) === config.check) {
    await saveFailures({ count: 0, until: 0 });
    return { ok: true };
  }
  const count = failures.count + 1;
  const wait = lockoutMs(count);
  await saveFailures({ count, until: wait ? Date.now() + wait : 0 });
  return { ok: false, remaining: Math.max(0, FREE_ATTEMPTS - count), lockedUntil: wait ? failures.until : 0 };
}

export function unlockApp() {
  backgroundAt = null;
  if (failures.count) void saveFailures({ count: 0, until: 0 });
  set({ locked: false, covered: false });
}

export type Biometry = { available: boolean; label: string; icon: 'faceid' | 'touchid' };

export async function biometry(): Promise<Biometry> {
  const [hardware, enrolled, types] = await Promise.all([
    LocalAuthentication.hasHardwareAsync(),
    LocalAuthentication.isEnrolledAsync(),
    LocalAuthentication.supportedAuthenticationTypesAsync(),
  ]);
  const face = types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION);
  return { available: hardware && enrolled, label: face ? 'Face ID' : 'Touch ID', icon: face ? 'faceid' : 'touchid' };
}

/** Face ID / Touch ID only (no device passcode fallback): the fallback button goes to the app passcode instead. */
export async function authenticateBiometric(promptMessage: string) {
  paused++;
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage,
      cancelLabel: 'Huỷ',
      fallbackLabel: 'Nhập mật mã',
      disableDeviceFallback: true,
    });
    return result.success;
  } catch {
    return false;
  } finally {
    // The system prompt makes the app inactive; let that transition settle before covering again.
    setTimeout(() => paused--, 600);
  }
}

/** Pickers and system sheets can send the app to the background; don't lock the app under them. */
export async function withoutAppLock<T>(task: () => Promise<T>): Promise<T> {
  paused++;
  try {
    return await task();
  } finally {
    setTimeout(() => paused--, 600);
  }
}

const onAppState = (next: AppStateStatus) => {
  if (next === 'background' && !paused) folders.clearUnlocks();
  const config = state.config;
  if (!config) return;
  if (next === 'active') {
    const away = backgroundAt === null ? 0 : Date.now() - backgroundAt;
    const lock = backgroundAt !== null && away >= config.delay * 1000;
    backgroundAt = null;
    if (lock) clearNoteKeys();
    set({ covered: false, locked: state.locked || lock });
    return;
  }
  if (paused) return;
  // Hide note content in the app switcher, and start the auto-lock timer once the app leaves the screen.
  if (next === 'background' && backgroundAt === null) backgroundAt = Date.now();
  if (!state.covered) set({ covered: true });
};
AppState.addEventListener('change', onAppState);
