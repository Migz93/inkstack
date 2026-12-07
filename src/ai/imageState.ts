import type { PhotoSelectionRequest } from '../types.js';
import { getDb } from '../db/db.js';
import { queueCachedImageArchive, queueImageArchive } from './imageArchive.js';
import { getAiConnection, usageMonth } from './connections.js';

export interface ImageKey {
  rootId: string;
  sourceId: string;
  orientation: PhotoSelectionRequest['orientation'];
  window: string;
  isEvent: 0 | 1;
  requestedAt: number;
}

interface ImageRow {
  attempted: 0 | 1;
  ready: 0 | 1;
  png: Buffer | null;
  has_png: 0 | 1;
  error: string | null;
  rejected_credential: string | null;
  preparation_retry_delayed: 0 | 1;
}

const matchingSource = 'root_id = @rootId AND source_id = @sourceId AND orientation = @orientation';
const matchingWindow = matchingSource + ' AND window = @window';
const interrupted = 'The AI request for this period was interrupted';
export const matchLayoutSuffix = ':match_screen';
const matchingLayout = '(substr(window, -length(@layoutSuffix)) = @layoutSuffix) = @matchLayout';

function layoutParams(key: ImageKey) {
  return { ...key, layoutSuffix: matchLayoutSuffix, matchLayout: Number(key.window.endsWith(matchLayoutSuffix)) };
}

export function imageState(key: ImageKey, includePng = true) {
  return getDb().prepare(`SELECT attempted, ready, CASE WHEN @includePng THEN png END AS png,
    png IS NOT NULL AS has_png, error, rejected_credential,
    (error IS NOT NULL AND rejected_credential IS NULL AND updated_at > datetime('now', '-1 minute'))
      AS preparation_retry_delayed
    FROM ai_image_attempts WHERE ${matchingWindow}`)
    .get({ ...key, includePng: Number(includePng) }) as ImageRow | undefined;
}

export function fallbackImage(key: ImageKey) {
  return getDb().prepare(`SELECT png FROM ai_image_attempts WHERE ${matchingSource}
    AND is_event = 0 AND requested_at <= @requestedAt AND png IS NOT NULL
    AND ${matchingLayout}
    ORDER BY requested_at DESC, id DESC LIMIT 1`).get(layoutParams(key)) as
    { png: Buffer } | undefined;
}

export function previousPromptIndex(key: ImageKey) {
  const row = getDb().prepare(`SELECT prompt_index FROM ai_image_attempts WHERE ${matchingSource}
    AND is_event = @isEvent AND requested_at <= @requestedAt AND window <> @window AND prompt_index IS NOT NULL
    AND ${matchingLayout}
    ORDER BY requested_at DESC, id DESC LIMIT 1`).get(layoutParams(key)) as { prompt_index: number } | undefined;
  return row?.prompt_index;
}

export function recentImageAttempt(sourceId: string) {
  // Migration 017 backfills before creating the order triggers, so legacy rows share update_order = 0.
  // Their updated_at and requested_at timestamps distinguish a reservation from an older ready image.
  return getDb().prepare(`SELECT error, ready AND png IS NOT NULL AS ready FROM ai_image_attempts
    WHERE source_id = ? ORDER BY update_order DESC, updated_at DESC, requested_at DESC, id DESC LIMIT 1`).get(sourceId) as
    { error: string | null; ready: 0 | 1 } | undefined;
}

export function hasAvailableRequests(connectionId: string, limit: number, month = usageMonth()) {
  const current = getDb().prepare('SELECT requests FROM ai_usage WHERE connection_id = ? AND month = ?')
    .get(connectionId, month) as { requests: number } | undefined;
  return (current?.requests ?? 0) < limit;
}

export function hasActiveImageRequest({ connectionId, sourceId }: { connectionId?: string; sourceId?: string }) {
  return !!getDb().prepare(`SELECT 1 FROM ai_image_attempts WHERE attempted = 1 AND ready = 0 AND error IS NULL
    AND (dispatch_connection_id = @connectionId OR root_id = @sourceId OR source_id = @sourceId) LIMIT 1`)
    .get({ connectionId: connectionId ?? null, sourceId: sourceId ?? null });
}

function cacheNamespace(window: string) {
  return window.split('/').map(part => part.replace(/^(day|hour):(\d+):-?\d+(:match_screen)?$/, '$1:$2$3')).join('/');
}

export function claimImage(key: ImageKey, promptIndex: number, connectionId: string) {
  const db = getDb();
  return db.transaction(() => {
    const connection = getAiConnection(connectionId);
    const month = usageMonth();
    if (!connection || !hasAvailableRequests(connection.id, connection.monthly_limit, month)) return false;
    const claim = db.prepare(`
      INSERT INTO ai_image_attempts (root_id, source_id, orientation, window, is_event, requested_at, attempted, prompt_index, dispatch_connection_id, cache_namespace)
      VALUES (@rootId, @sourceId, @orientation, @window, @isEvent, @requestedAt, 1, @promptIndex, @connectionId, @namespace)
      ON CONFLICT(root_id, source_id, orientation, window) DO UPDATE SET
        attempted = 1, requested_at = excluded.requested_at, prompt_index = excluded.prompt_index,
        error = NULL, rejected_credential = NULL, updated_at = CURRENT_TIMESTAMP,
        dispatch_connection_id = excluded.dispatch_connection_id, cache_namespace = excluded.cache_namespace
      WHERE ai_image_attempts.attempted = 0 AND ai_image_attempts.rejected_credential IS NOT @credential
    `).run({ ...key, promptIndex, connectionId, namespace: cacheNamespace(key.window), credential: connection.credential_revision });
    if (!claim.changes) return false;
    db.prepare(`
      INSERT INTO ai_usage (connection_id, month, requests) VALUES (?, ?, 1)
      ON CONFLICT(connection_id, month) DO UPDATE SET requests = requests + 1
    `).run(connection.id, month);
    return month;
  }).immediate();
}

export function releaseRejectedCredential(key: ImageKey, connectionId: string, month: string, credential: string, error: string) {
  const db = getDb();
  db.transaction(() => {
    const released = db.prepare(`UPDATE ai_image_attempts SET attempted = 0, prompt_index = NULL, error = @error,
      rejected_credential = @credential, updated_at = CURRENT_TIMESTAMP
      WHERE ${matchingWindow} AND attempted = 1 AND ready = 0`).run({ ...key, credential, error });
    if (released.changes) {
      db.prepare('UPDATE ai_usage SET requests = requests - 1 WHERE connection_id = ? AND month = ? AND requests > 0')
        .run(connectionId, month);
    }
  }).immediate();
}

export function recordImageCost(connectionId: string, month: string, microUsd: number) {
  getDb().prepare(`
    UPDATE ai_usage SET estimated_cost_microusd = estimated_cost_microusd + ?, costed_requests = costed_requests + 1
    WHERE connection_id = ? AND month = ?
  `).run(microUsd, connectionId, month);
}

export function recordPreparationError(key: ImageKey, error: string, credentialRevision?: string) {
  getDb().prepare(`
    INSERT INTO ai_image_attempts (root_id, source_id, orientation, window, is_event, requested_at, error)
    VALUES (@rootId, @sourceId, @orientation, @window, @isEvent, @requestedAt, @error)
    ON CONFLICT(root_id, source_id, orientation, window) DO UPDATE
      SET error = excluded.error, rejected_credential = NULL, updated_at = CURRENT_TIMESTAMP
      WHERE ai_image_attempts.attempted = 0 AND (rejected_credential IS NULL OR rejected_credential <> @credentialRevision)
  `).run({ ...key, error, credentialRevision: credentialRevision ?? null });
}

export function finishImage(key: ImageKey, result: Buffer | string, archive?: { connectionId: string; retentionDays: number }) {
  if (typeof result === 'string') {
    getDb().prepare(`UPDATE ai_image_attempts SET error = @error, updated_at = CURRENT_TIMESTAMP
      WHERE ${matchingWindow} AND attempted = 1 AND ready = 0`).run({ ...key, error: result });
    return;
  }
  const db = getDb();
  const connectionId = archive?.connectionId ?? null;
  const retentionDays = archive ? getAiConnection(archive.connectionId)?.retention_days ?? archive.retentionDays : null;
  const saved = db.prepare(`UPDATE ai_image_attempts SET png = @png, ready = 1, error = NULL, updated_at = CURRENT_TIMESTAMP,
    archive_connection_id = @connectionId, archive_retention_days = @retentionDays
    WHERE ${matchingWindow} AND attempted = 1 AND ready = 0 RETURNING id`)
    .get({ ...key, png: result, connectionId, retentionDays }) as { id: number } | undefined;
  if (connectionId === null || retentionDays === null) return;
  try {
    return saved ? queueCachedImageArchive(saved.id) : queueImageArchive(result, connectionId, retentionDays);
  } catch {
    console.warn('Could not queue an AI image for archiving');
  }
}

export function settleInterruptedImages() {
  getDb().prepare(`UPDATE ai_image_attempts SET error = ? WHERE attempted = 1 AND ready = 0 AND error IS NULL`).run(interrupted);
}

export function pruneImageAttempts() {
  // Keep paid reservations and the latest regular image per cadence and layout. Older unclassified PNGs stay available.
  getDb().exec(`
    UPDATE ai_image_attempts AS older SET png = NULL WHERE png IS NOT NULL AND archive_connection_id IS NULL AND (
      (is_event = 1 AND updated_at < datetime('now', '-7 days')) OR
      (is_event = 0 AND updated_at < datetime('now', '-15 minutes') AND EXISTS (
        SELECT 1 FROM ai_image_attempts AS newer
        WHERE newer.root_id = older.root_id AND newer.source_id = older.source_id
          AND newer.orientation = older.orientation AND newer.is_event = 0 AND newer.png IS NOT NULL
          AND (substr(newer.window, -length('${matchLayoutSuffix}')) = '${matchLayoutSuffix}')
            = (substr(older.window, -length('${matchLayoutSuffix}')) = '${matchLayoutSuffix}')
          AND newer.cache_namespace = older.cache_namespace
          AND (newer.requested_at, newer.id) > (older.requested_at, older.id)
      ))
    );
    -- A cadence can last 365 days or hours. Allow two days for local timezone shifts.
    DELETE FROM ai_image_attempts AS attempt WHERE attempted = 0 AND updated_at < datetime('now', '-7 days') AND (
      rejected_credential IS NULL OR is_event = 1 OR
      (dispatch_connection_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM ai_connections AS connection WHERE connection.id = attempt.dispatch_connection_id
          AND connection.credential_revision = attempt.rejected_credential
      )) OR updated_at < CASE WHEN window GLOB 'hour:*' OR window GLOB '*/hour:*'
        THEN datetime('now', '-17 days') ELSE datetime('now', '-367 days') END
    );
  `);
}
