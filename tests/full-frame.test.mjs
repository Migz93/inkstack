import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { PNG } from 'pngjs';

function coloredPng(width, height, color) {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) png.data.set([...color, 255], i);
  return PNG.sync.write(png);
}

const asDataUrl = png => 'data:image/png;base64,' + png.toString('base64');

test('Full Frame handles Smart fallback and strict Match screen orientation', async t => {
  process.env.APP_DIR = process.cwd();
  const config = await mkdtemp(path.join(tmpdir(), 'inkstack-full-frame-'));
  process.env.CONFIG_DIR = config;
  const { initializeDatabase, runMigrations, closeDatabase } = await import('../dist/db/db.js');
  const { registerTemplatePlugin } = await import('../dist/plugins/registry.js');
  const { renderScreen, shutdownPlaywright } = await import('../dist/render/playwright.js');
  const { ensureDirectories } = await import('../dist/storage/paths.js');
  t.after(async () => {
    try {
      await shutdownPlaywright();
    } finally {
      closeDatabase();
      await rm(config, { recursive: true, force: true });
    }
  });
  await ensureDirectories();
  initializeDatabase();
  runMigrations();

  const templatePath = path.join(process.cwd(), 'src/templates/full_frame');
  const manifest = JSON.parse(await readFile(path.join(templatePath, 'manifest.json'), 'utf8'));
  registerTemplatePlugin({ id: 'full_frame', type: 'template', path: templatePath, manifest, enabled: true, isBuiltIn: true });
  const device = {};
  const screen = { width: 40, height: 60 };
  const landscapePhoto = { imageDataUrl: asDataUrl(coloredPng(60, 40, [255, 0, 0])) };
  const brokenPhoto = { imageDataUrl: 'data:image/png;base64,AA==' };
  const renderSmart = image => renderScreen('full_frame', {
    device, screen, fontFamily: 'sans-serif', baseBodyFontPx: 16,
    templateSettings: { photoLayout: 'smart' },
    sourceDataBySlot: { image },
  });
  const smartFrame = await renderSmart({ photos: [landscapePhoto], fit: 'contain' });
  const smartPixels = PNG.sync.read(smartFrame.imageBuffer);
  const smartCentre = (Math.floor(smartPixels.height / 2) * smartPixels.width + Math.floor(smartPixels.width / 2)) * 4;
  assert.deepEqual([...smartPixels.data.subarray(0, 3)], [255, 255, 255], 'Smart keeps the margins around a lone off-orientation photo');
  assert.deepEqual([...smartPixels.data.subarray(smartCentre, smartCentre + 3)], [255, 0, 0], 'Smart displays the selected photo');
  assert.deepEqual((await renderSmart(landscapePhoto)).imageBuffer, smartFrame.imageBuffer,
    'Smart contains a lone off-orientation image without a provider hint');
  const narrowPortrait = { imageDataUrl: asDataUrl(coloredPng(20, 60, [0, 255, 0])) };
  const singlePortrait = PNG.sync.read((await renderSmart(narrowPortrait)).imageBuffer);
  assert.deepEqual([...singlePortrait.data.subarray(0, 3)], [0, 255, 0], 'a single matching photo fills the screen');
  const survivingFrame = await renderSmart({ photos: [brokenPhoto, narrowPortrait] });
  const survivorPixels = PNG.sync.read(survivingFrame.imageBuffer);
  assert.deepEqual([...survivorPixels.data.subarray(0, 3)], [255, 255, 255], 'Smart contains the surviving portrait after a failed pair');
  assert.deepEqual([...survivorPixels.data.subarray(smartCentre, smartCentre + 3)], [0, 255, 0]);
  await assert.rejects(renderSmart({ photos: [brokenPhoto] }), error => error.cause?.message === 'No displayable image');
  const matchFrame = (image, dimensions = screen) => renderScreen('full_frame', {
    device, screen: dimensions, fontFamily: 'sans-serif', baseBodyFontPx: 16,
    templateSettings: { photoLayout: 'match_screen' }, sourceDataBySlot: { image } });
  const portraitPhoto = { imageDataUrl: asDataUrl(coloredPng(40, 60, [0, 255, 0])) };
  const matchedFrame = await matchFrame({ photos: [landscapePhoto, portraitPhoto] });
  const matchedPixels = PNG.sync.read(matchedFrame.imageBuffer);
  assert.deepEqual([...matchedPixels.data.subarray(0, 3)], [0, 255, 0], 'Match screen picks one matching photo from a provider pair');
  for (const image of [landscapePhoto, { photos: [landscapePhoto] }]) {
    await assert.rejects(matchFrame(image), /No photos match this screen orientation/);
  }
  assert.deepEqual((await matchFrame(portraitPhoto)).imageBuffer, matchedFrame.imageBuffer);
  const squarePhoto = { imageDataUrl: asDataUrl(coloredPng(40, 40, [0, 0, 255])) };
  const squareFrame = await matchFrame({ photos: [brokenPhoto, squarePhoto] },
    { ...screen, width: 40, height: 40 });
  assert.deepEqual([...PNG.sync.read(squareFrame.imageBuffer).data.subarray(0, 3)], [0, 0, 255],
    'Match screen skips an unreadable image before a valid square photo');
});
