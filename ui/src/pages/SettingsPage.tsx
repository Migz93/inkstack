import { useState, useEffect } from 'react';
import { api, Settings, ProviderPlugin, TemplatePlugin } from '../lib/api';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../components/ui/card';
import { CheckCircle, XCircle } from 'lucide-react';

export function SettingsPage() {
  const [activeTab, setActiveTab] = useState<'general' | 'providers' | 'templates'>('general');
  const [settings, setSettings] = useState<Settings | null>(null);
  const [providerPlugins, setProviderPlugins] = useState<ProviderPlugin[]>([]);
  const [templatePlugins, setTemplatePlugins] = useState<TemplatePlugin[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [updatingPlugin, setUpdatingPlugin] = useState(false);

  useEffect(() => {
    loadSettings();
  }, []);

  async function loadSettings() {
    try {
      const [settingsData, providersData, templatesData] = await Promise.all([
        api.getSettings(),
        api.getProviderPlugins(),
        api.getTemplatePlugins(),
      ]);
      setSettings(settingsData);
      setProviderPlugins(providersData);
      setTemplatePlugins(templatesData);
    } catch (err) {
      console.error('Failed to load settings:', err);
    } finally {
      setLoading(false);
    }
  }

  async function handleSave() {
    if (!settings) return;
    setError('');
    setSaving(true);
    try {
      await api.updateSettings(settings);
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  }

  async function togglePlugin(type: 'provider' | 'template', id: string, enabled: boolean) {
    setError('');
    setUpdatingPlugin(true);
    try {
      await api.setPluginEnabled(type, id, enabled);
      if (type === 'provider') setProviderPlugins(await api.getProviderPlugins());
      else setTemplatePlugins(await api.getTemplatePlugins());
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not update plugin.');
    } finally {
      setUpdatingPlugin(false);
    }
  }

  if (loading || !settings) {
    return <div className="text-muted-foreground">Loading...</div>;
  }

  return (
    <div className="space-y-6">
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <div>
        <h1 className="text-3xl font-bold">Settings</h1>
        <p className="text-muted-foreground">Configure global InkStack settings</p>
      </div>

      {/* Tabs */}
      <div className="border-b border-border">
        <div className="flex gap-6">
          <button
            onClick={() => setActiveTab('general')}
            className={`pb-3 px-1 border-b-2 transition-colors ${
              activeTab === 'general'
                ? 'border-primary text-foreground font-medium'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            General
          </button>
          <button
            onClick={() => setActiveTab('providers')}
            className={`pb-3 px-1 border-b-2 transition-colors ${
              activeTab === 'providers'
                ? 'border-primary text-foreground font-medium'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            Providers
          </button>
          <button
            onClick={() => setActiveTab('templates')}
            className={`pb-3 px-1 border-b-2 transition-colors ${
              activeTab === 'templates'
                ? 'border-primary text-foreground font-medium'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            Templates
          </button>
        </div>
      </div>

      {/* General Tab */}
      {activeTab === 'general' && (
        <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Scheduling</CardTitle>
            <CardDescription>Configure automatic image generation</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="globalCron">Global Schedule (Cron)</Label>
              <Input
                id="globalCron"
                value={settings.globalCron}
                onChange={(e) => setSettings({ ...settings, globalCron: e.target.value })}
                placeholder="0 */6 * * *"
              />
              <p className="text-xs text-muted-foreground">
                Default: "0 */6 * * *" (every 6 hours)
              </p>
            </div>
            <div className="flex items-center gap-3">
              <input
                type="checkbox"
                id="generateOnStartup"
                checked={settings.generateOnStartup}
                onChange={(e) => setSettings({ ...settings, generateOnStartup: e.target.checked })}
                className="h-4 w-4"
              />
              <Label htmlFor="generateOnStartup">Generate images on startup</Label>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>History</CardTitle>
            <CardDescription>Configure history retention</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="historyRetentionDays">Retention (days)</Label>
                <Input
                  id="historyRetentionDays"
                  type="number"
                  value={settings.historyRetentionDays}
                  onChange={(e) => setSettings({ ...settings, historyRetentionDays: parseInt(e.target.value) })}
                  min={1}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="historyMaxRunsPerDevice">Max runs per device</Label>
                <Input
                  id="historyMaxRunsPerDevice"
                  type="number"
                  value={settings.historyMaxRunsPerDevice}
                  onChange={(e) => setSettings({ ...settings, historyMaxRunsPerDevice: parseInt(e.target.value) })}
                  min={1}
                />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Localization</CardTitle>
            <CardDescription>Configure locale and timezone</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="locale">Locale</Label>
                <Input
                  id="locale"
                  value={settings.locale}
                  onChange={(e) => setSettings({ ...settings, locale: e.target.value })}
                  placeholder="auto"
                />
                <p className="text-xs text-muted-foreground">Use "auto" for system default</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="timezone">Timezone</Label>
                <Input
                  id="timezone"
                  value={settings.timezone}
                  onChange={(e) => setSettings({ ...settings, timezone: e.target.value })}
                  placeholder="auto"
                />
                <p className="text-xs text-muted-foreground">Use "auto" for system default</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Custom Plugins</CardTitle>
            <CardDescription>Control custom plugin enablement</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center gap-3">
              <input
                type="checkbox"
                id="allowCustomProviders"
                checked={settings.allowCustomProviders}
                onChange={(e) => setSettings({ ...settings, allowCustomProviders: e.target.checked })}
                className="h-4 w-4"
              />
              <Label htmlFor="allowCustomProviders">Allow custom providers</Label>
            </div>
            <div className="flex items-center gap-3">
              <input
                type="checkbox"
                id="allowCustomTemplates"
                checked={settings.allowCustomTemplates}
                onChange={(e) => setSettings({ ...settings, allowCustomTemplates: e.target.checked })}
                className="h-4 w-4"
              />
              <Label htmlFor="allowCustomTemplates">Allow custom templates</Label>
            </div>
            <p className="text-xs text-muted-foreground">
              Warning: Custom plugins execute code. Only enable plugins you trust.
            </p>
          </CardContent>
        </Card>
        </div>
      )}

      {activeTab === 'general' && (
        <div className="flex justify-end">
          <Button onClick={handleSave} disabled={saving}>
            {saving ? 'Saving...' : 'Save Settings'}
          </Button>
        </div>
      )}

      {/* Providers Tab */}
      {activeTab === 'providers' && (
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Provider Plugins</CardTitle>
              <CardDescription>
                Available provider plugins for fetching data from various sources
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {providerPlugins.map((plugin) => (
                  <div
                    key={plugin.id}
                    className="flex items-start justify-between p-4 border rounded-lg"
                  >
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <h3 className="font-medium">{plugin.name}</h3>
                        {plugin.enabled ? (
                          <CheckCircle className="h-4 w-4 text-green-600" />
                        ) : (
                          <XCircle className="h-4 w-4 text-muted-foreground" />
                        )}
                      </div>
                      <p className="text-sm text-muted-foreground mt-1">
                        {plugin.description}
                      </p>
                      <div className="flex gap-4 mt-2 text-xs text-muted-foreground">
                        <span>ID: {plugin.id}</span>
                        <span>Version: {plugin.version}</span>
                        <span>Category: {plugin.category}</span>
                        <span>{plugin.isBuiltIn ? 'Built-in' : 'Custom'}</span>
                      </div>
                    </div>
                    <Button variant="outline" size="sm"
                      disabled={updatingPlugin || (!plugin.isBuiltIn && !settings.allowCustomProviders)}
                      onClick={() => togglePlugin('provider', plugin.id, !plugin.enabled)}>
                      {plugin.enabled ? 'Disable' : 'Enable'}
                    </Button>
                  </div>
                ))}
                {providerPlugins.length === 0 && (
                  <p className="text-muted-foreground text-center py-8">
                    No provider plugins available
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Templates Tab */}
      {activeTab === 'templates' && (
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Template Plugins</CardTitle>
              <CardDescription>
                Available template plugins for rendering screen layouts
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {templatePlugins.map((plugin) => (
                  <div
                    key={plugin.id}
                    className="flex items-start justify-between p-4 border rounded-lg"
                  >
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <h3 className="font-medium">{plugin.name}</h3>
                        {plugin.enabled ? (
                          <CheckCircle className="h-4 w-4 text-green-600" />
                        ) : (
                          <XCircle className="h-4 w-4 text-muted-foreground" />
                        )}
                      </div>
                      <p className="text-sm text-muted-foreground mt-1">
                        {plugin.description}
                      </p>
                      <div className="flex gap-4 mt-2 text-xs text-muted-foreground">
                        <span>ID: {plugin.id}</span>
                        <span>Version: {plugin.version}</span>
                        <span>{plugin.isBuiltIn ? 'Built-in' : 'Custom'}</span>
                      </div>
                      {plugin.slots && plugin.slots.length > 0 && (
                        <div className="mt-2">
                          <p className="text-xs font-medium text-muted-foreground mb-1">Slots:</p>
                          <div className="flex flex-wrap gap-2">
                            {plugin.slots.map((slot) => (
                              <span
                                key={slot.slotId}
                                className="text-xs px-2 py-1 bg-secondary rounded-sm"
                              >
                                {slot.label || slot.slotId} ({slot.category})
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                    <Button variant="outline" size="sm"
                      disabled={updatingPlugin || (!plugin.isBuiltIn && !settings.allowCustomTemplates)}
                      onClick={() => togglePlugin('template', plugin.id, !plugin.enabled)}>
                      {plugin.enabled ? 'Disable' : 'Enable'}
                    </Button>
                  </div>
                ))}
                {templatePlugins.length === 0 && (
                  <p className="text-muted-foreground text-center py-8">
                    No template plugins available
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
