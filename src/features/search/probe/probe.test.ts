import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { splitPasted } from '../paste';
import { foldText } from '../text';
import { decideVerdict, quoteIsPresent } from '../verdict';
import { PROBE_SETS } from './probe';

const dir = path.join(process.cwd(), 'src/features/search/probe');

describe.each(PROBE_SETS)('probe set $name', ({ name, request, adverts }) => {
  const keys = request.conditions.map((condition) => condition.key);

  it('names every condition and every advert once', () => {
    const ids = adverts.map((advert) => advert.id);
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('repeats no text', () => {
    const texts = adverts.map((advert) => foldText(advert.text));
    expect(new Set(texts).size).toBe(texts.length);
  });

  it('answers every condition of a relevant advert and none of the others', () => {
    for (const { id, relevant, answers } of adverts) {
      expect(Object.keys(answers).sort(), id).toEqual(relevant ? [...keys].sort() : []);
    }
  });

  it('rests every "yes" and "no" on words copied from the advert', () => {
    for (const { id, text, answers } of adverts) {
      for (const [key, { answer, quote }] of Object.entries(answers)) {
        const label = `${id} ${key}`;
        if (quote === null) {
          expect(answer, label).toBe('unknown');
          continue;
        }
        expect(answer, label).not.toBe('unknown');
        expect(text, label).toContain(quote);
        expect(quoteIsPresent(quote, [text]), label).toBe(true);
      }
    }
  });

  it('records the verdict the program reaches on the answers', () => {
    const conditions = request.conditions.map(({ kind, text }, id) => ({ id, kind, text }));
    for (const { id, text, answers, verdict } of adverts.filter((advert) => advert.relevant)) {
      const raw = Object.entries(answers).map(([key, given]) => ({ conditionId: keys.indexOf(key), ...given }));
      expect(decideVerdict(conditions, raw, [text], 'yes').verdict, id).toBe(verdict);
    }
  });

  it('rejects whatever the first step has to drop', () => {
    for (const { id, verdict } of adverts.filter((advert) => !advert.relevant)) expect(verdict, id).toBe('no');
  });

  it('holds only the agreed invented phones and no site but example.com', () => {
    for (const { id, text } of adverts) {
      for (const phone of text.match(/\+?\d[\d ().\/-]{6,}\d/g) ?? []) {
        expect(phone, id).toMatch(/^(\+373 60 000 0\d\d|0600000\d\d|\+49 30 23125 0\d\d)$/);
      }
      for (const site of text.match(/[\w-]+(\.[\w-]+)*\.[a-z]{2,}\b/gi) ?? []) expect(site, id).toBe('example.com');
    }
  });

  it('keeps the same adverts in the file for pasting', () => {
    const pasted = splitPasted(readFileSync(path.join(dir, `${name}.txt`), 'utf8'));
    expect(pasted.map((part) => part.text)).toEqual(adverts.map((advert) => advert.text));
    // no part may look like a message of a chat: the file is not to be split as one
    expect(pasted.every((part) => part.author === null)).toBe(true);
  });
});
