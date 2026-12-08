import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { imageSize } from 'image-size';
import { nextPhotoPath, photoOrientation, selectPhotoPaths } from '../photoSelection.js';

const CLIENT = fileURLToPath(new URL('./client.py', import.meta.url));
const PHOTO_TYPES = new Map([
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'], ['.bmp', 'image/bmp'],
]);
const MAX_PHOTO_BYTES = 32 * 1024 * 1024;
const HEADER_BYTES = 512 * 1024;
const ORIENTATION_CACHE_LIMIT = 4096;
const orientations = new Map();
const messages = {
  permission: 'SMB access was denied. Check the username, password and share permissions.',
  folder: 'Could not open the SMB folder. Check the server, share and subfolder.',
  file: 'Could not read a photo from the SMB share.',
  size: 'The SMB photo exceeds 32 MiB.',
  too_many: 'The SMB folder is too large to scan. Choose a narrower subfolder.',
  failed: 'The SMB request failed.',
};

function normalizeConfig(config) {
  const server = config.server?.trim();
  if (!server || server.length > 253 || !/^[a-z\d](?:[a-z\d.-]*[a-z\d.])?$/i.test(server) || server.includes('..')) {
    throw new Error('Enter an SMB server hostname or IPv4 address.');
  }
  const share = config.share?.trim();
  const folder = config.folder?.trim().replaceAll('\\', '/').split('/').filter(Boolean) ?? [];
  if (!share || [share, ...folder].some(part => part === '.' || part === '..' || /[/\\]/.test(part) || part.includes('\0'))) {
    throw new Error('Enter a share name and a subfolder inside it.');
  }
  const username = config.username?.trim();
  const password = config.password;
  const domain = config.domain?.trim();
  if (!username || !password || [username, password, domain].some(value => value?.includes('\0'))) {
    throw new Error('Enter a valid SMB username and password.');
  }
  return { server, share, folder, username, password, domain, extensions: [...PHOTO_TYPES.keys()] };
}

async function withShare(config, operation, signal) {
  signal?.throwIfAborted();
  const settings = normalizeConfig(config);
  const child = spawn('/usr/bin/python3', ['-I', CLIENT], { stdio: ['pipe', 'pipe', 'ignore'] });
  const reader = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const lines = reader[Symbol.asyncIterator]();
  const close = () => reader.close();
  child.on('error', close);
  child.stdin.on('error', close);
  const cancel = () => child.kill('SIGKILL');
  const deadline = setTimeout(cancel, 60_000);
  deadline.unref();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    child.stdin.write(JSON.stringify(settings) + '\n');
    const request = async (op, path, limit) => {
      if (child.stdin.destroyed) throw new Error('The SMB connection closed or timed out.');
      child.stdin.write(JSON.stringify({ op, path, limit }) + '\n');
      const line = await lines.next();
      if (line.done) throw new Error('The SMB connection closed or timed out.');
      let result;
      try {
        result = JSON.parse(line.value);
      } catch {
        throw new Error('The SMB client returned an invalid response.');
      }
      if (result.error) throw new Error(messages[result.error] ?? messages.failed, { cause: result.error });
      return result.value;
    };
    const location = JSON.stringify([settings.server.toLowerCase(), settings.share, settings.folder]);
    return await operation(request, location);
  } finally {
    signal?.removeEventListener('abort', cancel);
    clearTimeout(deadline);
    reader.close();
    child.stdin.destroy();
    child.kill();
  }
}

async function orientationOf(request, cacheKey, file) {
  try {
    const { size, stamp } = await request('stat', file);
    const signature = JSON.stringify([size, ...stamp]);
    const key = JSON.stringify([cacheKey, file]);
    const cached = orientations.get(key);
    if (cached?.signature === signature) return cached.orientation;
    let orientation;
    if (size <= MAX_PHOTO_BYTES) {
      const header = Buffer.from(await request('read', file, HEADER_BYTES), 'base64');
      try {
        orientation = photoOrientation(imageSize(header));
      } catch {
        if (header.length < size) {
          const bytes = Buffer.from(await request('read', file, MAX_PHOTO_BYTES + 1), 'base64');
          try {
            orientation = photoOrientation(imageSize(bytes));
          } catch {
            // A corrupt image has no usable orientation.
          }
        }
      }
    }
    orientations.set(key, { signature, orientation });
    if (orientations.size > ORIENTATION_CACHE_LIMIT) orientations.delete(orientations.keys().next().value);
    return orientation;
  } catch (error) {
    if (error.cause === 'file' || error.cause === 'size') return undefined;
    throw error;
  }
}

async function downloadPhoto(request, file, sourceName) {
  const bytes = await request('read', file, MAX_PHOTO_BYTES + 1);
  const mime = PHOTO_TYPES.get(extname(file).toLowerCase());
  return { sourceName, imageDataUrl: 'data:' + mime + ';base64,' + bytes };
}

async function listPhotos(request) {
  const photos = await request('list');
  if (!photos.length) throw new Error('No supported photos were found in the SMB folder.');
  return photos;
}

export async function listFolders(config) {
  return withShare(config, async request => (await request('folders')).sort((a, b) => a.localeCompare(b)));
}

export async function testConnection(config) {
  return withShare(config, async request => {
    await request('folders');
    try {
      return (await request('list')).length;
    } catch {
      // The current folder is accessible even if the full tree could not be scanned.
      return null;
    }
  });
}

export async function fetchData(config, instanceName, instanceId, signal) {
  return withShare(config, async (request, location) => {
    const paths = await listPhotos(request);
    const selected = nextPhotoPath(paths, config.rotationMode, JSON.stringify([instanceId || instanceName, location]));
    return downloadPhoto(request, selected, instanceName);
  }, signal);
}

export async function selectPhotos(config, instanceName, instanceId, selection, signal) {
  return withShare(config, async (request, location) => {
    const candidates = await listPhotos(request);
    const instanceKey = instanceId || instanceName;
    const { paths, fit } = await selectPhotoPaths(candidates, {
      location, rotationMode: config.rotationMode, selection, instanceKey,
      getOrientation: file => orientationOf(request, JSON.stringify([instanceKey, location]), file),
    });
    const photos = [];
    for (const file of paths) {
      try {
        photos.push(await downloadPhoto(request, file, instanceName));
      } catch (error) {
        if (error.cause !== 'file' && error.cause !== 'size') throw error;
      }
    }
    return paths.length === 2 && photos.length === 1 ? { photos, fit: 'contain' } : { photos, fit };
  }, signal);
}
