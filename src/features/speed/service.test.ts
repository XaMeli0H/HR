import { beforeEach, describe, expect, it } from 'vitest';
import type { BaseDb } from '@/db';
import { pageTimings } from '@/db/schema';
import { createBaseTestDb } from '@/test/db';
import { KEEP_DAYS, recordTiming, routeOf, speedByRoute } from './service';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 18, 12);
let db: BaseDb;

beforeEach(async () => {
  db = await createBaseTestDb();
});

describe('routeOf', () => {
  it('turns an address into the page pattern', () => {
    expect(routeOf('/candidates/12/history')).toBe('/candidates/[id]/history');
    expect(routeOf('/candidates?q=Ann&page=2')).toBe('/candidates');
    expect(routeOf('/reports?tab=sales&from=2026-01-01')).toBe('/reports?tab=sales');
    expect(routeOf('/')).toBe('/');
    expect(routeOf('/employers/')).toBe('/employers');
  });

  it('refuses what is not a page of the app', () => {
    expect(routeOf('https://example.com/x')).toBeNull();
    expect(routeOf('/api/speed')).toBeNull();
    expect(routeOf('/candidates/<script>')).toBeNull();
    expect(routeOf('/' + 'a'.repeat(200))).toBeNull();
  });
});

describe('recordTiming and speedByRoute', () => {
  it('counts openings per page and way of opening, the slowest first', async () => {
    for (const ms of [100, 200, 300, 400, 5000]) {
      await recordTiming(db, { address: `/candidates/${ms}`, kind: 'nav', ms }, NOW);
    }
    await recordTiming(db, { address: '/candidates/1', kind: 'load', ms: 900 }, NOW);
    await recordTiming(db, { address: '/settings', kind: 'nav', ms: 50 }, NOW - DAY);

    const rows = await speedByRoute(db, 7, NOW);
    expect(rows).toEqual([
      { route: '/candidates/[id]', kind: 'nav', count: 5, median: 300, p90: 5000, max: 5000, lastAt: NOW },
      { route: '/candidates/[id]', kind: 'load', count: 1, median: 900, p90: 900, max: 900, lastAt: NOW },
      { route: '/settings', kind: 'nav', count: 1, median: 50, p90: 50, max: 50, lastAt: NOW - DAY },
    ]);
    // The period counts: yesterday's opening is not in the last hours.
    expect((await speedByRoute(db, 0.5, NOW)).map((r) => r.route)).not.toContain('/settings');
  });

  it('refuses unbelievable times and drops measurements older than the keep period', async () => {
    expect(await recordTiming(db, { address: '/', kind: 'nav', ms: -1 }, NOW)).toBe(false);
    expect(await recordTiming(db, { address: '/', kind: 'nav', ms: 600_000 }, NOW)).toBe(false);
    expect(await recordTiming(db, { address: '/api/x', kind: 'nav', ms: 10 }, NOW)).toBe(false);
    await db.insert(pageTimings).values({ at: NOW - (KEEP_DAYS + 1) * DAY, route: '/old', kind: 'nav', ms: 10 });
    expect(await recordTiming(db, { address: '/', kind: 'load', ms: 10 }, NOW)).toBe(true);
    expect((await db.select().from(pageTimings)).map((r) => r.route)).toEqual(['/']);
  });
});
