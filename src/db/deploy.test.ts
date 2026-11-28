import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { count, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDb, dbConfig, DEFAULT_DB_URL } from '@/db';
import { DeployError, firstUser, prepare, reason, skipsDatabase, wantsDemo } from '@/db/deploy';
import { candidates, settings, users } from '@/db/schema';
import { demoSeedState } from '@/db/seed';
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
  it('is asked for only with HR_DEMO_SEED or a password', () => {
    expect(wantsDemo({})).toBe(false);
    expect(wantsDemo({ HR_DEMO_SEED: '0' })).toBe(false);
    expect(wantsDemo({ HR_DEMO_SEED: '1' })).toBe(true);
    expect(wantsDemo({ HR_DEMO_SEED: ' True ' })).toBe(true);
    expect(firstUser({})).toBeNull();
    // A login alone is a forgotten password, not a wish for an open /setup page.
    expect(() => firstUser({ HR_SEED_LOGIN: 'ruslan' })).toThrow(/HR_SEED_PASSWORD/);
  });

  it('requires a password that is neither short nor the well-known demo one', () => {
    const demo = { HR_DEMO_SEED: '1' };
    expect(() => firstUser(demo)).toThrow(DeployError);
    expect(() => firstUser({ ...demo, HR_SEED_PASSWORD: 'demo12345' })).toThrow(/общеизвестным/);
    expect(() => firstUser({ HR_SEED_LOGIN: 'ruslan', HR_SEED_PASSWORD: 'demo12345' })).toThrow(/общеизвестным/);
    expect(() => firstUser({ ...demo, HR_SEED_PASSWORD: 'short' })).toThrow(/от 8/);
    expect(() => firstUser({ ...demo, HR_SEED_PASSWORD: 'long enough', HR_SEED_LOGIN: 'x'.repeat(65) })).toThrow(/HR_SEED_LOGIN/);
  });

  it('defaults the login and the name for the demo only', () => {
    expect(firstUser({ HR_DEMO_SEED: '1', HR_SEED_PASSWORD: 'long enough' })).toEqual({ login: 'demo', name: 'Демо Сотрудник', password: 'long enough' });
    expect(() => firstUser({ HR_SEED_PASSWORD: 'long enough' })).toThrow(/HR_SEED_LOGIN/);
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

  const n = async (db: ReturnType<typeof createDb>, table: typeof users | typeof candidates) =>
    (await db.select({ n: count() }).from(table))[0].n;

  it('only migrates without HR_DEMO_SEED', async () => {
    const db = createDb(':memory:');
    expect(await prepare(db, {}, log)).toEqual({ demo: 'off' });
    expect(await n(db, users)).toBe(0);
    // Nobody can sign in yet, and anybody can take the first account: the log says so.
    expect(lines.join('\n')).toMatch(/\/setup открыта/);
  });

  it('makes the first account of a clean database, once, and no demo data', async () => {
    const db = createDb(':memory:');
    const env = { HR_SEED_LOGIN: 'Ruslan', HR_SEED_NAME: 'Руслан', HR_SEED_PASSWORD: 'correct horse' };
    expect(await prepare(db, env, log)).toEqual({ demo: 'off', user: 'created' });
    expect(await n(db, users)).toBe(1);
    expect(await n(db, candidates)).toBe(0);
    expect(await authenticate(db, 'ruslan', 'correct horse')).toMatchObject({ login: 'ruslan', name: 'Руслан' });
    expect(lines.join('\n')).not.toContain('correct horse');

    // A later build with another password in the variables does not touch the account.
    expect(await prepare(db, { ...env, HR_SEED_PASSWORD: 'another password' }, log)).toEqual({ demo: 'off', user: 'kept' });
    expect(await n(db, users)).toBe(1);
    expect(await authenticate(db, 'ruslan', 'another password')).toBeNull();
  });

  it('seeds an empty database for the given account, once', async () => {
    const db = createDb(':memory:');
    const env = { HR_DEMO_SEED: '1', HR_SEED_LOGIN: 'Ruslan', HR_SEED_NAME: 'Руслан', HR_SEED_PASSWORD: 'correct horse' };
    expect(await prepare(db, env, log)).toEqual({ demo: 'seeded' });
    expect(await n(db, users)).toBe(1);
    expect(await n(db, candidates)).toBeGreaterThan(0);
    expect(await authenticate(db, 'ruslan', 'correct horse')).toMatchObject({ login: 'ruslan', name: 'Руслан' });
    expect(await authenticate(db, 'demo', 'demo12345')).toBeNull();
    // The password never reaches the build log.
    expect(lines.join('\n')).not.toContain('correct horse');
    // The storage probe leaves nothing behind.
    const probes = (await readdir(path.join(dir, 'uploads', '1'))).filter((f) => f.endsWith('.probe'));
    expect(probes).toEqual([]);

    const before = await n(db, candidates);
    expect(await prepare(db, env, log)).toEqual({ demo: 'kept' });
    expect(await n(db, candidates)).toBe(before);
  });

  it('changes nothing when the settings are wrong', async () => {
    const db = createDb(':memory:');
    await expect(prepare(db, { HR_DEMO_SEED: '1' }, log)).rejects.toThrow(/HR_SEED_PASSWORD/);
    // On Vercel the file storage is required with or without demo data.
    const vercel = { VERCEL: '1', VERCEL_ENV: 'production' };
    await expect(prepare(db, { ...vercel, HR_DEMO_SEED: '1', HR_SEED_PASSWORD: 'correct horse' }, log)).rejects.toThrow(/Blob/);
    await expect(prepare(db, vercel, log)).rejects.toThrow(/Blob/);
    await expect(prepare(db, { ...vercel, BLOB_STORE_ID: 'store_x', HR_STORAGE: 'disk' }, log)).rejects.toThrow(/Blob/);
    // Not even migrated: the settings are checked first.
    await expect(n(db, users)).rejects.toThrow();
  });

  it('says why the demo cannot load into a database that already has an account', async () => {
    const db = createDb(':memory:');
    const env = { HR_SEED_LOGIN: 'ruslan', HR_SEED_PASSWORD: 'correct horse' };
    // The first build of the demo room went without HR_DEMO_SEED...
    await prepare(db, env, log);
    // ...and the next one, with it, must not pass as if the demo were there.
    await expect(prepare(db, { ...env, HR_DEMO_SEED: '1' }, log)).rejects.toThrow(/не из демо/);
    expect(await n(db, candidates)).toBe(0);
    expect(lines.join('\n')).not.toMatch(/correct horse|scrypt/);
  });

  it('does not make an account where a demo load broke off', async () => {
    const db = createDb(':memory:');
    await prepare(db, {}, log);
    await db.insert(settings).values({ key: 'demoSeed', value: 'started' });
    await db.insert(candidates).values({ firstName: 'A', lastName: 'B', country: 'NP' });
    await expect(prepare(db, { HR_SEED_LOGIN: 'ruslan', HR_SEED_PASSWORD: 'correct horse' }, log)).rejects.toThrow(/оборвалась/);
    expect(await n(db, users)).toBe(0);
  });

  it('stops before the database when the file storage does not work', async () => {
    const db = createDb(':memory:');
    // A file where the upload folder should be: nothing can be written.
    await writeFile(path.join(dir, 'uploads'), 'not a folder');
    await expect(prepare(db, { HR_DEMO_SEED: '1', HR_SEED_PASSWORD: 'correct horse' }, log)).rejects.toThrow(/хранилище файлов не работает/);
    await expect(n(db, users)).rejects.toThrow();
  });

  it('refuses a database where a demo load broke off, instead of publishing half the data', async () => {
    const db = createDb(':memory:');
    const env = { HR_DEMO_SEED: '1', HR_SEED_PASSWORD: 'correct horse' };
    await prepare(db, env, log);
    expect(await demoSeedState(db)).toBe('done');
    // What a load that stopped half-way leaves behind.
    await db.update(settings).set({ value: 'started' }).where(eq(settings.key, 'demoSeed'));
    await expect(prepare(db, env, log)).rejects.toThrow(/оборвалась/);
    await expect(prepare(db, {}, log)).rejects.toThrow(/оборвалась/);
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
