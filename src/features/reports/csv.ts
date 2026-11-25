/** CSV for Excel with Russian/Romanian regional settings: BOM, `;` delimiter, CRLF. */
const BOM = '﻿';
const DELIMITER = ';';
const EOL = '\r\n';

export type CsvCell = string | number | null;

/** A plain negative decimal such as a negative money amount: not a formula, stays as typed. */
const PLAIN_NEGATIVE_NUMBER = /^-\d+(\.\d+)?$/;

/**
 * Text cells that start with a formula character get a leading `'`, so Excel
 * never runs user input (names) as a formula. Numbers are written as is.
 */
function guard(cell: string): string {
  if (PLAIN_NEGATIVE_NUMBER.test(cell)) return cell;
  return /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell;
}

function encode(cell: CsvCell): string {
  if (cell === null) return '';
  const text = typeof cell === 'number' ? String(cell) : guard(cell);
  return /[;,"\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv(headers: string[], rows: CsvCell[][]): string {
  const lines = [headers, ...rows].map((row) => row.map(encode).join(DELIMITER));
  return BOM + lines.map((line) => line + EOL).join('');
}

/** Minor units as a plain decimal ("11755.00", "-8855.00"), integer arithmetic only. */
export function csvMoney(minor: number): string {
  const abs = Math.abs(minor);
  const text = `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
  return minor < 0 ? `-${text}` : text;
}
