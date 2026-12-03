import { createHash, randomBytes } from 'node:crypto';
import { getDb } from '../db/db.js';
import { addBoardCheckIn } from '../db/repos/boardCheckInsRepo.js';
import type { DailyWake } from './dailyWake.js';
import { outputsForBoard } from './outputs.js';

export type DownloadStatus = 'received' | 'displayed' | 'display_failed' | 'unavailable' | 'failed';

interface BatteryDiagnostics {
  calibratedMv: number;
  legacyMv: number;
  adcMinMv: number;
  adcMaxMv: number;
  result: 'accepted' | 'out_of_range' | 'unstable';
}

// Temporary diagnostic samples live only for the current server process.
const MAX_BATTERY_DIAGNOSTICS = 32;
const batteryDiagnosticsByDevice = new Map<string, {
  firmwareVersion: string;
  sample: BatteryDiagnostics & { reportedAt: string };
}>();

interface Hardware {
  deviceId: string;
  boardId: string;
  screenProfileId: string | null;
  lastSeenAt: string | null;
  firmwareVersion: string | null;
  wifiRssi: number | null;
  uptimeSeconds: number | null;
  batteryMv: number | null;
  batteryPercent: number | null;
  hostname: string | null;
  requestedHostname: string | null;
  wakeIntervalSeconds: number;
  nextWakeAt: string | null;
  previousExpectedWakeAt: string | null;
  previousWakeCheckInAt: string | null;
  dailyWakeTime: string | null;
  dailyWakeTimezone: string | null;
}

interface Assignment {
  outputId: string;
  screenId: string | null;
  status: DownloadStatus | null;
  reportedAt: string | null;
}

const hardwareProjection = `SELECT device_id AS deviceId, board_id AS boardId,
  screen_profile_id AS screenProfileId, last_seen_at AS lastSeenAt, firmware_version AS firmwareVersion, wifi_rssi AS wifiRssi,
  uptime_seconds AS uptimeSeconds, battery_mv AS batteryMv, battery_percent AS batteryPercent,
  hostname, requested_hostname AS requestedHostname,
  wake_interval_seconds AS wakeIntervalSeconds, next_wake_at AS nextWakeAt,
  previous_expected_wake_at AS previousExpectedWakeAt, previous_wake_check_in_at AS previousWakeCheckInAt,
  daily_wake_time AS dailyWakeTime, daily_wake_timezone AS dailyWakeTimezone FROM hardware_devices`;

export function getHardware(deviceId: string) {
  const db = getDb();
  const hardware = db.prepare(hardwareProjection + ' WHERE device_id = ?').get(deviceId) as Hardware | undefined;
  if (!hardware) return null;

  const assignments = db.prepare(`SELECT output_id AS outputId, screen_id AS screenId,
    CASE WHEN screen_id IS NOT NULL THEN download_status END AS status,
    CASE WHEN screen_id IS NOT NULL THEN reported_at END AS reportedAt
    FROM hardware_outputs WHERE device_id = ?`).all(deviceId) as Assignment[];
  const { dailyWakeTime, dailyWakeTimezone, previousExpectedWakeAt, previousWakeCheckInAt, ...connection } = hardware;
  return {
    ...connection, assignments, outputs: outputsForBoard(hardware.boardId),
    batteryDiagnostics: batteryDiagnosticsByDevice.get(deviceId)?.sample ?? null,
    wakeComparison: previousExpectedWakeAt && previousWakeCheckInAt
      ? { expectedAt: previousExpectedWakeAt, checkedInAt: previousWakeCheckInAt } : null,
    dailyWake: dailyWakeTime && dailyWakeTimezone ? { time: dailyWakeTime, timezone: dailyWakeTimezone } : null,
  };
}

export function hasUpcomingWake(deviceId: string, now: string): boolean {
  return Boolean(getDb().prepare('SELECT 1 FROM hardware_devices WHERE device_id = ? AND next_wake_at > ?')
    .get(deviceId, now));
}

export function getDueSmartGenerations(now: string, leadUntil: string) {
  return getDb().prepare(`SELECT devices.id, devices.name, hardware_devices.next_wake_at AS expectedAt
    FROM hardware_devices JOIN devices ON devices.id = hardware_devices.device_id
    WHERE devices.enabled = 1 AND devices.smart_generation = 1 AND smart_generation_attempted = 0
      AND next_wake_at > ? AND next_wake_at <= ?`).all(now, leadUntil) as
    { id: string; name: string; expectedAt: string }[];
}

export function claimSmartGeneration(deviceId: string, expectedAt: string, now: string, leadUntil: string): boolean {
  return getDb().prepare(`UPDATE hardware_devices SET smart_generation_attempted = 1
    WHERE device_id = ? AND next_wake_at = ? AND smart_generation_attempted = 0
      AND next_wake_at > ? AND next_wake_at <= ?`).run(deviceId, expectedAt, now, leadUntil).changes === 1;
}

function hash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function issueCredential(deviceId: string, boardId: string, screenProfileId?: string, wakeIntervalSeconds?: number) {
  const credential = randomBytes(32).toString('base64url');
  const db = getDb();
  db.transaction(() => {
    const saved = getHardware(deviceId);
    if (saved && saved.boardId !== boardId) {
      db.prepare('DELETE FROM hardware_outputs WHERE device_id = ?').run(deviceId);
    }
    const panel = screenProfileId ?? (saved?.boardId === boardId ? saved.screenProfileId : null);
    const dailyWake = wakeIntervalSeconds === undefined ? saved?.dailyWake : null;
    db.prepare(`INSERT INTO hardware_devices
      (device_id, board_id, token_hash, screen_profile_id, wake_interval_seconds, daily_wake_time, daily_wake_timezone)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(device_id) DO UPDATE SET board_id = excluded.board_id, token_hash = excluded.token_hash,
        screen_profile_id = excluded.screen_profile_id, wake_interval_seconds = excluded.wake_interval_seconds,
        daily_wake_time = excluded.daily_wake_time, daily_wake_timezone = excluded.daily_wake_timezone,
        last_seen_at = NULL, firmware_version = NULL, hostname = NULL, requested_hostname = NULL,
        wifi_rssi = NULL, uptime_seconds = NULL, battery_mv = NULL, battery_percent = NULL, next_wake_at = NULL,
        smart_generation_attempted = 0, previous_expected_wake_at = NULL, previous_wake_check_in_at = NULL`)
      .run(deviceId, boardId, hash(credential), panel, wakeIntervalSeconds ?? saved?.wakeIntervalSeconds ?? 3600,
        dailyWake?.time ?? null, dailyWake?.timezone ?? null);
    db.prepare('UPDATE hardware_outputs SET download_status = NULL, reported_at = NULL WHERE device_id = ?')
      .run(deviceId);
  })();
  batteryDiagnosticsByDevice.delete(deviceId);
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

export function setHostname(deviceId: string, hostname: string) {
  getDb().prepare('UPDATE hardware_devices SET requested_hostname = ? WHERE device_id = ?').run(hostname, deviceId);
}

export function setWakeInterval(deviceId: string, seconds: number) {
  getDb().prepare(`UPDATE hardware_devices SET wake_interval_seconds = ?,
    daily_wake_time = NULL, daily_wake_timezone = NULL WHERE device_id = ?`).run(seconds, deviceId);
}

export function setDailyWake(deviceId: string, schedule: DailyWake) {
  getDb().prepare(`UPDATE hardware_devices SET daily_wake_time = ?, daily_wake_timezone = ?
    WHERE device_id = ?`).run(schedule.time, schedule.timezone, deviceId);
}

export function removeHardware(deviceId: string) {
  getDb().prepare('DELETE FROM hardware_devices WHERE device_id = ?').run(deviceId);
  batteryDiagnosticsByDevice.delete(deviceId);
}

export interface CheckIn {
  firmwareVersion: string;
  hostname?: string;
  wifiRssi?: number;
  uptimeSeconds?: number;
  batteryMv?: number;
  batteryPercent?: number;
  batteryDiagnostics?: BatteryDiagnostics;
  sleepSeconds?: number;
  results: { outputId: string; screenId: string; status: DownloadStatus }[];
}

export function saveCheckIn(deviceId: string, input: CheckIn): number {
  const db = getDb();
  const now = Date.now();
  const reportedAt = new Date(now).toISOString();
  const nextWakeAt = input.sleepSeconds ? new Date(now + input.sleepSeconds * 1000).toISOString() : null;
  db.transaction(() => {
    const pending = db.prepare(`SELECT next_wake_at AS expectedAt, firmware_version AS firmwareVersion,
      battery_mv AS batteryMv, battery_percent AS batteryPercent FROM hardware_devices WHERE device_id = ?`)
      .get(deviceId) as Pick<Hardware, 'firmwareVersion' | 'batteryMv' | 'batteryPercent'> & { expectedAt: string | null };
    // An early sleep report can revise the estimate. The firmware's first request has no sleep duration.
    const expectedWakeAt = pending.expectedAt && (!nextWakeAt || pending.expectedAt <= reportedAt)
      ? pending.expectedAt : null;
    const wifiRssi = input.wifiRssi ?? null;
    const uptimeSeconds = input.uptimeSeconds ?? null;
    const batteryMv = input.batteryMv ?? null;
    const batteryPercent = batteryMv === null ? null : input.batteryPercent ?? null;
    // Keep the last pre-sleep sample visible until this wake cycle reports its own.
    const awaitingBatterySample = !nextWakeAt && batteryMv === null && pending.batteryPercent !== null
      && pending.firmwareVersion === input.firmwareVersion;
    db.prepare(`UPDATE hardware_devices SET last_seen_at = ?, firmware_version = ?,
      wifi_rssi = ?, uptime_seconds = ?, battery_mv = ?, battery_percent = ?, hostname = ?,
      smart_generation_attempted = CASE WHEN next_wake_at IS ? THEN smart_generation_attempted ELSE 0 END,
      next_wake_at = ?,
      previous_expected_wake_at = COALESCE(?, previous_expected_wake_at),
      previous_wake_check_in_at = COALESCE(?, previous_wake_check_in_at) WHERE device_id = ?`)
      .run(reportedAt, input.firmwareVersion, wifiRssi, uptimeSeconds,
        awaitingBatterySample ? pending.batteryMv : batteryMv,
        awaitingBatterySample ? pending.batteryPercent : batteryPercent,
        input.hostname ?? null, nextWakeAt, nextWakeAt,
        expectedWakeAt, expectedWakeAt ? reportedAt : null, deviceId);

    addBoardCheckIn(deviceId, { reportedAt, wifiRssi, uptimeSeconds, batteryMv, batteryPercent, nextWakeAt, expectedWakeAt });

    const report = db.prepare(`UPDATE hardware_outputs SET download_status = ?, reported_at = ?
      WHERE device_id = ? AND output_id = ? AND screen_id = ?`);
    for (const result of input.results) {
      report.run(result.status, reportedAt, deviceId, result.outputId, result.screenId);
    }
  })();
  if (input.batteryDiagnostics) {
    batteryDiagnosticsByDevice.delete(deviceId);
    batteryDiagnosticsByDevice.set(deviceId, {
      firmwareVersion: input.firmwareVersion,
      sample: { ...input.batteryDiagnostics, reportedAt },
    });
    const oldest = batteryDiagnosticsByDevice.keys().next().value;
    if (batteryDiagnosticsByDevice.size > MAX_BATTERY_DIAGNOSTICS && oldest !== undefined) {
      batteryDiagnosticsByDevice.delete(oldest);
    }
  } else if (nextWakeAt || batteryDiagnosticsByDevice.get(deviceId)?.firmwareVersion !== input.firmwareVersion) {
    batteryDiagnosticsByDevice.delete(deviceId);
  }
  return now;
}
