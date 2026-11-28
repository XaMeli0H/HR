import { describe, expect, it } from 'vitest';
import { onVercel, roomName } from './hosting';

describe('onVercel', () => {
  it('is true in a Vercel build or function, not on a computer with pulled variables', () => {
    expect(onVercel({})).toBe(false);
    expect(onVercel({ VERCEL: '1' })).toBe(true);
    expect(onVercel({ VERCEL: '1', VERCEL_ENV: 'production' })).toBe(true);
    expect(onVercel({ VERCEL: '1', VERCEL_ENV: 'preview' })).toBe(true);
    expect(onVercel({ VERCEL: '1', VERCEL_ENV: 'development' })).toBe(false);
  });
});

describe('roomName', () => {
  it('is HR_ROOM_NAME as plain short text, or nothing', () => {
    expect(roomName({})).toBeUndefined();
    expect(roomName({ HR_ROOM_NAME: '   ' })).toBeUndefined();
    expect(roomName({ HR_ROOM_NAME: ' Демо ' })).toBe('Демо');
    expect(roomName({ HR_ROOM_NAME: 'Чистая (рабочая)' })).toBe('Чистая (рабочая)');
    expect(roomName({ HR_ROOM_NAME: '<b>Demo</b>\u202e\n' })).toBe('b Demo b');
    expect(roomName({ HR_ROOM_NAME: 'Демо — показ' })).toBe('Демо показ');
    expect(roomName({ HR_ROOM_NAME: `${'x'.repeat(39)} y` })).toBe('x'.repeat(39));
    expect(roomName({ HR_ROOM_NAME: 'x'.repeat(100) })).toHaveLength(40);
  });
});
