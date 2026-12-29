import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { searchItems } from '@/db/schema';
import { createTestDb } from '@/test/db';
import { failure } from './action';
import { forLog } from './forLog';

const PHONE = '069123456';

let logged: MockInstance<typeof console.error>;

beforeEach(() => {
  logged = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  logged.mockRestore();
});

/** Everything that went to the log, printed deeper than the server would. */
const printed = () => inspect(logged.mock.calls, { depth: 10 });

/** A write of an advert that the database really turns down: there is no such source. */
async function failedWrite(): Promise<unknown> {
  const db = await createTestDb();
  const advert = { roomId: db.roomId, sourceId: 404, externalId: 'x', textHash: 'h', receivedAt: 1, expiresAt: 2 };
  return db
    .insert(searchItems)
    .values({ ...advert, text: `Ищу работу, ${PHONE}`, authorName: `Ion ${PHONE}` })
    .then(
      () => expect.unreachable('the write was to fail'),
      (error: unknown) => error,
    );
}

describe('the log of the server', () => {
  it('gets the query and the cause of a failed write, and none of its values', async () => {
    expect(failure(await failedWrite())).toEqual({ ok: false, error: 'common.errors.unknown' });

    expect(logged).toHaveBeenCalledOnce();
    expect(printed()).not.toContain(PHONE);
    expect(printed()).toContain('insert into "searchItems"');
    expect(printed()).toContain('FOREIGN KEY constraint failed');
  });

  it('gets anything else as it is', () => {
    const error = new Error('disk is full', { cause: new Error('ENOSPC') });

    failure(error);

    expect(logged).toHaveBeenCalledExactlyOnceWith(error);
    for (const thrown of [error, 'not an error', undefined]) expect(forLog(thrown)).toBe(thrown);
  });

  it('gets no values either when the query failed in another copy of drizzle', () => {
    const cause = new Error('database is locked');
    const failed = new Error(`Failed query: update "users"\nparams: ${PHONE}`, { cause });

    failure(Object.assign(failed, { query: 'update "users"', params: [PHONE] }));

    expect(logged).toHaveBeenCalledExactlyOnceWith({ query: 'update "users"', cause });
  });
});
