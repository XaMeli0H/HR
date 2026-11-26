import { execFile } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { Decrypter } from 'age-encryption';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { createClient, type Transaction } from '@libsql/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readBackupStatus } from '@/features/settings/backup-status';
import { backupOptionsFromEnv, runBackup, type BackupOptions } from './backup';
import { BACKUP_FILE_PATTERN } from './files';
import type { Log } from './log';
import { verifyBackup } from './restore';
import { loadIdentity, MESSAGES } from './age';
import { keyOptions, makeKey, makeLive, treeHash, UNIQUE_NAME, type Live, type TestKey } from './test-support/fixture';

const run = promisify(execFile);
const T0 = Date.UTC(2026, 10, 26, 2, 0, 0);

function memoryLog(): Log & { lines: string[] } {
  const lines: string[] = [];
  return { lines, info: (l) => lines.push(l), error: (l) => lines.push(`ERR ${l}`) };
}

// One real key pair (passphrase-protected) and one other key for the whole file.
let keys: string;
let key: TestKey;
let otherKey: TestKey;
beforeAll(async () => {
  keys = await mkdtemp(path.join(os.tmpdir(), 'hr-keys-'));
  key = await makeKey(keys, 'owner.age');
  otherKey = await makeKey(keys, 'other.txt', null);
});
afterAll(async () => {
  await rm(keys, { recursive: true, force: true });
});

let root: string;
let live: Live;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'hr-backup-'));
  live = await makeLive(root);
  return () => rm(root, { recursive: true, force: true });
});

function options(patch: Partial<BackupOptions> = {}): BackupOptions {
  return {
    dbUrl: live.dbUrl,
    uploadDir: live.uploadDir,
    backupDir: path.join(root, 'backups dir'),
    statusFile: path.join(live.dir, 'backup-status.json'),
    recipient: key.recipient,
    unencrypted: false,
    keep: 14,
    uploadCommand: null,
    now: () => T0,
    log: memoryLog(),
    ...patch,
  };
}

async function backupFiles(dir: string): Promise<string[]> {
  return (await readdir(dir).catch(() => [] as string[])).sort();
}

describe('backupOptionsFromEnv', () => {
  it('reads defaults', () => {
    const r = backupOptionsFromEnv({ HR_BACKUP_AGE_RECIPIENT: ' ABC ' }, []);
    expect(r).toMatchObject({
      ok: true,
      options: {
        dbUrl: 'file:./data/hr.db',
        uploadDir: path.resolve('data/uploads'),
        backupDir: path.resolve('data/backups'),
        statusFile: path.resolve('data/backup-status.json'),
        recipient: 'ABC',
        unencrypted: false,
        keep: 14,
        uploadCommand: null,
      },
    });
  });

  it('takes every variable and the --unencrypted flag', () => {
    const r = backupOptionsFromEnv(
      {
        HR_DB_URL: 'file:/srv/hr/hr.db',
        HR_UPLOAD_DIR: '/srv/hr/up',
        HR_BACKUP_DIR: '/srv/b',
        HR_BACKUP_KEEP: '3',
        HR_BACKUP_UPLOAD_CMD: 'rclone copy {file} r:b',
        HR_BACKUP_STATUS_FILE: '/srv/s.json',
      },
      ['--unencrypted'],
    );
    expect(r).toMatchObject({
      ok: true,
      options: { dbUrl: 'file:/srv/hr/hr.db', uploadDir: '/srv/hr/up', backupDir: '/srv/b', keep: 3, recipient: null, unencrypted: true, uploadCommand: 'rclone copy {file} r:b', statusFile: '/srv/s.json' },
    });
  });

  it('refuses a bad HR_BACKUP_KEEP and unknown arguments', () => {
    for (const keep of ['0', '-1', 'abc', '1.5']) {
      expect(backupOptionsFromEnv({ HR_BACKUP_KEEP: keep }, [])).toMatchObject({ ok: false, error: expect.stringContaining('HR_BACKUP_KEEP') });
    }
    expect(backupOptionsFromEnv({}, ['--force'])).toMatchObject({ ok: false, error: expect.stringContaining('--force') });
  });
});

describe('backup without encryption', () => {
  it('refuses without a recipient and without --unencrypted: nothing written, status explains', async () => {
    const before = await treeHash(live.dir);
    const result = await runBackup(options({ recipient: null }));
    expect(result.ok).toBe(false);
    expect(await backupFiles(path.join(root, 'backups dir'))).toEqual([]);
    const status = await readBackupStatus(path.join(live.dir, 'backup-status.json'));
    expect(status).toMatchObject({ ok: false, lastSuccessAt: null, file: null });
    expect(status?.error).toContain('HR_BACKUP_AGE_RECIPIENT');
    const { 'backup-status.json': _s, ...after } = await treeHash(live.dir);
    void _s;
    expect(after).toEqual(before);
  });

  it('with --unencrypted it works and the status says so', async () => {
    const result = await runBackup(options({ recipient: null, unencrypted: true }));
    expect(result.ok).toBe(true);
    expect(result.file).toMatch(/hr-backup-20261126-020000\.tar\.gz$/);
    const status = await readBackupStatus(path.join(live.dir, 'backup-status.json'));
    expect(status).toMatchObject({ ok: true, encrypted: false, uploaded: null, error: null, lastSuccessAt: T0, lastRunAt: T0 });
    const verified = await verifyBackup({ file: result.file!, log: memoryLog(), allowUnencrypted: true });
    expect(verified.checks.filter((c) => !c.ok)).toEqual([]);
    expect(verified.ok).toBe(true);
  });

  it('works when the uploads folder does not exist yet', async () => {
    const result = await runBackup(options({ recipient: null, unencrypted: true, uploadDir: path.join(root, 'no-uploads') }));
    expect(result.ok).toBe(true);
    const verified = await verifyBackup({ file: result.file!, log: memoryLog(), allowUnencrypted: true });
    // The database still lists two documents whose files are not in this (empty) uploads folder.
    expect(verified.ok).toBe(true);
    expect(verified.warnings.length).toBeGreaterThan(0);
  });

  it('a document row whose file is missing: the copy is made, the problem is recorded and reported', async () => {
    await unlink(path.join(live.uploadDir, live.documents[0].storedPath));
    const log = memoryLog();
    const result = await runBackup(options({ recipient: null, unencrypted: true, log }));
    expect(result.ok).toBe(true);
    expect(result.status.warning).toContain('1');
    expect(log.lines.join('\n')).toContain(live.documents[0].storedPath);
    const verified = await verifyBackup({ file: result.file!, log: memoryLog(), allowUnencrypted: true });
    expect(verified.ok).toBe(true);
    expect(verified.warnings.join('\n')).toContain(String(live.documents[0].id));
  });

  it('refuses a database URL that is not an existing local file, without creating it', async () => {
    const missing = path.join(root, 'nowhere', 'hr.db');
    const result = await runBackup(options({ recipient: null, unencrypted: true, dbUrl: `file:${missing}`, statusFile: path.join(root, 's.json') }));
    expect(result.ok).toBe(false);
    expect(result.status.error).toMatch(/не найден/);
    await expect(stat(path.dirname(missing))).rejects.toThrow();
  });

  it('refuses a backup folder inside the uploads folder', async () => {
    const result = await runBackup(options({ recipient: null, unencrypted: true, backupDir: path.join(live.uploadDir, 'b') }));
    expect(result.ok).toBe(false);
    await expect(stat(path.join(live.uploadDir, 'b'))).rejects.toThrow();
  });

  it('pruning keeps the newest copies and never touches other files', async () => {
    const dir = path.join(root, 'backups dir');
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'notes.txt'), 'keep me');
    await writeFile(path.join(dir, 'hr-backup-old.tar.gz'), 'keep me too');
    for (const h of [0, 1, 2]) {
      const r = await runBackup(options({ recipient: null, unencrypted: true, keep: 2, now: () => T0 + h * 3_600_000 }));
      expect(r.ok).toBe(true);
    }
    expect(await backupFiles(dir)).toEqual([
      'hr-backup-20261126-030000.tar.gz',
      'hr-backup-20261126-040000.tar.gz',
      'hr-backup-old.tar.gz',
      'notes.txt',
    ]);
  });

  it('never overwrites an existing copy with the same name', async () => {
    expect((await runBackup(options({ recipient: null, unencrypted: true }))).ok).toBe(true);
    const first = await readFile(path.join(root, 'backups dir', 'hr-backup-20261126-020000.tar.gz'));
    const second = await runBackup(options({ recipient: null, unencrypted: true }));
    expect(second.ok).toBe(false);
    expect(await readFile(path.join(root, 'backups dir', 'hr-backup-20261126-020000.tar.gz'))).toEqual(first);
  });

  it("leaves another run's partial file alone", async () => {
    const dir = path.join(root, 'backups dir');
    await mkdir(dir, { recursive: true });
    const other = path.join(dir, 'hr-backup-20261126-020000.tar.gz.partial');
    await writeFile(other, 'being written by another run');
    const result = await runBackup(options({ recipient: null, unencrypted: true }));
    expect(result.ok).toBe(false);
    expect(await readFile(other, 'utf8')).toBe('being written by another run');
  });

  it('a failure after a success keeps lastSuccessAt', async () => {
    expect((await runBackup(options({ recipient: null, unencrypted: true }))).ok).toBe(true);
    const failed = await runBackup(options({ recipient: null, now: () => T0 + 86_400_000 }));
    expect(failed.ok).toBe(false);
    expect(await readBackupStatus(path.join(live.dir, 'backup-status.json'))).toMatchObject({
      ok: false,
      lastRunAt: T0 + 86_400_000,
      lastSuccessAt: T0,
    });
  });

  it('a snapshot taken while a write transaction is open is consistent', async () => {
    const writer = createClient({ url: live.dbUrl });
    let tx: Transaction | undefined;
    try {
      // A real open write transaction (a bare BEGIN through client.execute is not held by libsql).
      tx = await writer.transaction('write');
      await tx.execute("INSERT INTO candidates (firstName, lastName, country, stage, status, createdAt, updatedAt) VALUES ('Un', 'Committed', 'MD', 'search', 'active', 1, 1)");
      const result = await runBackup(options({ recipient: null, unencrypted: true }));
      expect(result.ok).toBe(true);
      const verified = await verifyBackup({ file: result.file!, log: memoryLog(), allowUnencrypted: true });
      expect(verified.ok).toBe(true);
      expect(verified.checks.map((c) => c.id)).toEqual(expect.arrayContaining(['integrity', 'foreignKeys', 'rowCounts']));
    } finally {
      await tx?.rollback().catch(() => {});
      writer.close();
    }
  });

  it('cleans its temp folder, also on failure, and leaves no partial file', async () => {
    await runBackup(options({ recipient: null, unencrypted: true }));
    await runBackup(options({ recipient: null, unencrypted: true, tar: path.join(root, 'no-such-tar') }));
    expect(await backupFiles(path.join(root, 'backups dir'))).toEqual(['hr-backup-20261126-020000.tar.gz']);
  });
});

describe('backup with age (real encryption and decryption)', () => {
  it('round trip: the file is age, hides the data, decrypts to the archive and verifies', async () => {
    const before = await treeHash(live.dir);
    const result = await runBackup(options());
    expect(result.ok).toBe(true);
    expect(path.basename(result.file!)).toMatch(BACKUP_FILE_PATTERN);
    expect(result.file).toMatch(/\.tar\.gz\.age$/);
    expect((await stat(result.file!)).mode & 0o777).toBe(0o600);

    const bytes = await readFile(result.file!);
    expect(bytes.subarray(0, 22).toString('latin1')).toBe('age-encryption.org/v1\n');
    expect(bytes.includes(Buffer.from(UNIQUE_NAME))).toBe(false);

    // Decrypts with the generated identity to a gzip'd tar with exactly our layout.
    const decrypter = new Decrypter();
    decrypter.addIdentity(await loadIdentity(key.identityFile, async () => key.passphrase!));
    const archive = Buffer.from(await decrypter.decrypt(new Uint8Array(bytes)));
    expect(gunzipSync(archive).includes(Buffer.from(UNIQUE_NAME))).toBe(true);
    const plain = path.join(root, 'plain.tar.gz');
    await writeFile(plain, archive);
    const { stdout } = await run('tar', ['-tzf', plain]);
    expect(stdout.trim().split('\n').sort()).toEqual(
      ['hr.db', 'manifest.json', ...live.documents.map((d) => `uploads/${d.storedPath}`)].sort(),
    );

    const status = await readBackupStatus(path.join(live.dir, 'backup-status.json'));
    expect(status).toMatchObject({ ok: true, encrypted: true, file: path.basename(result.file!), sizeBytes: bytes.length });
    expect(JSON.stringify(status)).not.toContain(key.recipient);

    const verified = await verifyBackup({ file: result.file!, ...keyOptions(key), log: memoryLog() });
    expect(verified.checks.filter((c) => !c.ok)).toEqual([]);
    expect(verified.checks.map((c) => c.id)).toEqual(['sha256', 'integrity', 'foreignKeys', 'rowCounts', 'documents', 'uploads']);
    expect(verified.ok).toBe(true);

    const { 'backup-status.json': _s, ...after } = await treeHash(live.dir);
    void _s;
    expect(after).toEqual(before);
  });

  it('flipping one byte (payload or header) or cutting the file makes verify fail as "damaged"', async () => {
    const result = await runBackup(options());
    const original = await readFile(result.file!);
    const temps = path.join(root, 'temps');
    await mkdir(temps);
    const damaged = path.join(root, 'damaged.tar.gz.age');
    const headerEnd = original.indexOf('\n---') + 1;
    const variants: Record<string, Buffer> = {
      'payload byte': Buffer.from(original).fill(original[original.length - 200] ^ 1, original.length - 200, original.length - 199),
      'header MAC byte': Buffer.from(original).fill(original[headerEnd + 6] === 0x41 ? 0x42 : 0x41, headerEnd + 6, headerEnd + 7),
      'cut off': original.subarray(0, original.length - 100),
      'cut at the header': original.subarray(0, 40),
    };
    for (const [label, bytes] of Object.entries(variants)) {
      await writeFile(damaged, bytes);
      const verified = await verifyBackup({ file: damaged, ...keyOptions(key), log: memoryLog(), tempRoot: temps });
      expect(verified.ok, label).toBe(false);
      expect(verified.error, label).toBe(MESSAGES.damaged);
      // The partly decrypted plaintext and the restore folder are gone, also on failure.
      expect(await readdir(temps)).toEqual([]);
    }
  });

  it('a copy for one key cannot be opened with another: clear message', async () => {
    const result = await runBackup(options());
    const verified = await verifyBackup({ file: result.file!, ...keyOptions(otherKey), log: memoryLog() });
    expect(verified.ok).toBe(false);
    expect(verified.error).toBe(MESSAGES.wrongKey);
  });

  it('a protected key file with the wrong passphrase: clear message', async () => {
    const result = await runBackup(options());
    const verified = await verifyBackup({ file: result.file!, identityFile: key.identityFile, passphrase: async () => 'not the passphrase', log: memoryLog() });
    expect(verified.ok).toBe(false);
    expect(verified.error).toBe(MESSAGES.wrongPassphrase);
  });

  it('a plain (unprotected) key file works too', async () => {
    const plainKey = await makeKey(root, 'plain.txt', null);
    const result = await runBackup(options({ recipient: plainKey.recipient }));
    expect((await verifyBackup({ file: result.file!, identityFile: plainKey.identityFile, log: memoryLog() })).ok).toBe(true);
  });

  it('verify of an encrypted copy without a key file explains what is needed', async () => {
    const result = await runBackup(options());
    const verified = await verifyBackup({ file: result.file!, log: memoryLog() });
    expect(verified.ok).toBe(false);
    expect(verified.error).toMatch(/--identity/);
  });

  it('a malformed recipient is refused before any work', async () => {
    for (const recipient of ['nobody@example.invalid', 'age1short', key.recipient.slice(0, -1) + (key.recipient.endsWith('q') ? 'p' : 'q')]) {
      const result = await runBackup(options({ recipient }));
      expect(result.ok).toBe(false);
      expect(result.status.error).toMatch(/HR_BACKUP_AGE_RECIPIENT/);
      expect(await backupFiles(path.join(root, 'backups dir'))).toEqual([]);
    }
  });

  it('a multi-megabyte archive streams in small chunks both ways', async () => {
    const big = path.join(live.uploadDir, '77');
    await mkdir(big, { recursive: true });
    for (let i = 0; i < 4; i++) await writeFile(path.join(big, `scan-${i}.bin`), randomBytes(3 * 1024 * 1024));
    let maxWrite = 0;
    let total = 0;
    const createOutput = (file: string) => {
      const out = createWriteStream(file, { flags: 'r+' });
      const write = out.write.bind(out);
      out.write = ((chunk: Buffer, ...rest: unknown[]) => {
        maxWrite = Math.max(maxWrite, chunk.length);
        total += chunk.length;
        return (write as (...a: unknown[]) => boolean)(chunk, ...rest);
      }) as typeof out.write;
      return out;
    };
    const result = await runBackup(options({ createOutput }));
    expect(result.ok).toBe(true);
    expect(total).toBeGreaterThan(12 * 1024 * 1024);
    expect(maxWrite).toBeLessThanOrEqual(256 * 1024);
    let maxRead = 0;
    let read = 0;
    const verified = await verifyBackup({
      file: result.file!,
      ...keyOptions(key),
      log: memoryLog(),
      onDecryptedChunk: (n) => {
        maxRead = Math.max(maxRead, n);
        read += n;
      },
    });
    expect(verified.ok).toBe(true);
    expect(read).toBeGreaterThan(12 * 1024 * 1024);
    expect(maxRead).toBeLessThanOrEqual(256 * 1024);
  }, 60_000);

  it('upload command gets the file path as one argument (with a space)', async () => {
    const received = path.join(root, 'received.json');
    const script = path.join(root, 'upload.mjs');
    await writeFile(script, `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(received)}, JSON.stringify(process.argv.slice(2)));`);
    const result = await runBackup(
      options({ uploadCommand: `"${process.execPath}" "${script}" {file} remote:bucket` }),
    );
    expect(result.ok).toBe(true);
    expect(JSON.parse(await readFile(received, 'utf8'))).toEqual([result.file, 'remote:bucket']);
    expect(result.file).toContain('backups dir');
    expect(result.status).toMatchObject({ ok: true, uploaded: true });
  });

  it('a failing upload fails the run, keeps the local copy, records uploaded: false', async () => {
    const result = await runBackup(
      options({ uploadCommand: `"${process.execPath}" -e "process.exit(3)" {file}` }),
    );
    expect(result.ok).toBe(false);
    expect(result.status).toMatchObject({ ok: false, uploaded: false, lastSuccessAt: null });
    expect(result.status.error).not.toContain(process.execPath);
    expect(await backupFiles(path.join(root, 'backups dir'))).toEqual(['hr-backup-20261126-020000.tar.gz.age']);
  });
});
