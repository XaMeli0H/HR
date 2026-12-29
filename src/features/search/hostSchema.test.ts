import { describe, expect, it } from 'vitest';
import { parseInput } from '@/lib/action';
import { roomSearchSchema } from './hostSchema';

/** The form of the host's window: an unticked checkbox sends no field at all. */
function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

describe('roomSearchSchema', () => {
  it('reads the room id and the ticked checkbox', () => {
    expect(parseInput(roomSearchSchema, form({ id: '3', enabled: 'on', monthlyLimitUsd: '25' }))).toEqual({
      ok: true,
      data: { id: 3, enabled: true, monthlyLimitUsd: 25 },
    });
  });

  it('counts a missing checkbox as off, and an empty limit as none', () => {
    expect(parseInput(roomSearchSchema, form({ id: '3', monthlyLimitUsd: '' }))).toEqual({
      ok: true,
      data: { id: 3, enabled: false, monthlyLimitUsd: null },
    });
  });

  it('trims the limit', () => {
    const parsed = parseInput(roomSearchSchema, form({ id: '3', monthlyLimitUsd: ' 25 ' }));
    expect(parsed.ok && parsed.data.monthlyLimitUsd).toBe(25);
  });

  it('refuses a limit that is not written in digits', () => {
    for (const bad of ['12.5', 'abc', '-3', '1e3']) {
      expect(parseInput(roomSearchSchema, form({ id: '3', monthlyLimitUsd: bad })), bad).toMatchObject({
        ok: false,
        fieldErrors: { monthlyLimitUsd: 'search.errors.limitInvalid' },
      });
    }
  });

  it('accepts a limit typed with spaces between the digits, plain or non-breaking', () => {
    for (const typed of ['10 000', '10\u00a0000', '10\u202f000']) {
      const parsed = parseInput(roomSearchSchema, form({ id: '3', monthlyLimitUsd: typed }));
      expect(parsed.ok && parsed.data.monthlyLimitUsd, typed).toBe(10_000);
    }
  });

  it('does not drop a comma or a point', () => {
    for (const bad of ['10,5', '10.5', '10 000,5']) {
      expect(parseInput(roomSearchSchema, form({ id: '3', monthlyLimitUsd: bad })), bad).toMatchObject({
        ok: false,
        fieldErrors: { monthlyLimitUsd: 'search.errors.limitInvalid' },
      });
    }
  });
});
