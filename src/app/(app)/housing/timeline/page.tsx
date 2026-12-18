import { ChevronLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Card, EmptyState } from '@/components/ui';
import { BED_FILL, type BedTone } from '@/features/housing/bedStyle';
import { ParamSelect } from '@/features/housing/HousingFilterBar';
import { getSoonDays, listLocations, listPropertyOptions } from '@/features/housing/queries';
import { TIMELINE_MONTHS, timelineParamsSchema } from '@/features/housing/schema';
import { addDays } from '@/features/housing/status';
import { housingTimeline, type Bar, type TimelineRow } from '@/features/housing/timeline';
import { requireUser } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { daysBetween, formatDate, today } from '@/lib/dates';
import { roomDb } from '@/lib/room';

export async function generateMetadata() {
  const t = await getTranslations('housing');
  return { title: t('timeline.title') };
}

/** Days shown and the width of one day (px) per scale. */
const SCALE: Record<(typeof TIMELINE_MONTHS)[number], { days: number; cell: number }> = {
  1: { days: 35, cell: 30 },
  3: { days: 91, cell: 12 },
  6: { days: 182, cell: 6 },
  12: { days: 364, cell: 3.5 },
};

/** Monday of the week `date` falls in. */
function weekStart(date: string): string {
  return addDays(date, -((weekday(date) + 6) % 7));
}

function weekday(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** `12.12` within the current year, the full date otherwise. */
const shortDate = (d: string, ref: string) => (d.slice(0, 4) === ref.slice(0, 4) ? formatDate(d).slice(0, 5) : formatDate(d));

/** Free stretches of a row from `start` on: the days no bar covers. */
function freeWindows(bars: Bar[], start: number, days: number) {
  const out: { start: number; length: number }[] = [];
  let at = start;
  for (const b of [...bars].sort((x, y) => x.start - y.start)) {
    if (b.start > at) out.push({ start: at, length: b.start - at });
    at = Math.max(at, b.start + b.length);
  }
  if (at < days) out.push({ start: at, length: days - at });
  return out;
}

export default async function TimelinePage({ searchParams }: PageProps<'/housing/timeline'>) {
  const db = await roomDb();
  await requireUser();
  const params = timelineParamsSchema.parse(await searchParams);
  const todayDate = today();
  const months = (params.months ?? 3) as (typeof TIMELINE_MONTHS)[number];
  const { days, cell } = SCALE[months];
  const from = params.from ?? weekStart(addDays(todayDate, -7));
  const [t, locations, properties, soonDays, data] = await Promise.all([
    getTranslations('housing'),
    listLocations(db),
    listPropertyOptions(db, params.location),
    getSoonDays(db),
    housingTimeline(db, from, days, { locationId: params.location, propertyId: params.property }),
  ]);
  const href = (next: Record<string, string | number | undefined>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ months: params.months, location: params.location, property: params.property, from: params.from, ...next })) {
      if (v !== undefined) q.set(k, String(v));
    }
    const s = q.toString();
    return s ? `/housing/timeline?${s}` : '/housing/timeline';
  };
  const step = months === 1 ? 14 : Math.round(days / 3 / 7) * 7;
  const dates = Array.from({ length: days }, (_, i) => addDays(from, i));
  const todayIndex = dates.indexOf(todayDate);
  const freeFrom = Math.min(days, Math.max(0, daysBetween(from, todayDate)));
  const soonEdge = addDays(todayDate, soonDays);
  const labelWidth = 180;
  const short = (d: string) => shortDate(d, todayDate);
  const pct = (n: number) => `${(n / days) * 100}%`;
  const byDay = months === 1;

  // Property → room → beds, as on the plan.
  type Unit = { unitId: number; unitNumber: string; rows: TimelineRow[] };
  const groups: { propertyId: number; title: string; units: Unit[] }[] = [];
  for (const r of data.rows) {
    let g = groups.at(-1);
    if (!g || g.propertyId !== r.propertyId) {
      g = { propertyId: r.propertyId, title: `${r.propertyName} · ${r.locationName}`, units: [] };
      groups.push(g);
    }
    let u = g.units.at(-1);
    if (!u || u.unitId !== r.unitId) {
      u = { unitId: r.unitId, unitNumber: r.unitNumber, rows: [] };
      g.units.push(u);
    }
    u.rows.push(r);
  }
  const free = data.rows.map((r) => freeWindows(r.bars, freeFrom, days));
  const emptyBedDays = free.flat().reduce((n, w) => n + w.length, 0);
  const freeOf = new Map(data.rows.map((r, i) => [r.bedId, free[i]]));

  const tone = (b: Bar): BedTone =>
    b.kind === 'booking'
      ? 'reserved'
      : b.kind === 'block'
        ? 'unavailable'
        : b.overdue
          ? 'overdue'
          : b.toDate && b.toDate >= todayDate && b.toDate <= soonEdge
            ? 'soon_free'
            : 'occupied';
  const text = (b: Bar) => {
    const what = b.kind === 'booking' ? t('timeline.booking', { name: b.label }) : b.label;
    const until = b.kind === 'stay' ? (b.toDate ? t('bed.until', { date: short(b.toDate) }) : t('timeline.openEnded')) : b.toDate ? t('bed.until', { date: short(b.toDate) }) : '';
    return `${b.cutStart ? '« ' : ''}${[what, until].filter(Boolean).join(' · ')}${b.cutEnd ? ' »' : ''}`;
  };
  const title = (b: Bar) => `${b.label} · ${formatDate(b.fromDate)} — ${b.toDate ? formatDate(b.toDate) : t('timeline.openEnded')}`;

  // Header marks: days for one month, month starts (and Mondays as thin lines) for longer scales.
  const monthStarts = dates.map((d, i) => ({ d, i })).filter(({ d, i }) => d.endsWith('-01') || i === 0);
  const mondays = dates.map((d, i) => ({ d, i })).filter(({ d }) => weekday(d) === 1);

  // Drawn once over all rows (not per row): keeps the page small with many beds.
  const Grid = () => (
    <div className="pointer-events-none absolute top-0 right-0 bottom-0" style={{ left: labelWidth }} aria-hidden>
      {(byDay ? dates.map((d, i) => ({ d, i })).filter(({ d }) => weekday(d) === 0 || weekday(d) === 6) : []).map(({ d, i }) => (
        <div key={d} className="bg-surface-hover/60 absolute top-0 bottom-0" style={{ left: pct(i), width: pct(1) }} />
      ))}
      {mondays.map(({ d, i }) => (
        <div key={d} className="border-border/50 absolute top-0 bottom-0 border-l border-dashed" style={{ left: pct(i) }} />
      ))}
      {todayIndex >= 0 && <div className="absolute top-0 bottom-0 z-10 w-0.5 bg-yellow-400" style={{ left: pct(todayIndex) }} />}
    </div>
  );

  return (
    <>
      <Link href="/housing" className="text-muted hover:text-fg mb-2 inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" aria-hidden />
        {t('title')}
      </Link>
      <h1 className="mb-1 text-2xl font-semibold">{t('timeline.title')}</h1>
      <p className="text-muted mb-4 text-sm">
        {params.property && data.rows[0] && `${data.rows[0].propertyName} · `}
        {formatDate(data.from)} — {formatDate(addDays(data.to, -1))}
      </p>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <nav className="bg-surface flex rounded-lg border p-0.5 text-sm">
          {TIMELINE_MONTHS.map((m) => (
            <Link
              key={m}
              href={href({ months: m === 3 ? undefined : m })}
              aria-current={m === months ? 'page' : undefined}
              className={cn('rounded-md px-3 py-1.5 whitespace-nowrap', m === months ? 'bg-bg font-medium shadow-sm' : 'text-muted hover:text-fg')}
            >
              {t(`timeline.scale.${m}`)}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-1 text-sm">
          <Link href={href({ from: addDays(from, -step) })} className="hover:bg-surface-hover rounded-md p-1.5" aria-label={t('timeline.prev')}>
            <ChevronLeft className="size-4" aria-hidden />
          </Link>
          <Link href={href({ from: undefined })} className="hover:bg-surface-hover rounded-md px-2 py-1">
            {t('timeline.today')}
          </Link>
          <Link href={href({ from: addDays(from, step) })} className="hover:bg-surface-hover rounded-md p-1.5" aria-label={t('timeline.next')}>
            <ChevronRight className="size-4" aria-hidden />
          </Link>
        </div>
        <ParamSelect param="location" value={params.location} options={locations} emptyLabel={t('search.anyLocation')} label={t('fields.location')} reset={['property']} />
        <ParamSelect param="property" value={params.property} options={properties} emptyLabel={t('timeline.anyProperty')} label={t('fields.property')} />
        {data.rows.length > 0 && (
          <p className="text-muted ml-auto text-sm">
            {t('timeline.emptyBedDays')}: <span className="text-fg font-semibold tabular-nums">{emptyBedDays}</span>
          </p>
        )}
      </div>

      <div className="text-muted mb-3 flex flex-wrap gap-4 text-xs">
        {(['occupied', 'soon_free', 'overdue', 'reserved', 'unavailable'] as const).map((k) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <span className={cn('inline-block h-3 w-6 rounded-sm', BED_FILL[k])} aria-hidden />
            {k === 'overdue' ? t('bed.overdue') : t(`status.${k}`)}
          </span>
        ))}
        <span className="inline-flex items-center gap-1.5">
          <span className="hatch-free inline-block h-3 w-6 rounded-sm" aria-hidden />
          {t('timeline.freeWindow')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3 w-0.5 bg-yellow-400" aria-hidden />
          {t('timeline.today')}
        </span>
      </div>

      <Card>
        {data.rows.length === 0 ? (
          <EmptyState title={t('timeline.noBeds')} />
        ) : (
          <div className="overflow-x-auto">
            <div style={{ minWidth: labelWidth + days * cell }}>
              <div className="bg-surface sticky top-0 z-20 flex border-b">
                <div className="shrink-0" style={{ width: labelWidth }} />
                <div className="relative h-9 flex-1">
                  {byDay
                    ? dates.map((d, i) => (
                        <div
                          key={d}
                          className={cn(
                            'text-muted absolute top-0 flex h-full flex-col items-center justify-center text-[10px] leading-tight tabular-nums',
                            i === todayIndex && 'text-fg font-bold',
                          )}
                          style={{ left: pct(i), width: pct(1) }}
                          title={formatDate(d)}
                        >
                          {d.slice(8)}
                          {(d.endsWith('-01') || i === 0) && <span>{d.slice(5, 7)}</span>}
                        </div>
                      ))
                    : monthStarts.map(({ d, i }) => (
                        <div key={d} className="text-muted absolute top-0 flex h-full items-center border-l pl-1.5 text-xs whitespace-nowrap" style={{ left: pct(i) }}>
                          {t(`timeline.month.${Number(d.slice(5, 7))}`)}
                          {d.slice(5, 7) === '01' && ` ${d.slice(2, 4)}`}
                        </div>
                      ))}
                  {todayIndex >= 0 && !byDay && (
                    <span className="absolute top-1 z-10 -translate-x-1/2 rounded bg-yellow-400 px-1.5 text-[10px] font-bold text-black" style={{ left: pct(todayIndex) }}>
                      {short(todayDate)}
                    </span>
                  )}
                </div>
              </div>

              <div className="relative">
              <Grid />
              {groups.map((g) => (
                <section key={g.propertyId}>
                  {groups.length > 1 || !params.property ? (
                    <div className="border-b px-2 py-2 text-sm font-semibold">
                      <Link href={`/housing/properties/${g.propertyId}`} className="hover:text-accent">
                        {g.title}
                      </Link>
                    </div>
                  ) : null}
                  {g.units.map((u) => (
                    <div key={u.unitId}>
                      <div className="flex border-b">
                        <div className="shrink-0 px-2 py-1.5" style={{ width: labelWidth }}>
                          <span className="bg-surface-hover rounded-md px-2 py-0.5 text-xs font-semibold">{t('unit.title', { number: u.unitNumber })}</span>
                        </div>
                        <div className="flex-1" />
                      </div>
                      {u.rows.map((r) => (
                        <div key={r.bedId} className="flex border-b last:border-b-0">
                          <div className="text-muted shrink-0 truncate py-2 pr-2 pl-6 text-xs" style={{ width: labelWidth }}>
                            {t('bed.short', { number: r.bedNumber })}
                          </div>
                          <div className="relative h-9 flex-1">
                            {freeOf.get(r.bedId)!.map((w) => (
                              <div
                                key={w.start}
                                className="hatch-free absolute top-1.5 bottom-1.5 rounded-sm"
                                style={{ left: pct(w.start), width: pct(w.length) }}
                                title={`${t('timeline.freeWindow')}: ${formatDate(dates[w.start])} — ${formatDate(addDays(dates[w.start], w.length - 1))}`}
                                aria-hidden
                              />
                            ))}
                            {r.bars.map((b) => {
                              const cls = cn(
                                'absolute top-1.5 bottom-1.5 z-[5] flex items-center truncate px-2 text-xs font-semibold',
                                BED_FILL[tone(b)],
                                b.cutStart ? 'rounded-l-none' : 'rounded-l-md',
                                b.cutEnd ? 'rounded-r-none' : 'rounded-r-md',
                              );
                              const style = { left: pct(b.start), width: pct(b.length) };
                              return b.candidateId !== null ? (
                                <Link key={`${b.kind}-${b.id}`} href={`/candidates/${b.candidateId}/work`} className={cn(cls, 'hover:brightness-110')} style={style} title={title(b)}>
                                  {text(b)}
                                </Link>
                              ) : (
                                <div key={`${b.kind}-${b.id}`} className={cls} style={style} title={title(b)}>
                                  {text(b)}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  ))}
                </section>
              ))}
              </div>
            </div>
          </div>
        )}
      </Card>
    </>
  );
}
