import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  backupHealth,
  backupStatusPath,
  databaseFilePath,
  getBackupOverview,
  isRemoteDatabase,
  parseBackupStatus,
  readBackupStatus,
  STALE_AFTER_MS,
  type BackupStatus,
} from './backup-status';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 10, 26, 12, 0, 0);

function status(patch: Partial<BackupStatus> = {}): BackupStatus {
  return {
    lastRunAt: NOW - HOUR,
    lastSuccessAt: NOW - HOUR,
    ok: true,
    file: 'hr-backup-20261126-110000.tar.gz.age',
    sizeBytes: 12_345,
    encrypted: true,
    uploaded: true,
    error: null,
    warning: null,
    lastSuccess: { at: NOW - HOUR, file: 'hr-backup-20261126-110000.tar.gz.age', sizeBytes: 12_345, encrypted: true, uploaded: true },
    ...patch,
  };
}

describe('databaseFilePath', () => {
  it('resolves file: URLs, relative and absolute', () => {
    expect(databaseFilePath('file:./data/hr.db')).toBe(path.resolve('data/hr.db'));
    expect(databaseFilePath('file:/srv/hr/hr.db')).toBe('/srv/hr/hr.db');
    expect(databaseFilePath('file:///srv/hr/hr.db')).toBe('/srv/hr/hr.db');
  });

  it('is null for databases that are not a local file', () => {
    expect(databaseFilePath(':memory:')).toBeNull();
    expect(databaseFilePath('libsql://example.turso.io')).toBeNull();
    expect(databaseFilePath('file::memory:')).toBeNull();
  });
});

describe('backupStatusPath', () => {
  it('defaults to the directory of the database file', () => {
    expect(backupStatusPath({ HR_DB_URL: 'file:/srv/hr/data/hr.db' })).toBe('/srv/hr/data/backup-status.json');
    expect(backupStatusPath({})).toBe(path.resolve('data/backup-status.json'));
  });

  it('can be overridden', () => {
    expect(backupStatusPath({ HR_DB_URL: 'file:/srv/hr/hr.db', HR_BACKUP_STATUS_FILE: 'x/s.json' })).toBe(
      path.resolve('x/s.json'),
    );
  });
});

describe('parseBackupStatus / readBackupStatus', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'hr-status-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('round-trips a valid status', async () => {
    const file = path.join(dir, 's.json');
    await writeFile(file, JSON.stringify(status()));
    expect(await readBackupStatus(file)).toEqual(status());
  });

  it('reads a missing file as "no copy yet"', async () => {
    expect(await readBackupStatus(path.join(dir, 'nope.json'))).toBeNull();
  });

  it('reads malformed content as "no copy yet"', async () => {
    const file = path.join(dir, 's.json');
    for (const text of ['', '{', 'null', '[]', '{"ok":"yes"}', JSON.stringify({ ...status(), lastRunAt: 'x' })]) {
      await writeFile(file, text);
      expect(await readBackupStatus(file)).toBeNull();
    }
    expect(parseBackupStatus(JSON.stringify({ ...status(), sizeBytes: -1 }))).toBeNull();
  });

  it('accepts a status without the optional warning and lastSuccess (older files)', () => {
    const { warning, lastSuccess, ...rest } = status();
    void warning;
    void lastSuccess;
    expect(parseBackupStatus(JSON.stringify(rest))).toEqual({ ...rest, warning: null, lastSuccess: null });
  });

  it('refuses a malformed lastSuccess', () => {
    expect(parseBackupStatus(JSON.stringify({ ...status(), lastSuccess: { at: 1 } }))).toBeNull();
  });
});

describe('backupHealth', () => {
  it('no status: neutral "none"', () => {
    expect(backupHealth(null, NOW)).toEqual({ kind: 'none', tone: 'neutral' });
  });

  it('a recent encrypted copy is fine', () => {
    expect(backupHealth(status(), NOW)).toEqual({ kind: 'ok', tone: 'success' });
  });

  it('a failed last run is danger, even with an earlier success', () => {
    expect(backupHealth(status({ ok: false, error: 'x' }), NOW)).toEqual({ kind: 'failed', tone: 'danger' });
  });

  it('a successful copy older than 36 hours is danger', () => {
    const old = NOW - STALE_AFTER_MS - 1;
    expect(backupHealth(status({ lastRunAt: old, lastSuccessAt: old }), NOW)).toEqual({ kind: 'stale', tone: 'danger' });
    const edge = NOW - STALE_AFTER_MS;
    expect(backupHealth(status({ lastRunAt: edge, lastSuccessAt: edge }), NOW).kind).toBe('ok');
  });

  it('unencrypted copies are a warning', () => {
    expect(backupHealth(status({ encrypted: false }), NOW)).toEqual({ kind: 'unencrypted', tone: 'warning' });
  });

  it('copies that are never sent anywhere are a warning', () => {
    const local = status({ uploaded: null, lastSuccess: { ...status().lastSuccess!, uploaded: null } });
    expect(backupHealth(local, NOW)).toEqual({ kind: 'noUpload', tone: 'warning' });
  });

  it('a copy with problems noted is a warning', () => {
    expect(backupHealth(status({ warning: 'x' }), NOW)).toEqual({ kind: 'warning', tone: 'warning' });
  });
});

describe('getBackupOverview', () => {
  it('reads the status file named by the environment', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'hr-overview-'));
    try {
      const file = path.join(dir, 'backup-status.json');
      expect(await getBackupOverview({ HR_DB_URL: `file:${path.join(dir, 'hr.db')}` }, NOW)).toEqual({
        status: null,
        health: { kind: 'none', tone: 'neutral' },
      });
      await writeFile(file, '{ not json');
      expect((await getBackupOverview({ HR_DB_URL: `file:${path.join(dir, 'hr.db')}` }, NOW)).health).toEqual({ kind: 'unreadable', tone: 'warning' });
      await writeFile(file, JSON.stringify(status({ ok: false, error: 'boom' })));
      const overview = await getBackupOverview({ HR_DB_URL: `file:${path.join(dir, 'hr.db')}` }, NOW);
      expect(overview.health).toEqual({ kind: 'failed', tone: 'danger' });
      expect(overview.status?.error).toBe('boom');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('a database that is not a file here', () => {
  it('is told apart from "no copies yet": pnpm backup cannot copy it', async () => {
    expect(isRemoteDatabase({})).toBe(false);
    expect(isRemoteDatabase({ HR_DB_URL: 'file:./data/hr.db' })).toBe(false);
    // Turso variables alone change nothing on an own server.
    expect(isRemoteDatabase({ TURSO_DATABASE_URL: 'libsql://hr.turso.io' })).toBe(false);
    expect(isRemoteDatabase({ HR_DB_URL: 'libsql://own.example' })).toBe(true);
    expect(isRemoteDatabase({ VERCEL: '1', VERCEL_ENV: 'production', TURSO_DATABASE_URL: 'libsql://hr.turso.io' })).toBe(true);

    expect(await getBackupOverview({ HR_DB_URL: 'libsql://own.example' }, 0)).toEqual({
      status: null,
      health: { kind: 'none', tone: 'neutral' },
      remote: true,
    });
  });
});
