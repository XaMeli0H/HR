import { createHash } from 'node:crypto';
import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createDb, inRoom, type BaseDb } from '@/db';
import { migrate } from '@/db/migrate';
import { createCandidate } from '@/features/candidates/service';
import { addDocument, type Document } from '@/features/documents/service';
import { createRoom } from '@/features/rooms/service';
import { createUser } from '@/features/settings/service';
import { generateKeyFile } from '../keygen';

/** TEST ONLY: live data, age keys and helpers shared by the backup tests. */

export const UNIQUE_NAME = 'Zhanibekovich';

export type Live = { dir: string; dbUrl: string; dbFile: string; uploadDir: string; documents: Document[] };

export function closeDb(db: BaseDb): void {
  (db as unknown as { $client: { close(): void } }).$client.close();
}

/** A small live installation in `<root>/live`: a database with one room holding candidates and two uploaded documents. */
export async function makeLive(root: string): Promise<Live> {
  const dir = path.join(root, 'live');
  const dbFile = path.join(dir, 'hr.db');
  const uploadDir = path.join(dir, 'uploads');
  const dbUrl = `file:${dbFile}`;
  const base = createDb(dbUrl);
  const previous = process.env.HR_UPLOAD_DIR;
  process.env.HR_UPLOAD_DIR = uploadDir;
  try {
    await migrate(base);
    // The data lives in a room, as in a real installation.
    const db = inRoom(base, (await createRoom(base, 'Live')).id);
    const user = await createUser(db, { login: 'owner', name: 'Owner', password: 'password123' });
    const a = await createCandidate(db, { firstName: 'Aibek', lastName: UNIQUE_NAME, country: 'KG' }, user.id);
    await createCandidate(db, { firstName: 'Maria', lastName: 'Santos', country: 'PH' }, user.id);
    const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from(`passport of ${UNIQUE_NAME}\n`.repeat(50))]);
    const documents = [
      await addDocument(db, { candidateId: a.id, type: 'passport', fileName: 'passport.pdf', bytes: pdf }, user.id),
      await addDocument(db, { candidateId: a.id, type: 'other', fileName: 'notes.txt', bytes: Buffer.from(`notes ${UNIQUE_NAME}`) }, user.id),
    ];
    return { dir, dbUrl, dbFile, uploadDir, documents };
  } finally {
    if (previous === undefined) delete process.env.HR_UPLOAD_DIR;
    else process.env.HR_UPLOAD_DIR = previous;
    closeDb(base);
  }
}

/** Relative path → sha256 of every file under `dir` (directories by name only). */
export async function treeHash(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  async function walk(rel: string) {
    for (const name of (await readdir(path.join(dir, rel))).sort()) {
      const r = rel ? `${rel}/${name}` : name;
      const st = await lstat(path.join(dir, r));
      if (st.isDirectory()) {
        out[r + '/'] = 'dir';
        await walk(r);
      } else out[r] = createHash('sha256').update(await readFile(path.join(dir, r))).digest('hex');
    }
  }
  await walk('');
  return out;
}

export const TEST_PASSPHRASE = 'correct horse battery staple';

export type TestKey = { identityFile: string; recipient: string; passphrase: string | null };

/**
 * A real age key pair made by `pnpm backup:keygen`'s own code, in `dir`. Passphrase-
 * protected by default, with a low scrypt work factor so each open takes milliseconds.
 */
export async function makeKey(dir: string, name = 'key.age', passphrase: string | null = TEST_PASSPHRASE): Promise<TestKey> {
  const quiet = { info: () => {}, error: () => {} };
  const identityFile = path.join(dir, name);
  const { recipient } = await generateKeyFile({ out: identityFile, passphrase, log: quiet, scryptWorkFactor: 10 });
  return { identityFile, recipient, passphrase };
}

/** Options for verify/restore with this key. */
export function keyOptions(key: TestKey): { identityFile: string; passphrase: () => Promise<string> } {
  return { identityFile: key.identityFile, passphrase: async () => key.passphrase ?? '' };
}
