import { spawn, type ChildProcess, type StdioOptions } from 'node:child_process';
import { OpsError } from './log';

/**
 * Child processes without a shell. stderr is always captured (never shown unless a step
 * fails), so a normal run prints only our own lines.
 */

export type Exit = { code: number | null; signal: NodeJS.Signals | null; stderr: string };

export type Spawned = { child: ChildProcess; done: Promise<Exit> };

/** Keeps the last 4 KB of stderr: enough to explain a failure, bounded in memory. */
function collect(child: ChildProcess): () => string {
  let text = '';
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => {
    text = (text + chunk).slice(-4096);
  });
  return () => text;
}

/**
 * Starts `program`. A program that cannot be started (missing, not executable) rejects
 * `done` with an OpsError naming `label`, e.g. "gpg".
 */
export function start(
  program: string,
  args: string[],
  opts: { label: string; stdin?: 'ignore' | 'pipe'; stdout?: 'ignore' | 'pipe'; env?: NodeJS.ProcessEnv; cwd?: string },
): Spawned {
  const stdio: StdioOptions = [opts.stdin ?? 'ignore', opts.stdout ?? 'ignore', 'pipe'];
  const child = spawn(program, args, { stdio, env: opts.env, cwd: opts.cwd, shell: false });
  const stderr = collect(child);
  const done = new Promise<Exit>((resolve, reject) => {
    child.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'EACCES') {
        reject(new OpsError(`Программа ${opts.label} не найдена или не запускается. Установите её и повторите.`));
      } else reject(error);
    });
    child.on('close', (code, signal) => resolve({ code, signal, stderr: stderr() }));
  });
  // Without a listener an early 'error' would be an unhandled rejection before anyone awaits.
  done.catch(() => {});
  return { child, done };
}

/** Runs to completion and returns stdout as text. */
export async function capture(
  program: string,
  args: string[],
  opts: { label: string; env?: NodeJS.ProcessEnv },
): Promise<Exit & { stdout: string }> {
  const { child, done } = start(program, args, { ...opts, stdout: 'pipe' });
  let stdout = '';
  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    stdout += chunk;
  });
  const exit = await done;
  return { ...exit, stdout };
}

/** Last non-empty stderr line, for the console only (never for the status file). */
export function lastLine(stderr: string): string {
  const lines = stderr.split('\n').map((l) => l.trim()).filter(Boolean);
  return lines[lines.length - 1] ?? '';
}
