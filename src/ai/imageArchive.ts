import { closeSync, fsyncSync, openSync, rmSync } from 'node:fs';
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

export function queueImageArchive(png: Buffer, connectionId: string, retentionDays: number) {
  const image = getDb().prepare(`INSERT INTO ai_image_archive (connection_id, created_at, retention_days, pending_png)
    VALUES (?, ?, ?, ?) RETURNING id`).get(connectionId, Date.now(), retentionDays, png) as { id: string };
  return image.id;
}

export async function flushArchiveImage(id: string): Promise<void> {
  const active = writes.get(id);
  if (active) return active;
  const image = getDb().prepare(`SELECT id, created_at, pending_png FROM ai_image_archive
    WHERE id = ? AND pending_png IS NOT NULL`).get(id) as (ArchiveImage & { pending_png: Buffer }) | undefined;
  if (!image) return;
  const write = atomicWriteFile(imagePath(image), image.pending_png, { durable: true }).then(() => {
    getDb().prepare('UPDATE ai_image_archive SET pending_png = NULL, retry_after = 0 WHERE id = ?').run(id);
  }).catch(error => {
    getDb().prepare('UPDATE ai_image_archive SET retry_after = ? WHERE id = ? AND pending_png IS NOT NULL')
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

export async function maintainImageArchive(prune: boolean, signal: AbortSignal, now = Date.now()) {
  const db = getDb();
  const pending = db.prepare(`SELECT id FROM ai_image_archive
    WHERE pending_png IS NOT NULL AND retry_after <= ? ORDER BY created_at, id LIMIT 25`).all(now) as { id: string }[];
  let writeFailed = false;
  let pruneComplete = true;
  for (const { id } of pending) {
    if (signal.aborted) return false;
    try {
      await flushArchiveImage(id);
    } catch {
      writeFailed = true;
    }
  }

  if (prune) {
    const params = { now, day: daysToMilliseconds };
    const candidates = db.prepare(`SELECT id FROM ai_image_archive WHERE ${expired}`).all(params) as { id: string }[];
    const eligible = db.prepare(`SELECT id, created_at FROM ai_image_archive WHERE id = @id AND ${expired}`);
    const remove = db.prepare('DELETE FROM ai_image_archive WHERE id = ?');
    const pruneIfExpired = db.transaction((id: string) => {
      const image = eligible.get({ ...params, id }) as ArchiveImage | undefined;
      if (!image) return;
      // Keep the expiry check and unlink together so a retention edit cannot intervene.
      const directory = openArchiveDirectory();
      if (directory !== undefined) {
        try {
          rmSync(imagePath(image), { force: true });
          fsyncSync(directory);
        } finally {
          closeSync(directory);
        }
      }
      remove.run(id);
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
