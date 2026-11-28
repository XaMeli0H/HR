import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BaseDb, Db } from '@/db';
import type { SessionUser } from '@/lib/auth';
import { createCandidate } from '@/features/candidates/service';
import { addDocument } from '@/features/documents/service';
import { MAX_UPLOAD_BYTES } from '@/features/documents/files';
import { createUser } from '@/features/settings/service';
import { addTestRoom, createBaseTestDb } from '@/test/db';

// Only the session lookup is mocked; the app database is pointed at a fresh in-memory one.
const currentUser = vi.hoisted(() => ({ value: null as SessionUser | null }));
vi.mock(import('@/lib/auth'), async (importOriginal) => ({
  ...(await importOriginal()),
  getCurrentUser: async () => currentUser.value,
}));

const { POST } = await import('./route');
const { GET } = await import('./[id]/route');

const appDb = globalThis as unknown as { hrDb?: BaseDb };
let base: BaseDb;
let db: Db;
let root: string;
let user: SessionUser;
let candidateId: number;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'hr-files-'));
  process.env.HR_UPLOAD_DIR = root;
  base = await createBaseTestDb();
  appDb.hrDb = base;
  db = await addTestRoom(base, 'Room A');
  user = sessionOf(await createUser(db, { login: 'boss', name: 'Boss', password: 'password1' }), db);
  candidateId = (await createCandidate(db, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, user.id)).id;
  currentUser.value = user;
});

afterEach(async () => {
  delete appDb.hrDb;
  delete process.env.HR_UPLOAD_DIR;
  await rm(root, { recursive: true, force: true });
});

/** The signed-in user as the session lookup returns them: an employee of the room. */
const sessionOf = (u: { id: number; login: string; name: string }, room: Db, isHost = false): SessionUser => ({
  ...u,
  isHost,
  roomId: room.roomId,
  roomName: 'Room',
});

const download = (id: string | number) =>
  GET(new Request(`http://localhost/api/files/${id}`), { params: Promise.resolve({ id: String(id) }) });

/** Leading bytes the upload check requires for the types served inline. */
const MAGIC: Record<string, number[]> = {
  pdf: [...new TextEncoder().encode('%PDF-')],
  jpg: [0xff, 0xd8, 0xff],
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  webp: [...new TextEncoder().encode('RIFF0000WEBP')],
};

/** Stores a file; for an inline type the text follows the right leading bytes. */
async function stored(fileName: string, text = 'content') {
  const magic = MAGIC[fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase()] ?? [];
  const bytes = new Uint8Array([...magic, ...new TextEncoder().encode(text)]);
  return addDocument(db, { candidateId, type: 'passport', fileName, bytes }, user.id);
}

describe('GET /api/files/[id]', () => {
  it('answers 401 without a session and does not read the file', async () => {
    const doc = await stored('passport.pdf', 'SECRET');
    currentUser.value = null;
    const res = await download(doc.id);
    expect(res.status).toBe(401);
    expect(await res.text()).not.toContain('SECRET');
  });

  it('answers 401 for a host who has not entered a room, and does not read the file', async () => {
    const doc = await stored('passport.pdf', 'SECRET');
    currentUser.value = { id: 99, login: 'host', name: 'Host', isHost: true, roomId: null, roomName: null };
    const res = await download(doc.id);
    expect(res.status).toBe(401);
    expect(await res.text()).not.toContain('SECRET');
  });

  it('answers 404 for a document of another room, and serves it in its own room', async () => {
    const doc = await stored('passport.pdf', 'SECRET');
    const other = await addTestRoom(base, 'Room B');
    currentUser.value = sessionOf(await createUser(other, { login: 'spy', name: 'Spy', password: 'password1' }), other);
    const res = await download(doc.id);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('SECRET');

    currentUser.value = user;
    expect((await download(doc.id)).status).toBe(200);
  });

  it('answers 404 for an unknown or malformed id', async () => {
    for (const id of ['999', 'abc', '1.5', '-1', '../1']) {
      expect((await download(id)).status, id).toBe(404);
    }
  });

  it('answers 404 when the file is missing on disk', async () => {
    const doc = await stored('passport.pdf');
    await rm(path.join(root, doc.storedPath));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await download(doc.id)).status).toBe(404);
      expect(logged).toHaveBeenCalledOnce();
    } finally {
      logged.mockRestore();
    }
  });

  it('serves a PDF inline with safe headers and a Cyrillic file name', async () => {
    const doc = await stored('Паспорт "Иванов".pdf', '1.7');
    const res = await download(doc.id);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('%PDF-1.7');
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    // Built-in PDF viewers do not run in a sandboxed document; the fixed MIME type and nosniff suffice.
    expect(res.headers.has('content-security-policy')).toBe(false);
    const disposition = res.headers.get('content-disposition')!;
    expect(disposition).toMatch(/^inline; filename="[\x20-\x7e]+"; filename\*=UTF-8''/);
    const encoded = /filename\*=UTF-8''(.+)$/.exec(disposition)![1];
    expect(encoded).not.toMatch(/[^A-Za-z0-9%!#$&+\-.^_`|~]/);
    expect(decodeURIComponent(encoded)).toBe('Паспорт "Иванов".pdf');
  });

  it('sends a non-image, non-PDF file as an attachment', async () => {
    const doc = await stored('contract.docx');
    const res = await download(doc.id);
    expect(res.headers.get('content-disposition')).toMatch(/^attachment;/);
    expect(res.headers.get('content-type')).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(res.headers.get('content-security-policy')).toBe('sandbox');
  });

  it.each([
    ['photo.JPG', 'image/jpeg', 'inline'],
    ['scan.png', 'image/png', 'inline'],
    ['scan.webp', 'image/webp', 'inline'],
    ['phone.heic', 'image/heic', 'attachment'],
    ['notes.txt', 'text/plain', 'attachment'],
  ])('serves %s as %s, %s, sandboxed', async (fileName, mimeType, disposition) => {
    const res = await download((await stored(fileName)).id);
    expect(res.headers.get('content-type')).toBe(mimeType);
    expect(res.headers.get('content-disposition')).toMatch(new RegExp(`^${disposition};`));
    expect(res.headers.get('content-security-policy')).toBe('sandbox');
  });
});

/** A multipart request with a real Content-Length, as a browser sends it. */
async function uploadRequest(fields: Record<string, string | File>, headers: Record<string, string> = {}) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  const draft = new Request('http://localhost/api/files', { method: 'POST', body: form });
  const body = await draft.arrayBuffer();
  return new Request('http://localhost/api/files', {
    method: 'POST',
    body,
    headers: {
      'content-type': draft.headers.get('content-type')!,
      'content-length': String(body.byteLength),
      ...headers,
    },
  });
}

const pdf = (name = 'Виза.pdf', text = '%PDF-1.4') => new File([text], name, { type: 'text/html' });

describe('POST /api/files', () => {
  it('answers 401 without a session and stores nothing', async () => {
    currentUser.value = null;
    const res = await POST(await uploadRequest({ candidateId: String(candidateId), type: 'visa', file: pdf() }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ ok: false, error: 'common.errors.unauthorized' });
    expect(await readdir(root)).toEqual([]);
  });

  it('answers 401 for a host who has not entered a room and stores nothing', async () => {
    currentUser.value = { id: 99, login: 'host', name: 'Host', isHost: true, roomId: null, roomName: null };
    const res = await POST(await uploadRequest({ candidateId: String(candidateId), type: 'visa', file: pdf() }));
    expect(res.status).toBe(401);
    expect(await readdir(root)).toEqual([]);
  });

  it('refuses to attach an upload to a candidate of another room', async () => {
    const other = await addTestRoom(base, 'Room B');
    currentUser.value = sessionOf(await createUser(other, { login: 'spy', name: 'Spy', password: 'password1' }), other);
    const res = await POST(await uploadRequest({ candidateId: String(candidateId), type: 'visa', file: pdf() }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ ok: false });
    expect(await readdir(root)).toEqual([]);
  });

  it('refuses an upload from a page shown for another room, and stores nothing', async () => {
    const res = await POST(await uploadRequest({ candidateId: String(candidateId), type: 'visa', file: pdf(), __room: '999' }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ ok: false, error: 'rooms.errors.switched' });
    expect(await readdir(root)).toEqual([]);
  });

  it('stores the upload with the MIME type of its extension, not the browser’s', async () => {
    const res = await POST(
      await uploadRequest({
        candidateId: String(candidateId),
        type: 'visa',
        title: 'Work visa',
        issuedAt: '2026-01-10',
        expiresAt: '',
        file: pdf(),
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true, data: { id: expect.any(Number) } });
    const served = await download(body.data.id);
    expect(served.headers.get('content-type')).toBe('application/pdf');
    expect(await served.text()).toBe('%PDF-1.4');
  });

  it('refuses an HTML page renamed to .pdf as a field error and stores nothing', async () => {
    const res = await POST(
      await uploadRequest({ candidateId: String(candidateId), type: 'visa', file: pdf('Виза.pdf', '<html><body>x</body></html>') }),
    );
    expect(await res.json()).toMatchObject({ ok: false, fieldErrors: { file: 'documents.errors.contentMismatch' } });
    expect(await readdir(root)).toEqual([]);
  });

  it('reports a missing file and a refused type as field errors', async () => {
    const missing = await POST(
      await uploadRequest({ candidateId: String(candidateId), type: 'visa', file: new File([], '') }),
    );
    expect(await missing.json()).toMatchObject({ ok: false, fieldErrors: { file: 'documents.errors.fileRequired' } });
    const exe = await POST(
      await uploadRequest({ candidateId: String(candidateId), type: 'visa', file: pdf('run.exe') }),
    );
    expect(await exe.json()).toEqual({
      ok: false,
      error: 'documents.errors.fileType',
      fieldErrors: { file: 'documents.errors.fileType' },
    });
    expect(await readdir(root)).toEqual([]);
  });

  it('refuses a body over the limit from its Content-Length, before parsing it', async () => {
    const req = await uploadRequest(
      { candidateId: String(candidateId), type: 'visa', file: pdf() },
      { 'content-length': String(MAX_UPLOAD_BYTES * 2) },
    );
    const res = await POST(req);
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ ok: false, error: 'documents.errors.fileTooLarge' });
    expect(req.bodyUsed).toBe(false);
  });

  it('refuses a request without Content-Length', async () => {
    const req = await uploadRequest({ candidateId: String(candidateId), type: 'visa', file: pdf() });
    req.headers.delete('content-length');
    expect((await POST(req)).status).toBe(411);
  });

  it('refuses a cross-site request', async () => {
    const res = await POST(
      await uploadRequest(
        { candidateId: String(candidateId), type: 'visa', file: pdf() },
        { origin: 'https://evil.example', host: 'localhost' },
      ),
    );
    expect(res.status).toBe(403);
    expect(await readdir(root)).toEqual([]);
  });

  it('accepts a browser upload from the same origin', async () => {
    const res = await POST(
      await uploadRequest(
        { candidateId: String(candidateId), type: 'visa', file: pdf() },
        { origin: 'http://localhost:3000', host: 'localhost:3000', 'sec-fetch-site': 'same-origin' },
      ),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });
  });

  it.each(['cross-site', 'same-site'])('refuses Sec-Fetch-Site: %s even with a matching Origin', async (site) => {
    const res = await POST(
      await uploadRequest(
        { candidateId: String(candidateId), type: 'visa', file: pdf() },
        { origin: 'http://localhost:3000', host: 'localhost:3000', 'sec-fetch-site': site },
      ),
    );
    expect(res.status).toBe(403);
    expect(await readdir(root)).toEqual([]);
  });

  it('answers 500 with a generic error, and logs it, when storage fails unexpectedly', async () => {
    // The upload root is a file, so creating the candidate folder fails with ENOTDIR.
    const notADir = path.join(root, 'not-a-dir');
    await writeFile(notADir, '');
    process.env.HR_UPLOAD_DIR = notADir;
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await POST(await uploadRequest({ candidateId: String(candidateId), type: 'visa', file: pdf() }));
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ ok: false, error: 'common.errors.unknown' });
      expect(logged).toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
  });
});
