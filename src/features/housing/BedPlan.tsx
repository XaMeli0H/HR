'use client';

import { BedDouble, Plus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState, useTransition, type ReactNode } from 'react';
import {
  Badge,
  ConfirmButton,
  Dialog,
  Field,
  Input,
  MoneyInput,
  SearchSelect,
  Select,
} from '@/components/ui';
import { HOUSING_CHARGE_PAYERS } from '@/db/enums';
import { cn } from '@/lib/cn';
import { formatDate } from '@/lib/dates';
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
import { ActionForm } from './dialogForm';
import type { BedView, UnitPlan } from './queries';
import type { BedStatus } from './status';

export const STATUS_TILE: Record<BedStatus, string> = {
  free: 'border-success bg-success-soft text-success',
  soon_free: 'border-warning bg-warning-soft text-warning',
  reserved: 'border-accent bg-accent-soft text-accent',
  occupied: 'bg-surface text-fg',
  unavailable: 'bg-surface text-muted border-dashed opacity-70',
};

type Option = { id: number; name: string };

type Ctx = {
  today: string;
  candidates: Option[];
  /** every bed of the property, for "move to" */
  beds: Option[];
  currency: Currency;
};

/** The units of a property with their beds; a bed opens its card with the actions. */
export function BedPlan({ units, ...ctx }: { units: UnitPlan[] } & Ctx) {
  const t = useTranslations('housing');
  const [openId, setOpenId] = useState<number | null>(null);
  const open = units.flatMap((u) => u.beds).find((b) => b.bedId === openId) ?? null;

  return (
    <>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {units.map((u) => (
          <section key={u.id} className="rounded-lg border p-3">
            <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">
                {t('unit.title', { number: u.number })}
                {u.floor && <span className="text-muted ml-2 text-sm font-normal">{t('unit.floorShort', { floor: u.floor })}</span>}
              </h3>
              <span className="flex items-center gap-2">
                <Badge>{t(`kind.${u.kind}`)}</Badge>
                <span className="text-muted text-xs">
                  {t('unit.freeOf', { free: u.counts.free, total: u.counts.total })}
                </span>
              </span>
            </header>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {u.beds.map((b) => (
                <BedTile key={b.bedId} bed={b} onOpen={() => setOpenId(b.bedId)} />
              ))}
              <AddBedButton unitId={u.id} />
            </div>
          </section>
        ))}
      </div>
      <Dialog
        open={open !== null}
        onClose={() => setOpenId(null)}
        title={open ? t('bed.title', { unit: open.unitNumber, bed: open.bedNumber }) : ''}
      >
        {open && <BedCard bed={open} ctx={ctx} close={() => setOpenId(null)} />}
      </Dialog>
    </>
  );
}

function BedTile({ bed, onOpen }: { bed: BedView; onOpen: () => void }) {
  const t = useTranslations('housing');
  const who = bed.stay?.candidateName ?? bed.nextBooking?.name ?? bed.block?.reason ?? t(`status.${bed.status}`);
  const when =
    bed.stay?.plannedCheckOutDate && !bed.overdue
      ? t('bed.until', { date: formatDate(bed.stay.plannedCheckOutDate) })
      : bed.nextBooking && !bed.stay
        ? t('bed.from', { date: formatDate(bed.nextBooking.fromDate) })
        : null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        'flex min-h-20 flex-col items-start gap-1 rounded-md border p-2 text-left text-sm hover:shadow',
        bed.overdue ? 'border-danger bg-danger-soft text-danger' : STATUS_TILE[bed.status],
      )}
    >
      <span className="flex w-full items-center justify-between text-xs opacity-80">
        <span className="flex items-center gap-1">
          <BedDouble className="size-3.5" aria-hidden />
          {bed.bedNumber}
        </span>
        <span>{bed.overdue ? t('bed.overdue') : t(`status.${bed.status}`)}</span>
      </span>
      <span className="line-clamp-2 font-medium">{who}</span>
      {when && <span className="text-xs opacity-80">{when}</span>}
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
      onClick={() => start(async () => void (await addBedAction({ unitId })))}
      className="text-muted hover:text-fg flex min-h-20 items-center justify-center gap-1 rounded-md border border-dashed text-sm"
    >
      <Plus className="size-4" aria-hidden />
      {t('bed.add')}
    </button>
  );
}

/** A collapsible section of the bed card with one form. */
function Section({ title, children, open }: { title: ReactNode; children: ReactNode; open?: boolean }) {
  return (
    <details open={open} className="rounded-md border px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium">{title}</summary>
      <div className="pt-3">{children}</div>
    </details>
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

function BedCard({ bed, ctx, close }: { bed: BedView; ctx: Ctx; close: () => void }) {
  const t = useTranslations('housing');
  const [warning, setWarning] = useState<string | null>(null);
  const done = (data?: { warnings?: string[] } | void) => {
    if (data && data.warnings?.length) setWarning(t(`warnings.${data.warnings[0]}`));
    else close();
  };
  const { stay, nextBooking, block } = bed;
  const otherBeds = ctx.beds.filter((b) => b.id !== bed.bedId);

  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted text-sm">
        {bed.locationName} · {bed.propertyName} · {t('unit.title', { number: bed.unitNumber })} · {t(`kind.${bed.unitKind}`)}
      </p>
      {warning && (
        <p role="status" className="bg-warning-soft text-warning rounded-md px-3 py-2 text-sm">
          {warning}
        </p>
      )}

      {stay && (
        <div className="rounded-md border p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link href={`/candidates/${stay.candidateId}/work`} className="font-medium hover:text-accent">
              {stay.candidateName}
            </Link>
            {bed.overdue ? <Badge tone="danger">{t('bed.overdue')}</Badge> : <Badge>{t(`status.${bed.status}`)}</Badge>}
          </div>
          <p className="text-muted mt-1">
            {t('stay.period', {
              from: formatDate(stay.checkInDate),
              to: stay.plannedCheckOutDate ? formatDate(stay.plannedCheckOutDate) : t('stay.openEnded'),
            })}
            {stay.plannedCheckOutSource && stay.plannedCheckOutSource !== 'manual' && (
              <> · {t(`source.${stay.plannedCheckOutSource}`)}</>
            )}
          </p>
        </div>
      )}
      {nextBooking && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
          <span>
            <span className="font-medium">{t('booking.label')}:</span> {nextBooking.name} ·{' '}
            {t('stay.period', {
              from: formatDate(nextBooking.fromDate),
              to: nextBooking.toDate ? formatDate(nextBooking.toDate) : t('stay.openEnded'),
            })}
          </span>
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
        </div>
      )}
      {block && (
        <div className="rounded-md border border-dashed p-3 text-sm">
          <span className="font-medium">{t('block.label')}:</span> {block.reason} ·{' '}
          {t('stay.period', {
            from: formatDate(block.fromDate),
            to: block.toDate ? formatDate(block.toDate) : t('stay.openEnded'),
          })}
        </div>
      )}

      {stay ? (
        <>
          <Section title={t('stay.checkOut')} open={bed.overdue}>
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
          </Section>
          <Section title={t('stay.changePlanned')}>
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
          </Section>
          <Section title={t('stay.move')}>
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
          </Section>
          <Section title={t('charge.change')}>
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
          </Section>
        </>
      ) : (
        <Section title={t('stay.checkIn')} open={!nextBooking && !block}>
          <CheckInForm bed={bed} ctx={ctx} onDone={done} />
        </Section>
      )}

      <Section title={t('booking.new')}>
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
      </Section>

      {block ? (
        <Section title={t('block.end')}>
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
        </Section>
      ) : (
        <Section title={t('block.new')}>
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
        </Section>
      )}

      {!stay && !nextBooking && (
        <div className="flex justify-end">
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
        </div>
      )}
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

