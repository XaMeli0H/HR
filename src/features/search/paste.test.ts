import { describe, expect, it } from 'vitest';
import { SEPARATOR, splitPasted } from './paste';
import { PASTE_TEXT_MAX } from './pasteSchema';

describe('splitPasted', () => {
  it('splits at lines of three or more hyphens or dashes', () => {
    expect(splitPasted('один\n---\nдва\r\n — — — \r\nтри\n–––––\nчетыре\n-–—\nпять')).toEqual([
      'один',
      'два',
      'три',
      'четыре',
      'пять',
    ]);
  });

  it('does not split at two dashes or at dashes inside a line', () => {
    expect(splitPasted('один\n--\nдва --- три\n- - \nконец')).toEqual(['один\n--\nдва --- три\n- - \nконец']);
  });

  it('counts a long dash for the two hyphens a phone made it of', () => {
    expect(splitPasted('один\n—-\nдва\n——\nтри')).toEqual(['один', 'два', 'три']);
    expect(splitPasted('один\n—\nдва\n–-\nтри')).toEqual(['один\n—\nдва\n–-\nтри']);
  });

  it('knows every kind of line break, and joins the lines of a piece with the usual one', () => {
    for (const lineBreak of ['\r\n', '\n', '\r', '\u2028', '\u2029', '\u000B', '\u000C', '\u0085']) {
      const pasted = ['один', 'раз', '---', 'два'].join(lineBreak);
      expect(splitPasted(pasted), JSON.stringify(lineBreak)).toEqual(['один\nраз', 'два']);
    }
  });

  it('splits the largest paste fast, whatever is in it', () => {
    for (const part of ['\r', '\n', '\u2028', ' ', '\t\r', '-', '—', '- ', '- x', '---\n']) {
      const started = performance.now();
      splitPasted(part.repeat(PASTE_TEXT_MAX / part.length));
      expect(performance.now() - started, JSON.stringify(part)).toBeLessThan(500);
    }
  });

  it('drops empty pieces', () => {
    expect(splitPasted('---\n  один  \n---\n\n---\n')).toEqual(['один']);
    expect(splitPasted('  \n ')).toEqual([]);
  });

  it('splits at a separator with an unseen sign inside', () => {
    expect(splitPasted('один\n-\u200B--\nдва\n\u202E---\u2069\nтри\n—\u0007—\nчетыре')).toEqual([
      'один',
      'два',
      'три',
      'четыре',
    ]);
  });

  it('splits at the separator the screen offers', () => {
    expect(splitPasted(`один\n${SEPARATOR}\nдва`)).toEqual(['один', 'два']);
  });
});
