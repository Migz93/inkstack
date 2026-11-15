import type { Source, ProviderData } from '../types.js';
import { getProviderPlugin } from '../plugins/registry.js';
import path from 'path';

// Cache for loaded provider modules
const providerModules = new Map<string, ProviderModule>();

interface ProviderModule {
  fetchData: (config: Record<string, unknown>, instanceName: string, instanceId: string) => Promise<ProviderData>;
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
    };

    providerModules.set(providerId, providerModule);
    return providerModule;
  } catch (err) {
    console.error(`Failed to load provider module ${providerId}:`, err);
    return null;
  }
}

export async function fetchProviderData(source: Source): Promise<ProviderData | null> {
  const module = await loadProviderModule(source.providerId);
  if (!module) {
    return null;
  }

  try {
    const data = await module.fetchData(source.config, source.name, source.id);
    return data;
  } catch (err) {
    console.error(`Error fetching data from provider ${source.providerId}:`, err);
    throw err;
  }
}

export function clearProviderCache(): void {
  providerModules.clear();
}
