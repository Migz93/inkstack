import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { BUNDLED_FONTS_DIR, FONTS_DIR } from './paths.js';

const EXTENSIONS = new Set(['.ttf', '.otf', '.woff', '.woff2']);
const BUNDLED_FONT_WEIGHTS = {
  'Atkinson Hyperlegible Next': '200 800',
  'Barlow Condensed': '400',
  Bitter: '100 900',
};

interface LocalFont {
  name: string;
  path: string;
  weight?: string;
}

export async function discoverFonts(): Promise<LocalFont[]> {
  const [installed, bundled] = await Promise.all([
    readdir(FONTS_DIR, { withFileTypes: true }),
    readdir(BUNDLED_FONTS_DIR, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    }),
  ]);
  const fonts = new Map<string, LocalFont>();
  for (const entry of installed.sort((a, b) => a.name.localeCompare(b.name))) {
    const extension = path.extname(entry.name);
    if (entry.isFile() && EXTENSIONS.has(extension.toLowerCase())) {
      const name = path.basename(entry.name, extension);
      if (!fonts.has(name)) fonts.set(name, { name, path: path.join(FONTS_DIR, entry.name) });
    }
  }
  const bundledFiles = new Set(bundled.filter(entry => entry.isFile()).map(entry => entry.name));
  for (const [name, weight] of Object.entries(BUNDLED_FONT_WEIGHTS)) {
    const file = name + '.ttf';
    if (!fonts.has(name) && bundledFiles.has(file)) {
      fonts.set(name, { name, path: path.join(BUNDLED_FONTS_DIR, file), weight });
    }
  }
  return [...fonts.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function getFontFamilies(): Promise<string[]> {
  return [...new Set(['sans-serif', ...(await discoverFonts()).map(font => font.name), 'monospace'])];
}
