import cron from 'node-cron';
import { rateLimit } from 'express-rate-limit';
import { csrfSynchronisedProtection } from '../../auth/csrf.js';
import { aiGenerationRouter } from './aiGeneration.js';
import { imageSourceDependents, validateImageSource } from '../../ai/sourceValidation.js';
import { hasActiveImageRequest, recentImageAttempt } from '../../ai/imageState.js';
import { aiArtworkId, aiRemixId } from '../../types/aiImages.js';
import { hardwareAdminRouter } from './hardware.js';
import { getHardwareSetupDefaults, setupDefaultsInput, updateHardwareSetupDefaults } from '../../hardware/setupDefaults.js';
import { z } from 'zod';
import { resolveProviderConfig, smbLogin } from '../../plugins/providerConfig.js';
import { getDb } from '../../db/db.js';
import { resolveAppTimezone, resolveAppLocale } from '../../time/timezone.js';
import { readFile, rm, stat } from 'node:fs/promises';
import { atomicWriteFile } from '../../storage/atomicWrite.js';
import { rotateImage180 } from '../../generation/generateScreen.js';
import { getDeviceHistoryDir, getOutputPath, getDeviceOutputDir, isHistoryTimestamp } from '../../storage/paths.js';
import { Router, Request, Response, NextFunction } from 'express';
import {
  getAllDevices,
  getDeviceById,
  createDevice,
  updateDevice,
  deleteDevice,
} from '../../db/repos/devicesRepo.js';
import {
  getScreensByDeviceId,
  getScreenById,
  createScreen,
  updateScreen,
  deleteScreen,
  getScreenSourceLinks,
  setScreenSourceLinks,
  regeneratePublicToken,
} from '../../db/repos/screensRepo.js';
import {
  getAllSources,
  getSourceById,
  createSource,
  updateSource,
  deleteSource,
  getSourcesByCategory,
} from '../../db/repos/sourcesRepo.js';
import { getRunsByDeviceId, getLatestRunByDeviceId, getDeviceRunPage } from '../../db/repos/runsRepo.js';
import { getDeviceHistoryTimeline } from '../../db/repos/deviceHistoryRepo.js';
import { getSettings, updateSettings } from '../../db/repos/settingsRepo.js';
import { enqueueManualJob, getManualJob } from '../../generation/manualJobs.js';
import { generateDevice, withDeviceQueue } from '../../generation/generateDevice.js';
import { listSmbFolders, testProviderConnection } from '../../generation/providersRunner.js';
import type { Run, Source } from '../../types.js';
import { openSourceCredential, redactSourceConfig, secretFields, SourceCredentialError, HardwareWifiCredentialError } from '../../storage/sourceSecrets.js';
import {
  generateAllDevices,
  reloadSchedules,
} from '../../scheduler/scheduler.js';
import {
  getAllProviderPlugins,
  getAllTemplatePlugins,
  getProviderManifest,
  getProviderPlugin,
  getTemplatePlugin,
  getTemplateManifest,
} from '../../plugins/registry.js';
import { setPluginEnabled, syncPluginEnablement } from '../../plugins/enablement.js';
import { listHistoryRuns, listHistoryScreens, listHistoryPreviewRotations, deleteDeviceHistory } from '../../storage/history.js';
import { discoverFonts, getFontFamilies } from '../../storage/fonts.js';
import { isPlaywrightAvailable } from '../../render/playwright.js';
import type { ProviderCategory, Screen, TemplateManifest } from '../../types.js';
import { calendarFeedColours } from '../../types/calendarFeedColours.js';

export const apiRouter = Router();
const adminReadLimit = rateLimit({
  windowMs: 60_000,
  limit: 240,
  keyGenerator: req => String(req.session.user?.userId),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

// Auth middleware
function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.session.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  next();
}

apiRouter.use(requireAuth, csrfSynchronisedProtection);
apiRouter.use('/hardware', hardwareAdminRouter);
apiRouter.use('/ai-generation', aiGenerationRouter);

const cronExpression = z.string().trim().refine(value => cron.validate(value), 'Enter a valid cron schedule');
const label = z.string().trim().min(1);
const deviceInput = z.object({
  name: label,
  enabled: z.boolean().optional(),
  scheduleMode: z.enum(['global', 'override']).optional(),
  scheduleCron: cronExpression.nullable().optional(),
  smartGeneration: z.boolean().optional(),
  defaultFontFamily: label.optional(),
});

const screenInput = z.object({
  name: label,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  templateId: label,
  templateSettings: z.record(z.string(), z.unknown()).optional(),
  fontFamilyOverride: label.nullable().optional(),
  baseBodyFontPx: z.number().int().positive().optional(),
  einkProcessingEnabled: z.boolean().optional(),
  flipOutput: z.boolean().optional(),
  flipPreview: z.boolean().optional(),
});

const settingsInput = z.object({
  globalCron: cronExpression,
  generateOnStartup: z.boolean(),
  historyRetentionDays: z.number().int().positive().max(36500),
  historyMaxRunsPerDevice: z.number().int().positive(),
  locale: label.refine(value => value === 'auto' || !!resolveAppLocale({ locale: value }), 'Enter a supported locale'),
  timezone: label.refine(value => value === 'auto' || !!resolveAppTimezone({ timezone: value }), 'Enter a valid timezone'),
  allowCustomProviders: z.boolean(),
  allowCustomTemplates: z.boolean(),
  allowCustomHardware: z.boolean(),
  hardwareSetupDefaults: setupDefaultsInput,
}).partial();

const linksInput = z.object({
  links: z.array(z.object({ slotId: label, sourceId: label, position: z.number().int().nonnegative().optional() })),
});

const sourceInput = z.object({
  name: label,
  providerId: label,
  config: z.record(z.string(), z.unknown()).optional(),
  calendarColour: z.enum(calendarFeedColours).nullable().optional(),
  enabled: z.boolean().optional(),
});

// ============ Devices ============

async function previewUpdatedAt(screen: Screen): Promise<string | null> {
  try {
    return (await stat(getOutputPath(screen.deviceId, screen.id))).mtime.toISOString();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

apiRouter.get('/devices', async (_req, res) => {
  const enriched = await Promise.all(getAllDevices().map(async device => {
    const screens = getScreensByDeviceId(device.id);
    const latestRun = getLatestRunByDeviceId(device.id);
    return {
      ...device,
      screenCount: screens.length,
      screens: await Promise.all(screens.map(async screen => ({
        id: screen.id, name: screen.name, width: screen.width, height: screen.height,
        flipPreview: screen.flipPreview, flipOutput: screen.flipOutput,
        previewUpdatedAt: await previewUpdatedAt(screen),
      }))),
      latestRun,
    };
  }));
  res.json(enriched);
});

apiRouter.get('/devices/:id', (req, res) => {
  const device = getDeviceById(req.params.id);
  if (!device) {
    return res.status(404).json({ error: 'Device not found' });
  }

  const screens = getScreensByDeviceId(device.id);
  const latestRun = getLatestRunByDeviceId(device.id);

  res.json({
    ...device,
    screens,
    latestRun,
  });
});

apiRouter.post('/devices', (req, res) => {
  const input = deviceInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Enter a device name and valid settings' });
  if (input.data.scheduleMode === 'override' && !input.data.scheduleCron) {
    return res.status(400).json({ error: 'Enter a valid cron schedule' });
  }
  const device = createDevice(input.data);
  reloadSchedules();
  res.status(201).json(device);
});

apiRouter.put('/devices/:id', (req, res) => {
  const device = getDeviceById(req.params.id);
  if (!device) return res.status(404).json({ error: 'Device not found' });
  const input = deviceInput.partial().safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Enter a device name and valid settings' });

  const { scheduleMode = device.scheduleMode, scheduleCron = device.scheduleCron } = input.data;
  if (scheduleMode === 'override' && (!scheduleCron || !cron.validate(scheduleCron))) {
    return res.status(400).json({ error: 'Enter a valid cron schedule' });
  }
  const updated = updateDevice(device.id, input.data);
  reloadSchedules();
  res.json(updated);
});

apiRouter.delete('/devices/:id', async (req, res, next) => {
  try {
    const deleted = await withDeviceQueue(req.params.id, async () => {
      const device = getDeviceById(req.params.id);
      if (!device || !deleteDevice(device.id)) return false;
      reloadSchedules();
      await Promise.all([
        deleteDeviceHistory(device.id),
        rm(getDeviceOutputDir(device.id), { recursive: true, force: true }),
      ]).catch(error => console.error('Could not remove deleted device files', device.id, error));
      return true;
    });
    if (!deleted) return res.status(404).json({ error: 'Device not found' });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

// ============ Screens ============

apiRouter.get('/devices/:deviceId/screens', async (req, res) => {
  const screens = getScreensByDeviceId(req.params.deviceId);
  res.json(await Promise.all(screens.map(async screen => ({
    ...screen,
    sourceLinks: getScreenSourceLinks(screen.id),
    previewUpdatedAt: await previewUpdatedAt(screen),
  }))));
});

apiRouter.get<{ id: string }>('/screens/:id/preview.png', adminReadLimit, (req, res, next) => {
  const screen = getScreenById(req.params.id);
  if (!screen) return res.sendStatus(404);
  res.sendFile(getOutputPath(screen.deviceId, screen.id), {
    cacheControl: false,
    headers: { 'Cache-Control': 'private, no-cache' },
  }, error => {
    if (!error) return;
    if ('status' in error && error.status === 404 && !res.headersSent) {
      res.sendStatus(404);
      return;
    }
    next(error);
  });
});

apiRouter.get('/screens/:id', (req, res) => {
  const screen = getScreenById(req.params.id);
  if (!screen) {
    return res.status(404).json({ error: 'Screen not found' });
  }

  res.json({
    ...screen,
    sourceLinks: getScreenSourceLinks(screen.id),
  });
});

apiRouter.post('/devices/:deviceId/screens', (req, res) => {
  const device = getDeviceById(req.params.deviceId);
  if (!device) return res.status(404).json({ error: 'Device not found' });

  const input = screenInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Enter a name, positive dimensions, and a template' });
  if (!getTemplatePlugin(input.data.templateId)?.enabled) {
    return res.status(400).json({ error: 'Choose an enabled template' });
  }
  res.status(201).json(createScreen({ ...input.data, deviceId: device.id }));
});

apiRouter.put('/screens/:id', async (req, res) => {
  const screen = getScreenById(req.params.id);
  if (!screen) return res.status(404).json({ error: 'Screen not found' });

  const input = screenInput.partial().extend({ links: linksInput.shape.links.optional() }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Enter valid screen settings' });
  const { links, ...settings } = input.data;
  const updated = await withDeviceQueue(screen.deviceId, async () => {
    const current = getScreenById(screen.id);
    if (!current) return { status: 404, error: 'Screen not found' } as const;
    const templateId = settings.templateId ?? current.templateId;
    const switching = templateId !== current.templateId;
    if (switching && !getTemplatePlugin(templateId)?.enabled) {
      return { status: 400, error: 'Choose an enabled template' } as const;
    }
    if (links) {
      const error = validateScreenLinks(templateId, links);
      if (error) return { status: 400, error } as const;
    }

    const output = getOutputPath(current.deviceId, current.id);
    const original = settings.flipOutput !== undefined && settings.flipOutput !== current.flipOutput
      ? await readFile(output).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      })
      : undefined;
    if (original) await atomicWriteFile(output, rotateImage180(original));
    try {
      const screen = getDb().transaction(() => {
        if (links || switching) setScreenSourceLinks(current.id, links ?? []);
        return updateScreen(current.id, switching
          ? { ...settings, templateSettings: settings.templateSettings ?? {} }
          : settings);
      })();
      return { screen };
    } catch (error) {
      if (original) await atomicWriteFile(output, original);
      throw error;
    }
  });
  if ('error' in updated) return res.status(updated.status ?? 400).json({ error: updated.error });
  res.json(updated.screen);
});

apiRouter.delete('/screens/:id', async (req, res, next) => {
  const screen = getScreenById(req.params.id);
  if (!screen) return res.status(404).json({ error: 'Screen not found' });

  try {
    const deleted = await withDeviceQueue(screen.deviceId, async () => {
      if (!deleteScreen(screen.id)) return false;
      await rm(getOutputPath(screen.deviceId, screen.id), { force: true })
        .catch(error => console.error('Could not remove deleted screen image', screen.id, error));
      return true;
    });
    if (!deleted) return res.status(404).json({ error: 'Screen not found' });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

function validateScreenLinks(templateId: string, links: z.infer<typeof linksInput>['links']): string | undefined {
  const template = getTemplateManifest(templateId);
  if (!template) return 'Choose valid sources for this template';

  const assigned = new Map<string, Set<string>>();
  for (const link of links) {
    const slot = template.slots.find(slot => slot.slotId === link.slotId);
    const source = getSourceById(link.sourceId);
    if (!slot || !source || slot.category !== source.category) {
      return 'A source does not match its template slot';
    }
    const sources = assigned.get(slot.slotId) ?? new Set<string>();
    if (sources.has(source.id) || sources.size >= slot.max) {
      return 'Too many or duplicate sources for ' + (slot.label ?? slot.slotId);
    }
    sources.add(source.id);
    assigned.set(slot.slotId, sources);
  }
}

apiRouter.put('/screens/:id/sources', (req, res) => {
  const screen = getScreenById(req.params.id);
  if (!screen) return res.status(404).json({ error: 'Screen not found' });
  const input = linksInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Choose valid sources for this template' });
  const error = validateScreenLinks(screen.templateId, input.data.links);
  if (error) return res.status(400).json({ error });
  setScreenSourceLinks(screen.id, input.data.links);
  res.json({ success: true });
});

// Regenerate public token
apiRouter.post('/screens/:id/regenerate-token', (req, res) => {
  const newToken = regeneratePublicToken(req.params.id);

  if (!newToken) {
    return res.status(404).json({ error: 'Screen not found' });
  }

  res.json({ publicToken: newToken });
});

// ============ Sources ============

function publicSource(source: Source) {
  const aiSource = getProviderPlugin(source.providerId)?.isBuiltIn &&
    (source.providerId === aiArtworkId || source.providerId === aiRemixId);
  const attempt = aiSource ? recentImageAttempt(source.id) : undefined;
  return { ...source, config: redactSourceConfig(source), ...(attempt ? { aiAttempt: attempt } : {}) };
}

function sourceConfig(config: Record<string, unknown>, existing: Source | null) {
  if (!existing) return config;
  if (existing.providerId === 'smb_folder') {
    const normalized = (value: unknown) => typeof value === 'string' ? value.trim() : '';
    const login = smbLogin(config);
    const savedLogin = smbLogin(existing.config);
    const sameCredentials = login && savedLogin &&
      normalized(config.server).toLowerCase() === normalized(existing.config.server).toLowerCase() &&
      login.username === savedLogin.username && login.domain === savedLogin.domain;
    if (!sameCredentials) return config;
  }
  const resolved = { ...config };
  for (const field of secretFields(existing.providerId)) {
    const supplied = Object.hasOwn(resolved, field) ? resolved[field] : undefined;
    if (supplied === undefined || supplied === '') resolved[field] = openSourceCredential(existing, field);
  }
  return resolved;
}

const sourceTestInput = z.object({
  providerId: z.string(),
  sourceId: z.string().optional(),
  config: z.record(z.string(), z.unknown()),
});

apiRouter.post('/sources/test', async (req, res) => {
  const input = sourceTestInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Enter valid source settings' });
  const { providerId, sourceId, config } = input.data;
  const existing = sourceId ? getSourceById(sourceId) : null;
  if (sourceId && existing?.providerId !== providerId) {
    return res.status(400).json({ error: 'Source does not match the provider' });
  }
  try {
    const photoCount = await testProviderConnection(providerId, sourceConfig(config, existing));
    res.json({ photoCount });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Could not test the connection' });
  }
});

apiRouter.post('/sources/smb/folders', async (req, res) => {
  const input = sourceTestInput.omit({ providerId: true }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Enter valid source settings' });
  const { config, sourceId } = input.data;
  const existing = sourceId ? getSourceById(sourceId) : null;
  if (sourceId && existing?.providerId !== 'smb_folder') {
    return res.status(400).json({ error: 'Source does not match the provider' });
  }
  try {
    res.json({ folders: await listSmbFolders(sourceConfig(config, existing)) });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Could not browse the share' });
  }
});

apiRouter.get('/sources', adminReadLimit, (req, res) => {
  const { category } = req.query;

  let sources;
  if (category) {
    sources = getSourcesByCategory(category as ProviderCategory);
  } else {
    sources = getAllSources();
  }

  type Usage = { sourceId: string; deviceId: string; deviceName: string; screenId: string; screenName: string };
  const usage = getDb().prepare(`
    SELECT DISTINCT l.source_id AS sourceId, d.id AS deviceId, d.name AS deviceName,
      s.id AS screenId, s.name AS screenName
    FROM screen_source_links l
    JOIN screens s ON s.id = l.screen_id
    JOIN devices d ON d.id = s.device_id
    ORDER BY d.name, s.name, s.id
  `).all() as Usage[];
  const bySource = new Map<string, Omit<Usage, 'sourceId'>[]>();
  for (const { sourceId, ...screen } of usage) {
    const screens = bySource.get(sourceId) ?? [];
    screens.push(screen);
    bySource.set(sourceId, screens);
  }
  res.json(sources.map(source => ({ ...publicSource(source), usedBy: bySource.get(source.id) ?? [] })));
});

apiRouter.get('/sources/:id', (req, res) => {
  const source = getSourceById(req.params.id);
  if (!source) {
    return res.status(404).json({ error: 'Source not found' });
  }

  res.json(publicSource(source));
});

apiRouter.post('/sources', (req, res) => {
  const input = sourceInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Enter a name and provider for the source' });
  const plugin = getProviderPlugin(input.data.providerId);
  const manifest = getProviderManifest(input.data.providerId);
  if (!plugin?.enabled || !manifest) return res.status(400).json({ error: 'Choose an enabled provider' });
  if (input.data.calendarColour && manifest.category !== 'calendar') {
    return res.status(400).json({ error: 'Only calendar sources can have a feed colour' });
  }
  const resolved = resolveProviderConfig(manifest, input.data.config ?? {});
  if ('error' in resolved) return res.status(400).json({ error: resolved.error });
  const validated = validateImageSource(manifest.id, resolved.config);
  if ('error' in validated) return res.status(400).json({ error: validated.error });
  try {
    res.status(201).json(publicSource(createSource({ ...input.data, config: validated.config, category: manifest.category })));
  } catch (error) {
    if (!(error instanceof SourceCredentialError)) throw error;
    res.status(400).json({ error: error.message });
  }
});

apiRouter.put('/sources/:id', (req, res) => {
  const input = sourceInput.omit({ providerId: true }).partial().safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Enter valid source settings' });
  const existing = getSourceById(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Source not found' });
  const update = input.data;
  if (update.calendarColour && existing.category !== 'calendar') {
    return res.status(400).json({ error: 'Only calendar sources can have a feed colour' });
  }
  if (update.config) {
    const manifest = getProviderManifest(existing.providerId);
    if (!manifest) return res.status(400).json({ error: 'Provider is unavailable' });
    try {
      const resolved = resolveProviderConfig(manifest, sourceConfig(update.config, existing));
      if ('error' in resolved) return res.status(400).json({ error: resolved.error });
      const validated = validateImageSource(manifest.id, resolved.config, existing.id);
      if ('error' in validated) return res.status(400).json({ error: validated.error });
      update.config = validated.config;
    } catch (error) {
      return res.status(400).json({ error: error instanceof Error ? error.message : 'Could not read source settings' });
    }
  }
  try {
    const updated = updateSource(existing.id, update);
    if (!updated) return res.status(404).json({ error: 'Source not found' });
    res.json(publicSource(updated));
  } catch (error) {
    if (!(error instanceof SourceCredentialError)) throw error;
    res.status(400).json({ error: error.message });
  }
});

apiRouter.delete('/sources/:id', (req, res) => {
  if (imageSourceDependents(req.params.id).length) {
    return res.status(409).json({ error: 'Change or remove the image sources that depend on this source first' });
  }
  if (hasActiveImageRequest({ sourceId: req.params.id })) {
    return res.status(409).json({ error: 'Wait for this source’s AI image request to finish before removing it' });
  }
  const deleted = deleteSource(req.params.id);

  if (!deleted) {
    return res.status(404).json({ error: 'Source not found' });
  }

  res.json({ success: true });
});

// ============ Generation ============

function prefersAsyncGeneration(header: string | undefined): boolean {
  if (!header) return false;
  let start = 0;
  let quoted = false;
  const isAsyncPreference = (end: number) =>
    header.slice(start, end).split(';', 1)[0].trim().toLowerCase() === 'respond-async';
  for (let index = 0; index < header.length; index++) {
    const character = header[index];
    if (quoted && character === '\\') {
      index++;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (!quoted && character === ',') {
      if (isAsyncPreference(index)) return true;
      start = index + 1;
    }
  }
  return !quoted && isAsyncPreference(header.length);
}

function respondToManualGeneration(req: Request, res: Response, key: string, action: () => Promise<string | undefined>) {
  if (!prefersAsyncGeneration(req.get('Prefer'))) return false;
  const jobId = enqueueManualJob(key, action);
  if (!jobId) res.status(429).json({ error: 'Too many generation jobs are running. Try again shortly.' });
  else res.set('Preference-Applied', 'respond-async').status(202).json({ jobId });
  return true;
}

apiRouter.get<{ id: string }>('/generate/jobs/:id', adminReadLimit, (req, res) => {
  res.set('Cache-Control', 'no-store');
  const job = getManualJob(req.params.id);
  if (!job) return res.status(404).json({ error: 'Generation status has expired. Check the screen or try again.' });
  res.json(job);
});

apiRouter.post('/generate/device/:id', async (req, res) => {
  const id = req.params.id;
  if (respondToManualGeneration(req, res, 'device:' + id, async () =>
    (await generateDevice(id, undefined, { prepareAi: true })).error)) return;
  const result = await generateDevice(id);

  if (result.success) {
    res.json({ success: true });
  } else {
    res.status(400).json({ error: result.error });
  }
});

apiRouter.post('/generate/all', async (req, res) => {
  if (respondToManualGeneration(req, res, 'all', async () => {
    const failures = await generateAllDevices(true);
    return failures.map(failure => failure.name + ': ' + failure.error).join('; ') || undefined;
  })) return;
  const failures = await generateAllDevices();
  if (failures.length) {
    return res.status(422).json({
      error: failures.map(failure => failure.name + ': ' + failure.error).join('; '),
      failures,
    });
  }
  res.json({ success: true });
});

apiRouter.post('/generate/screen/:id', async (req, res) => {
  const screen = getScreenById(req.params.id);
  if (!screen) {
    res.status(404).json({ error: 'Screen not found' });
    return;
  }

  if (respondToManualGeneration(req, res, 'screen:' + screen.id, async () =>
    (await generateDevice(screen.deviceId, screen.id, { prepareAi: true })).error)) return;
  const result = await generateDevice(screen.deviceId, screen.id);

  if (result.success) {
    res.json({ success: true });
  } else {
    res.status(400).json({ error: result.error });
  }
});

// ============ History ============

apiRouter.get('/devices/:id/history', async (req, res) => {
  const device = getDeviceById(req.params.id);
  if (!device) return res.status(404).json({ error: 'Device not found' });
  res.json(await listHistoryRuns(device.id));
});

const historyPageInput = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int().positive());

async function withHistoryArchive(run: Run) {
  const archiveTimestamp = new Date(run.startedAt).toISOString().replace(/[:.]/g, '-');
  const [screenIds, rotations] = await Promise.all([
    listHistoryScreens(run.deviceId, archiveTimestamp),
    listHistoryPreviewRotations(run.deviceId, archiveTimestamp),
  ]);
  const previewRotations = Object.fromEntries(screenIds.filter(id => Object.hasOwn(rotations, id)).map(id => [id, rotations[id]]));
  return { ...run, archiveTimestamp, screenIds, previewRotations };
}

apiRouter.get('/devices/:id/history/timeline', async (req, res) => {
  const device = getDeviceById(req.params.id);
  if (!device) return res.status(404).json({ error: 'Device not found' });
  const input = historyPageInput.safeParse(req.query.page ?? '1');
  if (!input.success) return res.status(400).json({ error: 'Enter a positive history page number' });

  const { entries, ...page } = getDeviceHistoryTimeline(device.id, input.data);
  res.set('Cache-Control', 'no-store');
  res.json({
    ...page,
    entries: await Promise.all(entries.map(async entry => entry.kind === 'generation'
      ? { ...entry, run: await withHistoryArchive(entry.run) }
      : entry)),
  });
});

apiRouter.get('/devices/:id/history/page', async (req, res) => {
  const device = getDeviceById(req.params.id);
  if (!device) return res.status(404).json({ error: 'Device not found' });

  const input = historyPageInput.safeParse(req.query.page ?? '1');
  if (!input.success) return res.status(400).json({ error: 'Enter a positive history page number' });

  const page = getDeviceRunPage(device.id, input.data);
  const runs = await Promise.all(page.runs.map(withHistoryArchive));
  res.json({ ...page, runs });
});

apiRouter.get<{ id: string; timestamp: string; screenId: string }>(
  '/devices/:id/history/:timestamp/:screenId.png', adminReadLimit, (req, res, next) => {
  const { id, timestamp, screenId } = req.params;
  const device = getDeviceById(id);
  if (!device || !/^[0-9a-f-]{36}$/i.test(screenId)
    || !isHistoryTimestamp(timestamp)) {
    res.sendStatus(404);
    return;
  }
  res.sendFile(timestamp + '/' + screenId + '.png', { root: getDeviceHistoryDir(device.id) }, error => {
    if (!error) return;
    if ('status' in error && error.status === 404 && !res.headersSent) {
      res.sendStatus(404);
      return;
    }
    next(error);
  });
});

apiRouter.get('/devices/:id/runs', (req, res) => {
  const runs = getRunsByDeviceId(req.params.id);
  res.json(runs);
});

// ============ Settings ============

apiRouter.get('/settings', (req, res) => {
  res.json({ ...getSettings(), hardwareSetupDefaults: getHardwareSetupDefaults() });
});

apiRouter.put('/settings', (req, res) => {
  const input = settingsInput.safeParse(req.body);
  if (!input.success) {
    const issue = input.error.issues[0];
    return res.status(400).json({ error: [issue?.path.join('.'), issue?.message].filter(Boolean).join(': ') });
  }
  const { hardwareSetupDefaults, ...updates } = input.data;

  try {
    getDb().transaction(() => {
      if (hardwareSetupDefaults) updateHardwareSetupDefaults(hardwareSetupDefaults);
      updateSettings(updates);
    }).immediate();
  } catch (error) {
    if (!(error instanceof HardwareWifiCredentialError)) throw error;
    return res.status(400).json({ error: error.message });
  }
  syncPluginEnablement();

  // Rebuild schedules when timing-related settings change.
  if (updates.globalCron !== undefined || updates.timezone !== undefined) {
    reloadSchedules();
  }

  res.json({ ...getSettings(), hardwareSetupDefaults: getHardwareSetupDefaults() });
});

// ============ Plugins ============

apiRouter.get('/plugins/providers', (req, res) => {
  const plugins = getAllProviderPlugins();
  res.json(plugins.map(p => ({
    id: p.id,
    name: p.manifest.name,
    description: p.manifest.description,
    version: p.manifest.version,
    category: (p.manifest as { category: string }).category,
    isBuiltIn: p.isBuiltIn,
    enabled: p.enabled,
    fields: (p.manifest as { fields: unknown[] }).fields,
    connectionTest: (p.manifest as { connectionTest?: boolean }).connectionTest,
  })));
});

apiRouter.get('/plugins/templates', (req, res) => {
  const plugins = getAllTemplatePlugins();
  res.json(plugins.map(({ manifest, isBuiltIn, enabled }) => ({
    ...(manifest as TemplateManifest),
    isBuiltIn,
    enabled,
  })));
});

apiRouter.get('/plugins/providers/:id/manifest', (req, res) => {
  const manifest = getProviderManifest(req.params.id);
  if (!manifest) {
    return res.status(404).json({ error: 'Provider not found' });
  }
  res.json(manifest);
});

apiRouter.get('/plugins/templates/:id/manifest', (req, res) => {
  const manifest = getTemplateManifest(req.params.id);
  if (!manifest) {
    return res.status(404).json({ error: 'Template not found' });
  }
  res.json(manifest);
});

apiRouter.put('/plugins/:type/:id/enabled', (req, res) => {
  const { type, id } = req.params;
  const { enabled } = req.body;

  if (type !== 'provider' && type !== 'template') {
    return res.status(400).json({ error: 'Invalid plugin type' });
  }

  setPluginEnabled(id, type as 'provider' | 'template', enabled);
  res.json({ success: true });
});

// ============ Fonts ============

apiRouter.get('/fonts', async (req, res) => {
  const fonts = await getFontFamilies();
  res.json(fonts);
});

const fontFileRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 120,
  // Authentication runs before the limiter. Share the quota across this user's sessions.
  keyGenerator: req => String(req.session.user?.userId),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many font preview requests. Try again in a minute.' },
});

apiRouter.get('/fonts/:name/file', fontFileRateLimit, async (req, res) => {
  const font = (await discoverFonts()).find(font => font.name === req.params.name);
  if (!font) {
    res.status(404).json({ error: 'Font not found' });
    return;
  }
  res.sendFile(font.path, {
    dotfiles: 'allow',
    headers: { 'Cache-Control': 'private, no-cache' },
  });
});

// ============ Diagnostics ============

apiRouter.get('/diagnostics', async (req, res) => {
  const providerPlugins = getAllProviderPlugins();
  const templatePlugins = getAllTemplatePlugins();
  const playwrightAvailable = await isPlaywrightAvailable();

  res.json({
    sources: {
      total: providerPlugins.length,
      enabled: providerPlugins.filter(p => p.enabled).length,
      builtIn: providerPlugins.filter(p => p.isBuiltIn).length,
      custom: providerPlugins.filter(p => !p.isBuiltIn).length,
    },
    templates: {
      total: templatePlugins.length,
      enabled: templatePlugins.filter(p => p.enabled).length,
      builtIn: templatePlugins.filter(p => p.isBuiltIn).length,
      custom: templatePlugins.filter(p => !p.isBuiltIn).length,
    },
    playwright: {
      available: playwrightAvailable,
    },
    environment: {
      nodeVersion: process.version,
      platform: process.platform,
    },
  });
});
