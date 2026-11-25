import type { AbstractIntlMessages } from 'next-intl';
import { NAMESPACES, type Locale } from './config';

/** Loads every namespace file of a locale into `{ [namespace]: messages }`. */
export async function loadMessages(locale: Locale): Promise<Record<string, AbstractIntlMessages>> {
  const entries = await Promise.all(
    NAMESPACES.map(async (ns) => {
      const file = (await import(`../messages/${locale}/${ns}.json`)) as { default: AbstractIntlMessages };
      return [ns, file.default] as const;
    }),
  );
  return Object.fromEntries(entries);
}
