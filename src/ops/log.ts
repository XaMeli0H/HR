/** Where the scripts print their lines; tests pass a collector so their output stays clean. */
export type Log = { info(line: string): void; error(line: string): void };

export const consoleLog: Log = {
  info: (line) => console.log(line),
  error: (line) => console.error(line),
};

/** An expected failure: its message is one clear Russian sentence, safe to print and to store. */
export class OpsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OpsError';
  }
}

/** The user stopped a prompt (Ctrl+C, Ctrl+D): the command ends with code 130. */
export class CancelledError extends OpsError {
  constructor() {
    super('Отменено: парольная фраза не введена. Ничего не изменено.');
    this.name = 'CancelledError';
  }
}

/** `1,2 МБ`-style size for the scripts' Russian output. */
export function formatBytes(bytes: number): string {
  const units = ['Б', 'КБ', 'МБ', 'ГБ'];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${i === 0 ? value : value.toFixed(1).replace('.', ',')} ${units[i]}`;
}

/** One short sentence for an unexpected error: never a stack, never longer than 300 characters. */
export function describeError(error: unknown): string {
  if (error instanceof OpsError) return error.message;
  const e = error as NodeJS.ErrnoException & { code?: string };
  if (e?.code === 'ENOSPC' || e?.code === 'SQLITE_FULL') return 'Недостаточно места на диске.';
  if (e?.code === 'EACCES' || e?.code === 'EPERM') return `Нет доступа к файлу или папке${e.path ? `: ${e.path}` : ''}.`;
  const text = error instanceof Error ? error.message : String(error);
  return `Непредвиденная ошибка: ${text.split('\n')[0].slice(0, 300)}`;
}
