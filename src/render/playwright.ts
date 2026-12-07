/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

import { chromium, type Browser } from 'playwright';
import type { ImageData, ImageSelectionData, RenderModel } from '../types.js';
import { getTemplatePlugin } from '../plugins/registry.js';
import { getSettings } from '../db/repos/settingsRepo.js';
import { resolveAppLocale, resolveAppTimezone } from '../time/timezone.js';
import { discoverFonts } from '../storage/fonts.js';
import path from 'node:path';
import { readFile } from 'node:fs/promises';

const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
};
let browser: Browser | undefined;
let launch: Promise<Browser> | undefined;
let shuttingDown = false;

async function embedImages(data: unknown): Promise<unknown> {
  if (Array.isArray(data)) return Promise.all(data.map(embedImages));
  if (!data || typeof data !== 'object' || !('imageLocalPath' in data)) return data;
  const image = data as Extract<ImageData, { imageLocalPath: string }>;
  const mime = IMAGE_TYPES[path.extname(image.imageLocalPath).toLowerCase()];
  if (!mime) throw new Error('Unsupported source image format');
  const bytes = await readFile(image.imageLocalPath);
  return { ...image, imageDataUrl: 'data:' + mime + ';base64,' + bytes.toString('base64') };
}

async function embedPhotoSelection(selection: ImageSelectionData) {
  const photos = await Promise.all(selection.photos.map(photo => embedImages(photo).catch(() => undefined)));
  const available = photos.filter(Boolean);
  const fit = selection.photos.length > 1 && available.length === 1 ? 'contain' : selection.fit;
  return { photos: available, fit };
}

function assertRendererRunning(): void {
  if (shuttingDown) throw new Error('Renderer is shutting down');
}

async function getBrowser(): Promise<Browser> {
  assertRendererRunning();
  if (browser?.isConnected()) return browser;
  if (!launch) {
    if (browser) console.warn('Render browser disconnected. Starting a replacement.');
    launch = chromium.launch({ headless: true }).then(connected => {
      browser = connected;
      return connected;
    }).finally(() => { launch = undefined; });
  }
  return launch;
}

export function initializePlaywright(): Promise<Browser> {
  shuttingDown = false;
  return getBrowser();
}

export async function shutdownPlaywright(): Promise<void> {
  shuttingDown = true;
  await launch?.catch(() => undefined);
  await browser?.close();
  browser = undefined;
}

interface RenderScreenResult {
  imageBuffer: Buffer;
  renderedHubSlots: string[];
}

export async function renderScreen(templateId: string, model: RenderModel): Promise<RenderScreenResult> {
  assertRendererRunning();
  const template = getTemplatePlugin(templateId);
  if (!template?.enabled) throw new Error('Template is missing or disabled');

  const templateFile = path.join(template.path, templateId + '.html');
  const html = await readFile(templateFile, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return readFile(path.join(template.path, 'index.html'), 'utf8');
  });
  const isHub = template.isBuiltIn && templateId === 'hub';
  const isFullFrame = template.isBuiltIn && templateId === 'full_frame';
  const supportsPhotoSelection = isHub || isFullFrame;
  const imageSlot = model.sourceDataBySlot.image;
  const matchFullFrameGroup = isFullFrame && model.templateSettings.photoLayout === 'match_screen' &&
    !!imageSlot && 'photos' in imageSlot;
  const sourceDataBySlot = Object.fromEntries(await Promise.all(
    Object.entries(model.sourceDataBySlot).map(async ([slot, data]) => {
      try {
        if (supportsPhotoSelection && slot === 'image' && data && !Array.isArray(data) && 'photos' in data) {
          return [slot, await embedPhotoSelection(data)];
        }
        return [slot, await embedImages(data)];
      } catch (error) {
        if (isHub && slot === 'image') return [slot, undefined];
        throw error;
      }
    }),
  ));
  const app = getSettings();
  const locale = resolveAppLocale(app);
  const font = (await discoverFonts()).find(candidate => candidate.name === model.fontFamily);
  const fontBase64 = font ? (await readFile(font.path)).toString('base64') : null;
  const { width, height } = model.screen;
  const activeBrowser = await getBrowser();
  const page = await activeBrowser.newPage({
    viewport: { width, height }, locale, timezoneId: resolveAppTimezone(app),
  });
  const pageErrors: Error[] = [];
  page.on('pageerror', error => pageErrors.push(error));

  try {
    const data = { ...model, sourceDataBySlot, locale };
    await page.addInitScript(renderModel => {
      Object.assign(window, {
        __INKSTACK_MODEL__: renderModel,
        __INKSTACK_DATA__: renderModel.sourceDataBySlot,
        __INKSTACK_SETTINGS__: renderModel.templateSettings,
      });
    }, data);

    const url = 'http://inkstack-render.invalid/';
    await page.route(url, route => route.fulfill({
      status: 200,
      contentType: 'text/html',
      headers: { 'Content-Security-Policy': "font-src data: blob:" },
      body: html,
    }));
    await page.goto(url, { waitUntil: template.isBuiltIn ? 'load' : 'networkidle', timeout: 15_000 });

    await page.addStyleTag({ content: '* { box-sizing: border-box; } html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; font-family: var(--font-family); }' });
    const renderedHubSlots = await page.evaluate(async ({ baseFont, fontFamily, fontBase64, fontWeight, isHub, matchFullFrameGroup }) => {
      const style = document.documentElement.style;
      if (fontBase64) {
        const font = new FontFace('Inkstack Custom Font', 'url(data:application/octet-stream;base64,' + fontBase64 + ')',
          { weight: fontWeight });
        document.fonts.add(await font.load());
      }
      style.setProperty('--font-family', fontBase64 ? '"Inkstack Custom Font", sans-serif' : fontFamily);
      style.setProperty('--font-heading', Math.round(baseFont * 1.8) + 'px');
      style.setProperty('--font-subheading', Math.round(baseFont * 1.35) + 'px');
      style.setProperty('--font-body', baseFont + 'px');
      style.setProperty('--font-small', Math.round(baseFont * 0.85) + 'px');
      style.setProperty('--font-tiny', Math.round(baseFont * 0.72) + 'px');
      await document.fonts.ready;
      await Promise.all(Array.from(document.images, async image => {
        try {
          await image.decode();
        } catch (error) {
          if (!matchFullFrameGroup && (!isHub || image.dataset.hubSlot !== 'image')) throw error;
          image.remove();
        }
      }));
      window.dispatchEvent(new Event('inkstack:layout-ready'));
      return isHub ? Array.from(document.querySelectorAll<HTMLElement>('[data-hub-slot]'), item => item.dataset.hubSlot!) : [];
    }, {
      baseFont: model.baseBodyFontPx, fontFamily: model.fontFamily, fontBase64, fontWeight: font?.weight, isHub, matchFullFrameGroup,
    });

    if (pageErrors.length) {
      const cause = pageErrors[0];
      const noMatch = 'No photos match this screen orientation';
      const missingMatch = matchFullFrameGroup && (cause.message === noMatch || cause.message === 'No displayable image');
      throw new Error(missingMatch ? noMatch : 'Template failed to render', { cause });
    }
    const imageBuffer = await page.screenshot({ type: 'png', animations: 'disabled', timeout: 15_000 });
    return { imageBuffer, renderedHubSlots };
  } finally {
    await page.close();
  }
}

export function isPlaywrightAvailable(): boolean {
  return browser?.isConnected() ?? false;
}
