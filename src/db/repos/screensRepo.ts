import { randomUUID } from 'node:crypto';
import { randomBytes } from 'crypto';
import { getDb } from '../db.js';
import type { Screen, ScreenSourceLink } from '../../types.js';

interface ScreenRow {
  id: string;
  device_id: string;
  name: string;
  width: number;
  height: number;
  template_id: string;
  template_settings_json: string;
  font_family_override: string | null;
  base_body_font_px: number;
  public_token: string;
  eink_processing_enabled: number;
  flip_output: number;
  flip_preview: number;
  created_at: string;
  updated_at: string;
}

function rowToScreen(row: ScreenRow): Screen {
  return {
    id: row.id,
    deviceId: row.device_id,
    name: row.name,
    width: row.width,
    height: row.height,
    templateId: row.template_id,
    templateSettings: JSON.parse(row.template_settings_json || '{}'),
    fontFamilyOverride: row.font_family_override,
    baseBodyFontPx: row.base_body_font_px,
    publicToken: row.public_token,
    einkProcessingEnabled: Boolean(row.eink_processing_enabled),
    flipOutput: Boolean(row.flip_output),
    flipPreview: Boolean(row.flip_preview),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function generatePublicToken(): string {
  return randomBytes(16).toString('hex');
}

// Calculate default baseBodyFontPx based on resolution
// Presets: 600x400->20, 800x480->24, 1600x1200->22
// For custom resolutions, use nearest preset by diagonal distance
function calculateDefaultFontSize(width: number, height: number): number {
  const presets = [
    { width: 600, height: 400, fontSize: 20 },
    { width: 800, height: 480, fontSize: 24 },
    { width: 1600, height: 1200, fontSize: 22 },
  ];

  const diagonal = Math.sqrt(width * width + height * height);

  let closestPreset = presets[0];
  let minDistance = Infinity;

  for (const preset of presets) {
    const presetDiagonal = Math.sqrt(preset.width * preset.width + preset.height * preset.height);
    const distance = Math.abs(diagonal - presetDiagonal);

    if (distance < minDistance) {
      minDistance = distance;
      closestPreset = preset;
    }
  }

  return closestPreset.fontSize;
}

export function getScreensByDeviceId(deviceId: string): Screen[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM screens WHERE device_id = ? ORDER BY name')
    .all(deviceId) as ScreenRow[];
  return rows.map(rowToScreen);
}

export function getEnabledScreenAssignments(sourceId: string): Array<{ screen: Screen; slotId: string }> {
  const rows = getDb().prepare(`
    SELECT screens.*, links.slot_id FROM screen_source_links AS links
    JOIN screens ON screens.id = links.screen_id
    JOIN devices ON devices.id = screens.device_id
    WHERE links.source_id = ? AND devices.enabled = 1
  `).all(sourceId) as Array<ScreenRow & { slot_id: string }>;
  return rows.map(row => ({ screen: rowToScreen(row), slotId: row.slot_id }));
}

export function getScreenById(id: string): Screen | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM screens WHERE id = ?').get(id) as ScreenRow | undefined;
  return row ? rowToScreen(row) : null;
}

export function getScreenByPublicToken(token: string): Screen | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM screens WHERE public_token = ?').get(token) as
    | ScreenRow
    | undefined;
  return row ? rowToScreen(row) : null;
}

export function getAllScreens(): Screen[] {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM screens ORDER BY device_id, name').all() as ScreenRow[];
  return rows.map(rowToScreen);
}

export interface CreateScreenInput {
  deviceId: string;
  name: string;
  width: number;
  height: number;
  templateId: string;
  templateSettings?: Record<string, unknown>;
  fontFamilyOverride?: string | null;
  baseBodyFontPx?: number;
  einkProcessingEnabled?: boolean;
  flipOutput?: boolean;
  flipPreview?: boolean;
}

export function createScreen(input: CreateScreenInput): Screen {
  const db = getDb();
  const id = randomUUID();
  const now = new Date().toISOString();
  const publicToken = generatePublicToken();

  const screen: Screen = {
    id,
    deviceId: input.deviceId,
    name: input.name,
    width: input.width,
    height: input.height,
    templateId: input.templateId,
    templateSettings: input.templateSettings ?? {},
    fontFamilyOverride: input.fontFamilyOverride ?? null,
    baseBodyFontPx: input.baseBodyFontPx ?? calculateDefaultFontSize(input.width, input.height),
    publicToken,
    einkProcessingEnabled: input.einkProcessingEnabled ?? false,
    flipOutput: input.flipOutput ?? false,
    flipPreview: input.flipPreview ?? true,
    createdAt: now,
    updatedAt: now,
  };

  db.prepare(
    `INSERT INTO screens (id, device_id, name, width, height, template_id,
     template_settings_json, font_family_override, base_body_font_px, public_token,
     eink_processing_enabled, flip_output, flip_preview, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    screen.id,
    screen.deviceId,
    screen.name,
    screen.width,
    screen.height,
    screen.templateId,
    JSON.stringify(screen.templateSettings),
    screen.fontFamilyOverride,
    screen.baseBodyFontPx,
    screen.publicToken,
    screen.einkProcessingEnabled ? 1 : 0,
    screen.flipOutput ? 1 : 0,
    screen.flipPreview ? 1 : 0,
    screen.createdAt,
    screen.updatedAt
  );

  return screen;
}

export interface UpdateScreenInput {
  name?: string;
  width?: number;
  height?: number;
  templateId?: string;
  templateSettings?: Record<string, unknown>;
  fontFamilyOverride?: string | null;
  baseBodyFontPx?: number;
  einkProcessingEnabled?: boolean;
  flipOutput?: boolean;
  flipPreview?: boolean;
}

export function updateScreen(id: string, input: UpdateScreenInput): Screen | null {
  const existing = getScreenById(id);
  if (!existing) return null;

  const db = getDb();
  const now = new Date().toISOString();

  const updated: Screen = {
    ...existing,
    name: input.name ?? existing.name,
    width: input.width ?? existing.width,
    height: input.height ?? existing.height,
    templateId: input.templateId ?? existing.templateId,
    templateSettings: input.templateSettings ?? existing.templateSettings,
    fontFamilyOverride:
      input.fontFamilyOverride !== undefined
        ? input.fontFamilyOverride
        : existing.fontFamilyOverride,
    baseBodyFontPx: input.baseBodyFontPx ?? existing.baseBodyFontPx,
    einkProcessingEnabled: input.einkProcessingEnabled ?? existing.einkProcessingEnabled,
    flipOutput: input.flipOutput ?? existing.flipOutput,
    flipPreview: input.flipPreview ?? existing.flipPreview,
    updatedAt: now,
  };

  db.prepare(
    `UPDATE screens SET name = ?, width = ?, height = ?, template_id = ?,
     template_settings_json = ?, font_family_override = ?, base_body_font_px = ?,
     eink_processing_enabled = ?, flip_output = ?, flip_preview = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    updated.name,
    updated.width,
    updated.height,
    updated.templateId,
    JSON.stringify(updated.templateSettings),
    updated.fontFamilyOverride,
    updated.baseBodyFontPx,
    updated.einkProcessingEnabled ? 1 : 0,
    updated.flipOutput ? 1 : 0,
    updated.flipPreview ? 1 : 0,
    updated.updatedAt,
    id
  );

  return updated;
}

export function deleteScreen(id: string): boolean {
  const result = getDb().prepare('DELETE FROM screens WHERE id = ?').run(id);
  return result.changes > 0;
}

export function regeneratePublicToken(screenId: string): string | null {
  const db = getDb();
  const newToken = generatePublicToken();
  const result = db
    .prepare('UPDATE screens SET public_token = ? WHERE id = ?')
    .run(newToken, screenId);
  return result.changes > 0 ? newToken : null;
}

// Screen Source Links
export function getScreenSourceLinks(screenId: string): ScreenSourceLink[] {
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT screen_id, slot_id, source_id, position FROM screen_source_links WHERE screen_id = ? ORDER BY slot_id, position'
    )
    .all(screenId) as Array<{
    screen_id: string;
    slot_id: string;
    source_id: string;
    position: number;
  }>;

  return rows.map((row) => ({
    screenId: row.screen_id,
    slotId: row.slot_id,
    sourceId: row.source_id,
    position: row.position,
  }));
}

export function setScreenSourceLinks(
  screenId: string,
  links: Array<{ slotId: string; sourceId: string; position?: number }>
): void {
  const db = getDb();

  const clear = db.prepare('DELETE FROM screen_source_links WHERE screen_id = ?');
  const insert = db.prepare(
    'INSERT INTO screen_source_links (screen_id, slot_id, source_id, position) VALUES (?, ?, ?, ?)'
  );

  db.transaction(() => {
    clear.run(screenId);
    links.forEach((link, index) => insert.run(screenId, link.slotId, link.sourceId, link.position ?? index));
  })();
}

export function getSourceLinksBySlot(
  screenId: string,
  slotId: string
): ScreenSourceLink[] {
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT screen_id, slot_id, source_id, position FROM screen_source_links WHERE screen_id = ? AND slot_id = ? ORDER BY position'
    )
    .all(screenId, slotId) as Array<{
    screen_id: string;
    slot_id: string;
    source_id: string;
    position: number;
  }>;

  return rows.map((row) => ({
    screenId: row.screen_id,
    slotId: row.slot_id,
    sourceId: row.source_id,
    position: row.position,
  }));
}
