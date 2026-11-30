import { and, desc, eq } from 'drizzle-orm';
import type { Db } from '@/db';
import { auditLog, housingCosts, housingLeases, housingProperties, housingUnits } from '@/db/schema';
import type { HousingCostCategory } from '@/db/enums';
import { FILE_TOO_LARGE_ERROR, MAX_UPLOAD_BYTES, contentMatchesType, mimeTypeFor, sanitizeFileName } from '@/features/documents/files';
import { AppError } from '@/lib/action';
import { storage } from '@/lib/storage';
import { isAmountInRange, type Currency } from '@/lib/money';

/*
 * What a property costs: rent contracts (with the landlord, the term and the notice period)
 * and other monthly costs (utilities, repair…). Used for the cost of a bed and for the
 * reminders about contracts ending.
 */

export type Lease = typeof housingLeases.$inferSelect;
export type Cost = typeof housingCosts.$inferSelect;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

function clean(value: string | null | undefined): string | null {
  const v = value?.trim();
  return v ? v : null;
}

function checkAmount(minor: number, field: string): void {
  if (!Number.isInteger(minor) || minor < 0 || !isAmountInRange(minor)) throw new AppError('common.errors.invalid', field);
}

async function requireProperty(db: Db, id: number) {
  const [row] = await db
    .select({ id: housingProperties.id, ownership: housingProperties.ownership })
    .from(housingProperties)
    .where(and(eq(housingProperties.id, id), eq(housingProperties.roomId, db.roomId)));
  if (!row) throw new AppError('housing.errors.notFound', 'propertyId');
  return row;
}

export type LeaseInput = {
  propertyId: number;
  unitId?: number | null;
  landlordName: string;
  landlordContact?: string | null;
  startDate: string;
  endDate?: string | null;
  noticeDays?: number | null;
  monthlyMinor: number;
  currency: Currency;
  includes?: string | null;
  notes?: string | null;
  file?: { fileName: string; storedPath: string; mimeType: string } | null;
};

export async function createLease(db: Db, input: LeaseInput, userId: number): Promise<Lease> {
  const roomId = db.roomId;
  const landlordName = clean(input.landlordName);
  if (!landlordName) throw new AppError('common.errors.required', 'landlordName');
  if (!DATE.test(input.startDate)) throw new AppError('common.errors.invalid', 'startDate');
  const endDate = input.endDate ?? null;
  if (endDate !== null && (!DATE.test(endDate) || endDate <= input.startDate)) {
    throw new AppError('housing.errors.endBeforeStart', 'endDate');
  }
  const noticeDays = input.noticeDays ?? null;
  if (noticeDays !== null && (!Number.isInteger(noticeDays) || noticeDays < 0 || noticeDays > 365)) {
    throw new AppError('common.errors.invalid', 'noticeDays');
  }
  checkAmount(input.monthlyMinor, 'monthlyMinor');
  await requireProperty(db, input.propertyId);
  const unitId = input.unitId ?? null;
  if (unitId !== null) {
    const [unit] = await db
      .select({ propertyId: housingUnits.propertyId })
      .from(housingUnits)
      .where(and(eq(housingUnits.id, unitId), eq(housingUnits.roomId, roomId)));
    if (!unit || unit.propertyId !== input.propertyId) throw new AppError('housing.errors.notFound', 'unitId');
  }

  return db.transaction(async (tx) => {
    const [lease] = await tx
      .insert(housingLeases)
      .values({
        roomId,
        propertyId: input.propertyId,
        unitId,
        landlordName,
        landlordContact: clean(input.landlordContact),
        startDate: input.startDate,
        endDate,
        noticeDays,
        monthlyMinor: input.monthlyMinor,
        currency: input.currency,
        includes: clean(input.includes),
        notes: clean(input.notes),
        fileName: input.file?.fileName ?? null,
        storedPath: input.file?.storedPath ?? null,
        mimeType: input.file?.mimeType ?? null,
      })
      .returning();
    await tx.insert(auditLog).values({
      roomId,
      userId,
      at: Date.now(),
      entity: 'lease',
      entityId: lease.id,
      action: 'create',
      data: JSON.stringify({ propertyId: lease.propertyId, startDate: lease.startDate, endDate, monthlyMinor: lease.monthlyMinor }),
    });
    return lease;
  });
}

/**
 * Puts the scanned contract on a lease, replacing the one it had (whose file is then removed).
 * Checked like a candidate document: allowed type, size, content matching the type.
 */
export async function attachLeaseFile(
  db: Db,
  leaseId: number,
  file: { fileName: string; bytes: Uint8Array },
  userId: number,
): Promise<void> {
  const roomId = db.roomId;
  const fileName = sanitizeFileName(file.fileName);
  const mimeType = mimeTypeFor(fileName);
  if (!mimeType) throw new AppError('documents.errors.fileType', 'file');
  if (file.bytes.byteLength === 0) throw new AppError('documents.errors.fileEmpty', 'file');
  if (file.bytes.byteLength > MAX_UPLOAD_BYTES) throw new AppError(FILE_TOO_LARGE_ERROR, 'file');
  if (!contentMatchesType(mimeType, file.bytes)) throw new AppError('documents.errors.contentMismatch', 'file');
  const [lease] = await db
    .select({ id: housingLeases.id })
    .from(housingLeases)
    .where(and(eq(housingLeases.id, leaseId), eq(housingLeases.roomId, roomId)));
  if (!lease) throw new AppError('housing.errors.notFound');

  const { storedPath } = await storage.saveHousing(fileName, file.bytes);
  let previous: string | null = null;
  try {
    await db.transaction(async (tx) => {
      // Read the old file inside the write, so two uploads at once each remove what they replaced.
      const [current] = await tx
        .select({ storedPath: housingLeases.storedPath })
        .from(housingLeases)
        .where(and(eq(housingLeases.id, leaseId), eq(housingLeases.roomId, roomId)));
      previous = current?.storedPath ?? null;
      await tx
        .update(housingLeases)
        .set({ fileName, storedPath, mimeType })
        .where(and(eq(housingLeases.id, leaseId), eq(housingLeases.roomId, roomId)));
      await tx.insert(auditLog).values({
        roomId,
        userId,
        at: Date.now(),
        entity: 'lease',
        entityId: leaseId,
        action: 'attach_file',
        data: JSON.stringify({ fileName }),
      });
    });
  } catch (error) {
    await storage.remove(storedPath).catch(() => {});
    throw error;
  }
  if (previous) await storage.remove(previous).catch(() => {});
}

/** The stored contract of a lease in this room, or null. */
export async function getLeaseFile(db: Db, leaseId: number) {
  const [row] = await db
    .select({ fileName: housingLeases.fileName, storedPath: housingLeases.storedPath, mimeType: housingLeases.mimeType })
    .from(housingLeases)
    .where(and(eq(housingLeases.id, leaseId), eq(housingLeases.roomId, db.roomId)));
  if (!row?.storedPath || !row.fileName || !row.mimeType) return null;
  return { fileName: row.fileName, storedPath: row.storedPath, mimeType: row.mimeType };
}

/** Costs of a property, newest month first. */
export async function listCosts(db: Db, propertyId: number): Promise<Cost[]> {
  return db
    .select()
    .from(housingCosts)
    .where(and(eq(housingCosts.roomId, db.roomId), eq(housingCosts.propertyId, propertyId)))
    .orderBy(desc(housingCosts.period), desc(housingCosts.id));
}

export async function listLeases(db: Db, propertyId: number): Promise<Lease[]> {
  return db
    .select()
    .from(housingLeases)
    .where(and(eq(housingLeases.roomId, db.roomId), eq(housingLeases.propertyId, propertyId)));
}

export type CostInput = {
  propertyId: number;
  period: string;
  category: HousingCostCategory;
  amountMinor: number;
  currency: Currency;
  notes?: string | null;
};

export async function addCost(db: Db, input: CostInput, userId: number): Promise<Cost> {
  const roomId = db.roomId;
  if (!PERIOD.test(input.period)) throw new AppError('common.errors.invalid', 'period');
  checkAmount(input.amountMinor, 'amountMinor');
  await requireProperty(db, input.propertyId);
  return db.transaction(async (tx) => {
    const [cost] = await tx
      .insert(housingCosts)
      .values({
        roomId,
        propertyId: input.propertyId,
        period: input.period,
        category: input.category,
        amountMinor: input.amountMinor,
        currency: input.currency,
        notes: clean(input.notes),
      })
      .returning();
    await tx.insert(auditLog).values({
      roomId,
      userId,
      at: Date.now(),
      entity: 'cost',
      entityId: cost.id,
      action: 'create',
      data: JSON.stringify({ propertyId: cost.propertyId, period: cost.period, amountMinor: cost.amountMinor }),
    });
    return cost;
  });
}
