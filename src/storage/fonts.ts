import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { FONTS_DIR } from './paths.js';

const EXTENSIONS = new Set(['.ttf', '.otf', '.woff', '.woff2']);

export async function discoverFonts(): Promise<{ name: string; path: string }[]> {
  const entries = await readdir(FONTS_DIR, { withFileTypes: true });
  const fonts = new Map<string, string>();
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const extension = path.extname(entry.name);
    if (entry.isFile() && EXTENSIONS.has(extension.toLowerCase())) {
      const name = path.basename(entry.name, extension);
      if (!fonts.has(name)) fonts.set(name, path.join(FONTS_DIR, entry.name));
    }
  }
  return Array.from(fonts, ([name, path]) => ({ name, path }));
}

export async function getFontFamilies(): Promise<string[]> {
  return [...new Set(['sans-serif', 'serif', 'monospace', ...(await discoverFonts()).map(font => font.name)])];
}
