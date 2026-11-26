import { readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { link, lstat, mkdir, mkdtemp, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import {
  backupStatusPath,
  databaseFilePath,
  parseBackupStatus,
  readBackupStatus,
  type BackupStatus,
  type EnvLike,
} from '@/features/settings/backup-status';
import { validateRecipient } from './age';
import { writeArchive, type Tools } from './archive';
import {
  backupFileName,
  isInsideReal,
  PARTIAL_SUFFIX,
  pruneBackups,
  removeStalePartials,
  removeStaleTempDirs,
  removeTempDir,
  TEMP_PREFIX,
} from './files';
import { consoleLog, describeError, formatBytes, OpsError, type Log } from './log';
import { acquireLock, LOCK_FILE_NAME, releaseLock, releaseLockSync, type Lock } from './lock';
import { buildManifest, listUploads, snapshotDatabase } from './manifest';
import { killActiveChildren } from './proc';
import { writeBackupStatus } from './status';
import { parseCommand, runUpload } from './upload';

/**
 * `pnpm backup`: a consistent, encrypted copy of the database and the uploads folder.
 * Never writes to or deletes live data: the database is read through VACUUM INTO, the
 * uploads are only read, and pruning touches only files named like our copies.
 */

export type BackupOptions = {
  dbUrl: string;
  uploadDir: string;
  backupDir: string;
  statusFile: string;
  /** HR_BACKUP_AGE_RECIPIENT (`age1…`); null when unset. */
  recipient: string | null;
  /** `--unencrypted`: allowed only on purpose, recorded in the status. */
  unencrypted: boolean;
  keep: number;
  uploadCommand: string | null;
  /** Upload command time limit; default 30 minutes. */
  uploadTimeoutMs?: number;
  now?: () => number;
  /** Test hook, see `writeArchive`. */
  createOutput?: (file: string) => Writable;
  tar?: string;
  env?: NodeJS.ProcessEnv;
  log?: Log;
};

export type BackupResult = { ok: boolean; file: string | null; status: BackupStatus };

export const DEFAULT_BACKUP_DIR = 'data/backups';
export const DEFAULT_KEEP = 14;
export const DEFAULT_UPLOAD_TIMEOUT_MIN = 30;

/** Reads the environment and arguments once, at the entry point. */
export function backupOptionsFromEnv(
  env: EnvLike,
  argv: string[],
): { ok: true; options: BackupOptions } | { ok: false; error: string } {
  const unknown = argv.filter((a) => a !== '--unencrypted');
  if (unknown.length > 0) return { ok: false, error: `Неизвестный аргумент: ${unknown[0]}. Допустим только --unencrypted.` };
  let keep = DEFAULT_KEEP;
  if (env.HR_BACKUP_KEEP?.trim()) {
    const n = Number(env.HR_BACKUP_KEEP);
    if (!Number.isInteger(n) || n < 1) return { ok: false, error: 'HR_BACKUP_KEEP должно быть целым числом не меньше 1.' };
    keep = n;
  }
  let uploadTimeoutMs = DEFAULT_UPLOAD_TIMEOUT_MIN * 60_000;
  if (env.HR_BACKUP_UPLOAD_TIMEOUT_MIN?.trim()) {
    const n = Number(env.HR_BACKUP_UPLOAD_TIMEOUT_MIN);
    if (!Number.isFinite(n) || n <= 0) return { ok: false, error: 'HR_BACKUP_UPLOAD_TIMEOUT_MIN должно быть числом минут больше 0.' };
    uploadTimeoutMs = Math.round(n * 60_000);
  }
  const dbUrl = env.HR_DB_URL || 'file:./data/hr.db';
  return {
    ok: true,
    options: {
      dbUrl,
      uploadDir: path.resolve(env.HR_UPLOAD_DIR || 'data/uploads'),
      backupDir: path.resolve(env.HR_BACKUP_DIR || DEFAULT_BACKUP_DIR),
      statusFile: backupStatusPath({ HR_DB_URL: dbUrl, HR_BACKUP_STATUS_FILE: env.HR_BACKUP_STATUS_FILE }),
      recipient: env.HR_BACKUP_AGE_RECIPIENT?.trim() || null,
      unencrypted: argv.includes('--unencrypted'),
      keep,
      uploadCommand: env.HR_BACKUP_UPLOAD_CMD?.trim() || null,
      uploadTimeoutMs,
    },
  };
}

const STEPS = 6;

/** What a signal handler must undo for the run in progress (one run per process). */
type ActiveRun = {
  tempDir: string | null;
  partial: string | null;
  finalFile: string | null;
  lock: Lock | null;
  controller: AbortController;
  statusFile: string;
  previous: BackupStatus | null;
  now: () => number;
};
let activeRun: ActiveRun | null = null;

function writeStatusSync(file: string, status: BackupStatus): void {
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, JSON.stringify(status, null, 2) + '\n', { mode: 0o644, flag: 'wx' });
  renameSync(temp, file);
}

function failedStatus(previous: BackupStatus | null, at: number, error: string): BackupStatus {
  return {
    lastRunAt: at,
    lastSuccessAt: previous?.lastSuccessAt ?? null,
    ok: false,
    file: null,
    sizeBytes: null,
    encrypted: null,
    uploaded: null,
    error,
    warning: null,
    lastSuccess: previous?.lastSuccess ?? null,
  };
}

const quietly = (f: () => void) => {
  try {
    f();
  } catch {
    // Best effort while the process is being stopped.
  }
};

/**
 * For SIGINT/SIGTERM/SIGHUP: marks the run cancelled (nothing new starts), kills its
 * children, removes the temp folder (plaintext snapshot) and the run's own partial file,
 * releases the lock and records the interruption. Synchronous, so it completes before
 * the process exits. Returns null when no run was in progress, else whether the copy
 * itself had already been written.
 */
export function abortActiveRun(reason: string): { copyMade: boolean } | null {
  const run = activeRun;
  if (!run) return null;
  activeRun = null;
  run.controller.abort();
  killActiveChildren();
  if (run.tempDir) {
    const dir = run.tempDir;
    quietly(() => unlinkSync(path.join(dir, 'uploads')));
    quietly(() => rmSync(dir, { recursive: true, force: true }));
  }
  if (run.partial) {
    const partial = run.partial;
    quietly(() => unlinkSync(partial));
  }
  quietly(() => {
    // The previous status may not have been read yet when the signal came.
    let previous = run.previous;
    if (!previous) {
      try {
        previous = parseBackupStatus(readFileSync(run.statusFile, 'utf8'));
      } catch {
        previous = null;
      }
    }
    writeStatusSync(run.statusFile, failedStatus(previous, run.now(), reason));
  });
  if (run.lock) releaseLockSync(run.lock);
  return { copyMade: run.finalFile !== null };
}

/** A run refused before it started (bad settings): still recorded, so the page shows it. */
export async function recordRefusal(statusFile: string, error: string, now: number = Date.now()): Promise<void> {
  const previous = await readBackupStatus(statusFile);
  await writeBackupStatus(statusFile, failedStatus(previous, now, error));
}

export async function runBackup(options: BackupOptions): Promise<BackupResult> {
  const log = options.log ?? consoleLog;
  const now = options.now ?? Date.now;
  const controller = new AbortController();
  const tools: Tools = { tar: options.tar ?? 'tar', env: options.env ?? process.env, signal: controller.signal };
  const step = (n: number, text: string) => log.info(`Шаг ${n} из ${STEPS}. ${text}`);
  const detail = (line: string) => log.error(`  подробности: ${line}`);
  // Registered before the first await, so a signal at any moment finds the run.
  const run: ActiveRun = { tempDir: null, partial: null, finalFile: null, lock: null, controller, statusFile: options.statusFile, previous: null, now };
  activeRun = run;
  const previous = await readBackupStatus(options.statusFile);
  run.previous = previous;
  /** Between steps: after an abort nothing further is started. */
  const checkpoint = () => {
    if (controller.signal.aborted) throw new OpsError('Запуск прерван.');
  };
  const dropTempDir = async () => {
    if (!run.tempDir) return;
    const dir = run.tempDir;
    run.tempDir = null;
    await removeTempDir(dir).catch((e) => log.error(`Ошибка: не удалось удалить временную папку ${dir}: ${describeError(e)}`));
  };

  let finalFile: string | null = null;
  let sizeBytes: number | null = null;
  let uploaded: boolean | null = null;
  const warnings: string[] = [];
  let error: string | null = null;
  const encrypted = !options.unencrypted;
  const backupDir = path.resolve(options.backupDir);
  const uploadDir = path.resolve(options.uploadDir);

  try {
    // Checks first: a refused run creates nothing but the status.
    if (encrypted && !options.recipient) {
      throw new OpsError(
        'Не задан HR_BACKUP_AGE_RECIPIENT — открытый ключ age (age1…), которым шифруются копии. Копия не создана. ' +
          'Настройка описана в README, раздел «Резервные копии». Для опыта без шифрования: --unencrypted.',
      );
    }
    const dbFile = databaseFilePath(options.dbUrl);
    if (!dbFile) throw new OpsError('Копия возможна только для базы в файле (HR_DB_URL вида file:путь).');
    const dbStat = await lstat(dbFile).catch(() => null);
    if (!dbStat?.isFile()) throw new OpsError(`Файл базы не найден: ${dbFile}`);
    if (await isInsideReal(backupDir, uploadDir)) throw new OpsError('HR_BACKUP_DIR не может быть внутри папки загрузок.');
    if (await isInsideReal(dbFile, backupDir)) throw new OpsError('Файл базы не может лежать в папке копий.');
    const recipient = encrypted ? validateRecipient(options.recipient!) : null;
    // A broken upload template is found now, not after the archive is made.
    if (options.uploadCommand && encrypted) parseCommand(options.uploadCommand);

    // One run at a time. Holding the lock, no other live run exists, so stale temp
    // folders found below belong to crashed runs only.
    const dataDir = path.dirname(dbFile);
    run.lock = await acquireLock(path.join(dataDir, LOCK_FILE_NAME));
    checkpoint();

    log.info(encrypted ? 'Резервная копия HRmanager (зашифрованная).' : 'Резервная копия HRmanager БЕЗ шифрования (--unencrypted).');
    // The plaintext snapshot never goes to HR_BACKUP_DIR (it may be synced or mounted):
    // its private temp folder lives beside the database file. Only the finished
    // (encrypted) archive is written to HR_BACKUP_DIR.
    await removeStaleTempDirs(dataDir, Date.now(), { warn: (l) => log.error(l) });
    run.tempDir = await mkdtemp(path.join(dataDir, TEMP_PREFIX)); // mode 0700
    const tempDir = run.tempDir;
    await mkdir(backupDir, { recursive: true, mode: 0o700 });
    await removeStalePartials(backupDir, Date.now());
    checkpoint();

    const snapshot = path.join(tempDir, 'hr.db');
    await snapshotDatabase(dbFile, snapshot, tempDir);
    const uploads = await listUploads(uploadDir);
    const startedAt = now();
    const manifest = await buildManifest({ snapshot, uploads, now: startedAt });
    await writeFile(path.join(tempDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600 });
    const rows = Object.values(manifest.tables).reduce((a, b) => a + b, 0);
    step(1, `Снимок базы: ${formatBytes(manifest.database.bytes)}, таблиц ${Object.keys(manifest.tables).length}, строк ${rows}.`);
    step(2, `Опись: файлов в загрузках ${manifest.uploads.files} (${formatBytes(manifest.uploads.bytes)}).`);
    if (manifest.documentProblems.length > 0) {
      const w = `У ${manifest.documentProblems.length} документов в базе нет файла нужного размера в папке загрузок.`;
      warnings.push(w);
      log.error(`Внимание: ${w}`);
      for (const p of manifest.documentProblems) {
        log.error(`  документ ${p.id}: ${p.storedPath} — ${p.problem === 'missing' ? 'файла нет' : 'другой размер'}`);
      }
    }
    checkpoint();

    const name = backupFileName(startedAt, encrypted);
    const target = path.join(backupDir, name);
    const partial = target + PARTIAL_SUFFIX;
    // Only our own partial file is ever removed: another run's (same second) is left alone.
    let ownPartial = true;
    run.partial = partial;
    try {
      sizeBytes = await writeArchive({
        tempDir,
        uploadDir,
        uploads,
        out: partial,
        recipient,
        tools,
        detail,
        createOutput: options.createOutput,
      });
      checkpoint();
      // link() fails if the name exists: an existing copy is never overwritten.
      await link(partial, target).catch((e: NodeJS.ErrnoException) => {
        if (e.code === 'EEXIST') throw new OpsError(`Копия ${name} уже есть; она не перезаписана. Повторите через секунду.`);
        throw e;
      });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') {
        ownPartial = false;
        run.partial = null;
        throw new OpsError(`Другой запуск копии уже пишет ${name}${PARTIAL_SUFFIX}; этот запуск остановлен.`);
      }
      throw e;
    } finally {
      if (ownPartial) await unlink(partial).catch(() => {});
      run.partial = null;
    }
    finalFile = target;
    run.finalFile = target;
    // The plaintext snapshot is not needed any more: gone before upload and pruning.
    await dropTempDir();
    step(3, `Архив ${encrypted ? 'зашифрован и ' : ''}записан: ${target} (${formatBytes(sizeBytes)}).`);
    checkpoint();

    let uploadError: unknown = null;
    if (options.uploadCommand && !encrypted) {
      // An experiment must never send plaintext passports to a third party.
      uploaded = false;
      const w = 'Незашифрованная копия не отправляется (HR_BACKUP_UPLOAD_CMD пропущена).';
      warnings.push(w);
      step(4, w);
    } else if (options.uploadCommand) {
      uploaded = false;
      try {
        await runUpload(
          options.uploadCommand,
          target,
          tools.env,
          detail,
          options.uploadTimeoutMs ?? DEFAULT_UPLOAD_TIMEOUT_MIN * 60_000,
          controller.signal,
        );
        uploaded = true;
        step(4, 'Копия отправлена командой из HR_BACKUP_UPLOAD_CMD.');
      } catch (e) {
        uploadError = e;
        step(4, 'Отправка НЕ удалась (причина ниже); локальная копия сохранена.');
      }
    } else {
      step(4, 'Отправка не настроена (HR_BACKUP_UPLOAD_CMD), копия только на этом компьютере.');
    }
    checkpoint();

    // Pruned even when the upload failed: a broken upload must not fill the disk night after night.
    const removed = await pruneBackups(backupDir, options.keep);
    step(5, `Хранится не больше ${options.keep} копий каждого вида; удалено старых: ${removed.length}.`);
    if (uploadError) throw uploadError;
  } catch (e) {
    error = describeError(e);
    log.error(`Ошибка: ${error}`);
  } finally {
    await dropTempDir();
  }
  if (activeRun !== run) {
    // A signal handler already cleaned up and recorded the interruption.
    return { ok: false, file: finalFile, status: failedStatus(previous, now(), 'Запуск прерван.') };
  }
  activeRun = null;

  const finishedAt = now();
  const ok = error === null;
  const status: BackupStatus = {
    lastRunAt: finishedAt,
    lastSuccessAt: ok ? finishedAt : (previous?.lastSuccessAt ?? null),
    ok,
    file: finalFile ? path.basename(finalFile) : null,
    sizeBytes: finalFile ? sizeBytes : null,
    encrypted: finalFile ? encrypted : null,
    uploaded,
    error,
    warning: warnings.length > 0 ? warnings.join(' ') : null,
    lastSuccess:
      ok && finalFile && sizeBytes !== null
        ? { at: finishedAt, file: path.basename(finalFile), sizeBytes, encrypted, uploaded }
        : (previous?.lastSuccess ?? null),
  };
  let statusWritten = true;
  try {
    await writeBackupStatus(options.statusFile, status);
    step(6, `Состояние записано: ${options.statusFile}.`);
  } catch (e) {
    statusWritten = false;
    log.error(`Ошибка: не удалось записать файл состояния ${options.statusFile}: ${describeError(e)}`);
  } finally {
    if (run.lock) await releaseLock(run.lock);
  }
  if (!statusWritten) return { ok: false, file: finalFile, status: { ...status, ok: false } };
  log.info(ok ? `Готово: копия ${finalFile} создана.` : finalFile ? `Копия ${finalFile} создана, но запуск не удался, см. ошибку выше.` : 'Копия НЕ создана, см. ошибку выше.');
  return { ok, file: finalFile, status };
}

async function main(): Promise<void> {
  const parsed = backupOptionsFromEnv(process.env, process.argv.slice(2));
  if (!parsed.ok) {
    console.error(`Ошибка: ${parsed.error} Копия не создана.`);
    await recordRefusal(backupStatusPath(process.env), parsed.error).catch(() => {});
    process.exitCode = 1;
    return;
  }
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]] as const) {
    process.once(signal, () => {
      const aborted = abortActiveRun(`Запуск прерван сигналом ${signal}.`);
      console.error(
        aborted?.copyMade
          ? `Прервано (${signal}): копия уже записана, но отправка или уборка старых копий не закончены.`
          : `Прервано (${signal}): временные файлы удалены, копия не создана.`,
      );
      process.exit(code);
    });
  }
  const result = await runBackup(parsed.options);
  process.exitCode = result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
