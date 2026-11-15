import cron from 'node-cron';
import { getHistoryImagePath } from '../../storage/paths.js';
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
  deleteScreensByDeviceId,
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
import { generateDevice } from '../../generation/generateDevice.js';
import {
  generateAllDevices,
  updateDeviceSchedule,
  removeDeviceSchedule,
  reloadSchedules,
} from '../../scheduler/scheduler.js';
import {
  getAllProviderPlugins,
  getAllTemplatePlugins,
  getProviderManifest,
  getTemplateManifest,
} from '../../plugins/registry.js';
import { setPluginEnabled, syncPluginEnablement } from '../../plugins/enablement.js';
import { listHistoryRuns, deleteDeviceHistory } from '../../storage/history.js';
import { getFontFamilies } from '../../storage/fonts.js';
import { isPlaywrightAvailable } from '../../render/playwright.js';
import { deleteRunsByDeviceId } from '../../db/repos/runsRepo.js';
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
  const { name, enabled, scheduleMode, scheduleCron, defaultFontFamily } = req.body;

  if (!name) {
    return res.status(400).json({ error: 'Name is required' });
  }

  const device = createDevice({
    name,
    enabled,
    scheduleMode,
    scheduleCron,
    defaultFontFamily,
  });

  // Set up device schedule if override
  if (device.scheduleMode === 'override' && device.scheduleCron) {
    updateDeviceSchedule(device.id, device.scheduleCron);
  }

  res.status(201).json(device);
});

apiRouter.put('/devices/:id', (req, res) => {
  const { name, enabled, scheduleMode, scheduleCron, defaultFontFamily } = req.body;

  if (name !== undefined && (typeof name !== 'string' || !name.trim())) {
    return res.status(400).json({ error: 'Enter a device name' });
  }
  if (scheduleMode === 'override' && (typeof scheduleCron !== 'string' || !cron.validate(scheduleCron))) {
    return res.status(400).json({ error: 'Enter a valid cron schedule' });
  }

  const device = updateDevice(req.params.id, {
    name,
    enabled,
    scheduleMode,
    scheduleCron,
    defaultFontFamily,
  });

  if (!device) {
    return res.status(404).json({ error: 'Device not found' });
  }

  // Update device schedule
  if (device.scheduleMode === 'override' && device.scheduleCron) {
    updateDeviceSchedule(device.id, device.scheduleCron);
  } else {
    removeDeviceSchedule(device.id);
  }

  res.json(device);
});

apiRouter.delete('/devices/:id', async (req, res) => {
  const deviceId = req.params.id;

  // Delete screens first
  deleteScreensByDeviceId(deviceId);

  // Delete runs
  deleteRunsByDeviceId(deviceId);

  // Delete history
  await deleteDeviceHistory(deviceId);

  // Remove schedule
  removeDeviceSchedule(deviceId);

  // Delete device
  const deleted = deleteDevice(deviceId);

  if (!deleted) {
    return res.status(404).json({ error: 'Device not found' });
  }

  res.json({ success: true });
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
  const { name, width, height, templateId, templateSettings, fontFamilyOverride, baseBodyFontPx } = req.body;

  if (!name || !width || !height || !templateId) {
    return res.status(400).json({ error: 'Name, width, height, and templateId are required' });
  }

  const screen = createScreen({
    deviceId: req.params.deviceId,
    name,
    width,
    height,
    templateId,
    templateSettings,
    fontFamilyOverride,
    baseBodyFontPx,
  });

  res.status(201).json(screen);
});

apiRouter.put('/screens/:id', (req, res) => {
  const {
    name, width, height, templateId, templateSettings, fontFamilyOverride, baseBodyFontPx,
    einkProcessingEnabled, flipOutput, flipPreview
  } = req.body;

  const screen = updateScreen(req.params.id, {
    name,
    width,
    height,
    templateId,
    templateSettings,
    fontFamilyOverride,
    baseBodyFontPx,
    einkProcessingEnabled,
    flipOutput,
    flipPreview,
  });

  if (!screen) {
    return res.status(404).json({ error: 'Screen not found' });
  }

  res.json(screen);
});

apiRouter.delete('/screens/:id', (req, res) => {
  const deleted = deleteScreen(req.params.id);

  if (!deleted) {
    return res.status(404).json({ error: 'Screen not found' });
  }

  res.json({ success: true });
});

// Screen source links
apiRouter.put('/screens/:id/sources', (req, res) => {
  const { links } = req.body;

  if (!Array.isArray(links)) {
    return res.status(400).json({ error: 'Links must be an array' });
  }

  setScreenSourceLinks(req.params.id, links);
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
  const { name, providerId, category, config, enabled } = req.body;

  if (!name || !providerId || !category) {
    return res.status(400).json({ error: 'Name, providerId, and category are required' });
  }

  const source = createSource({
    name,
    providerId,
    category,
    config,
    enabled,
  });

  res.status(201).json(source);
});

apiRouter.put('/sources/:id', (req, res) => {
  const { name, config, enabled } = req.body;

  const source = updateSource(req.params.id, {
    name,
    config,
    enabled,
  });

  if (!source) {
    return res.status(404).json({ error: 'Source not found' });
  }

  res.json(source);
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
  await generateAllDevices();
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
  const runs = await listHistoryRuns(req.params.id);
  res.json(runs);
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
  const updates = req.body;
  if (updates.globalCron !== undefined &&
    (typeof updates.globalCron !== 'string' || !cron.validate(updates.globalCron))) {
    return res.status(400).json({ error: 'Enter a valid global cron schedule' });
  }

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
