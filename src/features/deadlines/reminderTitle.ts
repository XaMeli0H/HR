import { formatDate } from '@/lib/dates';
import type { Reminder } from './reminders';

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** "Property · room 1 · bed 2" of a housing reminder. */
export function reminderPlace(t: Translate, place: NonNullable<Reminder['place']>): string {
  return [
    place.propertyName,
    place.unitNumber !== null && t('housing.unit.title', { number: place.unitNumber }),
    place.bedNumber !== null && t('housing.bed.short', { number: place.bedNumber }),
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The visible text of a reminder: a manual title as is; the others get a localized label. */
export function reminderTitle(
  t: Translate,
  r: Pick<Reminder, 'source' | 'title' | 'documentType' | 'place' | 'leaseEnd' | 'dueDate'>,
): string {
  if (r.source === 'manual') return r.title;
  if (r.source === 'passport') return t('deadlines.passportExpires');
  if (r.source === 'checkout') return t('deadlines.housingCheckout', { place: reminderPlace(t, r.place!) });
  if (r.source === 'arrival') return t('deadlines.housingArrival', { place: reminderPlace(t, r.place!) });
  if (r.source === 'lease') {
    const place = reminderPlace(t, r.place!);
    return r.leaseEnd && r.leaseEnd !== r.dueDate
      ? t('deadlines.leaseNotice', { place, end: formatDate(r.leaseEnd) })
      : t('deadlines.leaseEnds', { place });
  }
  const type = t(`documents.types.${r.documentType}`);
  return r.title ? `${t('deadlines.documentExpires', { type })}: ${r.title}` : t('deadlines.documentExpires', { type });
}
