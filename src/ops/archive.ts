import { createWriteStream } from 'node:fs';
import { chmod, lstat, open, readdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { isSafeSegment } from './files';
import { OpsError } from './log';
import type { UploadFile } from './manifest';
import { encryptStream } from './age';
import { capture, killChild, lastLine, start } from './proc';

/**
 * Archive layout: `hr.db`, `manifest.json`, `uploads/<candidate>/<file>`.
 *
 * Only portable tar flags are used, so the same code runs with GNU tar (Linux server)
 * and bsdtar (macOS): -c -z -f -C -T on create, -t -v -z -f to list, -x -z -f -C and
 * --no-same-owner to extract. No --transform, no -H, no --format.
 */

export type Tools = {
  tar: string;
  /** Environment for tar (identity variables are always removed, see `childEnv`). */
  env: NodeJS.ProcessEnv;
  /** Aborted by a signal handler: nothing new starts, running children are killed. */
  signal?: AbortSignal;
};

function tarEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  // macOS bsdtar would otherwise add "._name" AppleDouble entries; ignored elsewhere.
  return { ...env, COPYFILE_DISABLE: '1' };
}

/**
 * Streams tar → gzip → (age) into `out`, created first with mode 0600 and `wx` (never
 * an existing file), then fsync'ed. `tempDir` must hold `hr.db` and `manifest.json`.
 * Encryption runs in-process on web streams (64 KB chunks) with back-pressure all the way:
 * nothing is buffered beyond a few chunks, whatever the size of the archive.
 * Returns the size of the written file. On any failure throws; the caller removes `out`.
 */
export async function writeArchive(input: {
  tempDir: string;
  uploadDir: string;
  uploads: UploadFile[];
  out: string;
  /** age recipient (`age1…`); null = unencrypted experiment. */
  recipient: string | null;
  tools: Tools;
  /** Console-only details of a failing tool. */
  detail: (line: string) => void;
  /** Test hook: the stream the archive is written to (default: the partial file). */
  createOutput?: (file: string) => Writable;
}): Promise<number> {
  // Created first, exclusively (`wx`): an existing file (another run's) fails here, untouched.
  await (await open(input.out, 'wx', 0o600)).close();
  const names = ['hr.db', 'manifest.json'];
  if (input.uploads.length > 0) {
    // Archive names start with "uploads/" whatever the folder is called: we go through a
    // link to it. Only the listed regular files are added, so no link is ever followed
    // inside the folder and a file added during the run cannot slip in unlisted.
    await symlink(path.resolve(input.uploadDir), path.join(input.tempDir, 'uploads'), 'dir');
    for (const f of input.uploads) names.push(`uploads/${f.rel}`);
  }
  const list = path.join(input.tempDir, 'files.txt');
  await writeFile(list, names.join('\n') + '\n', { mode: 0o600 });

  const tar = start(input.tools.tar, ['-c', '-z', '-f', '-', '-C', input.tempDir, '-T', list], {
    label: 'tar',
    stdout: 'pipe',
    env: tarEnv(input.tools.env),
    signal: input.tools.signal,
  });
  // The first failure anywhere stops tar: a child left waiting on a full pipe would
  // otherwise hang the run forever (no error, no status, plaintext left behind).
  const stopAll = () => killChild(tar.child);
  const watch = <T,>(p: Promise<T>, failed: (v: T) => boolean = () => false): Promise<T> =>
    p.then(
      (v) => {
        if (failed(v)) stopAll();
        return v;
      },
      (e) => {
        stopAll();
        throw e;
      },
    );

  const file = input.createOutput ? input.createOutput(input.out) : createWriteStream(input.out, { flags: 'r+' });
  const source = tar.child.stdout!;
  const written = input.recipient
    ? watch(
        (async () => {
          const encrypted = await encryptStream(input.recipient!, Readable.toWeb(source) as ReadableStream<Uint8Array>);
          // pipeline tears the whole chain down on an error on either side: destroying the
          // web stream cancels the encryption and the source, which closes tar's pipe.
          await pipeline(Readable.fromWeb(encrypted as NodeReadableStream<Uint8Array>), file);
        })(),
      )
    : watch(pipeline(source, file));

  const [tarExit, write] = await Promise.allSettled([watch(tar.done, (e) => e.code !== 0), written]);
  // Report the cause, not its echo: tar not starting; then a write error such as a full
  // disk (which also kills tar); then tar's own failure; then anything else.
  if (tarExit.status === 'rejected') throw tarExit.reason;
  if (write.status === 'rejected' && ['ENOSPC', 'EDQUOT', 'EIO', 'EACCES'].includes((write.reason as NodeJS.ErrnoException).code ?? '')) {
    throw write.reason;
  }
  if (tarExit.value.code !== 0 && tarExit.value.signal !== 'SIGKILL') {
    if (lastLine(tarExit.value.stderr)) input.detail(`tar: ${lastLine(tarExit.value.stderr)}`);
    if (/no space/i.test(tarExit.value.stderr)) throw new OpsError('Недостаточно места на диске.');
    throw new OpsError(`tar не смог упаковать данные (код ${tarExit.value.code ?? tarExit.value.signal}). Возможно, файл исчез во время копирования; повторите.`);
  }
  if (write.status === 'rejected') throw write.reason;
  if (tarExit.value.signal) throw new OpsError('Упаковка остановлена.');

  const handle = await open(input.out, 'r+');
  try {
    await handle.sync();
    return (await handle.stat()).size;
  } finally {
    await handle.close();
  }
}

/** Archive entry check: only `hr.db`, `manifest.json` and plain names under `uploads/`. */
export function isAllowedEntry(name: string): boolean {
  if (name === 'hr.db' || name === 'manifest.json' || name === 'uploads' || name === 'uploads/') return true;
  if (!name.startsWith('uploads/')) return false;
  const rest = name.slice('uploads/'.length).replace(/\/$/, '');
  return rest.length > 0 && rest.split('/').every(isSafeSegment);
}

/**
 * Lists the archive and refuses it unless every entry is allowed, is a plain file or a
 * folder (no links, no devices), appears once, and `hr.db` and `manifest.json` exist.
 * The names come from `tar -tzf`, the types from the first character of `tar -tvzf`
 * (same order, same count; the same in GNU tar and bsdtar).
 */
export async function checkArchive(tools: Tools, archive: string): Promise<void> {
  // Absolute: GNU tar reads a name with ':' as a remote archive (host:path).
  archive = path.resolve(archive);
  const names = await capture(tools.tar, ['-t', '-z', '-f', archive], { label: 'tar', env: tarEnv(tools.env), signal: tools.signal });
  const long = await capture(tools.tar, ['-t', '-v', '-z', '-f', archive], { label: 'tar', env: tarEnv(tools.env), signal: tools.signal });
  if (names.code !== 0 || long.code !== 0) throw new OpsError('Архив внутри копии повреждён: tar не смог его прочитать.');
  const entries = names.stdout.split('\n').filter((l) => l !== '');
  const lines = long.stdout.split('\n').filter((l) => l !== '');
  if (entries.length !== lines.length) throw new OpsError('Архив отклонён: в нём есть записи с необычными именами.');
  const seen = new Set<string>();
  entries.forEach((name, i) => {
    if (!isAllowedEntry(name)) throw new OpsError(`Архив отклонён: недопустимая запись «${name.slice(0, 120)}».`);
    const type = lines[i][0];
    const isDir = name === 'uploads' || name.endsWith('/');
    if ((isDir && type !== 'd') || (!isDir && type !== '-') || / -> | link to /.test(lines[i])) {
      throw new OpsError(`Архив отклонён: запись «${name}» не обычный файл или папка (ссылка?).`);
    }
    const key = name.replace(/\/$/, '');
    if (seen.has(key)) throw new OpsError(`Архив отклонён: запись «${name}» повторяется.`);
    seen.add(key);
  });
  if (!seen.has('hr.db') || !seen.has('manifest.json')) throw new OpsError('Архив отклонён: в нём нет hr.db или manifest.json.');
}

/** Extracts a checked archive into an empty folder, then re-checks what landed there. */
export async function extractArchive(tools: Tools, archive: string, target: string): Promise<void> {
  archive = path.resolve(archive);
  target = path.resolve(target);
  const r = await capture(tools.tar, ['--no-same-owner', '-x', '-z', '-f', archive, '-C', target], {
    label: 'tar',
    env: tarEnv(tools.env),
    signal: tools.signal,
  });
  if (r.code !== 0) throw new OpsError(`tar не смог распаковать копию (код ${r.code ?? r.signal}).`);
  await secureTree(target);
}

/** Everything inside must be a plain file or folder with an allowed name; owner-only modes. */
async function secureTree(root: string): Promise<void> {
  async function walk(rel: string): Promise<void> {
    for (const name of await readdir(path.join(root, rel))) {
      const r = rel ? `${rel}/${name}` : name;
      const full = path.join(root, r);
      const st = await lstat(full);
      if (!isAllowedEntry(st.isDirectory() ? `${r}/` : r)) throw new OpsError(`После распаковки найдена лишняя запись: ${r}.`);
      if (st.isDirectory()) {
        await chmod(full, 0o700);
        await walk(r);
      } else if (st.isFile()) await chmod(full, 0o600);
      else throw new OpsError(`После распаковки найдена ссылка или особый файл: ${r}.`);
    }
  }
  await walk('');
}
