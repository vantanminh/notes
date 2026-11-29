import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { bytesToUtf8, utf8ToBytes } from '@noble/ciphers/utils.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { scryptAsync } from '@noble/hashes/scrypt.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, randomBytes } from '@noble/hashes/utils.js';
import { base64, base64urlnopad } from '@scure/base';

export { base64 };
export const b64u = base64urlnopad;

const SCRYPT = { N: 2 ** 14, r: 8, p: 1, dkLen: 64 };
const NONCE = 24;

export const randomKey = () => randomBytes(32);

export function seal(key: Uint8Array, plaintext: Uint8Array, aad: string): Uint8Array {
  const nonce = randomBytes(NONCE);
  return concatBytes(nonce, xchacha20poly1305(key, nonce, utf8ToBytes(aad)).encrypt(plaintext));
}

export function open(key: Uint8Array, sealed: Uint8Array, aad: string): Uint8Array {
  return xchacha20poly1305(key, sealed.subarray(0, NONCE), utf8ToBytes(aad)).decrypt(sealed.subarray(NONCE));
}

export const sealJSON = (key: Uint8Array, value: unknown, aad: string) =>
  base64.encode(seal(key, utf8ToBytes(JSON.stringify(value)), aad));

export const openJSON = <T>(key: Uint8Array, data: string, aad: string): T =>
  JSON.parse(bytesToUtf8(open(key, base64.decode(data), aad)));

export const hashText = (s: string) => b64u.encode(sha256(utf8ToBytes(s))).slice(0, 22);

/**
 * PIN -> (authKey, pinKey). authKey proves knowledge of the PIN to the server;
 * pinKey never leaves the device and is combined with the server share to wrap the master key.
 */
export async function derivePin(pin: string, salt: string) {
  const d = await scryptAsync(utf8ToBytes(pin), b64u.decode(salt), SCRYPT);
  return { authKey: b64u.encode(d.subarray(0, 32)), pinKey: d.slice(32) };
}

/** v1 note-lock key: scrypt only (slow on Hermes). Kept to open notes locked by older versions. */
export async function derivePasswordKeyV1(password: string, salt: string) {
  return (await scryptAsync(utf8ToBytes(password), b64u.decode(salt), { ...SCRYPT, dkLen: 32 })).slice();
}

/**
 * v2 note-lock key: a light scrypt (≈8x cheaper than v1) bound to the account master key with HKDF.
 * Brute-forcing a note password therefore also requires the master key, which only exists in the
 * device Keychain, so the scrypt cost can be low enough to unlock instantly on a phone.
 */
export async function derivePasswordKeyV2(password: string, salt: string, masterKey: Uint8Array) {
  const stretched = await scryptAsync(utf8ToBytes(password), b64u.decode(salt), { N: 2 ** 11, r: 8, p: 1, dkLen: 32 });
  return hkdf(sha256, concatBytes(stretched, masterKey), b64u.decode(salt), utf8ToBytes('note-lock-v2'), 32);
}

export const newSalt = () => b64u.encode(randomBytes(16));

const wrapKeyOf = (pinKey: Uint8Array, serverShare: string, salt: string) =>
  hkdf(sha256, concatBytes(pinKey, b64u.decode(serverShare)), b64u.decode(salt), utf8ToBytes('notes-wrap-v1'), 32);

export async function createKeyBundle(pin: string, serverShare: string) {
  const salt = b64u.encode(randomBytes(16));
  const { authKey, pinKey } = await derivePin(pin, salt);
  const masterKey = randomKey();
  const wrappedKey = base64.encode(seal(wrapKeyOf(pinKey, serverShare, salt), masterKey, 'mk:v1'));
  return { salt, authKey, wrappedKey, masterKey };
}

export const unwrapMasterKey = (pinKey: Uint8Array, serverShare: string, salt: string, wrappedKey: string) =>
  open(wrapKeyOf(pinKey, serverShare, salt), base64.decode(wrappedKey), 'mk:v1');
