import { getDb } from '../db/db.js';
import { getProviderPlugin, getTemplatePlugin, getAllProviderPlugins, getAllTemplatePlugins } from './registry.js';
import { getSetting } from '../db/repos/settingsRepo.js';

interface PluginEnablementRow {
  plugin_id: string;
  plugin_type: string;
  enabled: number;
}

export function isPluginEnabled(pluginId: string, pluginType: 'provider' | 'template'): boolean {
  const plugin = pluginType === 'provider'
    ? getProviderPlugin(pluginId)
    : getTemplatePlugin(pluginId);

  if (!plugin) return false;

  // Built-in plugins are enabled by default unless explicitly disabled
  if (plugin.isBuiltIn) {
    const db = getDb();
    const row = db
      .prepare('SELECT enabled FROM plugin_enablement WHERE plugin_id = ? AND plugin_type = ?')
      .get(pluginId, pluginType) as PluginEnablementRow | undefined;

    // If no row exists, built-in is enabled by default
    return row ? row.enabled === 1 : true;
  }

  // Custom plugins require explicit enablement AND global toggle
  const globalToggle = pluginType === 'provider'
    ? getSetting('allowCustomProviders')
    : getSetting('allowCustomTemplates');

  if (!globalToggle) return false;

  const db = getDb();
  const row = db
    .prepare('SELECT enabled FROM plugin_enablement WHERE plugin_id = ? AND plugin_type = ?')
    .get(pluginId, pluginType) as PluginEnablementRow | undefined;

  return row?.enabled === 1;
}

export function setPluginEnabled(pluginId: string, pluginType: 'provider' | 'template', enabled: boolean): void {
  const db = getDb();

  db.prepare(
    `INSERT INTO plugin_enablement (plugin_id, plugin_type, enabled) VALUES (?, ?, ?)
     ON CONFLICT(plugin_id, plugin_type) DO UPDATE SET enabled = excluded.enabled`
  ).run(pluginId, pluginType, enabled ? 1 : 0);

  // Update the in-memory registry
  const plugin = pluginType === 'provider'
    ? getProviderPlugin(pluginId)
    : getTemplatePlugin(pluginId);

  if (plugin) {
    plugin.enabled = isPluginEnabled(pluginId, pluginType);
  }
}

export function syncPluginEnablement(): void {
  // Sync provider plugins
  for (const plugin of getAllProviderPlugins()) {
    plugin.enabled = isPluginEnabled(plugin.id, 'provider');
  }

  // Sync template plugins
  for (const plugin of getAllTemplatePlugins()) {
    plugin.enabled = isPluginEnabled(plugin.id, 'template');
  }
}
