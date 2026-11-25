import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Uploaded files on disk. Files live under `<root>/<candidateId>/<random id><ext>`;
 * the client's file name never becomes part of a path (only its extension, when
 * it is plain letters and digits). `storedPath` is relative to the root.
 */

export const DEFAULT_UPLOAD_DIR = 'data/uploads';

/** Absolute upload root, from HR_UPLOAD_DIR (read on every call so tests can redirect it). */
export function uploadRoot(): string {
  // Runtime data, not part of the build: keep Turbopack from tracing the whole project.
  return path.resolve(/*turbopackIgnore: true*/ process.env.HR_UPLOAD_DIR || DEFAULT_UPLOAD_DIR);
}

/** `.pdf` for `Скан.PDF`; empty when the name has no plain alphanumeric extension. */
function safeExtension(fileName: string): string {
  const match = /\.([a-z0-9]{1,10})$/.exec(fileName.toLowerCase());
  return match ? `.${match[1]}` : '';
}

/** Absolute path of `storedPath`; throws unless it lies strictly inside the root. */
function resolveInside(storedPath: string): string {
  const root = uploadRoot();
  const full = path.resolve(/*turbopackIgnore: true*/ root, storedPath);
  if (storedPath.includes('\0') || !full.startsWith(root + path.sep)) {
    throw new Error('storage: path is outside the upload root');
  }
  return full;
}

async function save(candidateId: number, fileName: string, bytes: Uint8Array): Promise<{ storedPath: string }> {
  if (!Number.isSafeInteger(candidateId) || candidateId <= 0) {
    throw new Error('storage: invalid candidate id');
  }
  const storedPath = `${candidateId}/${randomUUID()}${safeExtension(fileName)}`;
  const full = resolveInside(storedPath);
  // Owner-only: these are passports and permits.
  await mkdir(/*turbopackIgnore: true*/ path.dirname(full), { recursive: true, mode: 0o700 });
  try {
    // `wx`: never overwrite, even in the (practically impossible) case of a UUID clash.
    await writeFile(/*turbopackIgnore: true*/ full, bytes, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    // Drop a partly written file, but never a file that was already there.
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      await rm(/*turbopackIgnore: true*/ full, { force: true }).catch(() => {});
    }
    throw error;
  }
  return { storedPath };
}

async function read(storedPath: string): Promise<Buffer> {
  return readFile(/*turbopackIgnore: true*/ resolveInside(storedPath));
}

/** Deletes the file; a file that is already gone is not an error. */
async function remove(storedPath: string): Promise<void> {
  await rm(/*turbopackIgnore: true*/ resolveInside(storedPath), { force: true });
}

export const storage = { save, read, remove };
