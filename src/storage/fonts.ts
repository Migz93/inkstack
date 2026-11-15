import { readdir, stat, lstat } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import { FONTS_DIR } from './paths.js';

const ALLOWED_EXTENSIONS = ['.ttf', '.otf', '.woff', '.woff2'];

export interface FontInfo {
  name: string;
  path: string;
  extension: string;
}

export async function discoverFonts(): Promise<FontInfo[]> {
  const fonts: FontInfo[] = [];

  // Always include Inter as default (shipped with app)
  fonts.push({
    name: 'Inter',
    path: 'Inter', // Special marker for built-in
    extension: '.ttf',
  });

  if (!existsSync(FONTS_DIR)) {
    return fonts;
  }

  const entries = await readdir(FONTS_DIR);

  for (const entry of entries) {
    const fullPath = path.join(FONTS_DIR, entry);

    // Skip symlinks for security
    const lstats = await lstat(fullPath);
    if (lstats.isSymbolicLink()) {
      continue;
    }

    const stats = await stat(fullPath);
    if (!stats.isFile()) {
      continue;
    }

    const ext = path.extname(entry).toLowerCase();
    if (!ALLOWED_EXTENSIONS.includes(ext)) {
      continue;
    }

    // Use filename without extension as font name
    const fontName = path.basename(entry, ext);

    fonts.push({
      name: fontName,
      path: fullPath,
      extension: ext,
    });
  }

  return fonts;
}

export async function getFontFamilies(): Promise<string[]> {
  const fonts = await discoverFonts();
  return fonts.map(f => f.name);
}
