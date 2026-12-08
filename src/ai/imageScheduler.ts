import { getEnabledDevices } from '../db/repos/devicesRepo.js';
import { getEnabledScreenAssignments, getScreenById, getScreensByDeviceId, getSourceLinksBySlot } from '../db/repos/screensRepo.js';
import { getSettings } from '../db/repos/settingsRepo.js';
import { getSourceById } from '../db/repos/sourcesRepo.js';
import { getTemplatePlugin } from '../plugins/registry.js';
import { resolveAppTimezone } from '../time/timezone.js';
import { maintainImageArchive } from './imageArchive.js';
import { pruneImageAttempts } from './imageState.js';
import { ImageRequestError } from './openaiImages.js';
import { isCompositeSource, photoSelection, resolveImageSource } from './imageSources.js';
import type { ImageData, PhotoSelectionRequest, Screen, Source, TemplateManifest } from '../types.js';

const pollInterval = 15_000;
const concurrentSources = 4;
let timer: ReturnType<typeof setInterval> | undefined;
let controller = new AbortController();
let pending: Promise<void> | undefined;
let lastCachePruneDay: string | undefined;
let lastArchivePruneDay: string | undefined;
let nextCachePruneAt = 0;
let nextArchivePruneAt = 0;
const pruneRetryDelay = 60_000;

interface ImagePreparationTarget {
  slotId: string;
  sourceId: string;
  sourceUpdatedAt: string;
  templateId: string;
  orientation: PhotoSelectionRequest['orientation'];
  mode: PhotoSelectionRequest['mode'];
}

export interface ImagePreparationFailure extends ImagePreparationTarget {
  message: string;
}

export interface ManualPaidImage extends ImagePreparationTarget {
  timezone: string | undefined;
  read: () => ImageData | undefined;
}

function imageSlots(screen: Screen) {
  const template = getTemplatePlugin(screen.templateId);
  if (!template?.enabled ||
    (template.isBuiltIn && template.id === 'hub' && screen.templateSettings.imageEnabled === false)) return [];
  return (template.manifest as TemplateManifest).slots.filter(slot => slot.category === 'image');
}

function compositeSources(screen: Screen) {
  return imageSlots(screen).flatMap(slot => {
    return getSourceLinksBySlot(screen.id, slot.slotId).flatMap(link => {
      const source = getSourceById(link.sourceId);
      return source?.enabled && isCompositeSource(source) ? [{ slotId: slot.slotId, source }] : [];
    });
  });
}

const getImageTimezone = () => resolveAppTimezone(getSettings());

function workerSelection(screen: Screen, sourceId: string) {
  return { ...photoSelection(screen), screenId: 'ai:' + sourceId };
}

export async function prepareManualScreenImages(screen: Screen, now: Date, shouldPrepare = () => true,
  onPaidImage?: (image: ManualPaidImage) => void) {
  const timezone = getImageTimezone();
  const failures: ImagePreparationFailure[] = [];
  const signal = controller.signal;
  for (const { slotId, source } of compositeSources(screen)) {
    signal.throwIfAborted();
    const selection = workerSelection(screen, source.id);
    const canDispatch = () => {
      if (!shouldPrepare()) return false;
      const current = getScreenById(screen.id);
      if (!current || current.templateId !== screen.templateId) return false;
      const currentSelection = workerSelection(current, source.id);
      return currentSelection.orientation === selection.orientation && currentSelection.mode === selection.mode &&
        compositeSources(current).some(active => active.slotId === slotId && active.source.id === source.id);
    };
    if (!canDispatch()) continue;
    const target = { slotId, sourceId: source.id, sourceUpdatedAt: source.updatedAt,
      templateId: screen.templateId, orientation: selection.orientation, mode: selection.mode };
    try {
      await resolveImageSource(source, selection, now, timezone, signal, true, undefined, canDispatch,
        { dispatchClock: () => new Date(), dispatchTimezone: getImageTimezone,
          onPaidImage: read => onPaidImage?.({ ...target, timezone, read }) });
    } catch (error) {
      signal.throwIfAborted();
      if (!canDispatch()) continue;
      failures.push({ ...target,
        message: error instanceof ImageRequestError ? error.message : 'Could not prepare the AI image' });
    }
  }
  return failures;
}

async function prepareConcurrently<T>(tasks: Iterable<T>, signal: AbortSignal, prepare: (task: T) => Promise<void>) {
  const queue = tasks[Symbol.iterator]();
  const workers = await Promise.allSettled(Array.from({ length: concurrentSources }, async () => {
    while (!signal.aborted) {
      const next = queue.next();
      if (next.done) return;
      await prepare(next.value);
    }
  }));
  const failure = workers.find(worker => worker.status === 'rejected');
  if (failure) throw failure.reason;
}

function pruneImageCache(day: string, now: number) {
  if (lastCachePruneDay === day || nextCachePruneAt > now) return;
  try {
    pruneImageAttempts();
    lastCachePruneDay = day;
  } catch {
    nextCachePruneAt = now + pruneRetryDelay;
    console.warn('Could not prune old AI image attempts');
  }
}

async function prepareImages(signal: AbortSignal) {
  const timezone = getImageTimezone();
  const tasks = new Map<string, { source: Source; selection: PhotoSelectionRequest }>();
  for (const device of getEnabledDevices()) {
    for (const screen of getScreensByDeviceId(device.id)) {
      for (const { source } of compositeSources(screen)) {
        if (signal.aborted) return;
        const selection = workerSelection(screen, source.id);
        const key = source.id + ':' + selection.orientation + ':' + selection.mode;
        if (!tasks.has(key)) tasks.set(key, { source, selection });
      }
    }
  }
  function isAssigned(sourceId: string, selection: PhotoSelectionRequest) {
    if (signal.aborted) return false;
    const source = getSourceById(sourceId);
    return !!source?.enabled && isCompositeSource(source) && getEnabledScreenAssignments(sourceId).some(({ screen, slotId }) => {
      const current = workerSelection(screen, sourceId);
      return current.orientation === selection.orientation && current.mode === selection.mode &&
        imageSlots(screen).some(slot => slot.slotId === slotId);
    });
  }
  const upcoming: Array<{ sourceId: string; prepare: () => Promise<void> }> = [];
  function warn(sourceId: string) {
    if (!signal.aborted) console.warn('Could not prepare an image source for the scheduled refresh', sourceId);
  }
  await prepareConcurrently(tasks.values(), signal, async ({ source, selection }) => {
    const canDispatch = () => isAssigned(source.id, selection);
    if (!canDispatch()) return;
    try {
      await resolveImageSource(source, selection, new Date(), timezone, signal, false,
        prepare => upcoming.push({ sourceId: source.id, prepare }), canDispatch,
        { readinessOnly: true, dispatchClock: () => new Date(), dispatchTimezone: getImageTimezone });
    } catch {
      warn(source.id);
    }
  });
  await prepareConcurrently(upcoming, signal, async ({ sourceId, prepare }) => {
    try {
      await prepare();
    } catch {
      warn(sourceId);
    }
  });
}

export function startImageScheduler() {
  if (timer) return;
  if (controller.signal.aborted) controller = new AbortController();
  const work = controller;
  const poll = () => {
    if (pending) return;
    const now = Date.now();
    const day = new Date(now).toISOString().slice(0, 10);
    pruneImageCache(day, now);
    const pruneArchive = lastArchivePruneDay !== day && nextArchivePruneAt <= now;
    pending = Promise.allSettled([
      prepareImages(work.signal),
      maintainImageArchive(pruneArchive, work.signal, now),
    ]).then(([preparation, archive]) => {
      if (work.signal.aborted) return;
      if (preparation.status === 'rejected') console.warn('Could not check image source schedules');
      if (archive.status === 'rejected') console.warn('Could not check the AI image archive');
      if (pruneArchive) {
        if (archive.status === 'fulfilled' && archive.value) lastArchivePruneDay = day;
        else nextArchivePruneAt = Date.now() + pruneRetryDelay;
      }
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
