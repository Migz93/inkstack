import * as Switch from '@radix-ui/react-switch';
import * as Tabs from '@radix-ui/react-tabs';
import { ChevronRight } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { api, type ProviderPlugin, type Settings, type TemplatePlugin } from '../lib/api';

const tabs = [
  { id: 'general', label: 'General' },
  { id: 'providers', label: 'Providers' },
  { id: 'templates', label: 'Templates' },
  { id: 'about', label: 'About' },
];

const rowClass = 'grid gap-2 rounded-lg px-3 py-2 transition-colors hover:bg-muted/60 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-6';

function SettingsSection({ title, description, children }: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border bg-card p-5">
      <h2 className="text-lg font-semibold">{title}</h2>
      {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      <div className="-mx-3 mt-3 grid gap-2">{children}</div>
    </section>
  );
}

function SettingsField({ id, label, hint, children }: {
  id: string;
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className={rowClass}>
      <div>
        <label htmlFor={id} className="text-sm font-medium">{label}</label>
        {hint && <p id={`${id}-hint`} className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{hint}</p>}
      </div>
      <div className="min-w-0 lg:w-64">{children}</div>
    </div>
  );
}

function SettingsToggle({ label, checked, onChange, disabled }: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled: boolean;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 rounded-lg px-3 py-2 text-sm font-medium transition-colors hover:bg-muted/60 has-[:disabled]:cursor-not-allowed">
      {label}
      <Switch.Root
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        className="relative h-6 w-10 shrink-0 rounded-full bg-input transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring data-[state=checked]:bg-primary disabled:opacity-50"
      >
        <Switch.Thumb className="absolute left-1 top-1 size-4 rounded-full bg-white transition-transform data-[state=checked]:translate-x-4" />
      </Switch.Root>
    </label>
  );
}

function PluginList({ plugins, allowCustom, busy, onToggle }: {
  plugins: (ProviderPlugin | TemplatePlugin)[];
  allowCustom: boolean;
  busy: boolean;
  onToggle: (id: string, enabled: boolean) => void;
}) {
  if (plugins.length === 0) {
    return <p className="px-3 py-4 text-sm text-muted-foreground">No plugins available.</p>;
  }

  return plugins.map((plugin) => (
    <div key={plugin.id} className="flex flex-wrap items-start justify-between gap-3 rounded-lg px-3 py-3 hover:bg-muted/60">
      <div className="min-w-0 flex-1 basis-48">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="break-words text-sm font-semibold">{plugin.name}</h3>
          <span className={plugin.enabled
            ? 'rounded-full bg-success/10 px-2 py-0.5 text-xs font-medium text-success'
            : 'rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground'}>
            {plugin.enabled ? 'Enabled' : 'Disabled'}
          </span>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{plugin.description}</p>
        <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <li className="break-all font-mono">{plugin.id}</li>
          <li>v{plugin.version}</li>
          <li>{plugin.isBuiltIn ? 'Built-in' : 'Custom'}</li>
          {'category' in plugin && <li>{plugin.category}</li>}
        </ul>
        {'slots' in plugin && plugin.slots.length > 0 && (
          <ul aria-label="Template slots" className="mt-2 flex flex-wrap gap-2">
            {plugin.slots.map((slot) => (
              <li key={slot.slotId} className="rounded-md bg-secondary px-2 py-1 text-xs text-secondary-foreground">
                {slot.label || slot.slotId} ({slot.category})
              </li>
            ))}
          </ul>
        )}
      </div>
      <Button
        variant="outline"
        size="sm"
        aria-label={`${plugin.enabled ? 'Disable' : 'Enable'} ${plugin.name}`}
        disabled={busy || (!plugin.isBuiltIn && !allowCustom)}
        onClick={() => onToggle(plugin.id, !plugin.enabled)}
      >
        {plugin.enabled ? 'Disable' : 'Enable'}
      </Button>
    </div>
  ));
}

export function SettingsPage({ version }: { version: string }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = tabs.find(({ id }) => id === searchParams.get('tab'))?.id ?? 'general';
  const [settings, setSettings] = useState<Settings | null>(null);
  const [hardwareDefaultsEdited, setHardwareDefaultsEdited] = useState(false);
  const [wifiPassword, setWifiPassword] = useState('');
  const [removeWifiPassword, setRemoveWifiPassword] = useState(false);
  const [providerPlugins, setProviderPlugins] = useState<ProviderPlugin[]>([]);
  const [templatePlugins, setTemplatePlugins] = useState<TemplatePlugin[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [updatingPlugin, setUpdatingPlugin] = useState(false);
  const [allowCustomProviders, setAllowCustomProviders] = useState(false);
  const [allowCustomTemplates, setAllowCustomTemplates] = useState(false);

  useEffect(() => {
    void loadSettings();
  }, []);

  function setTab(value: string) {
    setSearchParams((params) => {
      const next = new URLSearchParams(params);
      next.set('tab', value);
      return next;
    }, { replace: true });
  }

  function applySettings(data: Settings) {
    setSettings(data);
    setHardwareDefaultsEdited(false);
    setWifiPassword('');
    setRemoveWifiPassword(false);
    setAllowCustomProviders(data.allowCustomProviders);
    setAllowCustomTemplates(data.allowCustomTemplates);
  }

  async function loadSettings() {
    setLoading(true);
    setError('');
    try {
      const [settingsData, providers, templates] = await Promise.all([
        api.getSettings(),
        api.getProviderPlugins(),
        api.getTemplatePlugins(),
      ]);
      applySettings(settingsData);
      setProviderPlugins(providers);
      setTemplatePlugins(templates);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load settings.');
    } finally {
      setLoading(false);
    }
  }

  function changeSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
    setSaved(false);
    setSettings((current) => current && { ...current, [key]: value });
  }

  function changeHardwareDefault(key: 'ssid' | 'server', value: string) {
    setHardwareDefaultsEdited(true);
    setSaved(false);
    setSettings(current => current && {
      ...current, hardwareSetupDefaults: { ...current.hardwareSetupDefaults, [key]: value },
    });
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings || saving || updatingPlugin) return;
    setError('');
    setSaved(false);
    setSaving(true);
    try {
      const { hardwareSetupDefaults, ...updates } = settings;
      const { ssid, server } = hardwareSetupDefaults;
      const password = removeWifiPassword ? null : wifiPassword || undefined;
      applySettings(await api.updateSettings({
        ...updates,
        ...(hardwareDefaultsEdited && { hardwareSetupDefaults: { ssid, server, password } }),
      }));
      setSaved(true);
      const [providers, templates] = await Promise.all([api.getProviderPlugins(), api.getTemplatePlugins()]);
      setProviderPlugins(providers);
      setTemplatePlugins(templates);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update settings.');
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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update plugin.');
    } finally {
      setUpdatingPlugin(false);
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Settings</h1>

      <Tabs.Root value={activeTab} onValueChange={setTab} activationMode="manual" className="space-y-6">
        <select
          aria-label="Settings section"
          value={activeTab}
          onChange={(event) => setTab(event.target.value)}
          className="w-full rounded-xl border border-input bg-muted px-4 py-2.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring md:hidden"
        >
          {tabs.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>
        <Tabs.List aria-label="Settings sections" className="hidden gap-1 rounded-xl bg-muted p-1 md:flex">
          {tabs.map(({ id, label }) => (
            <Tabs.Trigger
              key={id}
              value={id}
              className="flex-1 rounded-lg px-4 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-xs"
            >
              {label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        {error && activeTab !== 'about' && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>
        )}
        {activeTab !== 'about' && (loading || !settings) && (
          <div className="grid min-h-32 place-items-center text-sm text-muted-foreground">
            {loading ? <p role="status">Loading settings…</p> : <Button variant="outline" onClick={loadSettings}>Try again</Button>}
          </div>
        )}

        <Tabs.Content value="general">
          {settings && (
            <form className="space-y-5" onSubmit={handleSave}>
              <fieldset className="min-w-0 space-y-5" disabled={saving}>
                <SettingsSection title="Scheduling" description="Configure automatic image generation.">
                  <SettingsField id="globalCron" label="Global Schedule (Cron)" hint="The default runs every 6 hours.">
                    <Input
                      id="globalCron"
                      aria-describedby="globalCron-hint"
                      value={settings.globalCron}
                      onChange={(event) => changeSetting('globalCron', event.target.value)}
                      placeholder="0 */6 * * *"
                    />
                  </SettingsField>
                  <SettingsToggle
                    label="Generate images on startup"
                    checked={settings.generateOnStartup}
                    onChange={(checked) => changeSetting('generateOnStartup', checked)}
                    disabled={saving}
                  />
                </SettingsSection>

                <SettingsSection title="History" description="Choose how much generation history to retain.">
                  <SettingsField id="historyRetentionDays" label="Retention (days)">
                    <Input
                      id="historyRetentionDays"
                      type="number"
                      min={1}
                      required
                      value={Number.isNaN(settings.historyRetentionDays) ? '' : settings.historyRetentionDays}
                      onChange={(event) => changeSetting('historyRetentionDays', event.target.valueAsNumber)}
                    />
                  </SettingsField>
                  <SettingsField id="historyMaxRunsPerDevice" label="Max runs per device">
                    <Input
                      id="historyMaxRunsPerDevice"
                      type="number"
                      min={1}
                      required
                      value={Number.isNaN(settings.historyMaxRunsPerDevice) ? '' : settings.historyMaxRunsPerDevice}
                      onChange={(event) => changeSetting('historyMaxRunsPerDevice', event.target.valueAsNumber)}
                    />
                  </SettingsField>
                </SettingsSection>

                <SettingsSection title="Localization" description="Set the locale and time zone used for screen generation.">
                  <SettingsField id="locale" label="Locale" hint="Use “auto” for the system default.">
                    <Input
                      id="locale"
                      aria-describedby="locale-hint"
                      value={settings.locale}
                      onChange={(event) => changeSetting('locale', event.target.value)}
                      placeholder="auto"
                    />
                  </SettingsField>
                  <SettingsField id="timezone" label="Time zone" hint="Use “auto” for the system default.">
                    <Input
                      id="timezone"
                      aria-describedby="timezone-hint"
                      value={settings.timezone}
                      onChange={(event) => changeSetting('timezone', event.target.value)}
                      placeholder="auto"
                    />
                  </SettingsField>
                </SettingsSection>

                <SettingsSection title="Board setup defaults" description="Fill these in once for Flash & Pair and Set up Wi-Fi. You can override them during setup.">
                  <SettingsField id="board-wifi-ssid" label="Default Wi-Fi name">
                    <Input id="board-wifi-ssid" autoComplete="off" value={settings.hardwareSetupDefaults.ssid}
                      onChange={event => changeHardwareDefault('ssid', event.target.value)} />
                  </SettingsField>
                  <SettingsField id="board-wifi-password" label="Default Wi-Fi password"
                    hint="The password is encrypted in storage. Leave blank to keep it for the same Wi-Fi name.">
                    <Input id="board-wifi-password" type="password" autoComplete="new-password"
                      aria-describedby="board-wifi-password-hint" value={wifiPassword}
                      placeholder={settings.hardwareSetupDefaults.hasPassword ? 'Password saved' : undefined}
                      disabled={saving || removeWifiPassword}
                      onChange={event => {
                        setHardwareDefaultsEdited(true);
                        setSaved(false);
                        setWifiPassword(event.target.value);
                      }} />
                  </SettingsField>
                  {settings.hardwareSetupDefaults.hasPassword && (
                    <SettingsToggle label="Remove saved Wi-Fi password" checked={removeWifiPassword} disabled={saving}
                      onChange={checked => {
                        setHardwareDefaultsEdited(true);
                        setSaved(false);
                        setRemoveWifiPassword(checked);
                        if (checked) setWifiPassword('');
                      }} />
                  )}
                  <SettingsField id="board-inkstack-address" label="Default board’s Inkstack address"
                    hint="Enter the local HTTP address the board can reach over Wi-Fi.">
                    <Input id="board-inkstack-address" type="url" aria-describedby="board-inkstack-address-hint"
                      placeholder="http://192.168.1.10:9305" value={settings.hardwareSetupDefaults.server}
                      onChange={event => changeHardwareDefault('server', event.target.value)} />
                  </SettingsField>
                </SettingsSection>

                <SettingsSection title="Custom Plugins" description="Control which types of custom plugins can be enabled.">
                  <SettingsToggle label="Allow custom providers" checked={settings.allowCustomProviders}
                    onChange={(checked) => changeSetting('allowCustomProviders', checked)} disabled={saving} />
                  <SettingsToggle label="Allow custom templates" checked={settings.allowCustomTemplates}
                    onChange={(checked) => changeSetting('allowCustomTemplates', checked)} disabled={saving} />
                  <SettingsToggle label="Allow custom hardware profiles" checked={settings.allowCustomHardware}
                    onChange={(checked) => changeSetting('allowCustomHardware', checked)} disabled={saving} />
                  <p className="mx-3 mt-1 rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning">
                    Custom plugins execute code. Only enable plugins you trust.
                  </p>
                </SettingsSection>
              </fieldset>

              <div className="flex items-center justify-between gap-3 border-t pt-3">
                <span role="status" className="text-sm font-medium text-success">{saved ? 'Saved' : ''}</span>
                <Button type="submit" className="gap-2" disabled={saving || updatingPlugin}>
                  {saving ? 'Saving…' : 'Save Settings'}
                  {!saving && <ChevronRight size={16} aria-hidden="true" />}
                </Button>
              </div>
            </form>
          )}
        </Tabs.Content>

        <Tabs.Content value="providers">
          {settings && (
            <SettingsSection title="Provider Plugins" description="Manage the plugins that fetch data for your screens.">
              <PluginList plugins={providerPlugins} allowCustom={allowCustomProviders} busy={saving || updatingPlugin}
                onToggle={(id, enabled) => togglePlugin('provider', id, enabled)} />
            </SettingsSection>
          )}
        </Tabs.Content>

        <Tabs.Content value="templates">
          {settings && (
            <SettingsSection title="Template Plugins" description="Manage the plugins that render screen layouts.">
              <PluginList plugins={templatePlugins} allowCustom={allowCustomTemplates} busy={saving || updatingPlugin}
                onToggle={(id, enabled) => togglePlugin('template', id, enabled)} />
            </SettingsSection>
          )}
        </Tabs.Content>

        <Tabs.Content value="about">
          <SettingsSection title="About Inkstack">
            <dl className="space-y-3 px-3 py-2 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Version</dt>
                <dd className="font-mono">{version}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Frontend mode</dt>
                <dd>{import.meta.env.DEV ? 'Development' : 'Production'}</dd>
              </div>
            </dl>
          </SettingsSection>
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}
