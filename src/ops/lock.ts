import { readFileSync, unlinkSync } from 'node:fs';
import { open, readFile, unlink } from 'node:fs/promises';
import { OpsError } from './log';

/**
 * One backup at a time: a lock file beside the database holding the pid and start time.
 * A lock whose process is gone (a crashed run) is taken over.
 */

export const LOCK_FILE_NAME = '.hr-backup.lock';

export type Lock = { file: string; pid: number; startedAt: number };

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function parse(text: string): { pid: number; startedAt: number } | null {
  try {
    const v = JSON.parse(text);
    return Number.isSafeInteger(v?.pid) && v.pid > 0 && Number.isSafeInteger(v?.startedAt) ? v : null;
  } catch {
    return null;
  }
}

export async function acquireLock(file: string, now: number = Date.now()): Promise<Lock> {
  const lock: Lock = { file, pid: process.pid, startedAt: now };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const handle = await open(file, 'wx', 0o600);
      try {
        await handle.writeFile(JSON.stringify({ pid: lock.pid, startedAt: lock.startedAt }) + '\n');
      } finally {
        await handle.close();
      }
      return lock;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const holder = parse(await readFile(file, 'utf8').catch(() => ''));
    if (holder && alive(holder.pid)) {
      throw new OpsError(
        `Другой запуск копии уже идёт (процесс ${holder.pid}, начат ${new Date(holder.startedAt).toISOString()}). Этот запуск ничего не сделал.`,
      );
    }
    // The holder is gone (or the file is garbage): take the lock over.
    await unlink(file).catch(() => {});
  }
  throw new OpsError('Не удалось занять блокировку копии; повторите.');
}

function isOurs(lock: Lock, text: string): boolean {
  const holder = parse(text);
  return holder?.pid === lock.pid && holder.startedAt === lock.startedAt;
}

/** Removes the lock only if it is still ours. */
export async function releaseLock(lock: Lock): Promise<void> {
  const text = await readFile(lock.file, 'utf8').catch(() => '');
  if (isOurs(lock, text)) await unlink(lock.file).catch(() => {});
}

export function releaseLockSync(lock: Lock): void {
  try {
    if (isOurs(lock, readFileSync(lock.file, 'utf8'))) unlinkSync(lock.file);
  } catch {
    // Already gone.
  }
}
