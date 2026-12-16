import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { storage, storageKind, uploadRoot } from './storage';

let root: string;
const bytes = (text: string) => new TextEncoder().encode(text);

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'hr-storage-'));
  process.env.HR_UPLOAD_DIR = root;
});

afterEach(async () => {
  delete process.env.HR_UPLOAD_DIR;
  await rm(root, { recursive: true, force: true });
});

/** The stored file must be a direct child of `<root>/<candidateId>/`. */
function expectInsideRoot(storedPath: string, candidateId: number) {
  const full = path.resolve(root, storedPath);
  expect(path.dirname(full)).toBe(path.join(root, String(candidateId)));
}

describe('storage', () => {
  it('reads the root from HR_UPLOAD_DIR at call time', () => {
    expect(uploadRoot()).toBe(path.resolve(root));
  });

  it('keeps a traversal file name inside the upload root', async () => {
    const { storedPath } = await storage.save(7, '../../etc/passwd', bytes('x'));
    expectInsideRoot(storedPath, 7);
    expect(storedPath).not.toContain('..');
    expect(storedPath).not.toContain('passwd');
    expect(await readdir(path.join(root, '7'))).toHaveLength(1);
  });

  it('keeps a Cyrillic file name inside the root and only its extension in the path', async () => {
    const { storedPath } = await storage.save(7, 'Паспорт Иванова.PDF', bytes('pdf'));
    expectInsideRoot(storedPath, 7);
    expect(storedPath).toMatch(/^7\/[\w-]+\.pdf$/);
    expect((await storage.read(storedPath)).toString()).toBe('pdf');
  });

  it('drops an extension that is not plain letters and digits', async () => {
    const { storedPath } = await storage.save(7, 'evil.p/../x', bytes('x'));
    expect(storedPath).toMatch(/^7\/[\w-]+$/);
  });

  it('does not overwrite a file with the same name', async () => {
    const a = await storage.save(7, 'scan.pdf', bytes('first'));
    const b = await storage.save(7, 'scan.pdf', bytes('second'));
    expect(a.storedPath).not.toBe(b.storedPath);
    expect((await storage.read(a.storedPath)).toString()).toBe('first');
    expect((await storage.read(b.storedPath)).toString()).toBe('second');
  });

  it('refuses a bad candidate id', async () => {
    await expect(storage.save(0, 'a.pdf', bytes('x'))).rejects.toThrow();
    await expect(storage.save(1.5, 'a.pdf', bytes('x'))).rejects.toThrow();
  });

  it('refuses to read or remove a path outside the root', async () => {
    const outside = path.join(path.dirname(root), `${path.basename(root)}-outside.txt`);
    await writeFile(outside, 'secret');
    try {
      for (const p of [
        '../' + path.basename(outside),
        outside,
        '7/../../' + path.basename(outside),
        '',
        '.',
        '7/\0x',
      ]) {
        await expect(storage.read(p), p).rejects.toThrow(/outside the upload root/);
        await expect(storage.remove(p), p).rejects.toThrow(/outside the upload root/);
      }
      expect(await readFile(outside, 'utf8')).toBe('secret');
    } finally {
      await rm(outside, { force: true });
    }
  });

  it.skipIf(process.platform === 'win32')('creates owner-only folders and files', async () => {
    const { storedPath } = await storage.save(7, 'a.pdf', bytes('x'));
    expect((await stat(path.join(root, '7'))).mode & 0o777).toBe(0o700);
    expect((await stat(path.join(root, storedPath))).mode & 0o777).toBe(0o600);
  });

  it('removes a partly written file when writing fails', async () => {
    async function* failing() {
      yield bytes('first chunk');
      throw new Error('disk gone');
    }
    await expect(storage.save(7, 'a.pdf', failing() as unknown as Uint8Array)).rejects.toThrow('disk gone');
    expect(await readdir(path.join(root, '7'))).toEqual([]);
  });

  it('removes a file, and a missing file is not an error', async () => {
    const { storedPath } = await storage.save(7, 'a.txt', bytes('x'));
    await storage.remove(storedPath);
    await expect(storage.read(storedPath)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(storage.remove(storedPath)).resolves.toBeUndefined();
  });
});

describe('storageKind', () => {
  const vercel = { VERCEL: '1', VERCEL_ENV: 'production' };

  it('is the disk on an own server, and Vercel Blob only when asked for', () => {
    expect(storageKind({})).toBe('disk');
    expect(storageKind({ HR_STORAGE: ' Blob ' })).toBe('blob');
    // Variables pulled from a Vercel project do not move a computer's files into the cloud.
    expect(storageKind({ BLOB_STORE_ID: 'store_x' })).toBe('disk');
    expect(storageKind({ VERCEL: '1', VERCEL_ENV: 'development', BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_x' })).toBe('disk');
    expect(() => storageKind({ HR_STORAGE: 's3' })).toThrow(/HR_STORAGE/);
  });

  it('is the connected Vercel Blob store on Vercel, and an error without one', () => {
    expect(storageKind({ ...vercel, BLOB_STORE_ID: 'store_x' })).toBe('blob');
    expect(storageKind({ ...vercel, BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_x' })).toBe('blob');
    expect(() => storageKind(vercel)).toThrow(/Blob/);
    expect(() => storageKind({ ...vercel, HR_STORAGE: 'blob' })).toThrow(/Blob/);
    expect(() => storageKind({ ...vercel, BLOB_STORE_ID: 'store_x', HR_STORAGE: 'disk' })).toThrow(/Blob/);
  });
});

describe('storage in Vercel Blob', () => {
  const store = new Map<string, Buffer>();
  const calls: Array<{ op: string; pathname: string; options?: unknown }> = [];

  beforeEach(() => {
    store.clear();
    calls.length = 0;
    process.env.HR_STORAGE = 'blob';
    vi.doMock('@vercel/blob', () => {
      class BlobNotFoundError extends Error {}
      return {
        BlobNotFoundError,
        async put(pathname: string, body: Buffer, options: { allowOverwrite?: boolean }) {
          calls.push({ op: 'put', pathname, options });
          if (store.has(pathname) && !options.allowOverwrite) throw new Error('exists');
          store.set(pathname, Buffer.from(body));
          return { pathname };
        },
        async get(pathname: string, options: unknown) {
          calls.push({ op: 'get', pathname, options });
          const body = store.get(pathname);
          if (!body) return null;
          return { statusCode: 200, stream: new Response(new Uint8Array(body)).body, headers: new Headers(), blob: {} };
        },
        async del(pathname: string) {
          calls.push({ op: 'del', pathname });
          if (!store.delete(pathname)) throw new BlobNotFoundError('gone');
        },
      };
    });
  });

  afterEach(() => {
    delete process.env.HR_STORAGE;
    vi.doUnmock('@vercel/blob');
  });

  it('keeps files private, under uploads/, and never on the disk', async () => {
    const { storedPath } = await storage.save(7, 'Паспорт Иванова.PDF', bytes('pdf'));
    expect(storedPath).toMatch(/^7\/[0-9a-f-]{36}\.pdf$/);
    expect([...store.keys()]).toEqual([`uploads/${storedPath}`]);
    expect(calls[0]).toMatchObject({ op: 'put', options: { access: 'private', addRandomSuffix: false, allowOverwrite: false } });
    expect(await readdir(root)).toEqual([]);

    expect((await storage.read(storedPath)).toString()).toBe('pdf');
    expect(calls[1]).toMatchObject({ op: 'get', options: { access: 'private', useCache: false } });
  });

  it('removes a file, and a missing file is not an error', async () => {
    const { storedPath } = await storage.save(7, 'a.txt', bytes('x'));
    await storage.remove(storedPath);
    expect(store.size).toBe(0);
    await expect(storage.read(storedPath)).rejects.toThrow(/not found/);
    await expect(storage.remove(storedPath)).resolves.toBeUndefined();
  });

  it('keeps lease and vacancy files too', async () => {
    for (const { storedPath } of [await storage.saveHousing('c.pdf', bytes('h')), await storage.saveVacancy('v.pdf', bytes('v'))]) {
      expect(new TextDecoder().decode(await storage.read(storedPath))).toBe(storedPath.startsWith('housing/') ? 'h' : 'v');
    }
  });

  it('refuses any path it did not make itself', async () => {
    for (const p of ['../secret', '7/../../x', '', '.', '7/\0x', '/etc/passwd', 'uploads/7/x.pdf', '7/not-a-uuid.pdf', '0/123e4567-e89b-12d3-a456-426614174000.pdf', 'other/123e4567-e89b-12d3-a456-426614174000.pdf']) {
      await expect(storage.read(p), p).rejects.toThrow(/outside the upload root/);
      await expect(storage.remove(p), p).rejects.toThrow(/outside the upload root/);
    }
    expect(calls).toEqual([]);
  });
});
