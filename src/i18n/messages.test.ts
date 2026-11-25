import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LOCALE, LOCALES, NAMESPACES } from './config';
import { loadMessages } from './messages';

const dir = path.join(process.cwd(), 'src/messages');

function files(locale: string): string[] {
  return readdirSync(path.join(dir, locale)).sort();
}

function keys(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix];
  return Object.entries(value).flatMap(([k, v]) => keys(v, prefix ? `${prefix}.${k}` : k));
}

function fileKeys(locale: string, file: string): string[] {
  return keys(JSON.parse(readFileSync(path.join(dir, locale, file), 'utf8'))).sort();
}

describe('messages', () => {
  it('has one file per namespace in every locale', () => {
    const expected = NAMESPACES.map((ns) => `${ns}.json`).sort();
    for (const locale of LOCALES) expect(files(locale), locale).toEqual(expected);
  });

  it('has the same keys in every locale', () => {
    for (const file of files(DEFAULT_LOCALE)) {
      const reference = fileKeys(DEFAULT_LOCALE, file);
      for (const locale of LOCALES) {
        expect(fileKeys(locale, file), `${locale}/${file}`).toEqual(reference);
      }
    }
  });

  it('merges namespace files into one messages object', async () => {
    const messages = await loadMessages('ro');
    expect(Object.keys(messages).sort()).toEqual([...NAMESPACES].sort());
    expect(messages.nav).toHaveProperty('settings');
  });
});
