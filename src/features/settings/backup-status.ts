import { readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * The status file written by `pnpm backup` and read by the settings page.
 * Plain Node only: the backup scripts run outside Next and import this module.
 */

export type BackupStatus = {
  /** When the last run ended, ms. */
  lastRunAt: number;
  /** When the last fully successful run ended, ms; kept across failed runs. */
  lastSuccessAt: number | null;
  ok: boolean;
  /** File name (no folder) of the copy produced by the last run, if any. */
  file: string | null;
  sizeBytes: number | null;
  encrypted: boolean | null;
  /** null: no upload command configured. */
  uploaded: boolean | null;
  /** Short Russian sentence, no secrets and no command lines. */
  error: string | null;
  /** The copy was made, but something in the live data deserves attention. */
  warning: string | null;
};

export const BACKUP_STATUS_FILE_NAME = 'backup-status.json';
export const DEFAULT_DB_FILE = 'data/hr.db';
export const STALE_AFTER_MS = 36 * 3_600_000;

/** Absolute path of the database file for a `file:` URL; null for memory or remote databases. */
export function databaseFilePath(dbUrl: string): string | null {
  if (!dbUrl.startsWith('file:')) return null;
  let rest = dbUrl.slice('file:'.length);
  if (rest.startsWith('//')) rest = rest.slice(2);
  rest = rest.split('?')[0];
  if (!rest || rest.startsWith(':memory:')) return null;
  return path.resolve(/*turbopackIgnore: true*/ rest);
}

/** Where the status file lives: HR_BACKUP_STATUS_FILE, else beside the database file. */
export type EnvLike = Readonly<Record<string, string | undefined>>;

export function backupStatusPath(env: EnvLike): string {
  if (env.HR_BACKUP_STATUS_FILE) return path.resolve(/*turbopackIgnore: true*/ env.HR_BACKUP_STATUS_FILE);
  const dbFile = databaseFilePath(env.HR_DB_URL || `file:${DEFAULT_DB_FILE}`) ?? path.resolve(DEFAULT_DB_FILE);
  return path.join(path.dirname(dbFile), BACKUP_STATUS_FILE_NAME);
}

const isMs = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const orNull = <T,>(v: unknown, check: (x: unknown) => x is T): v is T | null => v === null || check(v);
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isText = (v: unknown): v is string => typeof v === 'string';

/** The status, or null when the text is not a valid status. */
export function parseBackupStatus(text: string): BackupStatus | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const s = raw as Record<string, unknown>;
  const warning = s.warning === undefined ? null : s.warning;
  if (
    !isMs(s.lastRunAt) ||
    !orNull(s.lastSuccessAt, isMs) ||
    !isBool(s.ok) ||
    !orNull(s.file, isText) ||
    !orNull(s.sizeBytes, isMs) ||
    !orNull(s.encrypted, isBool) ||
    !orNull(s.uploaded, isBool) ||
    !orNull(s.error, isText) ||
    !orNull(warning, isText)
  ) {
    return null;
  }
  return {
    lastRunAt: s.lastRunAt,
    lastSuccessAt: s.lastSuccessAt,
    ok: s.ok,
    file: s.file,
    sizeBytes: s.sizeBytes,
    encrypted: s.encrypted,
    uploaded: s.uploaded,
    error: s.error,
    warning,
  };
}

/** Missing, unreadable or malformed file: null ("no copy yet"), never an exception. */
export async function readBackupStatus(file: string): Promise<BackupStatus | null> {
  try {
    return parseBackupStatus(await readFile(/*turbopackIgnore: true*/ file, 'utf8'));
  } catch {
    return null;
  }
}

export type BackupHealth = {
  kind: 'none' | 'ok' | 'failed' | 'stale' | 'unencrypted' | 'warning';
  tone: 'neutral' | 'success' | 'danger' | 'warning';
};

export function backupHealth(status: BackupStatus | null, now: number): BackupHealth {
  if (!status) return { kind: 'none', tone: 'neutral' };
  if (!status.ok) return { kind: 'failed', tone: 'danger' };
  if (status.lastSuccessAt === null || now - status.lastSuccessAt > STALE_AFTER_MS) return { kind: 'stale', tone: 'danger' };
  if (status.encrypted === false) return { kind: 'unencrypted', tone: 'warning' };
  if (status.warning) return { kind: 'warning', tone: 'warning' };
  return { kind: 'ok', tone: 'success' };
}

export type BackupOverview = { status: BackupStatus | null; health: BackupHealth };

/** For the settings page: the status file named by the environment, judged at `now`. */
export async function getBackupOverview(
  env: EnvLike,
  now: number = Date.now(),
): Promise<BackupOverview> {
  const status = await readBackupStatus(backupStatusPath(env));
  return { status, health: backupHealth(status, now) };
}
