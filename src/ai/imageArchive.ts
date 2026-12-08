import { closeSync, fsyncSync, openSync, rmSync } from 'node:fs';
import { opendir, unlink } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import path from 'node:path';
import { getDb } from '../db/db.js';
import { atomicWriteFile } from '../storage/atomicWrite.js';
import { AI_IMAGES_DIR } from '../storage/paths.js';

interface ArchiveImage {
  id: string;
  created_at: number;
}

const writes = new Map<string, Promise<void>>();
const daysToMilliseconds = 86_400_000;
const writeRetryDelay = 60_000;
const expired = 'pending_png IS NULL AND retention_days > 0 AND created_at <= @now - retention_days * @day';

function imagePath(image: ArchiveImage) {
  const date = new Date(image.created_at).toISOString().replace(/[:.]/g, '-');
  return path.join(AI_IMAGES_DIR, date + '-' + image.id + '.png');
}

// Atomic archive writes use the final filename followed by a UUID and .tmp.
const temporaryArchiveName = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-([0-9a-f]{32})\.png\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.tmp$/;

export async function removeInterruptedArchiveWrites() {
  try {
    const directory = await opendir(AI_IMAGES_DIR);
    for await (const entry of directory) {
      const match = entry.isFile() && temporaryArchiveName.exec(entry.name);
      if (match && !writes.has(match[1])) {
        await unlink(path.join(AI_IMAGES_DIR, entry.name)).catch(error => {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        });
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('Could not remove temporary files from interrupted AI image archive writes');
    }
  }
}

export function queueImageArchive(png: Buffer, connectionId: string, retentionDays: number) {
  const image = getDb().prepare(`INSERT INTO ai_image_archive (connection_id, created_at, retention_days, pending_png)
    VALUES (?, ?, ?, ?) RETURNING id`).get(connectionId, Date.now(), retentionDays, png) as { id: string };
  return image.id;
}

export function queueCachedImageArchive(attemptId: number) {
  const db = getDb();
  return db.transaction(() => {
    const image = db.prepare(`INSERT INTO ai_image_archive (connection_id, created_at, retention_days, pending_png)
      SELECT archive_connection_id, unixepoch(updated_at) * 1000, archive_retention_days, png FROM ai_image_attempts
      WHERE id = ? AND archive_connection_id IS NOT NULL AND png IS NOT NULL RETURNING id`)
      .get(attemptId) as { id: string } | undefined;
    if (image) db.prepare('UPDATE ai_image_attempts SET archive_connection_id = NULL, archive_retention_days = NULL WHERE id = ?')
      .run(attemptId);
    return image?.id;
  }).immediate();
}

export async function flushArchiveImage(id: string, now = Date.now()): Promise<void> {
  const active = writes.get(id);
  if (active) return active;
  const db = getDb();
  const takePendingImage = db.transaction(() => {
    const image = db.prepare(`SELECT id, created_at, retention_days, pending_png FROM ai_image_archive
      WHERE id = ? AND pending_png IS NOT NULL`).get(id) as
      (ArchiveImage & { retention_days: number; pending_png: Buffer }) | undefined;
    if (image && image.retention_days > 0 && image.created_at <= now - image.retention_days * daysToMilliseconds) {
      removeArchiveImage(image);
      return;
    }
    return image;
  });
  const write = Promise.resolve().then(async () => {
    const image = takePendingImage.immediate();
    if (!image) return;
    await atomicWriteFile(imagePath(image), image.pending_png, { durable: true });
    db.prepare('UPDATE ai_image_archive SET pending_png = NULL, retry_after = 0 WHERE id = ?').run(id);
  }).catch(error => {
    db.prepare('UPDATE ai_image_archive SET retry_after = ? WHERE id = ? AND pending_png IS NOT NULL')
      .run(Date.now() + writeRetryDelay, id);
    throw error;
  }).finally(() => { writes.delete(id); });
  writes.set(id, write);
  await write;
}

function openArchiveDirectory() {
  try {
    return openSync(AI_IMAGES_DIR, 'r');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

function removeArchiveImage(image: ArchiveImage) {
  const directory = openArchiveDirectory();
  if (directory !== undefined) {
    try {
      rmSync(imagePath(image), { force: true });
      fsyncSync(directory);
    } finally {
      closeSync(directory);
    }
  }
  getDb().prepare('DELETE FROM ai_image_archive WHERE id = ?').run(image.id);
}

export async function maintainImageArchive(prune: boolean, signal: AbortSignal, now = Date.now()) {
  const db = getDb();
  let writeFailed = false;
  const cached = db.prepare(`SELECT id FROM ai_image_attempts
    WHERE archive_connection_id IS NOT NULL ORDER BY updated_at, id LIMIT 25`).all() as { id: number }[];
  for (const { id } of cached) {
    if (signal.aborted) return false;
    try {
      queueCachedImageArchive(id);
    } catch {
      writeFailed = true;
    }
  }
  const pending = db.prepare(`SELECT id FROM ai_image_archive
    WHERE pending_png IS NOT NULL AND retry_after <= ? ORDER BY created_at, id LIMIT 25`).all(now) as { id: string }[];
  let pruneComplete = true;
  for (const { id } of pending) {
    if (signal.aborted) return false;
    try {
      await flushArchiveImage(id, now);
    } catch {
      writeFailed = true;
    }
  }

  if (prune) {
    const params = { now, day: daysToMilliseconds };
    const candidates = db.prepare(`SELECT id FROM ai_image_archive WHERE ${expired}`).all(params) as { id: string }[];
    const eligible = db.prepare(`SELECT id, created_at FROM ai_image_archive WHERE id = @id AND ${expired}`);
    const pruneIfExpired = db.transaction((id: string) => {
      const image = eligible.get({ ...params, id }) as ArchiveImage | undefined;
      if (!image) return;
      // Keep the expiry check and unlink together so a retention edit cannot intervene.
      removeArchiveImage(image);
    });
    for (const { id } of candidates) {
      await setImmediate();
      if (signal.aborted) return false;
      try {
        pruneIfExpired.immediate(id);
      } catch {
        pruneComplete = false;
      }
    }
  }
  if (writeFailed || !pruneComplete) console.warn('Could not complete AI image archive maintenance');
  return pruneComplete;
}
