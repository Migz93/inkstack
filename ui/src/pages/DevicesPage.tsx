import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Monitor, Pencil, Plus } from 'lucide-react';
import { api, type Device } from '../lib/api';
import { FormDialog } from '../components/FormDialog';
import { useGenerationNotice } from '../components/GenerationNotice';
import { ActionMenu } from '../components/ActionMenu';
import { ScreenPreview, latestGeneratedFirst } from '../components/ScreenPreview';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';

function AddDeviceDialog({ onClose, onCreated, restoreFocus }: {
  onClose: () => void;
  onCreated: () => Promise<void>;
  restoreFocus: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !name.trim()) return;
    setSaving(true);
    setError('');
    try {
      await api.createDevice({ name: name.trim() });
      await onCreated();
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not create the device.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormDialog title="Add device" saving={saving} initialFocus={input} restoreFocus={restoreFocus} onClose={onClose}>
      <form onSubmit={create} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="deviceName">Device name</Label>
          <Input id="deviceName" ref={input} required disabled={saving} value={name}
            onChange={event => setName(event.target.value)} />
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={saving || !name.trim()}>{saving ? 'Creating…' : 'Create device'}</Button>
        </div>
      </form>
    </FormDialog>
  );
}

export function DevicesPage() {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [search, setSearch] = useSearchParams();
  const addButton = useRef<HTMLButtonElement>(null);
  const firstDeviceButton = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [generatingDevice, setGeneratingDevice] = useState<string>();
  const { generationNotice, setGenerationNotice } = useGenerationNotice();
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

  async function mutate(work: () => Promise<unknown>, generation?: Device) {
    setBusy(true);
    setError('');
    setGenerationNotice('');
    setGeneratingDevice(generation?.id);
    let completed = false;
    try {
      await work();
      completed = true;
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not update the device.');
    } finally {
      await loadDevices();
      setBusy(false);
      setGeneratingDevice(undefined);
      if (completed && generation) setGenerationNotice(`Generated screen images for “${generation.name}”.`);
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Devices</h1>
        {devices?.length !== 0 && (
          <Button ref={addButton} aria-haspopup="dialog" disabled={busy} className="gap-2" onClick={() => setAdding(true)}><Plus size={16} aria-hidden /> Add device</Button>
        )}
      </header>
      {generationNotice}
      {error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      {devices === null && (error ? (
        <Button variant="outline" onClick={() => { setError(''); void loadDevices(); }}>Try again</Button>
      ) : <p role="status" className="text-sm text-muted-foreground">Loading devices…</p>)}

      {adding && (
        <AddDeviceDialog onClose={() => setAdding(false)} onCreated={loadDevices}
          restoreFocus={() => (firstDeviceButton.current ?? addButton.current)?.focus()} />
      )}

      {devices?.length === 0 && (
        <Card className="grid justify-items-center gap-3 p-10 text-center">
          <Monitor size={26} className="text-muted-foreground" aria-hidden />
          <h2 className="text-lg font-semibold">No devices configured</h2>
          <Button ref={firstDeviceButton} aria-haspopup="dialog" onClick={() => setAdding(true)}>Add your first device</Button>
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
                {generatingDevice === device.id && <p role="status" className="px-1 text-xs text-muted-foreground">Generating…</p>}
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
                    { label: 'Generate all screens', disabled: busy || !screens.length, run: () => void mutate(() => api.generateDevice(device.id), device) },
                    { label: device.enabled ? 'Disable device' : 'Enable device', disabled: busy,
                      run: () => void mutate(() => api.updateDevice(device.id, { enabled: !device.enabled })) },
                    { label: 'Delete device', disabled: busy, confirmation: {
                      title: 'Delete device',
                      description: `Delete “${device.name}” and all of its screens?`,
                      confirmLabel: 'Delete device',
                      destructive: true,
                      onConfirm: () => mutate(() => api.deleteDevice(device.id)),
                      restoreFocus: () => (firstDeviceButton.current ?? addButton.current)?.focus(),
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
