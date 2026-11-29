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

export const loadSession = (): Session | null => {
  try {
    return JSON.parse(localStorage.getItem(TOKEN_KEY) ?? 'null');
  } catch {
    return null;
  }
};
export const saveSession = (s: Session | null) => (s ? localStorage.setItem(TOKEN_KEY, JSON.stringify(s)) : localStorage.removeItem(TOKEN_KEY));

let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

async function request(method: string, path: string, body?: unknown) {
  const token = loadSession()?.token;
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'network');
  }
  if (res.status === 401 && token) onUnauthorized();
  return res;
}

async function json<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await request(method, path, body);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'unknown', data);
  return data as T;
}

export type Change = { id: string; version: number; deleted: boolean; data: string };

export const Api = {
  startEmail: (email: string) => json<{ ok: true }>('POST', '/auth/email/start', { email }),
  verifyEmail: (email: string, code: string) => json<Session>('POST', '/auth/email/verify', { email, code }),
  deviceStart: () => json<{ deviceCode: string; userCode: string; expiresAt: number; interval: number }>('POST', '/auth/device/start'),
  devicePoll: (deviceCode: string) =>
    json<{ status: 'pending' | 'expired' } | { status: 'approved'; token: string; email: string }>('POST', '/auth/device/poll', { deviceCode }),
  keyStatus: () => json<{ hasKey: true; salt: string; lockedUntil: number } | { hasKey: false }>('GET', '/keys'),
  unlockKey: (authKey: string) => json<{ wrappedKey: string; serverShare: string }>('POST', '/keys/unlock', { authKey }),
  pull: (since: number) => json<{ cursor: number; changes: Change[]; more: boolean; reset?: boolean }>('GET', `/sync?since=${since}`),
  async file(id: string): Promise<Uint8Array> {
    const res = await request('GET', `/files/${id}`);
    if (!res.ok) throw new ApiError(res.status, 'file');
    return new Uint8Array(await res.arrayBuffer());
  },
};

const messages: Record<string, string> = {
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
};
export const errorMessage = (e: unknown) => (e instanceof ApiError && messages[e.code]) || 'Đã có lỗi xảy ra. Thử lại nhé.';
