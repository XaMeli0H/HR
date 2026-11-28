import { sql } from 'drizzle-orm';
import { pathToFileURL } from 'node:url';
import { closeDb, createDb, dbConfig, type Db } from '@/db';
import { migrate } from '@/db/migrate';
import { DEMO_LOGIN, DEMO_NAME, DEMO_PASSWORD, demoSeedState, seed, type SeedUser } from '@/db/seed';
import { userSchema } from '@/features/settings/schema';
import { onVercel } from '@/lib/hosting';
import { storage, storageKind } from '@/lib/storage';

/**
 * Prepares the database of a hosted installation; runs in the production build on Vercel
 * (`pnpm build:vercel`), before `next build`:
 *
 * 1. checks that the file storage works, then applies pending migrations;
 * 2. with `HR_DEMO_SEED=1`, fills an EMPTY database with the demo data, owned by the
 *    account from `HR_SEED_LOGIN` / `HR_SEED_NAME` / `HR_SEED_PASSWORD`. A database
 *    that already has data is left alone, so the variable may stay set.
 */

type Env = Readonly<Record<string, string | undefined>>;

export class DeployError extends Error {}

export function wantsDemo(env: Env): boolean {
  return ['1', 'true', 'yes'].includes(env.HR_DEMO_SEED?.trim().toLowerCase() ?? '');
}

/**
 * The account for the demo data. The address of a hosted installation is open to the
 * whole internet, so the well-known demo password is refused and a password is required.
 */
export function demoUser(env: Env): SeedUser {
  const password = env.HR_SEED_PASSWORD ?? '';
  if (!password) {
    throw new DeployError('задайте HR_SEED_PASSWORD: пароль первого сотрудника (не короче 8 знаков).');
  }
  if (password === DEMO_PASSWORD) {
    throw new DeployError('HR_SEED_PASSWORD не может быть общеизвестным демо-паролем: адрес открыт всему интернету.');
  }
  const parsed = userSchema.safeParse({
    login: env.HR_SEED_LOGIN?.trim() || DEMO_LOGIN,
    name: env.HR_SEED_NAME?.trim() || DEMO_NAME,
    password,
  });
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? '');
    throw new DeployError(
      field === 'password'
        ? 'HR_SEED_PASSWORD должен быть от 8 до 256 знаков.'
        : field === 'login'
          ? 'HR_SEED_LOGIN должен быть не длиннее 64 знаков.'
          : 'HR_SEED_NAME должно быть не длиннее 128 знаков.',
    );
  }
  return parsed.data;
}

/** Writes, reads back and removes a small file: fails before the database is touched when the file storage is not usable. */
export async function probeStorage(): Promise<void> {
  const bytes = new TextEncoder().encode('hr storage probe');
  let storedPath: string | undefined;
  try {
    ({ storedPath } = await storage.save(1, 'storage.probe', bytes));
    const back = await storage.read(storedPath);
    if (!back.equals(Buffer.from(bytes))) throw new Error('read back different bytes');
  } catch (error) {
    throw new DeployError(
      `хранилище файлов не работает (${reason(error)}). На Vercel подключите к проекту закрытое (private) хранилище Blob.`,
    );
  } finally {
    if (storedPath) await storage.remove(storedPath).catch(() => {});
  }
}

/**
 * The reason of a failure, for the build log. A failed query is reported by its cause:
 * the query's own message lists its parameters, which do not belong in a log.
 */
export function reason(error: unknown): string {
  if (error instanceof DeployError) return error.message;
  const cause = error instanceof Error ? error.cause : undefined;
  if (cause instanceof Error && cause.message) return cause.message;
  if (error instanceof Error && !/^Failed query:/i.test(error.message)) return error.message;
  return 'запрос к базе не выполнен';
}

/**
 * Only the production build touches the database: a trial (Preview) deployment of another
 * branch must neither apply its migrations to the working database nor load demo data.
 */
export function skipsDatabase(env: Env): boolean {
  return onVercel(env) && env.VERCEL_ENV !== 'production';
}

/** Deleting a candidate relies on cascades; a database that ignores foreign keys would keep orphans. */
async function assertForeignKeys(db: Db, log: (line: string) => void): Promise<void> {
  let on: unknown;
  try {
    [{ foreign_keys: on }] = await db.all<{ foreign_keys: number }>(sql`PRAGMA foreign_keys`);
  } catch {
    log('Не удалось узнать, включены ли в базе внешние ключи (PRAGMA foreign_keys): проверьте у поставщика базы.');
    return;
  }
  if (Number(on) !== 1) throw new DeployError('в базе выключены внешние ключи (PRAGMA foreign_keys): с такой базой работать нельзя.');
}

const INCOMPLETE =
  'прошлая загрузка демо-данных оборвалась, база неполная. Удалите базу у поставщика (и файлы в хранилище Blob), ' +
  'создайте заново и запустите сборку ещё раз.';

export type DeployResult = { demo: 'off' | 'seeded' | 'kept' };

export async function prepare(db: Db, env: Env, log: (line: string) => void = console.log): Promise<DeployResult> {
  // Everything that can be wrong with the settings is found before the database changes.
  const user = wantsDemo(env) ? demoUser(env) : null;
  if (onVercel(env)) {
    try {
      storageKind(env);
    } catch (error) {
      throw new DeployError(reason(error));
    }
  }
  if (user || onVercel(env)) await probeStorage();

  await migrate(db);
  log('Схема базы обновлена.');
  await assertForeignKeys(db, log);
  if (!user) {
    if ((await demoSeedState(db)) === 'started') throw new DeployError(INCOMPLETE);
    return { demo: 'off' };
  }

  const started = Date.now();
  let result;
  try {
    result = await seed(db, undefined, { user });
  } catch (error) {
    throw new DeployError(`загрузка демо-данных оборвалась (${reason(error)}). ${INCOMPLETE}`);
  }
  if (!result.seeded) {
    if ((await demoSeedState(db)) === 'started') throw new DeployError(INCOMPLETE);
    log('В базе уже есть данные: демо-данные не загружаются, ничего не изменено.');
    return { demo: 'kept' };
  }
  log(`Демо-данные загружены за ${((Date.now() - started) / 1000).toFixed(1)} с. Вход: логин ${user.login}, пароль из HR_SEED_PASSWORD.`);
  return { demo: 'seeded' };
}

async function main(): Promise<void> {
  if (skipsDatabase(process.env)) {
    console.log('Пробная выкладка (не Production): база и демо-данные не трогаются.');
    return;
  }
  let db: Db | undefined;
  try {
    const { url, authToken } = dbConfig();
    db = createDb(url, authToken);
    await prepare(db, process.env);
  } catch (error) {
    // The build must stop: a site that cannot reach its database or storage is of no use.
    console.error(`Подготовка базы не удалась: ${reason(error)}`);
    process.exitCode = 1;
  } finally {
    if (db) closeDb(db);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
