import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Monitor, Pencil, Plus } from 'lucide-react';
import { api, type Device } from '../lib/api';
import { ActionMenu } from '../components/ActionMenu';
import { ScreenPreview, latestGeneratedFirst } from '../components/ScreenPreview';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';

export function DevicesPage() {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [search, setSearch] = useSearchParams();
  const [newDeviceName, setNewDeviceName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const adding = search.get('add') === '1';

  useEffect(() => { void loadDevices(); }, []);

  async function loadDevices() {
    try {
      setDevices(await api.getDevices());
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not load devices.');
    }
  }

  function setAdding(open: boolean) {
    setSearch(previous => {
      const next = new URLSearchParams(previous);
      if (open) next.set('add', '1');
      else next.delete('add');
      return next;
    }, { replace: true });
  }

  async function mutate(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not update the device.');
    } finally {
      await loadDevices();
      setBusy(false);
    }
  }

  function addDevice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newDeviceName.trim()) return;
    void mutate(async () => {
      await api.createDevice({ name: newDeviceName });
      setNewDeviceName('');
      setAdding(false);
    });
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Devices</h1>
        {!adding && devices?.length !== 0 && (
          <Button className="gap-2" onClick={() => setAdding(true)}><Plus size={16} aria-hidden /> Add device</Button>
        )}
      </header>
      {error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      {devices === null && (error ? (
        <Button variant="outline" onClick={() => { setError(''); void loadDevices(); }}>Try again</Button>
      ) : <p role="status" className="text-sm text-muted-foreground">Loading devices…</p>)}

      {adding && (
        <Card>
          <CardHeader><CardTitle>Add device</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={addDevice} className="flex flex-wrap items-end gap-3">
              <div className="min-w-44 flex-1 space-y-2">
                <Label htmlFor="deviceName">Device name</Label>
                <Input id="deviceName" autoFocus required value={newDeviceName}
                  onChange={event => setNewDeviceName(event.target.value)} />
              </div>
              <Button type="submit" disabled={busy || !newDeviceName.trim()}>Create device</Button>
              <Button type="button" variant="outline" onClick={() => setAdding(false)}>Cancel</Button>
            </form>
          </CardContent>
        </Card>
      )}

      {devices?.length === 0 && !adding && (
        <Card className="grid justify-items-center gap-3 p-10 text-center">
          <Monitor size={26} className="text-muted-foreground" aria-hidden />
          <h2 className="text-lg font-semibold">No devices configured</h2>
          <Button onClick={() => setAdding(true)}>Add your first device</Button>
        </Card>
      )}

      {!!devices?.length && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {devices.map(device => {
            const screens = [...(device.screens ?? [])].sort(latestGeneratedFirst);
            const screen = screens[0];
            const url = `/devices/${device.id}`;
            return (
              <Card key={device.id} className="flex min-w-0 flex-col gap-3 p-3">
                <Link to={url} className="block rounded-lg hover:opacity-90" aria-label={`Open ${device.name}`}>
                  <ScreenPreview screen={screen} />
                </Link>
                <div className="flex flex-wrap items-start justify-between gap-2 px-1">
                  <div className="min-w-0">
                    <h2 className="break-words text-base font-semibold">
                      <Link to={url} className="hover:underline">{device.name}</Link>
                    </h2>
                    {screen && <p className="break-words text-xs text-muted-foreground">
                      {screen.name}{screens.length > 1 ? ` · +${screens.length - 1} more` : ''}
                    </p>}
                  </div>
                  <span className="rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground">
                    {device.enabled ? 'Enabled' : 'Disabled'}
                  </span>
                </div>
                {screen?.previewUpdatedAt && <p className="px-1 text-xs text-muted-foreground">
                  Latest generated image · <time dateTime={screen.previewUpdatedAt}>{new Date(screen.previewUpdatedAt).toLocaleString()}</time>
                </p>}
                {device.latestRun?.status === 'failed' && (
                  <Link to={url + '?tab=history'} className="px-1 text-sm font-medium text-destructive hover:underline">
                    Last generation failed
                  </Link>
                )}
                <div className="mt-auto flex items-center justify-between gap-2 border-t pt-2">
                  <Button asChild size="sm" variant="outline" className="gap-2">
                    <Link to={url + '?tab=settings'} aria-label={`Edit device: ${device.name}`}>
                      <Pencil size={14} aria-hidden /> Edit device
                    </Link>
                  </Button>
                  <ActionMenu label={`Actions for ${device.name}`} actions={[
                    { label: 'Generate all screens', disabled: busy || !screens.length, run: () => void mutate(() => api.generateDevice(device.id)) },
                    { label: device.enabled ? 'Disable device' : 'Enable device', disabled: busy,
                      run: () => void mutate(() => api.updateDevice(device.id, { enabled: !device.enabled })) },
                    { label: 'Delete device', destructive: true, disabled: busy, run: () => {
                      if (window.confirm(`Delete “${device.name}” and all of its screens?`)) {
                        void mutate(() => api.deleteDevice(device.id));
                      }
                    } },
                  ]} />
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
