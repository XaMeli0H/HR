import { describe, expect, it } from 'vitest';
import { createTestDb } from '@/test/db';
import { bestTime } from '@/test/speed';
import { MAX_TEXT_LENGTH } from './const';
import { ingestPasted } from './ingest';
import { splitPasted } from './paste';
import { PASTE_TEXT_MAX } from './pasteSchema';
import {
  countAdverts,
  difference,
  draftKey,
  EMPTY_DRAFT,
  insertSeparator,
  isFull,
  isSlowToType,
  pasteBeside,
  pasteOutcome,
  readDraft,
  storedDraft,
  willSort,
} from './pasteView';

/** Inserts at the `|` of the text and draws the cursor back into the result. */
function drawn(marked: string): string {
  const { text, caret } = insertSeparator(marked.replace('|', ''), marked.indexOf('|'));
  return `${text.slice(0, caret)}|${text.slice(caret)}`;
}

describe('insertSeparator', () => {
  it('puts the separator on a line of its own and the cursor on the line after it', () => {
    expect(drawn('|')).toBe('---\n|');
    expect(drawn('один |два')).toBe('один \n---\n|два');
    expect(drawn('один|\nдва')).toBe('один\n---\n|два');
    expect(drawn('один\n|\nдва')).toBe('один\n---\n|два');
    // The cursor at the very start: in front of the whole text the line would part nothing.
    expect(drawn('|один')).toBe('один\n---\n|');
    expect(drawn('один\u2028---\u2028два|')).toBe('один\u2028---\u2028два\n---\n|');
    expect(drawn('один|')).toBe('один\n---\n|');
    expect(drawn('один\n|')).toBe('один\n---\n|');
  });

  it('makes no empty advert when pressed twice', () => {
    const first = insertSeparator('одиндва', 4);
    const second = insertSeparator(first.text, first.caret);
    expect(splitPasted(second.text).map((part) => part.text)).toEqual(['один', 'два']);

    const atEnd = insertSeparator('один', 4);
    expect(splitPasted(insertSeparator(atEnd.text, atEnd.caret).text).map((part) => part.text)).toEqual(['один']);
  });

  it('does not double the separator the text already ends with', () => {
    expect(drawn('один\n---\n|')).toBe('один\n---\n|');
    expect(drawn('один\n---|')).toBe('один\n---\n|');
    expect(drawn('один\n---|\n')).toBe('один\n---\n|');
    expect(drawn('один\n——\n\n|')).toBe('один\n——\n\n|');
  });

  it('leaves an empty line in front of the separator that already follows', () => {
    for (const marked of ['один|\n---\nдва', 'один\n|---\nдва', 'один|\n\n---\nдва']) {
      const { text, caret } = insertSeparator(marked.replace('|', ''), marked.indexOf('|'));
      expect(`${text.slice(0, caret)}|${text.slice(caret)}`, marked).toBe('один\n---\n|\n---\nдва');
      const pasted = `${text.slice(0, caret)}три${text.slice(caret)}`;
      expect(splitPasted(pasted).map((part) => part.text), marked).toEqual(['один', 'три', 'два']);
    }
  });

  it('puts the separator behind a copied chat', () => {
    const chat = '[29.12.2026 06:35] Мария: Ищем повара';
    expect(drawn(`${chat}|`)).toBe(`${chat}\n---\n|`);
    expect(drawn(`${chat}\n---\n|`)).toBe(`${chat}\n---\n|`);
    expect(drawn('Мария, [29.12.2026 06:35]|')).toBe('Мария, [29.12.2026 06:35]\n---\n|');
    expect(drawn('[29.12.2026 06:35] Мария:|')).toBe('[29.12.2026 06:35] Мария:\n---\n|');
  });

  it('puts the separator behind a chat that ends with a drawn line: it parts nothing there', () => {
    const chat = '[29.12.2026 06:35] Мария: Ищем повара\n————————';
    expect(drawn(`${chat}|`)).toBe(`${chat}\n---\n|`);
    expect(drawn(`${chat}\n|`)).toBe(`${chat}\n---\n|`);
    // An ordinary advert is parted by such a line already.
    expect(drawn('один\n————————|')).toBe('один\n————————\n|');
    expect(drawn('один\n————————\n|')).toBe('один\n————————\n|');
  });

  it('takes only a whole separator line for one', () => {
    expect(drawn('цена ---|')).toBe('цена ---\n---\n|');
    expect(drawn('один\n\u200B|')).toBe('один\n\u200B\n---\n|');
  });
});

const COOK = 'Ищу работу поваром, опыт пять лет, готова к сменам.';
const DRIVER = 'Водитель категории C, стаж десять лет, свободен с января.';
const FLAT = 'Сдаётся светлая квартира в центре города, две комнаты.';
const SELLER = 'Требуется продавец в магазин у вокзала, график два через два.';

describe('pasteBeside', () => {
  const CHAT = `[29.12.2026 07:16] Мария: ${COOK}\n[29.12.2026 07:18] Ион: ${DRIVER}`;
  const WEB_CHAT = `Ана, [29.12.2026 08:00]\n${FLAT}\n\nПётр, [29.12.2026 08:05]\n${SELLER}`;

  /** Pastes at the `|` of the text, or over what stands between two of them, and draws the cursor into the result. */
  function beside(marked: string, added: string): string | null {
    const [before, ...others] = marked.split('|');
    const after = others.pop() ?? '';
    const over = others.join('');
    const result = pasteBeside(before + over + after, before.length, before.length + over.length, added);
    return result && `${result.text.slice(0, result.caret)}|${result.text.slice(result.caret)}`;
  }

  /** The adverts of portions pasted one right behind the other. */
  function inARow(...portions: string[]) {
    let text = '';
    for (const portion of portions) {
      text = pasteBeside(text, text.length, text.length, portion)?.text ?? text + portion;
    }
    return splitPasted(text);
  }

  it('parts a chat from the text around it', () => {
    for (const chat of [CHAT, WEB_CHAT]) {
      expect(beside(`${SELLER}|`, chat)).toBe(`${SELLER}\n---\n${chat}|`);
      expect(beside(`${SELLER}\n|`, chat)).toBe(`${SELLER}\n---\n${chat}|`);
      expect(beside(`|${SELLER}`, chat)).toBe(`${chat}|\n---\n${SELLER}`);
      expect(beside(`|\n${SELLER}`, chat)).toBe(`${chat}|\n---\n${SELLER}`);
      expect(beside('один|два', chat)).toBe(`один\n---\n${chat}|\n---\nдва`);
      expect(beside(`${CHAT}|`, chat)).toBe(`${CHAT}\n---\n${chat}|`);
    }
    // With a line break of its own at the end.
    expect(beside(`|${SELLER}`, `${CHAT}\n`)).toBe(`${CHAT}\n|---\n${SELLER}`);
  });

  it('looks only at the piece the cursor stands in', () => {
    expect(beside(`${SELLER}\n---\n|\n---\n${FLAT}`, CHAT)).toBeNull();
    expect(beside(`${SELLER}\n---\n${FLAT}|\n---\n${SELLER}`, CHAT)).toBe(
      `${SELLER}\n---\n${FLAT}\n---\n${CHAT}|\n---\n${SELLER}`,
    );
  });

  it('keeps a separator the cursor touches a line of its own', () => {
    for (const added of [CHAT, SELLER, '069 123 456']) {
      expect(beside(`${FLAT}\n---|`, added)).toBe(`${FLAT}\n---\n${added}|`);
      expect(beside(`|---\n${FLAT}`, added)).toBe(`${added}|\n---\n${FLAT}`);
    }
    expect(beside(`${FLAT}\n---|\n${COOK}`, '069 123 456')).toBe(`${FLAT}\n---\n069 123 456|\n${COOK}`);
    expect(beside(`${FLAT}\n|---\n${COOK}`, '069 123 456')).toBe(`${FLAT}\n069 123 456|\n---\n${COOK}`);
  });

  it('parts an advert from the chat in front of it', () => {
    for (const chat of [CHAT, WEB_CHAT]) {
      expect(beside(`${chat}|`, SELLER)).toBe(`${chat}\n---\n${SELLER}|`);
      expect(beside(`${chat}\n\n|`, SELLER)).toBe(`${chat}\n\n---\n${SELLER}|`);
      expect(beside(`${chat}|\n---\n${FLAT}`, SELLER)).toBe(`${chat}\n---\n${SELLER}|\n---\n${FLAT}`);
    }
  });

  it('parts an advert from a chat with a line drawn inside its last message', () => {
    const pram = 'Продаю детскую коляску, почти новая, тел. 078333333';
    const chat = `${CHAT}\n————————\nТел. 069111111`;
    expect(beside(`${chat}|`, pram)).toBe(`${chat}\n---\n${pram}|`);
    expect(inARow(chat, pram)).toEqual([
      { author: 'Мария', text: COOK },
      { author: 'Ион', text: `${DRIVER}\nТел. 069111111` },
      { author: null, text: pram },
    ]);
    const webChat = `${WEB_CHAT}\n————————\nТел. 069111111`;
    expect(beside(`${webChat}|`, pram)).toBe(`${webChat}\n---\n${pram}|`);
    // The phone is of the same message.
    expect(beside(`${CHAT}\n————————\n|`, '069 111 111')).toBeNull();
  });

  it('knows a chat by the chat above it, as the splitting does', () => {
    // By itself such a piece is one advert.
    const middle = `${FLAT}\n[29.12.2026 07:20] Ион: ${DRIVER}`;
    expect(beside(`${middle}|`, SELLER)).toBeNull();
    expect(beside(`${CHAT}\n---\n${middle}|`, SELLER)).toBe(`${CHAT}\n---\n${middle}\n---\n${SELLER}|`);
    // And when it is pasted below a chat.
    expect(beside(`${SELLER}\n|`, middle)).toBeNull();
    expect(beside(`${CHAT}\n|`, middle)).toBe(`${CHAT}\n---\n${middle}|`);
  });

  it('puts a separator next to a drawn line: a chat goes on across it', () => {
    expect(beside(`|\n-----\n${SELLER}`, CHAT)).toBe(`${CHAT}|\n---\n-----\n${SELLER}`);
    expect(beside(`${SELLER}\n-----\n|`, CHAT)).toBeNull();
  });

  it('keeps a drawn line the cursor touches a line of its own', () => {
    expect(beside(`${FLAT}\n————————|`, SELLER)).toBe(`${FLAT}\n————————\n${SELLER}|`);
    expect(beside(`|————————\n${FLAT}`, SELLER)).toBe(`${SELLER}|\n————————\n${FLAT}`);
    expect(beside(`${CHAT}\n————————|`, '069 111 111')).toBe(`${CHAT}\n————————\n069 111 111|`);
    expect(beside(`${CHAT}\n————————|`, SELLER)).toBe(`${CHAT}\n————————\n---\n${SELLER}|`);
  });

  it('does not let a text swallow the message right behind the cursor', () => {
    const [cook, driver] = CHAT.split('\n');
    const middle = insertSeparator(CHAT, cook.length);
    const { text } = pasteBeside(middle.text, middle.caret, middle.caret, FLAT)!;
    expect(text).toBe(`${cook}\n---\n${FLAT}\n---\n${driver}`);
    expect(splitPasted(text)).toEqual([
      { author: 'Мария', text: COOK },
      { author: null, text: FLAT },
      { author: 'Ион', text: DRIVER },
    ]);
    // A phone of the first message goes on belonging to it.
    expect(beside(`${cook}\n|${driver}`, '069 123 456')).toBe(`${cook}\n069 123 456|\n---\n${driver}`);
    expect(beside(`|${WEB_CHAT}`, SELLER)).toBe(`${SELLER}|\n---\n${WEB_CHAT}`);
  });

  it('writes the line breaks of the field, and replaces what is selected', () => {
    expect(beside(`${SELLER}|`, CHAT.replaceAll('\n', '\r\n'))).toBe(`${SELLER}\n---\n${CHAT}|`);
    expect(beside('один |лишнее| два', CHAT)).toBe(`один \n---\n${CHAT}|\n---\n два`);
    expect(beside(`|${SELLER}|`, CHAT)).toBeNull();
  });

  it('leaves to the browser what needs no separator', () => {
    for (const marked of ['|', '  \n|', `${SELLER}\n---\n|`, `|\n---\n${SELLER}`]) {
      expect(beside(marked, CHAT), marked).toBeNull();
      expect(beside(marked, SELLER), marked).toBeNull();
    }
    expect(beside(`${SELLER}|`, FLAT)).toBeNull();
    expect(beside(`${SELLER}|\n${COOK}`, FLAT)).toBeNull();
    // The end of the last message: a phone, or a part of it.
    expect(beside(`${CHAT}|`, ' Тел. 069123456')).toBeNull();
    expect(beside(`${CHAT}|`, '[ Файл : Резюме_Петров_Пётр_2026.pdf ]')).toBeNull();
    // Inside a message.
    expect(beside(CHAT.replace('опыт', '|опыт'), SELLER)).toBeNull();
    // More than the field takes.
    expect(beside(`${SELLER}|`, CHAT + 'а'.repeat(PASTE_TEXT_MAX - CHAT.length))).toBeNull();
  });

  it('keeps the phone of one portion and the name in the next one apart', () => {
    const first = `Мария, [29.12.2026 07:16]\n${COOK}\n\nИон, [29.12.2026 07:18]\n${DRIVER}\nТел. 069123456`;
    expect(inARow(first, WEB_CHAT)).toEqual([
      { author: 'Мария', text: COOK },
      { author: 'Ион', text: `${DRIVER}\nТел. 069123456` },
      { author: 'Ана', text: FLAT },
      { author: 'Пётр', text: SELLER },
    ]);
    // One message each, the second with its writer on a line of their own.
    const [maria, ion] = first.split('\n\n');
    expect(inARow(ion, maria).map(({ text }) => text)).toEqual([ion, maria]);
    expect(
      inARow(`[29.12.2026 07:16] Мария: ${COOK} Тел. 069111111`, `[29.12.2026 07:18] Ион: ${DRIVER} Тел. 069222222`),
    ).toEqual([
      { author: 'Мария', text: `${COOK} Тел. 069111111` },
      { author: 'Ион', text: `${DRIVER} Тел. 069222222` },
    ]);
  });

  it('keeps a message copied without a writer apart from the chat pasted right behind it', () => {
    expect(inARow(DRIVER, WEB_CHAT)).toEqual([
      { author: null, text: DRIVER },
      { author: 'Ана', text: FLAT },
      { author: 'Пётр', text: SELLER },
    ]);
    expect(inARow(SELLER, CHAT, FLAT)).toEqual([
      { author: null, text: SELLER },
      { author: 'Мария', text: COOK },
      { author: 'Ион', text: DRIVER },
      { author: null, text: FLAT },
    ]);
  });
});

describe('difference', () => {
  it('finds what has to be typed over to make the new text of the old', () => {
    expect(difference('один два', 'один\n---\nдва')).toEqual({ start: 4, end: 5, typed: '\n---\n' });
    expect(difference('один', 'один\n---\n')).toEqual({ start: 4, end: 4, typed: '\n---\n' });
    expect(difference('', 'один')).toEqual({ start: 0, end: 0, typed: 'один' });
    expect(difference('аа', 'ааа')).toEqual({ start: 2, end: 2, typed: 'а' });
    expect(difference('ааа', 'аа')).toEqual({ start: 2, end: 3, typed: '' });
    expect(difference('один', 'один')).toEqual({ start: 4, end: 4, typed: '' });
  });

  it('does not take an emoji apart', () => {
    // Alike in the first half, then in the second.
    expect(difference('а😀б', 'а😁б')).toEqual({ start: 1, end: 3, typed: '😁' });
    expect(difference('а😀б', 'а🈀б')).toEqual({ start: 1, end: 3, typed: '🈀' });
  });
});

describe('isSlowToType', () => {
  const lines = (count: number) => 'строка\n'.repeat(count);

  it('counts both what is typed and how much the field holds already', () => {
    expect(isSlowToType(lines(4000), lines(100))).toBe(false);
    expect(isSlowToType(lines(5000), lines(100))).toBe(true);
    expect(isSlowToType('', lines(700))).toBe(false);
    expect(isSlowToType('', lines(1000))).toBe(true);
  });

  it('lets a separator and an erasure through in a long field', () => {
    expect(isSlowToType(lines(5000), '\n---\n')).toBe(false);
    expect(isSlowToType(lines(5000), '')).toBe(false);
  });
});

describe('countAdverts', () => {
  const long = 'а'.repeat(MAX_TEXT_LENGTH + 1);
  const exact = 'б'.repeat(MAX_TEXT_LENGTH);
  // Longer than the limit as pasted, short once cleaned: by wide gaps and by unseen signs.
  const spaced = `Сдаётся квартира${' '.repeat(MAX_TEXT_LENGTH)}в центре города`;
  const hidden = `Ищем повара в ресторан${'\u200B'.repeat(MAX_TEXT_LENGTH)} на полный день`;

  it('counts the adverts and those that will be cut, as the service cuts them', async () => {
    const text = [long, exact, spaced, hidden, `в${long}`].join('\n---\n');
    const result = await ingestPasted(await createTestDb(), { text }, Date.UTC(2026, 0, 15));
    expect(result).toMatchObject({ added: 5, cut: 2 });
    expect(countAdverts(text)).toEqual({ count: 5, tooLong: result.cut, byChat: false });
  });

  it('counts the messages of a copied chat as the service takes them', async () => {
    const chat = [
      'Сдаётся квартира у вокзала, две комнаты',
      '[29.12.2026 06:35] Мария: Ищем повара в ресторан на полный день',
      '[29.12.2026 06:36] Мария: 069 123 456',
      '[29.12.2026 06:37] Пётр: [ Фото ]',
      'Ион, [29.12.2026 06:38]',
      long,
      '---',
      'Нужен водитель с категорией C, рейсы по Молдове',
    ].join('\n');
    const result = await ingestPasted(await createTestDb(), { text: chat }, Date.UTC(2026, 0, 15));
    expect(countAdverts(chat)).toEqual({ count: 5, tooLong: 1, byChat: true });
    expect(result).toMatchObject({ received: 5, added: 4, dropped: 1, cut: 1 });
  });

  it('counts a message with unclear phones once, whatever lines are left in it', async () => {
    const [cook, room, driver] = [
      'Ищем повара в ресторан на полный день',
      'Сдаётся комната у вокзала, две кровати',
      'Нужен водитель с категорией C, рейсы по Молдове',
    ];
    const collection = ['Тел. 069111111', cook, 'Тел. 079222222', room].join('\n————————\n');
    for (const chat of [
      `[29.12.2026 06:35] Ана: ${collection}\n[29.12.2026 06:36] Пётр: ${driver}`,
      `Ана, [29.12.2026 06:35]\n${collection}\n\nПётр, [29.12.2026 06:36]\n${driver}`,
    ]) {
      const result = await ingestPasted(await createTestDb(), { text: chat }, Date.UTC(2026, 0, 15));
      expect(result).toMatchObject({ received: 2, added: 2 });
      expect(countAdverts(chat)).toEqual({ count: result.received, tooLong: 0, byChat: true });
    }
  });

  const filled = (line: (i: number) => string) => {
    const lines: string[] = [];
    for (let length = 0; length < PASTE_TEXT_MAX; length += lines[lines.length - 1].length + 1) {
      lines.push(line(lines.length));
    }
    return lines.join('\n').slice(0, PASTE_TEXT_MAX);
  };
  // Where two messages of one person may be one advert, contacts are looked for in both.
  const sent = (text: (i: number) => string) =>
    filled((i) => `[29.12.2026 06:35] ${i % 50 === 0 ? 'Пётр' : 'Мария'}: ${text(i)}`);
  const samples: Record<string, () => string> = {
    'without contacts': () => sent((i) => `Сдаю комнату у вокзала, этаж ${i % 9}, тихо, светло`),
    'with a phone in every message': () => sent((i) => `Сдаю комнату у вокзала, тел. 0691${10_000 + i}`),
    'with a phone in half of them': () =>
      sent((i) => `Сдаю комнату у вокзала${i % 2 ? '' : `, тел. 0691${10_000 + i}`}`),
    'numbers which are no phones': () => sent((i) => `Смены 5/2 1500-2000, 12 000 - 15 000, 8.00-17.00, ${i}`),
    'long messages': () => sent((i) => `Сдаю комнату у вокзала, ${'тихо, светло, '.repeat(200)}этаж ${i}`),
    'two short lines at a time': () => sent((i) => (i % 2 ? 'этаж 2' : '1 2 3 4 5 6 7 8')),
    'one advert': () => filled((i) => `Сдаю комнату у вокзала, тел. 0691${10_000 + i}`),
    'a line drawn in every message': () => sent((i) => `Сдаю комнату у вокзала\n————————\nТел. 0691${10_000 + i}`),
    'phones above the adverts of a message': () => sent((i) =>
      [`Тел. 0691${10_000 + i}`, 'Сдаю комнату', `Тел. 0791${10_000 + i}`, 'Ищу повара'].join('\n————————\n'),
    ),
    'a separator behind every message': () => sent((i) => `Сдаю комнату у вокзала, тел. 0691${10_000 + i}\n---`),
    'a channel': () => filled((i) => `[29.12.2026 06:35] Канал: Сдаю комнату у вокзала, тел. 0691${10_000 + i}`),
    'one message with a line under every word': () => `[29.12.2026 06:35] Мария: ${filled(() => 'комната\n-----')}`,
    'names and drawn lines alone': () => filled((i) => (i % 2 ? '————————' : 'Мария, [29.12.2026 06:35]')),
  };

  it.each(Object.entries(samples))('counts the largest paste fast, whatever is in it: %s', (_, build) => {
    const text = build();
    expect(bestTime(() => countAdverts(text))).toBeLessThan(500);
  });

  it('counts an advert with its phone under a drawn line once', () => {
    const text = 'Ищу работу сварщиком, опыт 10 лет, Германия\n————————————\nТел. 069 111 111';
    expect(countAdverts(text)).toEqual({ count: 1, tooLong: 0, byChat: false });
  });

  it('counts nothing in an empty text', () => {
    expect(countAdverts('')).toEqual({ count: 0, tooLong: 0, byChat: false });
  });
});

describe('isFull', () => {
  it('counts one sign short of the limit as full: an emoji does not fit into the last place', () => {
    expect(isFull('а'.repeat(PASTE_TEXT_MAX - 2))).toBe(false);
    expect(isFull('а'.repeat(PASTE_TEXT_MAX - 1))).toBe(true);
    expect(isFull('а'.repeat(PASTE_TEXT_MAX))).toBe(true);
  });
});

describe('draft', () => {
  const draft = { text: 'объявление', sourceTitle: 'Группа', sourceUrl: 'https://t.me/g', authorName: 'Ион' };

  it('is kept apart for every room and person', () => {
    const keys = [draftKey(1, 2), draftKey(2, 1), draftKey(1, 1)];
    expect(new Set(keys).size).toBe(3);
  });

  it('is read back as it was stored', () => {
    expect(readDraft(storedDraft(draft))).toEqual(draft);
    expect(readDraft(storedDraft({ ...EMPTY_DRAFT, authorName: 'Ион' }))).toEqual({ ...EMPTY_DRAFT, authorName: 'Ион' });
  });

  it('is not stored when every field is empty', () => {
    expect(storedDraft(EMPTY_DRAFT)).toBeNull();
  });

  it('is empty when nothing or nonsense is stored', () => {
    for (const stored of [null, '', '{"text":', 'null', '5', '"text"', '[]']) {
      expect(readDraft(stored), String(stored)).toEqual(EMPTY_DRAFT);
    }
  });

  it('takes only its own fields, and only strings', () => {
    const stored = JSON.stringify({ text: 5, sourceTitle: null, sourceUrl: ['x'], authorName: 'Ион', other: 'x' });
    expect(readDraft(stored)).toStrictEqual({ ...EMPTY_DRAFT, authorName: 'Ион' });
  });

  it('gives no more text than the field takes', () => {
    const stored = JSON.stringify({ text: 'а '.repeat(PASTE_TEXT_MAX) });
    const { text } = readDraft(stored);
    expect(text.length).toBeLessThanOrEqual(PASTE_TEXT_MAX);
    expect(text.length).toBeGreaterThan(PASTE_TEXT_MAX - 3);
  });
});

describe('pasteOutcome', () => {
  const nothing = { added: 0, repeats: 0, rescreened: 0, dropped: 0, similar: 0, cut: 0 };
  const keys = (result: Parameters<typeof pasteOutcome>[0]) => pasteOutcome(result).map((line) => line.key);

  it('leaves out what is zero', () => {
    expect(pasteOutcome({ ...nothing, added: 2 })).toEqual([{ key: 'added', count: 2 }]);
  });

  it('says first that nothing new came', () => {
    expect(pasteOutcome({ ...nothing, repeats: 3, dropped: 1 })).toEqual([
      { key: 'none', count: 0 },
      { key: 'repeats', count: 3 },
      { key: 'dropped', count: 1 },
    ]);
  });

  it('keeps one order', () => {
    const result = { added: 5, repeats: 4, rescreened: 0, dropped: 3, similar: 2, cut: 1 };
    expect(pasteOutcome(result).map((line) => line.key)).toEqual(['added', 'repeats', 'dropped', 'similar', 'cut']);
  });

  it('says that nothing came at all', () => {
    expect(pasteOutcome(nothing)).toEqual([{ key: 'none', count: 0 }]);
  });

  it('does not say a bare «nothing new» when some of the repeats are about to be sorted', () => {
    expect(pasteOutcome({ ...nothing, repeats: 3, rescreened: 2 })).toEqual([
      { key: 'onlyRescreened', count: 0 },
      { key: 'repeats', count: 3 },
      { key: 'rescreened', count: 2 },
    ]);
  });

  it('tells how many of the repeats will be sorted right below them', () => {
    expect(pasteOutcome({ ...nothing, added: 4, repeats: 3, rescreened: 2 })).toEqual([
      { key: 'added', count: 4 },
      { key: 'repeats', count: 3 },
      { key: 'rescreened', count: 2 },
    ]);
    const rest = ['repeats', 'rescreened', 'dropped', 'similar', 'cut'];
    const all = { added: 6, repeats: 5, rescreened: 4, dropped: 3, similar: 2, cut: 1 };
    expect(keys(all)).toEqual(['added', ...rest]);
    expect(keys({ ...all, added: 0 })).toEqual(['onlyRescreened', ...rest]);
    expect(keys({ ...all, added: 0, rescreened: 0 })).toEqual(['none', 'repeats', 'dropped', 'similar', 'cut']);
  });
});

describe('willSort', () => {
  it('is true when a new advert or an earlier one waits for the program', () => {
    expect(willSort({ added: 1, rescreened: 0 })).toBe(true);
    expect(willSort({ added: 0, rescreened: 1 })).toBe(true);
    expect(willSort({ added: 1, rescreened: 1 })).toBe(true);
    expect(willSort({ added: 0, rescreened: 0 })).toBe(false);
  });
});
