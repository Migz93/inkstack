import { getEnabledDevices } from '../db/repos/devicesRepo.js';
import { getScreensByDeviceId, getSourceLinksBySlot } from '../db/repos/screensRepo.js';
import { getSettings } from '../db/repos/settingsRepo.js';
import { getSourceById } from '../db/repos/sourcesRepo.js';
import { getTemplatePlugin } from '../plugins/registry.js';
import { resolveAppTimezone } from '../time/timezone.js';
import { pruneEventImages } from './imageState.js';
import { ImageRequestError } from './openaiImages.js';
import { isCompositeSource, photoSelection, resolveImageSource } from './imageSources.js';
import type { Screen, TemplateManifest } from '../types.js';

const pollInterval = 15_000;
let timer: ReturnType<typeof setInterval> | undefined;
let controller = new AbortController();
let pending: Promise<void> | undefined;
let lastPruneDay: string | undefined;

export interface ImagePreparationFailure {
  slotId: string;
  sourceId: string;
  sourceUpdatedAt: string;
  message: string;
}

function compositeSources(screen: Screen) {
  const template = getTemplatePlugin(screen.templateId);
  if (!template?.enabled) return [];
  return (template.manifest as TemplateManifest).slots.flatMap(slot => {
    if (slot.category !== 'image' ||
      (template.isBuiltIn && template.id === 'hub' && screen.templateSettings.imageEnabled === false)) return [];
    return getSourceLinksBySlot(screen.id, slot.slotId).flatMap(link => {
      const source = getSourceById(link.sourceId);
      return source?.enabled && isCompositeSource(source) ? [{ slotId: slot.slotId, source }] : [];
    });
  });
}

function workerSelection(screen: Screen, sourceId: string) {
  return { ...photoSelection(screen), screenId: 'ai:' + sourceId, mode: 'smart' as const };
}

export async function prepareManualScreenImages(screen: Screen, now: Date) {
  const timezone = resolveAppTimezone(getSettings());
  const failures: ImagePreparationFailure[] = [];
  const signal = controller.signal;
  for (const { slotId, source } of compositeSources(screen)) {
    signal.throwIfAborted();
    try {
      await resolveImageSource(source, workerSelection(screen, source.id), now, timezone, signal, true);
    } catch (error) {
      signal.throwIfAborted();
      failures.push({ slotId, sourceId: source.id, sourceUpdatedAt: source.updatedAt,
        message: error instanceof ImageRequestError ? error.message : 'Could not prepare the AI image' });
    }
  }
  return failures;
}

async function prepareImages(signal: AbortSignal) {
  const today = new Date().toISOString().slice(0, 10);
  if (lastPruneDay !== today) {
    pruneEventImages();
    lastPruneDay = today;
  }
  const timezone = resolveAppTimezone(getSettings());
  const seen = new Set<string>();
  for (const device of getEnabledDevices()) {
    for (const screen of getScreensByDeviceId(device.id)) {
      for (const { source } of compositeSources(screen)) {
        if (signal.aborted) return;
        const selection = workerSelection(screen, source.id);
        const key = source.id + ':' + selection.orientation;
        if (seen.has(key)) continue;
        seen.add(key);
        try {
          await resolveImageSource(source, selection, new Date(), timezone, signal);
        } catch {
          if (!signal.aborted) console.warn('Could not prepare an image source for the scheduled refresh', source.id);
        }
      }
    }
  }
}

export function startImageScheduler() {
  if (timer) return;
  if (controller.signal.aborted) controller = new AbortController();
  const work = controller;
  const poll = () => {
    if (pending) return;
    pending = prepareImages(work.signal).catch(() => {
      if (!work.signal.aborted) console.warn('Could not check image source schedules');
    }).finally(() => { pending = undefined; });
  };
  poll();
  timer = setInterval(poll, pollInterval);
}

export function stopImageScheduler() {
  clearInterval(timer);
  timer = undefined;
  controller.abort();
}

export async function waitForImageScheduler() {
  await pending;
}
