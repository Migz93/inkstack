import * as Tabs from '@radix-ui/react-tabs';
import { ChevronRight, Pencil, Plus, RefreshCw } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { ActionMenu } from '../components/ActionMenu';
import { DeviceHardware } from '../components/DeviceHardware';
import { DeviceHistory } from '../components/DeviceHistory';
import { DeviceSettings } from '../components/DeviceSettings';
import { ScreenEditor } from '../components/ScreenEditor';
import { ScreenPreview, previewUrl } from '../components/ScreenPreview';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { api, type Device, type Screen, type Source, type TemplatePlugin } from '../lib/api';

const tabs = [{ id: 'screens', label: 'Screens' }, { id: 'hardware', label: 'Hardware' },
  { id: 'history', label: 'History' }, { id: 'settings', label: 'Settings' }];
const newScreenDefaults = { name: '', width: '800', height: '480', templateId: '' };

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
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string>();
  const [draft, setDraft] = useState(newScreenDefaults);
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

  function changeTab(value: string) {
    setSearch(current => {
      const next = new URLSearchParams(current);
      next.set('tab', value);
      return next;
    }, { replace: true });
  }

  async function mutate(key: string, action: () => Promise<unknown>) {
    setWorking(key);
    setError('');
    try {
      await action();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not update this device.');
    } finally {
      await loadData();
      setWorking(undefined);
    }
  }

  function addScreen(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.name.trim()) return;
    void mutate('add', async () => {
      const screen = await api.createScreen(id, { ...draft, width: Number(draft.width), height: Number(draft.height) });
      setDraft(newScreenDefaults);
      setAdding(false);
      setEditing(screen.id);
    });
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
            <Tabs.Content value="screens" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-semibold">Screens</h2>
                <div className="flex flex-wrap gap-2">
                  {!!screens.length && <Button variant="outline" className="gap-2" disabled={!!working}
                    onClick={() => void mutate('all', () => api.generateDevice(id))}>
                    <RefreshCw size={15} aria-hidden className={working === 'all' ? 'animate-spin' : ''} />
                    {working === 'all' ? 'Generating…' : 'Generate all screens'}
                  </Button>}
                  {!adding && <Button className="gap-2" onClick={() => setAdding(true)}>
                    <Plus size={16} aria-hidden /> Add screen
                  </Button>}
                </div>
              </div>

              {adding && (
                <Card>
                  <CardHeader><CardTitle>Add screen</CardTitle></CardHeader>
                  <CardContent>
                    <form onSubmit={addScreen} className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-2"><Label htmlFor="screen-name">Screen name</Label>
                        <Input id="screen-name" autoFocus required value={draft.name}
                          onChange={event => setDraft({ ...draft, name: event.target.value })} />
                      </div>
                      <div className="space-y-2"><Label htmlFor="screen-template-new">Template</Label>
                        <select id="screen-template-new" required value={draft.templateId}
                          className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                          onChange={event => setDraft({ ...draft, templateId: event.target.value })}>
                          <option value="">Choose a template</option>
                          {templates.filter(template => template.enabled).map(template => (
                            <option key={template.id} value={template.id}>{template.name}</option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-2"><Label htmlFor="screen-width">Width (px)</Label>
                        <Input id="screen-width" type="number" min={1} required value={draft.width}
                          onChange={event => setDraft({ ...draft, width: event.target.value })} />
                      </div>
                      <div className="space-y-2"><Label htmlFor="screen-height">Height (px)</Label>
                        <Input id="screen-height" type="number" min={1} required value={draft.height}
                          onChange={event => setDraft({ ...draft, height: event.target.value })} />
                      </div>
                      <div className="flex gap-2 sm:col-span-2">
                        <Button type="submit" disabled={!!working}>Create screen</Button>
                        <Button type="button" variant="outline" onClick={() => setAdding(false)}>Cancel</Button>
                      </div>
                    </form>
                  </CardContent>
                </Card>
              )}

              {!adding && !screens.length && <Card className="p-6 text-sm text-muted-foreground">
                Add a screen to choose what this device will display.
              </Card>}
              <div className="grid gap-4 lg:grid-cols-2">
                {screens.map(screen => (
                  <Card key={screen.id} id={`screen-${screen.id}`} className="scroll-mt-20 space-y-3 p-3 target:ring-2 target:ring-ring">
                    {screen.previewUpdatedAt ? (
                      <a href={previewUrl(screen)} target="_blank" rel="noreferrer" className="block rounded-lg hover:opacity-90"
                        aria-label={`Open latest generated image for ${screen.name}`}>
                        <ScreenPreview screen={screen} />
                      </a>
                    ) : <ScreenPreview screen={screen} />}
                    <div className="flex flex-wrap items-center justify-between gap-3 px-1">
                      <div className="min-w-0">
                        <h3 className="break-words text-base font-semibold">{screen.name}</h3>
                        <p className="text-xs text-muted-foreground">
                          {screen.width} × {screen.height} · {templates.find(template => template.id === screen.templateId)?.name ?? screen.templateId}
                        </p>
                        {working === screen.id && <p role="status" className="text-xs text-muted-foreground">Updating screen…</p>}
                      </div>
                      <div className="flex items-center gap-1">
                        <Button id={`edit-screen-${screen.id}`} size="sm" variant="outline" className="gap-2" onClick={() => setEditing(screen.id)}
                          aria-label={`Edit screen: ${screen.name}`}>
                          <Pencil size={14} aria-hidden /> Edit
                        </Button>
                        <ActionMenu label={`Actions for ${screen.name}`} actions={[
                          { label: 'Generate this screen', disabled: !!working, run: () => void mutate(screen.id, () => api.generateScreen(screen.id)) },
                          { label: 'Delete screen', destructive: true, disabled: !!working, run: () => {
                            if (window.confirm(`Delete “${screen.name}”?`)) void mutate(screen.id, () => api.deleteScreen(screen.id));
                          } },
                        ]} />
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            </Tabs.Content>
            <Tabs.Content value="hardware"><DeviceHardware deviceId={id} screens={screens} /></Tabs.Content>
            <Tabs.Content value="history"><DeviceHistory deviceId={id} screens={screens} /></Tabs.Content>
            <Tabs.Content value="settings"><DeviceSettings device={device} fonts={data.fonts} onSaved={loadData} /></Tabs.Content>
          </Tabs.Root>
          {activeScreen && <ScreenEditor key={activeScreen.id} screen={activeScreen} templates={templates} sources={data.sources}
            fonts={data.fonts} deviceFont={device.defaultFontFamily} onClose={() => setEditing(undefined)} onUpdated={loadData} />}
        </>
      )}
    </div>
  );
}
