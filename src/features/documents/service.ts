import { and, desc, eq } from 'drizzle-orm';
import type { Db } from '@/db';
import type { DocumentType } from '@/db/enums';
import { documents, users } from '@/db/schema';
import { assertCandidate } from '@/features/expenses/service';
import { AppError } from '@/lib/action';
import { storage } from '@/lib/storage';
import { contentMatchesType, FILE_TOO_LARGE_ERROR, MAX_UPLOAD_BYTES, mimeTypeFor, sanitizeFileName } from './files';

export type Document = typeof documents.$inferSelect;
export type DocumentListItem = Document & { uploadedByName: string };

export type NewDocument = {
  candidateId: number;
  type: DocumentType;
  title?: string | null;
  issuedAt?: string | null;
  expiresAt?: string | null;
  notes?: string | null;
  /** Name as sent by the browser; only a sanitised copy is kept, for display. */
  fileName: string;
  bytes: Uint8Array;
};

/**
 * Validates and stores an uploaded file, then records it. The file is written
 * first; if the insert fails, the file is removed again.
 */
export async function addDocument(db: Db, input: NewDocument, userId: number): Promise<Document> {
  const fileName = sanitizeFileName(input.fileName);
  const mimeType = mimeTypeFor(fileName);
  if (!mimeType) throw new AppError('documents.errors.fileType', 'file');
  if (input.bytes.byteLength === 0) throw new AppError('documents.errors.fileEmpty', 'file');
  if (input.bytes.byteLength > MAX_UPLOAD_BYTES) throw new AppError(FILE_TOO_LARGE_ERROR, 'file');
  if (!contentMatchesType(mimeType, input.bytes)) throw new AppError('documents.errors.contentMismatch', 'file');
  const issuedAt = input.issuedAt || null;
  const expiresAt = input.expiresAt || null;
  if (issuedAt && expiresAt && expiresAt < issuedAt) {
    throw new AppError('documents.errors.expiresBeforeIssued', 'expiresAt');
  }
  await assertCandidate(db, input.candidateId);

  const { storedPath } = await storage.save(input.candidateId, fileName, input.bytes);
  try {
    const [row] = await db
      .insert(documents)
      .values({
        roomId: db.roomId,
        candidateId: input.candidateId,
        type: input.type,
        title: input.title?.trim() || null,
        fileName,
        storedPath,
        mimeType,
        sizeBytes: input.bytes.byteLength,
        issuedAt,
        expiresAt,
        notes: input.notes?.trim() || null,
        uploadedByUserId: userId,
        createdAt: Date.now(),
      })
      .returning();
    return row;
  } catch (error) {
    await storage.remove(storedPath).catch(() => {});
    throw error;
  }
}

/** The candidate's documents, newest first. */
export async function listDocuments(db: Db, candidateId: number): Promise<DocumentListItem[]> {
  const rows = await db
    .select({ document: documents, uploadedByName: users.name })
    .from(documents)
    .innerJoin(users, eq(users.id, documents.uploadedByUserId))
    .where(and(eq(documents.roomId, db.roomId), eq(documents.candidateId, candidateId)))
    .orderBy(desc(documents.createdAt), desc(documents.id));
  return rows.map((r) => ({ ...r.document, uploadedByName: r.uploadedByName }));
}

export async function getDocument(db: Db, id: number): Promise<Document | null> {
  const [row] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.id, id), eq(documents.roomId, db.roomId)));
  return row ?? null;
}

/** Deletes the row, then the file; a file already missing on disk does not fail the deletion. */
export async function deleteDocument(db: Db, id: number): Promise<void> {
  const [row] = await db
    .delete(documents)
    .where(and(eq(documents.id, id), eq(documents.roomId, db.roomId)))
    .returning();
  if (!row) throw new AppError('documents.errors.notFound');
  try {
    await storage.remove(row.storedPath);
  } catch (error) {
    // The row is gone and the file is unreachable; log the orphan instead of failing.
    console.error('documents: could not remove file', row.storedPath, error);
  }
}
