import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { createCandidate } from '@/features/candidates/service';
import { createUser } from '@/features/settings/service';
import { AppError } from '@/lib/action';
import { addTestRoom, createBaseTestDb } from '@/test/db';
import { addDocument, deleteDocument, getDocument, listDocuments, type Document } from './service';

let root: string;
let a: Db;
let b: Db;
let userA: number;
let userB: number;
let ravi: number;
let doc: Document;

const bytes = new TextEncoder().encode('%PDF-1.7');

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'hr-documents-rooms-'));
  process.env.HR_UPLOAD_DIR = root;
  const base = await createBaseTestDb();
  a = await addTestRoom(base, 'A');
  b = await addTestRoom(base, 'B');
  userA = (await createUser(a, { login: 'anna', name: 'Anna', password: 'password1' })).id;
  userB = (await createUser(b, { login: 'boris', name: 'Boris', password: 'password1' })).id;
  ravi = (await createCandidate(a, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, userA)).id;
  doc = await addDocument(a, { candidateId: ravi, type: 'passport', fileName: 'p.pdf', bytes, expiresAt: '2030-01-01' }, userA);
});

afterEach(async () => {
  delete process.env.HR_UPLOAD_DIR;
  await rm(root, { recursive: true, force: true });
});

describe('documents in another room', () => {
  it('belong to the room they were added in', () => {
    expect(doc.roomId).toBe(a.roomId);
  });

  it('are not listed or found', async () => {
    expect(await listDocuments(b, ravi)).toEqual([]);
    expect(await getDocument(b, doc.id)).toBeNull();
    expect((await listDocuments(a, ravi)).map((d) => d.id)).toEqual([doc.id]);
  });

  it('cannot be deleted; the row and the file stay', async () => {
    await expect(deleteDocument(b, doc.id)).rejects.toThrow(new AppError('documents.errors.notFound'));
    expect(await getDocument(a, doc.id)).toEqual(doc);
    expect(await readdir(path.join(root, String(ravi)))).toHaveLength(1);
  });

  it('cannot be attached to a candidate of another room, and no file is written', async () => {
    await expect(
      addDocument(b, { candidateId: ravi, type: 'visa', fileName: 'v.pdf', bytes }, userB),
    ).rejects.toThrow(new AppError('candidates.errors.notFound'));
    expect(await listDocuments(a, ravi)).toHaveLength(1);
    expect(await readdir(path.join(root, String(ravi)))).toHaveLength(1);
  });
});
