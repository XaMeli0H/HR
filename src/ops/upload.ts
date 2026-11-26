import { OpsError } from './log';
import { lastLine, start } from './proc';

/**
 * HR_BACKUP_UPLOAD_CMD, e.g. `rclone copy {file} remote:bucket`. Split into words
 * (single and double quotes group words, no escapes, no variables, no globbing) and run
 * WITHOUT a shell; `{file}` inside a word is replaced by the path, so the path is always
 * part of exactly one argument whatever characters it contains.
 */
export function parseCommand(template: string): string[] {
  const words: string[] = [];
  let current = '';
  let inWord = false;
  let quote: '"' | "'" | null = null;
  for (const ch of template) {
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      inWord = true;
    } else if (/\s/.test(ch)) {
      if (inWord) words.push(current);
      current = '';
      inWord = false;
    } else {
      current += ch;
      inWord = true;
    }
  }
  if (quote) throw new OpsError('В HR_BACKUP_UPLOAD_CMD не закрыта кавычка.');
  if (inWord) words.push(current);
  if (words.length === 0) throw new OpsError('HR_BACKUP_UPLOAD_CMD пуста.');
  if (!words.some((w) => w.includes('{file}'))) throw new OpsError('В HR_BACKUP_UPLOAD_CMD нет {file} — команда не узнает, какой файл отправлять.');
  return words;
}

export function commandFor(template: string, file: string): { program: string; args: string[] } {
  const [program, ...args] = parseCommand(template).map((w) => w.replaceAll('{file}', file));
  return { program, args };
}

/**
 * Runs the upload. Its output is kept out of our log on success; on failure only the
 * program name and exit code are recorded (the command line may hold a token), and the
 * last line of its error output goes to the console via `detail`.
 */
export async function runUpload(
  template: string,
  file: string,
  env: NodeJS.ProcessEnv,
  detail: (line: string) => void,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<void> {
  const { program, args } = commandFor(template, file);
  const name = program.split('/').pop() ?? program;
  let exit;
  try {
    // Own process group: on timeout or abort everything a wrapper script started dies too.
    exit = await start(program, args, { label: name, env, timeoutMs, detached: true, signal }).done;
  } catch (error) {
    if (error instanceof OpsError) throw new OpsError(`Отправка не удалась: ${error.message}`);
    throw error;
  }
  if (exit.timedOut) {
    const limit = timeoutMs < 60_000 ? `${Math.round(timeoutMs / 1000)} с` : `${Math.round((timeoutMs / 60_000) * 10) / 10} мин`;
    throw new OpsError(`Отправка не удалась: команда ${name} не закончилась за ${limit} и остановлена. Локальная копия сохранена.`);
  }
  if (exit.code !== 0) {
    const line = lastLine(exit.stderr);
    if (line) detail(`${name}: ${line}`);
    throw new OpsError(`Отправка не удалась: команда ${name} завершилась с кодом ${exit.code ?? exit.signal}. Локальная копия сохранена.`);
  }
}
