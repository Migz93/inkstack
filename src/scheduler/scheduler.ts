import cron, { type ScheduledTask } from 'node-cron';
import { getSettings } from '../db/repos/settingsRepo.js';
import { getEnabledDevices } from '../db/repos/devicesRepo.js';
import { generateDevice } from '../generation/generateDevice.js';
import { resolveAppTimezone } from '../time/timezone.js';
import { claimSmartGeneration, getDueSmartGenerations, hasUpcomingWake } from '../hardware/devices.js';
import type { Device } from '../types.js';

const SMART_LEAD_MS = 5 * 60_000;
const SMART_POLL_MS = 5_000;
const queuedSmartDevices = new Set<string>();

let tasks: ScheduledTask[] = [];
let stopped = false;
let startup: ReturnType<typeof setTimeout> | undefined;
let smartPoll: ReturnType<typeof setInterval> | undefined;

export function initializeScheduler(): void {
  stopped = false;
  reloadSchedules();
  pollSmartGenerations();
  smartPoll = setInterval(pollSmartGenerations, SMART_POLL_MS);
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
      reportScheduledResults(await generateDevices(devices,
        current => current.scheduleMode === 'global' && usesFixedSchedule(current)));
    }, options));
  }

  for (const device of getEnabledDevices()) {
    if (device.scheduleMode !== 'override' || !device.scheduleCron || !cron.validate(device.scheduleCron)) continue;
    tasks.push(cron.schedule(device.scheduleCron, async () => {
      reportScheduledResults(await generateDevices([device], current =>
        current.scheduleMode === 'override' && current.scheduleCron === device.scheduleCron && usesFixedSchedule(current)));
    }, options));
  }
}

function usesFixedSchedule(device: Device): boolean {
  return !device.smartGeneration || !hasUpcomingWake(device.id, new Date().toISOString());
}

function smartWindow(now = Date.now()) {
  return [new Date(now).toISOString(), new Date(now + SMART_LEAD_MS).toISOString()] as const;
}

function pollSmartGenerations(): void {
  try {
    for (const wake of getDueSmartGenerations(...smartWindow())) {
      if (queuedSmartDevices.has(wake.id)) continue;
      queuedSmartDevices.add(wake.id);
      // Check the estimate again after earlier work releases the device queue.
      void generateDevices([wake], device => {
        if (!device.smartGeneration || !claimSmartGeneration(device.id, wake.expectedAt, ...smartWindow())) return false;
        console.info('Starting smart generation for device', device.id, 'before expected wake', wake.expectedAt);
        return true;
      }).then(reportScheduledResults).finally(() => queuedSmartDevices.delete(wake.id));
    }
  } catch (error) {
    console.error('Could not check smart generation schedules', error);
  }
}

export async function generateAllDevices(prepareAi = false) {
  return generateDevices(getEnabledDevices(), undefined, prepareAi);
}

async function generateDevices(
  devices: Pick<Device, 'id' | 'name'>[], shouldStart?: (device: Device) => boolean, prepareAi = false,
) {
  const failures: { deviceId: string; name: string; error: string }[] = [];
  for (const device of devices) {
    if (stopped) break;
    try {
      const result = await generateDevice(device.id, undefined, {
        onlyEnabled: true,
        prepareAi,
        canPrepare: () => !stopped,
        shouldStart: current => !stopped && (shouldStart?.(current) ?? true),
      });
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
  clearInterval(smartPoll);
  stopTasks();
}
