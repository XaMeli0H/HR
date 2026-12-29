import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { bestTime } from '@/test/speed';
import { MAX_TEXT_LENGTH } from './const';
import { takeContacts } from './contacts';
import { contactsHash, findContacts, fingerprint, textHash } from './fingerprint';
import { foldText } from './text';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

describe('takeContacts', () => {
  it('says whether there is certainly a phone', () => {
    for (const text of ['+373 69 123 456', 'тел. 069 123 456', '8 (916) 123-45-67', '123456789']) {
      expect(takeContacts(text).hasPhone, text).toBe(true);
    }
    for (const text of ['https://maps.app.goo.gl/abc123', 'hr@firma.md', '@cafe_md', '1500-2000 €', '5/2 1500-2000']) {
      expect(takeContacts(text).hasPhone, text).toBe(false);
    }
  });
});

describe('findContacts', () => {
  it('normalises links: no protocol, no www, no trailing slashes and punctuation', () => {
    expect(findContacts('https://www.T.me/ivan_rent/')).toEqual(['l:t.me/ivan_rent']);
    expect(findContacts('смотрите (http://example.com/flat/7).')).toEqual(['l:example.com/flat/7']);
    expect(findContacts('www.example.md, t.me/anna и wa.me/37369123456!')).toEqual([
      'l:example.md',
      'l:t.me/anna',
      'l:wa.me/37369123456',
    ]);
  });

  it('does not take a part of another word for a bare t.me link', () => {
    expect(findContacts('chat.me/abc')).toEqual([]);
    expect(findContacts('my-t.me/abc')).toEqual([]);
  });

  it('finds a bare t.me link typed right after a full stop', () => {
    expect(findContacts('Пишите.t.me/ivan')).toEqual(['l:t.me/ivan']);
    expect(findContacts('Пишите.wa.me/37369123456')).toEqual(['l:wa.me/37369123456']);
  });

  it('does not take a link with nothing in it for a contact', () => {
    expect(findContacts('сайт http://... или www.')).toEqual([]);
  });

  it('finds e-mails without taking them for handles', () => {
    expect(findContacts('Пишите Ivan.Petrov+job@mail.example.ru.')).toEqual(['e:ivan.petrov+job@mail.example.ru']);
  });

  it('finds @handles of three characters and more', () => {
    expect(findContacts('тг: @Ivan_Rent, (@abc)')).toEqual(['h:abc', 'h:ivan_rent']);
    expect(findContacts('@ab и буква@rent')).toEqual([]);
  });

  it('normalises phones to their last eight digits: the country code or the zero before them may be left out', () => {
    expect(findContacts('+373 69 123 456')).toEqual(['p:69123456']);
    expect(findContacts('тел. 069 123 456')).toEqual(['p:69123456']);
    expect(findContacts('тел. 0151/1234567')).toEqual(['p:11234567']);
    expect(findContacts('8 (916) 123-45-67')).toEqual(['p:61234567']);
  });

  it('does not take dates, price ranges and areas for phones', () => {
    expect(findContacts('с 12.05.2026, цена 1500-2000, 2 комнаты 45 м2')).toEqual([]);
  });

  it('takes from 9 to 15 digits', () => {
    expect(findContacts('12345678')).toEqual([]);
    expect(findContacts('123456789')).toEqual(['p:23456789']);
    expect(findContacts('123456789012345')).toEqual(['p:89012345']);
    expect(findContacts('1234567890123456')).toEqual([]);
    expect(findContacts('1234 5678 9012 3456')).toEqual([]);
  });

  it('allows no more than two separators between digits, unless a phone begins before them', () => {
    expect(findContacts('12345 - 67890')).toEqual([]);
  });

  it('returns each contact once, sorted, and does not read a phone inside a link twice', () => {
    const text = '@zed +373 69 123 456, 373-69-123-456 a@b.md wa.me/37369123456';
    expect(findContacts(text)).toEqual(['e:a@b.md', 'h:zed', 'l:wa.me/37369123456', 'p:69123456']);
  });

  it('does not join numbers over a contact between them', () => {
    expect(findContacts('офис 045 @ivan 300 400')).toEqual(['h:ivan']);
  });
});

/** A text, its phones with all their digits, the words left without them. */
const NUMBERS: [text: string, phones: string[], words: string][] = [
  ['+373 69 123 456', ['37369123456'], ''],
  ['0151/1234567', ['01511234567'], ''],
  ['8 (916) 123-45-67', ['89161234567'], ''],
  ['373-69-123-456', ['37369123456'], ''],
  ['069-123-456', ['069123456'], ''],
  ['022 300-400-500', ['022300400500'], ''],
  ['+49 1500-2000 300', ['4915002000300'], ''],
  ['123456789', ['123456789'], ''],
  ['123456789012345', ['123456789012345'], ''],
  ['1234567890123456', [], '1234567890123456'],
  ['12345678', [], '12345678'],
  // prices, ranges, times
  ['12.05.2026, 1500-2000, 2 комнаты 45 м2', [], '12 05 2026 1500 2000 2 комнаты 45 м2'],
  ['зарплата 10000-15000 лей', [], 'зарплата 10000 15000 лей'],
  ['зарплата 10 000-15 000 лей', [], 'зарплата 10 000 15 000 лей'],
  ['зп 10000 -15000 лей', [], 'зп 10000 15000 лей'],
  ['з/п 80000-120000 руб', [], 'з п 80000 120000 руб'],
  ['з/п 100 000-150 000 руб', [], 'з п 100 000 150 000 руб'],
  ['оплата 9000-12000 лей', [], 'оплата 9000 12000 лей'],
  ['Комнаты 1200/1500/1800 евро', [], 'комнаты 1200 1500 1800 евро'],
  ['1 050 000-1 200 000 лей', [], '1 050 000 1 200 000 лей'],
  ['1 050 000/1 200 000 лей', [], '1 050 000 1 200 000 лей'],
  ['Работа вахтой 60/30 зп 2500/3000', [], 'работа вахтой 60 30 зп 2500 3000'],
  ['Возраст 25-35, рост 170-180, зп 1500-2000', [], 'возраст 25 35 рост 170 180 зп 1500 2000'],
  ['график 5/2 8:00-17:00 зп 15000', [], 'график 5 2 8 00 17 00 зп 15000'],
  ['Сдаю 2-комн. кв. 54/32/9 5/9 этаж 300 евро', [], 'сдаю 2 комн кв 54 32 9 5 9 этаж 300 евро'],
  ['54/32/9 3/5 1985 г', [], '54 32 9 3 5 1985 г'],
  ['ул. Штефан чел Маре 1/2/3, 5 этаж', [], 'ул штефан чел маре 1 2 3 5 этаж'],
  ['с 2019 по 2021', [], 'с 2019 по 2021'],
  ['ID 123456789012345678', [], 'id 123456789012345678'],
  // as long as a phone, but the pay may be in it, after a schedule, an age or a time: stays in the words
  ['график 5/2 1500-2000 евро', ['215002000'], 'график 5 2 1500 2000 евро'],
  ['смена 8-20 500-600 лей', ['820500600'], 'смена 8 20 500 600 лей'],
  ['график 5/2 8:00-17:00 8000-10000 лей', [], 'график 5 2 8 00 17 00 8000 10000 лей'],
  ['8.00-17.00 8000-10000 лей', [], '8 00 17 00 8000 10000 лей'],
  ['возраст 18-35 1500-2000 евро', ['183515002000'], 'возраст 18 35 1500 2000 евро'],
  ['тел 916 123-45-67', ['9161234567'], 'тел 916 123 45 67'],
  ['цена 10 000 69123456', ['1000069123456'], 'цена 10 000 69123456'],
  ['373 69 123 456 300 евро', ['37369123456300'], '373 69 123 456 300 евро'],
  ['оклады 8 000 9 500 12 000 лей', ['8000950012000'], 'оклады 8 000 9 500 12 000 лей'],
  ['оклад 9 500 12 000 22 дня', ['95001200022'], 'оклад 9 500 12 000 22 дня'],
  ['смена 8 1500-2000 22 дня', ['81500200022'], 'смена 8 1500 2000 22 дня'],
  ['залог 0 1500-2000 евро', ['015002000'], 'залог 0 1500 2000 евро'],
  // certainly a phone: taken out of the words beside it
  ['тел 7 916 123-45-67', ['79161234567'], 'тел'],
  ['тел 0 (722) 123 456', ['0722123456'], 'тел'],
  // one contact per line
  ['Цена 500\n069123456', ['069123456'], 'цена 500'],
  ['Kaltmiete 1200\n0151 12345678', ['015112345678'], 'kaltmiete 1200'],
  ['Тел:\n069123456\n079000111', ['069123456', '079000111'], 'тел'],
  ['8 916 123 45 67\n8 926 765 43 21', ['89161234567', '89267654321'], ''],
  ['Цена 500\r069123456', ['069123456'], 'цена 500'],
  ['Цена 500\r\n069123456', ['069123456'], 'цена 500'],
  ['Цена 500\u2028069123456', ['069123456'], 'цена 500'],
  ['Цена 500\u2029069123456', ['069123456'], 'цена 500'],
  // wide gaps and dots
  ['0151 / 12345678', ['015112345678'], ''],
  ['0722 - 123 - 456', ['0722123456'], ''],
  ['0722.123.456', ['0722123456'], ''],
  ['069.12.34.56', ['069123456'], ''],
  ['+373.69.123.456', ['37369123456'], ''],
  ['+49 30 12345 -678', ['493012345678'], ''],
  ['(069) - 123456', [], '069 123456'],
  ['069.123.456.7', [], '069 123 456 7'],
  ['1.069.123.456 лей', [], '1 069 123 456 лей'],
  ['12345 - 67890', [], '12345 67890'],
  ['10000 - 15000', [], '10000 15000'],
  // next to another number
  ['45000 069 123 456', ['069123456'], '45000'],
  ['069123456/069654321', ['069123456', '069654321'], ''],
  ['цена 300 069123456', ['069123456'], 'цена 300'],
  ['цена 350 069 123 456', ['069123456'], 'цена 350'],
  ['цена 300 0 69 123 456', ['069123456'], 'цена 300'],
  ['цена 300 00373 69 123 456', ['0037369123456'], 'цена 300'],
  ['цена 1500 37369123456', ['37369123456'], 'цена 1500'],
  ['069 123 456 / 079 000 111', ['069123456', '079000111'], ''],
  ['(069) 123 456 (079) 000 111', ['069123456', '079000111'], ''],
  ['+373 69 123 456 / 022 123 456', ['37369123456', '022123456'], ''],
  ['+373 69 123 456 022 123 456', ['37369123456', '022123456'], ''],
  ['+34 691 234 567 692345678', ['34691234567', '692345678'], ''],
  ['37369123456 37379000111', ['37369123456', '37379000111'], ''],
  ['+37369123456/+37379000111', ['37369123456', '37379000111'], ''],
  ['069123456 2 комнаты', ['069123456'], '2 комнаты'],
  ['069 123 456 - 24/7', ['069123456'], '24 7'],
  ['45 м2 069123456', ['069123456'], '45 м2'],
  ['1000/1200 069123456', ['069123456'], '1000 1200'],
  ['100 000-150 000 069 123 456', ['069123456'], '100 000 150 000'],
  ['+373 69 123 456 10:00-18:00', ['37369123456'], '10 00 18 00'],
  ['Цена 1 500 000, тел 079-12-34-56', ['079123456'], 'цена 1 500 000 тел'],
  // a country code and the zero after it
  ['+49 (0)30 1234 5678', ['4903012345678'], ''],
  ['+49 (0) 30 1234 5678', ['4903012345678'], ''],
  ['0049 30 12345678', ['00493012345678'], ''],
  ['0049 (0)30 1234567', ['00490301234567'], ''],
  ['+49 30/1234567', ['49301234567'], ''],
  ['+49 15112345678', ['4915112345678'], ''],
  ['+49 015112345678', ['49015112345678'], ''],
  ['+373 (69) 123-456', ['37369123456'], ''],
  // dates
  ['Выезд 12/05/2026 10:00', [], 'выезд 12 05 2026 10 00'],
  ['Start 2026-05-12 10:00', [], 'start 2026 05 12 10 00'],
  ['Выезд 12/05/2026 2 места', [], 'выезд 12 05 2026 2 места'],
  ['Выезд 2026-05-12 2 места', [], 'выезд 2026 05 12 2 места'],
  ['Выезд 12/05/2026 069 123 456', ['069123456'], 'выезд 12 05 2026'],
  ['в 10 12/05/2026', [], 'в 10 12 05 2026'],
  ['с 01/05-15/05/2026', [], 'с 01 05 15 05 2026'],
  ['с 01/05/2026-15/05/2026', [], 'с 01 05 2026 15 05 2026'],
  ['12/05/26 069 123 456', ['069123456'], '12 05 26'],
  ['с 05/12/26 10 000 лей', [], 'с 05 12 26 10 000 лей'],
  ['12.05.26 069123456', ['069123456'], '12 05 26'],
  ['12.05 069123456', ['069123456'], '12 05'],
  ['069 123 456 12.05.2026', ['069123456'], '12 05 2026'],
  ['12-05-2026', [], '12 05 2026'],
  ['2026/5/2 3 места', [], '2026 5 2 3 места'],
  // ways of writing in other countries
  ['691 234 567', ['691234567'], '691 234 567'],
  ['691 234 567 / 692 345 678', ['691234567', '692345678'], '691 234 567 692 345 678'],
  ['691 234 567/692 345 678', ['691234567', '692345678'], '691 234 567 692 345 678'],
  ['8 800 500-50-50', ['88005005050'], ''],
  ['8 900 100-20-00', ['89001002000'], ''],
  ['0 800 12345', ['080012345'], ''],
  ['07700 900123', ['07700900123'], ''],
  ['0722 012 345', ['0722012345'], ''],
  ['0664 123456789', ['0664123456789'], ''],
  ['0 69 123 456', ['069123456'], ''],
  ['022/12-34-56', ['022123456'], ''],
  ['022/123-456', ['022123456'], ''],
  ['030/1234 5678', ['03012345678'], ''],
];

describe('phones among other numbers', () => {
  it.each(NUMBERS)('%j', (text, phones, words) => {
    expect(findContacts(text)).toEqual(phones.map((digits) => `p:${digits.slice(-8)}`).sort());
    expect(textHash(text)).toBe(sha256(words || foldText(text)));
  });

  // Far longer than any advert: there a pattern that rescans the text takes many seconds.
  const length = 30 * MAX_TEXT_LENGTH;
  const parts = '1|1 |1 234|123 |0 |069 |100-|1 000 |1:1|+1|1---|12/05/2026 |12/05/20'.split('|');
  const worst: [string, () => string][] = [
    ...parts.map((part): [string, () => string] => [JSON.stringify(part), () => part.repeat(length / part.length)]),
    ["'1 000' and x", () => `${'1 000'.repeat(length / 5)}x`],
    ["'1 ' and :1", () => `${'1 '.repeat(length / 2)}:1`],
    ["069 and '.123'", () => `069${'.123'.repeat(length / 4)}`],
    ["069, '.123' and .1", () => `069${'.123'.repeat(length / 4)}.1`],
    // one such character folds to four apostrophes
    ['a link of ⁗', () => `http://${'⁗'.repeat(length)}x`],
  ];

  it.each(worst)('reads a long text fast, whatever is in it: %s', (_, build) => {
    const text = build();
    expect(bestTime(() => textHash(text))).toBeLessThan(2000);
  });
});

describe('textHash', () => {
  const advert = 'Сдаётся квартира в центре, 1500 евро. Тел. +373 69 123 456';

  it('is a sha256 of the words', () => {
    expect(textHash('Привет,  мир!')).toBe(sha256('привет мир'));
  });

  it('ignores case, ё, punctuation, spacing and contacts', () => {
    const other = 'СДАЕТСЯ   квартира в центре — 1500 евро!!!\nтел +373 79 000 111, t.me/owner @owner x@y.md';
    expect(textHash(other)).toBe(textHash('Сдаётся квартира в центре 1500 евро тел'));
    expect(textHash(advert)).toBe(textHash('сдается квартира в центре (1500 евро) тел: https://example.com/1'));
  });

  it('differs for another word and for another price', () => {
    expect(textHash(advert)).not.toBe(textHash(advert.replace('квартира', 'комната')));
    expect(textHash(advert)).not.toBe(textHash(advert.replace('1500', '2000')));
  });

  it('tells C++ from C#, and ignores a plus or a hash anywhere but right after a letter', () => {
    expect(textHash('Нужен программист C++')).not.toBe(textHash('Нужен программист C#'));
    expect(textHash('Нужен программист C++, срочно')).toBe(textHash('нужен программист c++ срочно'));
    expect(textHash('#работа, опыт 5+ лет')).toBe(textHash('Работа: опыт 5 лет'));
  });

  it('keeps adverts made of contacts only apart', () => {
    expect(textHash('+373 69 123 456')).not.toBe(textHash('+373 79 000 111'));
  });
});

describe('marks of a messenger', () => {
  const ADVERT = 'Сдаётся светлая квартира в центре города, две комнаты.';

  it('do not change what an advert is known by', () => {
    for (const contacts of ['', ' Тел. 069111111']) {
      const plain = fingerprint(`${ADVERT}${contacts}`);
      // Pasted on a computer in another language, and with a plan of the flat.
      expect(fingerprint(`[ Фото ]\n${ADVERT}${contacts}`)).toEqual(plain);
      expect(fingerprint(`[ Photo ]\n${ADVERT}${contacts}\n[ Файл : план.pdf ]`)).toEqual(plain);
    }
    expect(fingerprint('[ Фото ]\n069 123 456')).toEqual(fingerprint('069 123 456'));
  });

  it('may hold a contact', () => {
    expect(findContacts('[ Файл : 069123456.pdf ]')).toEqual(['p:69123456']);
    expect(contactsHash(`${ADVERT}\n[ Файл : 069123456.pdf ]`)).toBe(contactsHash('069123456'));
  });

  it('are not an advert in brackets', () => {
    expect(textHash('[ Сдаю комнату, 200 евро ]')).toBe(textHash('Сдаю комнату, 200 евро'));
  });
});

describe('contactsHash', () => {
  it('is null without contacts', () => {
    expect(contactsHash('Сдаётся квартира в центре, 1500 евро')).toBeNull();
  });

  it('does not depend on the order and writing of the contacts', () => {
    expect(contactsHash('+373 69 123 456, @owner')).toBe(contactsHash('@Owner тел 373-69-123-456'));
  });

  it('is a sha256 of the contacts and differs for another phone', () => {
    expect(contactsHash('@owner +373 69 123 456')).toBe(sha256('h:owner\np:69123456'));
    expect(contactsHash('+373 69 123 456')).not.toBe(contactsHash('+373 69 123 457'));
  });

  it('is the same for a phone with the country code and without', () => {
    expect(contactsHash('+373 69 123 456')).toBe(contactsHash('069 123 456'));
  });
});

describe('fingerprint', () => {
  it('gives everything an advert is known by at once', () => {
    expect(fingerprint('Новая вакансия: https://example.com/jobs/1, +373 69 123 456')).toEqual({
      textHash: sha256('новая вакансия'),
      contactsHash: sha256('l:example.com/jobs/1\np:69123456'),
    });
  });

  it('of nothing but contacts is told by the whole text, and without contacts has no hash of them', () => {
    expect(fingerprint('+373 69 123 456').textHash).toBe(sha256('+373 69 123 456'));
    expect(fingerprint('Привет, мир!')).toEqual({
      textHash: sha256('привет мир'),
      contactsHash: null,
    });
  });
});
