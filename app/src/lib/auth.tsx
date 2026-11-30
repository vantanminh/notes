import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { setToken, setUnauthorizedHandler } from './api';
import { loadAppLock, resetAppLock } from './appLock';
import { wipeLocal } from './db';
import { folders } from './folders';
import { wipeFiles } from './files';
import { setMasterKey } from './keyring';
import { clearNoteKeys } from './noteLock';
import { Secure, type Session } from './secure';
import { startSync, stopSync } from './sync';

type Status = 'loading' | 'signedOut' | 'locked' | 'ready';

type AuthCtx = {
  status: Status;
  email: string | null;
  signIn: (s: Session) => Promise<void>;
  unlock: (masterKey: Uint8Array) => Promise<void>;
  signOut: () => Promise<void>;
};

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [email, setEmail] = useState<string | null>(null);

  const signOut = useCallback(async () => {
    stopSync();
    setToken(null);
    setMasterKey(null);
    folders.reset();
    clearNoteKeys();
    await Promise.all([Secure.clear(), resetAppLock().catch(() => {})]);
    wipeLocal();
    try {
      wipeFiles();
    } catch {}
    setEmail(null);
    setStatus('signedOut');
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => void signOut());
    (async () => {
      const [session, mk] = await Promise.all([Secure.getSession(), Secure.getMasterKey()]);
      if (!session) return setStatus('signedOut');
      setToken(session.token);
      setEmail(session.email);
      if (!mk) {
        await resetAppLock().catch(() => {});
        return setStatus('locked');
      }
      setMasterKey(mk);
      try { folders.hydrate(); } catch {}
      await loadAppLock().catch(() => {});
      setStatus('ready');
      startSync();
    })();
  }, [signOut]);

  const signIn = useCallback(async (s: Session) => {
    await Secure.setSession(s);
    setToken(s.token);
    setEmail(s.email);
    setStatus('locked');
  }, []);

  const unlock = useCallback(async (mk: Uint8Array) => {
    await Secure.setMasterKey(mk);
    setMasterKey(mk);
    setStatus('ready');
    startSync();
  }, []);

  const value = useMemo(() => ({ status, email, signIn, unlock, signOut }), [status, email, signIn, unlock, signOut]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}
