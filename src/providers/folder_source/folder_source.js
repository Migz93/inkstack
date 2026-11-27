// Folder Image Source Provider
// Returns normalized ImageData

import { readdir, stat } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import { imageSizeFromFile } from 'image-size/fromFile';

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.bmp'];

// In-memory cursor storage (per instance)
const cursors = new Map();
const photoCycles = new Map();
const orientations = new Map();
const ORIENTATION_CACHE_LIMIT = 4096;

export async function fetchData(config, instanceName, instanceId) {
  const { path: folderPath, rotationMode = 'random' } = config;

  const images = await listImages(folderPath);

  let selectedImage;

  if (rotationMode === 'random') {
    const randomIndex = Math.floor(Math.random() * images.length);
    selectedImage = images[randomIndex];
  } else {
    // alpha or alpha_reverse - use cursor
    const cursorKey = instanceId || instanceName;
    let cursor = cursors.get(cursorKey) || 0;

    if (rotationMode === 'alpha_reverse') {
      images.reverse();
    }

    // Wrap cursor if needed
    if (cursor >= images.length) {
      cursor = 0;
    }

    selectedImage = images[cursor];

    // Update cursor for next fetch
    cursors.set(cursorKey, cursor + 1);
  }

  return {
    imageLocalPath: selectedImage,
    sourceName: instanceName,
  };
}

async function listImages(folderPath) {
  if (!existsSync(folderPath)) throw new Error(`Folder not found: ${folderPath}`);
  const images = await findImages(folderPath);
  if (!images.length) throw new Error(`No images found in folder: ${folderPath}`);
  return images.sort((left, right) => left.localeCompare(right));
}

async function getOrientation(file) {
  try {
    const info = await stat(file, { bigint: true });
    const signature = `${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
    const cached = orientations.get(file);
    if (cached?.signature === signature) return cached.orientation;
    let orientation;
    try {
      const { width, height, orientation: exif } = await imageSizeFromFile(file);
      if (width > 0 && height > 0) {
        const order = exif >= 5 && exif <= 8 ? height - width : width - height;
        orientation = order === 0 ? 'square' : order > 0 ? 'landscape' : 'portrait';
      }
    } catch {
      // Skip unreadable or unsupported photos, and retry if the file changes.
    }
    orientations.set(file, { signature, orientation });
    if (orientations.size > ORIENTATION_CACHE_LIMIT) orientations.delete(orientations.keys().next().value);
    return orientation;
  } catch {
    return undefined;
  }
}

function randomize(images) {
  for (let index = images.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [images[index], images[other]] = [images[other], images[index]];
  }
}

async function findPhoto(paths, orientation, exclude) {
  for (const file of paths) {
    if (file === exclude) continue;
    const shape = await getOrientation(file);
    if (shape && (!orientation || shape === orientation)) return { file, shape };
  }
  return undefined;
}

function shownPhotos(config, selection, instanceKey) {
  if (config.rotationMode === 'random' || !config.rotationMode) return new Set();
  const key = JSON.stringify([instanceKey, selection.screenId]);
  const signature = JSON.stringify([config.path, config.rotationMode, selection.mode, selection.orientation]);
  const previous = photoCycles.get(key);
  if (previous?.signature === signature) return previous.shown;
  const shown = new Set();
  photoCycles.set(key, { signature, shown });
  return shown;
}

export async function selectPhotos(config, instanceName, instanceId, selection) {
  const images = await listImages(config.path);
  if (config.rotationMode === 'alpha_reverse') images.reverse();
  if (config.rotationMode === 'random' || !config.rotationMode) randomize(images);
  const shown = shownPhotos(config, selection, instanceId || instanceName);
  const remaining = images.filter(file => !shown.has(file));
  const previous = images.filter(file => shown.has(file));
  const required = selection.mode === 'match_screen' ? selection.orientation : undefined;
  let first = await findPhoto(remaining, required);
  if (!first && previous.length) {
    first = await findPhoto(previous, required);
    shown.clear();
  }
  if (!first) return { photos: [] };

  const photo = file => ({ imageLocalPath: file, sourceName: instanceName });
  const photos = [photo(first.file)];
  shown.add(first.file);
  if (selection.mode !== 'pair_opposite_photos' || first.shape === selection.orientation) return { photos };

  if (first.shape !== 'square' && selection.orientation !== 'square') {
    const second = await findPhoto(remaining, first.shape, first.file) ??
      await findPhoto(previous, first.shape, first.file);
    if (second) {
      shown.add(second.file);
      photos.push(photo(second.file));
      return { photos };
    }
  }
  return { photos, fit: 'contain' };
}

async function findImages(dir) {
  const images = [];
  const entries = await readdir(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      const subImages = await findImages(fullPath);
      images.push(...subImages);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (IMAGE_EXTENSIONS.includes(ext)) {
        images.push(fullPath);
      }
    }
  }

  return images;
}
