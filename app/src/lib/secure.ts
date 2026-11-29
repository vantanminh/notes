import * as SecureStore from 'expo-secure-store';
import { base64 } from './crypto';

const opts: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export type Session = { token: string; email: string };

export const Secure = {
  async getSession(): Promise<Session | null> {
    const s = await SecureStore.getItemAsync('session', opts);
    return s ? JSON.parse(s) : null;
  },
  setSession: (s: Session) => SecureStore.setItemAsync('session', JSON.stringify(s), opts),
  async getMasterKey(): Promise<Uint8Array | null> {
    const k = await SecureStore.getItemAsync('mk', opts);
    return k ? base64.decode(k) : null;
  },
  setMasterKey: (k: Uint8Array) => SecureStore.setItemAsync('mk', base64.encode(k), opts),
  async clear() {
    await Promise.all([SecureStore.deleteItemAsync('session', opts), SecureStore.deleteItemAsync('mk', opts)]);
  },
};
