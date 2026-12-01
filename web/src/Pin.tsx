import { useEffect, useState } from 'preact/hooks';
import { Api, ApiError, errorMessage } from './api';
import { CodeBoxes } from './CodeBoxes';
import { Icon } from './icons';
import { isNativeClient } from './platform';
import { setupVault, unlockVault } from './vault';

const fmt = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return s >= 3600 ? `${Math.floor(s / 3600)} giờ ${Math.floor((s % 3600) / 60)} phút` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function Pin({ email, onUnlocked, onSignOut }: { email: string; onUnlocked: () => void; onSignOut: () => void }) {
  const [salt, setSalt] = useState<string | null>(null);
  const [noKey, setNoKey] = useState(false);
  const [pin, setPin] = useState('');
  const [firstPin, setFirstPin] = useState('');
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [lockedUntil, setLockedUntil] = useState(0);
  const [now, setNow] = useState(Date.now());
  const locked = lockedUntil > now;

  useEffect(() => {
    Api.keyStatus().then(
      (k) => {
        if (!k.hasKey) return setNoKey(true);
        setSalt(k.salt);
        if (k.lockedUntil > Date.now()) setLockedUntil(k.lockedUntil);
      },
      (e) => setError(errorMessage(e)),
    );
  }, []);

  useEffect(() => {
    if (!lockedUntil) return;
    const t = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= lockedUntil) setLockedUntil(0);
    }, 1000);
    return () => clearInterval(t);
  }, [lockedUntil]);

  const submit = async (v: string) => {
    setPin(v);
    // While locked out nothing is derived or sent.
    if (v.length < 6 || !salt || lockedUntil > Date.now()) return;
    setBusy(true);
    setError('');
    try {
      await unlockVault(v, salt);
      onUnlocked();
    } catch (e) {
      const d = e instanceof ApiError ? e.data : {};
      if (typeof d.lockedUntil === 'number' && d.lockedUntil > Date.now()) {
        setNow(Date.now());
        setLockedUntil(d.lockedUntil);
      } else if (typeof d.remaining === 'number' && d.remaining > 0) setError(`Mã bảo mật không đúng. Còn ${d.remaining} lần thử.`);
      else setError(errorMessage(e));
      setPin('');
      setBusy(false);
    }
  };

  const create = async (v: string) => {
    setPin(v);
    if (v.length < 6 || busy) return;
    if (!creating) {
      setFirstPin(v);
      setCreating(true);
      setPin('');
      setError('');
      return;
    }
    if (v !== firstPin) {
      setError('Hai mã không giống nhau. Hãy nhập lại từ đầu.');
      setFirstPin('');
      setCreating(false);
      setPin('');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await setupVault(v);
      onUnlocked();
    } catch (e) {
      setError(errorMessage(e));
      setFirstPin('');
      setCreating(false);
      setPin('');
      setBusy(false);
    }
  };

  const canCreate = noKey && isNativeClient();
  return (
    <main class="center">
      <div class="card">
        <div class="logo">
          <Icon name="lock" size={26} />
        </div>
        <h1>{canCreate ? 'Tạo mã bảo mật' : 'Nhập mã bảo mật'}</h1>
        {noKey && !canCreate ? (
          <p class="muted">Tài khoản chưa tạo mã bảo mật. Hãy mở app Notes trên iPhone để thiết lập trước.</p>
        ) : canCreate ? (
          <>
            <p class="muted">
              {creating ? 'Nhập lại mã 6 số để xác nhận.' : 'Tạo mã 6 số để mã hoá khoá ghi chú của tài khoản. Mã này sẽ cần thiết khi mở Notes trên thiết bị khác.'}
            </p>
            <CodeBoxes value={pin} onChange={create} secure disabled={busy} />
            {busy && <p class="muted small">Đang tạo khoá mã hoá…</p>}
            {error && <p class="error">{error}</p>}
          </>
        ) : (
          <>
            <p class="muted">Nhập mã 6 số bạn đã tạo trong app để giải mã ghi chú. Mã chỉ dùng trong phiên này và không được lưu lại.</p>
            <CodeBoxes value={pin} onChange={submit} secure disabled={busy || locked || !salt} />
            {busy && <p class="muted small">Đang giải mã…</p>}
            {locked && <p class="error">Nhập sai quá nhiều lần. Thử lại sau {fmt(lockedUntil - now)}</p>}
            {error && !locked && <p class="error">{error}</p>}
          </>
        )}
        <button class="link" onClick={onSignOut}>
          Đăng xuất ({email})
        </button>
      </div>
    </main>
  );
}
