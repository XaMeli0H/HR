import { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, lstat, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:net';
import { promisify } from 'node:util';
import { createDb, type Db } from '@/db';
import { migrate } from '@/db/migrate';
import { createCandidate } from '@/features/candidates/service';
import { addDocument, type Document } from '@/features/documents/service';
import { createUser } from '@/features/settings/service';
import { lastLine } from '../proc';
import { buildTestKeyPair, decryptOpenPgp, type TestKeyPair } from './openpgp-key';

/** TEST ONLY: live data, gpg homes and helpers shared by the backup tests. */

const run = promisify(execFile);

export const UNIQUE_NAME = 'Zhanibekovich';

export type Live = { dir: string; dbUrl: string; dbFile: string; uploadDir: string; documents: Document[] };

export function closeDb(db: Db): void {
  (db as unknown as { $client: { close(): void } }).$client.close();
}

/** A small live installation in `<root>/live`: a database with candidates and two uploaded documents. */
export async function makeLive(root: string): Promise<Live> {
  const dir = path.join(root, 'live');
  const dbFile = path.join(dir, 'hr.db');
  const uploadDir = path.join(dir, 'uploads');
  const dbUrl = `file:${dbFile}`;
  const db = createDb(dbUrl);
  const previous = process.env.HR_UPLOAD_DIR;
  process.env.HR_UPLOAD_DIR = uploadDir;
  try {
    await migrate(db);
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
    closeDb(db);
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

export type GpgSetup = {
  /** Environment for every gpg call of the test (GNUPGHOME of a throwaway home). */
  env: NodeJS.ProcessEnv;
  home: string;
  /** Recipient for `pnpm backup`: gpg's own key when gpg works fully, else the Node-built test key. */
  recipient: string;
  key: TestKeyPair;
  /**
   * Program to use for decryption in restore/verify: real `gpg` when this machine can do
   * secret-key operations, otherwise a stand-in that decrypts with the test key in Node
   * (and passes everything else to the real gpg).
   */
  decryptProgram: string;
  /** Why gpg's own decryption cannot run here; null when it can. */
  agentProblem: string | null;
};

const FULL_UID_EMAIL = 'backup-full@example.invalid';
const FULL_UID = `HR Backup Full <${FULL_UID_EMAIL}>`;

/** gpg-agent needs a Unix socket in the gpg home; some sandboxes forbid creating one. */
function socketProblem(home: string): Promise<string | null> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', (e: NodeJS.ErrnoException) => resolve(`gpg-agent cannot run here: creating a Unix socket fails with ${e.code}`));
    server.listen(path.join(home, 'probe.sock'), () => server.close(() => resolve(null)));
  });
}

/** Decrypts a backup for content checks: gpg itself when it can, else the Node decryptor. */
export async function decryptForTest(gpg: GpgSetup, bytes: Buffer): Promise<Buffer> {
  if (gpg.agentProblem) return decryptOpenPgp(bytes, gpg.key.secret);
  const r = spawnSync('gpg', ['--batch', '--quiet', '--decrypt'], { env: gpg.env, input: bytes, maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`gpg --decrypt failed: ${r.stderr}`);
  return r.stdout;
}

/**
 * Synchronous version of the socket probe, for test titles: why gpg's own decryption
 * cannot run on this machine, or null.
 */
export function gpgAgentProblemSync(): string | null {
  const script =
    "const s=require('net').createServer();const p=require('path').join(require('os').tmpdir(),'hr-sock-'+process.pid);" +
    "s.on('error',e=>{console.log(e.code);process.exit(0)});s.listen(p,()=>s.close(()=>process.exit(0)))";
  const r = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8' });
  const code = r.stdout.trim();
  return code ? `gpg-agent cannot run here: creating a Unix socket fails with ${code}` : null;
}

export function gpgAvailable(): boolean {
  return spawnSync('gpg', ['--version'], { stdio: 'ignore' }).status === 0;
}

/** A throwaway gpg home (short path, for the agent socket) with the test public key imported. */
export async function setupGpg(): Promise<GpgSetup> {
  const base = (process.env.TMPDIR ?? os.tmpdir()).length < 40 ? (process.env.TMPDIR ?? os.tmpdir()) : '/tmp';
  const home = await mkdtemp(path.join(base, 'g-'));
  await chmod(home, 0o700);
  const env: NodeJS.ProcessEnv = { ...process.env, GNUPGHOME: home };
  const key = buildTestKeyPair('HR Backup Test <backup-test@example.invalid>');
  await writeFile(path.join(home, 'test.pub'), key.publicKey);
  // Exit status is not trusted here: without an agent gpg reports an error after importing.
  await run('gpg', ['--batch', '--no-autostart', '--import', path.join(home, 'test.pub')], { env }).catch(() => {});
  await run('gpg', ['--batch', '--list-keys', key.fingerprint], { env });

  let agentProblem = await socketProblem(home);
  let recipient = key.fingerprint;
  if (!agentProblem) {
    const probe = spawnSync(
      'gpg',
      ['--batch', '--pinentry-mode', 'loopback', '--passphrase', '', '--quick-generate-key', FULL_UID, 'default', 'default', 'never'],
      { env, encoding: 'utf8', timeout: 60_000 },
    );
    if (probe.status === 0) recipient = FULL_UID_EMAIL;
    else agentProblem = `gpg could not generate a key: ${lastLine(probe.stderr ?? '')}`;
  }

  let decryptProgram = 'gpg';
  if (agentProblem) {
    await writeFile(path.join(home, 'secret.json'), JSON.stringify(key.secret), { mode: 0o600 });
    decryptProgram = path.join(home, 'fake-gpg.sh');
    const script = path.join(import.meta.dirname, 'fake-gpg.ts');
    await writeFile(
      decryptProgram,
      `#!/bin/sh\nexec '${process.execPath}' --import tsx '${script}' "$@"\n`,
      { mode: 0o700 },
    );
    env.FAKE_GPG_SECRET = path.join(home, 'secret.json');
  }
  return { env, home, recipient, key, decryptProgram, agentProblem };
}

export async function teardownGpg(gpg: GpgSetup | null): Promise<void> {
  if (!gpg) return;
  await run('gpgconf', ['--homedir', gpg.home, '--kill', 'gpg-agent'], { env: gpg.env }).catch(() => {});
}
