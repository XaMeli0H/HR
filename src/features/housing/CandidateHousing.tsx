import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Badge, Card } from '@/components/ui';
import type { Db } from '@/db';
import { formatDate } from '@/lib/dates';
import { housingToday } from './clock';
import { candidateHousing } from './queries';
import { isOverdue } from './status';

/** The "Housing" block of the candidate card: where the person lives, bookings, past stays. */
export async function CandidateHousing({ db, candidateId }: { db: Db; candidateId: number }) {
  const [t, data] = await Promise.all([getTranslations('housing'), candidateHousing(db, candidateId)]);
  const today = housingToday();
  const place = (p: { propertyId: number; propertyName: string; locationName: string; unitNumber: string; bedNumber: string }) => (
    <Link href={`/housing/properties/${p.propertyId}`} className="hover:text-accent">
      {p.locationName} · {p.propertyName} · {t('unit.title', { number: p.unitNumber })} · {t('bed.short', { number: p.bedNumber })}
    </Link>
  );
  const past = data.stays.filter((s) => s !== data.current);
  const current = data.current;

  return (
    <Card title={t('candidate.title')}>
      <div className="flex flex-col gap-3 text-sm">
        {current ? (
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{place(current)}</span>
              {isOverdue(current, today) && <Badge tone="danger">{t('bed.overdue')}</Badge>}
            </div>
            <p className="text-muted">
              {t('stay.period', {
                from: formatDate(current.checkInDate),
                to: current.plannedCheckOutDate ? formatDate(current.plannedCheckOutDate) : t('stay.openEnded'),
              })}
              {current.plannedCheckOutSource && current.plannedCheckOutSource !== 'manual' && (
                <> · {t(`source.${current.plannedCheckOutSource}`)}</>
              )}
            </p>
          </div>
        ) : (
          <p className="text-muted">{t('candidate.noStay')}</p>
        )}
        {data.bookings.map((b) => (
          <p key={b.id}>
            <Badge tone="accent">{t('booking.label')}</Badge> {place(b)} ·{' '}
            {t('stay.period', { from: formatDate(b.fromDate), to: b.toDate ? formatDate(b.toDate) : t('stay.openEnded') })}
          </p>
        ))}
        {past.length > 0 && (
          <details>
            <summary className="text-muted cursor-pointer">{t('candidate.past', { count: past.length })}</summary>
            <ul className="mt-2 flex flex-col gap-1">
              {past.map((s) => (
                <li key={s.id}>
                  {place(s)} · {formatDate(s.checkInDate)} — {s.actualCheckOutDate ? formatDate(s.actualCheckOutDate) : '…'}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </Card>
  );
}
