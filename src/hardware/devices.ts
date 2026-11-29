import { createHash, randomBytes } from 'node:crypto';
import { getDb } from '../db/db.js';

export type DownloadStatus = 'received' | 'displayed' | 'display_failed' | 'unavailable' | 'failed';

interface Hardware {
  deviceId: string;
  boardId: string;
  screenProfileId: string | null;
  lastSeenAt: string | null;
  firmwareVersion: string | null;
  wifiRssi: number | null;
  uptimeSeconds: number | null;
  batteryMv: number | null;
}

interface Assignment {
  outputId: string;
  screenId: string | null;
  status: DownloadStatus | null;
  reportedAt: string | null;
}

const hardwareProjection = `SELECT device_id AS deviceId, board_id AS boardId,
  screen_profile_id AS screenProfileId, last_seen_at AS lastSeenAt, firmware_version AS firmwareVersion, wifi_rssi AS wifiRssi,
  uptime_seconds AS uptimeSeconds, battery_mv AS batteryMv FROM hardware_devices`;

export function getHardware(deviceId: string) {
  const db = getDb();
  const hardware = db.prepare(hardwareProjection + ' WHERE device_id = ?').get(deviceId) as Hardware | undefined;
  if (!hardware) return null;

  const assignments = db.prepare(`SELECT output_id AS outputId, screen_id AS screenId,
    CASE WHEN screen_id IS NOT NULL THEN download_status END AS status,
    CASE WHEN screen_id IS NOT NULL THEN reported_at END AS reportedAt
    FROM hardware_outputs WHERE device_id = ?`).all(deviceId) as Assignment[];
  return { ...hardware, assignments };
}

function hash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function issueCredential(deviceId: string, boardId: string, screenProfileId?: string) {
  const credential = randomBytes(32).toString('base64url');
  const db = getDb();
  db.transaction(() => {
    const saved = getHardware(deviceId);
    if (saved && saved.boardId !== boardId) {
      db.prepare('DELETE FROM hardware_outputs WHERE device_id = ?').run(deviceId);
    }
    const panel = screenProfileId ?? (saved?.boardId === boardId ? saved.screenProfileId : null);
    db.prepare(`INSERT INTO hardware_devices (device_id, board_id, token_hash, screen_profile_id) VALUES (?, ?, ?, ?)
      ON CONFLICT(device_id) DO UPDATE SET board_id = excluded.board_id, token_hash = excluded.token_hash,
        screen_profile_id = excluded.screen_profile_id, last_seen_at = NULL, firmware_version = NULL,
        wifi_rssi = NULL, uptime_seconds = NULL, battery_mv = NULL`)
      .run(deviceId, boardId, hash(credential), panel);
    db.prepare('UPDATE hardware_outputs SET download_status = NULL, reported_at = NULL WHERE device_id = ?')
      .run(deviceId);
  })();
  return credential;
}

export function authenticateDevice(authorization: string | undefined) {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(authorization ?? '')?.[1];
  if (!token) return undefined;

  return getDb().prepare(`SELECT hardware_devices.device_id AS deviceId, board_id AS boardId
    FROM hardware_devices JOIN devices ON devices.id = hardware_devices.device_id
    WHERE token_hash = ? AND devices.enabled = 1`).get(hash(token)) as
    { deviceId: string; boardId: string } | undefined;
}

export function setAssignment(deviceId: string, outputId: string, screenId: string | null) {
  getDb().prepare(`INSERT INTO hardware_outputs (device_id, output_id, screen_id) VALUES (?, ?, ?)
    ON CONFLICT(device_id, output_id) DO UPDATE SET screen_id = excluded.screen_id,
      download_status = NULL, reported_at = NULL WHERE hardware_outputs.screen_id IS NOT excluded.screen_id`)
    .run(deviceId, outputId, screenId);
}

export function removeHardware(deviceId: string) {
  getDb().prepare('DELETE FROM hardware_devices WHERE device_id = ?').run(deviceId);
}

export interface CheckIn {
  firmwareVersion: string;
  wifiRssi?: number;
  uptimeSeconds?: number;
  batteryMv?: number;
  results: { outputId: string; screenId: string; status: DownloadStatus }[];
}

export function saveCheckIn(deviceId: string, input: CheckIn) {
  const db = getDb();
  const now = new Date().toISOString();
  db.transaction(() => {
    db.prepare(`UPDATE hardware_devices SET last_seen_at = ?, firmware_version = ?,
      wifi_rssi = ?, uptime_seconds = ?, battery_mv = ? WHERE device_id = ?`)
      .run(now, input.firmwareVersion, input.wifiRssi ?? null, input.uptimeSeconds ?? null,
        input.batteryMv ?? null, deviceId);

    const report = db.prepare(`UPDATE hardware_outputs SET download_status = ?, reported_at = ?
      WHERE device_id = ? AND output_id = ? AND screen_id = ?`);
    for (const result of input.results) {
      report.run(result.status, now, deviceId, result.outputId, result.screenId);
    }
  })();
}
