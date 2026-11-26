import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { readBackupStatus } from '@/features/settings/backup-status';
import { parseRestoreArgs } from './restore';
import { makeLive, type Live } from './test-support/fixture';

/**
 * The three entry points as the operator runs them: `node --import tsx <script>`, settings
 * only through the environment, results only through exit codes, output and files.
 * The key here is made by the real keygen command, at the production scrypt work factor.
 */

const REPO = path.resolve(import.meta.dirname, '../..');
const PASSPHRASE = 'cli test passphrase';

type Run = { code: number; stdout: string; stderr: string };
function cli(script: string, args: string[], env: Record<string, string>): Promise<Run> {
  return new Promise((resolve) => {
    // Only the variables a test sets, plus what node needs: nothing leaks in from the caller.
    const base = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', TMPDIR: process.env.TMPDIR ?? os.tmpdir() };
    execFile(process.execPath, ['--import', 'tsx', path.join(REPO, 'src/ops', script), ...args], { cwd: REPO, env: { ...base, ...env } as unknown as NodeJS.ProcessEnv, encoding: 'utf8' }, (error, stdout: string, stderr: string) =>
      resolve({ code: error ? ((error as { code?: number }).code ?? 1) : 0, stdout, stderr }),
    );
  });
}

let root: string;
let live: Live;
let env: Record<string, string>;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'hr-cli-'));
  live = await makeLive(root);
  env = { HR_DB_URL: live.dbUrl, HR_UPLOAD_DIR: live.uploadDir, HR_BACKUP_DIR: path.join(root, 'backups') };
  return () => rm(root, { recursive: true, force: true });
});

describe('command line', () => {
  it('keygen → backup → verify → restore, with the env wiring and exit codes', async () => {
    const keyFile = path.join(root, 'owner-key.age');
    const keygen = await cli('keygen.ts', ['--out', keyFile], { HR_BACKUP_IDENTITY_PASSPHRASE: PASSPHRASE });
    expect(keygen.code).toBe(0);
    const recipient = keygen.stdout.split('\n').find((l) => l.startsWith('age1'))!;
    expect((await stat(keyFile)).mode & 0o777).toBe(0o600);
    // Production work factor (18), as written by the real command.
    expect(Buffer.from((await readFile(keyFile, 'utf8')).split('\n').slice(1, -2).join(''), 'base64').toString('latin1')).toMatch(/scrypt \S+ 18\n/);
    expect((await cli('keygen.ts', ['--out', keyFile], { HR_BACKUP_IDENTITY_PASSPHRASE: PASSPHRASE })).code).toBe(1);

    const backup = await cli('backup.ts', [], { ...env, HR_BACKUP_AGE_RECIPIENT: recipient });
    expect(backup.code).toBe(0);
    expect(backup.stdout).toMatch(/Готово: копия .*\.tar\.gz\.age создана\./);
    const status = await readBackupStatus(path.join(live.dir, 'backup-status.json'));
    expect(status).toMatchObject({ ok: true, encrypted: true });
    const copy = path.join(root, 'backups', (await readdir(path.join(root, 'backups')))[0]);

    const verifyEnv = { HR_BACKUP_IDENTITY_FILE: keyFile, HR_BACKUP_IDENTITY_PASSPHRASE: PASSPHRASE };
    const verify = await cli('restore.ts', ['verify', copy], verifyEnv);
    expect(verify.code).toBe(0);
    expect(verify.stdout).toMatch(/все проверки пройдены/);

    expect((await cli('restore.ts', ['verify', copy], { ...verifyEnv, HR_BACKUP_IDENTITY_PASSPHRASE: 'wrong one' })).code).toBe(1);
    expect((await cli('restore.ts', ['verify', copy], {})).stderr).toMatch(/--identity/);

    const to = path.join(root, 'restored');
    const restore = await cli('restore.ts', ['restore', copy, '--to', to, '--identity', keyFile], {
      ...env,
      HR_BACKUP_IDENTITY_PASSPHRASE: PASSPHRASE,
    });
    expect(restore.code).toBe(0);
    expect(restore.stdout).toContain(`HR_DB_URL=file:${path.join(to, 'hr.db')}`);
    // Into the live data folder: refused (the live folders come from HR_DB_URL / HR_UPLOAD_DIR).
    const intoLive = await cli('restore.ts', ['restore', copy, '--to', path.join(live.dir, 'x'), '--identity', keyFile], {
      ...env,
      HR_BACKUP_IDENTITY_PASSPHRASE: PASSPHRASE,
    });
    expect(intoLive.code).toBe(1);
    expect(intoLive.stderr).toMatch(/рабочие данные/);
  }, 60_000);

  it('refusals exit 1 and are recorded in the status', async () => {
    const none = await cli('backup.ts', [], env);
    expect(none.code).toBe(1);
    expect(none.stderr).toMatch(/HR_BACKUP_AGE_RECIPIENT/);
    const badKeep = await cli('backup.ts', [], { ...env, HR_BACKUP_KEEP: '0' });
    expect(badKeep.code).toBe(1);
    expect((await readBackupStatus(path.join(live.dir, 'backup-status.json')))?.error).toMatch(/HR_BACKUP_KEEP/);
    expect((await cli('backup.ts', ['--force'], env)).code).toBe(1);
    expect((await cli('restore.ts', [], {})).code).toBe(1);
    expect((await cli('restore.ts', ['verify'], {})).stderr).toMatch(/Использование/);
    expect((await cli('keygen.ts', [], {})).code).toBe(1);
    // keygen without a terminal and without the variable: a clear refusal, no hang.
    const noTty = await cli('keygen.ts', ['--out', path.join(root, 'k.age')], {});
    expect(noTty.code).toBe(1);
    expect(noTty.stderr).toMatch(/не из терминала/);
  }, 60_000);

  it('a plain archive is refused by verify without --unencrypted', async () => {
    expect((await cli('backup.ts', ['--unencrypted'], env)).code).toBe(0);
    const copy = path.join(root, 'backups', (await readdir(path.join(root, 'backups')))[0]);
    const refused = await cli('restore.ts', ['verify', copy], {});
    expect(refused.code).toBe(1);
    expect(refused.stderr).toMatch(/не зашифрован/);
    expect((await cli('restore.ts', ['verify', copy, '--unencrypted'], {})).code).toBe(0);
  }, 60_000);
});

describe('parseRestoreArgs', () => {
  it('reads positional file and options in any order', () => {
    expect(parseRestoreArgs(['c.age', '--identity', 'k', '--to', 'd'])).toEqual({ file: 'c.age', to: 'd', identity: 'k', workDir: null, unencrypted: false });
    expect(parseRestoreArgs(['--work-dir', 'w', '--unencrypted', 'c.tar.gz'])).toEqual({ file: 'c.tar.gz', to: null, identity: null, workDir: 'w', unencrypted: true });
    expect(parseRestoreArgs([])).toBeNull();
    expect(parseRestoreArgs(['a', 'b'])).toBeNull();
    expect(parseRestoreArgs(['a', '--to'])).toBeNull();
    expect(parseRestoreArgs(['a', '--force'])).toBeNull();
  });
});

describe('env file hygiene', () => {
  it('ignores key files at the repository root', async () => {
    const ignore = await readFile(path.join(REPO, '.gitignore'), 'utf8');
    expect(ignore).toMatch(/^hr-backup-key\*$/m);
    expect(ignore).toMatch(/^\*\.age$/m);
    await writeFile(path.join(root, 'unused'), '');
  });
});
