import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { housingBeds, housingLocations, housingStays } from '@/db/schema';
import { createCandidate } from '@/features/candidates/service';
import { createUser } from '@/features/settings/service';
import { createTestDb } from '@/test/db';
import { withToday } from './clock';
import { importDate, parseCsv, readImport, runImport, verifyImport, type ImportAliases } from './csvImport';
import { housingOverview } from './queries';

const aliases: ImportAliases = {
  columns: { 'объект': 'property', 'локация': 'location', 'комната': 'unit', 'койка': 'bed' },
  ownership: { 'своё': 'own' },
  kind: { 'мужская': 'male' },
  payer: { 'платит работник': 'worker' },
};

let db: Db;
let userId: number;
let ravi: number;

beforeEach(async () => {
  db = await createTestDb();
  userId = (await createUser(db, { login: 'boss', name: 'Boss', password: 'password1' })).id;
  ravi = (await createCandidate(db, { firstName: 'Ravi', lastName: 'Kumar', country: 'IN' }, userId)).id;
  await createCandidate(db, { firstName: 'Anna', lastName: 'Petrova', country: 'UA' }, userId);
});

const FILE = [
  '﻿location;property;address;ownership;unit;floor;kind;bed;candidateId;candidate;checkIn;plannedCheckOut;payer;monthly;currency',
  'Кишинёв;Дом;ул. Мира 1;Своё;1;1;мужская;1;;Ravi Kumar;01.04.2046;2046-09-30;Платит работник;"3000,50";MDL',
  'Кишинёв;Дом;;;1;;;2;;;;;;;',
  'Кишинёв;Дом;;;2;2;female;1;;Petrova Anna;2046-04-10;;employer;4500;',
  'Бельцы;Общежитие;;lease_whole;10;;;A;;;;;;;',
].join('\r\n');

describe('CSV reading', () => {
  it('parses quotes, delimiters and dates', () => {
    expect(parseCsv('a,b\r\n"x, ""y""",2\n\n')).toEqual([
      ['a', 'b'],
      ['x, "y"', '2'],
    ]);
    expect(importDate('1.4.2046')).toBe('2046-04-01');
    expect(importDate('2046-02-30')).toBeUndefined();
  });

  it('reports bad cells with the file line', () => {
    const { rows, errors } = readImport(
      'Локация;Объект;Комната;Койка;checkIn;payer\nК;Д;1;1;31.02.2046;\nК;Д;;2;;кто-то',
      aliases,
    );
    expect(rows).toEqual([]);
    expect(errors).toEqual([
      { line: 2, error: 'housing.import.errors.invalid', field: 'checkIn' },
      { line: 3, error: 'housing.import.errors.required', field: 'unit' },
      { line: 3, error: 'housing.import.errors.invalid', field: 'payer' },
    ]);
    expect(readImport('location;bed\nx;1', aliases).errors[0]).toMatchObject({ error: 'housing.import.errors.columns', field: 'property, unit' });
  });
});

describe('runImport', () => {
  it('previews without writing, applies all, matches the file 1:1 and loads twice the same', async () => {
    const { rows, errors } = readImport(FILE, aliases);
    expect(errors).toEqual([]);
    const expected = { rows: 4, locations: 2, properties: 2, units: 3, beds: 4, stays: 2 };

    const preview = await withToday('2046-04-15', () => runImport(db, rows, userId, false));
    expect(preview).toEqual({ summary: expected, errors: [] });
    expect(await db.select().from(housingLocations).where(eq(housingLocations.roomId, db.roomId))).toEqual([]);

    const applied = await withToday('2046-04-15', () => runImport(db, rows, userId, true));
    expect(applied).toEqual({ summary: expected, errors: [] });
    expect(await verifyImport(db, rows)).toEqual([]);
    const overview = await withToday('2046-04-15', () => housingOverview(db, '2046-04-15', 30));
    expect(overview.total).toMatchObject({ total: 4 });
    const [stay] = await db
      .select()
      .from(housingStays)
      .where(and(eq(housingStays.roomId, db.roomId), eq(housingStays.candidateId, ravi)));
    expect(stay).toMatchObject({ checkInDate: '2046-04-01', plannedCheckOutDate: '2046-09-30' });

    const again = await withToday('2046-04-15', () => runImport(db, rows, userId, true));
    expect(again.summary).toMatchObject({ locations: 0, properties: 0, units: 0, beds: 0, stays: 0 });
    expect(await db.select().from(housingBeds).where(eq(housingBeds.roomId, db.roomId))).toHaveLength(4);
  });

  it('writes nothing when one line fails, and names that line', async () => {
    const bad = `${FILE}\r\nКишинёв;Дом;;;1;;;2;;Ravi Kumar;2046-04-05;;;;\r\nКишинёв;Дом;;;1;;;3;;Nobody Here;2046-04-05;;;;`;
    const { rows } = readImport(bad, aliases);
    const result = await withToday('2046-04-15', () => runImport(db, rows, userId, true));
    expect(result.errors).toEqual([
      { line: 6, error: 'housing.errors.candidateHasStay', field: 'candidateId' },
      { line: 7, error: 'housing.import.errors.candidateNotFound', field: 'candidate' },
    ]);
    expect(await db.select().from(housingBeds).where(eq(housingBeds.roomId, db.roomId))).toEqual([]);
  });
});
