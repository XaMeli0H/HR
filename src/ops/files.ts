import { lstat, mkdir, readdir, realpath, rm, unlink } from 'node:fs/promises';
import { OpsError } from './log';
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

export type SweepOptions = {
  olderThanMs?: number;
  pattern?: RegExp;
  /** The current user's uid (injectable for tests); undefined = platform without uids. */
  uid?: () => number | undefined;
  /** One line about an entry that was skipped because it could not be removed. */
  warn?: (line: string) => void;
};

export const currentUid = (): number | undefined => process.getuid?.();

/**
 * Removes temp folders of earlier killed runs: they may hold a PLAINTEXT database snapshot
 * or decrypted archive. Only entries whose name matches the pattern, that are real
 * directories (never a symlink: `lstat`, nothing is followed), owned by the current user,
 * older than `olderThanMs`. An entry that cannot be removed is skipped with a warning; the
 * sweep itself never fails the run.
 */
export async function removeStaleTempDirs(dir: string, now: number, options: SweepOptions = {}): Promise<string[]> {
  const { olderThanMs = 3_600_000, pattern = TEMP_DIR_PATTERN, uid = currentUid, warn = () => {} } = options;
  const removed: string[] = [];
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return removed;
  }
  const me = uid();
  for (const name of names) {
    if (!pattern.test(name)) continue;
    const full = path.join(dir, name);
    // Another run may remove its own folder between readdir and lstat: gone is fine.
    const st = await lstat(full).catch(() => null);
    if (!st?.isDirectory() || now - st.mtimeMs <= olderThanMs) continue;
    if (me !== undefined && st.uid !== me) continue;
    try {
      await removeTempDir(full);
      removed.push(name);
    } catch (error) {
      warn(`Внимание: старую временную папку ${full} удалить не удалось (${(error as NodeJS.ErrnoException).code ?? 'ошибка'}); она пропущена.`);
    }
  }
  return removed;
}

/**
 * A private per-user folder inside a shared temp folder (`<base>/hr-backup-<uid>`, 0700):
 * work folders and stale sweeps stay inside it, so nothing another user planted in the
 * shared folder is ever touched. An existing entry is used only if it is a real directory
 * (not a symlink) owned by the current user with no group/other permissions.
 */
export async function privateUserDir(base: string, uid: () => number | undefined = currentUid): Promise<string> {
  const me = uid();
  const dir = path.join(base, `hr-backup-${me ?? 'user'}`);
  try {
    await mkdir(dir, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const st = await lstat(dir);
  if (!st.isDirectory() || (me !== undefined && st.uid !== me) || (st.mode & 0o077) !== 0) {
    throw new OpsError(
      `Личная временная папка ${dir} существует, но это не папка текущего пользователя с правами 0700 (ссылка, файл, чужая или открытая другим). ` +
        'Ничего не сделано. Удалите её или укажите другую папку через --work-dir.',
    );
  }
  return dir;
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
