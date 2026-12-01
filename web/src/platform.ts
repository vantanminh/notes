export type PinDerivation = { authKey: string; pinKey: Uint8Array };
export type KeyBundle = { salt: string; authKey: string; wrappedKey: string; masterKey: Uint8Array };

export type CryptoHooks = {
  derivePin?: (pin: string, salt: string) => Promise<PinDerivation>;
  derivePasswordKeyV1?: (password: string, salt: string) => Promise<Uint8Array>;
  derivePasswordKeyV2?: (password: string, salt: string, masterKey: Uint8Array) => Promise<Uint8Array>;
  createKeyBundle?: (pin: string, serverShare: string) => Promise<KeyBundle>;
  unwrapMasterKey?: (pinKey: Uint8Array, serverShare: string, salt: string, wrappedKey: string) => Promise<Uint8Array>;
  sealBytes?: (key: Uint8Array, plaintext: Uint8Array, aad: string) => Promise<Uint8Array>;
  openBytes?: (key: Uint8Array, sealed: Uint8Array, aad: string) => Promise<Uint8Array>;
};

type Hooks = {
  native: boolean;
  crypto: CryptoHooks;
  openExternal?: (url: string) => void;
  saveFile?: (name: string, data: Uint8Array, mime: string) => Promise<boolean>;
};

let hooks: Hooks = { native: false, crypto: {} };

/** Desktop startup injects native implementations here; the browser keeps the small JavaScript fallbacks. */
export function configurePlatform(next: Omit<Hooks, 'crypto'> & { crypto?: CryptoHooks }) {
  hooks = { ...next, crypto: next.crypto ?? {} };
}

export const isNativeClient = () => hooks.native;
export const nativeCrypto = () => hooks.crypto;

export function openExternal(url: string) {
  if (hooks.openExternal) hooks.openExternal(url);
  else window.open(url, '_blank', 'noopener,noreferrer');
}

/** Saves a decrypted attachment. Returning false means the user cancelled the picker. */
export async function saveFile(name: string, data: Uint8Array, mime: string): Promise<boolean> {
  if (hooks.saveFile) return hooks.saveFile(name, data, mime);
  const url = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return true;
}
