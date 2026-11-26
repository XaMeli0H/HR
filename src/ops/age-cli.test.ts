import { execFile, spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { beforeEach, describe, expect, it } from 'vitest';
import { runBackup, type BackupOptions } from './backup';
import type { Log } from './log';
import { verifyBackup } from './restore';
import { makeKey, makeLive, type Live } from './test-support/fixture';

/**
 * Interoperability with the standard `age` command-line tool (https://age-encryption.org):
 * our copies open with it, its files open with us, its keys work with our --identity, and
 * the README's fallback command works as written. Runs only where `age` and `age-keygen`
 * are on PATH; elsewhere the suite is skipped and says why.
 *
 * Our passphrase-protected key file with the CLI: the CLI only reads that passphrase from a
 * terminal (/dev/tty) and offers no non-interactive way. The test runs it without a
 * controlling terminal and checks that the CLI recognises the file as a passphrase-protected
 * identity and asks for the passphrase (as opposed to rejecting the format); actually
 * opening it with the passphrase is a manual check on the owner's computer.
 */

const run = promisify(execFile);
const has = (cmd: string) => spawnSync(cmd, ['--version'], { stdio: 'ignore' }).status === 0;
const AGE_CLI = has('age') && has('age-keygen');
const TITLE = AGE_CLI ? 'age command-line tool interoperability' : 'age command-line tool interoperability (skipped: age / age-keygen not on PATH)';

const quiet = (): Log => ({ info: () => {}, error: () => {} });

let root: string;
let live: Live;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'hr-agecli-'));
  live = await makeLive(root);
  return () => rm(root, { recursive: true, force: true });
});

function options(patch: Partial<BackupOptions>): BackupOptions {
  return {
    dbUrl: live.dbUrl,
    uploadDir: live.uploadDir,
    backupDir: path.join(root, 'backups'),
    statusFile: path.join(live.dir, 'backup-status.json'),
    recipient: null,
    unencrypted: false,
    keep: 14,
    uploadCommand: null,
    log: quiet(),
    ...patch,
  };
}

describe.skipIf(!AGE_CLI)(TITLE, () => {
  it('our copy opens with `age -d`, and the README fallback pipeline extracts it', async () => {
    const key = await makeKey(root, 'plain-key.txt', null);
    const backup = await runBackup(options({ recipient: key.recipient }));
    expect(backup.ok).toBe(true);
    const listing = await run('sh', ['-c', 'age -d -i "$1" "$2" | tar -tzf -', 'sh', key.identityFile, backup.file!]);
    expect(listing.stdout).toMatch(/^hr\.db$/m);
    expect(listing.stdout).toMatch(/^manifest\.json$/m);
    expect(listing.stdout).toMatch(/^uploads\//m);
    // README: mkdir -p <dir> && age -d -i <key> <copy> | tar -xzf - -C <dir>
    const dir = path.join(root, 'fallback');
    await run('sh', ['-c', 'mkdir -p "$3" && age -d -i "$1" "$2" | tar -xzf - -C "$3"', 'sh', key.identityFile, backup.file!, dir]);
    expect((await readdir(dir)).sort()).toEqual(['hr.db', 'manifest.json', 'uploads']);
  });

  it('a tar.gz encrypted by `age -r` opens with our verify', async () => {
    const key = await makeKey(root, 'plain-key.txt', null);
    const plain = await runBackup(options({ unencrypted: true }));
    const encrypted = path.join(root, 'by-cli.tar.gz.age');
    await run('age', ['-r', key.recipient, '-o', encrypted, plain.file!]);
    const result = await verifyBackup({ file: encrypted, identityFile: key.identityFile, log: quiet() });
    expect(result.ok).toBe(true);
  });

  it('the CLI recognises our passphrase-protected key file and asks for its passphrase', async () => {
    const key = await makeKey(root, 'protected.age');
    const backup = await runBackup(options({ recipient: key.recipient }));
    // detached = a new session without a controlling terminal: the CLI cannot open /dev/tty
    // and fails at once instead of waiting for a prompt, even when the tests run in a terminal.
    const r = await new Promise<{ code: number | null; stderr: string }>((resolve) => {
      const child = spawn('age', ['-d', '-i', key.identityFile, backup.file!], { detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', (c) => (stderr += c));
      child.on('close', (code) => resolve({ code, stderr }));
    });
    expect(r.code).not.toBe(0);
    expect(r.stderr).toMatch(/failed to decrypt identity file/);
    expect(r.stderr).toMatch(/passphrase/);
    expect(r.stderr).not.toMatch(/unknown identity type|malformed/);
  });

  it('a key made by `age-keygen` works with our backup and --identity', async () => {
    const keyFile = path.join(root, 'cli-key.txt');
    await run('age-keygen', ['-o', keyFile]);
    const recipient = (await run('age-keygen', ['-y', keyFile])).stdout.trim();
    const backup = await runBackup(options({ recipient }));
    expect(backup.ok).toBe(true);
    expect((await verifyBackup({ file: backup.file!, identityFile: keyFile, log: quiet() })).ok).toBe(true);
    expect(await readFile(keyFile, 'utf8')).toMatch(/AGE-SECRET-KEY-1/);
  });
});
