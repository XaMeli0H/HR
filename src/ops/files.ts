import { lstat, readdir, rm, unlink } from 'node:fs/promises';
import path from 'node:path';

/** `hr-backup-YYYYMMDD-HHmmss.tar.gz.gpg` (or `.tar.gz` for an unencrypted copy), UTC. */
export const BACKUP_FILE_PATTERN = /^hr-backup-\d{8}-\d{6}\.tar\.gz(\.gpg)?$/;

export const TEMP_PREFIX = '.hr-backup-tmp-';
export const PARTIAL_SUFFIX = '.partial';

export function backupFileName(now: number, encrypted: boolean): string {
  const iso = new Date(now).toISOString(); // 2026-11-26T02:00:00.000Z
  const stamp = `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}-${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}`;
  return `hr-backup-${stamp}.tar.gz${encrypted ? '.gpg' : ''}`;
}

/**
 * One path segment allowed in an archive (and so in the uploads folder): plain ASCII
 * letters, digits, dot, dash, underscore; never `.` or `..`. Strict on purpose: GNU tar
 * escapes other characters when listing, and a name we cannot check we cannot restore.
 */
export function isSafeSegment(segment: string): boolean {
  return /^[A-Za-z0-9._-]{1,255}$/.test(segment) && segment !== '.' && segment !== '..';
}

/** True when `child` is `parent` or lies inside it (both absolute). */
export function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Deletes all but the newest `keep` regular files whose names match the backup pattern.
 * Names sort chronologically (UTC stamp). Anything else in the folder is never touched.
 */
export async function pruneBackups(dir: string, keep: number): Promise<string[]> {
  const names = (await readdir(dir)).filter((n) => BACKUP_FILE_PATTERN.test(n));
  const files: string[] = [];
  for (const name of names) {
    if ((await lstat(path.join(dir, name))).isFile()) files.push(name);
  }
  // Same stamp: the encrypted and unencrypted variants sort by suffix, both are kept or dropped by age.
  files.sort().reverse();
  const removed = files.slice(Math.max(1, keep));
  for (const name of removed) await unlink(path.join(dir, name));
  return removed;
}

/**
 * Removes what a killed run left behind (its temp folder may hold a PLAINTEXT database
 * snapshot): our temp folders and partial files older than `olderThanMs`.
 */
export async function removeStaleLeftovers(dir: string, now: number, olderThanMs = 6 * 3_600_000): Promise<void> {
  for (const name of await readdir(dir)) {
    const ours = name.startsWith(TEMP_PREFIX) || (BACKUP_FILE_PATTERN.test(name.slice(0, -PARTIAL_SUFFIX.length)) && name.endsWith(PARTIAL_SUFFIX));
    if (!ours) continue;
    const full = path.join(dir, name);
    const st = await lstat(full);
    if (now - st.mtimeMs > olderThanMs) await rm(full, { recursive: true, force: true });
  }
}
