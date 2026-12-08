import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { getDb } from '../db/db.js';
import { getProviderManifest } from '../plugins/registry.js';
import type { Source } from '../types.js';
import { CONFIG_DIR } from './paths.js';

const KEY_SETTING = 'storage.sourceCredentialsKey';
const RESTORE_CREDENTIALS_KEY = 'The credentials key is missing or invalid. Restore a complete Inkstack database backup that contains the matching key.';
export const HARDWARE_SETUP_DEFAULTS_SETTING = 'hardware.setupDefaults';
const hardwareWifiScope = Buffer.from(JSON.stringify([HARDWARE_SETUP_DEFAULTS_SETTING, 'password']));
const CLEANUP_SETTING = 'storage.sourceCredentialsCleanup';
const legacyKeyPath = path.join(CONFIG_DIR, '.smb-credentials-key');

type SourceConfig = Pick<Source, 'id' | 'providerId' | 'config'>;
type Envelope = { version: 1 | 2; iv: string; tag: string; data: string };
type SourceRow = { id: string; provider_id: string; config_json: string };

export class SourceCredentialError extends Error {}
export class HardwareWifiCredentialError extends Error {}
export class AiCredentialError extends Error {}

export function secretFields(providerId: string): string[] {
  return getProviderManifest(providerId)?.fields.filter(field => field.type === 'secret').map(field => field.id) ?? [];
}

function isSmbPassword(source: SourceConfig, field: string): boolean {
  return source.providerId === 'smb_folder' && field === 'password';
}

function isEnvelope(value: unknown): value is Envelope {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<Envelope>;
  return (item.version === 1 || item.version === 2) && typeof item.iv === 'string' &&
    typeof item.tag === 'string' && typeof item.data === 'string';
}

function storedSources(): SourceConfig[] {
  const rows = getDb().prepare('SELECT id, provider_id, config_json FROM sources').all() as SourceRow[];
  return rows.map(row => ({ id: row.id, providerId: row.provider_id, config: JSON.parse(row.config_json) }));
}

function hasEncryptedCredentials(sources: SourceConfig[]): boolean {
  return sources.some(source => Object.values(source.config).some(isEnvelope) ||
    secretFields(source.providerId).some(field => Boolean(source.config[field]) && typeof source.config[field] === 'object'));
}

function readDatabaseKey(): Buffer | undefined {
  const row = getDb().prepare('SELECT value_json FROM settings WHERE key = ?').get(KEY_SETTING) as
    | { value_json: string }
    | undefined;
  if (!row) return;
  let key: unknown;
  try {
    key = JSON.parse(row.value_json);
  } catch {
    throw new SourceCredentialError(RESTORE_CREDENTIALS_KEY);
  }
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)) {
    throw new SourceCredentialError(RESTORE_CREDENTIALS_KEY);
  }
  return Buffer.from(key, 'hex');
}

function storeKey(key: Buffer): Buffer {
  getDb().prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)')
    .run(KEY_SETTING, JSON.stringify(key.toString('hex')));
  return key;
}

function ensureDatabaseKey(): Buffer {
  return getDb().transaction(() => {
    const existing = readDatabaseKey();
    if (existing) return existing;
    if (hasEncryptedCredentials(storedSources()) || hasEncryptedHardwareWifiPassword() || hasAiCredentials()) {
      throw new Error('Missing credentials key');
    }
    return storeKey(randomBytes(32));
  }).immediate();
}

function readLegacyKey(): Buffer {
  const fd = openSync(legacyKeyPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || (info.mode & 0o777) !== 0o600 || info.uid !== process.getuid?.() || info.size !== 32) {
      throw new Error('Invalid legacy SMB credentials key file');
    }
    const key = readFileSync(fd);
    if (key.length !== 32) throw new Error('Invalid legacy SMB credentials key size');
    return key;
  } finally {
    closeSync(fd);
  }
}

function associatedData(source: SourceConfig, field: string, version: Envelope['version']): Buffer {
  return Buffer.from(version === 1 ? source.id : JSON.stringify([source.id, source.providerId, field]));
}

function openEnvelope(value: Envelope, key: Buffer, scope: Buffer): string {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(value.iv, 'base64'), { authTagLength: 16 });
  decipher.setAAD(scope);
  decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(value.data, 'base64')), decipher.final()]).toString('utf8');
}

function sealEnvelope(value: string, key: Buffer, scope: Buffer, version: Envelope['version']): Envelope {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(scope);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return { version, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: encrypted.toString('base64') };
}

function decryptCredential(source: SourceConfig, field: string, value: unknown, key: Buffer): string {
  if (!isEnvelope(value) || (value.version === 1 && !isSmbPassword(source, field))) {
    throw new Error('Invalid source credential format');
  }
  return openEnvelope(value, key, associatedData(source, field, value.version));
}

function encryptCredential(source: SourceConfig, field: string, value: string, key: Buffer): Envelope {
  const version = isSmbPassword(source, field) ? 1 : 2;
  return sealEnvelope(value, key, associatedData(source, field, version), version);
}

function hasAiCredentials(): boolean {
  const db = getDb();
  const table = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'ai_connections'").get();
  return !!table && !!db.prepare('SELECT 1 FROM ai_connections LIMIT 1').get();
}

function aiCredentialScope(id: string) {
  return Buffer.from(JSON.stringify(['ai_connections', id, 'api_key']));
}

export function sealAiApiKey(id: string, apiKey: string) {
  try {
    return sealEnvelope(apiKey, ensureDatabaseKey(), aiCredentialScope(id), 2);
  } catch {
    throw new AiCredentialError('Could not save the AI API key. Restore the database with its credentials key and retry.');
  }
}

export function openAiApiKey(id: string, value: unknown) {
  try {
    const key = readDatabaseKey();
    if (!key || !isEnvelope(value) || value.version !== 2) throw new Error('Invalid AI credential');
    return openEnvelope(value, key, aiCredentialScope(id));
  } catch {
    throw new AiCredentialError('Could not open the saved AI API key.');
  }
}

function hasEncryptedHardwareWifiPassword(): boolean {
  const row = getDb().prepare('SELECT value_json FROM settings WHERE key = ?').get(HARDWARE_SETUP_DEFAULTS_SETTING) as
    | { value_json: string }
    | undefined;
  return !!row && Object.hasOwn(JSON.parse(row.value_json), 'password');
}

export function sealHardwareWifiPassword(password: string): Envelope {
  try {
    return sealEnvelope(password, ensureDatabaseKey(), hardwareWifiScope, 2);
  } catch {
    throw new HardwareWifiCredentialError('Could not save the Wi-Fi password. Restore the database with its credentials key and retry.');
  }
}

export function openHardwareWifiPassword(value: unknown): string {
  try {
    const key = readDatabaseKey();
    if (!key || !isEnvelope(value) || value.version !== 2) throw new Error('Invalid Wi-Fi credential');
    return openEnvelope(value, key, hardwareWifiScope);
  } catch {
    throw new HardwareWifiCredentialError('Could not open the saved Wi-Fi password. Restore the database with its credentials key.');
  }
}

export function sealSourceConfig(source: SourceConfig): Record<string, unknown> {
  const fields = secretFields(source.providerId).filter(field =>
    Object.hasOwn(source.config, field) && typeof source.config[field] === 'string');
  if (!fields.length) return source.config;
  let key: Buffer;
  try {
    key = ensureDatabaseKey();
  } catch {
    throw new SourceCredentialError('Could not save the source credential. Restore the database with its credentials key and retry.');
  }
  const credentialKey = key;
  const encrypted = Object.fromEntries(fields.map(field =>
    [field, encryptCredential(source, field, source.config[field] as string, credentialKey)]));
  return { ...source.config, ...encrypted };
}

export function openSourceCredential(source: SourceConfig, field: string): string | undefined {
  if (!Object.hasOwn(source.config, field)) return;
  const value = source.config[field];
  if (value === undefined) return;
  if (typeof value === 'string' && isSmbPassword(source, field)) {
    throw new SourceCredentialError('The saved SMB password uses an old format. See the Inkstack deployment guide to restore this backup.');
  }
  const key = readDatabaseKey();
  if (!key) throw new SourceCredentialError(RESTORE_CREDENTIALS_KEY);
  try {
    return decryptCredential(source, field, value, key);
  } catch {
    const label = isSmbPassword(source, field) ? 'SMB password' : 'source credential';
    throw new SourceCredentialError(
      'Could not open the saved ' + label + '. Re-enter it in Sources and generate again. ' +
      'If several saved credentials fail, restore a complete database backup with the matching key.',
    );
  }
}

export function openSourceConfig(source: SourceConfig): Record<string, unknown> {
  const fields = secretFields(source.providerId).filter(field =>
    Object.hasOwn(source.config, field) && source.config[field] !== undefined);
  const credentials = Object.fromEntries(fields.map(field => [field, openSourceCredential(source, field)]));
  return { ...source.config, ...credentials };
}

export function redactSourceConfig(source: SourceConfig): Record<string, unknown> {
  const secretNames = new Set(secretFields(source.providerId));
  return Object.fromEntries(Object.entries(source.config).filter(([field, value]) =>
    !secretNames.has(field) && !isEnvelope(value)));
}

function importLegacyKey(sources: SourceConfig[]): Buffer | undefined {
  const legacy = sources.filter(source => source.providerId === 'smb_folder' && isEnvelope(source.config.password));
  if (!legacy.length) return;
  try {
    const key = readLegacyKey();
    for (const source of legacy) decryptCredential(source, 'password', source.config.password, key);
    return storeKey(key);
  } catch {
    console.warn('Could not import the legacy SMB credentials key. Restore the original key file and restart Inkstack.');
  }
}

export function upgradeSourceCredentials(): void {
  const db = getDb();
  db.pragma('secure_delete = ON');
  db.transaction(() => {
    const sources = storedSources();
    let key: Buffer | undefined;
    try {
      key = readDatabaseKey();
    } catch {
      console.warn('The database source credentials key is invalid. Restore it from a backup.');
      return;
    }
    if (!key && hasEncryptedCredentials(sources)) {
      key = importLegacyKey(sources);
      if (!key) return;
    }
    const update = db.prepare('UPDATE sources SET config_json = ? WHERE id = ?');
    for (const source of sources) {
      const fields = secretFields(source.providerId).filter(field =>
        !isSmbPassword(source, field) && typeof source.config[field] === 'string');
      if (!fields.length) continue;
      if (!key && (hasEncryptedHardwareWifiPassword() || hasAiCredentials())) {
        console.warn('The database credentials key is missing. Restore it from a backup.');
        return;
      }
      key ??= storeKey(randomBytes(32));
      const credentialKey = key;
      const encrypted = Object.fromEntries(fields.map(field =>
        [field, encryptCredential(source, field, source.config[field] as string, credentialKey)]));
      update.run(JSON.stringify({ ...source.config, ...encrypted }), source.id);
      db.prepare('INSERT OR IGNORE INTO settings (key, value_json) VALUES (?, ?)').run(CLEANUP_SETTING, 'true');
    }
  }).immediate();

  // Retain the marker if startup is interrupted so the next startup finishes cleanup.
  if (db.prepare('SELECT 1 FROM settings WHERE key = ?').get(CLEANUP_SETTING)) {
    db.exec('VACUUM');
    const [checkpoint] = db.pragma('wal_checkpoint(TRUNCATE)') as { busy: number }[];
    if (checkpoint.busy) throw new Error('Could not finish cleaning legacy source credential storage');
    db.prepare('DELETE FROM settings WHERE key = ?').run(CLEANUP_SETTING);
  }
}
