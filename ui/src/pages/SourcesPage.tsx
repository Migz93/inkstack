import { useState, useEffect } from 'react';
import { api, Source, ProviderPlugin } from '../lib/api';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../components/ui/card';
import { Plus, Trash2, Settings } from 'lucide-react';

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
  const [editSource, setEditSource] = useState({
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

  async function handleDelete(id: string) {
    if (!confirm('Are you sure you want to delete this source?')) return;

    try {
      await api.deleteSource(id);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the source.');
    }
  }

  async function handleToggleEnabled(source: Source) {
    try {
      await api.updateSource(source.id, { enabled: !source.enabled });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the source.');
    }
  }

  function handleEdit(source: Source) {
    setEditingSource(source);
    setEditSource({
      name: source.name,
      providerId: source.providerId,
      category: source.category,
      config: { ...source.config },
    });
    setShowAddForm(false);
  }

  async function handleUpdateSource(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!editingSource || !editSource.name) return;

    try {
      await api.updateSource(editingSource.id, {
        name: editSource.name,
        config: editSource.config,
      });
      setEditingSource(null);
      setEditSource({ name: '', providerId: '', category: '', config: {} });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the source.');
    }
  }

  const selectedPlugin = plugins.find(p => p.id === newSource.providerId);
  const editingPlugin = editingSource ? plugins.find(p => p.id === editingSource.providerId) : null;

  if (loading) {
    return <div className="text-muted-foreground">Loading...</div>;
  }

  const groupedSources = sources.reduce((acc, source) => {
    if (!acc[source.category]) acc[source.category] = [];
    acc[source.category].push(source);
    return acc;
  }, {} as Record<string, Source[]>);

  const categories = ['weather', 'calendar', 'image', 'date_time', 'custom'];

  return (
    <div className="space-y-6">
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Sources</h1>
          <p className="mt-1 text-sm text-muted-foreground">Configure data sources for your templates</p>
        </div>
        <Button onClick={() => {
          setShowAddForm(true);
          setEditingSource(null);
        }}>
          <Plus className="mr-2 h-4 w-4" />
          Add Source
        </Button>
      </div>

      {editingSource && (
        <Card>
          <CardHeader>
            <CardTitle>Edit Source</CardTitle>
            <CardDescription>Update your data source configuration</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleUpdateSource} className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="editSourceName">Source Name</Label>
                  <Input
                    id="editSourceName"
                    value={editSource.name}
                    onChange={(e) => setEditSource({ ...editSource, name: e.target.value })}
                    placeholder="e.g., Home Weather, Work Calendar"
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="editProviderType">Provider Type</Label>
                  <Input
                    id="editProviderType"
                    value={editingSource.providerId}
                    disabled
                    className="bg-muted"
                  />
                </div>
              </div>

              {editingPlugin && <SourceFields plugin={editingPlugin} prefix="edit-" config={editSource.config}
                onChange={config => setEditSource(current => ({ ...current, config }))} />}

              <div className="flex gap-2">
                <Button type="submit">Update Source</Button>
                <Button type="button" variant="outline" onClick={() => {
                  setEditingSource(null);
                  setEditSource({ name: '', providerId: '', category: '', config: {} });
                }}>
                  Cancel
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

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
                <h2 className="text-lg font-semibold mb-3 capitalize">{category.replace('_', ' ')}</h2>
                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {categorySources.map((source) => (
                    <Card key={source.id}>
                      <CardHeader className="pb-3">
                        <div className="flex items-start justify-between">
                          <div>
                            <CardTitle className="text-base">{source.name}</CardTitle>
                            <CardDescription>{source.providerId}</CardDescription>
                          </div>
                          <button
                            onClick={() => handleToggleEnabled(source)}
                            className={`px-2 py-1 rounded-sm text-xs font-medium ${
                              source.enabled
                                ? 'bg-green-100 text-green-800 hover:bg-green-200'
                                : 'bg-gray-100 text-gray-800 hover:bg-gray-200'
                            }`}
                          >
                            {source.enabled ? 'Enabled' : 'Disabled'}
                          </button>
                        </div>
                      </CardHeader>
                      <CardContent>
                        <div className="flex gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleEdit(source)}
                          >
                            <Settings className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleDelete(source.id)}
                            className="text-destructive hover:text-destructive"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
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
