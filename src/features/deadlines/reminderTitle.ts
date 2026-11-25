import type { Reminder } from './reminders';

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** The visible text of a reminder: a manual title as is; documents and passports get a localized label. */
export function reminderTitle(t: Translate, r: Pick<Reminder, 'source' | 'title' | 'documentType'>): string {
  if (r.source === 'manual') return r.title;
  if (r.source === 'passport') return t('deadlines.passportExpires');
  const type = t(`documents.types.${r.documentType}`);
  return r.title ? `${t('deadlines.documentExpires', { type })}: ${r.title}` : t('deadlines.documentExpires', { type });
}
