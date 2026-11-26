import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, open, readdir, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { pathToFileURL } from 'node:url';
import { createClient } from '@libsql/client';
import { DEFAULT_DB_FILE, databaseFilePath } from '@/features/settings/backup-status';
import { Decrypter } from 'age-encryption';
import { AGE_MAGIC, classifyDecryptError, loadIdentity, MESSAGES, promptHidden, type PassphraseSource } from './age';
import { checkArchive, extractArchive, type Tools } from './archive';
import { isInside, resolveReal } from './files';
import { consoleLog, describeError, OpsError, type Log } from './log';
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

export type RestoreResult = { ok: boolean; checks: Check[]; warnings: string[]; error: string | null };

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
  /** Where private temp folders are made (default: the system temp folder). */
  tempRoot?: string;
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

    let rows: Awaited<ReturnType<typeof documentRows>> = [];
    try {
      rows = await documentRows(client);
    } catch {
      rows = [];
    }
    const found = documentProblems(rows, new Map(uploads.map((f) => [f.rel, f.bytes])));
    const key = (p: { id: number; problem: string }) => `${p.id}:${p.problem}`;
    const expected = new Set(manifest.documentProblems.map(key));
    const unexpected = found.filter((p) => !expected.has(key(p)));
    const vanished = manifest.documentProblems.filter((p) => !found.some((f) => key(f) === key(p)));
    for (const p of found.filter((x) => expected.has(key(x)))) {
      warnings.push(`документ ${p.id} (${p.storedPath}): ${p.problem === 'missing' ? 'файла не было' : 'размер отличался'} уже при создании копии`);
    }
    const docOk = unexpected.length === 0 && vanished.length === 0;
    checks.push({
      id: 'documents',
      ok: docOk,
      detail: docOk
        ? `документов ${rows.length}${found.length ? `, из них без файла с самого начала ${found.length}` : ''}`
        : unexpected.map((p) => `документ ${p.id}: ${p.problem === 'missing' ? 'нет файла' : 'другой размер'}`).concat(vanished.map((p) => `документ ${p.id}: опись не сходится`)).join('; '),
    });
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

/** Decrypts, checks and unpacks `file` into the empty folder `target`, then checks the result. */
async function restoreInto(options: RestoreOptions, target: string, log: Log): Promise<RestoreResult> {
  const t = tools(options);
  const work = await mkdtemp(path.join(options.tempRoot ?? os.tmpdir(), 'hr-restore-'));
  try {
    const st = await stat(options.file).catch(() => null);
    if (!st?.isFile()) throw new OpsError(`Файл копии не найден: ${options.file}`);
    const archive = await plainArchive(options.file, work, options, log);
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
    const error = describeError(e);
    log.error(`Ошибка: ${error}`);
    return { ok: false, checks: [], warnings: [], error };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export async function verifyBackup(options: RestoreOptions): Promise<RestoreResult> {
  const log = options.log ?? consoleLog;
  log.info(`Проверка копии ${options.file}`);
  const target = await mkdtemp(path.join(options.tempRoot ?? os.tmpdir(), 'hr-verify-'));
  try {
    const result = await restoreInto(options, target, log);
    log.info(result.ok ? 'Итог: копия восстанавливается, все проверки пройдены.' : 'Итог: КОПИЯ НЕ ПРОШЛА ПРОВЕРКУ.');
    return result;
  } finally {
    await rm(target, { recursive: true, force: true });
  }
}

export async function restoreBackup(options: RestoreOptions & { to: string; liveDirs?: string[] }): Promise<RestoreResult> {
  const log = options.log ?? consoleLog;
  const target = path.resolve(options.to);
  const refuse = (error: string): RestoreResult => {
    log.error(`Ошибка: ${error}`);
    return { ok: false, checks: [], warnings: [], error };
  };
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
  const created = !existing;
  await mkdir(target, { recursive: true, mode: 0o700 });
  log.info(`Восстановление копии ${options.file} в ${target}`);
  const result = await restoreInto(options, target, log);
  if (result.ok) {
    log.info('Итог: копия восстановлена, все проверки пройдены. Чтобы запустить приложение на ней, задайте:');
    log.info(`  HR_DB_URL=file:${path.join(target, 'hr.db')}`);
    log.info(`  HR_UPLOAD_DIR=${path.join(target, 'uploads')}`);
    return result;
  }
  // Undo what this run put there (the folder was new or empty), so a re-run is not blocked.
  if (created) await rm(target, { recursive: true, force: true });
  else for (const name of await readdir(target)) await rm(path.join(target, name), { recursive: true, force: true });
  log.error(`Итог: КОПИЯ НЕ ВОССТАНОВЛЕНА. Всё распакованное этим запуском удалено из ${target}.`);
  return result;
}

const USAGE =
  'Использование:\n' +
  '  pnpm backup:verify <файл копии> --identity <файл ключа> [--unencrypted]\n' +
  '  pnpm backup:restore <файл копии> --to <пустая папка> --identity <файл ключа> [--unencrypted]\n' +
  'Вместо --identity можно задать HR_BACKUP_IDENTITY_FILE.';

/** The live data and uploads folders named by the environment (as the app reads them). */
function liveDirsFromEnv(env: NodeJS.ProcessEnv): string[] {
  const dbFile = databaseFilePath(env.HR_DB_URL || `file:${DEFAULT_DB_FILE}`);
  return [...(dbFile ? [path.dirname(dbFile)] : []), path.resolve(env.HR_UPLOAD_DIR || 'data/uploads')];
}

/** `--name value` pairs and the remaining positional words; null when malformed. */
export function parseRestoreArgs(argv: string[]): { file: string; to: string | null; identity: string | null; unencrypted: boolean } | null {
  let to: string | null = null;
  let identity: string | null = null;
  let unencrypted = false;
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--unencrypted') unencrypted = true;
    else if (a === '--to' || a === '--identity') {
      const value = argv[++i];
      if (!value) return null;
      if (a === '--to') to = value;
      else identity = value;
    } else if (a.startsWith('--')) return null;
    else positional.push(a);
  }
  return positional.length === 1 ? { file: positional[0], to, identity, unencrypted } : null;
}

async function main(): Promise<void> {
  const [command, ...argv] = process.argv.slice(2);
  const args = parseRestoreArgs(argv);
  const env = process.env;
  const fromEnv = env.HR_BACKUP_IDENTITY_PASSPHRASE;
  const common = args && {
    file: args.file,
    allowUnencrypted: args.unencrypted,
    identityFile: args.identity ?? (env.HR_BACKUP_IDENTITY_FILE || undefined),
    passphrase: fromEnv !== undefined ? async () => fromEnv : undefined,
  };
  let result: RestoreResult | null = null;
  if (command === 'verify' && common && args.to === null) {
    result = await verifyBackup(common);
  } else if (command === 'restore' && common && args.to !== null) {
    result = await restoreBackup({ ...common, to: args.to, liveDirs: liveDirsFromEnv(env) });
  } else {
    console.error(USAGE);
  }
  process.exitCode = result?.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
