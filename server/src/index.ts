import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { createRemoteJWKSet, jwtVerify } from 'jose';

type AppEnv = { Bindings: Env; Variables: { userId: string } };
type Ctx = Context<AppEnv>;

const SESSION_TTL = 180 * 24 * 3600;
const CODE_TTL = 10 * 60 * 1000;
const CODE_RESEND = 45 * 1000;
const MAX_CODE_ATTEMPTS = 5;
// Daily per-email budgets: without them an attacker could request fresh codes forever and keep guessing.
const DAY = 24 * 3600 * 1000;
const MAX_CODE_SENDS_PER_DAY = 10;
const MAX_CODE_ATTEMPTS_PER_DAY = 20;
const FREE_KEY_FAILS = 5;
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_NOTE_BYTES = 512 * 1024;
// Keeps a push (N upserts + seq bump + conflict read) under the D1 per-invocation query limit of the Free plan.
const MAX_PUSH = 40;
const PULL_PAGE = 500;
const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const DEVICE_TTL = 10 * 60 * 1000;
const DEVICE_POLL_S = 3;
// No 0/O/1/I so the code is easy to read off a screen and type on a phone.
const USER_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const googleJwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const enc = new TextEncoder();

const b64url = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

const hmacKey = (secret: string, usage: ("sign" | "verify")[]) =>
  crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, usage);
const hmac = async (secret: string, msg: string) =>
  b64url(await crypto.subtle.sign('HMAC', await hmacKey(secret, ['sign']), enc.encode(msg)));
const sha256 = async (msg: string) => b64url(await crypto.subtle.digest('SHA-256', enc.encode(msg)));

async function safeEqual(a: string, b: string) {
  const [ha, hb] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  return crypto.subtle.timingSafeEqual(ha, hb);
}

const fail = (status: 400 | 401 | 403 | 404 | 409 | 413 | 423 | 429 | 502, error: string, extra?: object): never => {
  throw new HTTPException(status, { res: Response.json({ error, ...extra }, { status }) });
};

async function body<T>(c: Ctx): Promise<T> {
  try {
    return await c.req.json<T>();
  } catch {
    return fail(400, 'invalid_json');
  }
}

async function issueSession(env: Env, userId: string) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL;
  const payload = `${userId}.${exp}`;
  return `v1.${payload}.${await hmac(env.AUTH_SECRET, payload)}`;
}

async function verifySession(env: Env, token: string): Promise<string | null> {
  const [v, userId, exp, sig] = token.split('.');
  if (v !== 'v1' || !userId || !exp || !sig || Number(exp) < Date.now() / 1000) return null;
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(env.AUTH_SECRET, ['verify']), fromB64url(sig), enc.encode(`${userId}.${exp}`));
  return ok ? userId : null;
}

async function upsertUser(env: Env, email: string) {
  const row = await env.DB.prepare(
    `INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET email = excluded.email RETURNING id`,
  )
    .bind(crypto.randomUUID(), email, Date.now())
    .first<{ id: string }>();
  return row!.id;
}

async function rateLimit(c: Ctx, key: string, limiter: RateLimit = c.env.AUTH_LIMITER) {
  const ip = c.req.header('cf-connecting-ip') ?? 'local';
  const { success } = await limiter.limit({ key: `${key}:${ip}` });
  if (!success) fail(429, 'rate_limited');
}

// Browsers always send Origin on POST; the iOS app doesn't, so only web sign-in is challenged.
const fromBrowser = (c: Ctx) => !!c.req.header('origin');

/** Server-side Turnstile check. Fails closed on any network, config or validation problem. */
async function requireTurnstile(c: Ctx, token: unknown, expectedAction: string) {
  if (!fromBrowser(c)) return;
  const hostnames = new Set(c.env.TURNSTILE_HOSTNAMES.split(',').map((h) => h.trim()).filter(Boolean));
  if (typeof token !== 'string' || !token || token.length > 2048 || !hostnames.size || !c.env.TURNSTILE_SECRET) fail(403, 'captcha_failed');
  let result: { success?: boolean; action?: string; hostname?: string; 'error-codes'?: string[] };
  try {
    const form = new URLSearchParams({ secret: c.env.TURNSTILE_SECRET, response: token as string });
    const ip = c.req.header('cf-connecting-ip');
    if (ip) form.set('remoteip', ip);
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`siteverify ${res.status}`);
    result = await res.json();
  } catch (e) {
    console.error(JSON.stringify({ msg: 'turnstile_unavailable', error: String(e) }));
    return fail(403, 'captcha_failed');
  }
  if (!result.success || result.action !== expectedAction || !hostnames.has(result.hostname ?? '')) {
    console.log(JSON.stringify({ msg: 'turnstile_rejected', action: expectedAction, codes: result['error-codes'] }));
    fail(403, 'captcha_failed');
  }
}

const app = new Hono<AppEnv>();

// Public, unauthenticated download redirects used by the landing page. The Worker picks the
// newest linux-v* GitHub release so these URLs stay stable even though artifact names contain versions.
type GithubRelease = { tag_name?: string; draft?: boolean; assets?: { name?: string; browser_download_url?: string }[] };
async function linuxRelease() {
  const res = await fetch('https://api.github.com/repos/vantanminh/notes/releases?per_page=10', {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'notes-download-redirect' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`github ${res.status}`);
  const releases = await res.json<GithubRelease[]>();
  return releases.find((release) => !release.draft && release.tag_name?.startsWith('linux-v'));
}
async function downloadLinux(c: Ctx, extension: string) {
  try {
    const release = await linuxRelease();
    const asset = release?.assets?.find((item) => item.name?.toLowerCase().endsWith(extension));
    if (!asset?.browser_download_url) return c.text('Linux package not found', 404);
    return c.redirect(asset.browser_download_url, 302);
  } catch (error) {
    console.error(JSON.stringify({ msg: 'download_lookup_failed', error: String(error) }));
    return c.text('Download is temporarily unavailable', 502);
  }
}
app.get('/download/linux/deb', (c) => downloadLinux(c, '.deb'));
app.get('/download/linux/rpm', (c) => downloadLinux(c, '.rpm'));
app.get('/download/linux/appimage', (c) => downloadLinux(c, '.appimage'));
app.get('/download/linux/latest.json', async (c) => {
  try {
    const release = await linuxRelease();
    const asset = release?.assets?.find((item) => item.name === 'latest.json');
    if (!asset?.browser_download_url) return c.text('Updater manifest not found', 404);
    return c.redirect(asset.browser_download_url, 302);
  } catch (error) {
    console.error(JSON.stringify({ msg: 'download_lookup_failed', error: String(error) }));
    return c.text('Download is temporarily unavailable', 502);
  }
});

app.onError((err, c) => {
  if (err instanceof HTTPException) return err.getResponse();
  console.error(JSON.stringify({ msg: 'unhandled', error: String(err), path: c.req.path }));
  return c.json({ error: 'internal' }, 500);
});

// ---------- Auth ----------

app.get('/auth/config', (c) => c.json({ turnstileSiteKey: c.env.TURNSTILE_SITEKEY }));

app.post('/auth/email/start', async (c) => {
  await rateLimit(c, 'email-start');
  const { email: raw, turnstile } = await body<{ email?: string; turnstile?: string }>(c);
  await requireTurnstile(c, turnstile, 'email-login');
  const email = String(raw ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) fail(400, 'invalid_email');

  const now = Date.now();
  const prev = await c.env.DB.prepare('SELECT sent_at, window_start, sends FROM login_codes WHERE email = ?')
    .bind(email)
    .first<{ sent_at: number; window_start: number; sends: number }>();
  if (prev && now - prev.sent_at < CODE_RESEND) fail(429, 'too_soon');
  if (prev && now - prev.window_start < DAY && prev.sends >= MAX_CODE_SENDS_PER_DAY) fail(429, 'too_many_codes');

  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');
  await c.env.DB.prepare(
    `INSERT INTO login_codes (email, code_hash, expires_at, sent_at, attempts, window_start, sends, day_attempts)
     VALUES (?1, ?2, ?3, ?4, 0, ?4, 1, 0)
     ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, sent_at = excluded.sent_at, attempts = 0,
       window_start = CASE WHEN ?4 - login_codes.window_start >= ?5 THEN ?4 ELSE login_codes.window_start END,
       sends = CASE WHEN ?4 - login_codes.window_start >= ?5 THEN 1 ELSE login_codes.sends + 1 END,
       day_attempts = CASE WHEN ?4 - login_codes.window_start >= ?5 THEN 0 ELSE login_codes.day_attempts END`,
  )
    .bind(email, await hmac(c.env.AUTH_SECRET, `code:${email}:${code}`), now + CODE_TTL, now, DAY)
    .run();

  try {
    await c.env.EMAIL.send({
      to: email,
      from: { email: c.env.MAIL_FROM, name: 'Notes' },
      subject: `${code} là mã đăng nhập Notes`,
      text: `Mã đăng nhập Notes của bạn: ${code}\n\nMã hết hạn sau 10 phút. Nếu bạn không yêu cầu, hãy bỏ qua email này.`,
      html: `<div style="font-family:-apple-system,Helvetica,Arial,sans-serif;max-width:420px;margin:auto;padding:24px"><p style="color:#555">Mã đăng nhập Notes của bạn</p><p style="font-size:34px;letter-spacing:8px;font-weight:600;margin:16px 0">${code}</p><p style="color:#888;font-size:13px">Mã hết hạn sau 10 phút. Nếu bạn không yêu cầu, hãy bỏ qua email này.</p></div>`,
    });
  } catch (e) {
    console.error(JSON.stringify({ msg: 'email_send_failed', code: (e as { code?: string }).code, error: String(e) }));
    fail(502, 'email_failed');
  }
  return c.json({ ok: true });
});

app.post('/auth/email/verify', async (c) => {
  await rateLimit(c, 'email-verify');
  const { email: raw, code } = await body<{ email?: string; code?: string }>(c);
  const email = String(raw ?? '').trim().toLowerCase();
  const row = await c.env.DB.prepare(
    'UPDATE login_codes SET attempts = attempts + 1, day_attempts = day_attempts + 1 WHERE email = ? RETURNING code_hash, expires_at, attempts, day_attempts',
  )
    .bind(email)
    .first<{ code_hash: string; expires_at: number; attempts: number; day_attempts: number }>();
  if (row && row.day_attempts > MAX_CODE_ATTEMPTS_PER_DAY) fail(429, 'too_many_attempts');
  if (!row || row.expires_at < Date.now() || row.attempts > MAX_CODE_ATTEMPTS) fail(400, 'code_expired');
  if (!(await safeEqual(row!.code_hash, await hmac(c.env.AUTH_SECRET, `code:${email}:${String(code ?? '')}`)))) {
    fail(400, 'code_invalid', { remaining: MAX_CODE_ATTEMPTS - row!.attempts });
  }
  await c.env.DB.prepare('DELETE FROM login_codes WHERE email = ?').bind(email).run();
  const userId = await upsertUser(c.env, email);
  return c.json({ token: await issueSession(c.env, userId), email });
});

app.post('/auth/google', async (c) => {
  await rateLimit(c, 'google');
  const { idToken } = await body<{ idToken?: string }>(c);
  if (!idToken) fail(400, 'missing_token');
  let payload;
  try {
    ({ payload } = await jwtVerify(idToken!, googleJwks, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: c.env.GOOGLE_CLIENT_IDS.split(',').map((s) => s.trim()),
    }));
  } catch {
    return fail(401, 'google_invalid');
  }
  const email = String(payload.email ?? '').toLowerCase();
  if (!email || payload.email_verified !== true) fail(401, 'google_email_unverified');
  const userId = await upsertUser(c.env, email);
  return c.json({ token: await issueSession(c.env, userId), email });
});

// ---------- Device login (web): the browser shows a code, a signed-in phone approves it ----------

const normalizeUserCode = (s: unknown) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function describeClient(c: Ctx) {
  const ua = c.req.header('user-agent') ?? '';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Trình duyệt';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) && !/Mobile/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
  const cf = c.req.raw.cf as { city?: string; country?: string } | undefined;
  const place = [cf?.city, cf?.country].filter(Boolean).join(', ');
  return [os ? `${browser} trên ${os}` : browser, place].filter(Boolean).join(' · ').slice(0, 120);
}

app.post('/auth/device/start', async (c) => {
  await rateLimit(c, 'device-start');
  const { turnstile } = fromBrowser(c) ? await c.req.json<{ turnstile?: string }>().catch(() => ({ turnstile: undefined })) : {};
  await requireTurnstile(c, turnstile, 'device-login');
  const deviceCode = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const userCode = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => USER_CODE_ALPHABET[b % USER_CODE_ALPHABET.length]).join('');
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM device_logins WHERE expires_at < ?').bind(now),
    c.env.DB.prepare('INSERT INTO device_logins (user_code, device_hash, client, expires_at) VALUES (?, ?, ?, ?)').bind(
      userCode,
      await sha256(deviceCode),
      describeClient(c),
      now + DEVICE_TTL,
    ),
  ]);
  return c.json({ deviceCode, userCode: `${userCode.slice(0, 4)}-${userCode.slice(4)}`, expiresAt: now + DEVICE_TTL, interval: DEVICE_POLL_S });
});

// A pending poll is one point read; a looser per-IP limit keeps anonymous polling from becoming a D1 read flood.
app.post('/auth/device/poll', async (c) => {
  await rateLimit(c, 'device-poll', c.env.POLL_LIMITER);
  const { deviceCode } = await body<{ deviceCode?: string }>(c);
  if (!/^[A-Za-z0-9_-]{43}$/.test(String(deviceCode ?? ''))) return c.json({ status: 'expired' });
  const hash = await sha256(String(deviceCode ?? ''));
  const row = await c.env.DB.prepare('SELECT user_id, expires_at FROM device_logins WHERE device_hash = ?')
    .bind(hash)
    .first<{ user_id: string | null; expires_at: number }>();
  if (!row || row.expires_at < Date.now()) return c.json({ status: 'expired' });
  if (!row.user_id) return c.json({ status: 'pending' });
  const claimed = await c.env.DB.prepare('DELETE FROM device_logins WHERE device_hash = ? RETURNING user_id').bind(hash).first<{ user_id: string }>();
  if (!claimed) return c.json({ status: 'expired' });
  const u = await c.env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(claimed.user_id).first<{ email: string }>();
  if (!u) return c.json({ status: 'expired' });
  return c.json({ status: 'approved', token: await issueSession(c.env, claimed.user_id), email: u.email });
});

// ---------- Authenticated routes ----------

const api = new Hono<AppEnv>();

api.use('*', async (c, next) => {
  const token = c.req.header('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  const userId = await verifySession(c.env, token);
  if (!userId) fail(401, 'unauthorized');
  c.set('userId', userId!);
  await next();
});

api.get('/me', async (c) => {
  const u = await c.env.DB.prepare('SELECT email, storage_used, notes_bytes FROM users WHERE id = ?')
    .bind(c.get('userId'))
    .first<{ email: string; storage_used: number; notes_bytes: number }>();
  if (!u) fail(401, 'unauthorized');
  return c.json({ email: u!.email, storageUsed: u!.storage_used + u!.notes_bytes, storageLimit: Number(c.env.STORAGE_LIMIT_BYTES) });
});

// Phone side of device login: look up who is asking (shown for confirmation), then approve.
api.post('/device/lookup', async (c) => {
  await rateLimit(c, `device-approve:${c.get('userId')}`);
  const { userCode } = await body<{ userCode?: string }>(c);
  const row = await c.env.DB.prepare('SELECT client FROM device_logins WHERE user_code = ? AND user_id IS NULL AND expires_at > ?')
    .bind(normalizeUserCode(userCode), Date.now())
    .first<{ client: string }>();
  if (!row) fail(404, 'device_code_invalid');
  return c.json({ client: row!.client });
});

api.post('/device/approve', async (c) => {
  await rateLimit(c, `device-approve:${c.get('userId')}`);
  const { userCode } = await body<{ userCode?: string }>(c);
  const res = await c.env.DB.prepare('UPDATE device_logins SET user_id = ? WHERE user_code = ? AND user_id IS NULL AND expires_at > ?')
    .bind(c.get('userId'), normalizeUserCode(userCode), Date.now())
    .run();
  if (!res.meta.changes) fail(404, 'device_code_invalid');
  return c.json({ ok: true });
});

// ---------- E2E key escrow ----------
// The client derives (authKey, pinKey) = scrypt(PIN, salt). The server only stores
// HMAC(pepper, authKey) and the master key wrapped with HKDF(pinKey || serverShare).
// serverShare is derived from a Worker secret and released only after a correct PIN proof,
// so neither a D1 dump nor online guessing (rate limited) is enough to brute-force the PIN.

const serverShare = (env: Env, userId: string) => hmac(env.KEY_PEPPER, `share:${userId}`);
const verifierOf = (env: Env, userId: string, authKey: string) => hmac(env.KEY_PEPPER, `verify:${userId}:${authKey}`);

api.get('/keys', async (c) => {
  const userId = c.get('userId');
  const u = await c.env.DB.prepare('SELECT key_salt, key_locked_until FROM users WHERE id = ?')
    .bind(userId)
    .first<{ key_salt: string | null; key_locked_until: number }>();
  if (!u) fail(401, 'unauthorized');
  if (u!.key_salt) return c.json({ hasKey: true, salt: u!.key_salt, lockedUntil: u!.key_locked_until });
  return c.json({ hasKey: false, serverShare: await serverShare(c.env, userId) });
});

api.post('/keys/setup', async (c) => {
  const userId = c.get('userId');
  const { salt, authKey, wrappedKey } = await body<{ salt?: string; authKey?: string; wrappedKey?: string }>(c);
  if (!salt || !authKey || !wrappedKey || salt.length > 64 || authKey.length > 64 || wrappedKey.length > 256) fail(400, 'invalid');
  const res = await c.env.DB.prepare(
    'UPDATE users SET key_salt = ?, key_verifier = ?, wrapped_key = ?, key_fails = 0, key_locked_until = 0 WHERE id = ? AND key_salt IS NULL',
  )
    .bind(salt, await verifierOf(c.env, userId, authKey!), wrappedKey, userId)
    .run();
  if (!res.meta.changes) fail(409, 'key_exists');
  return c.json({ ok: true });
});

api.post('/keys/unlock', async (c) => {
  const userId = c.get('userId');
  const { authKey } = await body<{ authKey?: string }>(c);
  const u = await c.env.DB.prepare('SELECT key_verifier, wrapped_key, key_fails, key_locked_until FROM users WHERE id = ?')
    .bind(userId)
    .first<{ key_verifier: string | null; wrapped_key: string; key_fails: number; key_locked_until: number }>();
  if (!u?.key_verifier) fail(404, 'no_key');
  if (u!.key_locked_until > Date.now()) fail(423, 'locked', { lockedUntil: u!.key_locked_until });

  if (!(await safeEqual(u!.key_verifier!, await verifierOf(c.env, userId, String(authKey ?? ''))))) {
    const fails = u!.key_fails + 1;
    // Exponential lockout after a few free attempts: 1, 2, 4 ... minutes, capped at 24h.
    const lockedUntil = fails >= FREE_KEY_FAILS ? Date.now() + Math.min(2 ** (fails - FREE_KEY_FAILS), 1440) * 60_000 : 0;
    await c.env.DB.prepare('UPDATE users SET key_fails = ?, key_locked_until = ? WHERE id = ?').bind(fails, lockedUntil, userId).run();
    fail(403, 'wrong_pin', { lockedUntil, remaining: Math.max(FREE_KEY_FAILS - fails, 0) });
  }
  if (u!.key_fails) await c.env.DB.prepare('UPDATE users SET key_fails = 0, key_locked_until = 0 WHERE id = ?').bind(userId).run();
  return c.json({ wrappedKey: u!.wrapped_key, serverShare: await serverShare(c.env, userId) });
});

// Forgotten PIN: wipe everything (data is unrecoverable by design) and start over.
api.post('/keys/reset', async (c) => {
  const userId = c.get('userId');
  const { confirm } = await body<{ confirm?: string }>(c);
  if (confirm !== 'DELETE') fail(400, 'confirm_required');
  let cursor: string | undefined;
  do {
    const list = await c.env.FILES.list({ prefix: `${userId}/`, cursor });
    if (list.objects.length) await c.env.FILES.delete(list.objects.map((o) => o.key));
    cursor = list.truncated ? list.cursor : undefined;
  } while (cursor);
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM note_folders WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM note_edit_leases WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM notes WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM files WHERE user_id = ?').bind(userId),
    c.env.DB.prepare(
      'UPDATE users SET key_salt = NULL, key_verifier = NULL, wrapped_key = NULL, key_fails = 0, key_locked_until = 0, storage_used = 0, notes_bytes = 0, seq = seq + 1 WHERE id = ?',
    ).bind(userId),
  ]);
  return c.json({ ok: true });
});

// ---------- Encrypted folder index ----------

const MAX_FOLDER_BYTES = 512 * 1024;

api.get('/folders', async (c) => {
  const userId = c.get('userId');
  const since = Number(c.req.query('since') ?? -1);
  const vault = c.req.query('vault') ?? '';
  const row = await c.env.DB.prepare(
    `SELECT users.key_salt AS vault, COALESCE(note_folders.version, 0) AS version,
            CASE WHEN users.key_salt = ?2 AND COALESCE(note_folders.version, 0) = ?3 THEN NULL ELSE note_folders.data END AS data
     FROM users LEFT JOIN note_folders ON users.id = note_folders.user_id WHERE users.id = ?1`,
  ).bind(userId, vault, Number.isSafeInteger(since) ? since : -1).first<{ vault: string | null; version: number; data: string | null }>();
  if (!row?.vault) return fail(409, 'folder_vault_changed');
  if (row.vault === vault && row.version === since) return c.json({ unchanged: true as const });
  return c.json({ vault: row.vault, version: row.version, data: row.data });
});

api.put('/folders', async (c) => {
  const userId = c.get('userId');
  const { vault, base, data } = await body<{ vault?: string; base?: number; data?: string }>(c);
  if (typeof vault !== 'string' || !vault || vault.length > 64 || typeof base !== 'number' || !Number.isSafeInteger(base) || base < 0 ||
      typeof data !== 'string' || !data.length) return fail(400, 'invalid');
  if (data.length > MAX_FOLDER_BYTES) return fail(413, 'folders_too_large');
  const db = c.env.DB;
  const saved = await db.prepare(
    `INSERT INTO note_folders (user_id, version, data)
     SELECT ?1, ?3 + 1, ?4
     WHERE EXISTS (SELECT 1 FROM users WHERE id = ?1 AND key_salt = ?2)
       AND (?3 = 0 OR EXISTS (SELECT 1 FROM note_folders WHERE user_id = ?1))
     ON CONFLICT (user_id) DO UPDATE SET version = excluded.version, data = excluded.data
     WHERE note_folders.version = ?3
     RETURNING version`,
  ).bind(userId, vault, base, data).first<{ version: number }>();
  if (saved) return c.json(saved);
  const current = await db.prepare('SELECT key_salt FROM users WHERE id = ?').bind(userId).first<{ key_salt: string | null }>();
  return fail(409, current?.key_salt === vault ? 'folder_conflict' : 'folder_vault_changed');
});

// ---------- Sync ----------

type NoteRow = { id: string; version: number; seq: number; deleted: number; data: string };
const toChange = (r: NoteRow) => ({ id: r.id, version: r.version, deleted: !!r.deleted, data: r.data });

// The token identifies an editor instance, including separate tabs sharing a login.
const EDIT_TTL = 60_000;
type EditLease = { holder: string; expires_at: number; release_requested: number };

api.post('/sync/:id/lease', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  const { action, holder } = await body<{ action?: string; holder?: string }>(c);
  if (!ID_RE.test(id) || typeof holder !== 'string' || !ID_RE.test(holder)) return fail(400, 'invalid');
  const db = c.env.DB;
  const now = Date.now();
  const expiresAt = now + EDIT_TTL;

  if (action === 'release') {
    await db.prepare('DELETE FROM note_edit_leases WHERE user_id = ? AND note_id = ? AND holder = ?').bind(userId, id, holder).run();
    return c.json({ ok: true });
  }
  if (action === 'request') {
    const result = await db.prepare(
      'UPDATE note_edit_leases SET release_requested = 1 WHERE user_id = ? AND note_id = ? AND holder != ? AND expires_at > ?',
    ).bind(userId, id, holder, now).run();
    return c.json({ requested: !!result.meta.changes });
  }
  if (action === 'renew') {
    const lease = await db.prepare(
      'UPDATE note_edit_leases SET expires_at = ? WHERE user_id = ? AND note_id = ? AND holder = ? AND expires_at > ? RETURNING release_requested',
    ).bind(expiresAt, userId, id, holder, now).first<EditLease>();
    if (!lease) return fail(409, 'edit_lease_lost');
    return c.json({ expiresAt, releaseRequested: !!lease.release_requested });
  }
  if (action !== 'acquire') return fail(400, 'invalid');
  const [, acquired, note] = await db.batch([
    db.prepare('DELETE FROM note_edit_leases WHERE user_id = ? AND expires_at <= ?').bind(userId, now),
    db.prepare(
      `INSERT INTO note_edit_leases (user_id, note_id, holder, expires_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(user_id, note_id) DO UPDATE SET expires_at = excluded.expires_at
       WHERE note_edit_leases.holder = ?3
       RETURNING release_requested`,
    ).bind(userId, id, holder, expiresAt),
    db.prepare('SELECT id, version, seq, deleted, data FROM notes WHERE user_id = ? AND id = ?').bind(userId, id),
  ]);
  if (!acquired.results.length) return fail(423, 'note_editing');
  const row = note.results[0] as NoteRow | undefined;
  return c.json({ expiresAt, releaseRequested: !!(acquired.results[0] as Pick<EditLease, 'release_requested'>).release_requested, change: row ? toChange(row) : null });
});

// Pull: one indexed point read when nothing changed (the common case).
api.get('/sync', async (c) => {
  const userId = c.get('userId');
  const since = Math.max(0, Number(c.req.query('since') ?? 0) || 0);
  const u = await c.env.DB.prepare('SELECT seq FROM users WHERE id = ?').bind(userId).first<{ seq: number }>();
  if (!u) fail(401, 'unauthorized');
  if (u!.seq <= since) return c.json({ cursor: u!.seq, changes: [], more: false, reset: u!.seq < since });

  const { results } = await c.env.DB.prepare(
    'SELECT id, version, seq, deleted, data FROM notes WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT ?',
  )
    .bind(userId, since, PULL_PAGE)
    .all<NoteRow>();
  if (results.length < PULL_PAGE) return c.json({ cursor: u!.seq, changes: results.map(toChange), more: false });
  // Only return whole seq groups so the cursor never splits a push.
  const lastSeq = results[results.length - 1].seq;
  const page = results.filter((r) => r.seq < lastSeq);
  return c.json({ cursor: lastSeq - 1, changes: page.map(toChange), more: true });
});

// Push: all changes in one transaction, one seq bump. Each row is a compare-and-swap on version.
api.post('/sync', async (c) => {
  const userId = c.get('userId');
  const { changes } = await body<{ changes?: { id: string; base: number; deleted?: boolean; data?: string; holder?: string }[] }>(c);
  if (!Array.isArray(changes) || !changes.length || changes.length > MAX_PUSH) fail(400, 'invalid');
  for (const ch of changes!) {
    if (!ch || typeof ch.id !== 'string' || !ID_RE.test(ch.id) || !Number.isInteger(ch.base) || ch.base < 0) fail(400, 'invalid');
    if (ch.holder !== undefined && (typeof ch.holder !== 'string' || !ID_RE.test(ch.holder))) fail(400, 'invalid');
    if (!ch.deleted && (typeof ch.data !== 'string' || ch.data.length > MAX_NOTE_BYTES)) fail(400, 'invalid');
  }

  const db = c.env.DB;
  // Encrypted notes count toward the same 1 GB as attachments, so D1 can't be used as free bulk storage.
  const incoming = changes!.reduce((n, ch) => n + (ch.deleted ? 0 : ch.data!.length), 0);
  if (incoming) {
    const u = await db.prepare('SELECT storage_used, notes_bytes FROM users WHERE id = ?').bind(userId).first<{ storage_used: number; notes_bytes: number }>();
    if (!u) fail(401, 'unauthorized');
    if (u!.storage_used + u!.notes_bytes + incoming > Number(c.env.STORAGE_LIMIT_BYTES)) fail(413, 'quota_exceeded');
  }
  const now = Date.now();
  const ids = JSON.stringify(changes!.map((ch) => ch.id));
  const results = await db.batch([
    db.prepare('UPDATE users SET seq = seq + 1 WHERE id = ? RETURNING seq').bind(userId),
    ...changes!.map((ch) =>
      db
        .prepare(
          `INSERT INTO notes (user_id, id, version, seq, deleted, data)
           SELECT ?1, ?2, ?3 + 1, (SELECT seq FROM users WHERE id = ?1), ?4, ?5
           WHERE (?3 = 0 OR EXISTS (SELECT 1 FROM notes WHERE user_id = ?1 AND id = ?2))
             AND COALESCE((SELECT holder FROM note_edit_leases WHERE user_id = ?1 AND note_id = ?2 AND expires_at > ?7), '') = ?6
           ON CONFLICT(user_id, id) DO UPDATE SET
             version = excluded.version, seq = excluded.seq, deleted = excluded.deleted, data = excluded.data
           WHERE notes.version = ?3`,
        )
        .bind(userId, ch.id, ch.base, ch.deleted ? 1 : 0, ch.deleted ? '' : ch.data!, ch.holder ?? '', now),
    ),
    db.prepare('UPDATE users SET notes_bytes = (SELECT COALESCE(SUM(LENGTH(data)), 0) FROM notes WHERE user_id = ?1) WHERE id = ?1').bind(userId),
    db.prepare('SELECT note_id, holder FROM note_edit_leases WHERE user_id = ? AND expires_at > ? AND note_id IN (SELECT value FROM json_each(?))').bind(userId, now, ids),
  ]);
  const seq = (results[0].results[0] as { seq: number }).seq;
  const accepted: { id: string; version: number }[] = [];
  const blocked: string[] = [];
  const rejected = new Map<string, number>();
  const leases = new Map((results.at(-1)!.results as { note_id: string; holder: string }[]).map((row) => [row.note_id, row.holder]));
  changes!.forEach((ch, i) => {
    if (results[i + 1].meta.changes) accepted.push({ id: ch.id, version: ch.base + 1 });
    else if ((leases.get(ch.id) ?? '') !== (ch.holder ?? '')) blocked.push(ch.id);
    else rejected.set(ch.id, ch.base);
  });
  if (!accepted.length && !rejected.size && blocked.length && !changes!.some((ch) => ch.holder) && c.req.header('x-note-edit-leases') !== '1') {
    return fail(423, 'note_editing');
  }
  const conflicts: ReturnType<typeof toChange>[] = [];
  if (rejected.size) {
    const { results: rows } = await db.prepare(
      'SELECT id, version, seq, deleted, data FROM notes WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))',
    ).bind(userId, JSON.stringify([...rejected.keys()])).all<NoteRow>();
    for (const row of rows) {
      conflicts.push(toChange(row));
      rejected.delete(row.id);
    }
    for (const [id, base] of rejected) conflicts.push({ id, version: base + 1, deleted: true, data: '' });
  }
  return c.json({ seq, accepted, conflicts, blocked });
});

// ---------- Encrypted attachments (R2) ----------

const fileKey = (userId: string, id: string) => `${userId}/${id}`;

api.put('/files/:id', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  const size = Number(c.req.header('content-length'));
  if (!ID_RE.test(id)) fail(400, 'invalid_id');
  if (!Number.isInteger(size) || size <= 0 || !c.req.raw.body) fail(400, 'length_required');
  if (size > MAX_FILE_BYTES) fail(413, 'file_too_large');

  const limit = Number(c.env.STORAGE_LIMIT_BYTES);
  const reserved = await c.env.DB.prepare(
    `UPDATE users SET storage_used = storage_used + ?1
     WHERE id = ?2 AND storage_used + notes_bytes + ?1 <= ?3 AND NOT EXISTS (SELECT 1 FROM files WHERE user_id = ?2 AND id = ?4)`,
  )
    .bind(size, userId, limit, id)
    .run();
  if (!reserved.meta.changes) {
    const exists = await c.env.DB.prepare('SELECT 1 FROM files WHERE user_id = ? AND id = ?').bind(userId, id).first();
    if (exists) return c.json({ ok: true, existed: true });
    fail(413, 'quota_exceeded');
  }
  try {
    await c.env.FILES.put(fileKey(userId, id), c.req.raw.body, { httpMetadata: { contentType: 'application/octet-stream' } });
    await c.env.DB.prepare('INSERT INTO files (user_id, id, size, created_at) VALUES (?, ?, ?, ?)').bind(userId, id, size, Date.now()).run();
  } catch (e) {
    await c.env.DB.prepare('UPDATE users SET storage_used = MAX(storage_used - ?, 0) WHERE id = ?').bind(size, userId).run();
    throw e;
  }
  return c.json({ ok: true });
});

api.get('/files/:id', async (c) => {
  const obj = await c.env.FILES.get(fileKey(c.get('userId'), c.req.param('id')));
  if (!obj) fail(404, 'not_found');
  return new Response(obj!.body, {
    headers: { 'content-type': 'application/octet-stream', 'content-length': String(obj!.size), 'cache-control': 'private, no-store' },
  });
});

api.delete('/files/:id', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  const row = await c.env.DB.prepare('DELETE FROM files WHERE user_id = ? AND id = ? RETURNING size').bind(userId, id).first<{ size: number }>();
  if (row) {
    await c.env.DB.prepare('UPDATE users SET storage_used = MAX(storage_used - ?, 0) WHERE id = ?').bind(row.size, userId).run();
    await c.env.FILES.delete(fileKey(userId, id));
  }
  return c.json({ ok: true });
});

app.route('/', api);

export default app;
