import { ChevronLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Button, Card, EmptyState, Field, Input, PageHeader, Select } from '@/components/ui';
import { listLocations } from '@/features/housing/queries';
import { TIMELINE_WEEKS, timelineParamsSchema } from '@/features/housing/schema';
import { addDays } from '@/features/housing/status';
import { housingTimeline, type Bar, type TimelineRow } from '@/features/housing/timeline';
import { requireUser } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { formatDate, today } from '@/lib/dates';
import { roomDb } from '@/lib/room';

export async function generateMetadata() {
  const t = await getTranslations('housing');
  return { title: t('timeline.title') };
}

const BAR: Record<Bar['kind'] | 'overdue', string> = {
  stay: 'bg-accent/80 text-white',
  overdue: 'bg-danger/80 text-white',
  booking: 'border border-dashed border-accent bg-accent/15 text-fg',
  block: 'bg-muted/30 text-muted',
};

/** Monday of the week `date` falls in. */
function weekStart(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return addDays(date, -((wd + 6) % 7));
}

const weekday = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};

export default async function TimelinePage({ searchParams }: PageProps<'/housing/timeline'>) {
  const db = await roomDb();
  await requireUser();
  const params = timelineParamsSchema.parse(await searchParams);
  const todayDate = today();
  const weeks = params.weeks ?? 4;
  const days = weeks * 7;
  const from = params.from ?? weekStart(addDays(todayDate, -7));
  const [t, locations, data] = await Promise.all([
    getTranslations('housing'),
    listLocations(db),
    housingTimeline(db, from, days, { locationId: params.location, propertyId: params.property }),
  ]);
  const href = (next: Record<string, string | number | undefined>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ weeks: params.weeks, location: params.location, property: params.property, from, ...next })) {
      if (v !== undefined) q.set(k, String(v));
    }
    return `/housing/timeline?${q.toString()}`;
  };
  const step = Math.max(1, Math.floor(weeks / 2)) * 7;
  const dates = Array.from({ length: days }, (_, i) => addDays(from, i));
  const todayIndex = dates.indexOf(todayDate);
  const cell = weeks <= 4 ? 32 : weeks <= 8 ? 18 : 12;
  const labelWidth = 220;
  const pct = (n: number) => `${(n / days) * 100}%`;

  // Group rows by property so each property gets its own header line.
  const groups: { propertyId: number; title: string; rows: TimelineRow[] }[] = [];
  for (const r of data.rows) {
    const last = groups.at(-1);
    if (last && last.propertyId === r.propertyId) last.rows.push(r);
    else groups.push({ propertyId: r.propertyId, title: `${r.locationName} · ${r.propertyName}`, rows: [r] });
  }

  const title = (b: Bar) =>
    `${b.label} · ${formatDate(b.fromDate)} — ${b.toDate ? formatDate(b.toDate) : t('timeline.openEnded')}`;

  return (
    <>
      <Link href="/housing" className="text-muted hover:text-fg mb-2 inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" aria-hidden />
        {t('title')}
      </Link>
      <PageHeader
        title={t('timeline.title')}
        description={`${formatDate(data.from)} — ${formatDate(addDays(data.to, -1))}`}
      />

      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <form className="flex flex-wrap items-end gap-3" action="/housing/timeline">
          <Field label={t('fields.from')} htmlFor="tl-from">
            <Input id="tl-from" name="from" type="date" defaultValue={from} />
          </Field>
          <Field label={t('timeline.weeks')} htmlFor="tl-weeks">
            <Select id="tl-weeks" name="weeks" defaultValue={String(weeks)}>
              {TIMELINE_WEEKS.map((w) => (
                <option key={w} value={w}>
                  {t('timeline.weeksN', { count: w })}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('fields.location')} htmlFor="tl-location">
            <Select id="tl-location" name="location" defaultValue={params.location ?? ''}>
              <option value="">{t('search.anyLocation')}</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </Select>
          </Field>
          {params.property && <input type="hidden" name="property" value={params.property} />}
          <Button type="submit" variant="secondary">
            {t('actions.show')}
          </Button>
        </form>
        <div className="flex gap-2">
          <Link href={href({ from: addDays(from, -step) })} className="inline-flex items-center gap-1 text-sm hover:text-accent">
            <ChevronLeft className="size-4" aria-hidden />
            {t('timeline.prev')}
          </Link>
          <Link href={href({ from: weekStart(addDays(todayDate, -7)) })} className="text-sm hover:text-accent">
            {t('timeline.today')}
          </Link>
          <Link href={href({ from: addDays(from, step) })} className="inline-flex items-center gap-1 text-sm hover:text-accent">
            {t('timeline.next')}
            <ChevronRight className="size-4" aria-hidden />
          </Link>
        </div>
      </div>

      <div className="text-muted mb-3 flex flex-wrap gap-4 text-xs">
        {(
          [
            ['stay', 'legendStay'],
            ['overdue', 'legendOverdue'],
            ['booking', 'legendBooking'],
            ['block', 'legendBlock'],
          ] as const
        ).map(([k, label]) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <span className={cn('inline-block h-3 w-6 rounded-sm', BAR[k])} aria-hidden />
            {t(`timeline.${label}`)}
          </span>
        ))}
      </div>

      <Card>
        {data.rows.length === 0 ? (
          <EmptyState title={t('timeline.noBeds')} />
        ) : (
          <div className="overflow-x-auto">
            <div style={{ minWidth: labelWidth + days * cell }}>
              {/* day header */}
              <div className="bg-surface sticky top-0 z-10 flex border-b">
                <div className="shrink-0" style={{ width: labelWidth }} />
                <div className="relative flex flex-1">
                  {dates.map((d, i) => {
                    const wd = weekday(d);
                    const showLabel = cell >= 18 || wd === 1;
                    return (
                      <div
                        key={d}
                        className={cn(
                          'text-muted flex-1 border-l py-1 text-center text-[10px] leading-tight tabular-nums',
                          (wd === 0 || wd === 6) && 'bg-surface-hover',
                          i === todayIndex && 'text-accent font-semibold',
                        )}
                        title={formatDate(d)}
                      >
                        {showLabel && (
                          <>
                            {d.slice(8)}
                            {(d.slice(8) === '01' || i === 0 || cell < 18) && <div>{d.slice(5, 7)}</div>}
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {groups.map((g) => (
                <div key={g.propertyId}>
                  <div className="bg-surface-hover border-b px-2 py-1 text-xs font-medium">
                    <Link href={`/housing/properties/${g.propertyId}`} className="hover:text-accent">
                      {g.title}
                    </Link>
                  </div>
                  {g.rows.map((r) => (
                    <div key={r.bedId} className="flex border-b last:border-b-0">
                      <div className="truncate px-2 py-1 text-xs" style={{ width: labelWidth }}>
                        {t('unit.title', { number: r.unitNumber })} · {t('bed.short', { number: r.bedNumber })}
                      </div>
                      <div className="relative h-7 flex-1">
                        {todayIndex >= 0 && (
                          <div
                            className="bg-accent/60 absolute top-0 bottom-0 w-px"
                            style={{ left: pct(todayIndex + 0.5) }}
                            aria-hidden
                          />
                        )}
                        {r.bars.map((b) => {
                          const cls = cn(
                            'absolute top-1 bottom-1 truncate px-1.5 text-[11px] leading-5',
                            BAR[b.overdue ? 'overdue' : b.kind],
                            b.cutStart ? 'rounded-l-none' : 'rounded-l',
                            b.cutEnd ? 'rounded-r-none' : 'rounded-r',
                          );
                          const style = { left: pct(b.start), width: pct(b.length) };
                          return b.candidateId !== null ? (
                            <Link
                              key={`${b.kind}-${b.id}`}
                              href={`/candidates/${b.candidateId}/work`}
                              className={cn(cls, 'hover:opacity-90')}
                              style={style}
                              title={title(b)}
                            >
                              {b.label}
                            </Link>
                          ) : (
                            <div key={`${b.kind}-${b.id}`} className={cls} style={style} title={title(b)}>
                              {b.label}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>
    </>
  );
}
