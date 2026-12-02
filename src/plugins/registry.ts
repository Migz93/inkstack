import type { DiscoveredPlugin, ProviderManifest, TemplateManifest } from '../types.js';

const providerPlugins = new Map<string, DiscoveredPlugin>();
const templatePlugins = new Map<string, DiscoveredPlugin>();

// Discovery registers built-ins first, so a custom plugin cannot take over their IDs.
function registerPlugin(plugins: Map<string, DiscoveredPlugin>, plugin: DiscoveredPlugin): void {
  if (plugins.has(plugin.id)) {
    console.warn('Skipping duplicate %s plugin ID: %s', plugin.type, plugin.id);
    return;
  }
  plugins.set(plugin.id, plugin);
}

export function registerProviderPlugin(plugin: DiscoveredPlugin): void {
  registerPlugin(providerPlugins, plugin);
}

export function registerTemplatePlugin(plugin: DiscoveredPlugin): void {
  registerPlugin(templatePlugins, plugin);
}

export function getProviderPlugin(id: string): DiscoveredPlugin | undefined {
  return providerPlugins.get(id);
}

export function getTemplatePlugin(id: string): DiscoveredPlugin | undefined {
  return templatePlugins.get(id);
}

export function getAllProviderPlugins(): DiscoveredPlugin[] {
  return Array.from(providerPlugins.values());
}

export function getAllTemplatePlugins(): DiscoveredPlugin[] {
  return Array.from(templatePlugins.values());
}

export function getEnabledProviderPlugins(): DiscoveredPlugin[] {
  return Array.from(providerPlugins.values()).filter(p => p.enabled);
}

export function getEnabledTemplatePlugins(): DiscoveredPlugin[] {
  return Array.from(templatePlugins.values()).filter(p => p.enabled);
}

export function getProviderManifest(providerId: string): ProviderManifest | undefined {
  const plugin = providerPlugins.get(providerId);
  return plugin?.manifest as ProviderManifest | undefined;
}

export function getTemplateManifest(templateId: string): TemplateManifest | undefined {
  const plugin = templatePlugins.get(templateId);
  return plugin?.manifest as TemplateManifest | undefined;
}

export function clearRegistry(): void {
  providerPlugins.clear();
  templatePlugins.clear();
}
