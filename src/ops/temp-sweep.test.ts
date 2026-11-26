import { chmod, lstat, lutimes, mkdir, mkdtemp, readdir, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { privateUserDir, removeStaleTempDirs } from './files';

/** Stale-folder sweeps never follow links, never touch other users' folders, never fail the run. */

const PATTERN = /^\.hr-verify-tmp-[A-Za-z0-9]{6}$/;
const past = new Date(Date.now() - 2 * 3_600_000);

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'hr-sweep-'));
  return async () => {
    // Restore permissions changed by a test before removing.
    await chmod(path.join(root, '.hr-verify-tmp-Locked', 'inner'), 0o700).catch(() => {});
    await rm(root, { recursive: true, force: true });
  };
});

describe('stale sweep', () => {
  it('does not follow or remove a planted symlink with a matching name', async () => {
    const victim = path.join(root, 'victim');
    await mkdir(victim);
    await writeFile(path.join(victim, 'precious.txt'), 'keep');
    const link = path.join(root, '.hr-verify-tmp-Planted');
    await symlink(victim, link);
    await lutimes(link, past, past);
    expect(await removeStaleTempDirs(root, Date.now(), { pattern: PATTERN })).toEqual([]);
    expect((await lstat(link)).isSymbolicLink()).toBe(true);
    expect(await readdir(victim)).toEqual(['precious.txt']);
  });

  it('skips an entry that cannot be removed, with a warning, and goes on', async () => {
    const locked = path.join(root, '.hr-verify-tmp-Locked');
    await mkdir(path.join(locked, 'inner'), { recursive: true });
    await writeFile(path.join(locked, 'inner', 'f'), 'x');
    await chmod(path.join(locked, 'inner'), 0o500); // its file cannot be unlinked
    const normal = path.join(root, '.hr-verify-tmp-Normal');
    await mkdir(normal);
    for (const d of [locked, normal]) await utimes(d, past, past);
    const warnings: string[] = [];
    const removed = await removeStaleTempDirs(root, Date.now(), { pattern: PATTERN, warn: (l) => warnings.push(l) });
    expect(removed).toEqual(['.hr-verify-tmp-Normal']);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('.hr-verify-tmp-Locked');
  });

  it('never removes a folder owned by another user', async () => {
    const other = path.join(root, '.hr-verify-tmp-Others');
    await mkdir(other);
    await utimes(other, past, past);
    const me = (await lstat(other)).uid;
    expect(await removeStaleTempDirs(root, Date.now(), { pattern: PATTERN, uid: () => me + 1 })).toEqual([]);
    expect(await removeStaleTempDirs(root, Date.now(), { pattern: PATTERN, uid: () => me })).toEqual(['.hr-verify-tmp-Others']);
  });
});

describe('private per-user folder in the shared temp folder', () => {
  it('is created with mode 0700 and reused', async () => {
    const dir = await privateUserDir(root);
    expect((await lstat(dir)).mode & 0o777).toBe(0o700);
    expect(await privateUserDir(root)).toBe(dir);
  });

  it('refuses a pre-existing file, symlink, open folder or another user’s folder in its place', async () => {
    const uid = process.getuid!();
    const name = path.join(root, `hr-backup-${uid}`);

    await writeFile(name, 'not a folder');
    await expect(privateUserDir(root)).rejects.toThrow(/не папка текущего пользователя/);
    await rm(name);

    const elsewhere = path.join(root, 'elsewhere');
    await mkdir(elsewhere, { mode: 0o700 });
    await symlink(elsewhere, name);
    await expect(privateUserDir(root)).rejects.toThrow(/не папка текущего пользователя/);
    await rm(name);

    await mkdir(name);
    await chmod(name, 0o755);
    await expect(privateUserDir(root)).rejects.toThrow(/не папка текущего пользователя/);
    await chmod(name, 0o700);
    expect(await privateUserDir(root)).toBe(name);
    // Same folder, but as seen by another uid: refused.
    await expect(privateUserDir(root, () => uid + 1)).rejects.toThrow();
  });
});
