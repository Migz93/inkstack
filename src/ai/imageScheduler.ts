import { getEnabledDevices } from '../db/repos/devicesRepo.js';
import { getScreensByDeviceId, getSourceLinksBySlot } from '../db/repos/screensRepo.js';
import { getSettings } from '../db/repos/settingsRepo.js';
import { getSourceById } from '../db/repos/sourcesRepo.js';
import { getTemplatePlugin } from '../plugins/registry.js';
import { resolveAppTimezone } from '../time/timezone.js';
import { isCompositeSource, photoSelection, resolveImageSource } from './imageSources.js';
import type { TemplateManifest } from '../types.js';

const pollInterval = 15_000;
let timer: ReturnType<typeof setInterval> | undefined;
let controller: AbortController | undefined;
let pending: Promise<void> | undefined;

async function prepareImages(signal: AbortSignal) {
  const timezone = resolveAppTimezone(getSettings());
  const seen = new Set<string>();
  for (const device of getEnabledDevices()) {
    for (const screen of getScreensByDeviceId(device.id)) {
      const template = getTemplatePlugin(screen.templateId);
      if (!template?.enabled) continue;
      const selection = photoSelection(screen);
      for (const slot of (template.manifest as TemplateManifest).slots) {
        if (slot.category !== 'image' ||
          (template.isBuiltIn && template.id === 'hub' && screen.templateSettings.imageEnabled === false)) continue;
        for (const link of getSourceLinksBySlot(screen.id, slot.slotId)) {
          if (signal.aborted) return;
          const source = getSourceById(link.sourceId);
          if (!source?.enabled || !isCompositeSource(source)) continue;
          const key = source.id + ':' + selection.orientation;
          if (seen.has(key)) continue;
          seen.add(key);
          try {
            await resolveImageSource(source, { ...selection, screenId: 'ai:' + source.id, mode: 'smart' },
              new Date(), timezone, signal);
          } catch {
            if (!signal.aborted) console.warn('Could not prepare an image source for the scheduled refresh', source.id);
          }
        }
      }
    }
  }
}

export function startImageScheduler() {
  if (controller) return;
  const work = new AbortController();
  controller = work;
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
  controller?.abort();
  controller = undefined;
}
