import cron from 'node-cron';
import { hardwareAdminRouter } from './hardware.js';
import { z } from 'zod';
import { resolveProviderConfig } from '../../plugins/providerConfig.js';
import { getDb } from '../../db/db.js';
import { resolveAppTimezone, resolveAppLocale } from '../../time/timezone.js';
import { rm } from 'node:fs/promises';
import { getHistoryImagePath, getOutputPath, getDeviceOutputDir } from '../../storage/paths.js';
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
import { getRunsByDeviceId, getLatestRunByDeviceId } from '../../db/repos/runsRepo.js';
import { getSettings, updateSettings } from '../../db/repos/settingsRepo.js';
import { generateDevice, withDeviceQueue } from '../../generation/generateDevice.js';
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
import { listHistoryRuns, deleteDeviceHistory } from '../../storage/history.js';
import { getFontFamilies } from '../../storage/fonts.js';
import { isPlaywrightAvailable } from '../../render/playwright.js';
import type { ProviderCategory } from '../../types.js';

export const apiRouter = Router();

// Auth middleware
function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.session.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  next();
}

apiRouter.use(requireAuth);
apiRouter.use('/hardware', hardwareAdminRouter);

const cronExpression = z.string().trim().refine(value => cron.validate(value), 'Enter a valid cron schedule');
const label = z.string().trim().min(1);
const deviceInput = z.object({
  name: label,
  enabled: z.boolean().optional(),
  scheduleMode: z.enum(['global', 'override']).optional(),
  scheduleCron: cronExpression.nullable().optional(),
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
}).partial();

const linksInput = z.object({
  links: z.array(z.object({ slotId: label, sourceId: label, position: z.number().int().nonnegative().optional() })),
});

const sourceInput = z.object({
  name: label,
  providerId: label,
  config: z.record(z.string(), z.unknown()).optional(),
  enabled: z.boolean().optional(),
});

// ============ Devices ============

apiRouter.get('/devices', (req, res) => {
  const devices = getAllDevices();

  // Enrich with screen count and latest run
  const enriched = devices.map(device => {
    const screens = getScreensByDeviceId(device.id);
    const latestRun = getLatestRunByDeviceId(device.id);
    return {
      ...device,
      screenCount: screens.length,
      screens: screens.map(s => ({ id: s.id, name: s.name, width: s.width, height: s.height })),
      latestRun,
    };
  });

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

apiRouter.get('/devices/:deviceId/screens', (req, res) => {
  const screens = getScreensByDeviceId(req.params.deviceId);

  // Enrich with source links
  const enriched = screens.map(screen => ({
    ...screen,
    sourceLinks: getScreenSourceLinks(screen.id),
  }));

  res.json(enriched);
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

apiRouter.put('/screens/:id', (req, res) => {
  const screen = getScreenById(req.params.id);
  if (!screen) return res.status(404).json({ error: 'Screen not found' });

  const input = screenInput.partial().safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Enter valid screen settings' });
  const switching = input.data.templateId !== undefined && input.data.templateId !== screen.templateId;
  if (switching && !getTemplatePlugin(input.data.templateId!)?.enabled) {
    return res.status(400).json({ error: 'Choose an enabled template' });
  }

  const updated = getDb().transaction(() => {
    if (switching) {
      setScreenSourceLinks(screen.id, []);
      return updateScreen(screen.id, { ...input.data, templateSettings: input.data.templateSettings ?? {} });
    }
    return updateScreen(screen.id, input.data);
  })();
  res.json(updated);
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

// Screen source links
apiRouter.put('/screens/:id/sources', (req, res) => {
  const screen = getScreenById(req.params.id);
  if (!screen) return res.status(404).json({ error: 'Screen not found' });
  const template = getTemplateManifest(screen.templateId);
  const input = linksInput.safeParse(req.body);
  if (!input.success || !template) return res.status(400).json({ error: 'Choose valid sources for this template' });

  const assigned = new Map<string, Set<string>>();
  for (const link of input.data.links) {
    const slot = template.slots.find(slot => slot.slotId === link.slotId);
    const source = getSourceById(link.sourceId);
    if (!slot || !source || slot.category !== source.category) {
      return res.status(400).json({ error: 'A source does not match its template slot' });
    }
    const sources = assigned.get(slot.slotId) ?? new Set();
    if (sources.has(source.id) || sources.size >= slot.max) {
      return res.status(400).json({ error: 'Too many or duplicate sources for ' + (slot.label ?? slot.slotId) });
    }
    sources.add(source.id);
    assigned.set(slot.slotId, sources);
  }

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

apiRouter.get('/sources', (req, res) => {
  const { category } = req.query;

  let sources;
  if (category) {
    sources = getSourcesByCategory(category as ProviderCategory);
  } else {
    sources = getAllSources();
  }

  res.json(sources);
});

apiRouter.get('/sources/:id', (req, res) => {
  const source = getSourceById(req.params.id);
  if (!source) {
    return res.status(404).json({ error: 'Source not found' });
  }

  res.json(source);
});

apiRouter.post('/sources', (req, res) => {
  const input = sourceInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Enter a name and provider for the source' });
  const plugin = getProviderPlugin(input.data.providerId);
  const manifest = getProviderManifest(input.data.providerId);
  if (!plugin?.enabled || !manifest) return res.status(400).json({ error: 'Choose an enabled provider' });
  const resolved = resolveProviderConfig(manifest, input.data.config ?? {});
  if ('error' in resolved) return res.status(400).json({ error: resolved.error });
  res.status(201).json(createSource({ ...input.data, config: resolved.config, category: manifest.category }));
});

apiRouter.put('/sources/:id', (req, res) => {
  const input = sourceInput.omit({ providerId: true }).partial().safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Enter valid source settings' });
  const existing = getSourceById(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Source not found' });
  const update = input.data;
  if (update.config) {
    const manifest = getProviderManifest(existing.providerId);
    if (!manifest) return res.status(400).json({ error: 'Provider is unavailable' });
    const resolved = resolveProviderConfig(manifest, update.config);
    if ('error' in resolved) return res.status(400).json({ error: resolved.error });
    update.config = resolved.config;
  }
  res.json(updateSource(existing.id, update));
});

apiRouter.delete('/sources/:id', (req, res) => {
  const deleted = deleteSource(req.params.id);

  if (!deleted) {
    return res.status(404).json({ error: 'Source not found' });
  }

  res.json({ success: true });
});

// ============ Generation ============

apiRouter.post('/generate/device/:id', async (req, res) => {
  const result = await generateDevice(req.params.id);

  if (result.success) {
    res.json({ success: true });
  } else {
    res.status(400).json({ error: result.error });
  }
});

apiRouter.post('/generate/all', async (req, res) => {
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

apiRouter.get('/devices/:id/history/:timestamp/:screenId.png', (req, res, next) => {
  const { id, timestamp, screenId } = req.params;
  const device = getDeviceById(id);
  if (!device || !/^[0-9a-f-]{36}$/i.test(screenId)
    || !/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/.test(timestamp)) {
    res.sendStatus(404);
    return;
  }
  res.sendFile(getHistoryImagePath(device.id, timestamp, screenId), error => {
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
  const settings = getSettings();
  res.json(settings);
});

apiRouter.put('/settings', (req, res) => {
  const input = settingsInput.safeParse(req.body);
  if (!input.success) {
    const issue = input.error.issues[0];
    return res.status(400).json({ error: [issue?.path.join('.'), issue?.message].filter(Boolean).join(': ') });
  }
  const updates = input.data;

  updateSettings(updates);
  syncPluginEnablement();

  // Rebuild schedules when timing-related settings change.
  if (updates.globalCron !== undefined || updates.timezone !== undefined) {
    reloadSchedules();
  }

  res.json(getSettings());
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
  })));
});

apiRouter.get('/plugins/templates', (req, res) => {
  const plugins = getAllTemplatePlugins();
  res.json(plugins.map(p => ({
    id: p.id,
    name: p.manifest.name,
    description: p.manifest.description,
    version: p.manifest.version,
    isBuiltIn: p.isBuiltIn,
    enabled: p.enabled,
    slots: (p.manifest as { slots: unknown[] }).slots,
    settings: (p.manifest as { settings: unknown[] }).settings,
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
