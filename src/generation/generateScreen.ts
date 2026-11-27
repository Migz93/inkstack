import { calendarFeedColours, type Device, type Screen, type RenderModel, type ProviderData, type Source } from '../types.js';
import { getScreenSourceLinks } from '../db/repos/screensRepo.js';
import { getSourceById } from '../db/repos/sourcesRepo.js';
import { getTemplateManifest } from '../plugins/registry.js';
import { fetchProviderData } from './providersRunner.js';
import { renderScreen } from '../render/playwright.js';
import { atomicWriteFile } from '../storage/atomicWrite.js';
import { getOutputPath } from '../storage/paths.js';
import { processEinkImage } from './einkProcessorLab.js';
import { PNG } from 'pngjs';

export interface GenerateScreenResult {
  success: boolean;
  error?: string;
  imageBuffer?: Buffer;
  outputPath?: string;
}

/**
 * Rotate a PNG image buffer 180 degrees
 */
function rotateImage180(buffer: Buffer): Buffer {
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

function calendarColour(source: Source) {
  // Automatic colours follow the source ID when screen assignments change.
  const index = Array.from(source.id).reduce((sum, character) => sum + character.charCodeAt(0), 0);
  return source.calendarColour ?? calendarFeedColours[index % calendarFeedColours.length];
}

export async function generateScreen(device: Device, screen: Screen): Promise<GenerateScreenResult> {
  // Load template manifest
  const templateManifest = getTemplateManifest(screen.templateId);
  if (!templateManifest) {
    return { success: false, error: `Template not found: ${screen.templateId}` };
  }

  const links = getScreenSourceLinks(screen.id);
  const sourceDataBySlot: Record<string, ProviderData | ProviderData[]> = {};

  for (const slot of templateManifest.slots) {
    const data: ProviderData[] = [];
    let sourcesFetched = 0;

    for (const link of links.filter(link => link.slotId === slot.slotId)) {
      const source = getSourceById(link.sourceId);
      if (!source?.enabled) continue;
      try {
        const result = await fetchProviderData(source);
        if (result === null) throw new Error('Provider is unavailable');
        sourcesFetched++;
        if (slot.category === 'calendar' && Array.isArray(result)) {
          const feedColour = calendarColour(source);
          data.push(result.map(event => ({ ...event, feedColour })));
        } else {
          data.push(result);
        }
      } catch {
        return { success: false, error: 'Unable to load source "' + source.name + '"' };
      }
    }

    if (sourcesFetched < slot.min) {
      return { success: false, error: 'Assign an enabled source to "' + (slot.label ?? slot.slotId) + '"' };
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
    let imageBuffer = await renderScreen(screen.templateId, renderModel);
    if (screen.flipOutput) imageBuffer = rotateImage180(imageBuffer);
    if (screen.einkProcessingEnabled) imageBuffer = await processEinkImage(imageBuffer);

    const outputPath = getOutputPath(device.id, screen.id);
    await atomicWriteFile(outputPath, imageBuffer);
    return { success: true, imageBuffer, outputPath };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Render failed'
    };
  }
}
