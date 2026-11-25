import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { storage, uploadRoot } from './storage';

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
