'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge, Button, Field, FormError, Input, SearchSelect, useActionForm } from '@/components/ui';
import { createBookingsAction } from './actions';
import type { PlaceOption } from './queries';

type Option = { id: number; name: string };

/**
 * The search results with a tick on every free bed: the picked beds are booked for the searched
 * days in one go (all or none), each for a person from the list or a guest by name.
 */
export function GroupBooking({
  places,
  candidates,
  fromDate,
  toDate,
  count,
}: {
  places: PlaceOption[];
  candidates: Option[];
  fromDate: string;
  toDate: string | null;
  count: number;
}) {
  const t = useTranslations('housing');
  const label = new Map<number, string>();
  for (const p of places) {
    for (const u of p.units) {
      u.bedIds.forEach((bedId, i) =>
        label.set(bedId, `${p.propertyName} · ${t('search.group.bed', { unit: t('unit.title', { number: u.unitNumber }), bed: u.bedNumbers[i] })}`),
      );
    }
  }
  const [picked, setPicked] = useState<number[]>([]);
  const [booked, setBooked] = useState<number | null>(null);
  const toggle = (bedId: number) => {
    setBooked(null);
    setPicked((now) => (now.includes(bedId) ? now.filter((b) => b !== bedId) : [...now, bedId]));
  };
  const { onSubmit, pending, formError, fieldError } = useActionForm(createBookingsAction, (data) => {
    setBooked(data.count);
    setPicked([]);
  });

  return (
    <form onSubmit={onSubmit} className="mt-4 flex flex-col gap-4">
      <p className="text-muted text-sm">{t('search.group.pick')}</p>
      {places.map((p) => (
        <div key={p.propertyId} className="border-border rounded-lg border p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="font-medium">{p.propertyName}</span>
            <span className="text-muted text-xs">{p.locationName}</span>
            {p.oneUnit ? (
              <Badge tone="success">{t('search.oneUnit')}</Badge>
            ) : p.free >= count ? (
              <Badge tone="accent">{t('search.fits')}</Badge>
            ) : (
              <Badge tone="warning">{t('search.partly')}</Badge>
            )}
          </div>
          <div className="flex flex-col gap-2">
            {p.units.map((u) => (
              <div key={u.unitId} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted w-28 shrink-0">{t('unit.title', { number: u.unitNumber })}</span>
                {u.bedIds.map((bedId, i) => (
                  <label
                    key={bedId}
                    className="border-border has-checked:border-accent has-checked:bg-accent/10 flex min-h-9 cursor-pointer items-center gap-2 rounded-md border px-2"
                  >
                    <input type="checkbox" checked={picked.includes(bedId)} onChange={() => toggle(bedId)} />
                    {t('bed.short', { number: u.bedNumbers[i] })}
                  </label>
                ))}
              </div>
            ))}
          </div>
        </div>
      ))}

      {booked !== null && <p className="text-success text-sm">{t('search.group.booked', { count: booked })}</p>}
      {picked.length > 0 && (
        <div className="flex flex-col gap-3">
          <FormError message={formError} />
          <input type="hidden" name="bedIds" value={picked.join(',')} />
          <input type="hidden" name="fromDate" value={fromDate} />
          <input type="hidden" name="toDate" value={toDate ?? ''} />
          {fieldError('fromDate') && <p className="text-danger text-sm">{fieldError('fromDate')}</p>}
          {fieldError('toDate') && <p className="text-danger text-sm">{fieldError('toDate')}</p>}
          <div className="text-muted text-sm">{t('search.group.picked', { count: picked.length, need: count })}</div>
          {picked.map((bedId, i) => (
            <div key={bedId} className="grid gap-3 sm:grid-cols-[minmax(0,14rem)_1fr_1fr] sm:items-start">
              <div className="pt-2 text-sm font-medium">
                {label.get(bedId)}
                {fieldError(`bed_${bedId}`) && <p className="text-danger mt-1 font-normal">{fieldError(`bed_${bedId}`)}</p>}
              </div>
              <Field label={t('fields.candidate')} htmlFor={`gb-candidate-${bedId}`} error={fieldError(`candidate_${bedId}`) ?? fieldError(`items.${i}.candidateId`)}>
                <SearchSelect
                  id={`gb-candidate-${bedId}`}
                  name={`candidate_${bedId}`}
                  options={candidates}
                  emptyLabel={t('booking.guest')}
                />
              </Field>
              <Field label={t('booking.guestName')} htmlFor={`gb-guest-${bedId}`} error={fieldError(`guest_${bedId}`) ?? fieldError(`items.${i}.guestName`)}>
                <Input id={`gb-guest-${bedId}`} name={`guest_${bedId}`} />
              </Field>
            </div>
          ))}
          <div className="flex justify-end">
            <Button type="submit" disabled={pending}>
              {t('search.group.book', { count: picked.length })}
            </Button>
          </div>
        </div>
      )}
    </form>
  );
}
