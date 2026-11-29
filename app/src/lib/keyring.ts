let masterKey: Uint8Array | null = null;

export const setMasterKey = (k: Uint8Array | null) => (masterKey = k);
export function getMasterKey(): Uint8Array {
  if (!masterKey) throw new Error('locked');
  return masterKey;
}
export const hasMasterKey = () => !!masterKey;
