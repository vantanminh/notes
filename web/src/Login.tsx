import { useEffect, useRef, useState } from 'preact/hooks';
import { Api, errorMessage, type Session } from './api';
import { CodeBoxes } from './CodeBoxes';
import { Turnstile } from './Turnstile';
import { isNativeClient } from './platform';

const CHALLENGE_FAILED = 'Không tải được bước xác minh chống spam. Tải lại trang hoặc tắt trình chặn quảng cáo rồi thử lại.';
const NATIVE_TOKEN = 'native-client';

export function Login({ onSignedIn }: { onSignedIn: (s: Session) => void }) {
  const [mode, setMode] = useState<'phone' | 'email'>('phone');
  return (
    <main class="center">
      <div class="card">
        <div class="logo">N</div>
        <h1>Notes</h1>
        <p class="muted">Đọc ghi chú của bạn trên web. Mọi thứ được giải mã ngay trong trình duyệt.</p>
        <div class="tabs" role="tablist">
          <button class={mode === 'phone' ? 'on' : ''} onClick={() => setMode('phone')}>
            Dùng điện thoại
          </button>
          <button class={mode === 'email' ? 'on' : ''} onClick={() => setMode('email')}>
            Dùng email
          </button>
        </div>
        {mode === 'phone' ? <PhoneLogin onSignedIn={onSignedIn} /> : <EmailLogin onSignedIn={onSignedIn} />}
      </div>
    </main>
  );
}

/** TV-style login: show a code here, approve it in the iOS app. */
function PhoneLogin({ onSignedIn }: { onSignedIn: (s: Session) => void }) {
  const [code, setCode] = useState<{ deviceCode: string; userCode: string; expiresAt: number; interval: number } | null>(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [needCode, setNeedCode] = useState(true);
  const [token, setToken] = useState<string | null>(isNativeClient() ? NATIVE_TOKEN : null);
  const [resetKey, setResetKey] = useState(0);
  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);

  // Each new code spends one Turnstile token; the widget is reset right after so the next code can be requested.
  useEffect(() => {
    if (!needCode || !token) return;
    setNeedCode(false);
    Api.deviceStart(token).then(
      (c) => mounted.current && setCode(c),
      (e) => mounted.current && setError(errorMessage(e)),
    ).finally(() => mounted.current && setResetKey((k) => k + 1));
  }, [needCode, token]);

  useEffect(() => {
    if (!code) return;
    let stop = false;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = async () => {
      while (!stop && Date.now() < code.expiresAt) {
        await new Promise((r) => setTimeout(r, code.interval * 1000));
        if (stop || document.hidden) continue;
        try {
          const r = await Api.devicePoll(code.deviceCode);
          if (r.status === 'approved') return onSignedIn({ token: r.token, email: r.email });
          if (r.status === 'expired') break;
        } catch {}
      }
      if (!stop) setNeedCode(true);
    };
    void poll();
    return () => {
      stop = true;
      clearInterval(tick);
    };
  }, [code]);

  const challenge = isNativeClient() ? null : <Turnstile action="device-login" resetKey={resetKey} onToken={setToken} onError={() => setError(CHALLENGE_FAILED)} />;
  if (error)
    return (
      <div class="stack">
        <p class="error">{error}</p>
        {challenge}
        <button class="btn" onClick={() => (setError(''), setNeedCode(true))}>
          Thử lại
        </button>
      </div>
    );
  const left = code ? Math.max(0, Math.ceil((code.expiresAt - now) / 1000)) : 0;
  return (
    <div class="stack">
      <ol class="steps">
        <li>Mở app <b>Notes</b> trên iPhone</li>
        <li>
          Vào <b>Cài đặt</b> → <b>Đăng nhập trên web</b>
        </li>
        <li>Nhập mã dưới đây</li>
      </ol>
      <div class="device-code">{code ? code.userCode : '····-····'}</div>
      <p class="muted small">
        {code ? `Đang chờ xác nhận… mã đổi sau ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : token ? 'Đang tạo mã…' : 'Đang xác minh trình duyệt…'}
      </p>
      {challenge}
    </div>
  );
}

function EmailLogin({ onSignedIn }: { onSignedIn: (s: Session) => void }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [token, setToken] = useState<string | null>(isNativeClient() ? NATIVE_TOKEN : null);
  const [resetKey, setResetKey] = useState(0);

  const send = async (e?: Event) => {
    e?.preventDefault();
    if (!token) return;
    setBusy(true);
    setError('');
    try {
      await Api.startEmail(email.trim().toLowerCase(), token);
      setSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
      setResetKey((k) => k + 1);
    }
  };

  const verify = async (v: string) => {
    setCode(v);
    if (v.length < 6) return;
    setBusy(true);
    setError('');
    try {
      onSignedIn(await Api.verifyEmail(email.trim().toLowerCase(), v));
    } catch (err) {
      setError(errorMessage(err));
      setCode('');
      setBusy(false);
    }
  };

  if (sent)
    return (
      <div class="stack">
        <p class="muted">Nhập mã 6 số đã gửi tới {email}</p>
        <CodeBoxes value={code} onChange={verify} disabled={busy} />
        {error && <p class="error">{error}</p>}
        <button class="link" onClick={() => (setSent(false), setCode(''))}>
          Đổi email
        </button>
      </div>
    );
  return (
    <form class="stack" onSubmit={send}>
      <input class="input" type="email" placeholder="email@example.com" autoComplete="email" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} required />
      {!isNativeClient() && <Turnstile action="email-login" resetKey={resetKey} onToken={setToken} onError={() => setError(CHALLENGE_FAILED)} />}
      <button class="btn" disabled={busy || !token || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())}>
        {busy ? 'Đang gửi…' : token ? 'Gửi mã' : 'Đang xác minh…'}
      </button>
      {error && <p class="error">{error}</p>}
    </form>
  );
}
