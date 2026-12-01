// URL Image Source Provider
// Returns normalized ImageData

import { rename, rm, writeFile, mkdir } from 'fs/promises';
import path from 'path';
import crypto from 'crypto';

const CACHE_DIR = process.env.CONFIG_DIR ? `${process.env.CONFIG_DIR}/cache` : '/config/cache';
const VALID_CONTENT_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const MAX_IMAGE_BYTES = 32 * 1024 * 1024;

export async function fetchData(config, instanceName) {
  const { url } = config;

  await mkdir(CACHE_DIR, { recursive: true });

  const response = await fetch(url, {
    headers: { 'User-Agent': 'InkStack/1.0' },
    signal: AbortSignal.timeout(30000),
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch image: ${response.status}`);
  }

  const contentType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() ?? '';

  if (!VALID_CONTENT_TYPES.includes(contentType)) {
    await response.body?.cancel();
    throw new Error('The URL did not return a supported image type');
  }
  if (Number(response.headers.get('content-length')) > MAX_IMAGE_BYTES) {
    await response.body?.cancel();
    throw new Error('The image exceeds 32 MiB');
  }

  const chunks = [];
  let received = 0;
  for await (const chunk of response.body ?? []) {
    received += chunk.byteLength;
    if (received > MAX_IMAGE_BYTES) throw new Error('The image exceeds 32 MiB');
    chunks.push(chunk);
  }
  const data = Buffer.concat(chunks, received);

  // Validate image signature
  if (!isValidImageSignature(data)) {
    throw new Error('Invalid image file signature');
  }

  // Generate cache filename from URL hash
  const urlHash = crypto.createHash('md5').update(url).digest('hex');
  const ext = getExtensionFromContentType(contentType);
  const cachePath = path.join(CACHE_DIR, `${urlHash}${ext}`);

  const temp = cachePath + '.' + crypto.randomUUID() + '.tmp';
  try {
    await writeFile(temp, data, { flag: 'wx' });
    await rename(temp, cachePath);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }

  return {
    imageLocalPath: cachePath,
    sourceName: instanceName,
  };
}

function isValidImageSignature(buffer) {
  if (buffer.length < 8) return false;

  // PNG: 89 50 4E 47
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47) {
    return true;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF) {
    return true;
  }

  // GIF: 47 49 46 38
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38) {
    return true;
  }

  // WebP: 52 49 46 46 ... 57 45 42 50
  if (buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46) {
    if (buffer.length >= 12 && buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50) {
      return true;
    }
  }

  return false;
}

function getExtensionFromContentType(contentType) {
  if (contentType.includes('png')) return '.png';
  if (contentType.includes('jpeg') || contentType.includes('jpg')) return '.jpg';
  if (contentType.includes('webp')) return '.webp';
  if (contentType.includes('gif')) return '.gif';
  return '.png';
}
