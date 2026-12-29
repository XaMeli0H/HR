import { describe, expect, it } from 'vitest';
import { bestTime } from '@/test/speed';
import { SEPARATOR, splitPasted } from './paste';
import { PASTE_TEXT_MAX } from './pasteSchema';

const texts = (pasted: string) => splitPasted(pasted).map((part) => part.text);
const from = (author: string | null, text: string) => ({ author, text });

describe('splitPasted', () => {
  it('splits at lines of three or more hyphens or dashes', () => {
    expect(texts('один\n---\nдва\r\n — — — \r\nтри\n–––––\nчетыре\n-–—\nпять')).toEqual([
      'один',
      'два',
      'три',
      'четыре',
      'пять',
    ]);
  });

  it('does not split at two dashes or at dashes inside a line', () => {
    expect(texts('один\n--\nдва --- три\n- - \nконец')).toEqual(['один\n--\nдва --- три\n- - \nконец']);
  });

  it('counts a long dash for the two hyphens a phone made it of', () => {
    expect(texts('один\n—-\nдва\n——\nтри')).toEqual(['один', 'два', 'три']);
    expect(texts('один\n—\nдва\n–-\nтри')).toEqual(['один\n—\nдва\n–-\nтри']);
  });

  it('knows every kind of line break, and joins the lines of a piece with the usual one', () => {
    for (const lineBreak of ['\r\n', '\n', '\r', '\u2028', '\u2029', '\u000B', '\u000C', '\u0085']) {
      const pasted = ['один', 'раз', '---', 'два'].join(lineBreak);
      expect(texts(pasted), JSON.stringify(lineBreak)).toEqual(['один\nраз', 'два']);
    }
  });

  it('splits the largest paste fast, whatever is in it', () => {
    for (const part of ['\r', '\n', '\u2028', ' ', '\t\r', '-', '—', '- ', '- x', '---\n']) {
      const pasted = part.repeat(PASTE_TEXT_MAX / part.length);
      expect(bestTime(() => splitPasted(pasted)), JSON.stringify(part)).toBeLessThan(2000);
    }
  });

  it('drops empty pieces', () => {
    expect(texts('---\n  один  \n---\n\n---\n')).toEqual(['один']);
    expect(texts('  \n ')).toEqual([]);
  });

  it('splits at a separator with an unseen sign inside', () => {
    expect(texts('один\n-\u200B--\nдва\n\u202E---\u2069\nтри\n—\u0007—\nчетыре')).toEqual([
      'один',
      'два',
      'три',
      'четыре',
    ]);
  });

  it('splits at the separator the screen offers', () => {
    expect(texts(`один\n${SEPARATOR}\nдва`)).toEqual(['один', 'два']);
  });
});

const COOK = 'Ищем повара в ресторан на полный день';
const FLAT = 'Сдаётся квартира у вокзала, две комнаты';
const CAR = 'Нужен водитель с категорией C, рейсы по Молдове';
const SOFA = 'Продаю угловой диван, самовывоз из центра';

/** Always the same numbers: the paste a test failed on can be made again. */
function numbers(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return (state >> 8) % below;
  };
}

type Sent = [name: string, text: string];
/** Messages as Telegram for a computer copies them. */
const chat = (...sent: Sent[]) =>
  sent.map(([name, text], i) => `[29.12.2026 06:${35 + i}] ${name}: ${text}`).join('\n');
/** And as Telegram in a browser does. */
const webChat = (...sent: Sent[]) =>
  sent.map(([name, text], i) => `${name}, [29.12.2026 06:${35 + i}]\n${text}`).join('\n\n');

describe('splitPasted: a copied chat', () => {
  it('parts the messages and knows their writers', () => {
    for (const copy of [chat, webChat]) {
      expect(splitPasted(copy(['Мария', COOK], ['Ion Rusu', FLAT], ['Пётр', CAR]))).toEqual([
        from('Мария', COOK),
        from('Ion Rusu', FLAT),
        from('Пётр', CAR),
      ]);
    }
    expect(splitPasted(chat(['Мария', COOK]))).toEqual([from('Мария', COOK)]);
  });

  it('keeps a message of many lines whole, with what looks like names and brackets in it', () => {
    const body = `[СРОЧНО] Нужен повар\nКонтакт: Мария\n\n> цитата: чужие слова\n[29.12] Смена: ночная`;
    for (const copy of [chat, webChat]) {
      expect(splitPasted(copy(['Анна', body], ['Пётр', CAR]))).toEqual([from('Анна', body), from('Пётр', CAR)]);
    }
  });

  it('takes a name with a comma, brackets and emoji, and a very long one', () => {
    for (const name of [
      'Rusu, Ion',
      'Мария (HR) [Кишинёв]',
      '🌸 Ана 🌸',
      '+373 69 123 456',
      'Жду в ответ',
      'а'.repeat(300),
    ]) {
      for (const copy of [chat, webChat]) {
        expect(splitPasted(copy([name, COOK], ['Пётр', CAR])), name).toEqual([from(name, COOK), from('Пётр', CAR)]);
      }
    }
  });

  it('names the writer of an answer without the one who is answered', () => {
    const channel = 'к'.repeat(70);
    for (const [name, writer] of [
      ['Анна в ответ Пётр', 'Анна'],
      ['Anna in reply to Ion Rusu', 'Anna'],
      ['Анна у відповідь Пётр', 'Анна'],
      ['Ana ca răspuns la Ion Rusu', 'Ana'],
      [`${channel} в ответ ${channel}`, channel],
    ]) {
      for (const copy of [chat, webChat]) {
        expect(splitPasted(copy([name, COOK], ['Пётр', CAR])), name).toEqual([from(writer, COOK), from('Пётр', CAR)]);
      }
    }
  });

  it('parts a chat in Ukrainian, with its answers, quotations and marks', () => {
    const copy = [
      '[12/27/26 9:01 PM] Олена К.: Вітаю! Шукаю двокімнатну квартиру в Бухаресті до 500 євро',
      '[12/27/26 9:14 PM] Ion 🚚 в ответ Олена К.:',
      '> \u200e\u2068Вітаю! Шукаю двокімнатну квартиру в Бухаресті до 500 євро\u2069',
      'Є квартира біля метро, 480 євро, вільна з січня',
      '[12/28/26 1:12 AM] Olena | ключі 🔑 в ответ Ion 🚚:',
      '> \u200e\u2068Є квартира біля метро, 480 євро, вільна…...',
      'Дякую, а дітей і кота приймете? Нас четверо',
      '[12/28/26 11:03 AM] Марко: [ 3 фото ]',
      '',
      'Віддам диван безкоштовно, самовивіз із Сектора 3',
    ].join('\n');
    expect(splitPasted(copy)).toEqual([
      from('Олена К.', 'Вітаю! Шукаю двокімнатну квартиру в Бухаресті до 500 євро'),
      from('Ion 🚚', 'Є квартира біля метро, 480 євро, вільна з січня'),
      from('Olena | ключі 🔑', 'Дякую, а дітей і кота приймете? Нас четверо'),
      // The mark stays, it says there were pictures; it is only not counted as words of the writer.
      from('Марко', '[ 3 фото ]\n\nВіддам диван безкоштовно, самовивіз із Сектора 3'),
    ]);
  });

  it('leaves out the words an answer quotes', () => {
    const quoted = `> ${FLAT}\n>\n> звоните…`;
    expect(splitPasted(chat(['Анна в ответ Пётр', `\n${quoted}\n${COOK}\n> срочно`], ['Пётр', CAR]))).toEqual([
      from('Анна', `${COOK}\n> срочно`),
      from('Пётр', CAR),
    ]);
    expect(splitPasted(chat(['Анна в ответ Пётр', `\n${quoted}\nПозвоните мне`]))).toEqual([
      from('Анна', 'Позвоните мне'),
    ]);
    expect(splitPasted(chat(['Анна в ответ Пётр', `\n${quoted}`], ['Пётр', CAR]))).toEqual([from('Пётр', CAR)]);
  });

  it('leaves the quotation of one who answers nobody: the words are their own', () => {
    expect(splitPasted(chat(['Анна', `\n> ${FLAT}\n${COOK}`]))).toEqual([from('Анна', `> ${FLAT}\n${COOK}`)]);
  });

  it('reads the date and the time as various systems write them', () => {
    for (const stamp of [
      '29.12.2026 06:35',
      '29.12.26, 06:35',
      '12/29/26, 6:35 AM',
      '12/29/26, 6:35\u202FPM',
      '12/29/2026 6:35:10 p.m.',
      '2026-12-29 6:35',
      '29 декабря 2026 г., 06:35',
      ' 29 декабря 2026 г. 06:35 ',
      '29 декабря 2026 в 06:35',
      '29 dec. 2026, 06:35',
      '29 decembrie 2026 la 06:35',
      'December 29, 2026 at 6:35 AM',
      '10:15, 29.12.2026',
      '29/12/26, 10:15:33',
      '\u200E29.12.2026 06:35',
    ]) {
      expect(splitPasted(`[${stamp}] Имя: ${COOK}`), stamp).toEqual([from('Имя', COOK)]);
      expect(splitPasted(`Имя, [${stamp}]\n${COOK}\n\nПётр, [${stamp}]\n${CAR}`), stamp).toEqual([
        from('Имя', COOK),
        from('Пётр', CAR),
      ]);
    }
  });

  it('parts a message whose writer has a name nobody sees', () => {
    for (const copy of [chat, webChat]) {
      expect(splitPasted(copy(['Мария', COOK], ['\u3164', `${CAR}, 069 123 456`]))).toEqual([
        from('Мария', COOK),
        from(null, `${CAR}, 069 123 456`),
      ]);
    }
  });

  it('takes a name of signs alone for none', () => {
    for (const name of ['-', '—', '...', '~ *']) {
      expect(splitPasted(chat([name, COOK])), name).toEqual([from(null, COOK)]);
    }
  });

  it('ends a message at the line that names a topic, and leaves the line out', () => {
    const topic = (name: string) => `[--- Topic "${name}" ---]`;
    const work = `${topic('Работа')}\n${chat(['Мария', COOK])}`;
    expect(splitPasted(`${work}\n${topic('Жильё')}\n${chat(['Ion Rusu', FLAT])}`)).toEqual([
      from('Мария', COOK),
      from('Ion Rusu', FLAT),
    ]);
    // Above an ordinary text such a line is the writer's own words.
    expect(splitPasted(`${work}\n${topic('Жильё')}\n${FLAT}`)).toEqual([
      from('Мария', `${COOK}\n${topic('Жильё')}\n${FLAT}`),
    ]);
  });

  it('drops a message with nothing in it', () => {
    expect(splitPasted(chat(['Мария', ''], ['Пётр', CAR]))).toEqual([from('Пётр', CAR)]);
    // Pictures without words, the first one and between two adverts.
    expect(splitPasted(webChat(['Ана', ''], ['Мария', COOK], ['Ион', ''], ['Пётр', CAR]))).toEqual([
      from('Мария', COOK),
      from('Пётр', CAR),
    ]);
  });

  it('does not take the end of an advert for a message with nothing in it', () => {
    const party = `${COOK}\nНачало в центре, [31.12.2026 18:00]`;
    expect(splitPasted(chat(['Мария', party], ['Пётр', CAR]))).toEqual([from('Мария', party), from('Пётр', CAR)]);
  });

  it('gives what stands before the first message apart, without a writer', () => {
    for (const copy of [chat, webChat]) {
      expect(splitPasted(`${FLAT}\n${copy(['Мария', COOK], ['Пётр', CAR])}`)).toEqual([
        from(null, FLAT),
        from('Мария', COOK),
        from('Пётр', CAR),
      ]);
    }
    // More than half of them long.
    expect(splitPasted(`${FLAT}\n${chat(['Мария', COOK], ['Ион', 'Ещё нужен?'], ['Пётр', CAR])}`)).toHaveLength(4);
  });

  it('glues a phone across a separator line to the advert of the same writer', () => {
    const pasted = `${chat(['Мария', COOK])}\n---\n${chat(['Мария', '069 123 456'])}`;
    expect(splitPasted(pasted)).toEqual([from('Мария', `${COOK}\n069 123 456`)]);
  });

  it('parts both at separators and at messages', () => {
    const pasted = `${FLAT}\n---\n${chat(['Мария', COOK], ['Пётр', CAR])}\n---\n${FLAT}`;
    expect(splitPasted(pasted)).toEqual([from(null, FLAT), from('Мария', COOK), from('Пётр', CAR), from(null, FLAT)]);
  });

  it('leaves whole what is not a chat', () => {
    for (const advert of [
      `${COOK}\nЗвоните, [после 18:00]\nТел. 069123456`,
      `${COOK}\n[10:00] Старт: сбор у вокзала\n[12:00] Обед: на поляне`,
      `${COOK}\nПовар, [ресторан «Пляж» 24/7]\nплатим вовремя`,
      `${COOK}\nОткрытие [29.12.2026 10:00] Адрес: центр`,
      `${COOK}\n[29.12.2026] Повар: 500 €\n[30.12.2026] Официант: 400 €`,
      `${COOK}\n[до 29.12.2026 18:00] Важно: резюме`,
      `${COOK}\n[29.12.2026 10:00] без двоеточия`,
      `${COOK}\n[СРОЧНО] Нужен повар\nКонтакт: Мария`,
      `${COOK}\nСобеседование, [29.12.2026 10:00]`,
      `${COOK}\nСобеседование, [29.12.2026 10:00]\n\nул. Мира, 1`,
      // a date without a year
      `[29/12 06:35] Имя: ${COOK}\n[29/12 06:40] Пётр: ${CAR}`,
      `Имя, [29/12 06:35]\n${COOK}\n\nПётр, [29/12 06:40]\n${CAR}`,
      // a word a person puts between the date and the time
      `[29.12.2026 в 10:00] Собеседование: ул. Мира, 1, возьмите паспорт`,
      `[10:00 la 29.12.2026] Interviu: str. Păcii, 1`,
      // longer than any name
      `[29.12.2026 06:35] ${'а'.repeat(301)}: ${COOK}`,
      `${'а'.repeat(301)}, [29.12.2026 06:35]\n${COOK}\n\nПётр, [29.12.2026 06:40]\n${CAR}`,
      // one message, or messages of one name, below a text
      `${FLAT}\n${chat(['Мария', COOK])}`,
      `${FLAT}\n${webChat(['Мария', COOK])}`,
      `Помогите разобраться, ищу программиста:\n${chat(['ERROR', COOK], ['ERROR', CAR])}`,
      // the headline of one advert
      webChat(['Мария', COOK]),
      `Концерт, [29.12.2026 19:00]\nВход свободный, ищем волонтёров на входе`,
      `Требуются официанты на банкет, [31.12.2026 18:00]\nОплата 500 лей, тел. 069123456`,
      `Ночная смена, [29.12.2026 20:00]\nДневная смена, [30.12.2026 08:00]\nОплата сразу после смены, тел. 069123456`,
      // a timetable
      `Нужны люди на смены:\n[29.12 08:00] Смена 1: повар\n[29.12 20:00] Смена 2: грузчик`,
      `Нужны люди на смены:\n[29/12 08:00] Смена 1: повар\n[29/12 20:00] Смена 2: грузчик`,
      `Нужны люди на смены:\n[29.12.2026 08:00] Смена 1: повар\n[29.12.2026 20:00] Смена 2: грузчик`,
      `Набор на склад, приходите:\n[29.12.2026 10:00] Собеседование: ул. Мира, 1, второй этаж\n[30.12.2026 10:00] Собеседование: ул. Гагарина, 7, офис 4`,
      `Пассажирские перевозки, места есть:\n[29.12.2026 18:00] Кишинёв – Бухарест: 400 лей\n[30.12.2026 18:00] Кишинёв – Киев: 900 лей\nТел. 069123456`,
      `Курсы поваров, набор открыт.\nНачало, [12.01.2027 18:00]\nАдрес: ул. Мира, 1. Тел. 069123456`,
      `29.12.2026 10:00 Собеседование: ул. Мира, 1\n30.12.2026 10:00 Собеседование: ул. Мира, 2`,
      `(29.12.2026 10:00) Собеседование: ул. Мира, 1`,
      // what looks like a topic is the writer's own line here
      `[--- РАБОТА ---]\n${COOK}`,
    ]) {
      expect(splitPasted(advert), advert).toEqual([from(null, advert)]);
    }
  });

  it('does not slow down on long lines and on many of them', () => {
    for (const part of [
      '[',
      '>',
      '\n',
      '[\n',
      ']\n',
      '> [\n',
      ', [',
      'a, [1]\n',
      '[29.12.2026 06:35] ',
      '[29.12.2026 06:35] a: x\n',
      '[29.12.2026 06:35] a: \n',
      '[29.12.2026 06:35] a в ответ ',
      'a, [29.12.2026 06:35]\n',
      '[1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1]\n',
      '[---',
      '[ ',
      ' ',
    ]) {
      const pasted = part.repeat(Math.ceil(300_000 / part.length)).slice(0, 300_000);
      const time = bestTime(() => {
        splitPasted(pasted);
        splitPasted(`x${pasted}]`);
      });
      expect(time, JSON.stringify(part)).toBeLessThan(2000);
    }
  });

  it('does not slow down on lines of dashes among the messages', () => {
    for (const part of [
      '————————\n',
      'a\n-----\n',
      'a, [29.12.2026 06:35]\n————\n',
      'a, [29.12.2026 06:35]\na\n---\n',
      '[29.12.2026 06:35] a: x\n————\n',
      '[29.12.2026 06:35] a: x\n---\n',
      '[29.12.2026 06:35] a: 069123456\n---\n',
      'x\n————\n069123456\n————\n',
      '[29.12.2026 06:35] a: x\n————\n069123456\n————\ny\n————\n079123456\n',
      '[29.12.2026 06:35] a: 069123456\n————\nx\n————\n079123456\n————\ny\n',
      '[--- a ---]\n',
    ]) {
      const pasted = part.repeat(Math.ceil(300_000 / part.length)).slice(0, 300_000);
      const time = bestTime(() => {
        splitPasted(pasted);
        // Thousands of shares in one message, and below a chat.
        splitPasted(`[29.12.2026 06:35] a: ${COOK}\n${pasted}`);
        splitPasted(`[29.12.2026 06:35] a: ${COOK}\n---\n${pasted}`);
      });
      expect(time, JSON.stringify(part)).toBeLessThan(2000);
    }
    // Thousands of shares in one message which stays whole.
    const whole = `[29.12.2026 06:35] a: ${'069123456\n————\nx\n————\n'.repeat(13_000)}y`;
    expect(splitPasted(whole)).toHaveLength(1);
    expect(bestTime(() => splitPasted(whole))).toBeLessThan(2000);
  });
});

describe('splitPasted: messages one person sends in a row', () => {
  it('glues a short message to the one before it', () => {
    const pasted = chat(['Мария', COOK], ['Мария', '069 123 456'], ['Мария', 'звонить днём']);
    expect(splitPasted(pasted)).toEqual([from('Мария', `${COOK}\n069 123 456\nзвонить днём`)]);
  });

  it('glues a contact sent ahead to the advert behind it', () => {
    for (const contact of ['+373 69 123 456', 'a@b.md', 't.me/maria', '@maria_hr']) {
      expect(splitPasted(chat(['Мария', contact], ['Мария', COOK])), contact).toEqual([
        from('Мария', `${contact}\n${COOK}`),
      ]);
    }
    // The advert is not short any more: what comes next is another one.
    expect(splitPasted(chat(['Мария', '069 123 456'], ['Мария', COOK], ['Мария', FLAT]))).toEqual([
      from('Мария', `069 123 456\n${COOK}`),
      from('Мария', FLAT),
    ]);
  });

  it('glues what a person forgot to write', () => {
    const forgotten = 'забыла написать: жильё нужно';
    for (const advert of [CAR, `${CAR}. Тел. 069123456`]) {
      const pasted = chat(['Мария', advert], ['Мария', forgotten], ['Пётр', COOK]);
      expect(splitPasted(pasted), advert).toEqual([from('Мария', `${advert}\n${forgotten}`), from('Пётр', COOK)]);
    }
    const phoneBehind = `${forgotten}, тел. 069123456`;
    expect(splitPasted(chat(['Пётр', COOK], ['Мария', CAR], ['Мария', phoneBehind]))).toEqual([
      from('Пётр', COOK),
      from('Мария', `${CAR}\n${phoneBehind}`),
    ]);
  });

  it('keeps apart what is not a part of the same advert', () => {
    const apart = (...sent: Sent[]) =>
      expect(splitPasted(chat(...sent)), JSON.stringify(sent)).toEqual(sent.map(([name, text]) => from(name, text)));
    // Each with a contact of its own.
    apart(['Мария', `${CAR}. Тел. 069123456`], ['Мария', `${FLAT}. Тел. 069123456`], ['Пётр', COOK]);
    // One name over them all: a channel, where different people advertise.
    apart(['Работа Кишинёв', CAR], ['Работа Кишинёв', FLAT], ['Работа Кишинёв', `${COOK}. Тел. 069123456`]);
    // As long as an advert.
    apart(['Мария', CAR], ['Мария', 'а'.repeat(100)], ['Пётр', COOK]);
    // Somebody else's, or with somebody's words between them.
    apart(['Мария', CAR], ['Пётр', '069 123 456']);
    apart(['Мария', CAR], ['Пётр', 'Ещё нужен?'], ['Мария', '069 123 456']);
    // A short first one without a contact.
    apart(['Мария', 'Привет!'], ['Мария', COOK]);
  });

  it('glues up to a hundred characters', () => {
    const text = 'а'.repeat(99);
    expect(splitPasted(chat(['Мария', CAR], ['Мария', text], ['Пётр', COOK]))).toEqual([
      from('Мария', `${CAR}\n${text}`),
      from('Пётр', COOK),
    ]);
  });

  it('keeps apart two adverts of a channel with a phone in each, however short', () => {
    const channel = 'Объявления Кишинёв';
    const [room, sofa] = ['Сдаю комнату у парка, тел. 060000001', 'Диван, 079222222'];
    expect(splitPasted(chat([channel, room], [channel, sofa]))).toEqual([from(channel, room), from(channel, sofa)]);
    expect(splitPasted(chat([channel, '060000001'], [channel, `${COOK}. Тел. 079222222`]))).toEqual([
      from(channel, '060000001'),
      from(channel, `${COOK}. Тел. 079222222`),
    ]);
    // A phone right behind an advert without one belongs to it.
    expect(splitPasted(chat([channel, COOK], [channel, '079222222'], [channel, CAR]))).toEqual([
      from(channel, `${COOK}\n079222222`),
      from(channel, CAR),
    ]);
  });

  it('glues what a person forgot only within ten minutes', () => {
    const forgotten = 'забыла написать: жильё нужно';
    const sent = (stamp: string, later: string) =>
      splitPasted(`[${stamp}] Мария: ${CAR}\n[${later}] Мария: ${forgotten}\n[${later}] Пётр: ${COOK}`);
    for (const [stamp, later] of [
      ['29.12.2026 07:16', '29.12.2026 07:16'],
      ['29.12.2026 07:16', '29.12.2026 07:21'],
      ['29.12.2026 07:16:30', '29.12.2026 07:26:30'],
      ['12/29/26, 11:58 AM', '12/29/26, 12:03 PM'],
      ['12/29/26, 12:55 p.m.', '12/29/26, 1:02 p.m.'],
      ['12:55, 29.12.2026', '13:02, 29.12.2026'],
    ]) {
      expect(sent(stamp, later), later).toEqual([from('Мария', `${CAR}\n${forgotten}`), from('Пётр', COOK)]);
    }
    for (const [stamp, later] of [
      ['29.12.2026 07:16', '29.12.2026 07:27'],
      ['29.12.2026 07:16:30', '29.12.2026 07:26:31'],
      ['29.12.2026 07:16', '30.12.2026 07:18'],
      // Earlier: the portions were pasted out of order.
      ['29.12.2026 07:16', '29.12.2026 07:15'],
      ['12/29/26, 1:02 AM', '12/29/26, 1:05 PM'],
      ['12/29/26, 12:01 AM', '12/29/26, 12:03 PM'],
    ]) {
      expect(sent(stamp, later), later).toEqual([
        from('Мария', CAR),
        from('Мария', forgotten),
        from('Пётр', COOK),
      ]);
    }
  });

  it('counts the ten minutes from the last message of the advert', () => {
    const more = ['забыла написать: жильё нужно', 'и ещё: проезд оплачиваем сами'];
    const pasted =
      `[29.12.2026 07:16] Мария: ${CAR}\n[29.12.2026 07:24] Мария: ${more[0]}\n` +
      `[29.12.2026 07:32] Мария: ${more[1]}\n[29.12.2026 07:33] Пётр: ${COOK}`;
    expect(splitPasted(pasted)).toEqual([from('Мария', [CAR, ...more].join('\n')), from('Пётр', COOK)]);
  });

  it('glues nothing across the line that names a topic', () => {
    const above = chat(['Мария', COOK], ['Пётр', CAR]);
    expect(
      splitPasted(`${above}\n[--- Topic "Жильё" ---]\n${chat(['Пётр', '069 123 456'], ['Ион', FLAT])}`),
    ).toEqual([from('Мария', COOK), from('Пётр', CAR), from('Пётр', '069 123 456'), from('Ион', FLAT)]);
  });

  it('does not count what a messenger wrote for the length', () => {
    const file = '[ Файл : Резюме_Петров_Пётр_2026.pdf ]';
    expect(splitPasted(chat(['Мария', COOK], ['Мария', file]))).toEqual([from('Мария', `${COOK}\n${file}`)]);
    expect(splitPasted(chat(['Мария', `${file}\n069 123 456`], ['Мария', COOK]))).toEqual([
      from('Мария', `${file}\n069 123 456\n${COOK}`),
    ]);
  });

  it('does not glue a forwarded message to what its sender wrote before', () => {
    for (const note of ['Переслано от Олег', '[Forwarded from Ion]']) {
      const sofa = `${note}\nПродаю диван угловой, почти новый`;
      const cook = `${note}\nНужен повар в кафе, тел. 069 111 111`;
      const driver = 'Водитель категории C, стаж десять лет. Тел. 079 222 222';
      const pasted =
        `[29.12.2026 07:16] Ана:\n${sofa}\n[29.12.2026 07:16] Ана:\n${cook}\n` +
        `[29.12.2026 07:20] Пётр: ${driver}`;
      expect(splitPasted(pasted), note).toEqual([from('Ана', sofa), from('Ана', cook), from('Пётр', driver)]);
    }
  });

  it.each(['Переслано из', 'Redirecționat din', 'Redirecţionat din', 'Redirecționat de la', 'Redirecţionat de la'])(
    'knows a message forwarded from a channel by «%s»',
    (note) => {
      const sofa = `${note} Работа Молдова\n${SOFA}`;
      const cook = `${note} Барахолка\nНужен повар в кафе, тел. 069 111 111`;
      expect(texts(chat(['Ана', sofa], ['Ана', cook], ['Пётр', CAR]))).toEqual([sofa, cook, CAR]);
    },
  );

  it('leaves a forwarded phone with the advert forwarded from the same person', () => {
    const [sofa, phone] = [SOFA, 'Тел. 069 111 111'].map((text) => `Переслано от Ион\n${text}`);
    expect(texts(chat(['Ана', sofa], ['Ана', phone], ['Пётр', CAR]))).toEqual([`${sofa}\n${phone}`, CAR]);
    // In a chat of one name.
    expect(texts(chat(['Ана', sofa], ['Ана', phone]))).toEqual([`${sofa}\n${phone}`]);
  });

  it('does not give a forwarded phone to the advert of another', () => {
    const [sofa, phone] = [SOFA, 'Тел. 069 111 111'].map((text) => `Переслано от Ион\n${text}`);
    for (const above of [COOK, `Переслано от Олег\n${SOFA}`, `${sofa}, тел. 079 222 222`]) {
      expect(texts(chat(['Ана', above], ['Ана', phone], ['Пётр', CAR])), above).toEqual([above, phone, CAR]);
      expect(texts(chat(['Ана', above], ['Ана', phone])), above).toEqual([above, phone]);
    }
    // What is copied may begin with the phone of an advert that was not.
    expect(texts(chat(['Ана', phone], ['Ана', sofa], ['Пётр', CAR]))).toEqual([phone, sofa, CAR]);
  });
});

describe('splitPasted: phones sent on their own in a channel', () => {
  const channel = (...sent: [time: string, text: string][]) =>
    texts(sent.map(([time, text]) => `[29.12.2026 ${time}] Канал: ${text}`).join('\n'));
  const ROOM = 'Сдаётся комната рядом с парком';
  const [ONE, TWO, THREE] = ['Тел. 069 111 111', 'Тел. 079 222 222', 'Тел. 068 333 333'];

  it('gives a phone to the advert above it, not to the one below', () => {
    expect(channel(['07:17', ONE], ['07:30', ROOM], ['07:31', TWO])).toEqual([ONE, `${ROOM}\n${TWO}`]);
  });

  it.each(['адрес https://maps.app.goo.gl/abc123', 'резюме на hr@firma.md', 'пишите @cafe_md', 'оплата 1500-2000 €'])(
    'does not take for a phone: %s',
    (detail) => {
      const cook = `Требуется повар, ${detail}`;
      expect(channel(['07:16', cook], ['07:17', ONE], ['09:30', ROOM])).toEqual([`${cook}\n${ONE}`, ROOM]);
    },
  );

  it('leaves a second number on its own', () => {
    expect(channel(['07:16', COOK], ['07:16', ONE], ['07:16', TWO], ['07:30', FLAT])).toEqual([
      `${COOK}\n${ONE}`,
      TWO,
      FLAT,
    ]);
  });

  it('knows that the phones stand above their adverts', () => {
    const above = [`${ONE}\n${COOK}`, `${TWO}\n${FLAT}`];
    // Each phone is nearer in time to the advert below it.
    expect(channel(['07:00', ONE], ['07:01', COOK], ['07:20', TWO], ['07:21', FLAT])).toEqual(above);
    // The times tell nothing, and an advert comes last.
    expect(channel(['07:00', ONE], ['07:00', COOK], ['07:00', TWO], ['07:00', FLAT])).toEqual(above);
    // A greeting is neither a phone nor an advert.
    expect(channel(['07:00', 'Привет!'], ['07:00', ONE], ['07:00', COOK], ['07:00', TWO], ['07:00', FLAT])).toEqual([
      'Привет!',
      ...above,
    ]);
  });

  it('takes the phones to stand below when the times tell nothing and a phone comes last', () => {
    expect(channel(['07:00', ONE], ['07:00', COOK], ['07:00', TWO], ['07:00', FLAT], ['07:00', THREE])).toEqual([
      ONE,
      `${COOK}\n${TWO}`,
      `${FLAT}\n${THREE}`,
    ]);
  });

  it('keeps each phone with its advert when the paste begins with the phone of an earlier one', () => {
    const [cook, flat] = [`${COOK}, https://cafe.md/job`, `${FLAT}, https://dom.md/7`];
    expect(channel(['07:00', ONE], ['07:05', cook], ['07:05', TWO], ['07:10', flat], ['07:10', THREE])).toEqual([
      ONE,
      `${cook}\n${TWO}`,
      `${flat}\n${THREE}`,
    ]);
  });

  it('believes the times whatever the paste ends with', () => {
    expect(channel(['07:17', ONE], ['07:30', ROOM], ['07:31', TWO], ['09:00', FLAT])).toEqual([
      ONE,
      `${ROOM}\n${TWO}`,
      FLAT,
    ]);
    expect(channel(['07:00', ONE], ['07:01', COOK], ['07:20', TWO], ['07:21', FLAT], ['07:40', THREE])).toEqual([
      `${ONE}\n${COOK}`,
      `${TWO}\n${FLAT}`,
      THREE,
    ]);
  });

  it('does not take the phones to stand above when the first advert has its own', () => {
    const driver = 'Водитель категории C, тел. 060 444 444';
    for (const time of ['07:17', '07:30']) {
      expect(
        channel(['07:17', ONE], [time, driver], ['08:10', COOK], ['08:11', TWO], ['09:30', ROOM]),
        time,
      ).toEqual([ONE, driver, `${COOK}\n${TWO}`, ROOM]);
    }
  });

  it('takes a single phone to stand above only within ten minutes', () => {
    expect(channel(['07:17', ONE], ['07:27', ROOM])).toEqual([`${ONE}\n${ROOM}`]);
    for (const time of ['07:28', '09:30']) {
      expect(channel(['07:17', ONE], [time, ROOM]), time).toEqual([ONE, ROOM]);
    }
  });
});

/* What people draw inside a message. */
const DRAWN = ['————————', '-----', '———', '- - - -', '–––––'];
const LINE = DRAWN[0];

describe('splitPasted: a line drawn inside a message of a chat', () => {
  const cook = 'Требуется повар в кафе, полный день';
  const phone = 'Тел. 069 111 111';
  const driver = 'Водитель категории C, стаж десять лет. Тел. 079 222 222';
  // A message below: without one, what stands under `---` is read as an ordinary text.
  const under = (advert: string, line: string) =>
    texts(`[29.12.2026 07:16] Мария: ${advert}\n${line}\n${phone}\n[29.12.2026 07:18] Ион: ${driver}`);

  it.each([
    'График 5/2 1500-2000 €',
    'Адрес: https://maps.app.goo.gl/abc123',
    'Резюме на hr@firma.md',
    'Группа: t.me/cafe_md',
  ])('keeps the phone under the line with an advert that says: %s', (detail) => {
    for (const line of [LINE, SEPARATOR]) {
      expect(under(`${cook}\n${detail}`, line), line).toEqual([`${cook}\n${detail}\n${phone}`, driver]);
    }
  });

  it('keeps apart the phone under the line from an advert with a phone of its own', () => {
    for (const line of [LINE, SEPARATOR]) {
      expect(under(`${cook}, тел. 068 333 333`, line), line).toEqual([`${cook}, тел. 068 333 333`, phone, driver]);
    }
  });

  it('does not tear the chat: every phone stays with its writer', () => {
    for (const line of DRAWN) {
      const pasted =
        `[29.12.2026 07:16] Мария: Требуется повар в кафе, полный день\n${line}\nТел. 069111111\n` +
        '[29.12.2026 07:18] Ион: Водитель категории C, стаж десять лет. Тел. 079222222';
      expect(splitPasted(pasted), line).toEqual([
        from('Мария', 'Требуется повар в кафе, полный день\nТел. 069111111'),
        from('Ион', 'Водитель категории C, стаж десять лет. Тел. 079222222'),
      ]);
    }
  });

  it('parts a channel as without the line', () => {
    const channel = 'Работа Кишинёв';
    const adverts = Array.from({ length: 8 }, (_, i) => `Нужен продавец в магазин ${i + 1}. Тел. 06910000${i}`);
    for (const copy of [chat, webChat]) {
      for (const drawnIn of [-1, 0, 3, 7]) {
        const cut = (text: string, i: number, by: string) => (i === drawnIn ? text.replace('. ', by) : text);
        const sent = adverts.map((text, i): Sent => [channel, cut(text, i, `\n${LINE}\n`)]);
        const parts = adverts.map((text, i) => from(channel, cut(text, i, '\n')));
        expect(splitPasted(copy(...sent)), String(drawnIn)).toEqual(parts);
      }
    }
  });

  it('parts a group where most of the messages are short', () => {
    const group: Sent[] = [
      ['Мария', `${COOK}\n${LINE}\nТел. 069111111`],
      ['Ион', 'Ещё нужен?'],
      ['Мария', 'Да'],
      ['Ион', 'Сколько платят?'],
      ['Пётр', `${CAR}. Тел. 079222222`],
      ['Ион', 'Спасибо'],
      ['Ана', '+1'],
    ];
    for (const copy of [chat, webChat]) {
      expect(splitPasted(copy(...group))).toEqual(
        group.map(([name, text]) => from(name, text.replace(`${LINE}\n`, ''))),
      );
    }
  });

  it('puts a message of a headline, a text and a phone between lines together', () => {
    const advert = ['🔥 Требуется повар', 'Полный день, кафе в центре, 800 €', '☎️ 069111111'];
    const cook: Sent = ['Мария', advert.join(`\n${LINE}\n`)];
    const whole = from('Мария', advert.join('\n'));
    for (const copy of [chat, webChat]) {
      expect(splitPasted(copy(cook, ['Пётр', CAR]))).toEqual([whole, from('Пётр', CAR)]);
      expect(splitPasted(copy(['Пётр', CAR], cook, ['Ион', FLAT]))).toEqual([
        from('Пётр', CAR),
        whole,
        from('Ион', FLAT),
      ]);
      expect(splitPasted(copy(['Пётр', CAR], cook))).toEqual([from('Пётр', CAR), whole]);
    }
    const more = [...advert, 'Звонить после шести'];
    expect(splitPasted(chat(['Мария', more.join(`\n${LINE}\n`)], ['Пётр', CAR]))).toEqual([
      from('Мария', more.join('\n')),
      from('Пётр', CAR),
    ]);
  });

  it('parts a collection in one message, where every advert has a phone of its own', () => {
    const adverts = [`${FLAT}. Тел. 069111111`, `${CAR}. Тел. 079222222`, `${COOK}. Тел. 078333333`];
    for (const copy of [chat, webChat]) {
      expect(splitPasted(copy(['Ана', adverts.join(`\n${LINE}\n`)], ['Пётр', CAR]))).toEqual([
        from('Ана', adverts[0]),
        from(null, adverts[1]),
        from(null, adverts[2]),
        from('Пётр', CAR),
      ]);
    }
  });

  it('gives every advert of a collection the phone that stands under a line below it', () => {
    for (const line of DRAWN) {
      const collection = [COOK, 'Тел. 069111111', FLAT, 'Тел. 079222222'].join(`\n${line}\n`);
      const parts = [from('Ана', `${COOK}\nТел. 069111111`), from(null, `${FLAT}\nТел. 079222222`)];
      for (const copy of [chat, webChat]) {
        expect(splitPasted(copy(['Ана', collection], ['Пётр', CAR])), line).toEqual([...parts, from('Пётр', CAR)]);
        expect(splitPasted(copy(['Пётр', CAR], ['Ана', collection])), line).toEqual([from('Пётр', CAR), ...parts]);
      }
    }
  });

  it('gives the headline of a collection to its first advert and the last words to the last one', () => {
    const [headline, last] = ['🔥 Работа и жильё на сегодня', 'Подпишитесь на канал'];
    for (const phone of ['. Тел. ', `\n${LINE}\nТел. `]) {
      const shares = [headline, `${COOK}${phone}069111111`, `${FLAT}${phone}079222222`, last];
      const [cook, flat] = shares.slice(1, 3).map((share) => share.replace(`${LINE}\n`, ''));
      for (const copy of [chat, webChat]) {
        expect(splitPasted(copy(['Ана', shares.join(`\n${LINE}\n`)], ['Пётр', CAR])), phone).toEqual([
          from('Ана', `${headline}\n${cook}`),
          from(null, `${flat}\n${last}`),
          from('Пётр', CAR),
        ]);
      }
    }
  });

  it('gives what stands between two adverts of a collection to the lower one', () => {
    // The price of it, known and accepted: here the pay is the cook's. But words without a phone are mostly an
    // advert whose phone is still below, and with the upper one they would get somebody else's.
    const [cook, pay, flat] = [`${COOK}. Тел. 069111111`, 'Оплата 1000 €, жильё', `${FLAT}. Тел. 079222222`];
    for (const copy of [chat, webChat]) {
      expect(splitPasted(copy(['Пётр', CAR], ['Ана', [cook, pay, flat].join(`\n${LINE}\n`)]))).toEqual([
        from('Пётр', CAR),
        from('Ана', cook),
        from(null, `${pay}\n${flat}`),
      ]);
    }
  });

  it.each([
    // A phone above every advert, however it is written and whatever stands below the last one.
    `Тел. 069111111 / ${COOK} / Тел. 079222222 / ${FLAT}`,
    ...[
      'Тел. +373 69 111 111',
      'Телефон: +373 69 111 111',
      'Звоните: 069 111 111',
      'WhatsApp +373 69 111 111',
      'Тел. 069 111 111, 079 333 333',
      'Звоните по номеру 069 111 111',
    ].map((top) => `${top} / ${COOK} / Тел. +373 79 222 222 / ${FLAT}`),
    `Тел. 069 111 111 / ${COOK} / Тел. 079 222 222 / ${FLAT} / @kanal`,
    `Тел. 069 111 111 / ${COOK} / Тел. 079 222 222 / ${FLAT} / Подпишитесь: t.me/kanal`,
    `Тел. 069 111 111 / ${COOK} / t.me/kanal`,
    `@kanal / Тел. 069 111 111 / ${COOK} / Тел. 079 222 222 / ${FLAT}`,
    // The words in the middle may belong to either phone.
    `Тел. 069 111 111 / ${COOK} / Тел. 079 222 222`,
    `@kanal / Тел. 069 111 111 / ${COOK} / Тел. 079 222 222`,
    `Нужен повар, тел. 069 111 111 / ${FLAT} / Продаю диван, самовывоз, 068 333 333`,
    // The advert above has a contact already: the phone apart is its second one or stands above the next advert.
    `Тел. 069 111 111 / ${COOK}, пишите @maria / Тел. 079 222 222 / ${FLAT} / Тел. 068 333 333 / ${SOFA}`,
    `${COOK}, пишите @maria / Тел. 079 222 222 / ${FLAT} / Тел. 068 333 333 / ${SOFA}`,
    `${COOK} / Тел. 069 111 111 / Тел. 079 222 222 / ${FLAT} / Тел. 068 333 333`,
    `${COOK}, пишите @maria / hr@firma.md / ${FLAT} / Тел. 068 333 333`,
    // The link of a channel on top and the phones below, but no contact at the end: the shares go as in the first one.
    `@kanal / ${COOK} / Тел. 069111111 / ${FLAT} / Тел. 079222222 / Подпишитесь на канал`,
  ])('keeps a message whole when it is not known whose its words are: %s', (written) => {
    const shares = written.split(' / ');
    const whole = from('Ана', shares.join('\n————\n'));
    for (const line of DRAWN) {
      const collection: Sent = ['Ана', shares.join(`\n${line}\n`)];
      for (const copy of [chat, webChat]) {
        expect(splitPasted(copy(collection, ['Пётр', CAR])), line).toEqual([whole, from('Пётр', CAR)]);
        expect(splitPasted(copy(['Пётр', CAR], collection)), line).toEqual([from('Пётр', CAR), whole]);
        // A channel: another message under the same name.
        expect(splitPasted(copy(['Ана', CAR], collection)), line).toEqual([from('Ана', CAR), whole]);
      }
    }
  });

  it('glues a message that stays whole to the one before it as any other', () => {
    const shares = ['Тел. 069111111', FLAT, 'Тел. 079222222'];
    const collection: Sent = ['Ана', shares.join(`\n${LINE}\n`)];
    const whole = shares.join('\n————\n');
    for (const copy of [chat, webChat]) {
      expect(splitPasted(copy(['Пётр', CAR], ['Ана', COOK], collection))).toEqual([
        from('Пётр', CAR),
        from('Ана', `${COOK}\n${whole}`),
      ]);
      expect(splitPasted(copy(['Ана', COOK], collection))).toEqual([from('Ана', COOK), from('Ана', whole)]);
    }
  });

  it('goes on parting where it is clear whose the phones are', () => {
    const last = 'Подпишитесь на канал';
    const cook = `${COOK}, тел. 069 111 111`;
    const parted: [string[], string[]][] = [
      // One phone in the whole message: one advert.
      [['Тел. 069 111 111', COOK], [`Тел. 069 111 111\n${COOK}`]],
      [['Тел. 069111111', COOK, last], [`Тел. 069111111\n${COOK}\n${last}`]],
      // The link of a channel on top, and the last advert has its phone at the end: so have the others.
      ...['@kanal', 'https://t.me/rabota_md'].map((link): [string[], string[]] => [
        [link, COOK, 'Тел. 069 111 111', FLAT, 'Тел. 079 222 222'],
        [link, `${COOK}\nТел. 069 111 111`, `${FLAT}\nТел. 079 222 222`],
      ]),
      // A phone in every advert, however short: no words stand between two contacts.
      [
        ['@kanal', `${COOK}. Тел. 069111111`, `${FLAT}. Тел. 079222222`, last],
        ['@kanal', `${COOK}. Тел. 069111111`, `${FLAT}. Тел. 079222222\n${last}`],
      ],
      [
        ['Нужен повар, тел. 069 111 111', 'Сдам комнату, тел. 079 222 222', 'Заходите к нам каждый день'],
        ['Нужен повар, тел. 069 111 111', 'Сдам комнату, тел. 079 222 222\nЗаходите к нам каждый день'],
      ],
      // The first share is an advert with a phone, or a short one with the phone below it.
      [
        [`${COOK}. Тел. 069111111`, FLAT, 'Тел. 079222222', last],
        [`${COOK}. Тел. 069111111`, `${FLAT}\nТел. 079222222\n${last}`],
      ],
      [
        ['Стол', 'Тел. 069111111', FLAT, 'Тел. 079222222', last],
        ['Стол\nТел. 069111111', `${FLAT}\nТел. 079222222\n${last}`],
      ],
      [
        [cook, FLAT, 'Тел. 079 222 222', SOFA, 'Тел. 068 333 333'],
        [cook, `${FLAT}\nТел. 079 222 222`, `${SOFA}\nТел. 068 333 333`],
      ],
      // A phone apart, but no contact below the words under it, or no words without a contact at all.
      [
        [`${COOK}, пишите @maria`, 'Тел. 079 222 222', FLAT],
        [`${COOK}, пишите @maria`, `Тел. 079 222 222\n${FLAT}`],
      ],
      [
        ['Тел. 069 111 111', cook, `${FLAT}, тел. 079 222 222`],
        ['Тел. 069 111 111', cook, `${FLAT}, тел. 079 222 222`],
      ],
      // Between the adverts stands the link of a channel, not a phone.
      ...[[], [last]].map((under): [string[], string[]] => [
        [cook, '@kanal', FLAT, 'Тел. 079 222 222', ...under],
        [cook, '@kanal', [FLAT, 'Тел. 079 222 222', ...under].join('\n')],
      ]),
      [
        [COOK, 'Тел. 069 111 111', '@kanal', FLAT, 'Тел. 079 222 222', '@kanal'],
        [`${COOK}\nТел. 069 111 111`, '@kanal', `${FLAT}\nТел. 079 222 222`, '@kanal'],
      ],
    ];
    for (const [shares, adverts] of parted) {
      for (const copy of [chat, webChat]) {
        expect(splitPasted(copy(['Пётр', CAR], ['Ана', shares.join(`\n${LINE}\n`)]))).toEqual([
          from('Пётр', CAR),
          ...adverts.map((advert, i) => from(i === 0 ? 'Ана' : null, advert)),
        ]);
      }
    }
  });

  it('parts a channel where every message is a collection', () => {
    const channel = 'Работа Кишинёв';
    const adverts = Array.from({ length: 80 }, (_, i) => [`${i % 2 ? FLAT : COOK}, № ${i}`, `Тел. 0691000${10 + i}`]);
    const sent = Array.from({ length: 40 }, (_, i): Sent => {
      return [channel, adverts.slice(2 * i, 2 * i + 2).flat().join(`\n${LINE}\n`)];
    });
    for (const copy of [chat, webChat]) {
      expect(splitPasted(copy(...sent))).toEqual(
        adverts.map((advert, i) => from(i % 2 ? null : channel, advert.join('\n'))),
      );
    }
  });

  it('parts at the line what stands before the first message', () => {
    for (const copy of [chat, webChat]) {
      expect(splitPasted(`${FLAT}\n${LINE}\nСрочно\n${copy(['Мария', COOK], ['Пётр', CAR])}`)).toEqual([
        from(null, FLAT),
        from(null, 'Срочно'),
        from('Мария', COOK),
        from('Пётр', CAR),
      ]);
    }
  });
});

describe('splitPasted: a line in the brackets of a topic', () => {
  const URGENT = '[--- СРОЧНО ---]';

  it('is the words of a person unless a message stands right below', () => {
    for (const copy of [chat, webChat]) {
      const cook = `${COOK}\n${URGENT}\nТел. 069111111`;
      expect(splitPasted(copy(['Мария', cook], ['Пётр', CAR]))).toEqual([from('Мария', cook), from('Пётр', CAR)]);
      expect(splitPasted(copy(['Пётр', CAR], ['Мария', `${COOK}\n${URGENT}`]))).toEqual([
        from('Пётр', CAR),
        from('Мария', `${COOK}\n${URGENT}`),
      ]);
    }
  });

  it('names a topic over an empty line too', () => {
    for (const copy of [chat, webChat]) {
      const pasted = `${copy(['Мария', COOK], ['Ион', CAR])}\n\n[--- Topic "Жильё" ---]\n\n${copy(['Пётр', FLAT])}`;
      expect(splitPasted(pasted)).toEqual([from('Мария', COOK), from('Ион', CAR), from('Пётр', FLAT)]);
    }
  });
});

describe('splitPasted: ordinary texts with lines of dashes', () => {
  it('parts them at every line, a short text between two of them too', () => {
    for (const line of [SEPARATOR, ...DRAWN]) {
      expect(splitPasted([COOK, 'срочно', FLAT].join(`\n${line}\n`)), line).toEqual([
        from(null, COOK),
        from(null, 'срочно'),
        from(null, FLAT),
      ]);
    }
  });

  it('leaves an advert with a timetable above a chat whole', () => {
    const timetable =
      'Набор на склад, приходите:\n[29.12.2026 10:00] Собеседование: ул. Мира, 1, второй этаж\n' +
      '[30.12.2026 10:00] Собеседование: ул. Гагарина, 7, офис 4';
    for (const copy of [chat, webChat]) {
      expect(splitPasted(`${timetable}\n---\n${copy(['Мария', COOK], ['Пётр', CAR])}`)).toEqual([
        from(null, timetable),
        from('Мария', COOK),
        from('Пётр', CAR),
      ]);
    }
  });

  it('begins a chat of one name below a line, and does not cut its messages at the next lines', () => {
    for (const line of DRAWN) {
      const below = chat(['Мария', COOK], ['Мария', `${CAR}\n${line}\nТел. 069111111`]);
      expect(splitPasted(`${FLAT}\n${line}\n${below}`), line).toEqual([
        from(null, FLAT),
        from('Мария', COOK),
        from('Мария', `${CAR}\nТел. 069111111`),
      ]);
    }
  });
});

describe('splitPasted: a phone under a line in an ordinary paste', () => {
  const welder = 'Ищу работу сварщиком, опыт 10 лет, Германия';
  const phone = 'Тел. 069 111 111';
  const other = 'Тел. 079 222 222';

  it.each(['————————', '-----', '---'])('joins it to the advert above «%s»', (line) => {
    expect(texts(`${welder}\n${line}\n${phone}`)).toEqual([`${welder}\n${phone}`]);
  });

  it('gives each of two adverts its own phone', () => {
    const pasted = `${welder}\n————————\n${phone}\n---\n${FLAT}\n————————\n${other}`;
    expect(texts(pasted)).toEqual([`${welder}\n${phone}`, `${FLAT}\n${other}`]);
  });

  it('joins a line of «Номера телефонов» at the end, and so the phones above it', () => {
    const adverts = [
      [COOK, phone],
      [FLAT, other],
      [CAR, 'Номера телефонов: 068 333 333, 067 444 444'],
    ];
    const pasted = adverts.flat().join('\n————————\n');
    expect(texts(pasted)).toEqual(adverts.map((advert) => advert.join('\n')));
  });

  it('leaves it apart when the advert above has a phone of its own', () => {
    expect(texts(`${welder}, ${phone}\n————————\n${other}`)).toEqual([`${welder}, ${phone}`, other]);
  });

  it('joins nothing in a paste that begins with a phone', () => {
    const pasted = [phone, welder, other, FLAT];
    expect(texts(pasted.join('\n————————\n'))).toEqual(pasted);
  });

  it('leaves apart a short text without a contact and a short advert with it', () => {
    for (const below of ['Звоните!', 'Продаю диван, 069 111 111']) {
      expect(texts(`${welder}\n————————\n${below}`), below).toEqual([welder, below]);
    }
  });

  it.each(['@ana_rabota', 'ana@mail.ru', 't.me/ana_rabota'])('joins any contact as it does a phone: %s', (contact) => {
    for (const line of ['————————', '---']) {
      expect(texts([welder, contact, FLAT, other].join(`\n${line}\n`)), line).toEqual([
        `${welder}\n${contact}`,
        `${FLAT}\n${other}`,
      ]);
    }
  });

  it('does not join a contact to another one', () => {
    const contacts = ['@ana_rabota', '@rabota_md'];
    expect(texts([welder, phone, ...contacts].join('\n————————\n'))).toEqual([`${welder}\n${phone}`, ...contacts]);
  });

  it.each(['Спасибо!', '#работа'])('joins the phones above the last word «%s»', (word) => {
    for (const line of ['————————', '---']) {
      expect(texts([welder, phone, FLAT, other, word].join(`\n${line}\n`)), line).toEqual([
        `${welder}\n${phone}`,
        `${FLAT}\n${other}`,
        word,
      ]);
    }
    // In each stretch, and of the whole paste.
    expect(texts(`${welder}\n————————\n${phone}\n————————\n${word}\n---\n${FLAT}`)).toEqual([
      `${welder}\n${phone}`,
      word,
      FLAT,
    ]);
    // A phone that begins a portion stays there, but the paste still ends with it.
    expect(texts(`${[welder, phone, FLAT, other].join('\n---\n')}\n————————\n${word}`)).toEqual([
      `${welder}\n${phone}`,
      FLAT,
      other,
      word,
    ]);
  });

  it('takes a short first text for an advert', () => {
    expect(texts(['Нужен повар', phone, FLAT, other].join('\n————————\n'))).toEqual([
      `Нужен повар\n${phone}`,
      `${FLAT}\n${other}`,
    ]);
  });

  it('takes a short text with a contact under it for an advert, not for a contact', () => {
    for (const own of [phone, '@ana_rabota']) {
      const sofa = `Диван\n————————\n${own}`;
      const flat = `${FLAT}\n---\n${other}`;
      // It does not go to an advert above that has none.
      expect(texts(`${welder}\n---\n${sofa}\n---\n${flat}`), own).toEqual([
        welder,
        `Диван\n${own}`,
        `${FLAT}\n${other}`,
      ]);
      // A paste that begins with it begins with an advert.
      expect(texts(`${sofa}\n---\n${flat}`), own).toEqual([`Диван\n${own}`, `${FLAT}\n${other}`]);
    }
    expect(texts(['Диван', '@ana_rabota', phone].join('\n————————\n'))).toEqual([`Диван\n@ana_rabota\n${phone}`]);
  });

  it('gives nobody the phone a portion begins with: its advert was not copied', () => {
    const portion = `${FLAT}\n————————\n${other}`;
    expect(texts(`${welder}\n---\n${phone}\n————————\n${portion}`)).toEqual([
      welder,
      phone,
      `${FLAT}\n${other}`,
    ]);
    // Nor if all below it is short.
    expect(texts(`${welder}\n---\n${phone}\n————————\nСдам комнату`)).toEqual([welder, phone, 'Сдам комнату']);
    // Nor if a short word stands above it.
    expect(texts(`${welder}\n---\nПривет\n————————\n${phone}\n————————\n${portion}`)).toEqual([
      welder,
      `Привет\n${phone}`,
      `${FLAT}\n${other}`,
    ]);
    // Alone between two separators it is of the advert above.
    expect(texts(`${welder}\n---\n${phone}\n---\n${portion}`)).toEqual([
      `${welder}\n${phone}`,
      `${FLAT}\n${other}`,
    ]);
  });

  it('reads phones above their adverts as phones below, between a greeting and a contact at the end', () => {
    // The price of the guess, known and accepted: such a paste looks just like one with the phones below, which is
    // far more usual, and any rule that knows it loses the phones of that one.
    const pasted = ['Доброе утро!', phone, COOK, other, FLAT, '@rabota_md'];
    expect(texts(pasted.join('\n---\n'))).toEqual([
      `Доброе утро!\n${phone}`,
      `${COOK}\n${other}`,
      `${FLAT}\n@rabota_md`,
    ]);
  });

  it('joins it to a single message with a header', () => {
    const cook = 'Требуется повар в кафе, полный день\nhttps://maps.app.goo.gl/abc123';
    expect(splitPasted(`[29.12.2026 07:16] Мария: ${cook}\n---\n${phone}`)).toEqual([
      from('Мария', `${cook}\n${phone}`),
    ]);
  });

  it('gives the first advert its phone when the paste ends with an advert without one below', () => {
    for (const last of [FLAT, `${FLAT}. ${other}`]) {
      expect(texts(`${welder}\n————————\n${phone}\n---\n${last}`), last).toEqual([`${welder}\n${phone}`, last]);
    }
  });

  it.each(['————————', '---'])('gives each advert its phone when «%s» parts everything', (line) => {
    expect(texts([welder, phone, FLAT, other].join(`\n${line}\n`))).toEqual([
      `${welder}\n${phone}`,
      `${FLAT}\n${other}`,
    ]);
  });

  it.each(['————————', '---'])('joins nothing in a paste parted by «%s» that ends with an advert', (line) => {
    const pasted = [welder, phone, FLAT];
    expect(texts(pasted.join(`\n${line}\n`))).toEqual(pasted);
  });

  it.each(['————————', '---'])('joins nothing when phones stand above adverts below a greeting («%s»)', (line) => {
    const pasted = ['Доброе утро', phone, welder, other, FLAT];
    expect(texts(pasted.join(`\n${line}\n`))).toEqual(pasted);
  });

  it('keeps a phone apart from the advert above a name without words', () => {
    const above = `${chat(['Мария', COOK])}\nИон, [29.12.2026 06:36]`;
    for (const between of [SEPARATOR, `${SEPARATOR}\n${SEPARATOR}`]) {
      expect(splitPasted(`${above}\n${between}\n${phone}`), between).toEqual([from('Мария', COOK), from(null, phone)]);
    }
  });

  it('gives every advert made at random its own phone below it, and never the phone of another above it', () => {
    const next = numbers(20261231);
    const lines = [SEPARATOR, '————', '-----'];
    for (let i = 0; i < 2000; i++) {
      const adverts = [welder, COOK, FLAT, CAR, SOFA]
        .map((advert) => ({ advert, order: next(1000) }))
        .sort((a, b) => a.order - b.order)
        .slice(0, 2 + next(4))
        .map(({ advert }, j) => ({ advert, phone: `Тел. 069 10${j} 00${j}` }));
      // One kind of line in a paste: with both kinds, a stretch between two «---» may hold an advert and, under a
      // drawn line, the phone of the next one, and that looks like a phone under its advert.
      const line = lines[next(lines.length)];

      const below = adverts.flatMap(({ advert, phone: own }) => [advert, own]).join(`\n${line}\n`);
      expect(texts(below), below).toEqual(adverts.map(({ advert, phone: own }) => `${advert}\n${own}`));

      // Or «---» between the adverts only. Such a portion may begin with the phone of an advert that was not copied,
      // and the advert above it may have none.
      const portions = adverts.map(({ advert, phone: own }, j) => ({
        foreign: j > 0 && next(3) === 0 ? [`Тел. 068 00${j} 00${j}`] : [],
        advert: j === adverts.length - 1 || next(4) > 0 ? [advert, own] : [advert],
      }));
      const cut = portions
        .map(({ foreign, advert }) => [...foreign, ...advert].join('\n————\n'))
        .join(`\n${SEPARATOR}\n`);
      expect(texts(cut), cut).toEqual(portions.flatMap(({ foreign, advert }) => [...foreign, advert.join('\n')]));

      const greeting = next(2) === 0 ? ['Доброе утро'] : [];
      const above = [...greeting, ...adverts.flatMap(({ advert, phone: own }) => [own, advert])].join(`\n${line}\n`);
      const parts = texts(above);
      for (const { advert, phone: own } of adverts) {
        const found = parts.find((part) => part.includes(advert))?.match(/Тел\. [\d ]+/g) ?? [];
        expect(found.filter((number) => number !== own), above).toEqual([]);
      }
    }
  });
});

describe('splitPasted: a contact on its own, as long as an advert', () => {
  const sent = (...messages: [name: string, time: string, text: string][]) =>
    texts(messages.map(([name, time, text]) => `[29.12.2026 ${time}] ${name}: ${text}`).join('\n'));

  it.each([
    'Звоните: 069 111 111',
    'Тел. +373 69 111 111',
    '+373 69 111 111 Мария',
    'Телефон для связи: 069 111 111',
    'Звонить с 9 до 18, можно в Вайбер: 069 111 111',
    '069111111 viber/whatsapp',
    'Sună la numărul 069 111 111',
    'Relaţii şi detalii la telefon: 069 111 111',
    '📞 +373 69 111 111\n📱 @ana_rabota',
    'resurse.umane@compania.md',
    'https://t.me/cafe_hr_manager',
    'Номера телефонов: 069 111 111, 079 222 222',
    "Номери телефонів для зв'язку: 069 111 111, 079 222 222",
    'Інформація: 069 111 111',
    'Інф. 069 111 111',
  ])('goes to the advert above it: %s', (contact) => {
    const cook = `${COOK}\n${contact}`;
    const channel = sent(['Канал', '07:16', COOK], ['Канал', '07:16', contact], ['Канал', '09:30', FLAT]);
    expect(channel).toEqual([cook, FLAT]);
    // In a group, however late.
    expect(sent(['Мария', '07:16', COOK], ['Мария', '08:16', contact], ['Ион', '09:30', FLAT])).toEqual([cook, FLAT]);
    expect(sent(['Мария', '07:16', `${COOK}\n---\n${contact}`], ['Ион', '09:30', FLAT])).toEqual([cook, FLAT]);
    for (const line of [LINE, SEPARATOR]) expect(texts(`${COOK}\n${line}\n${contact}`), line).toEqual([cook]);
  });

  it('stands above its advert where a short one would', () => {
    const [one, two] = ['Звоните: 069 111 111', 'Телефон для связи: 079 222 222'];
    expect(
      sent(['Канал', '07:00', one], ['Канал', '07:01', COOK], ['Канал', '07:20', two], ['Канал', '07:21', FLAT]),
    ).toEqual([`${one}\n${COOK}`, `${two}\n${FLAT}`]);
    expect(sent(['Мария', '07:00', one], ['Мария', '09:00', COOK], ['Ион', '09:30', FLAT])).toEqual([
      `${one}\n${COOK}`,
      FLAT,
    ]);
    // An ordinary paste that begins with a contact is left as it is.
    const pasted = [one, COOK, two, FLAT, '@rabota_md'];
    expect(texts(pasted.join(`\n${LINE}\n`))).toEqual(pasted);
  });

  it.each([
    'Продаю диван, 069 111 111',
    'Сдаю дом, 069 111 111',
    'Нужен повар, 069 111 111',
    'Mobilă nouă, 069 111 111',
    'Детали, телевизор: 069 111 111',
    'Администратор, менеджер: 069 111 111',
    'Реклама, канал: 069 111 111',
    'Інфрачервоний обігрівач, 069 111 111',
  ])('is not a short advert: %s', (advert) => {
    const channel = sent(['Канал', '07:16', COOK], ['Канал', '07:17', advert], ['Канал', '07:30', FLAT]);
    expect(channel).toEqual([COOK, advert, FLAT]);
    expect(texts([COOK, advert, FLAT, '@rabota_md'].join(`\n${LINE}\n`))).toEqual([
      COOK,
      advert,
      `${FLAT}\n@rabota_md`,
    ]);
  });

  const CAFE = 'Требуется повар в кафе, полный день';

  it.each([
    'Набираем водителей, 069 111 111',
    'Продаю телефон, 069 111 111',
    'Ремонт телефонов, 069 111 111',
    'Комната 150 €, 069 111 111',
    'Сварщик, 2500 €, 069 111 111',
    'Vând telefon, 069 111 111',
    'Phone repair, 069 111 111',
    'Диван, цена 3000, 069 111 111',
    'BMW X5, цена 5000, 069 111 111',
    'Диван, ціна 3000, 069 111 111',
    'Vînd telefon, 069 111 111',
    'Продажа телефонов, 069 111 111',
    'Здаються номери, 069 111 111',
    'Ремонт телефонів, 069 111 111',
    'Питание, проживание: 069 111 111',
    'Чехлы для телефонов, 069 111 111',
  ])('is not a short advert with a word of a deal or a sign of money: %s', (advert) => {
    expect(sent(['Канал', '09:00', CAFE], ['Канал', '12:00', advert])).toEqual([CAFE, advert]);
  });

  it.each([
    'Звоните: 069 111 111, Мария',
    'Цена 300 €, 069 111 111',
    'Цена 300 евро, 069 111 111',
    'Preț 300 €, 069 111 111',
    'Ціна 300 €, 069 111 111',
    'Дзвоніть: 069 111 111, Марія',
    'Телефонуйте: 069 111 111, Марія',
    "Для зв'язку: 069 111 111, Марія",
    'Для звʼязку: 069 111 111, Марія',
    'Інформація: 069 111 111, Марія',
    'Інф. 069 111 111, Марія',
  ])('goes to the advert above it with a price or the words said at a phone: %s', (contact) => {
    expect(sent(['Канал', '09:00', CAFE], ['Канал', '12:00', contact])).toEqual([`${CAFE}\n${contact}`]);
  });

  it.each([
    ['Диван, стоимость 3000, 069 111 111', 'Стоимость 300 €, 069 111 111'],
    ['Диван, вартість 3000, 069 111 111', 'Вартість 300 €, 069 111 111'],
    ['Canapea, pretul 3000, 069 111 111', 'Pretul 300 €, 069 111 111'],
    ['Sofa, price 3000, 069 111 111', 'Price 300 €, 069 111 111'],
  ])('takes a word of price behind a thing for an advert, in front for a phone: %s', (advert, contact) => {
    expect(sent(['Канал', '09:00', CAFE], ['Канал', '12:00', advert])).toEqual([CAFE, advert]);
    expect(sent(['Канал', '09:00', CAFE], ['Канал', '12:00', contact])).toEqual([`${CAFE}\n${contact}`]);
  });

  it.each([
    'Vinde telefon, 069 111 111',
    'Vindem telefon, 069 111 111',
    'Vinzare telefon, 069 111 111',
    'Vindem canapea, 069 111 111',
  ])('knows the Romanian words of a sale: %s', (advert) => {
    expect(sent(['Канал', '09:00', CAFE], ['Канал', '12:00', advert])).toEqual([CAFE, advert]);
  });

  it('does not turn off the phones of a paste that begins with a short advert', () => {
    const hiring = 'Набираем водителей, 069 111 111';
    const room = 'Сдаётся комната рядом с парком';
    const pasted = [hiring, CAFE, '079 222 222', room, '068 333 333'].join(`\n${LINE}\n`);
    expect(texts(pasted)).toEqual([hiring, `${CAFE}\n079 222 222`, `${room}\n068 333 333`]);
  });

  it.each([
    ['Набираем водителей, 069 111 111', `${CAFE}, звоните 069 111 111`],
    ['Продаю холодильник, почти новый, 069 111 111', 'Продаю телефон, 069 111 111'],
  ])('keeps apart two adverts of one person in a group: %s', (first, next) => {
    expect(sent(['Ана', '09:00', first], ['Ана', '09:01', next], ['Ион', '09:30', FLAT])).toEqual([first, next, FLAT]);
  });

  it('is shorter than a hundred characters', () => {
    const [longest, longer] = [99, 100].map((length) => '069 111 111'.padEnd(length, '!'));
    expect(texts(`${COOK}\n---\n${longest}`)).toEqual([`${COOK}\n${longest}`]);
    expect(texts(`${COOK}\n---\n${longer}`)).toEqual([COOK, longer]);
  });

  it('does not slow down a paste of nothing else', () => {
    const contact = 'Звоните: 069 111 111';
    for (const part of [
      `${contact}\n---\n`,
      `${contact}\n————\n`,
      `[29.12.2026 06:35] a: ${contact}\n`,
      `[29.12.2026 06:35] a: Переслано от Ион\n${contact}\n`,
      `[29.12.2026 06:35] a: ${contact}\n[29.12.2026 06:35] a: ${COOK}\n[29.12.2026 06:35] b: ${contact}\n`,
    ]) {
      const pasted = part.repeat(Math.floor(300_000 / part.length));
      const time = bestTime(() => {
        splitPasted(pasted);
        splitPasted(`${COOK}\n---\n${pasted}`);
      });
      expect(time, JSON.stringify(part)).toBeLessThan(2000);
    }
  });
});

describe('splitPasted: a writer on a line of their own', () => {
  const MARIA = 'Мария, [29.12.2026 06:35]';
  const ION = 'Ион, [29.12.2026 06:36]';

  it('takes a drawn line for text of the message', () => {
    const parts = [from('Мария', `${COOK}\nТел. 069111111`), from('Ион', `${CAR}. Тел. 079222222`)];
    const ion = `${ION}\n${CAR}. Тел. 079222222`;
    expect(splitPasted(`${MARIA}\n${COOK}\n${LINE}\nТел. 069111111\n\n${ion}`)).toEqual(parts);
    // The line right below the name.
    expect(splitPasted(`${MARIA}\n${LINE}\n${COOK}\nТел. 069111111\n\n${ion}`)).toEqual(parts);
  });

  it('drops the last message when it is a picture without words', () => {
    expect(splitPasted(`${webChat(['Мария', COOK], ['Ион', CAR])}\n\nАна, [29.12.2026 06:40]`)).toEqual([
      from('Мария', COOK),
      from('Ион', CAR),
    ]);
  });

  it('drops a message a separator left without its text', () => {
    const ion = `${ION}\n${CAR}`;
    expect(splitPasted(`${MARIA}\n---\n${FLAT}\n\n${ion}`)).toEqual([from(null, FLAT), from('Ион', CAR)]);
    expect(splitPasted(`${MARIA}\n---\nТел. 069111111\n\n${ion}`)).toEqual([
      from(null, 'Тел. 069111111'),
      from('Ион', CAR),
    ]);
  });
});

describe('splitPasted: portions of a chat with separators between', () => {
  it('gives a phone a portion begins with to the advert of the same writer above', () => {
    const above = chat(['Ион', CAR], ['Мария', COOK]);
    expect(splitPasted(`${above}\n---\n${chat(['Мария', '069 123 456'], ['Пётр', FLAT])}`)).toEqual([
      from('Ион', CAR),
      from('Мария', `${COOK}\n069 123 456`),
      from('Пётр', FLAT),
    ]);
    expect(splitPasted(`${above}\n---\n${chat(['Ион', '069 123 456'], ['Пётр', FLAT])}`)).toEqual([
      from('Ион', CAR),
      from('Мария', COOK),
      from('Ион', '069 123 456'),
      from('Пётр', FLAT),
    ]);
  });

  const PHONE = 'Тел. 069111111';
  const DRIVER = `${CAR}. Тел. 079222222`;

  it('gives a phone below a separator back to the message it was cut from', () => {
    for (const copy of [chat, webChat]) {
      expect(splitPasted(copy(['Пётр', FLAT], ['Мария', `${COOK}\n---\n${PHONE}`], ['Ион', DRIVER]))).toEqual([
        from('Пётр', FLAT),
        from('Мария', `${COOK}\n${PHONE}`),
        from('Ион', DRIVER),
      ]);
    }
    expect(splitPasted(chat(['Мария', `${COOK}\n---\n${PHONE}`], ['Ион', DRIVER]))).toEqual([
      from('Мария', `${COOK}\n${PHONE}`),
      from('Ион', DRIVER),
    ]);
    // One message with its writer on a line of their own is not a chat yet, but below it there is one.
    expect(splitPasted(webChat(['Мария', `${COOK}\n---\n${PHONE}`], ['Ион', DRIVER]))).toEqual([
      from(null, `Мария, [29.12.2026 06:35]\n${COOK}\n${PHONE}`),
      from('Ион', DRIVER),
    ]);
  });

  it('gives the text below a separator apart when it may be another advert', () => {
    for (const [above, below] of [
      [COOK, FLAT],
      // It has a phone already.
      [`${COOK}. ${PHONE}`, 'Тел. 078333333'],
    ]) {
      expect(splitPasted(chat(['Мария', `${above}\n---\n${below}`], ['Ион', DRIVER]))).toEqual([
        from('Мария', above),
        from(null, below),
        from('Ион', DRIVER),
      ]);
    }
    // At the end of the paste it is under her advert: apart it was no advert and was dropped as too short.
    expect(splitPasted(`${chat(['Мария', COOK])}\n---\n${PHONE}`)).toEqual([from('Мария', `${COOK}\n${PHONE}`)]);
  });

  it('does not give it to the writer above one whose words are all below the separator', () => {
    const cut: Sent[] = [['Ион', COOK], ['Мария', `\n---\n${PHONE}`], ['Пётр', CAR]];
    expect(splitPasted(chat(...cut))).toEqual([from('Ион', COOK), from(null, PHONE), from('Пётр', CAR)]);
    expect(splitPasted(webChat(...cut))).toEqual([
      from(null, `Ион, [29.12.2026 06:35]\n${COOK}\n\nМария, [29.12.2026 06:36]`),
      from(null, PHONE),
      from('Пётр', CAR),
    ]);
  });

  it('parts what is left of a chat below a separator, of one name or of short messages', () => {
    const cook: Sent = ['Мария', `${COOK}\n---\n${PHONE}`];
    const others: Sent[][] = [
      [['Ион', DRIVER], ['Ион', `${FLAT}. Тел. 078333333`]],
      [['Ион', 'Ещё нужен?'], ['Пётр', 'Да'], ['Ион', 'Спасибо']],
    ];
    for (const left of others) {
      expect(splitPasted(chat(cook, ...left))).toEqual([
        from('Мария', `${COOK}\n${PHONE}`),
        ...left.map(([name, text]) => from(name, text)),
      ]);
    }
  });
});

describe('splitPasted: chats made at random', () => {
  /** A chat with dashes anywhere, and its lines with the owner of each. In a channel every advert has its own. */
  function randomChat(next: (below: number) => number) {
    const isChannel = next(2) === 0;
    const isWeb = next(2) === 0;
    const dashes = [...DRAWN, SEPARATOR, '—-', '- - -'];
    const written: [line: string, owner: string][] = [];
    const messages = Array.from({ length: 2 + next(6) }, (_, i) => {
      const who = isChannel ? i : next(3);
      const name = isChannel ? 'Работа Кишинёв' : ['Мария', 'Ион', 'Пётр'][who];
      // A message without lines is a picture.
      const texts = Array.from({ length: next(4) }, (_line, j) =>
        isChannel || next(3) > 0 ? `Нужен повар в кафе у вокзала, смена ${i}-${j}` : `Срочно ${i}-${j}`,
      );
      // In a channel every advert has a phone; a person does not write theirs every time.
      if (isChannel ? texts.length > 0 : next(3) > 0) texts.splice(next(texts.length + 1), 0, `Тел. 06911111${who}`);
      const lines = texts.flatMap((text, j) => {
        written.push([text, isChannel ? `${name} ${i}` : name]);
        if (next(4) === 0) return [dashes[next(dashes.length)], text];
        return j > 0 && next(4) === 0 ? ['', text] : [text];
      });
      if (next(4) === 0) lines.push(dashes[next(dashes.length)]);
      const stamp = `29.12.2026 07:1${i}`;
      return `${isWeb ? `${name}, [${stamp}]\n` : `[${stamp}] ${name}: `}${lines.join('\n')}`;
    });
    return { pasted: messages.join(isWeb ? '\n\n' : '\n'), written, isChannel };
  }

  it('leaves every line with its writer and loses none', () => {
    const next = numbers(20261229);
    for (let i = 0; i < 3000; i++) {
      const { pasted, written, isChannel } = randomChat(next);
      const owners = new Map(written);
      const parts = splitPasted(pasted).map(({ author, text }) => ({
        author,
        lines: text.split('\n').filter((line) => owners.has(line)),
      }));
      expect(parts.flatMap(({ lines }) => lines), pasted).toEqual(written.map(([line]) => line));
      for (const { author, lines } of parts) {
        const whose = new Set(lines.map((line) => owners.get(line)));
        if (author !== null && !isChannel) whose.add(author);
        expect(whose.size, pasted).toBeLessThanOrEqual(1);
      }
    }
  });

  it('gives every advert of a channel the phone sent under it, and no other', () => {
    const next = numbers(20261230);
    const two = (value: number) => String(value).padStart(2, '0');
    const clock = (minute: number) => `${two(7 + Math.floor(minute / 60))}:${two(minute % 60)}`;
    for (let i = 0; i < 1500; i++) {
      const sent: string[] = [];
      let minute = 0;
      const send = (text: string) => sent.push(`[29.12.2026 ${clock(minute)}] Канал: ${text}`);
      // The paste may begin with the phone of the advert that was not copied.
      if (next(2) === 0) send('Тел. 068 000 000');
      const phones = Array.from({ length: 2 + next(5) }, (_, j) => {
        minute += 2 + next(9);
        const detail = ['', ', https://cafe.md/job', ', hr@firma.md', ', 1500-2000 €'][next(4)];
        const advert = `Нужен повар в кафе у вокзала, смена №${j}${detail}`;
        const phone = `069 10${j} 00${j}`;
        if (next(4) === 0) {
          send(`${advert}, тел. ${phone}`);
        } else {
          send(advert);
          minute += next(2);
          send(`${next(2) === 0 ? 'Тел.' : 'Телефон для связи:'} ${phone}`);
        }
        if (next(4) === 0) send(`Тел. 079 20${j} 00${j}`);
        return [phone];
      });
      // Nor need the phone of the last advert be there.
      if (next(3) === 0) {
        minute += 2 + next(9);
        send(`Нужен повар в кафе у вокзала, смена №${phones.length}`);
        phones.push([]);
      }
      const pasted = sent.join('\n');
      const parts = texts(pasted);
      phones.forEach((own, j) => {
        const part = parts.find((text) => text.includes(`смена №${j}`));
        expect(part?.match(/0\d\d \d{3} \d{3}/g) ?? [], pasted).toEqual(own);
      });
    }
  });
});
