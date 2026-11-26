import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { asc } from 'drizzle-orm';
import { createClient } from '@libsql/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb } from '@/db';
import { candidates } from '@/db/schema';
import { runBackup, type BackupOptions } from './backup';
import type { Log } from './log';
import { restoreBackup, verifyBackup } from './restore';
import { closeDb, keyOptions, makeKey, makeLive, treeHash, type Live, type TestKey } from './test-support/fixture';
import { buildTarGz } from './test-support/tar-builder';

const run = promisify(execFile);
const T0 = Date.UTC(2026, 10, 26, 2, 0, 0);

const quiet = (): Log & { lines: string[] } => {
  const lines: string[] = [];
  return { lines, info: (l) => lines.push(l), error: (l) => lines.push(`ERR ${l}`) };
};

let keys: string;
let key: TestKey;
beforeAll(async () => {
  keys = await mkdtemp(path.join(os.tmpdir(), 'hr-restore-keys-'));
  key = await makeKey(keys);
});
afterAll(() => rm(keys, { recursive: true, force: true }));

let root: string;
let live: Live;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'hr-restore-test-'));
  live = await makeLive(root);
  return () => rm(root, { recursive: true, force: true });
});

function backupOptions(patch: Partial<BackupOptions> = {}): BackupOptions {
  return {
    dbUrl: live.dbUrl,
    uploadDir: live.uploadDir,
    backupDir: path.join(root, 'backups'),
    statusFile: path.join(root, 'status.json'),
    recipient: null,
    unencrypted: true,
    keep: 14,
    uploadCommand: null,
    now: () => T0,
    log: quiet(),
    ...patch,
  };
}

/** Unpacks an unencrypted copy into a folder, so a test can change it and pack it again. */
async function unpack(file: string): Promise<string> {
  const dir = await mkdtemp(path.join(root, 'unpacked-'));
  await run('tar', ['-x', '-z', '-f', file, '-C', dir]);
  return dir;
}

async function repack(dir: string, out: string): Promise<void> {
  const files = (await readdir(path.join(dir, 'uploads'), { recursive: true, withFileTypes: true })).filter((e) => e.isFile());
  const names = ['hr.db', 'manifest.json', ...files.map((e) => path.relative(dir, path.join(e.parentPath, e.name)))];
  await run('tar', ['-c', '-z', '-f', out, '-C', dir, ...names], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
}

describe('restore', () => {
  it('restores a copy that the app can open: same candidates, same document bytes; live data untouched', async () => {
    const backup = await runBackup(
      backupOptions({ unencrypted: false, recipient: key.recipient }),
    );
    expect(backup.ok).toBe(true);
    const before = await treeHash(live.dir);
    const to = path.join(root, 'restored here');
    const log = quiet();
    const result = await restoreBackup({ file: backup.file!, to, ...keyOptions(key), log });
    expect(result.error).toBeNull();
    expect(result.ok).toBe(true);
    expect(log.lines).toContain(`  HR_DB_URL=file:${path.join(to, 'hr.db')}`);
    expect(log.lines).toContain(`  HR_UPLOAD_DIR=${path.join(to, 'uploads')}`);

    const liveDb = createDb(live.dbUrl);
    const restoredDb = createDb(`file:${path.join(to, 'hr.db')}`);
    try {
      const a = await liveDb.select().from(candidates).orderBy(asc(candidates.id));
      const b = await restoredDb.select().from(candidates).orderBy(asc(candidates.id));
      expect(b).toEqual(a);
      expect(b.length).toBe(2);
    } finally {
      closeDb(liveDb);
      closeDb(restoredDb);
    }
    for (const d of live.documents) {
      expect(await readFile(path.join(to, 'uploads', d.storedPath))).toEqual(await readFile(path.join(live.uploadDir, d.storedPath)));
    }
    const { 'hr.db': _db, ...rest } = await treeHash(live.dir);
    const { 'hr.db': _db2, ...restBefore } = before;
    void _db;
    void _db2;
    expect(rest).toEqual(restBefore);
    expect((await treeHash(live.dir))['hr.db']).toBe(before['hr.db']);
  });

  it('refuses a non-empty target and leaves it untouched', async () => {
    const backup = await runBackup(backupOptions());
    const to = path.join(root, 'occupied');
    await mkdir(to);
    await writeFile(path.join(to, 'precious.txt'), 'do not touch');
    const result = await restoreBackup({ file: backup.file!, to, log: quiet(), allowUnencrypted: true });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/не пуста/);
    expect(await readdir(to)).toEqual(['precious.txt']);
  });

  it('verify leaves no folder behind and the live data byte-identical', async () => {
    const backup = await runBackup(backupOptions());
    const before = await treeHash(live.dir);
    const temps = path.join(root, 'temps');
    await mkdir(temps);
    const result = await verifyBackup({ file: backup.file!, log: quiet(), workDir: temps, allowUnencrypted: true });
    expect(result.ok).toBe(true);
    expect(await treeHash(live.dir)).toEqual(before);
    expect(await readdir(temps)).toEqual([]);
  });

  it('a manifest whose row count was changed fails exactly that check', async () => {
    const backup = await runBackup(backupOptions());
    const dir = await unpack(backup.file!);
    const manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
    manifest.tables.candidates += 1;
    await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
    const forged = path.join(root, 'forged.tar.gz');
    await repack(dir, forged);
    const result = await verifyBackup({ file: forged, log: quiet(), allowUnencrypted: true });
    expect(result.ok).toBe(false);
    expect(result.checks.filter((c) => !c.ok).map((c) => c.id)).toEqual(['rowCounts']);
    expect(result.checks.find((c) => c.id === 'rowCounts')?.detail).toContain('candidates');
  });

  it('a changed database or a removed upload fails the matching checks', async () => {
    const backup = await runBackup(backupOptions());
    const dir = await unpack(backup.file!);
    await rm(path.join(dir, 'uploads', live.documents[1].storedPath));
    const db = await readFile(path.join(dir, 'hr.db'));
    db[db.length - 1] ^= 0xff;
    await writeFile(path.join(dir, 'hr.db'), db);
    const forged = path.join(root, 'forged.tar.gz');
    await repack(dir, forged);
    const result = await verifyBackup({ file: forged, log: quiet(), allowUnencrypted: true });
    expect(result.ok).toBe(false);
    const failed = result.checks.filter((c) => !c.ok).map((c) => c.id);
    expect(failed).toEqual(expect.arrayContaining(['sha256', 'documents', 'uploads']));
  });

  it('a manifest with malformed migrations is refused', async () => {
    const backup = await runBackup(backupOptions());
    const dir = await unpack(backup.file!);
    const manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
    manifest.migrations = [{ hash: 1 }];
    await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
    const forged = path.join(root, 'forged.tar.gz');
    await repack(dir, forged);
    const result = await verifyBackup({ file: forged, log: quiet(), allowUnencrypted: true });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/manifest\.json/);
  });

  it('an unreadable documents table fails the documents check (not "no documents")', async () => {
    const backup = await runBackup(backupOptions());
    const dir = await unpack(backup.file!);
    const c = createClient({ url: `file:${path.join(dir, 'hr.db')}` });
    await c.execute('PRAGMA foreign_keys = OFF');
    await c.execute('ALTER TABLE documents RENAME TO documents_gone');
    c.close();
    const forged = path.join(root, 'forged.tar.gz');
    await repack(dir, forged);
    const result = await verifyBackup({ file: forged, log: quiet(), allowUnencrypted: true });
    const documents = result.checks.find((x) => x.id === 'documents');
    expect(documents).toMatchObject({ ok: false });
    expect(documents?.detail).toMatch(/не читается/);
  });

  describe('archive safety', () => {
    const base = () => [
      { name: 'hr.db', data: 'x' },
      { name: 'manifest.json', data: '{}' },
    ];
    const hostile: Record<string, Parameters<typeof buildTarGz>[0]> = {
      'parent path': [...base(), { name: '../evil', data: 'evil' }],
      'parent path inside uploads': [...base(), { name: 'uploads/../../evil', data: 'evil' }],
      'absolute path': [...base(), { name: '/tmp/evil-absolute', data: 'evil' }],
      'unexpected top-level file': [...base(), { name: 'evil.sh', data: 'evil' }],
      'symlink in uploads': [...base(), { name: 'uploads/link', type: 'symlink', target: '/etc' }],
      'hard link in uploads': [...base(), { name: 'uploads/hard', type: 'hardlink', target: '/etc/passwd' }],
      'duplicate hr.db': [...base(), { name: 'hr.db', data: 'y' }],
      'missing manifest': [{ name: 'hr.db', data: 'x' }],
    };
    for (const [label, entries] of Object.entries(hostile)) {
      it(`refuses an archive with a ${label}; nothing is written`, async () => {
        const file = path.join(root, 'hostile.tar.gz');
        await writeFile(file, buildTarGz(entries));
        const parent = path.join(root, 'restore-parent');
        const to = path.join(parent, 'target');
        const result = await restoreBackup({ file, to, log: quiet(), allowUnencrypted: true });
        expect(result.ok).toBe(false);
        expect(result.error).toMatch(/отклонён/);
        // The target this run created is removed again; nothing else appeared.
        expect(await readdir(parent)).toEqual([]);
        expect(await readdir(root)).not.toContain('evil');
      });
    }
  });

  it('refuses a file that is neither gzip nor age', async () => {
    const file = path.join(root, 'junk.age');
    await writeFile(file, 'not a backup at all');
    const result = await verifyBackup({ file, ...keyOptions(key), log: quiet() });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/не копия HRmanager/);
  });
});
