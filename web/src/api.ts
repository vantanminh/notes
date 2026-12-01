import { FolderError, folderErrorMessages } from '@shared/folders';
import type { FolderReply, FolderSnapshot } from '@shared/folders';
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    public data: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

const TOKEN_KEY = 'notes.session';
export type Session = { token: string; email: string };
export type SessionStore = { load: () => Session | null; save: (session: Session | null) => void };
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const browserSessionStore: SessionStore = {
  load: () => {
    try {
      return JSON.parse(localStorage.getItem(TOKEN_KEY) ?? 'null');
    } catch {
      return null;
    }
  },
  save: (session) => (session ? localStorage.setItem(TOKEN_KEY, JSON.stringify(session)) : localStorage.removeItem(TOKEN_KEY)),
};

let sessionStore = browserSessionStore;
let apiBase = '';
let fetcher: FetchLike = (url, init) => fetch(url, init);

/** Native shells configure their own transport and credential store before rendering. */
export function configureApi(options: { baseUrl?: string; fetcher?: FetchLike; sessionStore?: SessionStore }) {
  apiBase = options.baseUrl?.replace(/\/$/, '') ?? '';
  if (options.fetcher) fetcher = options.fetcher;
  if (options.sessionStore) sessionStore = options.sessionStore;
}

export const loadSession = (): Session | null => sessionStore.load();
export const saveSession = (s: Session | null) => sessionStore.save(s);

let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

async function request(method: string, path: string, body?: unknown, options?: RequestInit) {
  const token = loadSession()?.token;
  let res: Response;
  try {
    res = await fetcher(apiBase + path, {
      ...options,
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...options?.headers },
      body: body !== undefined ? JSON.stringify(body) : options?.body,
    });
  } catch {
    throw new ApiError(0, 'network');
  }
  if (res.status === 401 && token) onUnauthorized();
  return res;
}

async function json<T>(method: string, path: string, body?: unknown, options?: RequestInit): Promise<T> {
  const res = await request(method, path, body, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'unknown', data);
  return data as T;
}

export type Change = { id: string; version: number; deleted: boolean; data: string };

type PushResult = { seq: number; accepted: { id: string; version: number }[]; conflicts: Change[]; blocked?: string[] };
type EditLease = { expiresAt: number; releaseRequested: boolean };

export const Api = {
  acquireEdit: (id: string, holder: string) => json<EditLease & { change: Change | null }>('POST', `/sync/${id}/lease`, { action: 'acquire', holder }),
  renewEdit: (id: string, holder: string) => json<EditLease>('POST', `/sync/${id}/lease`, { action: 'renew', holder }),
  requestEditRelease: (id: string, holder: string) => json<{ requested: boolean }>('POST', `/sync/${id}/lease`, { action: 'request', holder }),
  releaseEdit: (id: string, holder: string) => json<{ ok: true }>('POST', `/sync/${id}/lease`, { action: 'release', holder }, { keepalive: true }),

  authConfig: () => json<{ turnstileSiteKey: string }>('GET', '/auth/config'),
  startEmail: (email: string, turnstile: string) => json<{ ok: true }>('POST', '/auth/email/start', { email, turnstile }),
  verifyEmail: (email: string, code: string) => json<Session>('POST', '/auth/email/verify', { email, code }),
  deviceStart: (turnstile: string) =>
    json<{ deviceCode: string; userCode: string; expiresAt: number; interval: number }>('POST', '/auth/device/start', { turnstile }),
  devicePoll: (deviceCode: string) =>
    json<{ status: 'pending' | 'expired' } | { status: 'approved'; token: string; email: string }>('POST', '/auth/device/poll', { deviceCode }),
  keyStatus: () => json<{ hasKey: true; salt: string; lockedUntil: number } | { hasKey: false; serverShare: string }>('GET', '/keys'),
  setupKey: (b: { salt: string; authKey: string; wrappedKey: string }) => json<{ ok: true }>('POST', '/keys/setup', b),
  unlockKey: (authKey: string) => json<{ wrappedKey: string; serverShare: string }>('POST', '/keys/unlock', { authKey }),
  pullFolders: (known?: FolderSnapshot) =>
    json<FolderReply>('GET', known ? `/folders?since=${known.version}&vault=${encodeURIComponent(known.vault)}` : '/folders'),
  pushFolders: (known: FolderSnapshot, data: string) =>
    json<{ version: number }>('PUT', '/folders', { vault: known.vault, base: known.version, data }),
  pull: (since: number) => json<{ cursor: number; changes: Change[]; more: boolean; reset?: boolean }>('GET', `/sync?since=${since}`),
  push: (changes: ({ id: string; base: number; holder: string } & ({ data: string } | { deleted: true }))[]) =>
    json<PushResult>('POST', '/sync', { changes }, { headers: { 'x-note-edit-leases': '1' } }),
  async uploadFile(id: string, data: Uint8Array<ArrayBuffer>) {
    const res = await request('PUT', `/files/${id}`, undefined, { body: data, headers: { 'content-type': 'application/octet-stream' } });
    if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => ({}))).error ?? 'file');
  },
  deleteFile: (id: string) => json<{ ok: true }>('DELETE', `/files/${id}`),
  async file(id: string): Promise<Uint8Array> {
    const res = await request('GET', `/files/${id}`);
    if (!res.ok) throw new ApiError(res.status, 'file');
    return new Uint8Array(await res.arrayBuffer());
  },
};

const messages: Record<string, string> = {
  quota_exceeded: 'Đã hết dung lượng lưu trữ.',
  file_too_large: 'Tệp quá lớn (tối đa 50 MB).',
  note_too_large: 'Nội dung ghi chú quá lớn để đồng bộ.',
  folders_too_large: 'Danh sách thư mục đã quá lớn để đồng bộ.',
  folder_conflict: 'Thư mục vừa thay đổi trên thiết bị khác. Hãy thử lại.',
  folder_vault_changed: folderErrorMessages.folder_vault_changed,
  network: 'Không có kết nối mạng.',
  invalid_email: 'Email không hợp lệ.',
  too_soon: 'Vui lòng đợi một chút trước khi gửi lại mã.',
  rate_limited: 'Bạn thao tác quá nhanh. Thử lại sau ít phút.',
  email_failed: 'Không gửi được email. Thử lại sau.',
  code_invalid: 'Mã không đúng.',
  too_many_codes: 'Đã gửi quá nhiều mã cho email này hôm nay. Thử lại sau 24 giờ.',
  too_many_attempts: 'Nhập sai quá nhiều lần hôm nay. Thử lại sau 24 giờ.',
  code_expired: 'Mã đã hết hạn. Hãy gửi lại mã mới.',
  wrong_pin: 'Mã bảo mật không đúng.',
  captcha_failed: 'Không xác minh được bạn không phải bot. Thử lại nhé.',
};
export const errorMessage = (e: unknown) => (e instanceof FolderError && folderErrorMessages[e.code]) || (e instanceof ApiError && messages[e.code]) || 'Đã có lỗi xảy ra. Thử lại nhé.';
