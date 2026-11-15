// Folder Image Source Provider
// Returns normalized ImageData

import { readdir } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.bmp'];

// In-memory cursor storage (per instance)
const cursors = new Map();

export async function fetchData(config, instanceName, instanceId) {
  const { path: folderPath, rotationMode = 'random' } = config;

  if (!existsSync(folderPath)) {
    throw new Error(`Folder not found: ${folderPath}`);
  }

  // Recursively find all images
  const images = await findImages(folderPath);

  if (images.length === 0) {
    throw new Error(`No images found in folder: ${folderPath}`);
  }

  // Sort alphabetically for deterministic ordering
  images.sort((a, b) => a.localeCompare(b));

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
