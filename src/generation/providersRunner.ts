import { resolveProviderConfig } from '../plugins/providerConfig.js';
import type { Source, ProviderData, WeatherData, ImageSelectionData, PhotoSelectionRequest } from '../types.js';
import { getProviderManifest, getProviderPlugin } from '../plugins/registry.js';
import path from 'path';
import { openSourceConfig } from '../storage/sourceSecrets.js';

// Cache for loaded provider modules
const providerModules = new Map<string, ProviderModule>();

interface ProviderModule {
  fetchData: (config: Record<string, unknown>, instanceName: string, instanceId: string, signal?: AbortSignal) => Promise<ProviderData>;
  selectPhotos?: (config: Record<string, unknown>, instanceName: string, instanceId: string,
    selection: PhotoSelectionRequest, signal?: AbortSignal) => Promise<ImageSelectionData>;
  listFolders?: (config: Record<string, unknown>) => Promise<string[]>;
  testConnection?: (config: Record<string, unknown>) => Promise<number | null>;
  fetchForecast?: (config: Record<string, unknown>) => Promise<WeatherData>;
}

async function loadProviderModule(providerId: string): Promise<ProviderModule | null> {
  const plugin = getProviderPlugin(providerId);
  if (!plugin || !plugin.enabled) {
    console.error('Provider plugin not found or not enabled: %s', JSON.stringify(providerId));
    return null;
  }

  const cached = providerModules.get(providerId);
  if (cached) return cached;

  try {
    const modulePath = path.join(plugin.path, `${plugin.id}.js`);
    const module = await import(modulePath);

    if (typeof module.fetchData !== 'function') {
      console.error('Provider %s does not export fetchData function', JSON.stringify(providerId));
      return null;
    }

    const providerModule: ProviderModule = {
      fetchData: module.fetchData,
      listFolders: typeof module.listFolders === 'function' ? module.listFolders : undefined,
      testConnection: typeof module.testConnection === 'function' ? module.testConnection : undefined,
      selectPhotos: typeof module.selectPhotos === 'function' ? module.selectPhotos : undefined,
      fetchForecast: typeof module.fetchForecast === 'function' ? module.fetchForecast : undefined,
    };

    providerModules.set(providerId, providerModule);
    return providerModule;
  } catch (err) {
    console.error('Failed to load provider module %s (%s)', JSON.stringify(providerId),
      JSON.stringify(err instanceof Error ? err.name : 'Unknown error'));
    return null;
  }
}

export async function fetchProviderData(
  source: Source,
  { forecast = false, photoSelection, signal }: { forecast?: boolean; photoSelection?: PhotoSelectionRequest; signal?: AbortSignal } = {},
): Promise<ProviderData | null> {
  signal?.throwIfAborted();
  const module = await loadProviderModule(source.providerId);
  signal?.throwIfAborted();
  if (!module) {
    return null;
  }

  const manifest = getProviderManifest(source.providerId);
  if (!manifest) return null;
  const config = openSourceConfig(source);
  const resolved = resolveProviderConfig(manifest, config);
  if ('error' in resolved) throw new Error(resolved.error);
  if (forecast) return module.fetchForecast ? module.fetchForecast(resolved.config) : null;
  if (photoSelection && module.selectPhotos) {
    return module.selectPhotos(resolved.config, source.name, source.id, photoSelection, signal);
  }
  return module.fetchData(resolved.config, source.name, source.id, signal);
}

export async function testProviderConnection(providerId: string, config: Record<string, unknown>): Promise<number | null> {
  const manifest = getProviderManifest(providerId);
  if (!manifest?.connectionTest) throw new Error('This provider has no connection test');
  const module = await loadProviderModule(providerId);
  if (!module?.testConnection) throw new Error('This provider has no connection test');
  const resolved = resolveProviderConfig(manifest, config);
  if ('error' in resolved) throw new Error(resolved.error);
  return module.testConnection(resolved.config);
}

export async function listSmbFolders(config: Record<string, unknown>): Promise<string[]> {
  const manifest = getProviderManifest('smb_folder');
  const module = await loadProviderModule('smb_folder');
  if (!manifest || !module?.listFolders) throw new Error('SMB folder browsing is unavailable');
  const resolved = resolveProviderConfig(manifest, config);
  if ('error' in resolved) throw new Error(resolved.error);
  return module.listFolders(resolved.config);
}

export function clearProviderCache(): void {
  providerModules.clear();
}
