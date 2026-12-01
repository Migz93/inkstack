import { getDb } from '../db.js';
import { getBoardCheckInById } from './boardCheckInsRepo.js';
import { getRunById, HISTORY_PAGE_SIZE } from './runsRepo.js';

type EventRef = { kind: 'generation'; id: string } | { kind: 'check-in'; id: number };

export function getDeviceHistoryTimeline(deviceId: string, requestedPage: number) {
  const db = getDb();
  return db.transaction(() => {
    const { total } = db.prepare(`SELECT
      (SELECT COUNT(*) FROM runs WHERE device_id = @deviceId) +
      (SELECT COUNT(*) FROM board_check_ins WHERE device_id = @deviceId) AS total`)
      .get({ deviceId }) as { total: number };
    const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE)));
    const refs = db.prepare(`SELECT 'generation' AS kind, id, started_at AS event_at FROM runs WHERE device_id = @deviceId
      UNION ALL
      SELECT 'check-in', id, reported_at FROM board_check_ins WHERE device_id = @deviceId
      ORDER BY event_at DESC, kind, id DESC LIMIT @limit OFFSET @offset`)
      .all({ deviceId, limit: HISTORY_PAGE_SIZE, offset: (page - 1) * HISTORY_PAGE_SIZE }) as EventRef[];
    // The count, page of IDs and corresponding records come from the same SQLite snapshot.
    const entries = refs.map(ref => ref.kind === 'generation'
      ? { kind: ref.kind, run: getRunById(ref.id)! }
      : { kind: ref.kind, checkIn: getBoardCheckInById(ref.id)! });
    return { page, pageSize: HISTORY_PAGE_SIZE, total, entries };
  })();
}
