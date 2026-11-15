import cron, { type ScheduledTask } from 'node-cron';
import { getSettings } from '../db/repos/settingsRepo.js';
import { getEnabledDevices } from '../db/repos/devicesRepo.js';
import { generateDevice } from '../generation/generateDevice.js';
import { resolveAppTimezone } from '../time/timezone.js';
import type { Device } from '../types.js';

let tasks: ScheduledTask[] = [];
let stopped = false;
let startup: ReturnType<typeof setTimeout> | undefined;

export function initializeScheduler(): void {
  stopped = false;
  reloadSchedules();
  if (getSettings().generateOnStartup) {
    startup = setTimeout(() => {
      void generateAllDevices().then(reportScheduledResults);
    }, 2000);
  }
}

export function reloadSchedules(): void {
  if (stopped) return;
  stopTasks();
  const settings = getSettings();
  const options = { timezone: resolveAppTimezone(settings), noOverlap: true };

  if (typeof settings.globalCron === 'string' && cron.validate(settings.globalCron)) {
    tasks.push(cron.schedule(settings.globalCron, async () => {
      const devices = getEnabledDevices().filter(device => device.scheduleMode === 'global');
      reportScheduledResults(await generateDevices(devices));
    }, options));
  }

  for (const device of getEnabledDevices()) {
    if (device.scheduleMode !== 'override' || !device.scheduleCron || !cron.validate(device.scheduleCron)) continue;
    tasks.push(cron.schedule(device.scheduleCron, async () => {
      reportScheduledResults(await generateDevices([device]));
    }, options));
  }
}

export async function generateAllDevices() {
  return generateDevices(getEnabledDevices());
}

async function generateDevices(devices: Device[]) {
  const failures: { deviceId: string; name: string; error: string }[] = [];
  for (const device of devices) {
    if (stopped) break;
    try {
      const result = await generateDevice(device.id, undefined, { onlyEnabled: true });
      if (!result.success) {
        failures.push({ deviceId: device.id, name: device.name, error: result.error ?? 'Generation failed' });
      }
    } catch (error) {
      console.error('Generation failed for device', device.id, error);
      failures.push({ deviceId: device.id, name: device.name, error: 'Generation failed' });
    }
  }
  return failures;
}

function reportScheduledResults(failures: Awaited<ReturnType<typeof generateAllDevices>>): void {
  for (const failure of failures) console.warn('Scheduled render failed for', failure.deviceId, failure.error);
}

function stopTasks(): void {
  for (const task of tasks) void task.destroy();
  tasks = [];
}

export function stopScheduler(): void {
  stopped = true;
  clearTimeout(startup);
  stopTasks();
}
