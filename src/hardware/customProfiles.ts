import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

export const firmwareFiles = [
  { name: 'bootloader.bin', address: 0x0 },
  { name: 'partitions.bin', address: 0x8000 },
  { name: 'boot-app.bin', address: 0xe000 },
  { name: 'application.bin', address: 0x10000 },
];

const profileId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/);
const label = z.string().trim().min(1).max(120);
const profileSchema = z.strictObject({
  version: z.literal(1),
  board: z.strictObject({
    id: profileId,
    name: label,
    target: z.enum(['xiao-esp32-s3-plus', 'esp32-s3']),
    psram: z.enum(['opi', 'qspi', 'disabled']),
  }),
  screen: z.strictObject({
    id: profileId,
    name: label,
    width: z.number().int().min(1).max(1600),
    height: z.number().int().min(1).max(1600),
    connector: label,
  }),
  pins: z.record(z.string().regex(/^[A-Z][A-Z0-9_]{0,23}$/), z.number().int().min(0).max(48)).default({}),
  driver: z.enum(['seeed-spectra6', 'source']),
}).superRefine((profile, context) => {
  if (profile.board.target === 'xiao-esp32-s3-plus' && profile.board.psram === 'qspi') {
    context.addIssue({ code: 'custom', path: ['board', 'psram'], message: 'XIAO ESP32-S3 Plus uses OPI PSRAM' });
  }
  if (Object.keys(profile.pins).length > 24) {
    context.addIssue({ code: 'custom', path: ['pins'], message: 'Use at most 24 named pins' });
  }
  if (profile.driver === 'seeed-spectra6' && (profile.board.id !== 'seeed-ee04' ||
      profile.board.target !== 'xiao-esp32-s3-plus' || profile.board.psram !== 'opi' ||
      profile.screen.width !== 800 || profile.screen.height !== 480 || Object.keys(profile.pins).length !== 0)) {
    context.addIssue({ code: 'custom', path: ['driver'], message: 'The built-in driver uses the EE04 wiring and 800 × 480 Spectra 6 panel' });
  }
});

export type CustomManifest = z.infer<typeof profileSchema>;
export interface CustomProfile {
  name: string;
  manifest: CustomManifest;
  source: Buffer | null;
  version: string;
}

// Change this when the shared firmware, its tools or the driver interface changes.
const firmwareBuildVersion = 'inkstack-esp32s3-sleep-v1';
const firmwareMaxBytes = 4 * 1024 * 1024;

function boundedFile(location: string, limit: number): Buffer {
  const fd = openSync(location, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size < 1 || info.size > limit) throw new Error('Invalid package file');
    const bytes = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < bytes.length) {
      const read = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!read) throw new Error('Package file changed while being read');
      offset += read;
    }
    if (fstatSync(fd).size !== info.size) throw new Error('Package file changed while being read');
    return bytes;
  } finally {
    closeSync(fd);
  }
}

export function loadCustomProfiles(root: string, invalid?: (name: string, error: unknown) => void): CustomProfile[] {
  let names: string[];
  try { names = readdirSync(root).sort(); }
  catch { return []; }
  const profiles: CustomProfile[] = [];
  for (const name of names) {
    if (!profileId.safeParse(name).success) continue;
    const directory = path.join(root, name);
    try {
      if (!lstatSync(directory).isDirectory()) continue;
      const manifest = profileSchema.parse(JSON.parse(boundedFile(path.join(directory, 'profile.json'), 16 * 1024).toString('utf8')));
      const source = manifest.driver === 'source' ? boundedFile(path.join(directory, 'driver.cpp'), 128 * 1024) : null;
      const hash = createHash('sha256').update(firmwareBuildVersion).update(JSON.stringify(manifest)).update('\0');
      if (source) hash.update(source);
      profiles.push({ name, manifest, source, version: hash.digest('hex') });
    } catch (error) {
      invalid?.(name, error);
    }
  }
  return profiles;
}

export function customBuildPath(root: string, profile: CustomProfile) {
  return path.join(root, profile.name, profile.version);
}

export function hasBuiltFirmware(root: string, profile: CustomProfile): boolean {
  const directory = customBuildPath(root, profile);
  try {
    if (!lstatSync(path.dirname(directory)).isDirectory() || !lstatSync(directory).isDirectory()) return false;
    return firmwareFiles.every(({ name }) => {
      const file = lstatSync(path.join(directory, name));
      return file.isFile() && file.size > 0 && file.size <= firmwareMaxBytes;
    });
  } catch {
    return false;
  }
}

export function customFirmwareFile(root: string, profile: CustomProfile, name: string): Buffer {
  const directory = customBuildPath(root, profile);
  if (realpathSync(directory) !== path.join(realpathSync(root), profile.name, profile.version)) {
    throw new Error('Invalid firmware build path');
  }
  return boundedFile(path.join(directory, name), firmwareMaxBytes);
}
