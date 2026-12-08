import { randomUUID } from 'node:crypto';
import { mkdir, open, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

async function syncDirectory(directory: string) {
  const handle = await open(directory, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export async function atomicWriteFile(targetPath: string, data: Buffer, { durable = false } = {}): Promise<void> {
  const directory = path.dirname(targetPath);
  await mkdir(directory, { recursive: true });
  const tempPath = targetPath + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(tempPath, data, { flag: 'wx', flush: durable });
    await rename(tempPath, targetPath);
    if (durable) {
      await syncDirectory(directory);
      await syncDirectory(path.dirname(directory));
    }
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}
