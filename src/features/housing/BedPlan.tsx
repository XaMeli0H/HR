'use client';

import { Plus, X } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { Button, ConfirmButton, Field, Input, MoneyInput, SearchSelect, Select } from '@/components/ui';
import { HOUSING_CHARGE_PAYERS } from '@/db/enums';
import { cn } from '@/lib/cn';
import { daysBetween, formatDate } from '@/lib/dates';
import type { Currency } from '@/lib/money';
import {
  addBedAction,
  addBlockAction,
  archiveBedAction,
  cancelBookingAction,
  checkInAction,
  checkOutAction,
  createBookingAction,
  endBlockAction,
  moveStayAction,
  setChargeAction,
  setPlannedCheckOutAction,
} from './actions';
import { BED_FILL, BedSign, type BedTone } from './bedStyle';
import { ActionForm } from './dialogForm';
import type { BedView, UnitPlan } from './queries';

type Option = { id: number; name: string };

type Ctx = {
  today: string;
  candidates: Option[];
  /** every bed of the property, for "move to" */
  beds: Option[];
  currency: Currency;
};

type T = ReturnType<typeof useTranslations<'housing'>>;

const toneOf = (b: BedView): BedTone => (b.overdue ? 'overdue' : b.status);
/** `2026-12-12` → `12.12` within the current year, the full date otherwise. */
const short = (d: string) => (d.slice(0, 4) === new Date().toISOString().slice(0, 4) ? formatDate(d).slice(0, 5) : formatDate(d));

/**
 * The plan of a property: floors, rooms as tiles, beds as coloured squares (colour and sign =
 * status). A line under each room says what changes soon. A bed opens its card under the plan.
 */
export function BedPlan({ units, ...ctx }: { units: UnitPlan[] } & Ctx) {
  const t = useTranslations('housing');
  const [openId, setOpenId] = useState<number | null>(null);
  const open = units.flatMap((u) => u.beds).find((b) => b.bedId === openId) ?? null;
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (openId !== null) card.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [openId]);

  const floors = new Map<string, UnitPlan[]>();
  for (const u of units) floors.set(u.floor ?? '', [...(floors.get(u.floor ?? '') ?? []), u]);
  const order = [...floors.keys()].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b, undefined, { numeric: true })));
  const titled = order.length > 1 || order[0] !== '';

  return (
    <div className="flex flex-col gap-5">
      {order.map((floor) => (
        <section key={floor}>
          {titled && (
            <h3 className="text-muted mb-2 text-xs font-semibold tracking-wider uppercase">
              {floor ? t('plan.floor', { floor }) : t('plan.noFloor')}
            </h3>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {floors.get(floor)!.map((u) => (
              <UnitTile key={u.id} unit={u} openId={openId} onOpen={(id) => setOpenId(id === openId ? null : id)} />
            ))}
          </div>
        </section>
      ))}

      {open ? (
        <div ref={card} className="rounded-xl border p-4">
          <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-lg font-semibold">
              {t('unit.title', { number: open.unitNumber })} · {t('bed.short', { number: open.bedNumber })}
            </h3>
            <span className="flex items-center gap-2">
              <span className={cn('flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium', BED_FILL[toneOf(open)])}>
                <BedSign tone={toneOf(open)} className="size-3.5" />
                {open.overdue ? t('bed.overdue') : t(`status.${open.status}`)}
              </span>
              <button type="button" onClick={() => setOpenId(null)} className="text-muted hover:text-fg rounded p-1" aria-label={t('plan.close')}>
                <X className="size-4" aria-hidden />
              </button>
            </span>
          </header>
          <BedCard key={open.bedId} bed={open} ctx={ctx} close={() => setOpenId(null)} />
        </div>
      ) : (
        <p className="text-muted text-sm">{t('plan.pick')}</p>
      )}
    </div>
  );
}

/** What changes soon in a room, in a few words: "checkout 12.12 · booked from 12.12". */
function unitNote(u: UnitPlan, t: T): string {
  const parts: string[] = [];
  for (const b of u.beds) {
    if (b.overdue && b.stay?.plannedCheckOutDate) parts.push(t('plan.overdue', { date: short(b.stay.plannedCheckOutDate) }));
    else if (b.status === 'soon_free' && b.stay?.plannedCheckOutDate) parts.push(t('plan.out', { date: short(b.stay.plannedCheckOutDate) }));
    if (b.nextBooking) parts.push(t('plan.booked', { date: short(b.nextBooking.fromDate) }));
    if (b.block) parts.push(b.block.toDate ? t('plan.closedUntil', { date: short(b.block.toDate), reason: b.block.reason }) : b.block.reason);
  }
  const unique = [...new Set(parts)];
  if (unique.length === 0 && u.beds.length > 0 && u.beds.every((b) => b.status === 'occupied')) return t('plan.full');
  return unique.join(' · ');
}

function UnitTile({ unit: u, openId, onOpen }: { unit: UnitPlan; openId: number | null; onOpen: (bedId: number) => void }) {
  const t = useTranslations('housing');
  const note = unitNote(u, t);
  const picked = u.beds.some((b) => b.bedId === openId);
  return (
    <div className={cn('bg-surface rounded-xl border p-3', picked && 'border-accent')}>
      <header className="mb-3 flex items-center justify-between gap-2">
        <span className="text-lg font-semibold">{u.number}</span>
        <span className="flex items-center gap-1">
          <span className="text-muted rounded-full border px-2 py-0.5 text-xs">
            {t(`kind.${u.kind}`)} · {t('plan.beds', { count: u.beds.length })}
          </span>
          <AddBedButton unitId={u.id} />
        </span>
      </header>
      <div className="flex flex-wrap gap-2">
        {u.beds.map((b) => (
          <BedSquare key={b.bedId} bed={b} picked={b.bedId === openId} onOpen={() => onOpen(b.bedId)} />
        ))}
      </div>
      {note && <p className="text-muted mt-3 text-sm">{note}</p>}
    </div>
  );
}

function BedSquare({ bed, picked, onOpen }: { bed: BedView; picked: boolean; onOpen: () => void }) {
  const t = useTranslations('housing');
  const tone = toneOf(bed);
  const who = bed.stay?.candidateName ?? bed.nextBooking?.name ?? bed.block?.reason;
  const label = [t('bed.short', { number: bed.bedNumber }), bed.overdue ? t('bed.overdue') : t(`status.${bed.status}`), who].filter(Boolean).join(' · ');
  return (
    <button
      type="button"
      onClick={onOpen}
      title={label}
      aria-label={label}
      aria-pressed={picked}
      className={cn(
        'relative flex size-14 flex-col items-center justify-center gap-0.5 rounded-lg text-sm font-semibold transition hover:brightness-110',
        BED_FILL[tone],
        picked && 'ring-offset-bg ring-[3px] ring-yellow-400 ring-offset-2',
      )}
    >
      <BedSign tone={tone} />
      {bed.bedNumber}
      {/* Already booked for when the current guest leaves. */}
      {bed.stay && bed.nextBooking && (
        <span className="bg-bed-reserved ring-bg absolute -top-1 -right-1 size-3 rounded-full ring-2" aria-hidden />
      )}
    </button>
  );
}

function AddBedButton({ unitId }: { unitId: number }) {
  const t = useTranslations('housing');
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      title={t('bed.add')}
      aria-label={t('bed.add')}
      onClick={() => start(async () => void (await addBedAction({ unitId })))}
      className="text-muted hover:text-fg hover:bg-surface-hover flex size-6 items-center justify-center rounded-full"
    >
      <Plus className="size-4" aria-hidden />
    </button>
  );
}

function ChargeFields({ error, currency }: { error: (n: string) => string | undefined; currency: Currency }) {
  const t = useTranslations('housing');
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label={t('charge.payer')} htmlFor="charge-payer" error={error('payer')}>
        <Select id="charge-payer" name="payer" defaultValue="none">
          {HOUSING_CHARGE_PAYERS.map((p) => (
            <option key={p} value={p}>
              {t(`payer.${p}`)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('charge.monthly')} htmlFor="charge-monthly" error={error('monthly')}>
        <MoneyInput id="charge-monthly" name="monthly" currencyName="currency" defaultCurrency={currency} />
      </Field>
    </div>
  );
}

/** "1 y 8 mo" / "12 d": how long someone has lived here. */
function lived(from: string, to: string, t: T): string {
  const days = Math.max(0, daysBetween(from, to));
  if (days < 31) return t('card.days', { count: days });
  const months = Math.floor(days / 30.44);
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y > 0 ? t('card.years', { count: y }) : '', m > 0 ? t('card.months', { count: m }) : ''].filter(Boolean).join(' ');
}

function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

type Act = { key: string; label: string; body: ReactNode };

function BedCard({ bed, ctx, close }: { bed: BedView; ctx: Ctx; close: () => void }) {
  const t = useTranslations('housing');
  const [warning, setWarning] = useState<string | null>(null);
  const done = (data?: { warnings?: string[] } | void) => {
    if (data && data.warnings?.length) setWarning(t(`warnings.${data.warnings[0]}`));
    else close();
  };
  const { stay, nextBooking, block } = bed;
  const otherBeds = ctx.beds.filter((b) => b.id !== bed.bedId);

  const checkOut: Act | null = stay && {
    key: 'out',
    label: t('stay.checkOut'),
    body: (
      <ActionForm action={checkOutAction} onDone={done} submitLabel={t('stay.checkOut')}>
        {(error) => (
          <>
            <input type="hidden" name="stayId" value={stay.id} />
            <Field label={t('stay.checkOutDate')} htmlFor="out-date" error={error('date')}>
              <Input id="out-date" name="date" type="date" required defaultValue={ctx.today} />
            </Field>
          </>
        )}
      </ActionForm>
    ),
  };
  const move: Act | null = stay && {
    key: 'move',
    label: t('stay.move'),
    body: (
      <ActionForm action={moveStayAction} onDone={done} submitLabel={t('stay.move')}>
        {(error) => (
          <div className="grid gap-4 sm:grid-cols-2">
            <input type="hidden" name="stayId" value={stay.id} />
            <Field label={t('stay.moveTo')} htmlFor="move-bed" error={error('bedId')}>
              <Select id="move-bed" name="bedId" required>
                {otherBeds.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('stay.moveDate')} htmlFor="move-date" error={error('date')}>
              <Input id="move-date" name="date" type="date" required defaultValue={ctx.today} />
            </Field>
          </div>
        )}
      </ActionForm>
    ),
  };
  const planned: Act | null = stay && {
    key: 'planned',
    label: t('stay.changePlanned'),
    body: (
      <ActionForm action={setPlannedCheckOutAction} onDone={done} submitLabel={t('actions.save')}>
        {(error) => (
          <>
            <input type="hidden" name="stayId" value={stay.id} />
            <Field label={t('stay.plannedHint')} htmlFor="planned-date" error={error('date')}>
              <Input id="planned-date" name="date" type="date" defaultValue={stay.plannedCheckOutDate ?? ''} />
            </Field>
          </>
        )}
      </ActionForm>
    ),
  };
  const charge: Act | null = stay && {
    key: 'charge',
    label: t('charge.change'),
    body: (
      <ActionForm action={setChargeAction} onDone={done} submitLabel={t('actions.save')}>
        {(error) => (
          <div className="flex flex-col gap-4">
            <input type="hidden" name="stayId" value={stay.id} />
            <Field label={t('charge.from')} htmlFor="charge-from" error={error('fromDate')}>
              <Input id="charge-from" name="fromDate" type="date" required defaultValue={ctx.today} />
            </Field>
            <ChargeFields error={error} currency={ctx.currency} />
          </div>
        )}
      </ActionForm>
    ),
  };
  const checkIn: Act | null = stay
    ? null
    : { key: 'in', label: t('stay.checkIn'), body: <CheckInForm bed={bed} ctx={ctx} onDone={done} /> };
  const book: Act = {
    key: 'book',
    label: t('booking.new'),
    body: (
      <ActionForm action={createBookingAction} onDone={done} submitLabel={t('booking.new')}>
        {(error) => (
          <div className="grid gap-4 sm:grid-cols-2">
            <input type="hidden" name="bedId" value={bed.bedId} />
            <Field label={t('fields.candidate')} htmlFor="booking-candidate" error={error('candidateId')} className="sm:col-span-2">
              <SearchSelect id="booking-candidate" name="candidateId" options={ctx.candidates} emptyLabel={t('booking.guest')} />
            </Field>
            <Field label={t('booking.guestName')} htmlFor="booking-guest" error={error('guestName')} className="sm:col-span-2">
              <Input id="booking-guest" name="guestName" />
            </Field>
            <Field label={t('fields.from')} htmlFor="booking-from" error={error('fromDate')}>
              <Input
                id="booking-from"
                name="fromDate"
                type="date"
                required
                defaultValue={stay?.plannedCheckOutDate && !bed.overdue ? stay.plannedCheckOutDate : ctx.today}
              />
            </Field>
            <Field label={t('fields.to')} htmlFor="booking-to" error={error('toDate')}>
              <Input id="booking-to" name="toDate" type="date" />
            </Field>
          </div>
        )}
      </ActionForm>
    ),
  };
  const blockAct: Act = block
    ? {
        key: 'unblock',
        label: t('block.end'),
        body: (
          <ActionForm action={endBlockAction} onDone={done} submitLabel={t('block.end')}>
            {(error) => (
              <>
                <input type="hidden" name="id" value={block.id} />
                <Field label={t('block.endDate')} htmlFor="block-end" error={error('date')}>
                  <Input id="block-end" name="date" type="date" required defaultValue={ctx.today} />
                </Field>
              </>
            )}
          </ActionForm>
        ),
      }
    : {
        key: 'block',
        label: t('block.new'),
        body: (
          <ActionForm action={addBlockAction} onDone={done} submitLabel={t('block.new')}>
            {(error) => (
              <div className="grid gap-4 sm:grid-cols-2">
                <input type="hidden" name="bedId" value={bed.bedId} />
                <Field label={t('block.reason')} htmlFor="block-reason" error={error('reason')} className="sm:col-span-2">
                  <Input id="block-reason" name="reason" required />
                </Field>
                <Field label={t('fields.from')} htmlFor="block-from" error={error('fromDate')}>
                  <Input id="block-from" name="fromDate" type="date" required defaultValue={ctx.today} />
                </Field>
                <Field label={t('fields.to')} htmlFor="block-to" error={error('toDate')}>
                  <Input id="block-to" name="toDate" type="date" />
                </Field>
              </div>
            )}
          </ActionForm>
        ),
      };
  const acts = [checkOut, checkIn, move, planned, book, charge, blockAct].filter((a): a is Act => a !== null);
  // An overdue checkout opens straight on "Check out"; a plain free bed on "Check in".
  const [active, setActive] = useState<string | null>(bed.overdue ? 'out' : !stay && !nextBooking && !block ? 'in' : null);
  const shown = acts.find((a) => a.key === active);

  return (
    <div className="flex flex-col gap-4">
      {warning && (
        <p role="status" className="bg-warning-soft text-warning rounded-md px-3 py-2 text-sm">
          {warning}
        </p>
      )}
      <dl className="grid grid-cols-[minmax(0,9rem)_1fr] gap-x-4 gap-y-2 text-sm">
        <Row label={t('card.where')}>
          {bed.locationName} · {bed.propertyName} · {t(`kind.${bed.unitKind}`)}
        </Row>
        {stay && (
          <>
            <Row label={t('card.lives')}>
              <Link href={`/candidates/${stay.candidateId}/work`} className="font-medium underline-offset-2 hover:underline">
                {stay.candidateName}
              </Link>
            </Row>
            <Row label={t('card.since')}>
              {formatDate(stay.checkInDate)} · <span className="font-medium">{t('card.livesFor', { time: lived(stay.checkInDate, ctx.today, t) })}</span>
            </Row>
            <Row label={t('card.planned')}>
              {stay.plannedCheckOutDate ? (
                <span className={cn('font-medium', bed.overdue && 'text-danger')}>{formatDate(stay.plannedCheckOutDate)}</span>
              ) : (
                t('stay.openEnded')
              )}
              {stay.plannedCheckOutSource && stay.plannedCheckOutSource !== 'manual' && (
                <span className="text-muted italic"> — {t(`source.${stay.plannedCheckOutSource}`)}</span>
              )}
            </Row>
          </>
        )}
        {nextBooking && (
          <Row label={stay ? t('card.next') : t('booking.label')}>
            <span className="flex flex-wrap items-center gap-2">
              <span className={cn('flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium', BED_FILL.reserved)}>
                <BedSign tone="reserved" className="size-3" />
                {t('plan.booked', { date: short(nextBooking.fromDate) })}
              </span>
              {nextBooking.candidateId !== null ? (
                <Link href={`/candidates/${nextBooking.candidateId}/work`} className="hover:underline">
                  {nextBooking.name}
                </Link>
              ) : (
                nextBooking.name
              )}
              {nextBooking.toDate && <span className="text-muted">{t('bed.until', { date: formatDate(nextBooking.toDate) })}</span>}
              <ConfirmButton
                size="sm"
                message={t('booking.cancelConfirm')}
                onConfirm={async () => {
                  const r = await cancelBookingAction({ id: nextBooking.id });
                  if (r.ok) close();
                }}
              >
                {t('booking.cancel')}
              </ConfirmButton>
            </span>
          </Row>
        )}
        {block && (
          <Row label={t('block.label')}>
            {block.reason} ·{' '}
            {t('stay.period', { from: formatDate(block.fromDate), to: block.toDate ? formatDate(block.toDate) : t('stay.openEnded') })}
          </Row>
        )}
      </dl>

      <div className="flex flex-wrap gap-2">
        {acts.map((a, i) => (
          <Button
            key={a.key}
            type="button"
            size="sm"
            variant={active === a.key ? 'primary' : i === 0 && active === null ? 'primary' : 'secondary'}
            aria-expanded={active === a.key}
            onClick={() => setActive(active === a.key ? null : a.key)}
          >
            {a.label}
          </Button>
        ))}
        {!stay && !nextBooking && (
          <ConfirmButton
            size="sm"
            message={t('bed.archiveConfirm')}
            onConfirm={async () => {
              const r = await archiveBedAction({ bedId: bed.bedId });
              if (r.ok) close();
            }}
          >
            {t('bed.archive')}
          </ConfirmButton>
        )}
      </div>
      {shown && <div className="rounded-lg border p-3">{shown.body}</div>}
    </div>
  );
}

function CheckInForm({
  bed,
  ctx,
  onDone,
}: {
  bed: BedView;
  ctx: Ctx;
  onDone: (data: { warnings: string[] }) => void;
}) {
  const t = useTranslations('housing');
  const [mode, setMode] = useState<'auto' | 'none' | 'date'>('auto');
  return (
    <ActionForm action={checkInAction} onDone={onDone} submitLabel={t('stay.checkIn')}>
      {(error) => (
        <div className="flex flex-col gap-4">
          <input type="hidden" name="bedId" value={bed.bedId} />
          <Field label={t('fields.candidate')} htmlFor="in-candidate" error={error('candidateId')}>
            <SearchSelect id="in-candidate" name="candidateId" options={ctx.candidates} emptyLabel={t('fields.choose')} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('stay.checkInDate')} htmlFor="in-date" error={error('checkInDate')}>
              <Input id="in-date" name="checkInDate" type="date" required defaultValue={ctx.today} />
            </Field>
            <Field label={t('stay.planned')} htmlFor="in-mode" error={error('plannedMode')}>
              <Select id="in-mode" name="plannedMode" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
                <option value="auto">{t('stay.plannedAuto')}</option>
                <option value="none">{t('stay.openEnded')}</option>
                <option value="date">{t('stay.plannedDate')}</option>
              </Select>
            </Field>
            {mode === 'date' && (
              <Field label={t('stay.plannedCheckOut')} htmlFor="in-planned" error={error('plannedCheckOutDate')}>
                <Input id="in-planned" name="plannedCheckOutDate" type="date" required />
              </Field>
            )}
          </div>
          <ChargeFields error={error} currency={ctx.currency} />
          <Field label={t('fields.comment')} htmlFor="in-comment" error={error('comment')}>
            <Input id="in-comment" name="comment" />
          </Field>
        </div>
      )}
    </ActionForm>
  );
}

