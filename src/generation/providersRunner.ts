import { resolveProviderConfig } from '../plugins/providerConfig.js';
import type { Source, ProviderData, WeatherData } from '../types.js';
import { getProviderManifest, getProviderPlugin } from '../plugins/registry.js';
import path from 'path';

// Cache for loaded provider modules
const providerModules = new Map<string, ProviderModule>();

interface ProviderModule {
  fetchData: (config: Record<string, unknown>, instanceName: string, instanceId: string) => Promise<ProviderData>;
  fetchForecast?: (config: Record<string, unknown>) => Promise<WeatherData>;
}

async function loadProviderModule(providerId: string): Promise<ProviderModule | null> {
  const plugin = getProviderPlugin(providerId);
  if (!plugin || !plugin.enabled) {
    console.error(`Provider plugin not found or not enabled: ${providerId}`);
    return null;
  }

  const cached = providerModules.get(providerId);
  if (cached) return cached;

  try {
    const modulePath = path.join(plugin.path, `${plugin.id}.js`);
    const module = await import(modulePath);

    if (typeof module.fetchData !== 'function') {
      console.error(`Provider ${providerId} does not export fetchData function`);
      return null;
    }

    const providerModule: ProviderModule = {
      fetchData: module.fetchData,
      fetchForecast: typeof module.fetchForecast === 'function' ? module.fetchForecast : undefined,
    };

    providerModules.set(providerId, providerModule);
    return providerModule;
  } catch (err) {
    console.error(`Failed to load provider module ${providerId}:`, err);
    return null;
  }
}

export async function fetchProviderData(source: Source, { forecast = false } = {}): Promise<ProviderData | null> {
  const module = await loadProviderModule(source.providerId);
  if (!module) {
    return null;
  }

  const manifest = getProviderManifest(source.providerId);
  if (!manifest) return null;
  const resolved = resolveProviderConfig(manifest, source.config);
  if ('error' in resolved) throw new Error(resolved.error);
  if (forecast) return module.fetchForecast ? module.fetchForecast(resolved.config) : null;
  return module.fetchData(resolved.config, source.name, source.id);
}

export function clearProviderCache(): void {
  providerModules.clear();
}
