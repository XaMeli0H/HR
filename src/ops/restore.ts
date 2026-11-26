import { createReadStream, createWriteStream, readdirSync, rmSync } from 'node:fs';
import { mkdir, mkdtemp, open, readdir, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { pathToFileURL } from 'node:url';
import { createClient, type Client } from '@libsql/client';
import { DEFAULT_DB_FILE, databaseFilePath } from '@/features/settings/backup-status';
import { Decrypter } from 'age-encryption';
import { AGE_MAGIC, classifyDecryptError, loadIdentity, MESSAGES, promptHidden, type PassphraseSource } from './age';
import { checkArchive, extractArchive, type Tools } from './archive';
import { isInside, privateUserDir, removeStaleTempDirs, resolveReal } from './files';
import { CancelledError, consoleLog, describeError, OpsError, type Log } from './log';
import { killActiveChildren } from './proc';
import { documentProblems, documentRows, listUploads, parseManifest, sha256File, tableCounts, type Manifest } from './manifest';

/**
 * `pnpm backup:verify <file>` and `pnpm backup:restore <file> --to <dir>`.
 * Runs on the owner's computer (where the private key is). Writes only into an empty
 * target folder and its own temp folder; never touches the live data directory.
 */

export type Check = {
  id: 'sha256' | 'integrity' | 'foreignKeys' | 'rowCounts' | 'documents' | 'uploads';
  ok: boolean;
  detail: string;
};

export type RestoreResult = { ok: boolean; checks: Check[]; warnings: string[]; error: string | null; cancelled?: boolean };

export type RestoreOptions = {
  file: string;
  /** age identity file (`--identity`, HR_BACKUP_IDENTITY_FILE), plain or passphrase-protected. */
  identityFile?: string;
  /** Passphrase of a protected identity file; default: asked on the terminal without echo. */
  passphrase?: PassphraseSource;
  /** Test hook: called with the size of every decrypted chunk (streaming check). */
  onDecryptedChunk?: (bytes: number) => void;
  tar?: string;
  env?: NodeJS.ProcessEnv;
  log?: Log;
  /** verify only: where its private work folder is made (`--work-dir`, default: the system temp folder). */
  workDir?: string;
  /**
   * `--unencrypted`: accept a plain .tar.gz. Off by default: copies are not signed, so a
   * plain archive in the storage could be a forgery made without any key.
   */
  allowUnencrypted?: boolean;
};

const CHECK_TITLES: Record<Check['id'], string> = {
  sha256: 'Контрольная сумма базы совпадает с описью',
  integrity: 'PRAGMA integrity_check',
  foreignKeys: 'PRAGMA foreign_key_check',
  rowCounts: 'Число строк в таблицах совпадает с описью',
  documents: 'У каждого документа есть файл нужного размера',
  uploads: 'Число и объём файлов загрузок совпадают с описью',
};

function tools(options: RestoreOptions): Tools {
  return { tar: options.tar ?? 'tar', env: options.env ?? process.env };
}

async function readHead(file: string): Promise<Buffer> {
  const handle = await open(file, 'r');
  try {
    const head = Buffer.alloc(64);
    const { bytesRead } = await handle.read(head, 0, 64, 0);
    return head.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** The plain .tar.gz: the file itself when unencrypted, else decrypted into `work` (streaming). */
async function plainArchive(file: string, work: string, options: RestoreOptions, log: Log): Promise<string> {
  const head = await readHead(file);
  if (head[0] === 0x1f && head[1] === 0x8b) {
    if (!options.allowUnencrypted) {
      throw new OpsError(
        'Файл не зашифрован. Настоящие копии всегда зашифрованы; незашифрованный файл мог подложить кто угодно. ' +
          'Если это ваш опыт с --unencrypted, повторите команду с флагом --unencrypted.',
      );
    }
    log.info('Копия не зашифрована (создана с --unencrypted), принята по флагу --unencrypted.');
    return file;
  }
  if (!head.toString('latin1').startsWith(AGE_MAGIC + '\n')) {
    throw new OpsError('Это не копия HRmanager: файл не в формате age и не архив .tar.gz.');
  }
  if (!options.identityFile) {
    throw new OpsError(
      'Копия зашифрована. Укажите файл ключа, созданный pnpm backup:keygen: --identity <файл> (или HR_BACKUP_IDENTITY_FILE).',
    );
  }
  const identity = await loadIdentity(options.identityFile, options.passphrase ?? (() => promptHidden('Парольная фраза файла ключа: ')));
  const decrypter = new Decrypter();
  decrypter.addIdentity(identity);
  let decrypted: ReadableStream<Uint8Array>;
  try {
    // The header (recipients, MAC) is checked before this resolves.
    decrypted = await decrypter.decrypt(Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>);
  } catch (error) {
    throw new OpsError(MESSAGES[classifyDecryptError(error)]);
  }
  const out = path.join(work, 'archive.tar.gz');
  const count = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      options.onDecryptedChunk?.(chunk.length);
      callback(null, chunk);
    },
  });
  try {
    // Every 64 KB chunk is authenticated; a flipped or missing byte fails the chunk.
    await pipeline(
      Readable.fromWeb(decrypted as NodeReadableStream<Uint8Array>),
      count,
      createWriteStream(out, { flags: 'wx', mode: 0o600 }),
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code && /^E[A-Z]+$/.test((error as NodeJS.ErrnoException).code!)) throw error;
    throw new OpsError(MESSAGES.damaged);
  }
  log.info('Копия расшифрована.');
  return out;
}

/** Every documents row has its file with the recorded size (problems known at backup time excepted). */
async function documentsCheck(
  client: Client,
  uploads: { rel: string; bytes: number }[],
  manifest: Manifest,
  warnings: string[],
): Promise<Check> {
  let rows: Awaited<ReturnType<typeof documentRows>>;
  try {
    rows = await documentRows(client, manifest.tables.documents !== undefined);
  } catch (e) {
    // A query error is a failed check, never "no documents".
    return { id: 'documents', ok: false, detail: `таблица документов не читается: ${describeError(e)}` };
  }
  const found = documentProblems(rows, new Map(uploads.map((f) => [f.rel, f.bytes])));
  const key = (p: { id: number; problem: string }) => `${p.id}:${p.problem}`;
  const expected = new Set(manifest.documentProblems.map(key));
  const unexpected = found.filter((p) => !expected.has(key(p)));
  const vanished = manifest.documentProblems.filter((p) => !found.some((f) => key(f) === key(p)));
  for (const p of found.filter((x) => expected.has(key(x)))) {
    warnings.push(`документ ${p.id} (${p.storedPath}): ${p.problem === 'missing' ? 'файла не было' : 'размер отличался'} уже при создании копии`);
  }
  const ok = unexpected.length === 0 && vanished.length === 0;
  return {
    id: 'documents',
    ok,
    detail: ok
      ? `документов ${rows.length}${found.length ? `, из них без файла с самого начала ${found.length}` : ''}`
      : unexpected
          .map((p) => `документ ${p.id}: ${p.problem === 'missing' ? 'нет файла' : 'другой размер'}`)
          .concat(vanished.map((p) => `документ ${p.id}: опись не сходится`))
          .join('; '),
  };
}

async function runChecks(dir: string, manifest: Manifest): Promise<{ checks: Check[]; warnings: string[] }> {
  const checks: Check[] = [];
  const warnings: string[] = [];
  const dbFile = path.join(dir, 'hr.db');

  const sha = await sha256File(dbFile);
  checks.push({ id: 'sha256', ok: sha === manifest.database.sha256, detail: sha === manifest.database.sha256 ? sha.slice(0, 16) : 'не совпадает' });

  const uploads = await listUploads(path.join(dir, 'uploads')).catch((e) => {
    throw new OpsError(`Папка загрузок в копии не читается: ${describeError(e)}`);
  });
  const client = createClient({ url: `file:${dbFile}` });
  try {
    let integrity: string[] = [];
    try {
      integrity = (await client.execute('PRAGMA integrity_check')).rows.map((r) => String(Object.values(r)[0]));
    } catch (e) {
      integrity = [describeError(e)];
    }
    const intOk = integrity.length === 1 && integrity[0] === 'ok';
    checks.push({ id: 'integrity', ok: intOk, detail: intOk ? 'ok' : integrity.slice(0, 3).join('; ') });

    let fk: number | string;
    try {
      fk = (await client.execute('PRAGMA foreign_key_check')).rows.length;
    } catch (e) {
      fk = describeError(e);
    }
    checks.push({ id: 'foreignKeys', ok: fk === 0, detail: fk === 0 ? 'нарушений нет' : `нарушений: ${fk}` });

    let counts: Record<string, number> = {};
    try {
      counts = await tableCounts(client);
    } catch {
      counts = {};
    }
    const names = [...new Set([...Object.keys(counts), ...Object.keys(manifest.tables)])].sort();
    const diff = names.filter((n) => counts[n] !== manifest.tables[n]);
    checks.push({
      id: 'rowCounts',
      ok: diff.length === 0,
      detail: diff.length === 0 ? `таблиц ${names.length}` : diff.map((n) => `${n}: в копии ${counts[n] ?? 'нет'}, в описи ${manifest.tables[n] ?? 'нет'}`).join('; '),
    });

    checks.push(await documentsCheck(client, uploads, manifest, warnings));
  } finally {
    client.close();
  }

  const bytes = uploads.reduce((s, f) => s + f.bytes, 0);
  const upOk = uploads.length === manifest.uploads.files && bytes === manifest.uploads.bytes;
  checks.push({
    id: 'uploads',
    ok: upOk,
    detail: `файлов ${uploads.length} из ${manifest.uploads.files}, байт ${bytes} из ${manifest.uploads.bytes}`,
  });
  return { checks, warnings };
}

/**
 * What a signal handler must undo for the verify/restore in progress: the private work
 * folder (decrypted archive, and for verify the unpacked copy) and, for restore, what this
 * run put into the target.
 */
type ActiveRestore = { work: string | null; target: string | null; createdTarget: boolean; controller: AbortController };
let activeRestore: ActiveRestore | null = null;

const quietly = (f: () => void) => {
  try {
    f();
  } catch {
    // Best effort while the process is being stopped.
  }
};

function emptyDirSync(dir: string): void {
  for (const name of readdirSync(dir)) rmSync(path.join(dir, name), { recursive: true, force: true });
}

/** For SIGINT/SIGTERM/SIGHUP: no plaintext is left behind. Synchronous. */
export function abortActiveRestore(): boolean {
  const run = activeRestore;
  if (!run) return false;
  activeRestore = null;
  run.controller.abort();
  killActiveChildren();
  if (run.work) {
    const work = run.work;
    quietly(() => rmSync(work, { recursive: true, force: true }));
  }
  if (run.target) {
    const target = run.target;
    quietly(() => (run.createdTarget ? rmSync(target, { recursive: true, force: true }) : emptyDirSync(target)));
  }
  return true;
}

/** Temp folders of interrupted verify/restore runs (hidden names, see `removeStaleTempDirs`). */
export const RESTORE_TEMP_PATTERN = /^\.hr-(verify|restore)-tmp-[A-Za-z0-9]{6}$/;

/** Decrypts into `spool`, checks and unpacks into the empty folder `target`, then checks the result. */
async function restoreInto(options: RestoreOptions, target: string, spool: string, log: Log, signal: AbortSignal): Promise<RestoreResult> {
  const t = { ...tools(options), signal };
  try {
    const st = await stat(options.file).catch(() => null);
    if (!st?.isFile()) throw new OpsError(`Файл копии не найден: ${options.file}`);
    const archive = await plainArchive(options.file, spool, options, log);
    await checkArchive(t, archive);
    await extractArchive(t, archive, target);
    await mkdir(path.join(target, 'uploads'), { recursive: true, mode: 0o700 });
    const manifest = parseManifest(await readFile(path.join(target, 'manifest.json'), 'utf8'));
    if (!manifest) throw new OpsError('Опись manifest.json в копии повреждена или в неизвестном формате.');
    log.info(`Копия от ${manifest.createdAtIso}, версия приложения ${manifest.appVersion}, миграций ${manifest.migrations.length}.`);
    const { checks, warnings } = await runChecks(target, manifest);
    for (const c of checks) log.info(`  [${c.ok ? 'ок' : 'ОШИБКА'}] ${CHECK_TITLES[c.id]}: ${c.detail}`);
    for (const w of warnings) log.error(`  [внимание] ${w}`);
    return { ok: checks.every((c) => c.ok), checks, warnings, error: null };
  } catch (e) {
    if (e instanceof CancelledError) {
      log.error(e.message);
      return { ok: false, checks: [], warnings: [], error: e.message, cancelled: true };
    }
    const error = describeError(e);
    log.error(`Ошибка: ${error}`);
    if ((e as NodeJS.ErrnoException).code === 'ENOSPC') {
      log.error(`  Для проверки нужно свободное место примерно вдвое больше копии: в ${path.dirname(spool)} (расшифрованный архив) и в ${target}.`);
    }
    return { ok: false, checks: [], warnings: [], error };
  }
}

/** A private work folder (0700) in `parent`, after removing stale ones of interrupted runs. */
async function workFolder(parent: string, prefix: string, log: Log): Promise<string> {
  await mkdir(parent, { recursive: true });
  await removeStaleTempDirs(parent, Date.now(), { pattern: RESTORE_TEMP_PATTERN, warn: (l) => log.error(l) });
  return mkdtemp(path.join(parent, prefix));
}

const failure = (log: Log, e: unknown): RestoreResult => {
  const error = describeError(e);
  log.error(`Ошибка: ${error}`);
  return { ok: false, checks: [], warnings: [], error };
};

/**
 * Restores into a private folder under `workDir` (default: the system temp folder),
 * checks, prints the report and removes everything. Needs free space of about twice the
 * copy's size there.
 */
export async function verifyBackup(options: RestoreOptions): Promise<RestoreResult> {
  const log = options.log ?? consoleLog;
  options = { ...options, file: path.resolve(options.file) };
  log.info(`Проверка копии ${options.file}`);
  const run: ActiveRestore = { work: null, target: null, createdTarget: false, controller: new AbortController() };
  activeRestore = run;
  try {
    // The shared system temp folder is never scanned: work folders live in a private
    // per-user folder inside it. A folder chosen with --work-dir is the user's own.
    const parent = options.workDir ? path.resolve(options.workDir) : await privateUserDir(os.tmpdir());
    run.work = await workFolder(parent, '.hr-verify-tmp-', log);
    const spool = path.join(run.work, 'spool');
    const target = path.join(run.work, 'copy');
    await mkdir(spool, { mode: 0o700 });
    await mkdir(target, { mode: 0o700 });
    const result = await restoreInto(options, target, spool, log, run.controller.signal);
    if (!result.cancelled) log.info(result.ok ? 'Итог: копия восстанавливается, все проверки пройдены.' : 'Итог: КОПИЯ НЕ ПРОШЛА ПРОВЕРКУ.');
    return result;
  } catch (e) {
    return failure(log, e);
  } finally {
    if (run.work) await rm(run.work, { recursive: true, force: true }).catch(() => {});
    if (activeRestore === run) activeRestore = null;
  }
}

/**
 * Restores into `to` (new or empty). The decrypted archive is spooled in a private folder
 * beside `to` (same filesystem, not /tmp); free space of about twice the copy's size is
 * needed there. On failure or interruption everything this run put into `to` is removed.
 */
export async function restoreBackup(options: RestoreOptions & { to: string; liveDirs?: string[] }): Promise<RestoreResult> {
  const log = options.log ?? consoleLog;
  options = { ...options, file: path.resolve(options.file) };
  const target = path.resolve(options.to);
  const refuse = (error: string): RestoreResult => {
    log.error(`Ошибка: ${error}`);
    return { ok: false, checks: [], warnings: [], error };
  };
  const run: ActiveRestore = { work: null, target: null, createdTarget: false, controller: new AbortController() };
  activeRestore = run;
  let result: RestoreResult;
  try {
    const realTarget = await resolveReal(target);
    for (const live of options.liveDirs ?? []) {
      const realLive = await resolveReal(live);
      if (isInside(realTarget, realLive) || isInside(realLive, realTarget)) {
        return refuse(`Папка ${target} — это рабочие данные (${live}) или пересекается с ними. Восстанавливайте в отдельную папку; ничего не изменено.`);
      }
    }
    const existing = await stat(target).catch(() => null);
    if (existing && (!existing.isDirectory() || (await readdir(target)).length > 0)) {
      return refuse(`Папка ${target} уже существует и не пуста. Восстановление пишет только в пустую или новую папку; ничего не изменено.`);
    }
    run.createdTarget = !existing;
    await mkdir(target, { recursive: true, mode: 0o700 });
    run.target = target;
    run.work = await workFolder(path.dirname(target), '.hr-restore-tmp-', log);
    log.info(`Восстановление копии ${options.file} в ${target}`);
    result = await restoreInto(options, target, run.work, log, run.controller.signal);
  } catch (e) {
    result = failure(log, e);
  } finally {
    if (run.work) await rm(run.work, { recursive: true, force: true }).catch(() => {});
    run.work = null;
  }
  try {
    if (result.ok) {
      log.info('Итог: копия восстановлена, все проверки пройдены. Чтобы запустить приложение на ней, задайте:');
      log.info(`  HR_DB_URL=file:${path.join(target, 'hr.db')}`);
      log.info(`  HR_UPLOAD_DIR=${path.join(target, 'uploads')}`);
      return result;
    }
    // Undo what this run put there (the folder was new or empty), so a re-run is not blocked.
    if (run.target) {
      if (run.createdTarget) await rm(target, { recursive: true, force: true });
      else for (const name of await readdir(target)) await rm(path.join(target, name), { recursive: true, force: true });
      if (!result.cancelled) log.error(`Итог: КОПИЯ НЕ ВОССТАНОВЛЕНА. Всё распакованное этим запуском удалено из ${target}.`);
    }
    return result;
  } finally {
    if (activeRestore === run) activeRestore = null;
  }
}

const USAGE =
  'Использование:\n' +
  '  pnpm backup:verify <файл копии> --identity <файл ключа> [--work-dir <папка>] [--unencrypted]\n' +
  '  pnpm backup:restore <файл копии> --to <пустая папка> --identity <файл ключа> [--unencrypted]\n' +
  'Вместо --identity можно задать HR_BACKUP_IDENTITY_FILE.';

/** The live data and uploads folders named by the environment (as the app reads them). */
function liveDirsFromEnv(env: NodeJS.ProcessEnv): string[] {
  const dbFile = databaseFilePath(env.HR_DB_URL || `file:${DEFAULT_DB_FILE}`);
  return [...(dbFile ? [path.dirname(dbFile)] : []), path.resolve(env.HR_UPLOAD_DIR || 'data/uploads')];
}

export type RestoreArgs = { file: string; to: string | null; identity: string | null; workDir: string | null; unencrypted: boolean };

/** `--name value` pairs and the remaining positional words; null when malformed. */
export function parseRestoreArgs(argv: string[]): RestoreArgs | null {
  const out: RestoreArgs = { file: '', to: null, identity: null, workDir: null, unencrypted: false };
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--unencrypted') out.unencrypted = true;
    else if (a === '--to' || a === '--identity' || a === '--work-dir') {
      const value = argv[++i];
      if (!value) return null;
      if (a === '--to') out.to = value;
      else if (a === '--identity') out.identity = value;
      else out.workDir = value;
    } else if (a.startsWith('--')) return null;
    else positional.push(a);
  }
  if (positional.length !== 1) return null;
  out.file = positional[0];
  return out;
}

async function main(): Promise<void> {
  const [command, ...argv] = process.argv.slice(2);
  const args = parseRestoreArgs(argv);
  const env = process.env;
  const fromEnv = env.HR_BACKUP_IDENTITY_PASSPHRASE;
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]] as const) {
    process.once(signal, () => {
      if (abortActiveRestore()) console.error(`Прервано (${signal}): расшифрованные и распакованные файлы этого запуска удалены.`);
      process.exit(code);
    });
  }
  const common = args && {
    file: args.file,
    allowUnencrypted: args.unencrypted,
    identityFile: args.identity ?? (env.HR_BACKUP_IDENTITY_FILE || undefined),
    passphrase: fromEnv !== undefined ? async () => fromEnv : undefined,
  };
  let result: RestoreResult | null = null;
  if (command === 'verify' && common && args.to === null) {
    result = await verifyBackup({ ...common, workDir: args.workDir ?? undefined });
  } else if (command === 'restore' && common && args.to !== null && args.workDir === null) {
    result = await restoreBackup({ ...common, to: args.to, liveDirs: liveDirsFromEnv(env) });
  } else {
    console.error(USAGE);
  }
  process.exitCode = result?.cancelled ? 130 : result?.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
