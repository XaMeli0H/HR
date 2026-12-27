import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { spawn } from 'node:child_process';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadIdentity, promptHidden } from './age';
import { runBackup, type BackupOptions } from './backup';
import { pruneBackups, removeStalePartials } from './files';
import { acquireLock, releaseLock } from './lock';
import { CancelledError, type Log } from './log';
import { activeChildCount, waitForChildren } from './proc';
import { restoreBackup, verifyBackup } from './restore';
import { keyOptions, makeKey, makeLive, treeHash, type Live, type TestKey } from './test-support/fixture';

/** Fix round 2: process groups, locks, prompts, pruning pools, identity size, env hygiene, truncation. */

const T0 = Date.UTC(2026, 10, 26, 2, 0, 0);
const quiet = (): Log & { lines: string[] } => {
  const lines: string[] = [];
  return { lines, info: (l) => lines.push(l), error: (l) => lines.push(`ERR ${l}`) };
};

let keys: string;
let key: TestKey;
beforeAll(async () => {
  keys = await mkdtemp(path.join(os.tmpdir(), 'hr-hard-keys-'));
  key = await makeKey(keys);
});
afterAll(() => rm(keys, { recursive: true, force: true }));

let root: string;
let live: Live;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'hr-hard-'));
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

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('upload command in its own process group', () => {
  it('a wrapper script whose child hangs is stopped at the timeout, with everything it started', async () => {
    const pidFile = path.join(root, 'sleep.pid');
    const wrapper = await script('upload.sh', `sleep 60 &\necho $! > "${pidFile}"\nwait`);
    const started = Date.now();
    // 2 s, not less: the wrapper must have time to start its child and write the
    // pid file even while the rest of the suite loads the machine.
    // The wrapper is handed to /bin/sh rather than launched as a program itself: the first
    // launch of a program file written a moment ago can be held up by the system (on macOS
    // 0.15–0.4 s as a rule; on a busy machine about one launch in three hundred took over
    // 2 s), and that would come out of these two seconds.
    const result = await runBackup(options({ uploadCommand: `/bin/sh "${wrapper}" {file}`, uploadTimeoutMs: 2000 }));
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(result.ok).toBe(false);
    expect(result.status).toMatchObject({ uploaded: false });
    expect(result.status.error).toMatch(/не закончилась/);
    const sleepPid = Number((await readFile(pidFile, 'utf8')).trim());
    for (let i = 0; i < 40 && isAlive(sleepPid); i++) await new Promise((r) => setTimeout(r, 50));
    expect(isAlive(sleepPid)).toBe(false);
    await waitForChildren();
    expect(activeChildCount()).toBe(0);
  }, 20_000);

  it('the upload command does not see the identity passphrase or file', async () => {
    const dump = path.join(root, 'env.txt');
    const upload = await script('env-upload.sh', `env > "${dump}"`);
    const env = { ...process.env, HR_BACKUP_IDENTITY_PASSPHRASE: 'secret words', HR_BACKUP_IDENTITY_FILE: '/key' };
    const result = await runBackup(options({ uploadCommand: `${upload} {file}`, env }));
    expect(result.ok).toBe(true);
    const seen = await readFile(dump, 'utf8');
    expect(seen).not.toMatch(/HR_BACKUP_IDENTITY/);
    expect(seen).not.toContain('secret words');
  });
});

describe('upload template and pruning', () => {
  it('a broken upload template is refused before any archive is made', async () => {
    const result = await runBackup(options({ uploadCommand: 'rclone copy "{file} remote:x' }));
    expect(result.ok).toBe(false);
    expect(result.status.error).toMatch(/кавычка/);
    expect(await readdir(path.join(root, 'backups')).catch(() => [])).toEqual([]);
  });

  it('old copies are pruned even when the upload fails', async () => {
    const fail = await script('fail.sh', 'exit 4');
    for (const h of [0, 1, 2]) {
      const r = await runBackup(options({ keep: 2, uploadCommand: `${fail} {file}`, now: () => T0 + h * 3_600_000 }));
      expect(r.ok).toBe(false);
    }
    expect(await readdir(path.join(root, 'backups'))).toEqual(['hr-backup-20261126-030000.tar.gz.age', 'hr-backup-20261126-040000.tar.gz.age']);
  });

  it('encrypted copies and unencrypted experiments are kept in separate pools', async () => {
    const dir = path.join(root, 'pool');
    await mkdir(dir);
    const names = [
      'hr-backup-20261120-020000.tar.gz.age',
      'hr-backup-20261121-020000.tar.gz.age',
      'hr-backup-20261122-020000.tar.gz.age',
      'hr-backup-20261123-020000.tar.gz',
      'hr-backup-20261124-020000.tar.gz',
      'hr-backup-20261125-020000.tar.gz',
    ];
    for (const n of names) await writeFile(path.join(dir, n), 'x');
    await pruneBackups(dir, 2);
    expect((await readdir(dir)).sort()).toEqual([
      'hr-backup-20261121-020000.tar.gz.age',
      'hr-backup-20261122-020000.tar.gz.age',
      'hr-backup-20261124-020000.tar.gz',
      'hr-backup-20261125-020000.tar.gz',
    ]);
  });

  it('removes only old partial files named like ours', async () => {
    const dir = path.join(root, 'partials');
    await mkdir(dir);
    const old = 'hr-backup-20261120-020000.tar.gz.age.partial';
    const fresh = 'hr-backup-20261126-020000.tar.gz.age.partial';
    const other = 'notes.partial';
    for (const n of [old, fresh, other]) await writeFile(path.join(dir, n), 'x');
    const past = new Date(Date.now() - 7 * 3_600_000);
    for (const n of [old, other]) await utimes(path.join(dir, n), past, past);
    await removeStalePartials(dir, Date.now());
    expect((await readdir(dir)).sort()).toEqual([fresh, other].sort());
  });
});

describe('one run at a time', () => {
  it('a second run refuses while the first holds the lock; the lock is released afterwards', async () => {
    const lockFile = path.join(live.dir, '.hr-backup.lock');
    const held = await acquireLock(lockFile);
    const result = await runBackup(options());
    expect(result.ok).toBe(false);
    expect(result.status.error).toMatch(/Другой запуск копии уже идёт/);
    expect(await readdir(path.join(root, 'backups')).catch(() => [])).toEqual([]);
    await releaseLock(held);
    expect((await runBackup(options())).ok).toBe(true);
    await expect(stat(lockFile)).rejects.toThrow();
  });

  it("a crashed run's lock (process gone) is taken over, and its old temp folder removed", async () => {
    const dead = spawn(process.execPath, ['-e', '']);
    const pid = dead.pid!;
    await new Promise((r) => dead.on('close', r));
    await writeFile(path.join(live.dir, '.hr-backup.lock'), JSON.stringify({ pid, startedAt: 1 }));
    const crashed = path.join(live.dir, '.hr-backup-tmp-Crash1');
    await mkdir(crashed);
    await writeFile(path.join(crashed, 'hr.db'), 'plaintext');
    const past = new Date(Date.now() - 2 * 3_600_000);
    await utimes(crashed, past, past);
    expect((await runBackup(options())).ok).toBe(true);
    await expect(stat(crashed)).rejects.toThrow();
  });
});

describe('passphrase prompt', () => {
  const io = () => {
    const input = new PassThrough();
    const output = new PassThrough();
    output.resume();
    return { input, output, isTTY: true };
  };

  it('returns the typed line', async () => {
    const t = io();
    const answer = promptHidden('?', t);
    t.input.write('my passphrase\r');
    expect(await answer).toBe('my passphrase');
  });

  it('Ctrl+C and Ctrl+D cancel', async () => {
    for (const key of ['\u0003', '\u0004']) {
      const t = io();
      const answer = promptHidden('?', t);
      t.input.write(key);
      await expect(answer).rejects.toBeInstanceOf(CancelledError);
    }
  });

  it('a cancelled prompt during restore leaves no target folder behind', async () => {
    const backup = await runBackup(options());
    const to = path.join(root, 'restore-target');
    const result = await restoreBackup({
      file: backup.file!,
      to,
      identityFile: key.identityFile,
      passphrase: async () => {
        throw new CancelledError();
      },
      log: quiet(),
    });
    expect(result).toMatchObject({ ok: false, cancelled: true });
    await expect(stat(to)).rejects.toThrow();
    expect((await readdir(root)).filter((n) => n.startsWith('.hr-restore-tmp-'))).toEqual([]);
  });
});

describe('identity and copy files', () => {
  it('a large file given as identity is refused without reading it', async () => {
    const big = path.join(root, 'big.bin');
    await writeFile(big, Buffer.alloc(65 * 1024));
    await expect(loadIdentity(big, async () => '')).rejects.toThrow(/не файл ключа/);
  });

  it('a multi-chunk copy cut exactly at a 64 KiB chunk boundary fails verify as damaged', async () => {
    await mkdir(path.join(live.uploadDir, '55'), { recursive: true });
    const { randomBytes } = await import('node:crypto');
    await writeFile(path.join(live.uploadDir, '55', 'scan.bin'), randomBytes(300 * 1024));
    const backup = await runBackup(options());
    const bytes = await readFile(backup.file!);
    const headerEnd = bytes.indexOf('\n', bytes.indexOf('\n---')+1) + 1;
    const payloadStart = headerEnd + 16; // 16-byte nonce
    const cut = payloadStart + 2 * (64 * 1024 + 16);
    expect(bytes.length).toBeGreaterThan(cut + 64 * 1024);
    const file = path.join(root, 'cut.tar.gz.age');
    await writeFile(file, bytes.subarray(0, cut));
    const result = await verifyBackup({ file, ...keyOptions(key), log: quiet() });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/повреждён или обрезан/);
  });

  it('a relative copy path with a colon is handed to tar as an absolute path', async () => {
    const backup = await runBackup(options({ unencrypted: true, recipient: null }));
    const odd = path.join(root, 'copy:with-colon.tar.gz');
    await writeFile(odd, await readFile(backup.file!));
    const rel = path.relative(process.cwd(), odd);
    const result = await verifyBackup({ file: rel, allowUnencrypted: true, log: quiet() });
    expect(result.ok).toBe(true);
  });

  it('several verifies at once in the same work folder do not trip over each other', async () => {
    const backup = await runBackup(options());
    const work = path.join(root, 'shared-work');
    await mkdir(work);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => verifyBackup({ file: backup.file!, ...keyOptions(key), log: quiet(), workDir: work })),
    );
    expect(results.map((r) => r.error)).toEqual(Array(6).fill(null));
    expect(await readdir(work)).toEqual([]);
  });

  it('verify and restore leave the live data byte-identical', async () => {
    const backup = await runBackup(options());
    const before = await treeHash(live.dir);
    expect((await verifyBackup({ file: backup.file!, ...keyOptions(key), log: quiet() })).ok).toBe(true);
    expect((await restoreBackup({ file: backup.file!, to: path.join(root, 'r'), ...keyOptions(key), log: quiet() })).ok).toBe(true);
    expect(await treeHash(live.dir)).toEqual(before);
  });
});
