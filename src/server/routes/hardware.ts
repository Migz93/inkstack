import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { getDeviceById } from '../../db/repos/devicesRepo.js';
import { getScreenById } from '../../db/repos/screensRepo.js';
import { dailyWakeDelay } from '../../hardware/dailyWake.js';
import { getBoard, getBoards, resolveFirmware } from '../../hardware/boards.js';
import { getHardwareSetupDefaults, getHardwareSetupPassword } from '../../hardware/setupDefaults.js';
import { HardwareWifiCredentialError } from '../../storage/sourceSecrets.js';
import {
  authenticateDevice, getHardware, issueCredential, removeHardware, saveCheckIn, setAssignment, setDailyWake, setHostname, setWakeInterval,
} from '../../hardware/devices.js';
import { getOutputPath } from '../../storage/paths.js';
import { rateLimit } from 'express-rate-limit';
import { BOARD_HOSTNAME_HELP, isBoardHostname } from '../../types/hardwareNetwork.js';

const wakeInterval = z.number().int().min(60).max(30 * 24 * 60 * 60).multipleOf(60);
const dailyWake = z.strictObject({
  time: z.string().regex(/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/),
  timezone: z.string().trim().min(1).max(100).transform((value, ctx) => {
    try {
      if (value.startsWith('+') || value.startsWith('-')) throw new RangeError('Expected a named time zone');
      return new Intl.DateTimeFormat('en-GB', { timeZone: value }).resolvedOptions().timeZone;
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Choose a named time zone such as Europe/London.' });
      return z.NEVER;
    }
  }),
});
const boardInput = z.object({ boardId: z.string(), screenId: z.string().optional(), wakeIntervalSeconds: wakeInterval.optional() });
const assignmentInput = z.object({ outputId: z.string(), screenId: z.uuid().nullable() });
const boardHostname = z.string().refine(isBoardHostname);
const checkInInput = z.object({
  boardId: z.string(),
  firmwareVersion: z.string().trim().min(1).max(64),
  hostname: boardHostname.optional(),
  wifiRssi: z.number().int().min(-127).max(0).optional(),
  uptimeSeconds: z.number().int().nonnegative().max(4_294_967_295).optional(),
  batteryMv: z.number().int().min(1).max(6000).optional(),
  batteryPercent: z.number().int().min(0).max(100).optional(),
  batteryDiagnostics: z.object({
    calibratedMv: z.number().int().min(0).max(8000),
    legacyMv: z.number().int().min(0).max(8000),
    adcMinMv: z.number().int().min(0).max(4000),
    adcMaxMv: z.number().int().min(0).max(4000),
    result: z.enum(['accepted', 'out_of_range', 'unstable']),
  }).refine(sample => sample.adcMinMv <= sample.adcMaxMv).optional(),
  sleepSeconds: wakeInterval.optional(),
  results: z.array(z.object({
    outputId: z.string().min(1).max(32),
    screenId: z.uuid(),
    status: z.enum(['received', 'unavailable', 'failed']),
    displayStatus: z.enum(['displayed', 'failed']).optional(),
  })).max(8).default([]),
});

export const hardwareAdminRouter = Router();
export const firmwareRouter = Router();

hardwareAdminRouter.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

hardwareAdminRouter.get('/boards', (_req, res) => res.json(getBoards()));
hardwareAdminRouter.get('/setup-defaults', (_req, res) => res.json(getHardwareSetupDefaults()));
hardwareAdminRouter.post('/setup-defaults/password', (req, res) => {
  const ssid = z.string().min(1).max(32).safeParse(req.body?.ssid);
  if (!ssid.success) return res.status(400).json({ error: 'Enter the Wi-Fi name used for setup' });
  try {
    const password = getHardwareSetupPassword(ssid.data);
    if (password === undefined) {
      return res.status(409).json({ error: 'The saved Wi-Fi password changed. Enter a password or reopen setup to load the latest defaults.' });
    }
    res.json({ password });
  } catch (error) {
    if (!(error instanceof HardwareWifiCredentialError)) throw error;
    res.status(400).json({ error: error.message });
  }
});
const firmwareDownloadLimit = rateLimit({
  windowMs: 60_000, limit: 120, keyGenerator: req => String(req.session.user?.userId),
  standardHeaders: 'draft-7', legacyHeaders: false,
});
const boardRequestLimit = rateLimit({ windowMs: 60_000, limit: 360, standardHeaders: 'draft-7', legacyHeaders: false });

const serveFirmware: RequestHandler<{ boardId: string; screenId?: string; file: string }> = (req, res, next) => {
  const firmware = resolveFirmware(req.params.boardId, req.params.screenId, req.params.file, req.query.version);
  if (!firmware) {
    res.sendStatus(404);
    return;
  }
  if (firmware.bytes) {
    try { res.type('application/octet-stream').send(firmware.bytes()); }
    catch { res.sendStatus(404); }
    return;
  }

  res.sendFile(firmware.file, { root: firmware.root, cacheControl: false }, error => {
    if (!error) return;
    if ('status' in error && error.status === 404 && !res.headersSent) {
      return res.status(404).json({ error: 'This Inkstack image does not contain the board firmware.' });
    }
    next(error);
  });
};
hardwareAdminRouter.get('/firmware/:boardId/:screenId/:file', firmwareDownloadLimit, serveFirmware);
hardwareAdminRouter.get('/firmware/:boardId/:file', firmwareDownloadLimit, serveFirmware);

hardwareAdminRouter.get('/devices/:id', (req, res) => {
  if (!getDeviceById(req.params.id)) return res.status(404).json({ error: 'Device not found' });
  res.json(getHardware(req.params.id));
});

hardwareAdminRouter.post('/devices/:id/credential', (req, res) => {
  const device = getDeviceById(req.params.id);
  if (!device) return res.status(404).json({ error: 'Device not found' });
  const input = boardInput.safeParse(req.body);
  const board = input.success && getBoard(input.data.boardId);
  if (!input.success || !board) return res.status(400).json({ error: 'Select a supported board' });
  if (input.data.screenId !== undefined && !board.screens.some(screen => screen.id === input.data.screenId)) {
    return res.status(400).json({ error: 'Select a supported screen for this board' });
  }
  res.json({ credential: issueCredential(device.id, board.id, input.data.screenId, input.data.wakeIntervalSeconds) });
});

hardwareAdminRouter.put('/devices/:id/hostname', (req, res) => {
  const hardware = getHardware(req.params.id);
  if (!hardware) return res.status(404).json({ error: 'Set up a board first' });
  if (!hardware.hostname) {
    return res.status(409).json({ error: 'This board must check in with firmware that supports hostname updates.' });
  }
  const input = boardHostname.safeParse(req.body?.hostname);
  if (!input.success) return res.status(400).json({ error: BOARD_HOSTNAME_HELP });
  const hostname = input.data.toLowerCase();
  if (hostname !== (hardware.requestedHostname ?? hardware.hostname)) {
    setHostname(hardware.deviceId, hostname);
    console.info(`[hardware] Queued hostname update for device ${hardware.deviceId}.`);
  }
  res.json(getHardware(hardware.deviceId));
});

hardwareAdminRouter.put('/devices/:id/wake-interval', (req, res) => {
  if (!getHardware(req.params.id)) return res.status(404).json({ error: 'Set up a board first' });
  const input = wakeInterval.safeParse(req.body?.wakeIntervalSeconds);
  if (!input.success) return res.status(400).json({ error: 'Choose a wake interval between 1 minute and 30 days' });
  setWakeInterval(req.params.id, input.data);
  res.json(getHardware(req.params.id));
});

hardwareAdminRouter.put('/devices/:id/daily-wake', (req, res) => {
  if (!getHardware(req.params.id)) return res.status(404).json({ error: 'Set up a board first' });
  const input = dailyWake.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: input.error.issues[0].message });
  setDailyWake(req.params.id, input.data);
  res.json(getHardware(req.params.id));
});

hardwareAdminRouter.put('/devices/:id/assignment', (req, res) => {
  const hardware = getHardware(req.params.id);
  if (!hardware) return res.status(404).json({ error: 'Set up a board first' });
  const input = assignmentInput.safeParse(req.body);
  if (!input.success || !hardware.outputs.some(output => output.id === input.data.outputId)) {
    return res.status(400).json({ error: 'Choose a supported display output' });
  }
  if (input.data.screenId && getScreenById(input.data.screenId)?.deviceId !== hardware.deviceId) {
    return res.status(400).json({ error: 'Choose a screen belonging to this device' });
  }
  setAssignment(hardware.deviceId, input.data.outputId, input.data.screenId);
  res.json(getHardware(hardware.deviceId));
});

hardwareAdminRouter.delete('/devices/:id', (req, res) => {
  if (!getDeviceById(req.params.id)) return res.status(404).json({ error: 'Device not found' });
  removeHardware(req.params.id);
  res.json({ success: true });
});

firmwareRouter.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

firmwareRouter.post('/check-in', boardRequestLimit, (req, res) => {
  const device = authenticateDevice(req.get('Authorization'));
  if (!device) return res.status(401).json({ error: 'Invalid device credential' });
  const input = checkInInput.safeParse(req.body);
  if (!input.success || device.boardId !== input.data.boardId) {
    return res.status(400).json({ error: 'Invalid check-in for this board' });
  }
  const results = input.data.results.map(({ displayStatus, ...result }) => ({
    ...result,
    status: result.status === 'received' && displayStatus === 'displayed' ? 'displayed' as const
      : result.status === 'failed' && displayStatus === 'failed' ? 'display_failed' as const
        : result.status,
  }));
  const hostname = input.data.hostname?.toLowerCase();
  const checkedInAt = saveCheckIn(device.deviceId, { ...input.data, hostname, results });
  const hardware = getHardware(device.deviceId)!;
  res.json({
    deviceId: device.deviceId,
    ...((hostname && hardware.requestedHostname && hardware.requestedHostname !== hostname)
      ? { hostname: hardware.requestedHostname } : {}),
    wakeIntervalSeconds: hardware.dailyWake ? dailyWakeDelay(hardware.dailyWake, checkedInAt) : hardware.wakeIntervalSeconds,
    outputs: hardware.outputs.map(output => {
      const screenId = hardware.assignments.find(assignment => assignment.outputId === output.id)?.screenId;
      const screen = screenId ? getScreenById(screenId) : null;
      return {
        id: output.id,
        screen: screen ? {
          id: screen.id, name: screen.name, width: screen.width, height: screen.height,
          imagePath: '/api/firmware/v1/outputs/' + output.id + '/' + screen.id + '.png',
        } : null,
      };
    }),
  });
});

firmwareRouter.get('/outputs/:outputId/:screenId.png', boardRequestLimit, async (req, res, next) => {
  const device = authenticateDevice(req.get('Authorization'));
  if (!device) return res.status(401).json({ error: 'Invalid device credential' });
  const assignment = getHardware(device.deviceId)?.assignments.find(item => item.outputId === req.params.outputId);
  const screen = assignment?.screenId === req.params.screenId ? getScreenById(req.params.screenId) : null;
  if (screen?.deviceId !== device.deviceId) return res.sendStatus(404);

  try {
    const image = await readFile(getOutputPath(device.deviceId, screen.id));
    res.set('ETag', '"' + createHash('sha256').update(image).digest('hex') + '"');
    res.type('png').send(image);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return res.sendStatus(404);
    next(error);
  }
});
