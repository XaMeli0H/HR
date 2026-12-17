'use client';

import { SlidersHorizontal, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { Button, Field, Input, Select } from '@/components/ui';
import { HOUSING_OWNERSHIPS, HOUSING_UNIT_KINDS } from '@/db/enums';
import { cn } from '@/lib/cn';
import { BED_STATUSES, SOON_DAYS_CHOICES } from './status';

type Option = { id: number; name: string };

export type FilterValues = {
  date: string;
  days: number;
  inLocation?: number;
  property?: number;
  ownership?: string;
  gender?: string;
  status?: string;
  employer?: number;
};

/** The fields under "More filters"; they start open when one of them is set. */
const MORE = ['days', 'ownership', 'gender', 'status', 'employer'] as const;

/** A typed date is sent only once its year is real (typing "2026" passes through 0002, 0020, 0202). */
const fullDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && Number(v.slice(0, 4)) >= 1900;

type BarProps = {
  values: FilterValues;
  defaults: { date: string; days: number };
  /** other parameters of the page kept as they are (the tab) */
  keep?: Record<string, string | undefined>;
  /** without it there is no location filter (the page of one location) */
  locations?: Option[];
  properties: (Option & { locationId: number })[];
  employers: Option[];
};

/**
 * The fields start from the address; when the address changes from outside (a sidebar link,
 * back button) the form starts again from the new values instead of keeping the old ones.
 */
export function HousingFilterBar(props: BarProps) {
  return <FilterForm key={JSON.stringify(props.values)} {...props} />;
}

/**
 * Date and filters of the housing overview. Every change goes straight into the address
 * (no "Show" button): the server page renders again with the new values. Values equal to
 * the defaults (today, the room's "soon" days) are left out of the address.
 */
function FilterForm({ values, defaults, keep = {}, locations, properties, employers }: BarProps) {
  const t = useTranslations('housing');
  const router = useRouter();
  const pathname = usePathname();
  const form = useRef<HTMLFormElement>(null);
  const [pending, startTransition] = useTransition();
  const moreSet = MORE.filter((k) => (k === 'days' ? values.days !== defaults.days : values[k] !== undefined)).length;
  const [open, setOpen] = useState(moreSet > 0);
  const [locationId, setLocationId] = useState(values.inLocation);
  const anySet = moreSet > 0 || values.inLocation !== undefined || values.property !== undefined || values.date !== defaults.date;

  const go = (data: FormData) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(keep)) if (v) q.set(k, v);
    for (const [k, v] of data.entries()) {
      const s = String(v);
      if (s === '' || (k === 'date' && s === defaults.date) || (k === 'days' && s === String(defaults.days))) continue;
      q.set(k, s);
    }
    const s = q.toString();
    startTransition(() => router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false }));
  };

  const onChange = (e: React.ChangeEvent<HTMLFormElement>) => {
    const data = new FormData(e.currentTarget);
    // A new location: an object of another location would leave the list empty.
    if (e.target.name === 'inLocation') {
      const next = e.target.value ? Number(e.target.value) : undefined;
      setLocationId(next);
      const property = properties.find((p) => p.id === Number(data.get('property')));
      if (property && next !== undefined && property.locationId !== next) data.delete('property');
    }
    // A half-typed date is not sent.
    if (e.target.name === 'date' && !fullDate(e.target.value)) return;
    go(data);
  };

  const shownProperties = locationId === undefined ? properties : properties.filter((p) => p.locationId === locationId);

  return (
    <form
      ref={form}
      onChange={onChange}
      onSubmit={(e) => {
        e.preventDefault();
        go(new FormData(e.currentTarget));
      }}
      className={cn('mb-4 flex flex-wrap items-end gap-3 transition-opacity', pending && 'opacity-60')}
      aria-busy={pending}
    >
      <Field label={t('onDate')} htmlFor="hf-date">
        {/* cn() keeps the Input's own w-full, so the width is set on a wrapper. */}
        <div className="w-40">
          <Input id="hf-date" name="date" type="date" defaultValue={values.date} />
        </div>
      </Field>
      {locations && (
        <Field label={t('fields.location')} htmlFor="hf-location">
          <Select id="hf-location" name="inLocation" defaultValue={values.inLocation ?? ''}>
            <option value="">{t('filter.all')}</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field label={t('fields.property')} htmlFor="hf-property">
        <Select key={`${locationId ?? 'all'}-${values.property ?? ''}`} id="hf-property" name="property" defaultValue={values.property ?? ''}>
          <option value="">{t('filter.all')}</option>
          {shownProperties.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </Field>
      <Button type="button" variant="secondary" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <SlidersHorizontal className="size-4" aria-hidden />
        {moreSet > 0 ? t('filter.moreSet', { count: moreSet }) : t('filter.more')}
      </Button>
      {anySet && (
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            // The fields keep what was chosen (their defaults follow the address): clear them by hand.
            const el = form.current;
            if (!el) return;
            for (const field of Array.from(el.elements)) {
              if (field instanceof HTMLSelectElement) field.value = field.name === 'days' ? String(defaults.days) : '';
              if (field instanceof HTMLInputElement && field.name === 'date') field.value = defaults.date;
            }
            setLocationId(undefined);
            setOpen(false);
            go(new FormData(el));
          }}
        >
          <X className="size-4" aria-hidden />
          {t('filter.reset')}
        </Button>
      )}

      <div className={cn('flex w-full flex-wrap items-end gap-3', !open && 'hidden')}>
        <Field label={t('soonDays')} htmlFor="hf-days">
          <Select id="hf-days" name="days" defaultValue={String(values.days)}>
            {SOON_DAYS_CHOICES.map((d) => (
              <option key={d} value={d}>
                {t('daysN', { count: d })}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('property.ownership')} htmlFor="hf-ownership">
          <Select id="hf-ownership" name="ownership" defaultValue={values.ownership ?? ''}>
            <option value="">{t('filter.all')}</option>
            {HOUSING_OWNERSHIPS.map((o) => (
              <option key={o} value={o}>
                {t(`ownership.${o}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('unit.kind')} htmlFor="hf-kind">
          <Select id="hf-kind" name="gender" defaultValue={values.gender ?? ''}>
            <option value="">{t('filter.all')}</option>
            {HOUSING_UNIT_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`kind.${k}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('filter.status')} htmlFor="hf-status">
          <Select id="hf-status" name="status" defaultValue={values.status ?? ''}>
            <option value="">{t('filter.all')}</option>
            {BED_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('filter.employer')} htmlFor="hf-employer">
          <Select id="hf-employer" name="employer" defaultValue={values.employer ?? ''}>
            <option value="">{t('filter.all')}</option>
            {employers.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </form>
  );
}

/**
 * "Today | on a date" for one page (the plan of a property): a picked date goes straight into
 * the address, other parameters of the page are kept.
 */
export function DateBar({ date, today }: { date: string; today: string }) {
  const t = useTranslations('housing');
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const go = (next: string) => {
    const q = new URLSearchParams(params);
    if (next && next !== today) q.set('date', next);
    else q.delete('date');
    const s = q.toString();
    startTransition(() => router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false }));
  };
  // The field follows the address (a click on "Today") but is not rebuilt, so typing keeps focus.
  const [value, setValue] = useState(date);
  const [shown, setShown] = useState(date);
  if (shown !== date) {
    setShown(date);
    setValue(date);
  }
  const onToday = date === today;
  return (
    <div className={cn('flex items-center gap-2 transition-opacity', pending && 'opacity-60')} aria-busy={pending}>
      <div className="bg-surface flex rounded-lg border p-0.5 text-sm">
        <button
          type="button"
          onClick={() => go(today)}
          className={cn('rounded-md px-3 py-1.5', onToday ? 'bg-bg font-medium shadow-sm' : 'text-muted hover:text-fg')}
          aria-pressed={onToday}
        >
          {t('timeline.today')}
        </button>
        <label className={cn('flex items-center gap-2 rounded-md px-2', !onToday && 'bg-bg shadow-sm')}>
          <span className="sr-only">{t('onDate')}</span>
          <input
            type="date"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              if (fullDate(e.target.value)) go(e.target.value);
            }}
            className="bg-transparent py-1 text-sm outline-none"
          />
        </label>
      </div>
    </div>
  );
}

/** A select whose choice goes straight into one address parameter (the rest is kept). */
export function ParamSelect({
  param,
  value,
  options,
  emptyLabel,
  label,
  reset = [],
}: {
  param: string;
  value: number | string | undefined;
  options: Option[];
  emptyLabel: string;
  label: string;
  /** parameters dropped on a change (a property filter when the location changes) */
  reset?: string[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  return (
    <div className={cn('w-52 transition-opacity', pending && 'opacity-60')}>
      <Select
        aria-label={label}
        defaultValue={value ?? ''}
        key={String(value ?? '')}
        onChange={(e) => {
          const q = new URLSearchParams(params);
          for (const r of reset) q.delete(r);
          if (e.target.value) q.set(param, e.target.value);
          else q.delete(param);
          const s = q.toString();
          startTransition(() => router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false }));
        }}
      >
        <option value="">{emptyLabel}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </Select>
    </div>
  );
}
