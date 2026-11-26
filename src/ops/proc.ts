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

type Tracked = { detached: boolean; killed: boolean; exited: Promise<void> };
const active = new Map<ChildProcess, Tracked>();

/** Children started by `start` that have not exited yet. */
export function activeChildCount(): number {
  return active.size;
}

/** Resolves when every child started by `start` has exited. */
export async function waitForChildren(): Promise<void> {
  while (active.size > 0) await Promise.all([...active.values()].map((t) => t.exited));
}

/** Kills every running child (SIGKILL: nothing of theirs is worth keeping). */
export function killActiveChildren(): void {
  for (const child of active.keys()) killChild(child);
}

/**
 * SIGKILL to the child — and, when it was started detached, to its whole process group,
 * so programs a wrapper script started (rclone under a shell script) die with it.
 */
export function killChild(child: ChildProcess): void {
  const tracked = active.get(child);
  if (tracked) tracked.killed = true;
  if (tracked?.detached && child.pid) {
    try {
      process.kill(-child.pid, 'SIGKILL');
      return;
    } catch {
      // The group is already gone; fall through to the child itself.
    }
  }
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
}

/** Identity file and passphrase never reach a child process (tar, the upload command). */
export function childEnv(env: NodeJS.ProcessEnv | undefined): NodeJS.ProcessEnv {
  const out = {} as NodeJS.ProcessEnv;
  for (const [k, v] of Object.entries(env ?? process.env)) {
    if (!k.startsWith('HR_BACKUP_IDENTITY')) out[k] = v;
  }
  return out;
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
 * `done` with an OpsError naming `label`, e.g. "tar". With `timeoutMs` the child (and with
 * `detached`, its whole process group) is killed when the time is up and `timedOut` is set.
 * An aborted `signal` refuses to start anything and kills what is running.
 */
export function start(
  program: string,
  args: string[],
  opts: {
    label: string;
    stdin?: 'ignore' | 'pipe' | 'inherit';
    stdout?: 'ignore' | 'pipe';
    env?: NodeJS.ProcessEnv;
    cwd?: string;
    timeoutMs?: number;
    /** Own process group, killed as a whole (for commands that may start other programs). */
    detached?: boolean;
    signal?: AbortSignal;
  },
): Spawned {
  if (opts.signal?.aborted) throw new OpsError('Запуск прерван.');
  const stdio: StdioOptions = [opts.stdin ?? 'ignore', opts.stdout ?? 'ignore', 'pipe'];
  const child = spawn(program, args, { stdio, env: childEnv(opts.env), cwd: opts.cwd, shell: false, detached: opts.detached ?? false });
  let markExited = () => {};
  const tracked: Tracked = { detached: opts.detached ?? false, killed: false, exited: new Promise<void>((r) => (markExited = r)) };
  active.set(child, tracked);
  const stderr = collectTail(child.stderr);
  let timedOut = false;
  const timer = opts.timeoutMs
    ? setTimeout(() => {
        timedOut = true;
        killChild(child);
      }, opts.timeoutMs)
    : null;
  const onAbort = () => killChild(child);
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  const done = new Promise<Exit>((resolve, reject) => {
    let settled = false;
    const finish = (exit: Exit | Error) => {
      if (settled) return;
      settled = true;
      active.delete(child);
      markExited();
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      if (exit instanceof Error) reject(exit);
      else resolve(exit);
    };
    child.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'EACCES') {
        finish(new OpsError(`Программа ${opts.label} не найдена или не запускается. Установите её и повторите.`));
      } else finish(error);
    });
    // After a kill, 'exit' is enough: an orphaned grandchild may hold the pipes open, and
    // 'close' would then wait for it. The pipes are dropped instead.
    child.on('exit', (code, signal) => {
      if (!tracked.killed) return;
      child.stdout?.destroy();
      child.stderr?.destroy();
      finish({ code, signal, stderr: stderr(), timedOut });
    });
    child.on('close', (code, signal) => finish({ code, signal, stderr: stderr(), timedOut }));
  });
  // Without a listener an early 'error' would be an unhandled rejection before anyone awaits.
  done.catch(() => {});
  return { child, done };
}

/** Runs to completion and returns stdout as text. */
export async function capture(
  program: string,
  args: string[],
  opts: { label: string; env?: NodeJS.ProcessEnv; signal?: AbortSignal },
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
