import { useEffect, useState } from 'preact/hooks';
import { loadSession, saveSession, setUnauthorizedHandler, type Session } from './api';
import { Login } from './Login';
import { NotesView } from './NotesView';
import { Pin } from './Pin';
import { lockVault } from './vault';

export function App() {
  const [session, setSession] = useState<Session | null>(loadSession);
  const [unlocked, setUnlocked] = useState(false);

  const signOut = () => {
    lockVault();
    saveSession(null);
    setUnlocked(false);
    setSession(null);
  };

  useEffect(() => setUnauthorizedHandler(signOut), []);

  if (!session)
    return (
      <Login
        onSignedIn={(s) => {
          saveSession(s);
          setSession(s);
        }}
      />
    );
  if (!unlocked) return <Pin email={session.email} onUnlocked={() => setUnlocked(true)} onSignOut={signOut} />;
  return <NotesView email={session.email} onSignOut={signOut} />;
}
