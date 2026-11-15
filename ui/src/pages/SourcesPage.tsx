import { useState, useEffect } from 'react';
import { api, Source, ProviderPlugin } from '../lib/api';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../components/ui/card';
import { Plus, Trash2, Settings } from 'lucide-react';

export function SourcesPage() {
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
      setPlugins(pluginsData.filter(p => p.enabled));
    } catch (err) {
      console.error('Failed to load sources:', err);
    } finally {
      setLoading(false);
    }
  }

  async function handleAddSource(e: React.FormEvent) {
    e.preventDefault();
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
      console.error('Failed to create source:', err);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm('Are you sure you want to delete this source?')) return;

    try {
      await api.deleteSource(id);
      await loadData();
    } catch (err) {
      console.error('Failed to delete source:', err);
    }
  }

  async function handleToggleEnabled(source: Source) {
    try {
      await api.updateSource(source.id, { enabled: !source.enabled });
      await loadData();
    } catch (err) {
      console.error('Failed to update source:', err);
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
      console.error('Failed to update source:', err);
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
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">Sources</h1>
          <p className="text-muted-foreground">Configure data sources for your templates</p>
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

              {editingPlugin && editingPlugin.fields.length > 0 && (
                <div className="space-y-4 pt-4 border-t">
                  <h4 className="font-medium">Configuration</h4>
                  <div className="grid gap-4 md:grid-cols-2">
                    {editingPlugin.fields.map((field) => (
                      <div key={field.id} className="space-y-2">
                        <Label htmlFor={`edit-${field.id}`}>
                          {field.label}
                          {field.required && <span className="text-destructive ml-1">*</span>}
                        </Label>
                        {field.type === 'enum' && field.options ? (
                          <select
                            id={`edit-${field.id}`}
                            value={(editSource.config[field.id] as string) || ''}
                            onChange={(e) => setEditSource({
                              ...editSource,
                              config: { ...editSource.config, [field.id]: e.target.value },
                            })}
                            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                            required={field.required}
                          >
                            <option value="">Select...</option>
                            {field.options.map((opt) => (
                              <option key={opt} value={opt}>{opt}</option>
                            ))}
                          </select>
                        ) : (
                          <Input
                            id={`edit-${field.id}`}
                            type={field.type === 'number' ? 'number' : field.type === 'secret' ? 'password' : 'text'}
                            value={(editSource.config[field.id] as string) || ''}
                            onChange={(e) => setEditSource({
                              ...editSource,
                              config: {
                                ...editSource.config,
                                [field.id]: field.type === 'number' ? parseFloat(e.target.value) : e.target.value
                              },
                            })}
                            required={field.required}
                            placeholder={field.type === 'secret' ? '••••••••' : ''}
                          />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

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
                    {plugins.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.category})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {selectedPlugin && selectedPlugin.fields.length > 0 && (
                <div className="space-y-4 pt-4 border-t">
                  <h4 className="font-medium">Configuration</h4>
                  <div className="grid gap-4 md:grid-cols-2">
                    {selectedPlugin.fields.map((field) => (
                      <div key={field.id} className="space-y-2">
                        <Label htmlFor={field.id}>
                          {field.label}
                          {field.required && <span className="text-destructive ml-1">*</span>}
                        </Label>
                        {field.type === 'enum' && field.options ? (
                          <select
                            id={field.id}
                            value={(newSource.config[field.id] as string) || ''}
                            onChange={(e) => setNewSource({
                              ...newSource,
                              config: { ...newSource.config, [field.id]: e.target.value },
                            })}
                            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                            required={field.required}
                          >
                            <option value="">Select...</option>
                            {field.options.map((opt) => (
                              <option key={opt} value={opt}>{opt}</option>
                            ))}
                          </select>
                        ) : (
                          <Input
                            id={field.id}
                            type={field.type === 'number' ? 'number' : field.type === 'secret' ? 'password' : 'text'}
                            value={(newSource.config[field.id] as string) || ''}
                            onChange={(e) => setNewSource({
                              ...newSource,
                              config: {
                                ...newSource.config,
                                [field.id]: field.type === 'number' ? parseFloat(e.target.value) : e.target.value
                              },
                            })}
                            required={field.required}
                          />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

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
                            className={`px-2 py-1 rounded text-xs font-medium ${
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
