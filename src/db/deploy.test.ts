import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { count } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDb, dbConfig, DEFAULT_DB_URL } from '@/db';
import { DeployError, firstUser, prepare, probeStorage, reason, skipsDatabase } from '@/db/deploy';
import { candidates, rooms, users } from '@/db/schema';
import { authenticate } from '@/lib/auth';

describe('dbConfig', () => {
  const vercel = { VERCEL: '1', VERCEL_ENV: 'production' };

  it('defaults to the local file, without a token', () => {
    expect(dbConfig({})).toEqual({ url: DEFAULT_DB_URL });
  });

  it('takes the Turso variables set by the integration, on Vercel only', () => {
    const turso = { TURSO_DATABASE_URL: 'libsql://hr.turso.io', TURSO_AUTH_TOKEN: ' t ' };
    expect(dbConfig({ ...vercel, ...turso })).toEqual({ url: 'libsql://hr.turso.io', authToken: 't' });
    // Own server, or a computer that pulled the project's variables: nothing changes by itself.
    expect(dbConfig(turso)).toEqual({ url: DEFAULT_DB_URL });
    expect(dbConfig({ VERCEL: '1', VERCEL_ENV: 'development', ...turso })).toEqual({ url: DEFAULT_DB_URL });
  });

  it('prefers HR_DB_URL, and each token goes only to its own address', () => {
    const env = { ...vercel, HR_DB_URL: 'libsql://own.example', TURSO_DATABASE_URL: 'libsql://hr.turso.io', TURSO_AUTH_TOKEN: 'turso' };
    expect(dbConfig(env)).toEqual({ url: 'libsql://own.example', authToken: undefined });
    expect(dbConfig({ ...env, HR_DB_AUTH_TOKEN: 'own' })).toEqual({ url: 'libsql://own.example', authToken: 'own' });
    expect(dbConfig({ ...vercel, TURSO_DATABASE_URL: 'libsql://hr.turso.io', TURSO_AUTH_TOKEN: 'turso', HR_DB_AUTH_TOKEN: 'own' })).toEqual({
      url: 'libsql://hr.turso.io',
      authToken: 'turso',
    });
  });

  it('never passes a token to a database file', () => {
    expect(dbConfig({ HR_DB_URL: 'file:./x.db', HR_DB_AUTH_TOKEN: 'own' })).toEqual({ url: 'file:./x.db' });
  });

  it('refuses a database file on Vercel, where there is no disk', () => {
    expect(() => dbConfig(vercel)).toThrow(/Turso/);
    expect(() => dbConfig({ ...vercel, VERCEL_ENV: 'preview' })).toThrow(/Turso/);
    expect(() => dbConfig({ ...vercel, HR_DB_URL: 'file:./data/hr.db' })).toThrow(/Turso/);
  });
});

describe('firstUser', () => {
  it('is asked for only with both a login and a password', () => {
    expect(firstUser({})).toBeNull();
    // One without the other is a forgotten variable, not "no account wanted".
    expect(() => firstUser({ HR_SEED_LOGIN: 'ruslan' })).toThrow(/HR_SEED_PASSWORD/);
    expect(() => firstUser({ HR_SEED_PASSWORD: 'long enough' })).toThrow(/HR_SEED_LOGIN/);
    expect(() => firstUser({ HR_SEED_LOGIN: 'ruslan' })).toThrow(DeployError);
  });

  it('requires a password that is neither short nor the well-known demo one', () => {
    const login = { HR_SEED_LOGIN: 'ruslan' };
    expect(() => firstUser({ ...login, HR_SEED_PASSWORD: 'demo12345' })).toThrow(/общеизвестным/);
    expect(() => firstUser({ ...login, HR_SEED_PASSWORD: 'short' })).toThrow(/от 8/);
    expect(() => firstUser({ HR_SEED_PASSWORD: 'long enough', HR_SEED_LOGIN: 'x'.repeat(65) })).toThrow(/HR_SEED_LOGIN/);
  });

  it('lower-cases the login and defaults the name to it', () => {
    expect(firstUser({ HR_SEED_PASSWORD: 'long enough', HR_SEED_LOGIN: ' Ruslan ' })).toEqual({ login: 'ruslan', name: 'ruslan', password: 'long enough' });
    expect(firstUser({ HR_SEED_PASSWORD: 'long enough', HR_SEED_LOGIN: ' ruslan ', HR_SEED_NAME: 'Руслан' })).toEqual({
      login: 'ruslan',
      name: 'Руслан',
      password: 'long enough',
    });
  });
});

describe('prepare', () => {
  let dir: string;
  const lines: string[] = [];
  const log = (line: string) => lines.push(line);

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'hr-deploy-'));
    process.env.HR_UPLOAD_DIR = path.join(dir, 'uploads');
    lines.length = 0;
  });

  afterEach(async () => {
    delete process.env.HR_UPLOAD_DIR;
    await rm(dir, { recursive: true, force: true });
  });

  const n = async (db: ReturnType<typeof createDb>, table: typeof users | typeof candidates | typeof rooms) =>
    (await db.select({ n: count() }).from(table))[0].n;

  it('only migrates without the account variables, and warns that /setup is open', async () => {
    const db = createDb(':memory:');
    expect(await prepare(db, {}, log)).toEqual({ host: 'none' });
    expect(await n(db, users)).toBe(0);
    // Nobody can sign in yet, and anybody can take the first account: the log says so.
    expect(lines.join('\n')).toMatch(/\/setup открыта/);
  });

  it('does not warn about /setup when an account exists already', async () => {
    const db = createDb(':memory:');
    await prepare(db, { HR_SEED_LOGIN: 'ruslan', HR_SEED_PASSWORD: 'correct horse' }, log);
    lines.length = 0;
    expect(await prepare(db, {}, log)).toEqual({ host: 'none' });
    expect(lines.join('\n')).not.toMatch(/\/setup/);
  });

  it('makes the host of a clean database, once, with no room and no data', async () => {
    const db = createDb(':memory:');
    const env = { HR_SEED_LOGIN: 'Ruslan', HR_SEED_NAME: 'Руслан', HR_SEED_PASSWORD: 'correct horse' };
    expect(await prepare(db, env, log)).toEqual({ host: 'created' });
    expect(await n(db, users)).toBe(1);
    expect(await n(db, rooms)).toBe(0);
    expect(await n(db, candidates)).toBe(0);
    const [host] = await db.select().from(users);
    expect(host.roomId).toBeNull();
    expect(await authenticate(db, 'ruslan', 'correct horse')).toMatchObject({ login: 'ruslan', name: 'Руслан', isHost: true });
    expect(lines.join('\n')).not.toContain('correct horse');

    // A later build with another password in the variables does not touch the account.
    expect(await prepare(db, { ...env, HR_SEED_PASSWORD: 'another password' }, log)).toEqual({ host: 'kept' });
    expect(await n(db, users)).toBe(1);
    expect(await authenticate(db, 'ruslan', 'another password')).toBeNull();
    expect(await authenticate(db, 'ruslan', 'correct horse')).not.toBeNull();
  });

  it('keeps an installation that already has accounts, whoever they are', async () => {
    const db = createDb(':memory:');
    await prepare(db, { HR_SEED_LOGIN: 'first', HR_SEED_PASSWORD: 'correct horse' }, log);
    expect(await prepare(db, { HR_SEED_LOGIN: 'second', HR_SEED_PASSWORD: 'correct horse' }, log)).toEqual({ host: 'kept' });
    expect(await n(db, users)).toBe(1);
    expect(await authenticate(db, 'second', 'correct horse')).toBeNull();
  });

  it('refuses a login without a password and a password without a login, changing nothing', async () => {
    const db = createDb(':memory:');
    await expect(prepare(db, { HR_SEED_LOGIN: 'ruslan' }, log)).rejects.toThrow(/HR_SEED_PASSWORD/);
    await expect(prepare(db, { HR_SEED_PASSWORD: 'correct horse' }, log)).rejects.toThrow(/HR_SEED_LOGIN/);
    // Not even migrated: the settings are checked first.
    await expect(n(db, users)).rejects.toThrow();
  });

  it('changes nothing when the storage settings are wrong on Vercel', async () => {
    const db = createDb(':memory:');
    // On Vercel the file storage is required, with or without an account.
    const vercel = { VERCEL: '1', VERCEL_ENV: 'production' };
    await expect(prepare(db, { ...vercel, HR_SEED_LOGIN: 'ruslan', HR_SEED_PASSWORD: 'correct horse' }, log)).rejects.toThrow(/Blob/);
    await expect(prepare(db, vercel, log)).rejects.toThrow(/Blob/);
    await expect(prepare(db, { ...vercel, BLOB_STORE_ID: 'store_x', HR_STORAGE: 'disk' }, log)).rejects.toThrow(/Blob/);
    await expect(n(db, users)).rejects.toThrow();
  });

});

describe('probeStorage', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'hr-probe-'));
    process.env.HR_UPLOAD_DIR = path.join(dir, 'uploads');
  });

  afterEach(async () => {
    delete process.env.HR_UPLOAD_DIR;
    await rm(dir, { recursive: true, force: true });
  });

  it('leaves nothing behind in a working storage', async () => {
    await probeStorage();
    const probes = (await readdir(path.join(dir, 'uploads', '1'))).filter((f) => f.endsWith('.probe'));
    expect(probes).toEqual([]);
  });

  it('fails with a DeployError when nothing can be written', async () => {
    // A file where the upload folder should be.
    await writeFile(path.join(dir, 'uploads'), 'not a folder');
    await expect(probeStorage()).rejects.toThrow(DeployError);
    await expect(probeStorage()).rejects.toThrow(/хранилище файлов не работает/);
  });
});

describe('skipsDatabase', () => {
  it('leaves the database alone in every Vercel build but the production one', () => {
    expect(skipsDatabase({})).toBe(false);
    expect(skipsDatabase({ VERCEL: '1', VERCEL_ENV: 'production' })).toBe(false);
    expect(skipsDatabase({ VERCEL: '1', VERCEL_ENV: 'preview' })).toBe(true);
    expect(skipsDatabase({ VERCEL: '1' })).toBe(true);
  });
});

describe('reason', () => {
  it('reports a failed query by its cause, never by its parameters', () => {
    const failed = new Error('Failed query: insert into users values (?, ?)\nparams: ruslan,scrypt$aa$bb', { cause: new Error('SQLITE_AUTH: bad token') });
    expect(reason(failed)).toBe('SQLITE_AUTH: bad token');
    expect(reason(new Error('Failed query: select 1\nparams: scrypt$aa$bb'))).not.toContain('scrypt');
    expect(reason(new DeployError('понятная причина'))).toBe('понятная причина');
    expect(reason(new Error('disk gone'))).toBe('disk gone');
  });
});
