import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, linkSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CONFIG_DIR } from './paths.js';

const keyPath = path.join(CONFIG_DIR, '.smb-credentials-key');
let cachedKey: Buffer | undefined;

function readKey(): Buffer {
  const fd = openSync(keyPath, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || (info.mode & 0o777) !== 0o600 || info.uid !== process.getuid?.()) {
      throw new Error('SMB credentials key must be a private file owned by Inkstack');
    }
    const key = readFileSync(fd);
    if (key.length !== 32) throw new Error('SMB credentials key is invalid');
    return key;
  } finally {
    closeSync(fd);
  }
}

function getKey(create = false): Buffer {
  if (cachedKey) return cachedKey;
  try {
    return cachedKey = readKey();
  } catch (error) {
    if (!create || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  const temporary = keyPath + '.' + randomBytes(8).toString('hex');
  const fd = openSync(temporary, 'wx', 0o600);
  try {
    writeFileSync(fd, randomBytes(32));
    fsyncSync(fd);
    try {
      linkSync(temporary, keyPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const directory = openSync(CONFIG_DIR, constants.O_RDONLY | constants.O_DIRECTORY);
    try {
      fsyncSync(directory);
    } finally {
      closeSync(directory);
    }
  } finally {
    closeSync(fd);
    unlinkSync(temporary);
  }
  return cachedKey = readKey();
}

export class SmbKeyError extends Error {}

export function sealSmbConfig(config: Record<string, unknown>, sourceId: string, createKey: boolean): Record<string, unknown> {
  if (typeof config.password !== 'string') return config;
  let key: Buffer;
  try {
    key = getKey(createKey);
  } catch {
    throw new SmbKeyError('Could not save the SMB password. Restore the private SMB credentials key and retry.');
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(sourceId));
  const encrypted = Buffer.concat([cipher.update(config.password, 'utf8'), cipher.final()]);
  return { ...config, password: {
    version: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: encrypted.toString('base64'),
  } };
}

export function openSmbConfig(config: Record<string, unknown>, sourceId: string): Record<string, unknown> {
  const value = config.password;
  if (value === undefined) return config;
  if (typeof value === 'string') {
    throw new Error('The saved SMB password uses an old format. See the Inkstack deployment guide to restore this backup.');
  }
  try {
    const secret = value as { version: number; iv: string; tag: string; data: string };
    if (secret.version !== 1) throw new Error('Unknown SMB credential format');
    const decipher = createDecipheriv('aes-256-gcm', getKey(), Buffer.from(secret.iv, 'base64'), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(sourceId));
    decipher.setAuthTag(Buffer.from(secret.tag, 'base64'));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(secret.data, 'base64')), decipher.final()]);
    return { ...config, password: decrypted.toString('utf8') };
  } catch {
    throw new Error('Could not open the saved SMB password. Check the credentials key or enter the password again.');
  }
}
