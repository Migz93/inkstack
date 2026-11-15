import cron, { type ScheduledTask } from 'node-cron';
import { getSettings } from '../db/repos/settingsRepo.js';
import { getEnabledDevices, getDeviceById } from '../db/repos/devicesRepo.js';
import { generateDevice } from '../generation/generateDevice.js';
import { resolveAppTimezone } from '../time/timezone.js';

let globalTask: ScheduledTask | null = null;
const deviceTasks = new Map<string, ScheduledTask>();

export function initializeScheduler(): void {
  const settings = getSettings();
  configureSchedules();

  // Generate on startup if enabled
  if (settings.generateOnStartup) {
    console.log('⏰ Triggering startup generation...');
    setTimeout(() => {
      generateAllDevices().catch(err => {
        console.error('❌ Startup generation failed:', err);
      });
    }, 2000); // Small delay to ensure everything is initialized
  }

  console.log('⏰ Scheduler initialized');
}

export function reloadSchedules(): void {
  configureSchedules();
  console.log('⏰ Schedules reloaded');
}

function configureSchedules(): void {
  const settings = getSettings();

  if (globalTask) {
    void globalTask.destroy();
    globalTask = null;
  }

  for (const task of deviceTasks.values()) {
    void task.destroy();
  }
  deviceTasks.clear();

  // Set up global schedule
  setupGlobalSchedule(settings.globalCron);

  // Set up per-device override schedules
  const devices = getEnabledDevices();
  for (const device of devices) {
    if (device.scheduleMode === 'override' && device.scheduleCron) {
      setupDeviceSchedule(device.id, device.scheduleCron);
    }
  }
}

function setupGlobalSchedule(cronExpression: string): void {
  if (globalTask) {
    void globalTask.destroy();
  }

  if (!cron.validate(cronExpression)) {
    console.error(`❌ Invalid global cron expression: ${cronExpression}`);
    return;
  }

  const timezone = resolveAppTimezone(getSettings());

  globalTask = cron.schedule(cronExpression, async () => {
    console.log('⏰ Global schedule triggered');
    await generateGlobalDevices();
  }, timezone ? { timezone } : undefined);

  console.log(`⏰ Global schedule set: ${cronExpression}${timezone ? ` (${timezone})` : ' (system timezone)'}`);
}

function setupDeviceSchedule(deviceId: string, cronExpression: string): void {
  // Stop existing task if any
  const existing = deviceTasks.get(deviceId);
  if (existing) {
    void existing.destroy();
  }

  if (!cron.validate(cronExpression)) {
    console.error(`❌ Invalid cron expression for device ${deviceId}: ${cronExpression}`);
    return;
  }

  const timezone = resolveAppTimezone(getSettings());

  const task = cron.schedule(cronExpression, async () => {
    console.log(`⏰ Device schedule triggered: ${deviceId}`);
    const device = getDeviceById(deviceId);
    if (device && device.enabled) {
      await generateDevice(deviceId);
    }
  }, timezone ? { timezone } : undefined);

  deviceTasks.set(deviceId, task);
  console.log(`⏰ Device schedule set for ${deviceId}: ${cronExpression}${timezone ? ` (${timezone})` : ' (system timezone)'}`);
}

export function updateGlobalSchedule(cronExpression: string): void {
  setupGlobalSchedule(cronExpression);
}

export function updateDeviceSchedule(deviceId: string, cronExpression: string | null): void {
  const existing = deviceTasks.get(deviceId);
  if (existing) {
    void existing.destroy();
    deviceTasks.delete(deviceId);
  }

  if (cronExpression) {
    setupDeviceSchedule(deviceId, cronExpression);
  }
}

export function removeDeviceSchedule(deviceId: string): void {
  const existing = deviceTasks.get(deviceId);
  if (existing) {
    void existing.destroy();
    deviceTasks.delete(deviceId);
  }
}

async function generateGlobalDevices(): Promise<void> {
  const devices = getEnabledDevices();

  for (const device of devices) {
    // Skip devices with override schedules
    if (device.scheduleMode === 'override') {
      continue;
    }

    try {
      await generateDevice(device.id);
    } catch (err) {
      console.error(`❌ Failed to generate device ${device.id}:`, err);
    }
  }
}

export async function generateAllDevices(): Promise<void> {
  const devices = getEnabledDevices();

  for (const device of devices) {
    try {
      await generateDevice(device.id);
    } catch (err) {
      console.error(`❌ Failed to generate device ${device.id}:`, err);
    }
  }
}

export function stopScheduler(): void {
  if (globalTask) {
    void globalTask.destroy();
    globalTask = null;
  }

  for (const task of deviceTasks.values()) {
    void task.destroy();
  }
  deviceTasks.clear();

  console.log('⏰ Scheduler stopped');
}
