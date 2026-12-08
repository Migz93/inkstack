import { AiImageSourceFields, initialImageConfig } from '../components/AiImageSourceFields';
import { compositeImageProviders } from '../../../src/types/aiImages';
import * as Dialog from '@radix-ui/react-dialog';
import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { useConfirmation } from '../components/ConfirmDialog';
import { api, Source, ProviderPlugin } from '../lib/api';
import {
  calendarFeedColours, calendarFeedColourValues, resolveCalendarFeedColour, type CalendarFeedColour,
} from '../../../src/types/calendarFeedColours';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Card, CardContent } from '../components/ui/card';
import { CalendarDays, Clock, CloudSun, Database, Image, Monitor, Pause, Play, Plus, Trash2, X, type LucideIcon } from 'lucide-react';

const categories = new Map<string, { label: string; icon: LucideIcon }>([
  ['weather', { label: 'Weather', icon: CloudSun }],
  ['calendar', { label: 'Calendar', icon: CalendarDays }],
  ['image', { label: 'Image', icon: Image }],
  ['date_time', { label: 'Date and time', icon: Clock }],
  ['custom', { label: 'Custom', icon: Database }],
]);
const categoryOrder = Array.from(categories.keys());
const smbConnectionFields = new Set(['server', 'share', 'username', 'password']);

function editorConfig(source?: Source) {
  if (!source) return {};
  if (source.providerId !== 'smb_folder') return source.config;
  const { domain, username, ...config } = source.config;
  if (typeof username === 'string' && typeof domain === 'string' && domain.trim()) {
    return { ...config, username: domain.trim() + '\\' + username.trim() };
  }
  return source.config;
}

function colourName(colour: CalendarFeedColour) {
  return colour[0].toUpperCase() + colour.slice(1).replace('-', ' ');
}

function CalendarColourPicker({ sourceId, value, onChange }: {
  sourceId?: string;
  value: CalendarFeedColour | null;
  onChange: (colour: CalendarFeedColour | null) => void;
}) {
  const automaticColour = sourceId ? resolveCalendarFeedColour(sourceId, null) : null;

  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="text-sm font-medium">Calendar feed colour</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {[null, ...calendarFeedColours].map(colour => {
          const swatch = colour ?? automaticColour;
          return (
            <label key={colour ?? 'automatic'} className="cursor-pointer">
              <input type="radio" name="calendarFeedColour" value={colour ?? ''} className="peer sr-only"
                checked={value === colour} onChange={() => onChange(colour)} />
              <span className="flex min-h-11 items-center gap-2 rounded-lg border px-2 text-sm peer-checked:border-primary peer-checked:bg-muted peer-checked:ring-1 peer-checked:ring-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring peer-disabled:opacity-50">
                <span className="size-5 shrink-0 rounded-sm border border-foreground/20 bg-muted" aria-hidden="true"
                  style={swatch ? { backgroundColor: calendarFeedColourValues[swatch] } : undefined} />
                {colour ? colourName(colour) : 'Automatic'}
              </span>
            </label>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">Six-colour e-ink displays blend some shades.</p>
    </fieldset>
  );
}

function SourceFields({ plugin, prefix, config, onChange, isEditing }: {
  plugin: ProviderPlugin;
  prefix: string;
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
  isEditing: boolean;
}) {
  const isSmb = plugin.id === 'smb_folder';
  const fields = isSmb ? plugin.fields.filter(field => smbConnectionFields.has(field.id)) : plugin.fields;
  return (
    <div className="grid gap-4 border-t pt-4 md:grid-cols-2">
      {fields.map(field => {
        const id = prefix + field.id;
        const value = config[field.id] ?? field.default;
        const setValue = (next: unknown) => onChange({ ...config, [field.id]: next });
        return (
          <div key={id} className="space-y-2">
            <Label htmlFor={id}>{field.label}</Label>
            {field.type === 'enum' ? (
              <select id={id} value={typeof value === 'string' ? value : ''}
                className="block w-full rounded-md border bg-background p-2"
                onChange={event => setValue(event.target.value)} required={field.required}>
                <option value="">Select…</option>
                {field.options?.map(option => <option key={option} value={option}>{option}</option>)}
              </select>
            ) : field.type === 'boolean' ? (
              <input type="checkbox" id={id} checked={value === true}
                onChange={event => setValue(event.target.checked)} />
            ) : (
              <Input id={id} required={field.required && !(isEditing && field.type === 'secret')}
                placeholder={isEditing && field.type === 'secret' ? 'Leave blank to keep saved value'
                  : isSmb && field.id === 'username' ? 'username or DOMAIN\\username' : undefined}
                type={field.type === 'number' ? 'number' : field.type === 'secret' ? 'password' : 'text'}
                step={field.type === 'number' ? 'any' : undefined}
                value={typeof value === 'string' || typeof value === 'number' ? value : ''}
                onChange={event => setValue(field.type === 'number'
                  ? (event.target.value === '' ? undefined : event.target.valueAsNumber)
                  : event.target.value)} />
            )}
          </div>
        );
      })}
    </div>
  );
}

function SourceEditor({ source, sources, plugins, onClose, onSaved, restoreFocus }: {
  source?: Source;
  sources: Source[];
  plugins: ProviderPlugin[];
  onClose: () => void;
  restoreFocus: () => void;
  onSaved: () => Promise<void>;
}) {
  const nameInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(source?.name ?? '');
  const [providerId, setProviderId] = useState(source?.providerId ?? '');
  const [config, setConfig] = useState(() => editorConfig(source));
  const [calendarColour, setCalendarColour] = useState(source?.calendarColour ?? null);
  const plugin = plugins.find(item => item.id === providerId);
  const isSmb = plugin?.id === 'smb_folder';
  const isCalendar = (source?.category ?? plugin?.category) === 'calendar';
  const prefix = source ? 'edit-' : 'new-';
  const nameId = source ? 'editSourceName' : 'sourceName';
  const providerIdField = source ? 'editProviderType' : 'providerType';
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [testing, setTesting] = useState(false);
  const [connectionResult, setConnectionResult] = useState('');
  const [browsing, setBrowsing] = useState(false);
  const [folderPicker, setFolderPicker] = useState<{ path: string; folders: string[] }>();
  const busy = saving || testing || browsing;

  function changeConfig(next: Record<string, unknown>) {
    setConfig(next);
    setFolderPicker(undefined);
    setConnectionResult('');
    setError('');
  }

  async function testConnection() {
    if (busy) return;
    setTesting(true);
    setFolderPicker(undefined);
    setError('');
    setConnectionResult('');
    try {
      const { photoCount } = await api.testSource(providerId, config, source?.id);
      setConnectionResult(photoCount === null
        ? 'Connected. Could not count all photos. Browse to choose a folder.'
        : `Connected. ${photoCount} supported ${photoCount === 1 ? 'photo' : 'photos'} found.`);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not test the connection.');
    } finally {
      setTesting(false);
    }
  }

  async function browseFolder(path: string) {
    if (busy) return;
    setBrowsing(true);
    setError('');
    try {
      const { folders } = await api.browseSmbFolders({ ...config, folder: path }, source?.id);
      setFolderPicker({ path, folders });
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not browse the share.');
    } finally {
      setBrowsing(false);
    }
  }

  function chooseFolder(path: string) {
    setConfig({ ...config, folder: path });
    setFolderPicker(undefined);
    setConnectionResult('');
    setError('');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || (!source && !plugin?.enabled) || busy) return;
    setError('');
    setSaving(true);
    try {
      const settings = { name, config, ...(isCalendar ? { calendarColour } : {}) };
      if (source) await api.updateSource(source.id, settings);
      else await api.createSource({ ...settings, providerId });
      await onSaved();
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not save the source.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog.Root open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-slate-950/40" />
        <Dialog.Content aria-describedby={undefined}
          onOpenAutoFocus={event => {
            event.preventDefault();
            nameInput.current?.focus();
          }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            restoreFocus();
          }}
          className="dialog-panel z-50 max-w-2xl">
          <div className="flex items-center justify-between gap-3 border-b px-5 py-4 short:py-1.5">
            <Dialog.Title className="min-w-0 break-words text-lg font-semibold short:max-h-[28dvh] short:overflow-y-auto">{source ? `Edit source: ${source.name}` : 'Add Source'}</Dialog.Title>
            <Dialog.Close asChild>
              <Button type="button" size="icon" variant="ghost" aria-label="Close editor" disabled={busy}>
                <X size={18} aria-hidden />
              </Button>
            </Dialog.Close>
          </div>
          <form onSubmit={save} className="flex min-h-0 flex-col">
            <div className="min-h-0 overflow-y-auto overscroll-contain px-5 py-5">
              <fieldset disabled={busy} className="min-w-0 space-y-4">
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor={nameId}>Source Name</Label>
                    <Input id={nameId} ref={nameInput} value={name} required
                      onChange={event => setName(event.target.value)} />
                  </div>
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor={providerIdField}>Provider Type</Label>
                    {source ? (
                      <Input id={providerIdField} value={plugin?.name ?? source.providerId} disabled className="bg-muted" />
                    ) : (
                      <select id={providerIdField} value={providerId} required
                        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                        onChange={event => {
                          const selected = plugins.find(item => item.id === event.target.value);
                          setProviderId(event.target.value);
                          changeConfig(selected?.isBuiltIn && compositeImageProviders.includes(selected.id)
                            ? initialImageConfig(selected.id) : {});
                        }}>
                        <option value="">Choose a provider</option>
                        {plugins.filter(item => item.enabled).map(item => (
                          <option key={item.id} value={item.id}>{item.name} ({item.category})</option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
                {plugin && (plugin.isBuiltIn && compositeImageProviders.includes(plugin.id) ?
                  <AiImageSourceFields key={plugin.id} providerId={plugin.id} sourceId={source?.id} sources={sources}
                    prefix={prefix} config={config} onChange={changeConfig} /> :
                  <SourceFields plugin={plugin} prefix={prefix} config={config} onChange={changeConfig} isEditing={Boolean(source)} />)}
                {plugin?.connectionTest && (
                  <div className="flex flex-wrap items-center gap-3">
                    <Button type="button" variant="outline" onClick={() => void testConnection()}>
                      {testing ? 'Testing…' : 'Test connection'}
                    </Button>
                    {isSmb && !folderPicker && (
                      <Button type="button" variant="outline" onClick={() => void browseFolder('')}>
                        {browsing ? 'Opening…' : 'Browse folders'}
                      </Button>
                    )}
                    {connectionResult && <p role="status" className="text-sm text-muted-foreground">{connectionResult}</p>}
                  </div>
                )}
                {isSmb && (
                  <p className="break-all text-sm text-muted-foreground">
                    Folder <span className="ml-1 font-medium text-foreground">{typeof config.folder === 'string' && config.folder || 'Share root'}</span>
                  </p>
                )}
                {folderPicker && (
                  <div className="space-y-3 rounded-lg border p-3" aria-label="SMB folder picker" aria-busy={browsing}>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button type="button" size="sm" variant="outline" disabled={!folderPicker.path}
                        onClick={() => void browseFolder(folderPicker.path.split('/').slice(0, -1).join('/'))}>
                        Up one folder
                      </Button>
                      <p className="min-w-0 break-all text-sm font-medium">{folderPicker.path || 'Share root'}</p>
                    </div>
                    {folderPicker.folders.length > 0 ? (
                      <ul className="max-h-48 space-y-1 overflow-y-auto">
                        {folderPicker.folders.map(folder => (
                          <li key={folder}>
                            <Button type="button" size="sm" variant="ghost" className="h-auto w-full justify-start whitespace-normal break-all text-left"
                              onClick={() => void browseFolder([folderPicker.path, folder].filter(Boolean).join('/'))}>
                              {folder}
                            </Button>
                          </li>
                        ))}
                      </ul>
                    ) : <p className="text-sm text-muted-foreground">No subfolders</p>}
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" size="sm" onClick={() => chooseFolder(folderPicker.path)}>Use this folder</Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => setFolderPicker(undefined)}>Close browser</Button>
                    </div>
                  </div>
                )}
                {isCalendar && (
                  <CalendarColourPicker sourceId={source?.id} value={calendarColour} onChange={setCalendarColour} />
                )}
              </fieldset>
            </div>
            {error && <p role="alert" className="px-5 pb-3 text-sm text-destructive">{error}</p>}
            <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t px-5 py-3 short:py-1.5">
              <Dialog.Close asChild><Button type="button" variant="outline" disabled={busy}>Cancel</Button></Dialog.Close>
              <Button type="submit" disabled={busy || !name.trim() || (!source && !plugin?.enabled)}>
                {saving ? 'Saving…' : source ? 'Save source' : 'Create Source'}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function SourceUsageDialog({ source, onClose, restoreFocus }: {
  source: Source;
  onClose: () => void;
  restoreFocus: () => void;
}) {
  const screens = source.usedBy ?? [];
  const devices = new Map<string, typeof screens>();
  for (const screen of screens) {
    const deviceScreens = devices.get(screen.deviceId) ?? [];
    deviceScreens.push(screen);
    devices.set(screen.deviceId, deviceScreens);
  }

  return (
    <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-slate-950/40" />
        <Dialog.Content
          onCloseAutoFocus={event => {
            event.preventDefault();
            restoreFocus();
          }}
          className="dialog-panel z-50 max-w-md">
          <div className="flex shrink-0 items-center justify-between gap-3 border-b px-5 py-4 short:py-1.5">
            <Dialog.Title className="min-w-0 break-words text-lg font-semibold short:max-h-[28dvh] short:overflow-y-auto">Used by · {source.name}</Dialog.Title>
            <Dialog.Close asChild>
              <Button type="button" variant="ghost" size="icon" className="shrink-0" aria-label="Close source usage">
                <X size={18} aria-hidden />
              </Button>
            </Dialog.Close>
          </div>
          <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain px-5 py-4">
            <Dialog.Description className="text-sm text-muted-foreground">
              {screens.length
                ? `${screens.length} ${screens.length === 1 ? 'screen' : 'screens'} across ${devices.size} ${devices.size === 1 ? 'device' : 'devices'}`
                : 'No screens use this source.'}
            </Dialog.Description>
            {Array.from(devices, ([deviceId, deviceScreens]) => (
              <section key={deviceId} className="space-y-1 border-t pt-3">
                <h3 className="break-words text-sm font-semibold">{deviceScreens[0].deviceName}</h3>
                <ul>
                  {deviceScreens.map(screen => (
                    <li key={screen.screenId}>
                      <Link to={`/devices/${deviceId}#screen-${screen.screenId}`}
                        className="flex min-h-11 items-center rounded-sm text-sm underline underline-offset-4 hover:text-muted-foreground">
                        <span className="min-w-0 break-words">{screen.screenName}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function SourcesPage() {
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [sources, setSources] = useState<Source[]>([]);
  const [plugins, setPlugins] = useState<ProviderPlugin[]>([]);
  const [loading, setLoading] = useState(true);
  const [editor, setEditor] = useState<{ source?: Source; trigger: HTMLButtonElement } | null>(null);
  const [usage, setUsage] = useState<{ source: Source; trigger: HTMLButtonElement } | null>(null);
  const [togglingSource, setTogglingSource] = useState<string>();
  const addButton = useRef<HTMLButtonElement>(null);
  const { requestConfirmation, confirmationDialog } = useConfirmation();

  function openAdd(event: MouseEvent<HTMLButtonElement>) {
    setEditor({ trigger: event.currentTarget });
  }

  function restoreFocus(trigger: HTMLButtonElement) {
    (trigger.isConnected ? trigger : addButton.current)?.focus();
  }

  useEffect(() => {
    void loadData();
  }, []);

  async function loadData() {
    try {
      const [sourcesData, pluginsData] = await Promise.all([
        api.getSources(),
        api.getProviderPlugins(),
      ]);
      setSources(sourcesData);
      setPlugins(pluginsData);
      setError('');
      setLoadError('');
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load sources.');
    } finally {
      setLoading(false);
    }
  }

  async function handleToggleEnabled(source: Source) {
    if (togglingSource) return;
    setTogglingSource(source.id);
    setError('');
    try {
      const updated = await api.updateSource(source.id, { enabled: !source.enabled });
      setSources(current => current.map(item => item.id === source.id ? { ...updated, usedBy: item.usedBy } : item));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the source.');
    } finally {
      setTogglingSource(undefined);
    }
  }

  if (loading) {
    return <div className="text-muted-foreground">Loading...</div>;
  }

  const sortedSources = [...sources].sort((a, b) => {
    const aIndex = categoryOrder.indexOf(a.category);
    const bIndex = categoryOrder.indexOf(b.category);
    return (aIndex < 0 ? categoryOrder.length : aIndex) - (bIndex < 0 ? categoryOrder.length : bIndex);
  });
  const providerNames = new Map(plugins.map(provider => [provider.id, provider.name]));
  const mutating = Boolean(togglingSource);
  const actionClass = 'h-8 justify-start gap-1.5 px-2 max-sm:h-11 pointer-coarse:h-11';

  return (
    <div className="space-y-6">
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {loadError && <div className="flex flex-wrap items-center gap-3">
        <p role="alert" className="text-destructive">{loadError}</p>
        <Button variant="outline" disabled={mutating} onClick={() => { setLoading(true); void loadData(); }}>Try again</Button>
      </div>}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Sources</h1>
        <Button id="add-source" ref={addButton} aria-haspopup="dialog" onClick={openAdd} disabled={mutating || (!!loadError && plugins.length === 0)}>
          <Plus className="mr-2 h-4 w-4" aria-hidden />
          Add Source
        </Button>
      </header>

      {editor && <SourceEditor source={editor.source} sources={sources} plugins={plugins}
        onClose={() => setEditor(null)} onSaved={loadData}
        restoreFocus={() => restoreFocus(editor.trigger)} />}
      {usage && <SourceUsageDialog source={usage.source} onClose={() => setUsage(null)}
        restoreFocus={() => restoreFocus(usage.trigger)} />}
      {confirmationDialog}

      {sources.length === 0 ? !loadError && (
        <Card>
          <CardContent className="py-12 text-center">
            <p className="mb-4 text-muted-foreground">No sources configured yet</p>
            <Button aria-haspopup="dialog" onClick={openAdd}>
              <Plus className="mr-2 h-4 w-4" aria-hidden />
              Add First Source
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))]">
          {sortedSources.map(source => {
            const category = categories.get(source.category);
            const CategoryIcon = category?.icon ?? Database;
            const colour = source.category === 'calendar' ? resolveCalendarFeedColour(source.id, source.calendarColour) : null;
            const swatchLabel = colour ? colourName(colour) + (source.calendarColour === null ? ' (automatic)' : '') : '';
            const headingId = `source-${source.id}`;
            const screenCount = source.usedBy?.length ?? 0;
            const toggleLabel = source.enabled ? 'Disable' : 'Enable';
            return (
              <Card key={source.id} role="region" aria-labelledby={headingId}
                className="grid min-w-0 grid-cols-[6.5rem_minmax(0,1fr)]">
                <div role="group" aria-label={`Actions for ${source.name}`} className="grid content-center gap-1 border-r p-2">
                  <Button variant="outline" size="sm" className={actionClass}
                    aria-haspopup="dialog" aria-label={`Used by: ${source.name}`}
                    onClick={event => setUsage({ source, trigger: event.currentTarget })}>
                    <Monitor size={14} className="shrink-0" aria-hidden /> Used by
                  </Button>
                  <Button variant="outline" size="sm" className={`${actionClass} aria-disabled:opacity-60`}
                    aria-label={`${toggleLabel} source: ${source.name}`} aria-disabled={mutating}
                    onClick={() => void handleToggleEnabled(source)}>
                    {source.enabled ? <Pause size={14} className="shrink-0" aria-hidden /> : <Play size={14} className="shrink-0" aria-hidden />}
                    {toggleLabel}
                  </Button>
                  <Button variant="outline" size="sm" className={`${actionClass} text-destructive hover:bg-destructive/10`}
                    aria-haspopup="dialog" aria-label={`Delete source: ${source.name}`} disabled={mutating}
                    onClick={event => {
                      const trigger = event.currentTarget;
                      requestConfirmation({
                        title: 'Delete source',
                        description: screenCount
                          ? `Delete “${source.name}”? This will remove it from ${screenCount} ${screenCount === 1 ? 'screen' : 'screens'}.`
                          : `Delete “${source.name}”?`,
                        confirmLabel: 'Delete source',
                        destructive: true,
                        onConfirm: async () => {
                          await api.deleteSource(source.id);
                          setSources(current => current.filter(item => item.id !== source.id));
                          setError('');
                        },
                        restoreFocus: () => restoreFocus(trigger),
                      });
                    }}>
                    <Trash2 size={14} className="shrink-0" aria-hidden /> Delete
                  </Button>
                </div>
                <div className="flex min-w-0 flex-col items-start justify-center gap-1 p-3">
                  <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                    <CategoryIcon size={14} className="shrink-0" aria-hidden />
                    <span className="min-w-0 break-words">{category?.label ?? source.category}</span>
                    {colour && (
                      <span role="img" aria-label={`Calendar feed colour: ${swatchLabel}`} title={swatchLabel}
                        className="size-3 shrink-0 rounded-xs border border-foreground/20"
                        style={{ backgroundColor: calendarFeedColourValues[colour] }} />
                    )}
                  </p>
                  <h2 id={headingId} className="max-w-full text-base font-semibold">
                    <button type="button" id={`edit-source-${source.id}`}
                      className="inline-flex max-w-full cursor-pointer items-center rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-50 max-sm:min-h-11 pointer-coarse:min-h-11"
                      aria-haspopup="dialog" aria-description="Edit source" disabled={mutating}
                      onClick={event => setEditor({ source, trigger: event.currentTarget })}>
                      <span className="min-w-0 break-words underline decoration-muted-foreground underline-offset-4">{source.name}</span>
                    </button>
                  </h2>
                  <p className="max-w-full break-words text-sm text-muted-foreground">{providerNames.get(source.providerId) ?? source.providerId}</p>
                  {source.aiAttempt?.error && <p className="max-w-full break-words text-sm text-destructive">Last AI attempt failed: {source.aiAttempt.error}</p>}
                  <p aria-live="polite" className="mt-1 rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground">
                    {source.enabled ? 'Enabled' : 'Disabled'}
                  </p>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
