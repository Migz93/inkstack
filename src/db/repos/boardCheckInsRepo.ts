import { getDb } from '../db.js';

const MAX_CHECK_INS_PER_DEVICE = 25_000;

export interface BoardCheckIn {
  reportedAt: string;
  wifiRssi: number | null;
  uptimeSeconds: number | null;
  batteryMv: number | null;
  batteryPercent: number | null;
  nextWakeAt: string | null;
  expectedWakeAt: string | null;
}

export function addBoardCheckIn(deviceId: string, checkIn: BoardCheckIn): void {
  const db = getDb();
  db.prepare(`INSERT INTO board_check_ins
    (device_id, reported_at, wifi_rssi, uptime_seconds, battery_mv, battery_percent, next_wake_at, expected_wake_at)
    VALUES (@deviceId, @reportedAt, @wifiRssi, @uptimeSeconds, @batteryMv, @batteryPercent, @nextWakeAt, @expectedWakeAt)`)
    .run({ deviceId, ...checkIn });
  db.prepare(`DELETE FROM board_check_ins WHERE device_id = @deviceId AND (reported_at, id) <= (
    SELECT reported_at, id FROM board_check_ins WHERE device_id = @deviceId
    ORDER BY reported_at DESC, id DESC LIMIT 1 OFFSET @limit
  )`).run({ deviceId, limit: MAX_CHECK_INS_PER_DEVICE });
}

export function getBoardCheckInById(id: number) {
  return getDb().prepare(`SELECT id, reported_at AS reportedAt, wifi_rssi AS wifiRssi,
    uptime_seconds AS uptimeSeconds, battery_mv AS batteryMv, battery_percent AS batteryPercent,
    next_wake_at AS nextWakeAt,
    expected_wake_at AS expectedWakeAt FROM board_check_ins WHERE id = ?`)
    .get(id) as (BoardCheckIn & { id: number }) | undefined;
}
