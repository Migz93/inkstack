import type { PhotoSelectionRequest } from '../types.js';
import { getDb } from '../db/db.js';
import { getAiConnection, usageMonth } from './connections.js';

export interface ImageKey {
  rootId: string;
  sourceId: string;
  orientation: PhotoSelectionRequest['orientation'];
  occurrence: number;
}

interface ImageRow {
  attempted_window: string | null;
  ready_window: string | null;
  prompt_index: number | null;
  png: Buffer | null;
  error: string | null;
}

const whereKey = 'root_id = @rootId AND source_id = @sourceId AND orientation = @orientation AND occurrence = @occurrence';

export function imageState(key: ImageKey) {
  return getDb().prepare('SELECT attempted_window, ready_window, prompt_index, png, error FROM ai_images WHERE ' + whereKey)
    .get(key) as ImageRow | undefined;
}

export function recentImageAttempt(sourceId: string) {
  return getDb().prepare('SELECT error, ready_window = attempted_window AS ready FROM ai_images ' +
    'WHERE source_id = ? ORDER BY updated_at DESC LIMIT 1').get(sourceId) as
    { error: string | null; ready: 0 | 1 | null } | undefined;
}

export function hasAvailableRequests(connectionId: string, limit: number, month = usageMonth()) {
  const current = getDb().prepare('SELECT requests FROM ai_usage WHERE connection_id = ? AND month = ?')
    .get(connectionId, month) as { requests: number } | undefined;
  return (current?.requests ?? 0) < limit;
}

export function claimImage(key: ImageKey, window: string, promptIndex: number, connectionId: string) {
  const db = getDb();
  return db.transaction(() => {
    const connection = getAiConnection(connectionId);
    if (!connection || imageState(key)?.attempted_window === window) return false;
    const month = usageMonth();
    if (!hasAvailableRequests(connection.id, connection.monthly_limit, month)) return false;
    markAttempt(key, window, promptIndex, null);
    db.prepare(`
      INSERT INTO ai_usage (connection_id, month, requests) VALUES (?, ?, 1)
      ON CONFLICT(connection_id, month) DO UPDATE SET requests = requests + 1
    `).run(connection.id, month);
    return month;
  }).immediate();
}

export function recordImageCost(connectionId: string, month: string, microUsd: number) {
  getDb().prepare(`
    UPDATE ai_usage SET estimated_cost_microusd = estimated_cost_microusd + ?, costed_requests = costed_requests + 1
    WHERE connection_id = ? AND month = ?
  `).run(microUsd, connectionId, month);
}

function markAttempt(key: ImageKey, window: string, promptIndex: number, error: string | null) {
  getDb().prepare(`
    INSERT INTO ai_images (root_id, source_id, orientation, occurrence, attempted_window, prompt_index, error)
    VALUES (@rootId, @sourceId, @orientation, @occurrence, @window, @promptIndex, @error)
    ON CONFLICT(root_id, source_id, orientation, occurrence) DO UPDATE
      SET attempted_window = excluded.attempted_window, prompt_index = excluded.prompt_index,
          error = excluded.error, updated_at = CURRENT_TIMESTAMP
  `).run({ ...key, window, promptIndex, error });
}

export function recordPreparationError(key: ImageKey, window: string, error: string) {
  getDb().prepare(`
    INSERT INTO ai_images (root_id, source_id, orientation, occurrence, error)
    VALUES (@rootId, @sourceId, @orientation, @occurrence, @error)
    ON CONFLICT(root_id, source_id, orientation, occurrence) DO UPDATE
      SET error = excluded.error, updated_at = CURRENT_TIMESTAMP
      WHERE ai_images.attempted_window IS NOT @window
  `).run({ ...key, window, error });
}

export function finishImage(key: ImageKey, window: string, result: Buffer | string) {
  if (typeof result === 'string') {
    getDb().prepare('UPDATE ai_images SET error = @error, updated_at = CURRENT_TIMESTAMP WHERE ' + whereKey + ' AND attempted_window = @window')
      .run({ ...key, window, error: result });
    return;
  }
  getDb().prepare('UPDATE ai_images SET png = @png, ready_window = @window, error = NULL, updated_at = CURRENT_TIMESTAMP WHERE ' +
    whereKey + ' AND attempted_window = @window').run({ ...key, window, png: result });
}
