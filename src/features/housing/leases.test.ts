import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { createUser } from '@/features/settings/service';
import { storage } from '@/lib/storage';
import { createTestDb } from '@/test/db';
import { attachLeaseFile, createLease, getLeaseFile } from './leases';
import { createLocation, createProperty } from './service';

let db: Db;
let root: string;
let userId: number;
let leaseId: number;

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n${text}\n`);

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'hr-leases-'));
  process.env.HR_UPLOAD_DIR = root;
  db = await createTestDb();
  userId = (await createUser(db, { login: 'boss', name: 'Boss', password: 'password1' })).id;
  const location = await createLocation(db, { name: 'Кишинёв' }, userId);
  const property = await createProperty(db, { locationId: location.id, name: 'Дом', ownership: 'lease_whole' }, userId);
  leaseId = (
    await createLease(
      db,
      { propertyId: property.id, landlordName: 'Иванов', startDate: '2046-01-01', monthlyMinor: 50000, currency: 'EUR' },
      userId,
    )
  ).id;
});

afterEach(async () => {
  delete process.env.HR_UPLOAD_DIR;
  await rm(root, { recursive: true, force: true });
});

describe('lease file', () => {
  it('stores the contract and gives it back', async () => {
    expect(await getLeaseFile(db, leaseId)).toBeNull();
    await attachLeaseFile(db, leaseId, { fileName: 'Договор.pdf', bytes: pdf('one') }, userId);
    const file = await getLeaseFile(db, leaseId);
    expect(file).toMatchObject({ fileName: 'Договор.pdf', mimeType: 'application/pdf' });
    expect(file!.storedPath.startsWith('housing/')).toBe(true);
    expect((await storage.read(file!.storedPath)).toString()).toContain('one');
  });

  it('replaces the old file and removes it', async () => {
    await attachLeaseFile(db, leaseId, { fileName: 'a.pdf', bytes: pdf('one') }, userId);
    await attachLeaseFile(db, leaseId, { fileName: 'b.pdf', bytes: pdf('two') }, userId);
    expect((await getLeaseFile(db, leaseId))!.fileName).toBe('b.pdf');
    expect(await readdir(path.join(root, 'housing'))).toHaveLength(1);
  });

  it('refuses a wrong type, a fake PDF and an unknown lease', async () => {
    await expect(attachLeaseFile(db, leaseId, { fileName: 'x.exe', bytes: pdf('x') }, userId)).rejects.toMatchObject({
      message: 'documents.errors.fileType',
    });
    await expect(
      attachLeaseFile(db, leaseId, { fileName: 'x.pdf', bytes: new TextEncoder().encode('not a pdf') }, userId),
    ).rejects.toMatchObject({ message: 'documents.errors.contentMismatch' });
    await expect(attachLeaseFile(db, leaseId + 99, { fileName: 'x.pdf', bytes: pdf('x') }, userId)).rejects.toMatchObject({
      message: 'housing.errors.notFound',
    });
    expect(await readdir(root)).toEqual([]);
  });
});
