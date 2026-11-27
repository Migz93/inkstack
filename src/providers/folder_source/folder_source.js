// Folder Image Source Provider
// Returns normalized ImageData

import { readdir, stat } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import { imageSizeFromFile } from 'image-size/fromFile';
import { nextPhotoPath, photoOrientation, selectPhotoPaths } from '../photoSelection.js';

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.bmp'];

const orientations = new Map();
const ORIENTATION_CACHE_LIMIT = 4096;

export async function fetchData(config, instanceName, instanceId) {
  const { path: folderPath, rotationMode = 'random' } = config;

  const images = await listImages(folderPath);

  const selectedImage = nextPhotoPath(images, rotationMode, instanceId || instanceName);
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
      orientation = photoOrientation(await imageSizeFromFile(file));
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

export async function selectPhotos(config, instanceName, instanceId, selection) {
  const images = await listImages(config.path);
  const { paths, fit } = await selectPhotoPaths(images, {
    location: config.path, rotationMode: config.rotationMode, selection, instanceKey: instanceId || instanceName, getOrientation,
  });
  const photos = paths.map(imageLocalPath => ({ imageLocalPath, sourceName: instanceName }));
  return fit ? { photos, fit } : { photos };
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
