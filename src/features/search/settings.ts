import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '@/db';
import { roomSettings } from '@/db/schema';
import { AppError } from '@/lib/action';
import { LIMIT_MAX_USD, LIMIT_MIN_USD } from './const';

const ENABLED_KEY = 'searchEnabled';
const LIMIT_KEY = 'searchMonthlyLimitUsd';
/** The keys of `roomSettings` that hold the settings of the section. */
export const SEARCH_SETTING_KEYS = [ENABLED_KEY, LIMIT_KEY];
const ON = '1';
const OFF = '0';

export type SearchSettings = {
  /** Whether the room has the section at all. Never true without a limit. */
  enabled: boolean;
  /** How much the room may spend on AI in a calendar month, whole dollars; null — never set. */
  monthlyLimitUsd: number | null;
};

function isLimit(value: number): boolean {
  return Number.isInteger(value) && value >= LIMIT_MIN_USD && value <= LIMIT_MAX_USD;
}

/** The stored limit, or null when the stored text is not a limit this program would have saved. */
function readLimit(stored: string | undefined): number | null {
  if (stored === undefined || !/^\d+$/.test(stored)) return null;
  const value = Number(stored);
  return isLimit(value) ? value : null;
}

/** The settings out of the stored rows of one room: the place that decides how a stored text is read. */
export function readSearchSettings(rows: ReadonlyArray<{ key: string; value: string }>): SearchSettings {
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  const monthlyLimitUsd = readLimit(stored.get(LIMIT_KEY));
  return { enabled: stored.get(ENABLED_KEY) === ON && monthlyLimitUsd !== null, monthlyLimitUsd };
}

/** Whether the room has the «Search» section and how much it may spend a month. */
export async function getSearchSettings(db: Db): Promise<SearchSettings> {
  const rows = await db
    .select()
    .from(roomSettings)
    .where(and(eq(roomSettings.roomId, db.roomId), inArray(roomSettings.key, SEARCH_SETTING_KEYS)));
  return readSearchSettings(rows);
}

/**
 * Turns the section on or off for the room and sets its monthly limit. Turning it on
 * needs a limit; a null limit leaves the saved one as it is, so that turning the section
 * off and on again does not lose it.
 */
export async function setSearchSettings(db: Db, input: SearchSettings): Promise<void> {
  const { enabled, monthlyLimitUsd } = input;
  if (monthlyLimitUsd !== null && !isLimit(monthlyLimitUsd)) {
    throw new AppError('search.errors.limitInvalid', 'monthlyLimitUsd');
  }
  if (enabled && monthlyLimitUsd === null) {
    throw new AppError('search.errors.limitRequired', 'monthlyLimitUsd');
  }
  const values = [{ roomId: db.roomId, key: ENABLED_KEY, value: enabled ? ON : OFF }];
  if (monthlyLimitUsd !== null) values.push({ roomId: db.roomId, key: LIMIT_KEY, value: String(monthlyLimitUsd) });
  await db.transaction(async (tx) => {
    for (const row of values) {
      await tx
        .insert(roomSettings)
        .values(row)
        .onConflictDoUpdate({ target: [roomSettings.roomId, roomSettings.key], set: { value: row.value } });
    }
  });
}
