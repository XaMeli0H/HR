import { describe, expect, it } from 'vitest';
import { csvMoney, toCsv } from './csv';

const BOM = '﻿';

describe('toCsv', () => {
  it('starts with a BOM, uses ; and CRLF, and ends with a line break', () => {
    expect(toCsv(['A', 'B'], [['x', 1]])).toBe(`${BOM}A;B\r\nx;1\r\n`);
  });

  it('keeps Cyrillic and writes null as an empty cell', () => {
    expect(toCsv(['Имя', 'Заметка'], [['Иван', null]])).toBe(`${BOM}Имя;Заметка\r\nИван;\r\n`);
  });

  it('quotes cells with ; , " CR or LF and doubles inner quotes', () => {
    const csv = toCsv(['h'], [['a;b'], ['a,b'], ['say "hi"'], ['line1\nline2'], ['line1\r\nline2']]);
    expect(csv).toBe(`${BOM}h\r\n"a;b"\r\n"a,b"\r\n"say ""hi"""\r\n"line1\nline2"\r\n"line1\r\nline2"\r\n`);
  });

  it('quotes header cells too', () => {
    expect(toCsv(['a;b'], [])).toBe(`${BOM}"a;b"\r\n`);
  });

  it('prefixes a quote to string cells that could be read as a formula', () => {
    const csv = toCsv(['h'], [['=1+1'], ['+7'], ['-cmd'], ['@SUM(A1)'], ['\tx'], ['\rx'], ['safe=1']]);
    expect(csv).toBe(`${BOM}h\r\n'=1+1\r\n'+7\r\n'-cmd\r\n'@SUM(A1)\r\n'\tx\r\n"'\rx"\r\nsafe=1\r\n`);
  });

  it('writes numbers as is and never guards typed cells', () => {
    expect(toCsv(['h'], [[-5], [0], [{ money: -885500 }]])).toBe(`${BOM}h\r\n-5\r\n0\r\n"-8855,00"\r\n`);
  });

  it('guards every string cell with no content sniffing, even "-5" or "-8855.00"', () => {
    expect(toCsv(['h'], [['-5'], ['=1+1'], ['-8855.00']])).toBe(`${BOM}h\r\n'-5\r\n'=1+1\r\n'-8855.00\r\n`);
  });

  it('writes money cells with a decimal comma, quoted because of the comma', () => {
    expect(toCsv(['h'], [[{ money: 1175500 }, { money: 5 }, { money: 0 }, { money: -5 }]])).toBe(
      `${BOM}h\r\n"11755,00";"0,05";"0,00";"-0,05"\r\n`,
    );
  });
});

describe('csvMoney', () => {
  it('formats minor units with a comma and two digits, without floats', () => {
    expect(csvMoney(1175500)).toBe('11755,00');
    expect(csvMoney(0)).toBe('0,00');
    expect(csvMoney(5)).toBe('0,05');
    expect(csvMoney(100)).toBe('1,00');
    expect(csvMoney(123456789012)).toBe('1234567890,12');
  });

  it('handles negatives, including amounts under one unit', () => {
    expect(csvMoney(-885500)).toBe('-8855,00');
    expect(csvMoney(-5)).toBe('-0,05');
    expect(csvMoney(-101)).toBe('-1,01');
  });
});
