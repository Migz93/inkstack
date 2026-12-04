import { getDb } from '../db.js';
import { getBoardCheckInById } from './boardCheckInsRepo.js';
import { getRunById, HISTORY_PAGE_SIZE } from './runsRepo.js';

type EventRef = { kind: 'generation'; id: string } | { kind: 'check-in'; id: number; wakeId: number | null };

const SLEEP_REPORT_GRACE_MS = 120_000;
const PENDING_CHECK_IN_REFRESH_MS = 5_000;

// Bundled firmware reports uptime in whole seconds. Compare inferred boot times
// with a small tolerance for truncation and the time taken to send each report.
const visibleCheckIns = `WITH reports AS (
  SELECT id, reported_at, next_wake_at, uptime_seconds,
    LAG(id) OVER report_order AS previous_id,
    LAG(next_wake_at) OVER report_order AS previous_next_wake_at,
    LAG(uptime_seconds) OVER report_order AS previous_uptime,
    LAG(reported_at) OVER report_order AS previous_reported_at
  FROM board_check_ins WHERE device_id = @deviceId
  WINDOW report_order AS (ORDER BY reported_at, id)
), cycles AS (
  SELECT *, CASE WHEN next_wake_at IS NOT NULL AND previous_next_wake_at IS NULL
    AND uptime_seconds >= previous_uptime
    AND ABS(unixepoch(reported_at, 'subsec') - unixepoch(previous_reported_at, 'subsec')
      - (uptime_seconds - previous_uptime)) <= 2
    THEN previous_id END AS wake_id
  FROM reports
), entries AS (
  SELECT *, LEAD(wake_id) OVER report_order AS following_wake_id,
    LEAD(id) OVER report_order AS following_id
  FROM cycles WINDOW report_order AS (ORDER BY reported_at, id)
), pending_check_in AS (
  SELECT id, reported_at FROM entries
  WHERE following_id IS NULL AND next_wake_at IS NULL
    AND uptime_seconds IS NOT NULL AND reported_at > @pendingAfter
), visible_check_ins AS (
  SELECT id, CASE WHEN wake_id IS NOT NULL THEN previous_reported_at ELSE reported_at END AS event_at,
    wake_id FROM entries
  WHERE following_wake_id IS NOT id AND id IS NOT (SELECT id FROM pending_check_in)
)`;

export function getDeviceHistoryTimeline(deviceId: string, requestedPage: number) {
  const db = getDb();
  return db.transaction(() => {
    const now = Date.now();
    const scope = { deviceId, pendingAfter: new Date(now - SLEEP_REPORT_GRACE_MS).toISOString() };
    const { total, pendingAt } = db.prepare(visibleCheckIns + ` SELECT
      (SELECT COUNT(*) FROM runs WHERE device_id = @deviceId) +
      (SELECT COUNT(*) FROM visible_check_ins) AS total,
      (SELECT reported_at FROM pending_check_in) AS pendingAt`)
      .get(scope) as { total: number; pendingAt: string | null };
    const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE)));
    const refs = db.prepare(visibleCheckIns + ` SELECT 'generation' AS kind, id, started_at AS event_at,
      NULL AS wakeId FROM runs WHERE device_id = @deviceId
      UNION ALL
      SELECT 'check-in', id, event_at, wake_id FROM visible_check_ins
      ORDER BY event_at DESC, kind, id DESC LIMIT @limit OFFSET @offset`)
      .all({ ...scope, limit: HISTORY_PAGE_SIZE, offset: (page - 1) * HISTORY_PAGE_SIZE }) as EventRef[];
    // The count, page of IDs and corresponding records come from the same SQLite snapshot.
    const entries = refs.map(ref => {
      if (ref.kind === 'generation') return { kind: ref.kind, run: getRunById(ref.id)! };
      const report = getBoardCheckInById(ref.id)!;
      const wake = ref.wakeId === null ? undefined : getBoardCheckInById(ref.wakeId);
      return { kind: ref.kind, checkIn: {
        ...report,
        wakeCheckInAt: wake?.reportedAt ?? null,
        expectedWakeAt: wake?.expectedWakeAt ?? report.expectedWakeAt,
        wifiRssi: report.wifiRssi ?? wake?.wifiRssi ?? null,
        batteryMv: report.batteryMv ?? wake?.batteryMv ?? null,
        batteryPercent: report.batteryMv === null ? wake?.batteryPercent ?? null : report.batteryPercent,
      } };
    });
    const refreshAfterMs = pendingAt === null ? undefined : Math.min(
      PENDING_CHECK_IN_REFRESH_MS, Date.parse(pendingAt) + SLEEP_REPORT_GRACE_MS - now,
    );
    return { page, pageSize: HISTORY_PAGE_SIZE, total, entries, refreshAfterMs };
  })();
}
