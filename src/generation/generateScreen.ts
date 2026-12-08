import type { ImagePreparationFailure, ManualPaidImage } from '../ai/imageScheduler.js';
import { isCompositeSource, photoSelection, resolveImageSource, resolvePreparedImage } from '../ai/imageSources.js';
import { getSettings } from '../db/repos/settingsRepo.js';
import { resolveAppTimezone } from '../time/timezone.js';
import type { Device, Screen, RenderModel, ProviderData } from '../types.js';
import { resolveCalendarFeedColour } from '../types/calendarFeedColours.js';
import { getScreenSourceLinks } from '../db/repos/screensRepo.js';
import { getSourceById } from '../db/repos/sourcesRepo.js';
import { getTemplateManifest, getTemplatePlugin } from '../plugins/registry.js';
import { fetchProviderData } from './providersRunner.js';
import { renderScreen } from '../render/playwright.js';
import { atomicWriteFile } from '../storage/atomicWrite.js';
import { getOutputPath } from '../storage/paths.js';
import { SourceCredentialError } from '../storage/sourceSecrets.js';
import { processEinkImage } from './einkProcessorLab.js';
import { PNG } from 'pngjs';

export interface GenerateScreenResult {
  success: boolean;
  error?: string;
  warnings?: string[];
  imageBuffer?: Buffer;
  outputPath?: string;
}

/**
 * Rotate a PNG image buffer 180 degrees
 */
export function rotateImage180(buffer: Buffer): Buffer {
  const png = PNG.sync.read(buffer);
  const { width, height, data } = png;

  // Create new PNG with same dimensions
  const rotated = new PNG({ width, height });

  // Rotate 180 degrees by reversing pixel order
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const srcIdx = (y * width + x) * 4;
      const dstIdx = ((height - 1 - y) * width + (width - 1 - x)) * 4;

      rotated.data[dstIdx] = data[srcIdx];         // R
      rotated.data[dstIdx + 1] = data[srcIdx + 1]; // G
      rotated.data[dstIdx + 2] = data[srcIdx + 2]; // B
      rotated.data[dstIdx + 3] = data[srcIdx + 3]; // A
    }
  }

  return PNG.sync.write(rotated);
}

function hubSlotIsVisible(slotId: string, settings: Screen['templateSettings']): boolean {
  switch (slotId) {
    case 'image':
      return settings.imageEnabled !== false;
    case 'clock':
      return settings.showTime !== false || settings.showDate !== false;
    case 'weather':
      return settings.showTemp !== false || settings.showStatus !== false ||
        (settings.weatherMode !== 'today' && Boolean(settings.showHumidity || settings.showWindSpeed || settings.showWindDirection));
    default:
      return true;
  }
}

export async function generateScreen(device: Device, screen: Screen, now = new Date(),
  preparationFailures: readonly ImagePreparationFailure[] = [], requirePreparedImages = false,
  paidImages: readonly ManualPaidImage[] = []): Promise<GenerateScreenResult> {
  // Load template manifest
  const templateManifest = getTemplateManifest(screen.templateId);
  if (!templateManifest) {
    return { success: false, error: `Template not found: ${screen.templateId}` };
  }

  const builtIn = getTemplatePlugin(screen.templateId)?.isBuiltIn;
  const isBuiltInHub = builtIn && screen.templateId === 'hub';
  const supportsPhotoSelection = builtIn && (isBuiltInHub || screen.templateId === 'full_frame');
  const screenSelection = photoSelection(screen);
  const links = getScreenSourceLinks(screen.id);
  const hubSources = new Map<string, string>();
  const warnings = new Map<string, string>();
  const sourceDataBySlot: Record<string, ProviderData | ProviderData[]> = {};

  for (const slot of templateManifest.slots) {
    if (isBuiltInHub && !hubSlotIsVisible(slot.slotId, screen.templateSettings)) continue;

    const data: ProviderData[] = [];
    let sourcesFetched = 0;
    let preparationError: string | undefined;

    for (const link of links.filter(link => link.slotId === slot.slotId)) {
      const source = getSourceById(link.sourceId);
      if (!source?.enabled) continue;
      const matchesSelection = (item: ImagePreparationFailure | ManualPaidImage) => item.slotId === slot.slotId &&
        item.sourceId === source.id && item.sourceUpdatedAt === source.updatedAt && item.templateId === screen.templateId &&
        item.orientation === screenSelection.orientation && item.mode === screenSelection.mode;
      const failed = preparationFailures.find(matchesSelection);
      if (failed) {
        preparationError ??= failed.message;
        warnings.set(slot.slotId, failed.message);
      }
      const forecast = isBuiltInHub && slot.slotId === 'weather' && screen.templateSettings.weatherMode === 'today';
      const composite = slot.category === 'image' && isCompositeSource(source);
      const selection = slot.slotId === 'image' && supportsPhotoSelection ? screenSelection : undefined;
      if (isBuiltInHub) hubSources.set(slot.slotId, source.name);
      try {
        // A required manual remix must be ready even if the screen changed after preparation.
        let result;
        if (composite) {
          const timezone = resolveAppTimezone(getSettings());
          let photo = slot.min > 0 && (requirePreparedImages || failed)
            ? await resolvePreparedImage(source, screenSelection, now, timezone, { keepFailedOverride: !!failed })
            : await resolveImageSource(source, screenSelection, now, timezone);
          if (!photo) {
            photo = paidImages.find(item => matchesSelection(item) && item.timezone === timezone)?.read();
          }
          result = !selection && photo && 'photos' in photo ? photo.photos[0] : photo;
        } else {
          result = await fetchProviderData(source, { forecast, photoSelection: selection });
        }
        if (!result) {
          if (failed) continue;
          if (composite) {
            const message = 'No image ready from "' + source.name + '"';
            if (slot.min > 0) return { success: false, error: message };
            if (isBuiltInHub) warnings.set(slot.slotId, message);
            continue;
          }
          throw new Error('Provider is unavailable');
        }
        sourcesFetched++;
        if (slot.category === 'calendar' && Array.isArray(result)) {
          const feedColour = resolveCalendarFeedColour(source.id, source.calendarColour);
          data.push(result.map(event => ({ ...event, feedColour })));
        } else {
          data.push(result);
        }
      } catch (cause) {
        if (failed) continue;
        const message = forecast ? 'Unable to load today’s forecast from' : 'Unable to load source';
        const error = cause instanceof SourceCredentialError
          ? `Source "${source.name}" could not load. ${cause.message}`
          : `${message} "${source.name}"`;
        if (!isBuiltInHub || slot.min > 0) return { success: false, error };
        warnings.set(slot.slotId, error);
      }
    }

    if (sourcesFetched < slot.min) {
      return { success: false, error: preparationError ?? 'Assign an enabled source to "' + (slot.label ?? slot.slotId) + '"' };
    }
    if (slot.max === 1) {
      if (data.length) sourceDataBySlot[slot.slotId] = data[0];
    } else {
      sourceDataBySlot[slot.slotId] = data;
    }
  }

  // Compute effective font family and base font size
  const fontFamily = screen.fontFamilyOverride || device.defaultFontFamily;
  const baseBodyFontPx = screen.baseBodyFontPx;

  // Build render model
  const renderModel: RenderModel = {
    screen,
    device,
    templateSettings: screen.templateSettings,
    fontFamily,
    baseBodyFontPx,
    sourceDataBySlot,
  };

  try {
    const { imageBuffer: renderedImage, renderedHubSlots } = await renderScreen(screen.templateId, renderModel);
    for (const [slotId, name] of hubSources) {
      if (!warnings.has(slotId) && !renderedHubSlots.includes(slotId)) {
        const image = sourceDataBySlot[slotId];
        const hasNoMatchingPhoto = slotId === 'image' && screen.templateSettings.photoLayout === 'match_screen' &&
          !Array.isArray(image) && image && 'photos' in image && image.photos.length === 0;
        warnings.set(slotId, hasNoMatchingPhoto
          ? `No photos match this screen orientation in source "${name}"`
          : `No displayable content from source "${name}"`);
      }
    }
    if (hubSources.size && !renderedHubSlots.length) {
      return { success: false, error: [...warnings.values()].join('; ') };
    }
    let imageBuffer = screen.flipOutput ? rotateImage180(renderedImage) : renderedImage;
    if (screen.einkProcessingEnabled) imageBuffer = await processEinkImage(imageBuffer);

    const outputPath = getOutputPath(device.id, screen.id);
    await atomicWriteFile(outputPath, imageBuffer);
    return { success: true, imageBuffer, outputPath, warnings: [...warnings.values()] };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Render failed'
    };
  }
}
