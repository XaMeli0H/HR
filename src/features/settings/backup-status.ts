import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { onVercel } from '../../lib/hosting';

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
  /** The copy was made, but something deserves attention. */
  warning: string | null;
  /** The last fully successful copy, kept across failed runs so the page can still show it. */
  lastSuccess: LastSuccess | null;
};

export type LastSuccess = { at: number; file: string; sizeBytes: number; encrypted: boolean; uploaded: boolean | null };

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

export type EnvLike = Readonly<Record<string, string | undefined>>;

/** Where the status file lives: HR_BACKUP_STATUS_FILE, else beside the database file. */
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
  const lastSuccess = s.lastSuccess === undefined ? null : parseLastSuccess(s.lastSuccess);
  if (lastSuccess === undefined) return null;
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
    lastSuccess,
  };
}

/** undefined: present but malformed. */
function parseLastSuccess(v: unknown): LastSuccess | null | undefined {
  if (v === null) return null;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  if (!isMs(o.at) || !isText(o.file) || !isMs(o.sizeBytes) || !isBool(o.encrypted) || !orNull(o.uploaded, isBool)) return undefined;
  return { at: o.at, file: o.file, sizeBytes: o.sizeBytes, encrypted: o.encrypted, uploaded: o.uploaded };
}

/** Missing, unreadable or malformed file: null ("no copy yet"), never an exception. */
export async function readBackupStatus(file: string): Promise<BackupStatus | null> {
  const r = await readBackupStatusFile(file);
  return r.state === 'ok' ? r.status : null;
}

/** Missing file, unreadable or malformed file, or a status: three different things for the page. */
export async function readBackupStatusFile(
  file: string,
): Promise<{ state: 'missing' } | { state: 'unreadable' } | { state: 'ok'; status: BackupStatus }> {
  let text: string;
  try {
    text = await readFile(/*turbopackIgnore: true*/ file, 'utf8');
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? { state: 'missing' } : { state: 'unreadable' };
  }
  const status = parseBackupStatus(text);
  return status ? { state: 'ok', status } : { state: 'unreadable' };
}

export type BackupHealth = {
  kind: 'none' | 'unreadable' | 'ok' | 'failed' | 'stale' | 'unencrypted' | 'warning' | 'noUpload';
  tone: 'neutral' | 'success' | 'danger' | 'warning';
};

export function backupHealth(status: BackupStatus | null, now: number): BackupHealth {
  if (!status) return { kind: 'none', tone: 'neutral' };
  if (!status.ok) return { kind: 'failed', tone: 'danger' };
  if (status.lastSuccessAt === null || now - status.lastSuccessAt > STALE_AFTER_MS) return { kind: 'stale', tone: 'danger' };
  if (status.encrypted === false) return { kind: 'unencrypted', tone: 'warning' };
  if (status.warning) return { kind: 'warning', tone: 'warning' };
  // Copies only on the same disk as the data: one failure loses both.
  if ((status.lastSuccess?.uploaded ?? status.uploaded) === null) return { kind: 'noUpload', tone: 'warning' };
  return { kind: 'ok', tone: 'success' };
}

export type BackupOverview = {
  status: BackupStatus | null;
  health: BackupHealth;
  /** The database is not a file on this server (cloud hosting): `pnpm backup` cannot copy it. */
  remote?: boolean;
};

/** True when the database is not a file here: a remote `HR_DB_URL`, or Vercel (which has no disk). */
export function isRemoteDatabase(env: EnvLike): boolean {
  const url = env.HR_DB_URL?.trim();
  return onVercel(env) || (Boolean(url) && !url!.startsWith('file:') && !url!.startsWith(':memory:'));
}

/** For the settings page: the status file named by the environment, judged at `now`. */
export async function getBackupOverview(env: EnvLike, now: number = Date.now()): Promise<BackupOverview> {
  if (isRemoteDatabase(env)) return { status: null, health: { kind: 'none', tone: 'neutral' }, remote: true };
  const r = await readBackupStatusFile(backupStatusPath(env));
  if (r.state === 'unreadable') return { status: null, health: { kind: 'unreadable', tone: 'warning' } };
  const status = r.state === 'ok' ? r.status : null;
  return { status, health: backupHealth(status, now) };
}
