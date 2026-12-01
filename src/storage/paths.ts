import { mkdir } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';

// Base paths
export const APP_DIR = process.env.APP_DIR || '/app';
export const CONFIG_DIR = process.env.CONFIG_DIR || '/config';

// Config subdirectories
export const DB_PATH = path.join(CONFIG_DIR, 'inkstack.db');
export const OUTPUT_DIR = path.join(CONFIG_DIR, 'output');
export const HISTORY_DIR = path.join(CONFIG_DIR, 'history');
export const FONTS_DIR = path.join(CONFIG_DIR, 'fonts');
export const BUNDLED_FONTS_DIR = path.join(APP_DIR, 'fonts');
export const CUSTOM_PROVIDERS_DIR = path.join(CONFIG_DIR, 'providers');
export const CUSTOM_TEMPLATES_DIR = path.join(CONFIG_DIR, 'templates');
export const CACHE_DIR = path.join(CONFIG_DIR, 'cache');

// Built-in plugin paths
export const BUILTIN_PROVIDERS_DIR = path.join(APP_DIR, 'providers');
export const BUILTIN_TEMPLATES_DIR = path.join(APP_DIR, 'templates');

// Migrations path
export const MIGRATIONS_DIR = path.join(APP_DIR, 'migrations');

// UI static files
export const UI_DIST_DIR = path.join(APP_DIR, 'ui', 'dist');

export async function ensureDirectories(): Promise<void> {
  const dirs = [
    CONFIG_DIR,
    OUTPUT_DIR,
    HISTORY_DIR,
    FONTS_DIR,
    CUSTOM_PROVIDERS_DIR,
    CUSTOM_TEMPLATES_DIR,
    CACHE_DIR,
  ];

  for (const dir of dirs) {
    if (!existsSync(dir)) {
      await mkdir(dir, { recursive: true });
      console.log(`📁 Created directory: ${dir}`);
    }
  }
}

export function getOutputPath(deviceId: string, screenId: string): string {
  return path.resolve(OUTPUT_DIR, deviceId, screenId + '.png');
}

export function getHistoryRunDir(deviceId: string, timestamp: string): string {
  return path.join(HISTORY_DIR, deviceId, timestamp);
}

export function getHistoryImagePath(deviceId: string, timestamp: string, screenId: string): string {
  return path.resolve(HISTORY_DIR, deviceId, timestamp, screenId + '.png');
}

export function getDeviceOutputDir(deviceId: string): string {
  return path.join(OUTPUT_DIR, deviceId);
}

export function getDeviceHistoryDir(deviceId: string): string {
  return path.join(HISTORY_DIR, deviceId);
}
