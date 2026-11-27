/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

import { chromium, type Browser } from 'playwright';
import type { ImageData, RenderModel } from '../types.js';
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

async function embedImages(data: unknown): Promise<unknown> {
  if (Array.isArray(data)) return Promise.all(data.map(embedImages));
  if (!data || typeof data !== 'object' || !('imageLocalPath' in data)) return data;
  const image = data as ImageData;
  const mime = IMAGE_TYPES[path.extname(image.imageLocalPath).toLowerCase()];
  if (!mime) throw new Error('Unsupported source image format');
  const bytes = await readFile(image.imageLocalPath);
  return { ...image, imageDataUrl: 'data:' + mime + ';base64,' + bytes.toString('base64') };
}

export async function initializePlaywright(): Promise<void> {
  if (!browser?.isConnected()) browser = await chromium.launch({ headless: true });
}

export async function shutdownPlaywright(): Promise<void> {
  await browser?.close();
  browser = undefined;
}

export async function renderScreen(templateId: string, model: RenderModel): Promise<Buffer> {
  if (!browser?.isConnected()) throw new Error('Renderer is unavailable');
  const template = getTemplatePlugin(templateId);
  if (!template?.enabled) throw new Error('Template is missing or disabled');

  const templateFile = path.join(template.path, templateId + '.html');
  const html = await readFile(templateFile, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return readFile(path.join(template.path, 'index.html'), 'utf8');
  });
  const sourceDataBySlot = Object.fromEntries(await Promise.all(
    Object.entries(model.sourceDataBySlot).map(async ([slot, data]) => [slot, await embedImages(data)]),
  ));
  const app = getSettings();
  const locale = resolveAppLocale(app);
  const font = (await discoverFonts()).find(candidate => candidate.name === model.fontFamily);
  const fontBase64 = font ? (await readFile(font.path)).toString('base64') : null;
  const { width, height } = model.screen;
  const page = await browser.newPage({ viewport: { width, height }, locale, timezoneId: resolveAppTimezone(app) });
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
    await page.route(url, route => route.fulfill({ status: 200, contentType: 'text/html', body: html }));
    await page.goto(url, { waitUntil: template.isBuiltIn ? 'load' : 'networkidle', timeout: 15_000 });

    await page.addStyleTag({ content: '* { box-sizing: border-box; } html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; font-family: var(--font-family); }' });
    await page.evaluate(async ({ baseFont, fontFamily, fontBase64 }) => {
      const style = document.documentElement.style;
      if (fontBase64) {
        const font = new FontFace('Inkstack Custom Font', 'url(data:application/octet-stream;base64,' + fontBase64 + ')');
        document.fonts.add(await font.load());
      }
      style.setProperty('--font-family', fontBase64 ? '"Inkstack Custom Font", sans-serif' : fontFamily);
      style.setProperty('--font-heading', Math.round(baseFont * 1.8) + 'px');
      style.setProperty('--font-subheading', Math.round(baseFont * 1.35) + 'px');
      style.setProperty('--font-body', baseFont + 'px');
      style.setProperty('--font-small', Math.round(baseFont * 0.85) + 'px');
      style.setProperty('--font-tiny', Math.round(baseFont * 0.72) + 'px');
      await document.fonts.ready;
      await Promise.all(Array.from(document.images, image => image.decode()));
      window.dispatchEvent(new Event('inkstack:layout-ready'));
    }, { baseFont: model.baseBodyFontPx, fontFamily: model.fontFamily, fontBase64 });

    if (pageErrors.length) throw new Error('Template failed to render', { cause: pageErrors[0] });
    return await page.screenshot({ type: 'png', animations: 'disabled', timeout: 15_000 });
  } finally {
    await page.close();
  }
}

export function isPlaywrightAvailable(): boolean {
  return browser?.isConnected() ?? false;
}
