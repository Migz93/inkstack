import { Routes, Route, Navigate } from 'react-router-dom';
import { useState, useEffect } from 'react';
import { ApiError, api } from './lib/api';
import { useDialogViewport } from './lib/useDialogViewport';
import { Layout } from './components/Layout';
import { Button } from './components/ui/button';
import { LoginPage } from './pages/LoginPage';
import { SetupPage } from './pages/SetupPage';
import { DevicesPage } from './pages/DevicesPage';
import { DeviceDetailPage } from './pages/DeviceDetailPage';
import { AiGenerationPage } from './pages/AiGenerationPage';
import { SourcesPage } from './pages/SourcesPage';
import { SettingsPage } from './pages/SettingsPage';
import { AccountPage } from './pages/AccountPage';

interface User {
  id: number;
  username: string;
}

type AuthState =
  | { status: 'loading' | 'setup' | 'signed-out' | 'unavailable' }
  | { status: 'signed-in'; user: User };

async function checkStartup(signal: AbortSignal): Promise<AuthState> {
  const { needsSetup } = await api.getSetupStatus(signal);
  if (typeof needsSetup !== 'boolean') throw new Error('Invalid setup status');
  if (needsSetup) return { status: 'setup' };

  try {
    const { user } = await api.getMe(signal);
    if (!user || typeof user.id !== 'number' || typeof user.username !== 'string') {
      throw new Error('Invalid session status');
    }
    return { status: 'signed-in', user };
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return { status: 'signed-out' };
    throw error;
  }
}

export default function App() {
  useDialogViewport();
  const [auth, setAuth] = useState<AuthState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [version, setVersion] = useState('…');

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    let active = true;

    void checkStartup(controller.signal)
      .then(result => { if (active) setAuth(result); })
      .catch(() => { if (active) setAuth({ status: 'unavailable' }); })
      .finally(() => window.clearTimeout(timeout));

    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [attempt]);

  const signedIn = auth.status === 'signed-in';
  useEffect(() => {
    if (!signedIn) return;

    const controller = new AbortController();
    api.getHealth(controller.signal)
      .then((health) => setVersion(`v${health.version}`))
      .catch(() => { if (!controller.signal.aborted) setVersion('Version unavailable'); });
    return () => controller.abort();
  }, [signedIn]);

  function retryStartup() {
    setAuth({ status: 'loading' });
    setAttempt(value => value + 1);
  }

  if (auth.status === 'loading') {
    return (
      <div role="status" className="grid min-h-screen place-items-center bg-background text-muted-foreground">
        Loading Inkstack…
      </div>
    );
  }

  if (auth.status === 'unavailable') {
    return (
      <div className="grid min-h-screen place-items-center bg-background px-4">
        <div className="grid justify-items-center gap-4 text-center">
          <p role="alert" className="text-sm text-destructive">Unable to load Inkstack. Please try again.</p>
          <Button onClick={retryStartup}>Retry</Button>
        </div>
      </div>
    );
  }

  if (auth.status === 'setup') return <SetupPage onComplete={retryStartup} />;

  if (auth.status !== 'signed-in') {
    return <LoginPage onLogin={user => setAuth({ status: 'signed-in', user })} />;
  }

  return (
    <Layout user={auth.user} version={version} onLogout={() => setAuth({ status: 'signed-out' })}>
      <Routes>
        <Route path="/" element={<Navigate to="/devices" replace />} />
        <Route path="/devices" element={<DevicesPage />} />
        <Route path="/devices/:id" element={<DeviceDetailPage />} />
        <Route path="/sources" element={<SourcesPage />} />
        <Route path="/ai-generation" element={<AiGenerationPage />} />
        <Route path="/settings" element={<SettingsPage version={version} />} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="*" element={<Navigate to="/devices" replace />} />
      </Routes>
    </Layout>
  );
}
