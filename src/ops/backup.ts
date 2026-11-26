import { link, mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  backupStatusPath,
  databaseFilePath,
  readBackupStatus,
  type BackupStatus,
  type EnvLike,
} from '@/features/settings/backup-status';
import { checkRecipient, writeArchive, type Tools } from './archive';
import { backupFileName, isInside, PARTIAL_SUFFIX, pruneBackups, removeStaleLeftovers, TEMP_PREFIX } from './files';
import { consoleLog, describeError, formatBytes, OpsError, type Log } from './log';
import { buildManifest, listUploads, snapshotDatabase } from './manifest';
import { writeBackupStatus } from './status';
import { runUpload } from './upload';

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
  /** HR_BACKUP_GPG_RECIPIENT; null when unset. */
  recipient: string | null;
  /** `--unencrypted`: allowed only on purpose, recorded in the status. */
  unencrypted: boolean;
  keep: number;
  uploadCommand: string | null;
  now?: () => number;
  tar?: string;
  gpg?: string;
  env?: NodeJS.ProcessEnv;
  log?: Log;
};

export type BackupResult = { ok: boolean; file: string | null; status: BackupStatus };

export const DEFAULT_BACKUP_DIR = 'data/backups';
export const DEFAULT_KEEP = 14;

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
  const dbUrl = env.HR_DB_URL || 'file:./data/hr.db';
  return {
    ok: true,
    options: {
      dbUrl,
      uploadDir: path.resolve(env.HR_UPLOAD_DIR || 'data/uploads'),
      backupDir: path.resolve(env.HR_BACKUP_DIR || DEFAULT_BACKUP_DIR),
      statusFile: backupStatusPath({ HR_DB_URL: dbUrl, HR_BACKUP_STATUS_FILE: env.HR_BACKUP_STATUS_FILE }),
      recipient: env.HR_BACKUP_GPG_RECIPIENT?.trim() || null,
      unencrypted: argv.includes('--unencrypted'),
      keep,
      uploadCommand: env.HR_BACKUP_UPLOAD_CMD?.trim() || null,
    },
  };
}

const STEPS = 6;

export async function runBackup(options: BackupOptions): Promise<BackupResult> {
  const log = options.log ?? consoleLog;
  const now = options.now ?? Date.now;
  const tools: Tools = { tar: options.tar ?? 'tar', gpg: options.gpg ?? 'gpg', env: options.env ?? process.env };
  const step = (n: number, text: string) => log.info(`Шаг ${n} из ${STEPS}. ${text}`);
  const detail = (line: string) => log.error(`  подробности: ${line}`);
  const previous = await readBackupStatus(options.statusFile);

  let tempDir: string | null = null;
  let finalFile: string | null = null;
  let sizeBytes: number | null = null;
  let uploaded: boolean | null = null;
  let warning: string | null = null;
  let error: string | null = null;
  const encrypted = !options.unencrypted;
  const backupDir = path.resolve(options.backupDir);
  const uploadDir = path.resolve(options.uploadDir);

  try {
    // Checks first: a refused run creates nothing but the status.
    if (encrypted && !options.recipient) {
      throw new OpsError(
        'Не задан HR_BACKUP_GPG_RECIPIENT — открытый ключ, которым шифруются копии. Копия не создана. ' +
          'Настройка описана в README, раздел «Резервные копии». Для опыта без шифрования: --unencrypted.',
      );
    }
    const dbFile = databaseFilePath(options.dbUrl);
    if (!dbFile) throw new OpsError('Копия возможна только для базы в файле (HR_DB_URL вида file:путь).');
    if (isInside(backupDir, uploadDir)) throw new OpsError('HR_BACKUP_DIR не может быть внутри папки загрузок.');
    if (isInside(dbFile, backupDir)) throw new OpsError('Файл базы не может лежать в папке копий.');
    if (encrypted) await checkRecipient(tools, options.recipient!);

    log.info(encrypted ? 'Резервная копия HRmanager (зашифрованная).' : 'Резервная копия HRmanager БЕЗ шифрования (--unencrypted).');
    await mkdir(backupDir, { recursive: true, mode: 0o700 });
    await removeStaleLeftovers(backupDir, Date.now());
    tempDir = await mkdtemp(path.join(backupDir, TEMP_PREFIX)); // mode 0700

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
      warning = `У ${manifest.documentProblems.length} документов в базе нет файла нужного размера в папке загрузок.`;
      log.error(`Внимание: ${warning}`);
      for (const p of manifest.documentProblems) {
        log.error(`  документ ${p.id}: ${p.storedPath} — ${p.problem === 'missing' ? 'файла нет' : 'другой размер'}`);
      }
    }

    const name = backupFileName(startedAt, encrypted);
    const target = path.join(backupDir, name);
    const partial = target + PARTIAL_SUFFIX;
    // Only our own partial file is ever removed: another run's (same second) is left alone.
    let ownPartial = true;
    try {
      sizeBytes = await writeArchive({
        tempDir,
        uploadDir,
        uploads,
        out: partial,
        recipient: encrypted ? options.recipient : null,
        tools,
        detail,
      });
      // link() fails if the name exists: an existing copy is never overwritten.
      await link(partial, target).catch((e: NodeJS.ErrnoException) => {
        if (e.code === 'EEXIST') throw new OpsError(`Копия ${name} уже есть; она не перезаписана. Повторите через секунду.`);
        throw e;
      });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') {
        ownPartial = false;
        throw new OpsError(`Другой запуск копии уже пишет ${name}${PARTIAL_SUFFIX}; этот запуск остановлен.`);
      }
      throw e;
    } finally {
      if (ownPartial) await unlink(partial).catch(() => {});
    }
    finalFile = target;
    step(3, `Архив ${encrypted ? 'зашифрован и ' : ''}записан: ${target} (${formatBytes(sizeBytes)}).`);

    if (options.uploadCommand) {
      uploaded = false;
      await runUpload(options.uploadCommand, target, tools.env, detail);
      uploaded = true;
      step(4, 'Копия отправлена командой из HR_BACKUP_UPLOAD_CMD.');
    } else {
      step(4, 'Отправка не настроена (HR_BACKUP_UPLOAD_CMD), копия только на этом компьютере.');
    }

    const removed = await pruneBackups(backupDir, options.keep);
    step(5, `Хранится не больше ${options.keep} копий; удалено старых: ${removed.length}.`);
  } catch (e) {
    error = describeError(e);
    log.error(`Ошибка: ${error}`);
  } finally {
    if (tempDir) {
      // The temp folder holds a link to the live uploads folder: drop the link itself first
      // (unlink never follows it), so the recursive removal can only see our own files.
      await unlink(path.join(tempDir, 'uploads')).catch(() => {});
      await rm(tempDir, { recursive: true, force: true });
    }
  }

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
    warning,
  };
  try {
    await writeBackupStatus(options.statusFile, status);
    step(6, `Состояние записано: ${options.statusFile}.`);
  } catch (e) {
    log.error(`Ошибка: не удалось записать файл состояния ${options.statusFile}: ${describeError(e)}`);
    return { ok: false, file: finalFile, status: { ...status, ok: false } };
  }
  log.info(ok ? `Готово: копия ${finalFile} создана.` : 'Копия НЕ создана или не отправлена, см. ошибку выше.');
  return { ok, file: finalFile, status };
}

async function main(): Promise<void> {
  const parsed = backupOptionsFromEnv(process.env, process.argv.slice(2));
  if (!parsed.ok) {
    console.error(parsed.error);
    process.exitCode = 1;
    return;
  }
  const result = await runBackup(parsed.options);
  process.exitCode = result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
