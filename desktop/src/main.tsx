import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { fetch as nativeFetch } from '@tauri-apps/plugin-http';
import { openUrl } from '@tauri-apps/plugin-opener';
import { render } from 'preact';
import { configureApi, type Session } from '../../web/src/api';
import { configurePlatform } from '../../web/src/platform';
import '../../web/src/styles.css';
import './desktop.css';
import { DesktopApp } from './DesktopApp';

const API_URL = ((import.meta.env.VITE_NOTES_API_URL as string | undefined) ?? 'https://notes.dymini.com').replace(/\/$/, '');
const FALLBACK_SESSION_KEY = 'notes.session.native-fallback';

const bytesToBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const toBytes = (value: unknown): Uint8Array => {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (Array.isArray(value)) return new Uint8Array(value);
  throw new Error('invalid_bytes');
};
const localSession = (): Session | null => {
  try {
    return JSON.parse(localStorage.getItem(FALLBACK_SESSION_KEY) ?? 'null');
  } catch {
    return null;
  }
};

type RustKeyBundle = { salt: string; authKey: string; wrappedKey: string; masterKey: number[] | ArrayBuffer | Uint8Array };
type RustPin = { authKey: string; pinKey: number[] | ArrayBuffer | Uint8Array };

async function rawCrypto(command: 'seal_bytes' | 'open_bytes', key: Uint8Array, data: Uint8Array, aad: string) {
  const result = await invoke(command, data, {
    headers: {
      'x-key': bytesToBase64(key),
      'x-aad': aad,
    },
  });
  return toBytes(result);
}

const storedSession = await invoke<Session | null>('load_session').catch(() => localSession());
let currentSession = storedSession ?? localSession();

configureApi({
  baseUrl: API_URL,
  fetcher: (url, init) => {
    // The HTTP plugin otherwise annotates Rust requests with the webview Origin. Passing an
    // explicitly empty Origin (enabled by the unsafe-headers Rust feature) makes it omit the
    // header, matching the iOS/native networking behaviour.
    const headers = new Headers(init?.headers);
    headers.set('Origin', '');
    return nativeFetch(url, { ...init, headers });
  },
  sessionStore: {
    load: () => currentSession,
    save: (session) => {
      currentSession = session;
      const persist = session ? invoke('save_session', { session }) : invoke('clear_session');
      void persist
        .then(() => localStorage.removeItem(FALLBACK_SESSION_KEY))
        .catch(() => {
          // Headless/minimal Linux systems may not run Secret Service; keep the app usable there.
          if (session) localStorage.setItem(FALLBACK_SESSION_KEY, JSON.stringify(session));
          else localStorage.removeItem(FALLBACK_SESSION_KEY);
        });
    },
  },
});

configurePlatform({
  native: true,
  openExternal: (url) => void openUrl(url).catch(() => window.open(url, '_blank', 'noopener,noreferrer')),
  saveFile: async (name, data) => {
    const path = await save({ defaultPath: name });
    if (!path) return false;
    const encodedPath = bytesToBase64(new TextEncoder().encode(path));
    await invoke('write_file', data, { headers: { 'x-path-b64': encodedPath } });
    return true;
  },
  crypto: {
    derivePin: async (pin, salt) => {
      const result = await invoke<RustPin>('derive_pin', { pin, salt });
      return { authKey: result.authKey, pinKey: toBytes(result.pinKey) };
    },
    derivePasswordKeyV1: async (password, salt) => toBytes(await invoke('derive_password_key_v1', { password, salt })),
    derivePasswordKeyV2: async (password, salt, masterKey) =>
      toBytes(await invoke('derive_password_key_v2', { password, salt, masterKey: Array.from(masterKey) })),
    createKeyBundle: async (pin, serverShare) => {
      const result = await invoke<RustKeyBundle>('create_key_bundle', { pin, serverShare });
      return { ...result, masterKey: toBytes(result.masterKey) };
    },
    unwrapMasterKey: async (pinKey, serverShare, salt, wrappedKey) =>
      toBytes(await invoke('unwrap_master_key', { pinKey: Array.from(pinKey), serverShare, salt, wrappedKey })),
    sealBytes: (key, plaintext, aad) => rawCrypto('seal_bytes', key, plaintext, aad),
    openBytes: (key, sealed, aad) => rawCrypto('open_bytes', key, sealed, aad),
  },
});

render(<DesktopApp />, document.getElementById('app')!);
