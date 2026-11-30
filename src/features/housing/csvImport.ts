import { and, eq, isNull } from 'drizzle-orm';
import { inRoom, type BaseDb, type Db } from '@/db';
import {
  HOUSING_CHARGE_PAYERS,
  HOUSING_OWNERSHIPS,
  HOUSING_UNIT_KINDS,
  type HousingChargePayer,
  type HousingOwnership,
  type HousingUnitKind,
} from '@/db/enums';
import {
  candidates,
  housingBeds,
  housingLocations,
  housingProperties,
  housingStayCharges,
  housingStays,
  housingUnits,
} from '@/db/schema';
import { getBaseCurrency } from '@/features/settings/service';
import { AppError } from '@/lib/action';
import { CURRENCIES, parseMoney, type Currency } from '@/lib/money';
import { audit, checkIn, createLocation, createProperty, MAX_BEDS_PER_UNIT } from './service';

/*
 * Import of the housing fund from CSV (Excel → "CSV UTF-8"). One line = one bed; a resident on
 * it is optional. Locations, properties, rooms and beds are found by name / number or created.
 * The preview is the very same run inside a transaction that is rolled back, so its errors are
 * exactly what "Apply" would hit; "Apply" writes everything or nothing.
 */

export const IMPORT_COLUMNS = [
  'location',
  'property',
  'address',
  'ownership',
  'unit',
  'floor',
  'kind',
  'bed',
  'candidateId',
  'candidate',
  'checkIn',
  'plannedCheckOut',
  'payer',
  'monthly',
  'currency',
] as const;
export type ImportColumn = (typeof IMPORT_COLUMNS)[number];
const REQUIRED: ImportColumn[] = ['location', 'property', 'unit', 'bed'];

export const MAX_IMPORT_ROWS = 5000;

export type ImportRow = {
  line: number;
  location: string;
  property: string;
  address: string | null;
  ownership: HousingOwnership | null;
  unit: string;
  floor: string | null;
  kind: HousingUnitKind | null;
  bed: string;
  candidateId: number | null;
  candidate: string | null;
  checkIn: string | null;
  plannedCheckOut: string | null;
  payer: HousingChargePayer | null;
  monthlyMinor: number | null;
  currency: Currency | null;
};

export type ImportError = { line: number; error: string; field?: string };
export type ImportSummary = { rows: number; locations: number; properties: number; units: number; beds: number; stays: number };
export type ImportResult = { summary: ImportSummary; errors: ImportError[] };
export type Mismatch = { line: number; field: string; file: string; db: string };

/** Labels a person may type instead of codes, e.g. "Своё" for `own`; keys are lower-cased. */
export type ImportAliases = {
  columns: Record<string, ImportColumn>;
  ownership: Record<string, HousingOwnership>;
  kind: Record<string, HousingUnitKind>;
  payer: Record<string, HousingChargePayer>;
};

/* ---------- CSV text ---------- */

/** RFC 4180 with `;`, `,` or tab (taken from the header line), BOM and CRLF tolerated. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const head = src.slice(0, src.search(/\r?\n|$/));
  const delimiter = [';', '\t', ','].reduce((best, d) => (head.split(d).length > head.split(best).length ? d : best), ';');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** `2046-04-01` or `01.04.2046` → `2046-04-01`; anything else → undefined. */
export function importDate(value: string): string | undefined {
  const v = value.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  const dotted = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(v);
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : dotted ? [dotted[3], dotted[2].padStart(2, '0'), dotted[1].padStart(2, '0')] : [];
  if (!y) return undefined;
  const date = `${y}-${m}-${d}`;
  const check = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(check.getTime()) && check.toISOString().slice(0, 10) === date ? date : undefined;
}

function lookup<T extends string>(codes: readonly T[], aliases: Record<string, T>, value: string): T | undefined {
  const k = key(value);
  return (codes as readonly string[]).includes(k) ? (k as T) : aliases[k];
}

/** Splits the file into rows; problems of single cells come back as errors with the file line. */
export function readImport(text: string, aliases: ImportAliases): { rows: ImportRow[]; errors: ImportError[] } {
  const table = parseCsv(text);
  if (table.length === 0) return { rows: [], errors: [{ line: 1, error: 'housing.import.errors.empty' }] };
  const header = table[0].map((h) => {
    const k = key(h);
    return (IMPORT_COLUMNS as readonly string[]).includes(h.trim()) ? (h.trim() as ImportColumn) : aliases.columns[k];
  });
  const missing = REQUIRED.filter((c) => !header.includes(c));
  if (missing.length > 0) return { rows: [], errors: [{ line: 1, error: 'housing.import.errors.columns', field: missing.join(', ') }] };
  if (table.length - 1 > MAX_IMPORT_ROWS) return { rows: [], errors: [{ line: 1, error: 'housing.import.errors.tooMany' }] };

  const rows: ImportRow[] = [];
  const errors: ImportError[] = [];
  table.slice(1).forEach((cells, i) => {
    const line = i + 2;
    const get = (c: ImportColumn) => {
      const at = header.indexOf(c);
      return at < 0 ? '' : (cells[at] ?? '').trim();
    };
    const opt = (c: ImportColumn) => get(c) || null;
    const fail = (field: ImportColumn, error = 'housing.import.errors.invalid') => errors.push({ line, error, field });
    const before = errors.length;

    for (const c of REQUIRED) if (!get(c)) fail(c, 'housing.import.errors.required');
    const ownership = get('ownership') ? lookup(HOUSING_OWNERSHIPS, aliases.ownership, get('ownership')) : null;
    if (ownership === undefined) fail('ownership');
    const kind = get('kind') ? lookup(HOUSING_UNIT_KINDS, aliases.kind, get('kind')) : null;
    if (kind === undefined) fail('kind');

    const idText = get('candidateId');
    const candidateId = idText ? (/^\d{1,15}$/.test(idText) ? Number(idText) : undefined) : null;
    if (candidateId === undefined) fail('candidateId');
    const hasResident = Boolean(idText || get('candidate'));
    const checkInDate = get('checkIn') ? importDate(get('checkIn')) : null;
    if (checkInDate === undefined) fail('checkIn');
    else if (hasResident && checkInDate === null) fail('checkIn', 'housing.import.errors.required');
    else if (!hasResident && checkInDate) fail('candidate', 'housing.import.errors.required');
    const planned = get('plannedCheckOut') ? importDate(get('plannedCheckOut')) : null;
    if (planned === undefined) fail('plannedCheckOut');

    const payer = get('payer') ? lookup(HOUSING_CHARGE_PAYERS, aliases.payer, get('payer')) : null;
    if (payer === undefined) fail('payer');
    const monthlyMinor = get('monthly') ? parseMoney(get('monthly').replace(',', '.')) : null;
    if (get('monthly') && monthlyMinor === null) fail('monthly');
    if ((payer === 'worker' || payer === 'employer') && monthlyMinor === null) fail('monthly', 'housing.import.errors.required');
    const currencyText = get('currency').toUpperCase();
    const currency = currencyText ? ((CURRENCIES as readonly string[]).includes(currencyText) ? (currencyText as Currency) : undefined) : null;
    if (currency === undefined) fail('currency');

    if (errors.length > before) return;
    rows.push({
      line,
      location: get('location'),
      property: get('property'),
      address: opt('address'),
      ownership: ownership ?? null,
      unit: get('unit'),
      floor: opt('floor'),
      kind: kind ?? null,
      bed: get('bed'),
      candidateId: candidateId ?? null,
      candidate: opt('candidate'),
      checkIn: checkInDate ?? null,
      plannedCheckOut: planned ?? null,
      payer: payer ?? null,
      monthlyMinor,
      currency: currency ?? null,
    });
  });
  return { rows, errors };
}

/* ---------- writing ---------- */

class Rollback extends Error {}

const fullName = (c: { firstName: string; lastName: string | null }) => key([c.firstName, c.lastName].filter(Boolean).join(' '));

async function findCandidate(db: Db, row: ImportRow): Promise<number> {
  const list = await db
    .select({ id: candidates.id, firstName: candidates.firstName, lastName: candidates.lastName })
    .from(candidates)
    .where(eq(candidates.roomId, db.roomId));
  if (row.candidateId !== null) {
    if (!list.some((c) => c.id === row.candidateId)) throw new AppError('housing.import.errors.candidateNotFound', 'candidateId');
    return row.candidateId;
  }
  const name = key(row.candidate ?? '');
  const found = list.filter((c) => fullName(c) === name || key([c.lastName, c.firstName].filter(Boolean).join(' ')) === name);
  if (found.length === 0) throw new AppError('housing.import.errors.candidateNotFound', 'candidate');
  if (found.length > 1) throw new AppError('housing.import.errors.candidateAmbiguous', 'candidate');
  return found[0].id;
}

/** Finds or creates location → property → unit → bed of a row; returns the bed id. */
async function placeOf(db: Db, row: ImportRow, userId: number, summary: ImportSummary): Promise<number> {
  const roomId = db.roomId;
  const locations = await db
    .select({ id: housingLocations.id, name: housingLocations.name })
    .from(housingLocations)
    .where(and(eq(housingLocations.roomId, roomId), isNull(housingLocations.archivedAt)));
  let locationId = locations.find((l) => key(l.name) === key(row.location))?.id;
  if (locationId === undefined) {
    locationId = (await createLocation(db, { name: row.location }, userId)).id;
    summary.locations++;
  }

  const properties = await db
    .select({ id: housingProperties.id, name: housingProperties.name })
    .from(housingProperties)
    .where(
      and(eq(housingProperties.roomId, roomId), eq(housingProperties.locationId, locationId), isNull(housingProperties.archivedAt)),
    );
  let propertyId = properties.find((p) => key(p.name) === key(row.property))?.id;
  if (propertyId === undefined) {
    propertyId = (
      await createProperty(db, { locationId, name: row.property, address: row.address, ownership: row.ownership ?? 'own' }, userId)
    ).id;
    summary.properties++;
  }

  const units = await db
    .select({ id: housingUnits.id, number: housingUnits.number })
    .from(housingUnits)
    .where(and(eq(housingUnits.roomId, roomId), eq(housingUnits.propertyId, propertyId), isNull(housingUnits.archivedAt)));
  let unitId = units.find((u) => key(u.number) === key(row.unit))?.id;
  if (unitId === undefined) {
    const [unit] = await db
      .insert(housingUnits)
      .values({ roomId, propertyId, number: row.unit, floor: row.floor, kind: row.kind ?? 'mixed' })
      .returning();
    await audit(db, roomId, userId, 'unit', unit.id, 'import', { number: unit.number });
    unitId = unit.id;
    summary.units++;
  }

  const beds = await db
    .select({ id: housingBeds.id, number: housingBeds.number })
    .from(housingBeds)
    .where(and(eq(housingBeds.roomId, roomId), eq(housingBeds.unitId, unitId), isNull(housingBeds.archivedAt)));
  const bedId = beds.find((b) => key(b.number) === key(row.bed))?.id;
  if (bedId !== undefined) return bedId;
  if (beds.length >= MAX_BEDS_PER_UNIT) throw new AppError('housing.errors.bedCount', 'bed');
  const [bed] = await db.insert(housingBeds).values({ roomId, unitId, number: row.bed }).returning();
  await audit(db, roomId, userId, 'bed', bed.id, 'import', { unitId });
  summary.beds++;
  return bed.id;
}

async function importRow(db: Db, row: ImportRow, userId: number, summary: ImportSummary): Promise<void> {
  const bedId = await placeOf(db, row, userId, summary);
  if (row.checkIn === null) return;
  const candidateId = await findCandidate(db, row);
  // The same file loaded twice: the stay is already there.
  const [same] = await db
    .select({ id: housingStays.id })
    .from(housingStays)
    .where(
      and(
        eq(housingStays.roomId, db.roomId),
        eq(housingStays.bedId, bedId),
        eq(housingStays.candidateId, candidateId),
        eq(housingStays.checkInDate, row.checkIn),
      ),
    );
  if (same) return;
  const charge =
    row.payer === null
      ? undefined
      : { payer: row.payer, monthlyMinor: row.monthlyMinor ?? 0, currency: row.currency ?? (await getBaseCurrency(db)) };
  await checkIn(
    db,
    {
      bedId,
      candidateId,
      checkInDate: row.checkIn,
      plannedCheckOutDate: row.plannedCheckOut ?? undefined,
      charge,
    },
    userId,
  );
  summary.stays++;
}

/**
 * Runs the rows in one transaction, each under its own savepoint so every bad line is reported.
 * Nothing stays unless `apply` is set and no line failed.
 */
export async function runImport(db: Db, rows: ImportRow[], userId: number, apply: boolean): Promise<ImportResult> {
  const summary: ImportSummary = { rows: rows.length, locations: 0, properties: 0, units: 0, beds: 0, stays: 0 };
  const errors: ImportError[] = [];
  try {
    await db.transaction(async (tx) => {
      const inTx = inRoom(tx as unknown as BaseDb, db.roomId);
      for (const row of rows) {
        const before = { ...summary };
        try {
          await inTx.transaction((sp) => importRow(inRoom(sp as unknown as BaseDb, db.roomId), row, userId, summary));
        } catch (error) {
          Object.assign(summary, before);
          if (error instanceof AppError) errors.push({ line: row.line, error: error.key, field: error.field });
          else throw error;
        }
      }
      if (!apply || errors.length > 0) throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
  return { summary, errors };
}

/* ---------- 1:1 check ---------- */

/** Reads every row back from the database and lists what differs from the file. */
export async function verifyImport(db: Db, rows: ImportRow[]): Promise<Mismatch[]> {
  const roomId = db.roomId;
  const places = await db
    .select({
      bedId: housingBeds.id,
      bed: housingBeds.number,
      unit: housingUnits.number,
      floor: housingUnits.floor,
      kind: housingUnits.kind,
      property: housingProperties.name,
      address: housingProperties.address,
      ownership: housingProperties.ownership,
      location: housingLocations.name,
    })
    .from(housingBeds)
    .innerJoin(housingUnits, and(eq(housingUnits.id, housingBeds.unitId), eq(housingUnits.roomId, roomId)))
    .innerJoin(housingProperties, and(eq(housingProperties.id, housingUnits.propertyId), eq(housingProperties.roomId, roomId)))
    .innerJoin(housingLocations, and(eq(housingLocations.id, housingProperties.locationId), eq(housingLocations.roomId, roomId)))
    .where(and(eq(housingBeds.roomId, roomId), isNull(housingBeds.archivedAt)));
  const stays = await db
    .select({
      id: housingStays.id,
      bedId: housingStays.bedId,
      candidateId: housingStays.candidateId,
      firstName: candidates.firstName,
      lastName: candidates.lastName,
      checkIn: housingStays.checkInDate,
      planned: housingStays.plannedCheckOutDate,
    })
    .from(housingStays)
    .innerJoin(candidates, and(eq(candidates.id, housingStays.candidateId), eq(candidates.roomId, roomId)))
    .where(eq(housingStays.roomId, roomId));
  const charges = await db
    .select()
    .from(housingStayCharges)
    .where(eq(housingStayCharges.roomId, roomId));

  const out: Mismatch[] = [];
  for (const row of rows) {
    const place = places.find(
      (p) =>
        key(p.location) === key(row.location) &&
        key(p.property) === key(row.property) &&
        key(p.unit) === key(row.unit) &&
        key(p.bed) === key(row.bed),
    );
    if (!place) {
      out.push({ line: row.line, field: 'bed', file: `${row.property} · ${row.unit} · ${row.bed}`, db: '' });
      continue;
    }
    const same = (field: string, file: string | null, value: string | null) => {
      if (file !== null && key(file) !== key(value ?? '')) out.push({ line: row.line, field, file, db: value ?? '' });
    };
    same('floor', row.floor, place.floor);
    same('kind', row.kind, place.kind);
    same('ownership', row.ownership, place.ownership);
    same('address', row.address, place.address);
    if (row.checkIn === null) continue;

    const stay = stays.find(
      (s) =>
        s.bedId === place.bedId &&
        s.checkIn === row.checkIn &&
        (row.candidateId !== null
          ? s.candidateId === row.candidateId
          : fullName(s) === key(row.candidate ?? '') || key([s.lastName, s.firstName].filter(Boolean).join(' ')) === key(row.candidate ?? '')),
    );
    if (!stay) {
      out.push({ line: row.line, field: 'candidate', file: `${row.candidate ?? row.candidateId} ${row.checkIn}`, db: '' });
      continue;
    }
    same('plannedCheckOut', row.plannedCheckOut, stay.planned);
    if (row.payer !== null) {
      const first = charges.filter((c) => c.stayId === stay.id).sort((a, b) => a.fromDate.localeCompare(b.fromDate))[0];
      same('payer', row.payer, first?.payer ?? null);
      if (row.payer !== 'none') same('monthly', String(row.monthlyMinor ?? 0), first ? String(first.monthlyMinor) : null);
      same('currency', row.currency, first?.currency ?? null);
    }
  }
  return out;
}

/* ---------- labels ---------- */

type HousingMessages = {
  import?: { col?: Record<string, string> };
  ownership?: Record<string, string>;
  kind?: Record<string, string>;
  payer?: Record<string, string>;
};

/** Column names and values as written in any of the app languages. */
export function importAliases(messages: HousingMessages[]): ImportAliases {
  const aliases: ImportAliases = { columns: {}, ownership: {}, kind: {}, payer: {} };
  const fill = <T extends string>(target: Record<string, T>, labels: Record<string, string> | undefined, codes: readonly T[]) => {
    for (const code of codes) if (labels?.[code]) target[key(labels[code])] = code;
  };
  for (const m of messages) {
    fill(aliases.columns, m.import?.col, IMPORT_COLUMNS);
    fill(aliases.ownership, m.ownership, HOUSING_OWNERSHIPS);
    fill(aliases.kind, m.kind, HOUSING_UNIT_KINDS);
    fill(aliases.payer, m.payer, HOUSING_CHARGE_PAYERS);
  }
  return aliases;
}
