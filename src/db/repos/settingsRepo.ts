import { getDb } from '../db.js';
import type { GlobalSettings } from '../../types.js';

const DEFAULT_SETTINGS: GlobalSettings = {
  aiCostCurrency: 'USD',
  globalCron: '0 */6 * * *', // Every 6 hours
  generateOnStartup: true,
  historyRetentionDays: 30,
  historyMaxRunsPerDevice: 100,
  locale: 'auto',
  timezone: 'auto',
  allowCustomProviders: false,
  allowCustomTemplates: false,
  allowCustomHardware: false,
};

export function getSettings(): GlobalSettings {
  const db = getDb();
  const settings = { ...DEFAULT_SETTINGS };

  const rows = db.prepare('SELECT key, value_json FROM settings').all() as Array<{
    key: string;
    value_json: string;
  }>;

  for (const row of rows) {
    const key = row.key as keyof GlobalSettings;
    if (Object.hasOwn(settings, key)) {
      try {
        (settings as Record<string, unknown>)[key] = JSON.parse(row.value_json);
      } catch {
        // Keep default if parse fails
      }
    }
  }

  return settings;
}

export function getSetting<K extends keyof GlobalSettings>(key: K): GlobalSettings[K] {
  const db = getDb();
  const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get(key) as
    | { value_json: string }
    | undefined;

  if (row) {
    try {
      return JSON.parse(row.value_json) as GlobalSettings[K];
    } catch {
      // Return default
    }
  }

  return DEFAULT_SETTINGS[key];
}

export function setSetting<K extends keyof GlobalSettings>(
  key: K,
  value: GlobalSettings[K]
): void {
  const db = getDb();
  const valueJson = JSON.stringify(value);

  db.prepare(
    `INSERT INTO settings (key, value_json) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`
  ).run(key, valueJson);
}

export function updateSettings(updates: Partial<GlobalSettings>): void {
  getDb().transaction(() => {
    for (const [key, value] of Object.entries(updates)) {
      if (Object.hasOwn(DEFAULT_SETTINGS, key)) {
        setSetting(key as keyof GlobalSettings, value as GlobalSettings[keyof GlobalSettings]);
      }
    }
  })();
}
