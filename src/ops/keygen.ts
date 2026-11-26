import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { newIdentityFile, promptHidden } from './age';
import { CancelledError, consoleLog, describeError, OpsError, type Log } from './log';

/**
 * `pnpm backup:keygen --out <file> [--no-passphrase]`: a new age key pair for backups,
 * made on the OWNER's computer. The file holds the private key (protected by a passphrase
 * unless --no-passphrase); only the printed public key goes to the server.
 */

export type KeygenOptions = {
  out: string;
  /** null: write the identity in plain form (--no-passphrase). */
  passphrase: string | null;
  log?: Log;
  now?: Date;
  /** Test only: a lower scrypt work factor so tests stay fast (default 18, as the age tool). */
  scryptWorkFactor?: number;
};

export async function generateKeyFile(options: KeygenOptions): Promise<{ recipient: string; file: string }> {
  const log = options.log ?? consoleLog;
  const file = path.resolve(options.out);
  if (options.passphrase !== null && options.passphrase.length < 10) {
    throw new OpsError('Парольная фраза слишком короткая: нужно не меньше 10 знаков (лучше 4–5 случайных слов).');
  }
  const { recipient, content } = await newIdentityFile(options.passphrase, options.now ?? new Date(), options.scryptWorkFactor);
  try {
    // `wx`: never overwrite an existing key — that would destroy access to every copy made with it.
    await writeFile(file, content, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new OpsError(`Файл ${file} уже существует; он не перезаписан. Укажите другое имя.`);
    }
    throw error;
  }
  log.info(`Ключ записан: ${file}${options.passphrase === null ? ' (БЕЗ парольной фразы)' : ' (защищён парольной фразой)'}.`);
  log.info('Открытый ключ (его — и только его — задайте на сервере в HR_BACKUP_AGE_RECIPIENT):');
  log.info(recipient);
  log.info('1. Поставьте на сервере HR_BACKUP_AGE_RECIPIENT=' + recipient + ' — это единственное, что туда переносится.');
  log.info('2. Храните этот файл ключа и его парольную фразу в двух надёжных местах: без них копии не откроет никто, в том числе вы.');
  log.info('3. Никогда не копируйте этот файл на сервер.');
  if (options.passphrase === null) {
    log.error('Внимание: файл ключа не защищён парольной фразой — любой, кто получит этот файл, прочитает все копии.');
  }
  return { recipient, file };
}

export function parseKeygenArgs(argv: string[]): { out: string; noPassphrase: boolean } | null {
  let out: string | null = null;
  let noPassphrase = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out' && argv[i + 1]) out = argv[++i];
    else if (argv[i] === '--no-passphrase') noPassphrase = true;
    else return null;
  }
  return out ? { out, noPassphrase } : null;
}

async function askPassphrase(env: NodeJS.ProcessEnv): Promise<string> {
  if (env.HR_BACKUP_IDENTITY_PASSPHRASE !== undefined) return env.HR_BACKUP_IDENTITY_PASSPHRASE;
  const first = await promptHidden('Парольная фраза для файла ключа: ');
  const second = await promptHidden('Повторите парольную фразу: ');
  if (first !== second) throw new OpsError('Фразы не совпали. Ничего не записано.');
  return first;
}

async function main(): Promise<void> {
  const args = parseKeygenArgs(process.argv.slice(2));
  if (!args) {
    console.error('Использование: pnpm backup:keygen --out <файл ключа> [--no-passphrase]');
    process.exitCode = 1;
    return;
  }
  try {
    const passphrase = args.noPassphrase ? null : await askPassphrase(process.env);
    await generateKeyFile({ out: args.out, passphrase });
  } catch (error) {
    if (error instanceof CancelledError) {
      console.error(error.message);
      process.exitCode = 130;
      return;
    }
    console.error(`Ошибка: ${describeError(error)}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
