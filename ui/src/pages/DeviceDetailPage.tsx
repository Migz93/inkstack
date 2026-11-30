import * as Tabs from '@radix-ui/react-tabs';
import { ChevronRight, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { AddScreenDialog } from '../components/AddScreenDialog';
import { useConfirmation } from '../components/ConfirmDialog';
import { DeviceHardware } from '../components/DeviceHardware';
import { DeviceHistory } from '../components/DeviceHistory';
import { DeviceSettings } from '../components/DeviceSettings';
import { useGenerationNotice } from '../components/GenerationNotice';
import { ScreenEditor } from '../components/ScreenEditor';
import { ScreenImagePreview } from '../components/ScreenPreview';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { api, type Device, type Screen, type Source, type TemplatePlugin } from '../lib/api';

const tabs = [{ id: 'screens', label: 'Screens' }, { id: 'hardware', label: 'Hardware' },
  { id: 'history', label: 'History' }, { id: 'settings', label: 'Settings' }];

function DeviceTabPanel({ value, title, titleRef, actions, children }: {
  value: string;
  title: string;
  titleRef?: Ref<HTMLHeadingElement>;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Tabs.Content value={value} className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 ref={titleRef} tabIndex={titleRef ? -1 : undefined} className="text-lg font-semibold">{title}</h2>
        {actions}
      </header>
      <Card className="min-w-0 p-4 sm:p-6">{children}</Card>
    </Tabs.Content>
  );
}

export function DeviceDetailPage() {
  const { id } = useParams<{ id: string }>();
  return id ? <DeviceDetail key={id} id={id} /> : null;
}

function DeviceDetail({ id }: { id: string }) {
  const [search, setSearch] = useSearchParams();
  const { hash } = useLocation();
  const [data, setData] = useState<{ device: Device; screens: Screen[]; templates: TemplatePlugin[]; sources: Source[]; fonts: string[] }>();
  const [error, setError] = useState('');
  const [working, setWorking] = useState<string>();
  const { generationNotice, setGenerationNotice } = useGenerationNotice();
  const [editing, setEditing] = useState<string>();
  const screensHeading = useRef<HTMLHeadingElement>(null);
  const { requestConfirmation, confirmationDialog } = useConfirmation();
  const tab = tabs.find(item => item.id === search.get('tab'))?.id ?? 'screens';

  useEffect(() => { void loadData(); }, [id]);

  const loaded = Boolean(data);
  useEffect(() => {
    if (loaded && hash.startsWith('#screen-') && tab === 'screens') {
      document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'nearest' });
    }
  }, [loaded, hash, tab]);

  async function loadData() {
    try {
      const [device, screens, templates, sources, fonts] = await Promise.all([
        api.getDevice(id), api.getScreens(id), api.getTemplatePlugins(), api.getSources(), api.getFonts(),
      ]);
      setData({ device, screens, templates, sources, fonts });
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not load this device.');
    }
  }

  function updateScreenLink(screenId: string, publicToken: string) {
    setData(current => current && {
      ...current,
      screens: current.screens.map(screen => screen.id === screenId ? { ...screen, publicToken } : screen),
    });
  }

  function changeTab(value: string) {
    setSearch(current => {
      const next = new URLSearchParams(current);
      next.set('tab', value);
      return next;
    }, { replace: true });
  }

  async function mutate(key: string, action: () => Promise<unknown>, successMessage?: string) {
    setWorking(key);
    setError('');
    setGenerationNotice('');
    let completed = false;
    try {
      await action();
      completed = true;
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not update this device.');
    } finally {
      await loadData();
      setWorking(undefined);
      if (completed && successMessage) setGenerationNotice(successMessage);
    }
  }

  function openNewScreen(screen: Screen) {
    setData(current => current && {
      ...current,
      screens: [...current.screens, screen].sort((a, b) => a.name.localeCompare(b.name)),
    });
    setEditing(screen.id);
  }

  const device = data?.device;
  const screens = data?.screens ?? [];
  const templates = data?.templates ?? [];
  const activeScreen = screens.find(screen => screen.id === editing);
  const alert = error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>;

  return (
    <div className="space-y-5">
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Link to="/devices" className="hover:underline">Devices</Link>
        <ChevronRight size={14} aria-hidden />
        <span aria-current="page" className="min-w-0 truncate">{device?.name ?? 'Device'}</span>
      </nav>
      {alert}
      {generationNotice}
      {confirmationDialog}
      {!device || !data ? (
        error ? <Button variant="outline" onClick={() => { setError(''); void loadData(); }}>Try again</Button>
          : <p role="status" className="text-sm text-muted-foreground">Loading device…</p>
      ) : (
        <>
          <header className="flex flex-wrap items-center gap-3">
            <h1 className="break-words text-2xl font-bold">{device.name}</h1>
            <span className="rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground">
              {device.enabled ? 'Enabled' : 'Disabled'}
            </span>
          </header>
          <Tabs.Root value={tab} onValueChange={changeTab} className="space-y-5">
            <Tabs.List aria-label="Device sections" className="flex flex-wrap gap-1 rounded-xl bg-muted p-1">
              {tabs.map(item => (
                <Tabs.Trigger key={item.id} value={item.id}
                  className="flex-1 rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-xs">
                  {item.label}
                </Tabs.Trigger>
              ))}
            </Tabs.List>
            <DeviceTabPanel value="screens" title="Screens" titleRef={screensHeading} actions={
              <div className="flex flex-wrap gap-2">
                {!!screens.length && <Button variant="outline" className="gap-2" disabled={!!working}
                  onClick={() => void mutate('all', () => api.generateDevice(id), 'Screen images generated.')}>
                  <RefreshCw size={15} aria-hidden className={working === 'all' ? 'animate-spin' : ''} />
                  {working === 'all' ? 'Generating…' : 'Generate all screens'}
                </Button>}
                <AddScreenDialog deviceId={id} templates={templates} disabled={!!working} onCreated={openNewScreen} />
              </div>
            }>
              {!screens.length ? <p className="text-sm text-muted-foreground">
                Add a screen to choose what this device will display.
              </p> : <div className="grid gap-4 lg:grid-cols-2">
                {screens.map(screen => (
                  <Card key={screen.id} id={`screen-${screen.id}`} className="scroll-mt-20 space-y-3 p-3 target:ring-2 target:ring-ring">
                    <ScreenImagePreview screen={screen} onLinkChanged={updateScreenLink} />
                    <div className="flex flex-wrap items-center gap-3 px-1">
                      <div className="min-w-0 flex-1 basis-28">
                        <h3 className="max-w-full text-base font-semibold">
                          <button type="button" id={`edit-screen-${screen.id}`}
                            className="inline-flex max-w-full cursor-pointer items-center rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring max-sm:min-h-11 pointer-coarse:min-h-11"
                            aria-haspopup="dialog" aria-description="Edit screen" onClick={() => setEditing(screen.id)}>
                            <span className="min-w-0 break-words underline decoration-muted-foreground underline-offset-4">{screen.name}</span>
                          </button>
                        </h3>
                        <p className="text-xs text-muted-foreground">
                          {screen.width} × {screen.height} · {templates.find(template => template.id === screen.templateId)?.name ?? screen.templateId}
                        </p>
                      </div>
                      <div className="ml-auto flex max-w-full shrink-0 flex-wrap justify-end gap-2">
                        <Button size="sm" variant="outline" className="gap-2" disabled={!!working}
                          aria-label={`${working === screen.id ? 'Generating' : 'Generate'} screen: ${screen.name}`}
                          onClick={() => void mutate(screen.id, () => api.generateScreen(screen.id), `Generated “${screen.name}”.`)}>
                          <RefreshCw size={14} aria-hidden className={working === screen.id ? 'animate-spin' : undefined} />
                          {working === screen.id ? 'Generating…' : 'Generate'}
                        </Button>
                        <Button size="sm" variant="outline" className="gap-2 text-destructive hover:bg-destructive/10"
                          aria-label={`Delete screen: ${screen.name}`} aria-haspopup="dialog" disabled={!!working}
                          onClick={event => {
                            const trigger = event.currentTarget;
                            requestConfirmation({
                              title: 'Delete screen',
                              description: `Delete “${screen.name}” and its generated image?`,
                              confirmLabel: 'Delete screen',
                              destructive: true,
                              onConfirm: () => mutate('delete', () => api.deleteScreen(screen.id)),
                              restoreFocus: () => (trigger.isConnected ? trigger : screensHeading.current)?.focus(),
                            });
                          }}>
                          <Trash2 size={14} aria-hidden /> Delete
                        </Button>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>}
            </DeviceTabPanel>
            <DeviceTabPanel value="hardware" title="Hardware">
              <DeviceHardware deviceId={id} screens={screens} />
            </DeviceTabPanel>
            <DeviceTabPanel value="history" title="Generation history">
              <DeviceHistory deviceId={id} screens={screens} />
            </DeviceTabPanel>
            <DeviceTabPanel value="settings" title="Device settings">
              <DeviceSettings device={device} fonts={data.fonts} onSaved={loadData} />
            </DeviceTabPanel>
          </Tabs.Root>
          {activeScreen && <ScreenEditor key={activeScreen.id} screen={activeScreen} templates={templates} sources={data.sources}
            fonts={data.fonts} deviceFont={device.defaultFontFamily} onClose={() => setEditing(undefined)} onUpdated={loadData} />}
        </>
      )}
    </div>
  );
}
