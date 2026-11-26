import * as Dialog from '@radix-ui/react-dialog';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ActionMenu } from '../components/ActionMenu';
import { api, Source, ProviderPlugin } from '../lib/api';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../components/ui/card';
import { Pencil, Plus, X } from 'lucide-react';

function SourceFields({ plugin, prefix, config, onChange }: {
  plugin: ProviderPlugin;
  prefix: string;
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}) {
  return (
    <div className="grid gap-4 border-t pt-4 md:grid-cols-2">
      {plugin.fields.map(field => {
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
              <Input id={id} required={field.required}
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

function SourceEditor({ source, plugin, onClose, onSaved }: {
  source: Source;
  plugin?: ProviderPlugin;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const nameInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(source.name);
  const [config, setConfig] = useState(source.config);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || saving) return;
    setError('');
    setSaving(true);
    try {
      await api.updateSource(source.id, { name, config });
      await onSaved();
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not update the source.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog.Root open onOpenChange={open => { if (!open && !saving) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-slate-950/40" />
        <Dialog.Content aria-describedby={undefined}
          onOpenAutoFocus={event => {
            event.preventDefault();
            nameInput.current?.focus();
          }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            document.getElementById('edit-source-' + source.id)?.focus();
          }}
          className="fixed left-1/2 top-1/2 z-50 flex max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border bg-card shadow-xl">
          <div className="flex items-center justify-between gap-3 border-b px-5 py-4">
            <Dialog.Title className="min-w-0 break-words text-lg font-semibold">Edit source: {source.name}</Dialog.Title>
            <Dialog.Close asChild>
              <Button type="button" size="icon" variant="ghost" aria-label="Close editor" disabled={saving}>
                <X size={18} aria-hidden />
              </Button>
            </Dialog.Close>
          </div>
          <form onSubmit={save} className="flex min-h-0 flex-col">
            <div className="min-h-0 overflow-y-auto px-5 py-5">
              <fieldset disabled={saving} className="min-w-0 space-y-4">
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor="editSourceName">Source Name</Label>
                    <Input id="editSourceName" ref={nameInput} value={name} required
                      onChange={event => setName(event.target.value)} />
                  </div>
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor="editProviderType">Provider Type</Label>
                    <Input id="editProviderType" value={plugin?.name ?? source.providerId} disabled className="bg-muted" />
                  </div>
                </div>
                {plugin && <SourceFields plugin={plugin} prefix="edit-" config={config} onChange={setConfig} />}
              </fieldset>
            </div>
            {error && <p role="alert" className="px-5 pb-3 text-sm text-destructive">{error}</p>}
            <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t px-5 py-3">
              <Dialog.Close asChild><Button type="button" variant="outline" disabled={saving}>Cancel</Button></Dialog.Close>
              <Button type="submit" disabled={saving || !name.trim()}>{saving ? 'Saving…' : 'Save source'}</Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function SourcesPage() {
  const [error, setError] = useState('');
  const [sources, setSources] = useState<Source[]>([]);
  const [plugins, setPlugins] = useState<ProviderPlugin[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingSource, setEditingSource] = useState<Source | null>(null);
  const [newSource, setNewSource] = useState({
    name: '',
    providerId: '',
    category: '',
    config: {} as Record<string, unknown>,
  });
  useEffect(() => {
    loadData();
  }, []);

  async function loadData() {
    try {
      const [sourcesData, pluginsData] = await Promise.all([
        api.getSources(),
        api.getProviderPlugins(),
      ]);
      setSources(sourcesData);
      setPlugins(pluginsData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load sources.');
    } finally {
      setLoading(false);
    }
  }

  async function handleAddSource(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!newSource.name || !newSource.providerId) return;

    const plugin = plugins.find(p => p.id === newSource.providerId);
    if (!plugin) return;

    try {
      await api.createSource({
        name: newSource.name,
        providerId: newSource.providerId,
        category: plugin.category,
        config: newSource.config,
      });
      setNewSource({ name: '', providerId: '', category: '', config: {} });
      setShowAddForm(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the source.');
    }
  }

  async function handleDelete(source: Source) {
    const usedBy = source.usedBy?.length ?? 0;
    const affected = usedBy > 0 ? ` This will remove it from ${usedBy} ${usedBy === 1 ? 'screen' : 'screens'}.` : '';
    if (!window.confirm(`Delete “${source.name}”?${affected}`)) return;
    setError('');

    try {
      await api.deleteSource(source.id);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the source.');
    }
  }

  async function handleToggleEnabled(source: Source) {
    setError('');
    try {
      await api.updateSource(source.id, { enabled: !source.enabled });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the source.');
    }
  }

  const selectedPlugin = plugins.find(p => p.id === newSource.providerId);

  if (loading) {
    return <div className="text-muted-foreground">Loading...</div>;
  }

  const groupedSources = sources.reduce((acc, source) => {
    if (!acc[source.category]) acc[source.category] = [];
    acc[source.category].push(source);
    return acc;
  }, {} as Record<string, Source[]>);

  const categories = ['weather', 'calendar', 'image', 'date_time', 'custom'];
  const providerNames = new Map(plugins.map(provider => [provider.id, provider.name]));
  const providerName = (id: string) => providerNames.get(id) ?? id;

  return (
    <div className="space-y-6">
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Sources</h1>
          <p className="mt-1 text-sm text-muted-foreground">Configure data sources for your templates</p>
        </div>
        <Button onClick={() => setShowAddForm(true)}>
          <Plus className="mr-2 h-4 w-4" />
          Add Source
        </Button>
      </div>

      {editingSource && <SourceEditor source={editingSource}
        plugin={plugins.find(plugin => plugin.id === editingSource.providerId)}
        onClose={() => setEditingSource(null)} onSaved={loadData} />}

      {showAddForm && (
        <Card>
          <CardHeader>
            <CardTitle>Add Source</CardTitle>
            <CardDescription>Create a new data source configuration</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleAddSource} className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="sourceName">Source Name</Label>
                  <Input
                    id="sourceName"
                    value={newSource.name}
                    onChange={(e) => setNewSource({ ...newSource, name: e.target.value })}
                    placeholder="e.g., Home Weather, Work Calendar"
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="providerType">Provider Type</Label>
                  <select
                    id="providerType"
                    value={newSource.providerId}
                    onChange={(e) => setNewSource({
                      ...newSource,
                      providerId: e.target.value,
                      config: {},
                    })}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    required
                  >
                    <option value="">Select provider...</option>
                    {plugins.filter(plugin => plugin.enabled).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.category})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {selectedPlugin && <SourceFields plugin={selectedPlugin} prefix="new-" config={newSource.config}
                onChange={config => setNewSource(current => ({ ...current, config }))} />}

              <div className="flex gap-2">
                <Button type="submit">Create Source</Button>
                <Button type="button" variant="outline" onClick={() => setShowAddForm(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {sources.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <p className="text-muted-foreground mb-4">No sources configured yet</p>
            <Button onClick={() => setShowAddForm(true)}>
              <Plus className="mr-2 h-4 w-4" />
              Add First Source
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          {categories.map((category) => {
            const categorySources = groupedSources[category];
            if (!categorySources || categorySources.length === 0) return null;

            return (
              <div key={category}>
                <h2 className="text-lg font-semibold mb-3 capitalize">{category === 'date_time' ? 'Date and time' : category}</h2>
                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {categorySources.map((source) => (
                    <Card key={source.id} className="flex min-w-0 flex-col">
                      <CardHeader className="pb-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <CardTitle className="break-words text-base">{source.name}</CardTitle>
                            <CardDescription>{providerName(source.providerId)}</CardDescription>
                          </div>
                          <span className="rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground">
                            {source.enabled ? 'Enabled' : 'Disabled'}
                          </span>
                        </div>
                      </CardHeader>
                      <CardContent className="flex flex-1 flex-col gap-3">
                        <div>
                          <h4 className="text-xs font-semibold">Used by</h4>
                          {source.usedBy?.length ? (
                            <ul className="mt-1 space-y-1 text-sm">
                              {source.usedBy.map(screen => (
                                <li key={screen.screenId}>
                                  <Link to={`/devices/${screen.deviceId}#screen-${screen.screenId}`}
                                    className="break-words underline-offset-4 hover:underline">
                                    {screen.deviceName} · {screen.screenName}
                                  </Link>
                                </li>
                              ))}
                            </ul>
                          ) : <p className="mt-1 text-sm text-muted-foreground">No screens</p>}
                        </div>
                        <div className="mt-auto flex items-center justify-between border-t pt-2">
                          <Button variant="outline" size="sm" className="gap-2" id={'edit-source-' + source.id}
                            aria-haspopup="dialog" aria-label={`Edit source: ${source.name}`} onClick={() => setEditingSource(source)}>
                            <Pencil size={14} aria-hidden /> Edit source
                          </Button>
                          <ActionMenu label={`Actions for ${source.name}`} actions={[
                            { label: source.enabled ? 'Disable source' : 'Enable source', run: () => void handleToggleEnabled(source) },
                            { label: 'Delete source', destructive: true, run: () => void handleDelete(source) },
                          ]} />
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
