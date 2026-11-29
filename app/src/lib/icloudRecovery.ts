import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import { Api, ApiError, getToken } from './api';
import { API_URL } from './config';
import { base64, derivePin, hashText, unwrapMasterKey } from './crypto';
import { getMasterKey } from './keyring';

type NativeRecovery = {
  getKey(vault: string): Promise<string | null>;
  saveKey(vault: string, key: string): Promise<void>;
  removeKey(vault: string): Promise<void>;
};

const native = Platform.OS === 'ios' ? requireOptionalNativeModule<NativeRecovery>('ICloudRecovery') : null;
export const supportsICloudRecovery = !!native;

// The Worker returns the salt for the signed-in account. A vault reset generates a new salt.
const vaultName = (salt: string) => hashText(JSON.stringify([API_URL, salt]));

async function currentVault(expectedSalt?: string) {
  const token = getToken();
  if (!token) throw new ApiError(401, 'unauthorized');
  const status = await Api.keyStatus();
  if (getToken() !== token || !status.hasKey || (expectedSalt !== undefined && status.salt !== expectedSalt)) {
    throw new ApiError(409, 'recovery_vault_changed');
  }
  return { name: vaultName(status.salt), salt: status.salt, token };
}

export async function hasICloudRecoveryKey() {
  if (!native) return false;
  const { name } = await currentVault();
  return (await native.getKey(name)) !== null;
}

export async function saveICloudRecoveryKey(pin: string) {
  if (!native) return;
  const { salt, name, token } = await currentVault();
  const { authKey, pinKey } = await derivePin(pin, salt);
  if (getToken() !== token) throw new ApiError(409, 'recovery_vault_changed');
  const { wrappedKey, serverShare } = await Api.unlockKey(authKey);

  // Verify the current PIN and key before enrolling, including devices with legacy local keys.
  const verified = base64.encode(unwrapMasterKey(pinKey, serverShare, salt, wrappedKey));
  if (getToken() !== token || verified !== base64.encode(getMasterKey())) {
    throw new ApiError(409, 'recovery_vault_changed');
  }
  await native.saveKey(name, verified);
}

export async function restoreICloudRecoveryKey(expectedSalt: string) {
  if (!native) return null;
  const { name, token } = await currentVault(expectedSalt);
  const encoded = await native.getKey(name);
  if (getToken() !== token) throw new ApiError(409, 'recovery_vault_changed');
  if (encoded === null) return null;
  const key = base64.decode(encoded);
  if (key.length !== 32) throw new ApiError(409, 'recovery_invalid_key');
  return key;
}

export async function removeICloudRecoveryKey() {
  if (!native) return;
  const { name } = await currentVault();
  await native.removeKey(name);
}

/** Called after a successful reset. Other devices can no longer use the previous vault's salt. */
export async function removePreviousICloudRecoveryKey(salt: string) {
  await native?.removeKey(vaultName(salt));
}
