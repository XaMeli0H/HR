import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { onVercel, type EnvLike } from './hosting';

/**
 * Uploaded files. Two places to keep them:
 *
 * - `disk` (default): under `<root>/<candidateId>/<random id><ext>` on the server's disk;
 * - `blob`: a private Vercel Blob store, for hosting without a disk (Vercel). Files are
 *   reachable only through the application, which checks the session first.
 *
 * The client's file name never becomes part of a path (only its extension, when it is
 * plain letters and digits). `storedPath` is `<candidateId>/<random id><ext>` in both.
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

function newStoredPath(candidateId: number, fileName: string): string {
  if (!Number.isSafeInteger(candidateId) || candidateId <= 0) {
    throw new Error('storage: invalid candidate id');
  }
  return `${candidateId}/${randomUUID()}${safeExtension(fileName)}`;
}

type Driver = {
  /** Never overwrites: `storedPath` is new. */
  write(storedPath: string, bytes: Uint8Array): Promise<void>;
  read(storedPath: string): Promise<Buffer>;
  /** A file that is already gone is not an error. */
  remove(storedPath: string): Promise<void>;
};

const disk: Driver = {
  async write(storedPath, bytes) {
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
  },
  async read(storedPath) {
    return readFile(/*turbopackIgnore: true*/ resolveInside(storedPath));
  },
  async remove(storedPath) {
    await rm(/*turbopackIgnore: true*/ resolveInside(storedPath), { force: true });
  },
};

/** All blobs of this application live under one folder of the store. */
export const BLOB_PREFIX = 'uploads/';

/** Only paths this module has made itself: `<candidateId>/<uuid><.ext>`, `housing/`, `vacancies/` or `employers/<uuid><.ext>`. */
const STORED_PATH = /^(?:[1-9]\d{0,15}|housing|vacancies|employers)\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?:\.[a-z0-9]{1,10})?$/;

function blobPathname(storedPath: string): string {
  if (!STORED_PATH.test(storedPath)) throw new Error('storage: path is outside the upload root');
  return BLOB_PREFIX + storedPath;
}

/**
 * Private Vercel Blob store. Credentials come from the environment: on Vercel a connected
 * store sets `BLOB_STORE_ID` (short-lived tokens) or `BLOB_READ_WRITE_TOKEN`.
 */
const blob: Driver = {
  async write(storedPath, bytes) {
    const { put } = await import('@vercel/blob');
    await put(blobPathname(storedPath), Buffer.from(bytes), {
      access: 'private',
      addRandomSuffix: false,
      allowOverwrite: false,
      // The type the file is served with comes from the database, never from the store.
      contentType: 'application/octet-stream',
    });
  },
  async read(storedPath) {
    const { get } = await import('@vercel/blob');
    // No CDN cache: a deleted document must stop being readable at once.
    const found = await get(blobPathname(storedPath), { access: 'private', useCache: false });
    if (!found || found.statusCode !== 200) throw new Error('storage: file not found');
    return Buffer.from(await new Response(found.stream).arrayBuffer());
  },
  async remove(storedPath) {
    const { del, BlobNotFoundError } = await import('@vercel/blob');
    try {
      await del(blobPathname(storedPath));
    } catch (error) {
      if (!(error instanceof BlobNotFoundError)) throw error;
    }
  },
};

export type StorageKind = 'disk' | 'blob';

/**
 * `HR_STORAGE` (`disk` or `blob`) decides. Without it: the disk — except on Vercel, which
 * has no disk: there the connected Vercel Blob store is used, and its absence is an error
 * (instead of every upload failing later). Read on every call, like the root.
 */
export function storageKind(env: EnvLike = process.env): StorageKind {
  const chosen = env.HR_STORAGE?.trim().toLowerCase();
  if (chosen && chosen !== 'disk' && chosen !== 'blob') throw new Error('storage: HR_STORAGE must be "disk" or "blob"');
  if (!onVercel(env)) return chosen === 'blob' ? 'blob' : 'disk';
  if (chosen === 'disk' || !(env.BLOB_READ_WRITE_TOKEN || env.BLOB_STORE_ID)) {
    throw new Error(
      'Файлы негде хранить: на Vercel нет диска. Подключите к проекту закрытое (private) хранилище Blob, ' +
        'не меняя названий его переменных (появится BLOB_STORE_ID или BLOB_READ_WRITE_TOKEN).',
    );
  }
  return 'blob';
}

function driver(): Driver {
  return storageKind() === 'blob' ? blob : disk;
}

async function save(candidateId: number, fileName: string, bytes: Uint8Array): Promise<{ storedPath: string }> {
  const storedPath = newStoredPath(candidateId, fileName);
  await driver().write(storedPath, bytes);
  return { storedPath };
}

/** A file that belongs to no candidate (a lease contract): kept under `housing/`. */
async function saveHousing(fileName: string, bytes: Uint8Array): Promise<{ storedPath: string }> {
  const storedPath = `housing/${randomUUID()}${safeExtension(fileName)}`;
  await driver().write(storedPath, bytes);
  return { storedPath };
}

async function saveVacancy(fileName: string, bytes: Uint8Array): Promise<{ storedPath: string }> {
  const storedPath = `vacancies/${randomUUID()}${safeExtension(fileName)}`;
  await driver().write(storedPath, bytes);
  return { storedPath };
}

/** A commercial offer sent to an employer: kept under `employers/`. */
async function saveEmployer(fileName: string, bytes: Uint8Array): Promise<{ storedPath: string }> {
  const storedPath = `employers/${randomUUID()}${safeExtension(fileName)}`;
  await driver().write(storedPath, bytes);
  return { storedPath };
}

async function read(storedPath: string): Promise<Buffer> {
  return driver().read(storedPath);
}

/** Deletes the file; a file that is already gone is not an error. */
async function remove(storedPath: string): Promise<void> {
  await driver().remove(storedPath);
}

export const storage = { save, saveHousing, saveVacancy, saveEmployer, read, remove };
