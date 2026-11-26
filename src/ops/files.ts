import { lstat, readdir, realpath, rm, unlink } from 'node:fs/promises';
import path from 'node:path';

/** `hr-backup-YYYYMMDD-HHmmss.tar.gz.age` (or `.tar.gz` for an unencrypted copy), UTC. */
export const BACKUP_FILE_PATTERN = /^hr-backup-\d{8}-\d{6}\.tar\.gz(\.age)?$/;

export const TEMP_PREFIX = '.hr-backup-tmp-';
export const PARTIAL_SUFFIX = '.partial';

export function backupFileName(now: number, encrypted: boolean): string {
  const iso = new Date(now).toISOString(); // 2026-11-26T02:00:00.000Z
  const stamp = `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}-${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}`;
  return `hr-backup-${stamp}.tar.gz${encrypted ? '.age' : ''}`;
}

/**
 * One path segment allowed in an archive (and so in the uploads folder): plain ASCII
 * letters, digits, dot, dash, underscore; never `.` or `..`. Strict on purpose: GNU tar
 * escapes other characters when listing, and a name we cannot check we cannot restore.
 */
export function isSafeSegment(segment: string): boolean {
  return /^[A-Za-z0-9._-]{1,255}$/.test(segment) && segment !== '.' && segment !== '..';
}

/** True when `child` is `parent` or lies inside it (both absolute, compared as given). */
export function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/**
 * The real path of `p` even when it does not exist yet: the nearest existing ancestor is
 * resolved through symlinks, the missing rest is appended.
 */
export async function resolveReal(p: string): Promise<string> {
  let current = path.resolve(p);
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(await realpath(current), ...rest.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return path.join(current, ...rest.reverse());
      rest.push(path.basename(current));
      current = parent;
    }
  }
}

/** `isInside` on real paths: links cannot hide that one folder is inside another. */
export async function isInsideReal(child: string, parent: string): Promise<boolean> {
  return isInside(await resolveReal(child), await resolveReal(parent));
}

/**
 * Deletes all but the newest `keep` regular files whose names match the backup pattern,
 * in two separate pools: encrypted copies (`.tar.gz.age`) and unencrypted experiments
 * (`.tar.gz`), `keep` each, so experiments never push real copies out. Names sort
 * chronologically (UTC stamp). Anything else in the folder is never touched.
 */
export async function pruneBackups(dir: string, keep: number): Promise<string[]> {
  const names = (await readdir(dir)).filter((n) => BACKUP_FILE_PATTERN.test(n));
  const pools: Record<'age' | 'plain', string[]> = { age: [], plain: [] };
  for (const name of names) {
    if ((await lstat(path.join(dir, name))).isFile()) pools[name.endsWith('.age') ? 'age' : 'plain'].push(name);
  }
  const removed: string[] = [];
  for (const files of Object.values(pools)) {
    files.sort().reverse();
    for (const name of files.slice(Math.max(1, keep))) {
      await unlink(path.join(dir, name));
      removed.push(name);
    }
  }
  return removed;
}

/** Names of our private temp folders (`mkdtemp` adds six characters). */
export const TEMP_DIR_PATTERN = /^\.hr-backup-tmp-[A-Za-z0-9]{6}$/;

/**
 * Removes temp folders of earlier killed runs in the data directory: they may hold a
 * PLAINTEXT database snapshot. Only names matching the pattern, older than `olderThanMs`.
 */
export async function removeStaleTempDirs(dir: string, now: number, olderThanMs = 3_600_000, pattern: RegExp = TEMP_DIR_PATTERN): Promise<string[]> {
  const removed: string[] = [];
  for (const name of await readdir(dir)) {
    if (!pattern.test(name)) continue;
    const full = path.join(dir, name);
    // Another run may remove its own folder between readdir and lstat: gone is fine.
    const st = await lstat(full).catch(() => null);
    if (!st?.isDirectory() || now - st.mtimeMs <= olderThanMs) continue;
    await removeTempDir(full);
    removed.push(name);
  }
  return removed;
}

/** Our temp folder holds a link to the live uploads: drop the link itself first (unlink never follows it). */
export async function removeTempDir(dir: string): Promise<void> {
  await unlink(path.join(dir, 'uploads')).catch(() => {});
  await rm(dir, { recursive: true, force: true });
}

/** Partial copies of earlier killed runs in the backup folder (already encrypted, or an --unencrypted experiment). */
export async function removeStalePartials(dir: string, now: number, olderThanMs = 6 * 3_600_000): Promise<void> {
  for (const name of await readdir(dir)) {
    if (!name.endsWith(PARTIAL_SUFFIX) || !BACKUP_FILE_PATTERN.test(name.slice(0, -PARTIAL_SUFFIX.length))) continue;
    const full = path.join(dir, name);
    const st = await lstat(full).catch(() => null);
    if (st?.isFile() && now - st.mtimeMs > olderThanMs) await unlink(full).catch(() => {});
  }
}
