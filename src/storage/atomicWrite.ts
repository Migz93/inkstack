import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function atomicWriteFile(targetPath: string, data: Buffer): Promise<void> {
  await mkdir(path.dirname(targetPath), { recursive: true });
  const tempPath = targetPath + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(tempPath, data, { flag: 'wx' });
    await rename(tempPath, targetPath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}
