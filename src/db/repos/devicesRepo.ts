import { randomUUID } from 'node:crypto';
import { getDb } from '../db.js';
import type { Device } from '../../types.js';

interface DeviceRow {
  id: string;
  name: string;
  enabled: number;
  schedule_mode: string;
  schedule_cron: string | null;
  default_font_family: string;
  created_at: string;
  updated_at: string;
}

function rowToDevice(row: DeviceRow): Device {
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled === 1,
    scheduleMode: row.schedule_mode as 'global' | 'override',
    scheduleCron: row.schedule_cron,
    defaultFontFamily: row.default_font_family,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getAllDevices(): Device[] {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM devices ORDER BY name').all() as DeviceRow[];
  return rows.map(rowToDevice);
}

export function getDeviceById(id: string): Device | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as DeviceRow | undefined;
  return row ? rowToDevice(row) : null;
}

export function getEnabledDevices(): Device[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM devices WHERE enabled = 1 ORDER BY name')
    .all() as DeviceRow[];
  return rows.map(rowToDevice);
}

export interface CreateDeviceInput {
  name: string;
  enabled?: boolean;
  scheduleMode?: 'global' | 'override';
  scheduleCron?: string | null;
  defaultFontFamily?: string;
}

export function createDevice(input: CreateDeviceInput): Device {
  const db = getDb();
  const id = randomUUID();
  const now = new Date().toISOString();

  const device: Device = {
    id,
    name: input.name,
    enabled: input.enabled ?? true,
    scheduleMode: input.scheduleMode ?? 'global',
    scheduleCron: input.scheduleCron ?? null,
    defaultFontFamily: input.defaultFontFamily ?? 'Inter',
    createdAt: now,
    updatedAt: now,
  };

  db.prepare(
    `INSERT INTO devices (id, name, enabled, schedule_mode, schedule_cron,
     default_font_family, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    device.id,
    device.name,
    device.enabled ? 1 : 0,
    device.scheduleMode,
    device.scheduleCron,
    device.defaultFontFamily,
    device.createdAt,
    device.updatedAt
  );

  return device;
}

export interface UpdateDeviceInput {
  name?: string;
  enabled?: boolean;
  scheduleMode?: 'global' | 'override';
  scheduleCron?: string | null;
  defaultFontFamily?: string;
}

export function updateDevice(id: string, input: UpdateDeviceInput): Device | null {
  const existing = getDeviceById(id);
  if (!existing) return null;

  const db = getDb();
  const now = new Date().toISOString();

  const updated: Device = {
    ...existing,
    name: input.name ?? existing.name,
    enabled: input.enabled ?? existing.enabled,
    scheduleMode: input.scheduleMode ?? existing.scheduleMode,
    scheduleCron: input.scheduleCron !== undefined ? input.scheduleCron : existing.scheduleCron,
    defaultFontFamily: input.defaultFontFamily ?? existing.defaultFontFamily,
    updatedAt: now,
  };

  db.prepare(
    `UPDATE devices SET name = ?, enabled = ?, schedule_mode = ?, schedule_cron = ?,
     default_font_family = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    updated.name,
    updated.enabled ? 1 : 0,
    updated.scheduleMode,
    updated.scheduleCron,
    updated.defaultFontFamily,
    updated.updatedAt,
    id
  );

  return updated;
}

export function deleteDevice(id: string): boolean {
  const db = getDb();
  const result = db.prepare('DELETE FROM devices WHERE id = ?').run(id);
  return result.changes > 0;
}
