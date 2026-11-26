import { Routes, Route, Navigate } from 'react-router-dom';
import { useState, useEffect } from 'react';
import { api } from './lib/api';
import { Layout } from './components/Layout';
import { LoginPage } from './pages/LoginPage';
import { SetupPage } from './pages/SetupPage';
import { DashboardPage } from './pages/DashboardPage';
import { DevicesPage } from './pages/DevicesPage';
import { DeviceDetailPage } from './pages/DeviceDetailPage';
import { SourcesPage } from './pages/SourcesPage';
import { SettingsPage } from './pages/SettingsPage';
import { AccountPage } from './pages/AccountPage';

interface User {
  id: number;
  username: string;
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState('…');

  useEffect(() => {
    checkAuth();
  }, []);

  const signedIn = user !== null;
  useEffect(() => {
    if (!signedIn) return;

    const controller = new AbortController();
    api.getHealth(controller.signal)
      .then((health) => setVersion(`v${health.version}`))
      .catch(() => { if (!controller.signal.aborted) setVersion('Version unavailable'); });
    return () => controller.abort();
  }, [signedIn]);

  async function checkAuth() {
    try {
      const { needsSetup: setup } = await api.getSetupStatus();
      setNeedsSetup(setup);

      if (!setup) {
        try {
          const { user } = await api.getMe();
          setUser(user);
        } catch {
          setUser(null);
        }
      }
    } catch (err) {
      console.error('Auth check failed:', err);
    } finally {
      setLoading(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-lg text-muted-foreground">Loading...</div>
      </div>
    );
  }

  if (needsSetup) {
    return <SetupPage onComplete={() => { setNeedsSetup(false); checkAuth(); }} />;
  }

  if (!user) {
    return <LoginPage onLogin={(u) => setUser(u)} />;
  }

  return (
    <Layout user={user} version={version} onLogout={() => setUser(null)}>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/devices" element={<DevicesPage />} />
        <Route path="/devices/:id" element={<DeviceDetailPage />} />
        <Route path="/sources" element={<SourcesPage />} />
        <Route path="/settings" element={<SettingsPage version={version} />} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
