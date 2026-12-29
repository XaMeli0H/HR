import { describe, expect, it, vi } from 'vitest';
import { bestTime } from '@/test/speed';
import {
  cutText,
  distinctByText,
  foldText,
  isMark,
  tidyText,
  visibleText,
  withoutMarks,
  writtenLength,
} from './text';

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

  it('asks for the segmenter only when it cuts: the file loads where a browser has none', async () => {
    vi.resetModules();
    vi.stubGlobal('Intl', { Segmenter: undefined });
    try {
      const fresh = await import('./text');
      expect(fresh.cutText('Диван', 10)).toBe('Диван');
    } finally {
      vi.unstubAllGlobals();
    }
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

describe('visibleText', () => {
  const MAN = '\u{1F468}';
  const WOMAN = '\u{1F469}';

  it('takes out what a person does not see', () => {
    const hidden = [
      '\u00AD', '\u034F', '\u061C', '\u115F', '\u180E', '\u200B', '\u200C', '\u200D', '\u200E', '\u202A', '\u202E',
      '\u2060', '\u2066', '\u2069', '\u3164', '\uFE00', '\uFE0F', '\uFEFF', '\uFFA0', '\u{E0041}', '\u{E0100}',
      '\u0000', '\u0007', '\u001B', '\u007F', '\uD800', '\uDC00',
    ];
    for (const sign of hidden) {
      expect(visibleText(`а${sign}б${sign}`), sign.codePointAt(0)?.toString(16)).toBe('аб');
    }
  });

  it('turns the line breaks of other programs into the usual one', () => {
    expect(visibleText('а\u000Bб\u000Cв\u0085г')).toBe('а\nб\nв\nг');
  });

  it('turns the blank sign of Braille into a space', () => {
    expect(visibleText('а\u2800б')).toBe('а б');
  });

  it('keeps tabs, line breaks and whole characters of two code units', () => {
    const text = 'а\tб\r\nв\u2028г 😀 𝔸';
    expect(visibleText(text)).toBe(text);
  });

  it('keeps the marks that make an emoji or a keycap', () => {
    for (const sign of [
      '\u2764\uFE0F',
      '1\uFE0F\u20E3',
      '#\uFE0F\u20E3',
      `${MAN}\u200D${WOMAN}\u200D\u{1F467}`,
      '\u{1F3F3}\uFE0F\u200D\u{1F308}',
      '\u{1F469}\u{1F3FD}\u200D\u{1F4BB}',
      '\u{1F468}\u200D\u2695\uFE0F',
    ]) {
      expect(visibleText(sign), JSON.stringify(sign)).toBe(sign);
    }
  });

  it('keeps one mark of several', () => {
    expect(visibleText('\u2764\uFE0F\uFE0F\uFE0F')).toBe('\u2764\uFE0F');
    expect(visibleText(`${MAN}\u200D\u200D\u200B\u200D${WOMAN}`)).toBe(`${MAN}\u200D${WOMAN}`);
    expect(visibleText('1\uFE0F\uFE0F\u20E3')).toBe('1\uFE0F\u20E3');
  });

  it('takes the marks out where they make nothing', () => {
    expect(visibleText('1\uFE0F а\uFE0F\u20E3')).toBe('1 а\u20E3');
    expect(visibleText(`${MAN}\u200Dа а\u200D${WOMAN} ${MAN}\u200D ${WOMAN}`)).toBe(`${MAN}а а${WOMAN} ${MAN} ${WOMAN}`);
    expect(visibleText('\u0646\u200C\u0647\u200D\u0647')).toBe('\u0646\u0647\u0647');
  });

  it('changes nothing the second time', () => {
    const once = visibleText(`${MAN}\uFE0F\u200B\uFE0F\u200D\uFE0F${WOMAN} 1\u200B\uFE0F\u200B\u20E3`);
    expect(visibleText(once)).toBe(once);
  });

  it('cleans the largest text fast, whatever is in it', () => {
    for (const part of ['\u200B', '\u200D', '\uFE0F', '\uD800', 'а\u202E', `${MAN}\u200D`, `${MAN}\uFE0F\u200D`, '1\uFE0F']) {
      const text = part.repeat(Math.ceil(500_000 / part.length));
      expect(bestTime(() => visibleText(text)), JSON.stringify(part)).toBeLessThan(2000);
    }
  });
});

describe('tidyText', () => {
  it('turns a run of four or more spaces inside a line into three spaces', () => {
    expect(tidyText('а    б')).toBe('а   б');
    expect(tidyText('а\t\u00a0\u2009\u3000б')).toBe('а   б');
    expect(tidyText(`а${'\u00a0'.repeat(5000)}б\n    в`)).toBe('а   б\n   в');
  });

  it('leaves shorter runs as they are', () => {
    const text = 'а   б\t\t\tв\u00a0\u00a0г';
    expect(tidyText(text)).toBe(text);
  });

  it('keeps the numbers of two columns apart', () => {
    expect(tidyText('Вариант 1          300 €')).toBe('Вариант 1   300 €');
    expect(tidyText('1         500')).toBe('1   500');
    expect(tidyText('38\t\t\t\t450')).toBe('38   450');
  });

  it('does not put a nested line of a list above its parent', () => {
    expect(tidyText('   - а\n      - б')).toBe('   - а\n   - б');
  });

  it('leaves one and two empty lines', () => {
    for (const lineBreak of ['\n', '\r\n', '\r', '\u2028', '\u2029']) {
      for (const count of [2, 3]) {
        const text = `а${lineBreak.repeat(count)}б`;
        expect(tidyText(text), JSON.stringify(text)).toBe(text);
      }
    }
  });

  it('turns four or more line breaks into one empty line', () => {
    for (const lineBreak of ['\n', '\r\n', '\r', '\u2028', '\u2029']) {
      for (const count of [4, 1000]) {
        expect(tidyText(`а${lineBreak.repeat(count)}б`), JSON.stringify([lineBreak, count])).toBe('а\n\nб');
      }
    }
    expect(tidyText('а\n \n\t\n        \u00a0\nб')).toBe('а\n\nб');
  });

  it('changes nothing the second time', () => {
    const once = tidyText('а    \n\n\n\n    б   \r\n\r\n\r\n\r\n\r\n\t\t\t\tв\n \n \nг');
    expect(tidyText(once)).toBe(once);
  });
});

describe('isMark', () => {
  it('knows a line a messenger writes instead of a picture or a file', () => {
    for (const line of [
      '[ Фото ]',
      '[ Photo ]',
      '  [ Голосовое сообщение ] ',
      '[ 👍 Стикер ]',
      '[ Файл : Резюме_Петров_Пётр_2026.pdf ]',
      // The digits of a date are as many as those of a phone.
      '[ File : photo_2026-12-29 10-15-33.jpg ]',
      `[ Файл : ${'б'.repeat(200)} ]`,
      // Several at once: their number stands in front of the word.
      '[ 3 фото ]',
      '[ 2 медиафайла ]',
      '[ 10 photos ]',
      '[ 3 poze ]',
      '[ 2 медіа ]',
      '[ 3 файли ]',
      '[ 5 файлів ]',
      '[ 2 аудіофайли ]',
      '[ 5 аудіофайлів ]',
      '[ Наліпка ]',
    ]) {
      expect(isMark(line), line).toBe(true);
    }
  });

  it('leaves out what a person writes', () => {
    for (const line of [
      '',
      'Фото',
      '[Фото]',
      '[ ]',
      '[  ]',
      '[ — ]',
      'Вот [ Фото ]',
      '[ Фото ] у моря',
      '[ 2 комнаты ]',
      '[ 3 ]',
      '[ 3 фото кухни ]',
      '[ Ищу работу. Опыт есть ]',
      `[ ${'а'.repeat(41)} ]`,
      `[ Файл : ${'б'.repeat(201)} ]`,
    ]) {
      expect(isMark(line), line).toBe(false);
    }
  });

  it('knows the words of the messenger, however they are written', () => {
    for (const word of [
      ...['фото', 'фотография', 'альбом', 'видео', 'видеосообщение', 'голосовое сообщение', 'аудиофайл', 'файл'],
      ...['стикер', 'контакт', 'геопозиция', 'местоположение', 'опрос', 'история', 'gif'],
      ...['photo', 'album', 'video', 'video message', 'voice message', 'audio file', 'file', 'sticker', 'contact'],
      ...['location', 'poll', 'story'],
      ...['foto', 'fotografie', 'videoclip', 'mesaj video', 'mesaj vocal', 'fișier', 'fișier audio', 'autocolant'],
      ...['locație', 'sondaj', 'poveste'],
    ]) {
      expect(isMark(`[ ${word} ]`), word).toBe(true);
      expect(isMark(`[ ${word.toUpperCase()} : имя ]`), word).toBe(true);
      expect(isMark(`[ 👍🏽 ${word} ]`), word).toBe(true);
    }
    // Without diacritics, and with the old Romanian letters.
    for (const line of ['[ Fisier ]', '[ Fişier audio ]', '[ Locatie ]', '[ ❤️ Стикер ]']) {
      expect(isMark(line), line).toBe(true);
    }
  });

  it('takes other words in such brackets for the words of a person', () => {
    for (const line of [
      '[ ПОВАР ]',
      '[ Требуется повар ]',
      '[ Срочно ]',
      '[ 🔥 Срочно ]',
      '[ Работа : кафе в центре ]',
      '[ Фото кухни ]',
      '[ Видео : звоните 069 123 456 ]',
      '[ 3 файли : 069 123 456 ]',
    ]) {
      expect(isMark(line), line).toBe(false);
    }
  });

  it('is not an advert of one line in brackets, with a price and a phone', () => {
    expect(isMark('[ Сдаю комнату, 200 евро, тел. 069123456 ]')).toBe(false);
    expect(isMark('[ Сдаю комнату : 200 евро, тел. 069 123 456 ]')).toBe(false);
  });
});

describe('withoutMarks', () => {
  it('drops the lines only a messenger wrote', () => {
    const text = '[ Фото ]\nСдаю [ Фото ] дом\r\n[ Файл : план.pdf ]\nТел. 069123456';
    expect(withoutMarks(text)).toBe('Сдаю [ Фото ] дом\nТел. 069123456');
  });

  it('leaves a text without them as it is', () => {
    for (const text of ['', 'Сдаю дом\r\n\r\nТел. 069123456', 'Вот [ Фото ] дома\n']) {
      expect(withoutMarks(text), text).toBe(text);
    }
  });
});

describe('writtenLength', () => {
  it('counts neither marks nor long empty stretches', () => {
    expect(writtenLength('[ Фото ]')).toBe(0);
    expect(writtenLength('  [ Фото ]\nКомната  ')).toBe(7);
    expect(writtenLength(`а${' '.repeat(50)}б`)).toBe(5);
  });
});
