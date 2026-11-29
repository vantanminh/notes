import type { FolderReply, FolderSnapshot } from './folderStore';
import { API_URL } from './config';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    public data: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

let token: string | null = null;
let onUnauthorized: (() => void) | null = null;

export const setToken = (t: string | null) => (token = t);
export const getToken = () => token;
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);
export const authHeaders = (): Record<string, string> => (token ? { authorization: `Bearer ${token}` } : {});
export const fileUrl = (id: string) => `${API_URL}/files/${id}`;

export async function api<T>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
  let res: Response;
  try {
    res = await fetch(API_URL + path, {
      method,
      headers: { ...headers, ...authHeaders(), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'network');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token) onUnauthorized?.();
    throw new ApiError(res.status, data.error ?? 'unknown', data);
  }
  return data as T;
}

export type Change = { id: string; version: number; deleted: boolean; data: string };

type PushResult = { seq: number; accepted: { id: string; version: number }[]; conflicts: Change[]; blocked?: string[] };
type EditLease = { expiresAt: number; releaseRequested: boolean };

export const Api = {
  acquireEdit: (id: string, holder: string) => api<EditLease & { change: Change | null }>('POST', `/sync/${id}/lease`, { action: 'acquire', holder }),
  renewEdit: (id: string, holder: string) => api<EditLease>('POST', `/sync/${id}/lease`, { action: 'renew', holder }),
  requestEditRelease: (id: string, holder: string) => api<{ requested: boolean }>('POST', `/sync/${id}/lease`, { action: 'request', holder }),
  releaseEdit: (id: string, holder: string) => api<{ ok: true }>('POST', `/sync/${id}/lease`, { action: 'release', holder }),

  startEmail: (email: string) => api<{ ok: true }>('POST', '/auth/email/start', { email }),
  verifyEmail: (email: string, code: string) => api<{ token: string; email: string }>('POST', '/auth/email/verify', { email, code }),
  google: (idToken: string) => api<{ token: string; email: string }>('POST', '/auth/google', { idToken }),
  me: () => api<{ email: string; storageUsed: number; storageLimit: number }>('GET', '/me'),
  keyStatus: () => api<{ hasKey: true; salt: string; lockedUntil: number } | { hasKey: false; serverShare: string }>('GET', '/keys'),
  setupKey: (b: { salt: string; authKey: string; wrappedKey: string }) => api<{ ok: true }>('POST', '/keys/setup', b),
  unlockKey: (authKey: string) => api<{ wrappedKey: string; serverShare: string }>('POST', '/keys/unlock', { authKey }),
  resetKey: () => api<{ ok: true }>('POST', '/keys/reset', { confirm: 'DELETE' }),
  pullFolders: (known?: FolderSnapshot) =>
    api<FolderReply>('GET', known ? `/folders?since=${known.version}&vault=${encodeURIComponent(known.vault)}` : '/folders'),
  pushFolders: (known: FolderSnapshot, data: string) =>
    api<{ version: number }>('PUT', '/folders', { vault: known.vault, base: known.version, data }),
  pull: (since: number) => api<{ cursor: number; changes: Change[]; more: boolean; reset?: boolean }>('GET', `/sync?since=${since}`),
  push: (changes: { id: string; base: number; deleted?: boolean; data?: string; holder?: string }[]) =>
    api<PushResult>('POST', '/sync', { changes }, { 'x-note-edit-leases': '1' }),
  deviceLookup: (userCode: string) => api<{ client: string }>('POST', '/device/lookup', { userCode }),
  deviceApprove: (userCode: string) => api<{ ok: true }>('POST', '/device/approve', { userCode }),
  deleteFile: (id: string) => api<{ ok: true }>('DELETE', `/files/${id}`),
};
