import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createClient, type Client } from '@libsql/client';
import { isSafeSegment, isInside } from './files';
import { OpsError } from './log';

export const MANIFEST_FORMAT = 1;

export type DocumentProblem = { id: number; storedPath: string; problem: 'missing' | 'size' };

export type Manifest = {
  format: number;
  createdAt: number;
  createdAtIso: string;
  appVersion: string;
  /** Rows of drizzle's `__drizzle_migrations` (the table the migrator itself uses). */
  migrations: { hash: string; createdAt: number }[];
  /** Row count of every table of the snapshot. */
  tables: Record<string, number>;
  uploads: { files: number; bytes: number };
  database: { file: 'hr.db'; bytes: number; sha256: string };
  /** `documents` rows whose file was already missing or of another size in the live uploads folder. */
  documentProblems: DocumentProblem[];
};

export async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

export async function appVersion(): Promise<string> {
  try {
    const pkg = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : 'unknown';
  } catch {
    return 'unknown';
  }
}

export type UploadFile = { rel: string; bytes: number };

/**
 * Every regular file under the uploads folder, as `a/b.pdf` relative paths. A missing
 * folder is an empty one. Links and special files, or names an archive check would
 * refuse, fail the backup loudly: better no copy tonight than a copy that cannot be restored.
 */
export async function listUploads(root: string): Promise<UploadFile[]> {
  const st = await lstat(root).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return null;
    throw e;
  });
  if (!st) return [];
  if (!st.isDirectory()) throw new OpsError(`Папка загрузок ${root} не является папкой.`);
  const out: UploadFile[] = [];
  async function walk(rel: string): Promise<void> {
    for (const name of (await readdir(path.join(root, rel))).sort()) {
      const r = rel ? `${rel}/${name}` : name;
      if (!isSafeSegment(name)) {
        throw new OpsError(`В папке загрузок есть файл с именем, которое нельзя сохранить в копии: ${r}. Переименуйте или уберите его.`);
      }
      const s = await lstat(path.join(root, r));
      if (s.isDirectory()) await walk(r);
      else if (s.isFile() && s.nlink > 1) {
        // tar would store the second name as a hard-link entry, which restore refuses.
        throw new OpsError(`В папке загрузок есть файл с несколькими жёсткими ссылками: ${r}. Сделайте из него обычную копию и повторите.`);
      } else if (s.isFile()) out.push({ rel: r, bytes: s.size });
      else throw new OpsError(`В папке загрузок есть ссылка или особый файл: ${r}. Уберите его и повторите.`);
    }
  }
  await walk('');
  return out;
}

export type DocumentRow = { id: number; storedPath: string; sizeBytes: number };

/** `required`: the table must exist (a missing table is an error, not "no documents"). */
export async function documentRows(client: Client, required = false): Promise<DocumentRow[]> {
  if (!required) {
    const exists = await client.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'documents'");
    if (exists.rows.length === 0) return [];
  }
  const rs = await client.execute('SELECT id, storedPath, sizeBytes FROM documents ORDER BY id');
  return rs.rows.map((r) => ({ id: Number(r.id), storedPath: String(r.storedPath), sizeBytes: Number(r.sizeBytes) }));
}

/** Compares document rows with the files present; `sizes` maps relative path → bytes. */
export function documentProblems(rows: DocumentRow[], sizes: Map<string, number>): DocumentProblem[] {
  const problems: DocumentProblem[] = [];
  for (const row of rows) {
    const safe = row.storedPath.split('/').every(isSafeSegment);
    const size = safe ? sizes.get(row.storedPath) : undefined;
    if (size === undefined) problems.push({ id: row.id, storedPath: row.storedPath, problem: 'missing' });
    else if (size !== row.sizeBytes) problems.push({ id: row.id, storedPath: row.storedPath, problem: 'size' });
  }
  return problems;
}

export async function tableCounts(client: Client): Promise<Record<string, number>> {
  const rs = await client.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name",
  );
  const out: Record<string, number> = {};
  for (const row of rs.rows) {
    const name = String(row.name);
    const quoted = `"${name.replaceAll('"', '""')}"`;
    const c = await client.execute(`SELECT count(*) AS n FROM ${quoted}`);
    out[name] = Number(c.rows[0].n);
  }
  return out;
}

export async function appliedMigrations(client: Client): Promise<{ hash: string; createdAt: number }[]> {
  const exists = await client.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'");
  if (exists.rows.length === 0) return [];
  const rs = await client.execute('SELECT hash, created_at FROM __drizzle_migrations ORDER BY id');
  return rs.rows.map((r) => ({ hash: String(r.hash), createdAt: Number(r.created_at) }));
}

/** Opens a database file that must exist (libsql would otherwise create an empty one). */
export async function openExisting(file: string): Promise<Client> {
  const st = await lstat(file).catch(() => null);
  if (!st?.isFile()) throw new OpsError(`Файл базы не найден: ${file}`);
  return createClient({ url: `file:${file}` });
}

/**
 * `VACUUM INTO` through the libsql client: a consistent snapshot even while the app
 * writes, without writing to the live file. The target is a bound parameter (SQLite
 * accepts an expression there) and must be a fresh path inside our private temp folder.
 */
export async function snapshotDatabase(dbFile: string, target: string, tempDir: string): Promise<void> {
  if (!path.isAbsolute(target) || !isInside(target, tempDir) || target.includes('\0')) {
    throw new Error('snapshot: target outside the temp folder');
  }
  const client = await openExisting(dbFile);
  try {
    await client.execute('PRAGMA busy_timeout = 30000');
    await client.execute({ sql: 'VACUUM INTO ?', args: [target] });
  } finally {
    client.close();
  }
}

export async function buildManifest(input: {
  snapshot: string;
  uploads: UploadFile[];
  now: number;
}): Promise<Manifest> {
  // Hash first: nothing has opened the snapshot yet.
  const database = { file: 'hr.db' as const, bytes: (await lstat(input.snapshot)).size, sha256: await sha256File(input.snapshot) };
  const client = createClient({ url: `file:${input.snapshot}` });
  try {
    const tables = await tableCounts(client);
    const migrations = await appliedMigrations(client);
    const rows = await documentRows(client);
    const sizes = new Map(input.uploads.map((f) => [f.rel, f.bytes]));
    return {
      format: MANIFEST_FORMAT,
      createdAt: input.now,
      createdAtIso: new Date(input.now).toISOString(),
      appVersion: await appVersion(),
      migrations,
      tables,
      uploads: { files: input.uploads.length, bytes: input.uploads.reduce((s, f) => s + f.bytes, 0) },
      database,
      documentProblems: documentProblems(rows, sizes),
    };
  } finally {
    client.close();
  }
}

export function parseManifest(text: string): Manifest | null {
  try {
    const m = JSON.parse(text);
    if (
      m?.format !== MANIFEST_FORMAT ||
      typeof m.database?.sha256 !== 'string' ||
      typeof m.tables !== 'object' ||
      !Number.isSafeInteger(m.uploads?.files) ||
      !Number.isSafeInteger(m.uploads?.bytes) ||
      !Array.isArray(m.documentProblems) ||
      !Array.isArray(m.migrations) ||
      !m.migrations.every((x: unknown) => typeof (x as { hash?: unknown })?.hash === 'string' && Number.isSafeInteger((x as { createdAt?: unknown }).createdAt))
    ) {
      return null;
    }
    return m as Manifest;
  } catch {
    return null;
  }
}
