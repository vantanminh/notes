import { getRandomValues } from 'expo-crypto';

// @noble/* needs WebCrypto's CSPRNG; back it with the native secure RNG.
const g = globalThis as { crypto?: { getRandomValues?: unknown } };
if (!g.crypto) g.crypto = {};
if (!g.crypto.getRandomValues) g.crypto.getRandomValues = getRandomValues;
