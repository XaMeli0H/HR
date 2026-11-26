import { spawn, type ChildProcess, type StdioOptions } from 'node:child_process';
import type { Readable } from 'node:stream';
import { OpsError } from './log';

/**
 * Child processes without a shell. stderr is always captured (never shown unless a step
 * fails), so a normal run prints only our own lines. Every running child is tracked, so a
 * signal handler can stop them all.
 */

export type Exit = { code: number | null; signal: NodeJS.Signals | null; stderr: string; timedOut: boolean };

export type Spawned = { child: ChildProcess; done: Promise<Exit> };

const active = new Set<ChildProcess>();

/** Children started by `start` that have not exited yet. */
export function activeChildCount(): number {
  return active.size;
}

/** Kills every running child (SIGKILL: nothing of theirs is worth keeping). */
export function killActiveChildren(): void {
  for (const child of active) killChild(child);
}

export function killChild(child: ChildProcess): void {
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
}

/** Keeps the last 4 KB of a text stream: enough to explain a failure, bounded in memory. */
export function collectTail(stream: Readable | null | undefined, limit = 4096): () => string {
  let text = '';
  stream?.setEncoding('utf8');
  stream?.on('data', (chunk: string) => {
    text = (text + chunk).slice(-limit);
  });
  stream?.on('error', () => {});
  return () => text;
}

/**
 * Starts `program`. A program that cannot be started (missing, not executable) rejects
 * `done` with an OpsError naming `label`, e.g. "gpg". With `timeoutMs` the child is
 * killed when the time is up and `timedOut` is set.
 */
export function start(
  program: string,
  args: string[],
  opts: {
    label: string;
    stdin?: 'ignore' | 'pipe' | 'inherit';
    stdout?: 'ignore' | 'pipe';
    /** Extra pipes after stderr (fd 3, 4, …), e.g. for `gpg --status-fd 3`. */
    extraPipes?: number;
    env?: NodeJS.ProcessEnv;
    cwd?: string;
    timeoutMs?: number;
  },
): Spawned {
  const stdio: StdioOptions = [opts.stdin ?? 'ignore', opts.stdout ?? 'ignore', 'pipe', ...Array(opts.extraPipes ?? 0).fill('pipe')];
  const child = spawn(program, args, { stdio, env: opts.env, cwd: opts.cwd, shell: false });
  active.add(child);
  const stderr = collectTail(child.stderr);
  let timedOut = false;
  const timer = opts.timeoutMs
    ? setTimeout(() => {
        timedOut = true;
        killChild(child);
      }, opts.timeoutMs)
    : null;
  const done = new Promise<Exit>((resolve, reject) => {
    child.on('error', (error: NodeJS.ErrnoException) => {
      active.delete(child);
      if (timer) clearTimeout(timer);
      if (error.code === 'ENOENT' || error.code === 'EACCES') {
        reject(new OpsError(`Программа ${opts.label} не найдена или не запускается. Установите её и повторите.`));
      } else reject(error);
    });
    child.on('close', (code, signal) => {
      active.delete(child);
      if (timer) clearTimeout(timer);
      resolve({ code, signal, stderr: stderr(), timedOut });
    });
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
