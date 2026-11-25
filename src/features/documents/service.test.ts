import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { createCandidate } from '@/features/candidates/service';
import { createUser } from '@/features/settings/service';
import { storage } from '@/lib/storage';
import { createTestDb } from '@/test/db';
import { MAX_UPLOAD_BYTES, sanitizeFileName } from './files';
import { addDocument, deleteDocument, getDocument, listDocuments, type NewDocument } from './service';

let db: Db;
let root: string;
let userId: number;
let ravi: number;
let anna: number;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'hr-documents-'));
  process.env.HR_UPLOAD_DIR = root;
  db = await createTestDb();
  userId = (await createUser(db, { login: 'boss', name: 'Boss', password: 'password1' })).id;
  ravi = (await createCandidate(db, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, userId)).id;
  anna = (await createCandidate(db, { firstName: 'Anna', lastName: 'Petrova', country: 'UA' }, userId)).id;
});

afterEach(async () => {
  delete process.env.HR_UPLOAD_DIR;
  await rm(root, { recursive: true, force: true });
});

const passport = (candidateId: number, extra: Partial<NewDocument> = {}): NewDocument => ({
  candidateId,
  type: 'passport',
  fileName: 'Паспорт.pdf',
  bytes: new TextEncoder().encode('%PDF-1.7'),
  ...extra,
});

async function filesOf(candidateId: number): Promise<string[]> {
  return readdir(path.join(root, String(candidateId))).catch(() => []);
}

describe('addDocument', () => {
  it('stores the file and the row with a MIME type decided by the extension', async () => {
    const doc = await addDocument(
      db,
      passport(ravi, { title: ' Main ', issuedAt: '2020-01-01', expiresAt: '2030-01-01' }),
      userId,
    );
    expect(doc).toMatchObject({
      candidateId: ravi,
      type: 'passport',
      title: 'Main',
      fileName: 'Паспорт.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 8,
      issuedAt: '2020-01-01',
      expiresAt: '2030-01-01',
      uploadedByUserId: userId,
    });
    expect(doc.storedPath).toMatch(new RegExp(`^${ravi}/[\\w-]+\\.pdf$`));
    expect((await storage.read(doc.storedPath)).toString()).toBe('%PDF-1.7');
  });

  it('keeps a traversal name only as a sanitised display name', async () => {
    const doc = await addDocument(db, passport(ravi, { fileName: '../../etc/passwd.pdf' }), userId);
    expect(doc.fileName).toBe('passwd.pdf');
    expect(path.dirname(path.resolve(root, doc.storedPath))).toBe(path.join(root, String(ravi)));
  });

  it('does not overwrite an earlier file with the same name', async () => {
    const a = await addDocument(db, passport(ravi, { bytes: new TextEncoder().encode('%PDF-one') }), userId);
    const b = await addDocument(db, passport(ravi, { bytes: new TextEncoder().encode('%PDF-two') }), userId);
    expect(a.storedPath).not.toBe(b.storedPath);
    expect((await storage.read(a.storedPath)).toString()).toBe('%PDF-one');
    expect((await storage.read(b.storedPath)).toString()).toBe('%PDF-two');
  });

  it('refuses a file type outside the allow-list', async () => {
    for (const fileName of ['virus.exe', 'page.html', 'image.svg', 'passwd', 'scan.pdf.exe']) {
      await expect(addDocument(db, passport(ravi, { fileName }), userId), fileName).rejects.toMatchObject({
        key: 'documents.errors.fileType',
        field: 'file',
      });
    }
    expect(await filesOf(ravi)).toEqual([]);
  });

  it('refuses an empty file and a file over 20 MB, but accepts exactly 20 MB', async () => {
    await expect(addDocument(db, passport(ravi, { bytes: new Uint8Array(0) }), userId)).rejects.toMatchObject({
      key: 'documents.errors.fileEmpty',
    });
    await expect(
      addDocument(db, passport(ravi, { bytes: new Uint8Array(MAX_UPLOAD_BYTES + 1) }), userId),
    ).rejects.toMatchObject({ key: 'documents.errors.fileTooLarge' });
    const full = new Uint8Array(MAX_UPLOAD_BYTES);
    full.set(new TextEncoder().encode('%PDF-1.7'));
    const doc = await addDocument(db, passport(ravi, { bytes: full }), userId);
    expect(doc.sizeBytes).toBe(MAX_UPLOAD_BYTES);
  });

  it('refuses an expiry date before the issue date', async () => {
    await expect(
      addDocument(db, passport(ravi, { issuedAt: '2026-05-01', expiresAt: '2026-04-30' }), userId),
    ).rejects.toMatchObject({ key: 'documents.errors.expiresBeforeIssued', field: 'expiresAt' });
  });

  it('refuses an unknown candidate without writing a file', async () => {
    await expect(addDocument(db, passport(9999), userId)).rejects.toMatchObject({
      key: 'candidates.errors.notFound',
    });
    expect(await filesOf(9999)).toEqual([]);
  });

  it('removes the written file when the insert fails', async () => {
    await expect(addDocument(db, passport(ravi), 4242)).rejects.toThrow();
    expect(await filesOf(ravi)).toEqual([]);
  });
});

describe('file content of inline types', () => {
  const bytes = (...values: number[]) => new Uint8Array(values);
  const ascii = (text: string) => Array.from(new TextEncoder().encode(text));

  it('accepts real PDF, JPEG, PNG and WebP headers', async () => {
    await addDocument(db, passport(ravi, { fileName: 'scan.pdf', bytes: new TextEncoder().encode('%PDF-1.4\n%') }), userId);
    await addDocument(db, passport(ravi, { fileName: 'photo.JPEG', bytes: bytes(0xff, 0xd8, 0xff, 0xe0, 0) }), userId);
    await addDocument(
      db,
      passport(ravi, { fileName: 'scan.png', bytes: bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0) }),
      userId,
    );
    await addDocument(
      db,
      passport(ravi, { fileName: 'scan.webp', bytes: bytes(...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WEBPVP8 ')) }),
      userId,
    );
    expect(await filesOf(ravi)).toHaveLength(4);
  });

  it('refuses an HTML page renamed to .pdf and a fake .png, .jpg, .webp, leaving no file', async () => {
    const html = new TextEncoder().encode('<html><script>alert(1)</script></html>');
    for (const fileName of ['passport.pdf', 'scan.png', 'photo.jpg', 'scan.webp']) {
      await expect(addDocument(db, passport(ravi, { fileName, bytes: html }), userId), fileName).rejects.toMatchObject({
        key: 'documents.errors.contentMismatch',
        field: 'file',
      });
    }
    await expect(
      addDocument(db, passport(ravi, { fileName: 'x.webp', bytes: bytes(...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WAVE')) }), userId),
    ).rejects.toMatchObject({ key: 'documents.errors.contentMismatch' });
    await expect(addDocument(db, passport(ravi, { fileName: 'x.pdf', bytes: new TextEncoder().encode('%PDF') }), userId)).rejects.toMatchObject({
      key: 'documents.errors.contentMismatch',
    });
    expect(await filesOf(ravi)).toEqual([]);
  });

  it('does not check types served as attachments', async () => {
    const text = new TextEncoder().encode('<html></html>');
    for (const fileName of ['notes.txt', 'contract.docx', 'phone.heic']) {
      await addDocument(db, passport(ravi, { fileName, bytes: text }), userId);
    }
    expect(await filesOf(ravi)).toHaveLength(3);
  });
});

describe('listDocuments and getDocument', () => {
  it('lists only the candidate’s documents, newest first, with the uploader name', async () => {
    const first = await addDocument(db, passport(ravi), userId);
    const second = await addDocument(db, passport(ravi, { type: 'visa', fileName: 'visa.jpg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) }), userId);
    await addDocument(db, passport(anna), userId);
    const rows = await listDocuments(db, ravi);
    expect(rows.map((r) => r.id)).toEqual([second.id, first.id]);
    expect(rows[0]).toMatchObject({ type: 'visa', mimeType: 'image/jpeg', uploadedByName: 'Boss' });
  });

  it('returns null for an unknown id', async () => {
    expect(await getDocument(db, 12345)).toBeNull();
  });
});

describe('deleteDocument', () => {
  it('deletes the row and the file', async () => {
    const doc = await addDocument(db, passport(ravi), userId);
    await deleteDocument(db, doc.id);
    expect(await getDocument(db, doc.id)).toBeNull();
    expect(await filesOf(ravi)).toEqual([]);
  });

  it('still deletes the row when the file is already gone', async () => {
    const doc = await addDocument(db, passport(ravi), userId);
    await storage.remove(doc.storedPath);
    await deleteDocument(db, doc.id);
    expect(await getDocument(db, doc.id)).toBeNull();
  });

  it('refuses an unknown id', async () => {
    await expect(deleteDocument(db, 12345)).rejects.toMatchObject({ key: 'documents.errors.notFound' });
  });
});

describe('sanitizeFileName', () => {
  it('strips folders, control and direction characters, and caps the length keeping the extension', () => {
    expect(sanitizeFileName('C:\\Users\\me\\Виза.JPG')).toBe('Виза.JPG');
    expect(sanitizeFileName('a\u0000b\u001fc\u202Efdp.exe')).toBe('abcfdp.exe');
    expect(sanitizeFileName('   ')).toBe('file');
    const long = sanitizeFileName('я'.repeat(500) + '.docx');
    expect(Array.from(long)).toHaveLength(200);
    expect(long.endsWith('я.docx')).toBe(true);
  });

  // Built from numbers so this file holds no raw invisible characters.
  const unsafe = [
    0x00, 0x09, 0x0a, 0x0d, 0x1f, 0x7f, 0x85, 0x9f, 0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e,
    0x2066, 0x2067, 0x2068, 0x2069,
  ];
  it.each(unsafe.map((cp) => [`U+${cp.toString(16).toUpperCase().padStart(4, '0')}`, cp] as const))(
    'strips %s from a file name',
    (_label, cp) => {
      expect(sanitizeFileName(`scan${String.fromCodePoint(cp)}.pdf`)).toBe('scan.pdf');
    },
  );

  it('keeps characters just outside the stripped ranges', () => {
    const name = `a${String.fromCodePoint(0x200d)}b${String.fromCodePoint(0x2070)}.pdf`;
    expect(sanitizeFileName(name)).toBe(name);
  });
});
