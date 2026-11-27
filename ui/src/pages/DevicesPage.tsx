import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, ChevronRight, Monitor, Pause, Play, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { api, type Device } from '../lib/api';
import { FormDialog } from '../components/FormDialog';
import { useGenerationNotice } from '../components/GenerationNotice';
import { useConfirmation } from '../components/ConfirmDialog';
import { DeviceScreenCarousel } from '../components/DeviceScreenCarousel';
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
  const { requestConfirmation, confirmationDialog } = useConfirmation();
  const [generating, setGenerating] = useState<string>();
  const { generationNotice, setGenerationNotice } = useGenerationNotice();
  const [error, setError] = useState('');
  const adding = search.get('add') === '1';
  const failed = (devices ?? []).filter(device => device.latestRun?.status === 'failed')
    .sort((a, b) => (b.latestRun?.startedAt ?? '').localeCompare(a.latestRun?.startedAt ?? ''));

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

  async function mutate(work: () => Promise<unknown>, generation?: Device | 'all') {
    setBusy(true);
    setError('');
    setGenerationNotice('');
    setGenerating(generation === 'all' ? 'all' : generation?.id);
    let completed = false;
    try {
      await work();
      completed = true;
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not update the device.');
    } finally {
      await loadDevices();
      setBusy(false);
      setGenerating(undefined);
      if (completed && generation) {
        setGenerationNotice(generation === 'all' ? 'Screen images generated.' : `Generated screen images for “${generation.name}”.`);
      }
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Devices</h1>
        {!!devices?.length && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className="gap-2"
              disabled={busy || !devices.some(device => device.enabled && device.screenCount)}
              onClick={() => void mutate(api.generateAll, 'all')}>
              <RefreshCw size={15} className={generating === 'all' ? 'animate-spin' : undefined} aria-hidden />
              {generating === 'all' ? 'Generating…' : 'Generate all'}
            </Button>
            <Button ref={addButton} aria-haspopup="dialog" disabled={busy} className="gap-2" onClick={() => setAdding(true)}>
              <Plus size={16} aria-hidden /> Add device
            </Button>
          </div>
        )}
      </header>
      {generationNotice}
      {confirmationDialog}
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
          <p className="text-sm text-muted-foreground">Add a device, then create a screen and generate its first image.</p>
          <Button ref={firstDeviceButton} aria-haspopup="dialog" onClick={() => setAdding(true)}>Add your first device</Button>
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
        <div className="space-y-4">
          {devices.map(device => {
            const screens = device.screens ?? [];
            const url = `/devices/${device.id}`;
            const headingId = `device-${device.id}`;
            return (
              <Card key={device.id} role="region" aria-labelledby={headingId}
                className="grid min-w-0 md:grid-cols-[11rem_minmax(0,1fr)] lg:grid-cols-[12rem_minmax(0,1fr)]">
                <header className="space-y-3 border-b p-4 md:border-r md:border-b-0">
                  <div className="min-w-0 space-y-1 px-1">
                    <h2 id={headingId} className="break-words text-lg font-semibold">
                      <Link to={url}
                        className="inline-flex max-w-full items-center gap-1.5 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring max-sm:min-h-11 pointer-coarse:min-h-11">
                        <span className="min-w-0 break-words underline decoration-muted-foreground underline-offset-4">{device.name}</span>
                        <ChevronRight size={16} className="shrink-0 text-muted-foreground" aria-hidden />
                      </Link>
                    </h2>
                    {!device.enabled && <p className="text-xs text-muted-foreground">Generation paused</p>}
                  </div>
                  <div className="grid grid-cols-2 gap-2 md:grid-cols-1">
                    <Button size="sm" variant="outline" className="justify-start gap-2" disabled={busy || !screens.length}
                      aria-label={`Generate screens for ${device.name}`}
                      onClick={() => void mutate(() => api.generateDevice(device.id), device)}>
                      <RefreshCw size={14} aria-hidden className={generating === device.id ? 'animate-spin' : undefined} />
                      {generating === device.id ? 'Generating…' : 'Generate'}
                    </Button>
                    <Button size="sm" variant="outline" className="justify-start gap-2" disabled={busy}
                      aria-label={`${device.enabled ? 'Disable' : 'Enable'} device: ${device.name}`}
                      title={device.enabled ? 'Pause scheduled generation and skip this device in Generate all' : 'Resume scheduled generation and include this device in Generate all'}
                      onClick={() => void mutate(() => api.updateDevice(device.id, { enabled: !device.enabled }))}>
                      {device.enabled ? <Pause size={14} aria-hidden /> : <Play size={14} aria-hidden />}
                      {device.enabled ? 'Disable' : 'Enable'}
                    </Button>
                    <Button size="sm" variant="outline" className="justify-start gap-2 text-destructive hover:bg-destructive/10"
                      aria-label={`Delete device: ${device.name}`} aria-haspopup="dialog" disabled={busy}
                      onClick={event => {
                        const trigger = event.currentTarget;
                        requestConfirmation({
                          title: 'Delete device',
                          description: `Delete “${device.name}” and all of its screens?`,
                          confirmLabel: 'Delete device',
                          destructive: true,
                          onConfirm: () => mutate(() => api.deleteDevice(device.id)),
                          restoreFocus: () => (trigger.isConnected ? trigger : firstDeviceButton.current ?? addButton.current)?.focus(),
                        });
                      }}>
                      <Trash2 size={14} aria-hidden /> Delete
                    </Button>
                  </div>
                </header>
                <div className="min-w-0 p-3"><DeviceScreenCarousel screens={screens} /></div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
