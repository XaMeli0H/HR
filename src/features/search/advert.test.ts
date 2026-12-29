import { describe, expect, it } from 'vitest';
import { isLongAdvert, webUrl } from './advert';

describe('webUrl', () => {
  it('lets web addresses through', () => {
    expect(webUrl('https://example.com/a?b=1')).toBe('https://example.com/a?b=1');
    expect(webUrl('http://example.com/')).toBe('http://example.com/');
    expect(webUrl('HTTPS://example.com/')).toBe('https://example.com/');
  });

  it('gives a full address back, so a link never leads to our own site', () => {
    expect(webUrl('https:/api/x')).toBe('https://api/x');
    expect(webUrl('https://example.com')).toBe('https://example.com/');
  });

  it('keeps Cyrillic and spaces working by encoding them', () => {
    expect(webUrl('https://example.com/работа в Берлине')).toBe(`https://example.com/${encodeURI('работа в Берлине')}`);
    expect(webUrl('https://пример.рф/?q=a b')).toBe('https://xn--e1afmkfd.xn--p1ai/?q=a%20b');
  });

  it('turns down everything else', () => {
    for (const value of ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,x', 'ftp://example.com', 'tel:+373', '/search', 'example.com', 'https://', '', null, undefined]) {
      expect(webUrl(value)).toBeNull();
    }
  });
});

describe('isLongAdvert', () => {
  it('counts characters: more than 600 is long', () => {
    expect(isLongAdvert('a'.repeat(600))).toBe(false);
    expect(isLongAdvert('a'.repeat(601))).toBe(true);
  });

  it('counts lines: more than 8 is long', () => {
    expect(isLongAdvert(Array(8).fill('a').join('\n'))).toBe(false);
    expect(isLongAdvert(Array(9).fill('a').join('\n'))).toBe(true);
    expect(isLongAdvert(Array(9).fill('a').join('\r\n'))).toBe(true);
  });
});
