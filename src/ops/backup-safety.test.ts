import { randomBytes } from 'node:crypto';
import { link, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { asc } from 'drizzle-orm';
import { createClient, type Transaction } from '@libsql/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb } from '@/db';
import { candidates } from '@/db/schema';
import { readBackupStatus } from '@/features/settings/backup-status';
import { abortActiveRun, backupOptionsFromEnv, recordRefusal, runBackup, type BackupOptions } from './backup';
import { isInside, isInsideReal, removeStaleTempDirs } from './files';
import type { Log } from './log';
import { activeChildCount, waitForChildren } from './proc';
import { restoreBackup, verifyBackup } from './restore';
import { closeDb, makeKey, makeLive, treeHash, type Live, type TestKey } from './test-support/fixture';

/**
 * Failure paths that must end quickly and cleanly, plus the rules added in fix round 1.
 * tar is replaced by a tiny shell script where a failure must be forced; encryption is
 * always the real age implementation.
 */

const T0 = Date.UTC(2026, 10, 26, 2, 0, 0);
const quiet = (): Log & { lines: string[] } => {
  const lines: string[] = [];
  return { lines, info: (l) => lines.push(l), error: (l) => lines.push(`ERR ${l}`) };
};

let keys: string;
let key: TestKey;
beforeAll(async () => {
  keys = await mkdtemp(path.join(os.tmpdir(), 'hr-safety-keys-'));
  key = await makeKey(keys);
});
afterAll(() => rm(keys, { recursive: true, force: true }));

let root: string;
let live: Live;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'hr-safety-'));
  live = await makeLive(root);
  return () => rm(root, { recursive: true, force: true });
});

function options(patch: Partial<BackupOptions> = {}): BackupOptions {
  return {
    dbUrl: live.dbUrl,
    uploadDir: live.uploadDir,
    backupDir: path.join(root, 'backups'),
    statusFile: path.join(live.dir, 'backup-status.json'),
    recipient: key.recipient,
    unencrypted: false,
    keep: 14,
    uploadCommand: null,
    now: () => T0,
    log: quiet(),
    ...patch,
  };
}

async function script(name: string, body: string): Promise<string> {
  const file = path.join(root, name);
  await writeFile(file, `#!/bin/sh\n${body}\n`, { mode: 0o700 });
  return file;
}


/** Several MB of incompressible uploads, far more than an OS pipe buffer (~64 KB). */
async function bigUploads(): Promise<void> {
  const dir = path.join(live.uploadDir, '99');
  await mkdir(dir, { recursive: true });
  for (let i = 0; i < 3; i++) await writeFile(path.join(dir, `big-${i}.bin`), randomBytes(2 * 1024 * 1024));
}

async function leftovers(): Promise<string[]> {
  const data = (await readdir(live.dir)).filter((n) => n.startsWith('.hr-backup-tmp-'));
  const backups = (await readdir(path.join(root, 'backups')).catch(() => [] as string[])).filter((n) => n.endsWith('.partial'));
  return [...data, ...backups];
}

describe('failures end quickly and leave nothing behind', () => {
  it('tar dying mid-stream: fails, no hang', async () => {
    await bigUploads();
    const tar = await script('fake-tar', 'head -c 3000000 /dev/urandom\necho "tar: boom" >&2\nexit 1');
    const result = await runBackup(options({ tar }));
    expect(result.ok).toBe(false);
    expect(result.status.error).toMatch(/tar/);
    expect(await leftovers()).toEqual([]);
    expect(activeChildCount()).toBe(0);
  }, 20_000);

  it('the destination failing mid-way (disk full): fails with a clear message, no hang', async () => {
    await bigUploads();
    let written = 0;
    const createOutput = () =>
      new Writable({
        write(chunk: Buffer, _enc, cb) {
          written += chunk.length;
          if (written > 1024 * 1024) cb(Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }));
          else cb();
        },
      });
    for (const encrypted of [true, false]) {
      written = 0;
      const result = await runBackup(
        options({ createOutput, unencrypted: !encrypted, recipient: encrypted ? key.recipient : null }),
      );
      expect(result.ok).toBe(false);
      expect(result.status.error).toBe('Недостаточно места на диске.');
      expect(await leftovers()).toEqual([]);
      expect(activeChildCount()).toBe(0);
    }
  }, 30_000);

  it('a signal while tar runs: children stopped, plaintext temp folder and own partial removed, status records it', async () => {
    const tar = await script('slow-tar', 'exec sleep 30');
    const running = runBackup(options({ tar }));
    // Wait until tar has been started (the partial file exists before that).
    for (let i = 0; i < 200 && activeChildCount() === 0; i++) await new Promise((r) => setTimeout(r, 25));
    expect(activeChildCount()).toBe(1);
    expect((await leftovers()).length).toBe(2); // temp folder in the data dir + partial in backups
    expect(abortActiveRun('Запуск прерван сигналом SIGTERM.')).toEqual({ copyMade: false });
    expect(await leftovers()).toEqual([]);
    await waitForChildren();
    expect(activeChildCount()).toBe(0);
    const result = await running;
    expect(result.ok).toBe(false);
    expect(activeChildCount()).toBe(0);
    expect(await readBackupStatus(path.join(live.dir, 'backup-status.json'))).toMatchObject({ ok: false, error: 'Запуск прерван сигналом SIGTERM.' });
    expect(await stat(path.join(live.dir, '.hr-backup.lock')).catch(() => null)).toBeNull();
    expect(abortActiveRun('again')).toBeNull();
  }, 20_000);

  it('a signal before tar is started: nothing is started afterwards', async () => {
    const marker = path.join(root, 'tar-started');
    const tar = await script('marking-tar', `touch "${marker}"; exec sleep 30`);
    const running = runBackup(options({ tar }));
    // At once, while the run is still in its first awaits.
    expect(abortActiveRun('Запуск прерван сигналом SIGINT.')).toEqual({ copyMade: false });
    const result = await running;
    expect(result.ok).toBe(false);
    await waitForChildren();
    expect(activeChildCount()).toBe(0);
    await expect(stat(marker)).rejects.toThrow();
    expect(await leftovers()).toEqual([]);
  }, 20_000);
});

describe('where the plaintext lives', () => {
  it('the temp folder is made beside the database, never in HR_BACKUP_DIR', async () => {
    const tar = await script('watch-tar', `ls -a "${live.dir}" > "${root}/data-listing"; ls -a "${root}/backups" > "${root}/backup-listing"; exec tar "$@"`);
    const result = await runBackup(options({ recipient: null, unencrypted: true, tar }));
    expect(result.ok).toBe(true);
    expect(await readFile(path.join(root, 'data-listing'), 'utf8')).toMatch(/\.hr-backup-tmp-/);
    expect(await readFile(path.join(root, 'backup-listing'), 'utf8')).not.toMatch(/\.hr-backup-tmp-/);
    expect(await leftovers()).toEqual([]);
  });

  it('removes temp folders of crashed runs older than an hour, and nothing else', async () => {
    const old = path.join(live.dir, '.hr-backup-tmp-AbC123');
    const fresh = path.join(live.dir, '.hr-backup-tmp-XyZ789');
    const similar = path.join(live.dir, '.hr-backup-tmp-keep-me');
    for (const d of [old, fresh, similar]) await mkdir(d);
    await writeFile(path.join(old, 'hr.db'), 'plaintext');
    await symlink(live.uploadDir, path.join(old, 'uploads'));
    const past = new Date(Date.now() - 2 * 3_600_000);
    for (const d of [old, similar]) await utimes(d, past, past);
    const before = await treeHash(live.uploadDir);
    expect(await removeStaleTempDirs(live.dir, Date.now())).toEqual(['.hr-backup-tmp-AbC123']);
    expect((await readdir(live.dir)).filter((n) => n.startsWith('.hr-backup-tmp-')).sort()).toEqual(['.hr-backup-tmp-XyZ789', '.hr-backup-tmp-keep-me']);
    expect(await treeHash(live.uploadDir)).toEqual(before);
  });
});

describe('rules added in fix round 1', () => {
  it('an unencrypted copy is never uploaded', async () => {
    const marker = path.join(root, 'uploaded-marker');
    const upload = await script('upload', `touch "${marker}"`);
    const result = await runBackup(options({ recipient: null, unencrypted: true, uploadCommand: `${upload} {file}` }));
    expect(result.ok).toBe(true);
    await expect(stat(marker)).rejects.toThrow();
    expect(result.status).toMatchObject({ uploaded: false, encrypted: false });
    expect(result.status.warning).toMatch(/не отправляется/);
  });

  it('an upload that runs too long is stopped and counts as failed', async () => {
    const result = await runBackup(
      options({ uploadCommand: `"${process.execPath}" -e "setTimeout(() => {}, 60000)" {file}`, uploadTimeoutMs: 300 }),
    );
    expect(result.ok).toBe(false);
    expect(result.status).toMatchObject({ uploaded: false });
    expect(result.status.error).toMatch(/не закончилась/);
    expect(activeChildCount()).toBe(0);
  }, 20_000);

  it('reads HR_BACKUP_UPLOAD_TIMEOUT_MIN', () => {
    expect(backupOptionsFromEnv({}, [])).toMatchObject({ ok: true, options: { uploadTimeoutMs: 30 * 60_000 } });
    expect(backupOptionsFromEnv({ HR_BACKUP_UPLOAD_TIMEOUT_MIN: '5' }, [])).toMatchObject({ ok: true, options: { uploadTimeoutMs: 300_000 } });
    expect(backupOptionsFromEnv({ HR_BACKUP_UPLOAD_TIMEOUT_MIN: '0' }, [])).toMatchObject({ ok: false });
  });

  it('a hard-linked file in uploads fails the backup loudly', async () => {
    const first = path.join(live.uploadDir, live.documents[0].storedPath);
    await link(first, path.join(path.dirname(first), 'second-name.pdf'));
    const result = await runBackup(options({ recipient: null, unencrypted: true }));
    expect(result.ok).toBe(false);
    expect(result.status.error).toMatch(/жёсткими ссылками/);
  });

  it('after a failure the last good copy is still described', async () => {
    const good = await runBackup(options({ recipient: null, unencrypted: true }));
    expect(good.ok).toBe(true);
    const failed = await runBackup(options({ recipient: null, now: () => T0 + 1000 }));
    expect(failed.ok).toBe(false);
    expect(failed.status.lastSuccess).toEqual({
      at: T0,
      file: 'hr-backup-20261126-020000.tar.gz',
      sizeBytes: good.status.sizeBytes,
      encrypted: false,
      uploaded: null,
    });
  });

  it('a refused start (bad settings) is recorded in the status', async () => {
    const file = path.join(root, 'status.json');
    await recordRefusal(file, 'HR_BACKUP_KEEP должно быть целым числом не меньше 1.', T0);
    expect(await readBackupStatus(file)).toMatchObject({ ok: false, lastRunAt: T0, error: expect.stringContaining('HR_BACKUP_KEEP') });
  });

  it('the snapshot does not contain a row of a transaction still open', async () => {
    const writer = createClient({ url: live.dbUrl });
    let tx: Transaction | undefined;
    let file: string;
    try {
      // A real open write transaction (a bare BEGIN through client.execute is not held by libsql).
      tx = await writer.transaction('write');
      await tx.execute(
        "INSERT INTO candidates (firstName, lastName, country, stage, status, createdAt, updatedAt) VALUES ('Un', 'Committed', 'MD', 'search', 'active', 1, 1)",
      );
      const result = await runBackup(options({ recipient: null, unencrypted: true }));
      expect(result.ok).toBe(true);
      file = result.file!;
    } finally {
      await tx?.rollback().catch(() => {});
      writer.close();
    }
    const to = path.join(root, 'restored');
    expect((await restoreBackup({ file, to, log: quiet(), allowUnencrypted: true })).ok).toBe(true);
    const db = createDb(`file:${path.join(to, 'hr.db')}`);
    try {
      const rows = await db.select().from(candidates).orderBy(asc(candidates.id));
      expect(rows.map((r) => r.lastName)).not.toContain('Committed');
      expect(rows).toHaveLength(2);
    } finally {
      closeDb(db);
    }
  });
});

describe('verify and restore refusals', () => {
  it('a plain gzip is refused without --unencrypted', async () => {
    const backup = await runBackup(options({ recipient: null, unencrypted: true }));
    for (const name of ['as-is.tar.gz', 'renamed.tar.gz.age']) {
      const file = path.join(root, name);
      await writeFile(file, await readFile(backup.file!));
      const result = await verifyBackup({ file, log: quiet() });
      expect(result.ok).toBe(false);
      expect(result.error).toMatch(/не зашифрован/);
    }
    expect((await verifyBackup({ file: backup.file!, log: quiet(), allowUnencrypted: true })).ok).toBe(true);
  });

  it('refuses a target that is the live data or uploads folder, or inside or around them', async () => {
    const backup = await runBackup(options({ recipient: null, unencrypted: true }));
    const before = await treeHash(live.dir);
    const liveDirs = [live.dir, live.uploadDir];
    for (const to of [live.dir, live.uploadDir, path.join(live.uploadDir, 'new'), path.join(live.dir, 'restored'), root]) {
      const result = await restoreBackup({ file: backup.file!, to, liveDirs, log: quiet(), allowUnencrypted: true });
      expect(result.ok).toBe(false);
      expect(result.error).toMatch(/рабочие данные/);
    }
    // Through a link to the live folder, too.
    const alias = path.join(root, 'alias');
    await symlink(live.dir, alias);
    const viaLink = await restoreBackup({ file: backup.file!, to: path.join(alias, 'x'), liveDirs, log: quiet(), allowUnencrypted: true });
    expect(viaLink.error).toMatch(/рабочие данные/);
    const { 'backup-status.json': _a, ...after } = await treeHash(live.dir);
    const { 'backup-status.json': _b, ...expected } = before;
    void _a;
    void _b;
    expect(after).toEqual(expected);
  });

  it('a failed restore into an empty folder leaves it empty, so a re-run is possible', async () => {
    const backup = await runBackup(options({ recipient: null, unencrypted: true }));
    const to = path.join(root, 'empty');
    await mkdir(to);
    const refused = await restoreBackup({ file: backup.file!, to, log: quiet() }); // missing --unencrypted
    expect(refused.ok).toBe(false);
    expect(await readdir(to)).toEqual([]);
    expect((await restoreBackup({ file: backup.file!, to, log: quiet(), allowUnencrypted: true })).ok).toBe(true);
  });
});

describe('isInside', () => {
  it('names starting with two dots are inside', () => {
    expect(isInside('/a/..foo', '/a')).toBe(true);
    expect(isInside('/a/..', '/a')).toBe(false);
    expect(isInside('/b', '/a')).toBe(false);
    expect(isInside('/a', '/a')).toBe(true);
    expect(isInside('/ab', '/a')).toBe(false);
  });

  it('resolves links, also for paths that do not exist yet', async () => {
    const real = path.join(root, 'real');
    await mkdir(real);
    await symlink(real, path.join(root, 'link'));
    expect(await isInsideReal(path.join(root, 'link', 'new', 'deeper'), real)).toBe(true);
    expect(isInside(path.join(root, 'link', 'new'), real)).toBe(false);
  });
});
