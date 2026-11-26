import { readFile, stat } from 'node:fs/promises';
import { Writable } from 'node:stream';
import readline from 'node:readline';
import { armor, Decrypter, Encrypter, generateX25519Identity, identityToRecipient } from 'age-encryption';
import { CancelledError, OpsError } from './log';

/**
 * Encryption in the age format (https://age-encryption.org/v1) with the `age-encryption`
 * package: in-process, streaming, no agent, no sockets. The files stay readable with the
 * standard `age` tool: `age -d -i key.txt copy.tar.gz.age | tar -xz`.
 */

/** First line of every binary age file. */
export const AGE_MAGIC = 'age-encryption.org/v1';
const ARMOR_BEGIN = '-----BEGIN AGE ENCRYPTED FILE-----';

/** An X25519 recipient: `age1` + 58 bech32 characters (lower case). */
const RECIPIENT_SHAPE = /^age1[02-9ac-hj-np-z]{58}$/;

/** Checks a recipient before any work is done; the library is the final judge (checksum). */
export function validateRecipient(recipient: string): string {
  const value = recipient.trim();
  const refuse = () =>
    new OpsError(
      'HR_BACKUP_AGE_RECIPIENT не похож на открытый ключ age (строка из 62 знаков, начинается с age1). ' +
        'Скопируйте его целиком из вывода pnpm backup:keygen. Копия не создана.',
    );
  if (!RECIPIENT_SHAPE.test(value)) throw refuse();
  try {
    new Encrypter().addRecipient(value);
  } catch {
    throw refuse();
  }
  return value;
}

/** Wraps a plaintext web stream into an age-encrypted web stream for `recipient` (streaming, 64 KB chunks). */
export async function encryptStream(recipient: string, input: ReadableStream<Uint8Array>): Promise<ReadableStream<Uint8Array>> {
  const e = new Encrypter();
  e.addRecipient(recipient);
  return e.encrypt(input);
}

export type DecryptFailure = 'wrongKey' | 'damaged';

/**
 * What a decryption error means, as far as the format allows. "No identity matched" means
 * no recipient stanza in the header opens with this key: normally a copy made for another
 * key, but a damaged recipient stanza looks exactly the same. Every other error (header
 * syntax, header MAC, a payload chunk failing authentication, a cut-off file) is damage.
 */
export function classifyDecryptError(error: unknown): DecryptFailure {
  const message = error instanceof Error ? error.message : String(error);
  return /no identity matched/i.test(message) ? 'wrongKey' : 'damaged';
}

export const MESSAGES = {
  wrongKey:
    'Копия зашифрована для другого ключа: этот файл ключа к ней не подходит. ' +
    'Возьмите ключ, открытый ключ которого (age1…) был задан в HR_BACKUP_AGE_RECIPIENT, когда делалась копия. ' +
    'Так же выглядит повреждённое начало файла копии: если ключ точно тот, файл испорчен.',
  damaged: 'Файл копии повреждён или обрезан: расшифровка остановилась на проверке целостности.',
  wrongPassphrase: 'Неверная парольная фраза файла ключа.',
} as const;

/** Is this the start of an age file (binary or armored)? */
export function looksLikeAge(head: Buffer): boolean {
  const text = head.toString('latin1');
  return text.startsWith(AGE_MAGIC + '\n') || text.trimStart().startsWith(ARMOR_BEGIN);
}

export type PassphraseSource = () => Promise<string>;

export const MAX_IDENTITY_BYTES = 64 * 1024;

/**
 * Reads an identity file as written by `pnpm backup:keygen` (or `age-keygen`): either
 * plain text with an `AGE-SECRET-KEY-1…` line, or that text encrypted with a passphrase in
 * the age format (binary or armored), as the age tool also accepts.
 */
export async function loadIdentity(file: string, passphrase: PassphraseSource): Promise<string> {
  const st = await stat(file).catch(() => null);
  if (!st?.isFile()) throw new OpsError(`Файл ключа не найден или не читается: ${file}`);
  // A key file is a few hundred bytes; never read a large file (a copy given by mistake) into memory.
  if (st.size > MAX_IDENTITY_BYTES) throw new OpsError(`${file} — это не файл ключа (слишком большой). Укажите файл, созданный pnpm backup:keygen.`);
  let bytes: Buffer;
  try {
    bytes = await readFile(file);
  } catch {
    throw new OpsError(`Файл ключа не найден или не читается: ${file}`);
  }
  let text: string;
  if (looksLikeAge(bytes.subarray(0, 64))) {
    const raw = bytes.toString('latin1').trimStart().startsWith(ARMOR_BEGIN) ? decodeArmor(bytes.toString('utf8')) : bytes;
    const d = new Decrypter();
    d.addPassphrase(await passphrase());
    try {
      text = await d.decrypt(new Uint8Array(raw), 'text');
    } catch (error) {
      if (classifyDecryptError(error) === 'wrongKey') throw new OpsError(MESSAGES.wrongPassphrase);
      throw new OpsError(`Файл ключа ${file} повреждён.`);
    }
  } else {
    text = bytes.toString('utf8');
  }
  const line = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l.startsWith('AGE-SECRET-KEY-1'));
  if (!line) throw new OpsError(`В файле ${file} нет ключа age (строки AGE-SECRET-KEY-1…).`);
  try {
    new Decrypter().addIdentity(line);
  } catch {
    throw new OpsError(`Ключ в файле ${file} повреждён.`);
  }
  return line;
}

function decodeArmor(text: string): Uint8Array {
  try {
    return armor.decode(text);
  } catch {
    throw new OpsError('Файл ключа повреждён (неверная текстовая обёртка age).');
  }
}

/** A new key pair; `passphrase` null writes the identity in plain form. */
export async function newIdentityFile(
  passphrase: string | null,
  now: Date,
  scryptWorkFactor?: number,
): Promise<{ recipient: string; content: string | Uint8Array }> {
  const identity = await generateX25519Identity();
  const recipient = await identityToRecipient(identity);
  const text = `# created: ${now.toISOString()}\n# public key: ${recipient}\n${identity}\n`;
  if (passphrase === null) return { recipient, content: text };
  const e = new Encrypter();
  e.setPassphrase(passphrase);
  if (scryptWorkFactor !== undefined) e.setScryptWorkFactor(scryptWorkFactor);
  return { recipient, content: armor.encode(await e.encrypt(text)) };
}

export type PromptIo = { input: NodeJS.ReadableStream; isTTY: boolean; output: NodeJS.WritableStream };

/**
 * Asks for a passphrase on the terminal without echo. Never waits on a non-terminal:
 * without a TTY it fails with a clear message instead of hanging. Ctrl+C or Ctrl+D end
 * it with a `CancelledError` (the command then exits with code 130).
 */
export async function promptHidden(
  question: string,
  io: PromptIo = { input: process.stdin, isTTY: Boolean(process.stdin.isTTY), output: process.stderr },
): Promise<string> {
  if (!io.isTTY) {
    throw new OpsError(
      'Нужна парольная фраза файла ключа, но команда запущена не из терминала. ' +
        'Запустите её в терминале или задайте HR_BACKUP_IDENTITY_PASSPHRASE.',
    );
  }
  let muted = false;
  const output = new Writable({
    write(chunk, _encoding, callback) {
      if (!muted) io.output.write(chunk);
      callback();
    },
  });
  const rl = readline.createInterface({ input: io.input, output, terminal: true });
  try {
    return await new Promise<string>((resolve, reject) => {
      let answered = false;
      rl.on('SIGINT', () => reject(new CancelledError()));
      rl.on('close', () => {
        if (!answered) reject(new CancelledError());
      });
      rl.question(question, (answer) => {
        answered = true;
        resolve(answer);
      });
      muted = true;
    });
  } finally {
    rl.close();
    io.output.write('\n');
  }
}
