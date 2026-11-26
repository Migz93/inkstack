import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowRight, Monitor, RefreshCw } from 'lucide-react';
import { api, type Device } from '../lib/api';
import { useGenerationNotice } from '../components/GenerationNotice';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { ScreenPreview, latestGeneratedFirst } from '../components/ScreenPreview';

export function DashboardPage() {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [error, setError] = useState('');
  const [generating, setGenerating] = useState(false);
  const { generationNotice, setGenerationNotice } = useGenerationNotice();

  useEffect(() => { void loadDevices(); }, []);

  async function loadDevices() {
    try {
      setDevices(await api.getDevices());
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not load the dashboard.');
    }
  }

  async function generateAll() {
    setError('');
    setGenerating(true);
    setGenerationNotice('');
    let completed = false;
    try {
      await api.generateAll();
      completed = true;
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Generation failed.');
    } finally {
      await loadDevices();
      setGenerating(false);
      if (completed) setGenerationNotice('Screen images generated.');
    }
  }

  const failed = (devices ?? []).filter(device => device.latestRun?.status === 'failed')
    .sort((a, b) => (b.latestRun?.startedAt ?? '').localeCompare(a.latestRun?.startedAt ?? ''));
  const previews = (devices ?? []).flatMap(device => (device.screens ?? [])
    .filter(screen => screen.previewUpdatedAt).map(screen => ({ device, screen })))
    .sort((a, b) => latestGeneratedFirst(a.screen, b.screen)).slice(0, 6);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Dashboard</h1>
        {!!devices?.length && (
          <Button variant="outline" className="gap-2" onClick={generateAll}
            disabled={generating || !devices.some(device => device.enabled && device.screenCount)}>
            <RefreshCw size={15} className={generating ? 'animate-spin' : ''} aria-hidden />
            {generating ? 'Generating…' : 'Generate all'}
          </Button>
        )}
      </header>
      {generationNotice}
      {error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      {devices === null && (error ? (
        <Button variant="outline" onClick={() => { setError(''); void loadDevices(); }}>Try again</Button>
      ) : <p role="status" className="text-sm text-muted-foreground">Loading displays…</p>)}

      {devices?.length === 0 && (
        <Card className="grid justify-items-center gap-3 p-10 text-center">
          <Monitor size={26} className="text-muted-foreground" aria-hidden />
          <h2 className="text-lg font-semibold">Set up your first display</h2>
          <p className="text-sm text-muted-foreground">Add a device, then create a screen and generate its first image.</p>
          <Button asChild><Link to="/devices?add=1">Add your first device</Link></Button>
        </Card>
      )}

      {!!failed.length && (
        <section className="space-y-3" aria-labelledby="needs-attention">
          <h2 id="needs-attention" className="text-lg font-semibold">Needs attention</h2>
          <Card className="divide-y">
            {failed.map(device => (
              <Link key={device.id} to={`/devices/${device.id}?tab=history`}
                className="flex items-start gap-3 rounded-lg px-4 py-3 hover:bg-muted/60">
                <AlertCircle size={18} className="mt-0.5 shrink-0 text-destructive" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">{device.name} · Generation failed</div>
                  {device.latestRun?.errorMessage && <p className="mt-0.5 line-clamp-2 break-words text-sm text-muted-foreground">{device.latestRun.errorMessage}</p>}
                </div>
                <ArrowRight size={16} className="shrink-0 text-muted-foreground" aria-hidden />
              </Link>
            ))}
          </Card>
        </section>
      )}

      {!!devices?.length && (
        <section className="space-y-3" aria-labelledby="latest-previews">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="latest-previews" className="text-lg font-semibold">Latest previews</h2>
            <Link to="/devices" className="flex items-center gap-2 text-sm font-medium underline-offset-4 hover:underline">
              View all devices <ArrowRight size={15} aria-hidden />
            </Link>
          </div>
          {previews.length === 0 ? (
            <Card className="p-6 text-sm text-muted-foreground">Generate a screen image to see it here.</Card>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {previews.map(({ device, screen }) => (
                <Card key={screen.id} className="hover:bg-muted/40">
                  <Link to={`/devices/${device.id}#screen-${screen.id}`} className="block space-y-3 rounded-xl p-3">
                    <ScreenPreview screen={screen} />
                    <div className="px-1 pb-1">
                      <p className="break-words text-sm font-semibold">{device.name} · {screen.name}</p>
                      {screen.previewUpdatedAt && <time className="text-xs text-muted-foreground"
                        dateTime={screen.previewUpdatedAt}>{new Date(screen.previewUpdatedAt).toLocaleString()}</time>}
                    </div>
                  </Link>
                </Card>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
