import { randomUUID } from 'node:crypto';
import { getDb } from '../db.js';
import { requireSmbKey, sealSmbConfig } from '../../storage/smbSecrets.js';
import type { CalendarFeedColour, Source, ProviderCategory } from '../../types.js';

interface SourceRow {
  id: string;
  name: string;
  provider_id: string;
  category: string;
  calendar_colour: CalendarFeedColour | null;
  config_json: string;
  enabled: number;
  created_at: string;
  updated_at: string;
}

function rowToSource(row: SourceRow): Source {
  return {
    id: row.id,
    name: row.name,
    providerId: row.provider_id,
    category: row.category as ProviderCategory,
    calendarColour: row.calendar_colour,
    config: JSON.parse(row.config_json || '{}'),
    enabled: row.enabled === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function protectStoredSmbPasswords(): void {
  const db = getDb();
  const rows = db.prepare("SELECT id, config_json FROM sources WHERE provider_id = 'smb_folder'")
    .all() as Pick<SourceRow, 'id' | 'config_json'>[];
  const configs = rows.map(row => ({ id: row.id, config: JSON.parse(row.config_json) as Record<string, unknown> }));
  const legacy = configs.filter(({ config }) => typeof config.password === 'string');
  const cleanupKey = 'storage.smbPasswordCleanup';
  if (legacy.length) {
    const createKey = !configs.some(({ config }) => typeof config.password === 'object');
    if (!createKey) {
      try {
        requireSmbKey();
      } catch {
        console.warn('Could not migrate legacy SMB passwords. Restore the SMB credentials key and restart Inkstack.');
        return;
      }
    }
    db.pragma('secure_delete = ON');
    const update = db.prepare('UPDATE sources SET config_json = ? WHERE id = ?');
    db.transaction(() => {
      for (const { id, config } of legacy) update.run(JSON.stringify(sealSmbConfig(config, id, createKey)), id);
      db.prepare('INSERT OR IGNORE INTO settings (key, value_json) VALUES (?, ?)').run(cleanupKey, 'true');
    }).immediate();
  }
  if (db.prepare('SELECT 1 FROM settings WHERE key = ?').get(cleanupKey)) {
    db.exec('VACUUM');
    const [checkpoint] = db.pragma('wal_checkpoint(TRUNCATE)') as { busy: number }[];
    if (checkpoint.busy) throw new Error('Could not finish cleaning legacy SMB password storage');
    db.prepare('DELETE FROM settings WHERE key = ?').run(cleanupKey);
  }
}

function serializeConfig(source: Source): string {
  if (source.providerId !== 'smb_folder' || typeof source.config.password !== 'string') {
    return JSON.stringify(source.config);
  }
  const encrypted = getDb().prepare(
    `SELECT 1 FROM sources WHERE provider_id = 'smb_folder' AND json_type(config_json, '$.password') = 'object' LIMIT 1`
  ).get();
  return JSON.stringify(sealSmbConfig(source.config, source.id, !encrypted));
}

export function getAllSources(): Source[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM sources ORDER BY category, name')
    .all() as SourceRow[];
  return rows.map(rowToSource);
}

export function getSourceById(id: string): Source | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM sources WHERE id = ?').get(id) as
    | SourceRow
    | undefined;
  return row ? rowToSource(row) : null;
}

export function getSourcesByCategory(category: ProviderCategory): Source[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM sources WHERE category = ? ORDER BY name')
    .all(category) as SourceRow[];
  return rows.map(rowToSource);
}

export function getEnabledSources(): Source[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM sources WHERE enabled = 1 ORDER BY category, name')
    .all() as SourceRow[];
  return rows.map(rowToSource);
}

export interface CreateSourceInput {
  name: string;
  providerId: string;
  category: ProviderCategory;
  calendarColour?: CalendarFeedColour | null;
  config?: Record<string, unknown>;
  enabled?: boolean;
}

export function createSource(input: CreateSourceInput): Source {
  const db = getDb();
  const id = randomUUID();
  const now = new Date().toISOString();

  const source: Source = {
    id,
    name: input.name,
    providerId: input.providerId,
    category: input.category,
    calendarColour: input.calendarColour ?? null,
    config: input.config ?? {},
    enabled: input.enabled ?? true,
    createdAt: now,
    updatedAt: now,
  };

  db.prepare(
    `INSERT INTO sources (id, name, provider_id, category, calendar_colour, config_json, enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    source.id,
    source.name,
    source.providerId,
    source.category,
    source.calendarColour,
    serializeConfig(source),
    source.enabled ? 1 : 0,
    source.createdAt,
    source.updatedAt
  );

  return source;
}

export interface UpdateSourceInput {
  name?: string;
  calendarColour?: CalendarFeedColour | null;
  config?: Record<string, unknown>;
  enabled?: boolean;
}

export function updateSource(
  id: string,
  input: UpdateSourceInput
): Source | null {
  const existing = getSourceById(id);
  if (!existing) return null;

  const db = getDb();
  const now = new Date().toISOString();

  const updated: Source = {
    ...existing,
    name: input.name ?? existing.name,
    calendarColour: input.calendarColour === undefined ? existing.calendarColour : input.calendarColour,
    config: input.config ?? existing.config,
    enabled: input.enabled ?? existing.enabled,
    updatedAt: now,
  };

  db.prepare(
    `UPDATE sources SET name = ?, calendar_colour = ?, config_json = ?, enabled = ?, updated_at = ?
     WHERE id = ?`
  ).run(updated.name, updated.calendarColour, serializeConfig(updated), updated.enabled ? 1 : 0, updated.updatedAt, id);

  return updated;
}

export function deleteSource(id: string): boolean {
  const db = getDb();
  // Delete screen source links first
  db.prepare('DELETE FROM screen_source_links WHERE source_id = ?').run(id);
  const result = db.prepare('DELETE FROM sources WHERE id = ?').run(id);
  return result.changes > 0;
}
