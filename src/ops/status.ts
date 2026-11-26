import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { BackupStatus } from '@/features/settings/backup-status';

/** Temp file + rename in the same folder: a reader sees the old or the new status, never half. */
export async function writeBackupStatus(file: string, status: BackupStatus): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    // 0644: no secrets inside, and the app may run as another user than the backup.
    await writeFile(temp, JSON.stringify(status, null, 2) + '\n', { mode: 0o644, flag: 'wx' });
    await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}
