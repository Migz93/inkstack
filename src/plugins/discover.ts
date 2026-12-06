import { readdir, readFile, lstat } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import {
  BUILTIN_PROVIDERS_DIR,
  BUILTIN_TEMPLATES_DIR,
  CUSTOM_PROVIDERS_DIR,
  CUSTOM_TEMPLATES_DIR,
} from '../storage/paths.js';
import { validateProviderManifest, validateTemplateManifest } from './validateManifest.js';
import { registerProviderPlugin, registerTemplatePlugin, clearRegistry, getAllProviderPlugins, getAllTemplatePlugins } from './registry.js';
import { syncPluginEnablement } from './enablement.js';
import { compositeImageProviders } from '../types/aiImages.js';
import type { DiscoveredPlugin } from '../types.js';

async function discoverPluginsInDir(
  dir: string,
  type: 'provider' | 'template',
  isBuiltIn: boolean
): Promise<DiscoveredPlugin[]> {
  const plugins: DiscoveredPlugin[] = [];

  if (!existsSync(dir)) {
    return plugins;
  }

  const entries = await readdir(dir, { withFileTypes: true });

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;

    const pluginDir = path.join(dir, entry.name);
    const manifestPath = path.join(pluginDir, 'manifest.json');

    // Skip symlinks for security
    try {
      const stats = await lstat(pluginDir);
      if (stats.isSymbolicLink()) {
        console.warn(`⚠️  Skipping symlink: ${pluginDir}`);
        continue;
      }
    } catch {
      continue;
    }

    if (!existsSync(manifestPath)) {
      console.warn(`⚠️  No manifest.json in ${pluginDir}`);
      continue;
    }

    try {
      const manifestContent = await readFile(manifestPath, 'utf-8');
      const manifestData = JSON.parse(manifestContent);

      // Validate manifest
      const validation = type === 'provider'
        ? validateProviderManifest(manifestData)
        : validateTemplateManifest(manifestData);

      if (!validation.valid) {
        console.warn(`⚠️  Invalid manifest in ${pluginDir}: ${validation.error}`);
        continue;
      }

      const manifest = validation.manifest;

      // Check folder name matches manifest id
      if (entry.name !== manifest.id) {
        console.warn(`⚠️  Folder name "${entry.name}" doesn't match manifest id "${manifest.id}"`);
        continue;
      }

      // Check that required files exist
      if (type === 'provider') {
        const jsPath = path.join(pluginDir, `${manifest.id}.js`);
        if (!existsSync(jsPath) && !(isBuiltIn && compositeImageProviders.includes(manifest.id))) {
          console.warn(`⚠️  Missing ${manifest.id}.js in ${pluginDir}`);
          continue;
        }
      } else {
        // Templates need either <id>.html or index.html
        const htmlPath = path.join(pluginDir, `${manifest.id}.html`);
        const indexPath = path.join(pluginDir, 'index.html');
        if (!existsSync(htmlPath) && !existsSync(indexPath)) {
          console.warn(`⚠️  Missing ${manifest.id}.html or index.html in ${pluginDir}`);
          continue;
        }
      }

      const plugin: DiscoveredPlugin = {
        id: manifest.id,
        type,
        manifest,
        path: pluginDir,
        isBuiltIn,
        enabled: isBuiltIn, // Built-in enabled by default, custom disabled
      };

      plugins.push(plugin);
      console.log(`✅ Discovered ${type}: ${manifest.id} (${isBuiltIn ? 'built-in' : 'custom'})`);
    } catch (err) {
      console.warn(`⚠️  Error reading plugin at ${pluginDir}:`, err);
    }
  }

  return plugins;
}

export async function discoverPlugins(): Promise<void> {
  clearRegistry();

  // Discover built-in providers
  const builtInProviders = await discoverPluginsInDir(BUILTIN_PROVIDERS_DIR, 'provider', true);
  for (const plugin of builtInProviders) {
    registerProviderPlugin(plugin);
  }

  // Discover custom providers
  const customProviders = await discoverPluginsInDir(CUSTOM_PROVIDERS_DIR, 'provider', false);
  for (const plugin of customProviders) {
    registerProviderPlugin(plugin);
  }

  // Discover built-in templates
  const builtInTemplates = await discoverPluginsInDir(BUILTIN_TEMPLATES_DIR, 'template', true);
  for (const plugin of builtInTemplates) {
    registerTemplatePlugin(plugin);
  }

  // Discover custom templates
  const customTemplates = await discoverPluginsInDir(CUSTOM_TEMPLATES_DIR, 'template', false);
  for (const plugin of customTemplates) {
    registerTemplatePlugin(plugin);
  }

  // Sync enablement state from database
  syncPluginEnablement();

  console.log(`🔌 Discovered ${getAllProviderPlugins().length} providers, ${getAllTemplatePlugins().length} templates`);
}
