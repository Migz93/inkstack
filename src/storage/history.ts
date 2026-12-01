import { mkdir, readFile, readdir, rm } from 'fs/promises';
import path from 'node:path';
import { existsSync } from 'fs';
import { getHistoryRunDir, getHistoryImagePath, getDeviceHistoryDir, isHistoryTimestamp } from './paths.js';
import { atomicWriteFile } from './atomicWrite.js';
import { getSettings } from '../db/repos/settingsRepo.js';

export interface HistoryRun {
  deviceId: string;
  timestamp: string;
  screens: string[];
}

export interface HistoryImage {
  buffer: Buffer;
  flipOutput: boolean;
}

function previewRotationsPath(deviceId: string, timestamp: string) {
  return path.join(getHistoryRunDir(deviceId, timestamp), 'preview-rotations.json');
}

export async function saveToHistory(
  deviceId: string,
  timestamp: string,
  screenImages: Map<string, HistoryImage>
): Promise<void> {
  const runDir = getHistoryRunDir(deviceId, timestamp);

  if (!existsSync(runDir)) {
    await mkdir(runDir, { recursive: true });
  }

  const rotations = Object.fromEntries([...screenImages].map(([screenId, image]) => [screenId, image.flipOutput]));
  await atomicWriteFile(previewRotationsPath(deviceId, timestamp), Buffer.from(JSON.stringify(rotations)));

  for (const [screenId, { buffer }] of screenImages) {
    await atomicWriteFile(getHistoryImagePath(deviceId, timestamp, screenId), buffer);
  }
}

export async function listHistoryPreviewRotations(deviceId: string, timestamp: string): Promise<Record<string, boolean>> {
  try {
    const value: unknown = JSON.parse(await readFile(previewRotationsPath(deviceId, timestamp), 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError) return {};
    throw error;
  }
}

export async function listHistoryScreens(deviceId: string, timestamp: string): Promise<string[]> {
  try {
    const files = await readdir(getHistoryRunDir(deviceId, timestamp), { withFileTypes: true });
    return files.filter(file => file.isFile() && file.name.endsWith('.png'))
      .map(file => file.name.slice(0, -4));
  } catch (error) {
    // Retention may remove the images before or during a history request.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

export async function listHistoryRuns(deviceId: string): Promise<HistoryRun[]> {
  const deviceHistoryDir = getDeviceHistoryDir(deviceId);

  if (!existsSync(deviceHistoryDir)) {
    return [];
  }

  const entries = await readdir(deviceHistoryDir, { withFileTypes: true });
  const runs: HistoryRun[] = [];

  for (const entry of entries) {
    if (entry.isDirectory() && isHistoryTimestamp(entry.name)) {
      runs.push({
        deviceId,
        timestamp: entry.name,
        screens: await listHistoryScreens(deviceId, entry.name),
      });
    }
  }

  // Sort by timestamp descending (newest first)
  runs.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  return runs;
}

export async function cleanupHistory(deviceId: string): Promise<void> {
  const settings = getSettings();
  const days = settings.historyRetentionDays;
  const count = settings.historyMaxRunsPerDevice;
  if (!Number.isSafeInteger(days) || days <= 0 || days > 36500 || !Number.isSafeInteger(count) || count <= 0) return;
  const history = await listHistoryRuns(deviceId);
  const cutoff = new Date(Date.now() - days * 86_400_000)
    .toISOString().replace(/[:.]/g, '-');

  for (const [index, run] of history.entries()) {
    if (index >= count || run.timestamp < cutoff) {
      await rm(getHistoryRunDir(deviceId, run.timestamp), { recursive: true, force: true });
    }
  }
}

export async function deleteDeviceHistory(deviceId: string): Promise<void> {
  const deviceHistoryDir = getDeviceHistoryDir(deviceId);

  if (existsSync(deviceHistoryDir)) {
    await rm(deviceHistoryDir, { recursive: true, force: true });
  }
}
