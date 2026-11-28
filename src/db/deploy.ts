import { sql } from 'drizzle-orm';
import { pathToFileURL } from 'node:url';
import { closeDb, createDb, dbConfig, type BaseDb } from '@/db';
import { migrate } from '@/db/migrate';
import { DEMO_PASSWORD, type SeedUser } from '@/db/seed';
import { userSchema } from '@/features/settings/schema';
import { createFirstUser, hasUsers } from '@/features/settings/service';
import { AppError } from '@/lib/action';
import { onVercel } from '@/lib/hosting';
import { storage, storageKind } from '@/lib/storage';

/**
 * Prepares the database of a hosted installation; runs in the production build on Vercel
 * (`pnpm build:vercel`), before `next build`:
 *
 * 1. checks that the file storage works, then applies pending migrations;
 * 2. with `HR_SEED_LOGIN` and `HR_SEED_PASSWORD`, creates that account as the host of an
 *    installation that has no accounts yet, so that the public `/setup` page is never
 *    open. An installation that already has accounts is left alone.
 *
 * Rooms (empty or with demo data) are created by the host on the rooms page.
 */

type Env = Readonly<Record<string, string | undefined>>;

export class DeployError extends Error {}

/**
 * The host account asked for by the variables, or null when none is (the first account is
 * then made on `/setup`). The address of a hosted installation is open to the whole
 * internet, so the well-known demo password is refused.
 */
export function firstUser(env: Env): SeedUser | null {
  const password = env.HR_SEED_PASSWORD ?? '';
  // Lower case, as the account is stored: the build log shows the login to sign in with.
  const login = (env.HR_SEED_LOGIN?.trim() ?? '').toLowerCase();
  if (!password && !login) return null;
  // One without the other is a forgotten variable, not "no account wanted".
  if (!password) throw new DeployError('задайте HR_SEED_PASSWORD: пароль хоста (не короче 8 знаков).');
  if (!login) throw new DeployError('задайте HR_SEED_LOGIN: логин хоста.');
  if (password === DEMO_PASSWORD) {
    throw new DeployError('HR_SEED_PASSWORD не может быть общеизвестным демо-паролем: адрес открыт всему интернету.');
  }
  const parsed = userSchema.safeParse({ login, name: env.HR_SEED_NAME?.trim() || login, password });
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
 * branch must not apply its migrations to the working database.
 */
export function skipsDatabase(env: Env): boolean {
  return onVercel(env) && env.VERCEL_ENV !== 'production';
}

/** Deleting a candidate relies on cascades; a database that ignores foreign keys would keep orphans. */
async function assertForeignKeys(db: BaseDb, log: (line: string) => void): Promise<void> {
  let on: unknown;
  try {
    [{ foreign_keys: on }] = await db.all<{ foreign_keys: number }>(sql`PRAGMA foreign_keys`);
  } catch {
    log('Не удалось узнать, включены ли в базе внешние ключи (PRAGMA foreign_keys): проверьте у поставщика базы.');
    return;
  }
  if (Number(on) !== 1) throw new DeployError('в базе выключены внешние ключи (PRAGMA foreign_keys): с такой базой работать нельзя.');
}

export type DeployResult = { /** Was the host account made now, left alone, or not asked for. */ host: 'created' | 'kept' | 'none' };

export async function prepare(db: BaseDb, env: Env, log: (line: string) => void = console.log): Promise<DeployResult> {
  // Everything that can be wrong with the settings is found before the database changes.
  const user = firstUser(env);
  if (onVercel(env)) {
    try {
      storageKind(env);
    } catch (error) {
      throw new DeployError(reason(error));
    }
    await probeStorage();
  }

  await migrate(db);
  log('Схема базы обновлена.');
  await assertForeignKeys(db, log);

  if (!user) {
    if (!(await hasUsers(db))) {
      log(
        'Внимание: учётных записей в базе нет, страница /setup открыта любому, кто знает адрес. ' +
          'Задайте HR_SEED_LOGIN и HR_SEED_PASSWORD и повторите сборку либо сразу создайте хоста на /setup.',
      );
    }
    return { host: 'none' };
  }
  let created;
  try {
    created = await createFirstUser(db, user);
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    log('Учётные записи в базе уже есть: хост не создаётся, ничего не изменено.');
    return { host: 'kept' };
  }
  log(`Создан хост: логин ${created.login}, пароль из HR_SEED_PASSWORD. Комнаты создаются после входа, на странице «Комнаты».`);
  return { host: 'created' };
}

async function main(): Promise<void> {
  if (skipsDatabase(process.env)) {
    console.log('Пробная выкладка (не Production): база не трогается.');
    return;
  }
  let db: BaseDb | undefined;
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
