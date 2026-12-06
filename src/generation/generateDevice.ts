import type { Device } from '../types.js';
import { getDeviceById } from '../db/repos/devicesRepo.js';
import { getScreensByDeviceId } from '../db/repos/screensRepo.js';
import { createRun, completeRun, addRunAsset } from '../db/repos/runsRepo.js';
import { getHistoryImagePath } from '../storage/paths.js';
import { prepareManualScreenImages } from '../ai/imageScheduler.js';
import { ImageRequestError } from '../ai/openaiImages.js';
import { generateScreen } from './generateScreen.js';
import { saveToHistory, cleanupHistory, type HistoryImage } from '../storage/history.js';

interface RunResult {
  success: boolean;
  error?: string;
}

const pendingByDevice = new Map<string, Promise<unknown>>();

export function withDeviceQueue<T>(deviceId: string, operation: () => Promise<T>): Promise<T> {
  const previous = pendingByDevice.get(deviceId) ?? Promise.resolve();
  const pending = previous.catch(() => undefined).then(operation).finally(() => {
    if (pendingByDevice.get(deviceId) === pending) pendingByDevice.delete(deviceId);
  });
  pendingByDevice.set(deviceId, pending);
  return pending;
}

export async function waitForDeviceQueue(): Promise<void> {
  await Promise.allSettled(pendingByDevice.values());
}

interface GenerationOptions {
  onlyEnabled?: boolean;
  prepareAi?: boolean;
  shouldStart?: (device: Device) => boolean;
}

export async function generateDevice(deviceId: string, screenId?: string, options: GenerationOptions = {}): Promise<RunResult> {
  const preparation = new Map<string, string>();
  const now = options.prepareAi ? new Date() : undefined;
  const device = now ? getDeviceById(deviceId) : undefined;
  if (now && device && (!options.onlyEnabled || device.enabled)) {
    for (const screen of getScreensByDeviceId(deviceId)) {
      if (screenId && screen.id !== screenId) continue;
      try {
        await prepareManualScreenImages(screen, now);
      } catch (error) {
        preparation.set(screen.id, error instanceof ImageRequestError ? error.message : 'Could not prepare the AI image');
      }
    }
  }
  return withDeviceQueue(deviceId, () => runGeneration(deviceId, screenId, options, preparation, now));
}

async function runGeneration(
  deviceId: string, screenId: string | undefined, { onlyEnabled, shouldStart }: GenerationOptions,
  preparation: ReadonlyMap<string, string>, now: Date | undefined,
): Promise<RunResult> {
  const device = getDeviceById(deviceId);
  if (!device) return { success: false, error: 'Device not found' };
  if ((onlyEnabled && !device.enabled) || (shouldStart && !shouldStart(device))) return { success: true };

  const allScreens = getScreensByDeviceId(deviceId);
  const screens = screenId ? allScreens.filter(screen => screen.id === screenId) : allScreens;
  if (!screens.length) return { success: false, error: screenId ? 'Screen not found' : 'Device has no screens' };

  const run = createRun(deviceId);
  const timestamp = run.startedAt.replace(/[:.]/g, '-');
  const errors: string[] = [];
  const warnings: string[] = [];
  const images = new Map<string, HistoryImage>();

  try {
    for (const screen of screens) {
      try {
        const unavailable = preparation.get(screen.id);
        if (unavailable) {
          errors.push(screen.name + ': ' + unavailable);
          continue;
        }
        const result = await generateScreen(device, screen, now);
        if (result.success && result.imageBuffer) {
          images.set(screen.id, { buffer: result.imageBuffer, flipOutput: screen.flipOutput });
          for (const warning of result.warnings ?? []) warnings.push(screen.name + ': ' + warning);
        } else {
          errors.push(screen.name + ': ' + (result.error ?? 'Render failed'));
        }
      } catch (error) {
        errors.push(screen.name + ': ' + (error instanceof Error ? error.message : 'Render failed'));
      }
    }

    if (images.size) {
      await saveToHistory(deviceId, timestamp, images);
      for (const screenId of images.keys()) {
        addRunAsset(run.id, screenId, getHistoryImagePath(deviceId, timestamp, screenId));
      }
    }
  } catch (error) {
    console.error('Could not archive render', error);
    errors.push('Could not archive render');
  } finally {
    await cleanupHistory(deviceId).catch(error => console.error('Could not clean generation history', error));
    completeRun(run.id, errors.length ? 'failed' : 'success', [...errors, ...warnings].join('; ') || undefined);
  }

  return errors.length ? { success: false, error: errors.join('; ') } : { success: true };
}
