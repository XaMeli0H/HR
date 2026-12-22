import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { proxy } from './proxy';

const open = (url: string, cookie = '') =>
  proxy(new NextRequest(`http://localhost${url}`, { headers: cookie ? { cookie } : {} }));

describe('language of a password link', () => {
  it('is taken over by a browser that has not chosen one', () => {
    const response = open('/password?token=x&lang=ro');
    expect(response.cookies.get('NEXT_LOCALE')?.value).toBe('ro');
    expect(response.headers.get('x-middleware-request-cookie')).toContain('NEXT_LOCALE=ro');
  });

  it('does not replace the language chosen before', () => {
    expect(open('/password?token=x&lang=ro', 'NEXT_LOCALE=en').cookies.has('NEXT_LOCALE')).toBe(false);
  });

  it('is ignored when unknown or on another page', () => {
    expect(open('/password?token=x&lang=zz').cookies.has('NEXT_LOCALE')).toBe(false);
    expect(open('/login?lang=ro').cookies.has('NEXT_LOCALE')).toBe(false);
  });
});
