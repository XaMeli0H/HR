/** CSV for Excel with Russian/Romanian regional settings: BOM, `;` delimiter, CRLF. */
const BOM = '﻿';
const DELIMITER = ';';
const EOL = '\r\n';

/** A money cell: minor units, written as a decimal with a comma ("11755,00"). */
export type CsvMoney = { money: number };
export type CsvCell = string | number | null | CsvMoney;

/**
 * Every string cell that starts with a formula character gets a leading `'`, so
 * Excel never runs user input (names) as a formula. No content sniffing; typed
 * number and money cells are never guarded.
 */
function guard(cell: string): string {
  return /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell;
}

/**
 * Minor units as a decimal with a comma and two digits ("11755,00", "-8855,00").
 * Excel in ru/ro regional settings reads the comma as the decimal separator;
 * integer arithmetic only.
 */
export function csvMoney(minor: number): string {
  const abs = Math.abs(minor);
  const text = `${Math.floor(abs / 100)},${String(abs % 100).padStart(2, '0')}`;
  return minor < 0 ? `-${text}` : text;
}

function encode(cell: CsvCell): string {
  if (cell === null) return '';
  const text = typeof cell === 'number' ? String(cell) : typeof cell === 'string' ? guard(cell) : csvMoney(cell.money);
  return /[;,"\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv(headers: string[], rows: CsvCell[][]): string {
  const lines = [headers, ...rows].map((row) => row.map(encode).join(DELIMITER));
  return BOM + lines.map((line) => line + EOL).join('');
}
