import { describe, expect, it } from 'vitest';
import { cutText, distinctByText, foldText } from './text';

describe('foldText', () => {
  it('lowercases, also Cyrillic letters', () => {
    expect(foldText('Ищу РАБОТУ Сварщиком')).toBe('ищу работу сварщиком');
    expect(foldText('Looking FOR a Job')).toBe('looking for a job');
  });

  it('treats ё as е', () => {
    expect(foldText('Ёлка и ещё одна ёлка')).toBe('елка и еще одна елка');
    // the decomposed form: е followed by a combining diaeresis
    expect(foldText('е\u0308лка')).toBe('елка');
  });

  it('keeps the other Cyrillic letters as they are', () => {
    expect(foldText('Район, мой, їжак, ўзор')).toBe('район, мой, їжак, ўзор');
    // a decomposed й is the same letter
    expect(foldText('мои\u0306')).toBe('мой');
  });

  it('drops the diacritics of Latin letters: Romanian is written with and without them', () => {
    expect(foldText('CAUT de LUCRU în Germania, ȘOFER')).toBe('caut de lucru in germania, sofer');
    expect(foldText('Țară, fără, câine')).toBe('tara, fara, caine');
    // the cedilla forms from old keyboards are the same letters
    expect(foldText('şofer, ţară')).toBe('sofer, tara');
    expect(foldText('Schönefeld')).toBe('schonefeld');
  });

  it('turns every run of spaces, tabs and line breaks into one space and trims', () => {
    expect(foldText('  ищу \t работу\r\n\n  в   Берлине \u00a0 ')).toBe('ищу работу в берлине');
  });

  it('unifies look-alike forms of the same character', () => {
    // full-width letters and digits, a ligature
    expect(foldText('ＴＥＬ ０６９')).toBe('tel 069');
    expect(foldText('ﬁrma')).toBe('firma');
  });

  it('does not tell kinds of quotes and dashes apart', () => {
    expect(foldText('«Работа» — “сразу”, ‘да’')).toBe('"работа" - "сразу", \'да\'');
    expect(foldText('2–3 года, 8‑часовой день')).toBe('2-3 года, 8-часовой день');
  });

  it('keeps digits and the rest of punctuation as they are', () => {
    expect(foldText('+373 (69) 555-010, @ion_ceban')).toBe('+373 (69) 555-010, @ion_ceban');
  });

  it('gives an empty string for an empty or blank text', () => {
    expect(foldText('')).toBe('');
    expect(foldText(' \n\t ')).toBe('');
  });

  it('gives the same result when applied twice', () => {
    const once = foldText('  Ёж   ＡＢＣ\nﬁ  «Țară» — мой ');
    expect(foldText(once)).toBe(once);
  });

  it('drops invisible characters, so that a word split by one is still that word', () => {
    // zero-width space, soft hyphen, word joiner, byte order mark, direction mark
    expect(foldText('Живот\u00adных\u200b нель\u2060зя\ufeff\u200e')).toBe('животных нельзя');
    expect(foldText('a \u200b b')).toBe('a b');
  });

  it('drops the emoji variation selector and the frame of a keycap digit', () => {
    expect(foldText('❗\ufe0fБез животных')).toBe('❗без животных');
    expect(foldText('1\ufe0f\u20e3 комната')).toBe('1 комната');
  });
});

describe('cutText', () => {
  it('leaves a text that fits as it is', () => {
    expect(cutText('Диван в Берлине', 15)).toBe('Диван в Берлине');
    expect(cutText('', 10)).toBe('');
    expect(cutText('Диван в Берлине', 15, '…')).toBe('Диван в Берлине');
  });

  it('cuts between words, without the space before the cut', () => {
    expect(cutText('Диван в Берлине', 14)).toBe('Диван в');
    expect(cutText('Диван в Берлине', 8)).toBe('Диван в');
    // the limit falls right after a word: the word stays
    expect(cutText('Диван в Берлине', 7)).toBe('Диван в');
    expect(cutText('Диван\nв Берлине', 6)).toBe('Диван');
  });

  it('adds the tail only when something was cut off, and keeps to the limit with it', () => {
    expect(cutText('Диван в Берлине', 14, '…')).toBe('Диван в…');
    expect(cutText('Диван в Берлине', 8, '…')).toBe('Диван в…');
    expect(cutText('Диван в Берлине', 7, '…')).toBe('Диван…');
  });

  it('cuts inside a word that leaves nothing else to show', () => {
    expect(cutText('а'.repeat(50), 10)).toBe('а'.repeat(10));
    expect(cutText(`и ${'а'.repeat(50)}`, 10)).toBe(`и ${'а'.repeat(8)}`);
    expect(cutText('а'.repeat(50), 10, '…')).toBe(`${'а'.repeat(9)}…`);
  });

  it('never cuts a character in two', () => {
    // one emoji of several code units
    const family = '👨‍👩‍👧';
    expect(cutText(family.repeat(3), family.length + 3)).toBe(family);
    expect(cutText(family.repeat(3), family.length - 1)).toBe('');
    // a letter with a combining mark
    expect(cutText('еееи\u0306', 4)).toBe('еее');
  });
});

describe('distinctByText', () => {
  const textOf = (item: { text: string }) => item.text;

  it('keeps the first of wordings that compare equal, the whole item', () => {
    const first = { text: 'Есть ёлка', n: 1 };
    const result = distinctByText([first, { text: 'есть  елка', n: 2 }], textOf);
    expect(result).toEqual([first]);
    expect(result[0]).toBe(first);
  });

  it('drops empty and blank ones', () => {
    expect(distinctByText(['', 'a', '   ', ' \n\t '], (item) => item)).toEqual(['a']);
  });

  it('keeps the order', () => {
    expect(distinctByText(['c', 'a', 'C', 'b', 'a'], (item) => item)).toEqual(['c', 'a', 'b']);
  });
});
