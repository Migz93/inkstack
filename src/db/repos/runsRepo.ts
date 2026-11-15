import { randomUUID } from 'node:crypto';
import { getDb } from '../db.js';
import type { Run, RunAsset } from '../../types.js';

interface RunRow {
  id: string;
  device_id: string;
  started_at: string;
  finished_at: string | null;
  status: string;
  error_message: string | null;
}

interface RunAssetRow {
  run_id: string;
  screen_id: string;
  file_path: string;
}

function rowToRun(row: RunRow): Run {
  return {
    id: row.id,
    deviceId: row.device_id,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    status: row.status as 'running' | 'success' | 'failed',
    errorMessage: row.error_message,
  };
}

function rowToRunAsset(row: RunAssetRow): RunAsset {
  return {
    runId: row.run_id,
    screenId: row.screen_id,
    filePath: row.file_path,
  };
}

export function getRunsByDeviceId(deviceId: string, limit = 50): Run[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM runs WHERE device_id = ? ORDER BY started_at DESC LIMIT ?')
    .all(deviceId, limit) as RunRow[];
  return rows.map(rowToRun);
}

export function getRunById(id: string): Run | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM runs WHERE id = ?').get(id) as RunRow | undefined;
  return row ? rowToRun(row) : null;
}

export function getLatestRunByDeviceId(deviceId: string): Run | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM runs WHERE device_id = ? ORDER BY started_at DESC LIMIT 1')
    .get(deviceId) as RunRow | undefined;
  return row ? rowToRun(row) : null;
}

export function createRun(deviceId: string): Run {
  const db = getDb();
  const id = randomUUID();
  const now = new Date().toISOString();

  const run: Run = {
    id,
    deviceId,
    startedAt: now,
    finishedAt: null,
    status: 'running',
    errorMessage: null,
  };

  db.prepare(
    `INSERT INTO runs (id, device_id, started_at, finished_at, status, error_message)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(run.id, run.deviceId, run.startedAt, run.finishedAt, run.status, run.errorMessage);

  return run;
}

export function completeRun(id: string, status: 'success' | 'failed', errorMessage?: string): void {
  const db = getDb();
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE runs SET finished_at = ?, status = ?, error_message = ? WHERE id = ?`
  ).run(now, status, errorMessage ?? null, id);
}

export function getRunAssets(runId: string): RunAsset[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM run_assets WHERE run_id = ?')
    .all(runId) as RunAssetRow[];
  return rows.map(rowToRunAsset);
}

export function addRunAsset(runId: string, screenId: string, filePath: string): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO run_assets (run_id, screen_id, file_path) VALUES (?, ?, ?)`
  ).run(runId, screenId, filePath);
}

export function deleteRunsByDeviceId(deviceId: string): void {
  const db = getDb();
  const runs = getRunsByDeviceId(deviceId, 10000);
  for (const run of runs) {
    db.prepare('DELETE FROM run_assets WHERE run_id = ?').run(run.id);
  }
  db.prepare('DELETE FROM runs WHERE device_id = ?').run(deviceId);
}

export function deleteOldRuns(deviceId: string, keepCount: number): void {
  const db = getDb();

  // Get runs to delete (older than keepCount)
  const runsToDelete = db
    .prepare(
      `SELECT id FROM runs WHERE device_id = ? ORDER BY started_at DESC LIMIT -1 OFFSET ?`
    )
    .all(deviceId, keepCount) as Array<{ id: string }>;

  for (const run of runsToDelete) {
    db.prepare('DELETE FROM run_assets WHERE run_id = ?').run(run.id);
    db.prepare('DELETE FROM runs WHERE id = ?').run(run.id);
  }
}
