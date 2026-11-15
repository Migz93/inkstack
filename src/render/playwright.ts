import { chromium, Browser } from 'playwright';
import type { RenderModel } from '../types.js';
import { getTemplatePlugin } from '../plugins/registry.js';
import path from 'path';
import { readFile } from 'fs/promises';
import { existsSync } from 'fs';

let browser: Browser | null = null;

/**
 * Convert image file path to base64 data URL for embedding in HTML
 */
async function imagePathToDataUrl(imagePath: string): Promise<string> {
  if (!existsSync(imagePath)) {
    throw new Error(`Image file not found: ${imagePath}`);
  }

  const imageBuffer = await readFile(imagePath);
  const base64 = imageBuffer.toString('base64');

  // Determine MIME type from file extension
  const ext = path.extname(imagePath).toLowerCase();
  let mimeType = 'image/png';

  if (ext === '.jpg' || ext === '.jpeg') {
    mimeType = 'image/jpeg';
  } else if (ext === '.webp') {
    mimeType = 'image/webp';
  } else if (ext === '.gif') {
    mimeType = 'image/gif';
  }

  return `data:${mimeType};base64,${base64}`;
}

/**
 * Process source data to convert image paths to data URLs
 */
async function processImageData(sourceDataBySlot: Record<string, any>): Promise<Record<string, any>> {
  const processed: Record<string, any> = {};

  for (const [slotId, data] of Object.entries(sourceDataBySlot)) {
    if (!data) {
      processed[slotId] = data;
      continue;
    }

    // Check if this is image data with imageLocalPath
    if (typeof data === 'object' && 'imageLocalPath' in data && data.imageLocalPath) {
      try {
        const dataUrl = await imagePathToDataUrl(data.imageLocalPath);
        processed[slotId] = {
          ...data,
          imageDataUrl: dataUrl,
        };
      } catch (err) {
        console.error(`Failed to convert image to data URL: ${err}`);
        processed[slotId] = data;
      }
    } else {
      processed[slotId] = data;
    }
  }

  return processed;
}

export async function initializePlaywright(): Promise<void> {
  if (browser) return;

  browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  console.log('🎭 Playwright browser initialized');
}

export async function shutdownPlaywright(): Promise<void> {
  if (browser) {
    await browser.close();
    browser = null;
    console.log('🎭 Playwright browser closed');
  }
}

export async function renderScreen(templateId: string, model: RenderModel): Promise<Buffer> {
  if (!browser) {
    throw new Error('Playwright not initialized');
  }

  const templatePlugin = getTemplatePlugin(templateId);
  if (!templatePlugin || !templatePlugin.enabled) {
    throw new Error(`Template not found or not enabled: ${templateId}`);
  }

  const { width, height } = model.screen;
  const page = await browser.newPage();

  try {
    // Set viewport to screen dimensions
    await page.setViewportSize({ width, height });

    // Load template HTML - try <id>.html first, then index.html
    let htmlPath = path.join(templatePlugin.path, `${templateId}.html`);
    let htmlContent: string;

    if (!existsSync(htmlPath)) {
      htmlPath = path.join(templatePlugin.path, 'index.html');
    }

    if (existsSync(htmlPath)) {
      htmlContent = await readFile(htmlPath, 'utf-8');
    } else {
      // Generate basic HTML if no template HTML exists
      htmlContent = generateBasicHtml(templateId, model);
    }

    // Process image data to convert file paths to base64 data URLs
    const processedSourceData = await processImageData(model.sourceDataBySlot);

    // Create modified model with processed image data
    const processedModel = {
      ...model,
      sourceDataBySlot: processedSourceData,
    };

    // Calculate semantic font sizes from baseBodyFontPx
    const baseFont = model.baseBodyFontPx;
    const fontHeading = Math.round(baseFont * 1.8);
    const fontSubheading = Math.round(baseFont * 1.35);
    const fontBody = baseFont;
    const fontSmall = Math.round(baseFont * 0.85);
    const fontTiny = Math.round(baseFont * 0.72);

    // Inject render model as global variable
    const injectedHtml = htmlContent.replace(
      '</head>',
      `<script>
        window.__INKSTACK_MODEL__ = ${JSON.stringify(processedModel)};
        window.__INKSTACK_DATA__ = ${JSON.stringify(processedSourceData)};
        window.__INKSTACK_SETTINGS__ = ${JSON.stringify(model.templateSettings)};
      </script>
      <style>
        :root {
          --font-family: '${model.fontFamily}', sans-serif;
          --font-heading: ${fontHeading}px;
          --font-subheading: ${fontSubheading}px;
          --font-body: ${fontBody}px;
          --font-small: ${fontSmall}px;
          --font-tiny: ${fontTiny}px;
        }
        * {
          box-sizing: border-box;
        }
        html, body {
          margin: 0;
          padding: 0;
          width: ${width}px;
          height: ${height}px;
          overflow: hidden;
          font-family: var(--font-family);
        }
      </style>
      </head>`
    );

    // Set content and wait for rendering
    await page.setContent(injectedHtml, { waitUntil: 'networkidle' });

    // Give templates a moment to render dynamic content
    await page.waitForTimeout(500);

    // Take screenshot
    const screenshot = await page.screenshot({
      type: 'png',
      fullPage: false,
    });

    return screenshot;
  } finally {
    await page.close();
  }
}

function generateBasicHtml(templateId: string, _model: RenderModel): string {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>${templateId}</title>
</head>
<body>
  <div id="root" style="width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; background: white; color: black;">
    <div style="text-align: center;">
      <h1 style="font-size: calc(24px * var(--ui-scale, 1));">Template: ${templateId}</h1>
      <p style="font-size: calc(14px * var(--ui-scale, 1));">No index.html found for this template</p>
    </div>
  </div>
</body>
</html>`;
}

export async function isPlaywrightAvailable(): Promise<boolean> {
  try {
    if (!browser) {
      await initializePlaywright();
    }
    return browser !== null;
  } catch {
    return false;
  }
}
