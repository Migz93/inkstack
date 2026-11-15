import { mkdir, readdir, rm } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import { getHistoryRunDir, getHistoryImagePath, getDeviceHistoryDir, HISTORY_DIR } from './paths.js';
import { atomicWriteFile } from './atomicWrite.js';
import { getSettings } from '../db/repos/settingsRepo.js';

export interface HistoryRun {
  deviceId: string;
  timestamp: string;
  screens: string[];
}

export async function saveToHistory(
  deviceId: string,
  timestamp: string,
  screenImages: Map<string, Buffer>
): Promise<void> {
  const runDir = getHistoryRunDir(deviceId, timestamp);

  if (!existsSync(runDir)) {
    await mkdir(runDir, { recursive: true });
  }

  for (const [screenId, buffer] of screenImages) {
    await atomicWriteFile(getHistoryImagePath(deviceId, timestamp, screenId), buffer);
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
    if (entry.isDirectory()) {
      const runDir = path.join(deviceHistoryDir, entry.name);
      const files = await readdir(runDir);
      const screens = files
        .filter(f => f.endsWith('.png'))
        .map(f => f.replace(/\.png$/, ''));

      runs.push({
        deviceId,
        timestamp: entry.name,
        screens,
      });
    }
  }

  // Sort by timestamp descending (newest first)
  runs.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  return runs;
}

export async function cleanupHistory(): Promise<void> {
  const settings = getSettings();
  const { historyRetentionDays, historyMaxRunsPerDevice } = settings;

  if (!existsSync(HISTORY_DIR)) {
    return;
  }

  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - historyRetentionDays);
  const cutoffTimestamp = cutoffDate.toISOString().replace(/[:.]/g, '-');

  const deviceDirs = await readdir(HISTORY_DIR, { withFileTypes: true });

  for (const deviceDir of deviceDirs) {
    if (!deviceDir.isDirectory()) continue;

    const deviceHistoryDir = path.join(HISTORY_DIR, deviceDir.name);
    const runs = await readdir(deviceHistoryDir, { withFileTypes: true });

    // Filter to only directories and sort by name (timestamp) descending
    const runDirs = runs
      .filter(r => r.isDirectory())
      .map(r => r.name)
      .sort((a, b) => b.localeCompare(a));

    let kept = 0;
    for (const runTimestamp of runDirs) {
      const shouldDelete =
        runTimestamp < cutoffTimestamp ||
        kept >= historyMaxRunsPerDevice;

      if (shouldDelete) {
        const runPath = path.join(deviceHistoryDir, runTimestamp);
        await rm(runPath, { recursive: true, force: true });
        console.log(`🗑️  Cleaned up history run: ${runPath}`);
      } else {
        kept++;
      }
    }
  }
}

export async function deleteDeviceHistory(deviceId: string): Promise<void> {
  const deviceHistoryDir = getDeviceHistoryDir(deviceId);

  if (existsSync(deviceHistoryDir)) {
    await rm(deviceHistoryDir, { recursive: true, force: true });
  }
}
