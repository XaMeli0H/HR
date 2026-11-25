import { daysBetween } from '@/lib/dates';

export type DocumentStatus = 'none' | 'ok' | 'expiring' | 'expired';

/** A document is "expiring" when this many days or fewer are left. */
export const EXPIRING_WITHIN_DAYS = 30;

/**
 * Expiry status of a document on `today` (both `YYYY-MM-DD`). The expiry day
 * itself is still `expiring`; the day after it is `expired`.
 */
export function documentStatus(expiresAt: string | null, today: string): DocumentStatus {
  if (!expiresAt) return 'none';
  const daysLeft = daysBetween(today, expiresAt);
  if (daysLeft < 0) return 'expired';
  return daysLeft <= EXPIRING_WITHIN_DAYS ? 'expiring' : 'ok';
}
