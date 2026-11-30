'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Field, Input, MoneyInput, Select, Textarea } from '@/components/ui';
import { ACCEPT_ATTRIBUTE, FILE_TOO_LARGE_ERROR, MAX_UPLOAD_BYTES, MAX_UPLOAD_MB } from '@/features/documents/files';
import type { ActionResult } from '@/lib/action';
import type { Currency } from '@/lib/money';
import { HOUSING_COST_CATEGORIES, HOUSING_OWNERSHIPS, HOUSING_UNIT_KINDS } from '@/db/enums';
import {
  addCostAction,
  createLeaseAction,
  createLocationAction,
  createPropertyAction,
  createUnitAction,
  updatePropertyAction,
} from './actions';
import { ActionForm, DialogButton } from './dialogForm';

export function LocationFormButton({ users }: { users: { id: number; name: string }[] }) {
  const t = useTranslations('housing');
  return (
    <DialogButton label={t('location.new')} title={t('location.new')}>
      {(close) => (
        <ActionForm action={createLocationAction} onDone={close} submitLabel={t('actions.save')}>
          {(error) => (
            <>
              <Field label={t('location.name')} htmlFor="location-name" error={error('name')}>
                <Input id="location-name" name="name" required />
              </Field>
              <Field label={t('location.manager')} htmlFor="location-manager" error={error('managerUserId')}>
                <Select id="location-manager" name="managerUserId" defaultValue="">
                  <option value="">{t('location.noManager')}</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('fields.notes')} htmlFor="location-notes" error={error('notes')}>
                <Textarea id="location-notes" name="notes" rows={2} />
              </Field>
            </>
          )}
        </ActionForm>
      )}
    </DialogButton>
  );
}

type PropertyValues = {
  id: number;
  name: string;
  address: string | null;
  ownership: (typeof HOUSING_OWNERSHIPS)[number];
  siteContactName: string | null;
  siteContactPhone: string | null;
  rules: string | null;
  notes: string | null;
};

/** New property (with `locations`) or editing `property`. A new one opens its plan. */
export function PropertyFormButton({
  locations,
  property,
}: {
  locations?: { id: number; name: string }[];
  property?: PropertyValues;
}) {
  const t = useTranslations('housing');
  const router = useRouter();
  const title = property ? t('property.edit') : t('property.new');
  return (
    <DialogButton label={title} title={title} icon={!property}>
      {(close) => (
        <ActionForm
          action={property ? updatePropertyAction : createPropertyAction}
          onDone={({ id }) => {
            close();
            if (!property) router.push(`/housing/properties/${id}`);
          }}
          submitLabel={t('actions.save')}
        >
          {(error) => (
            <div className="grid gap-4 sm:grid-cols-2">
              {property ? (
                <input type="hidden" name="id" value={property.id} />
              ) : (
                <Field label={t('fields.location')} htmlFor="property-location" error={error('locationId')}>
                  <Select id="property-location" name="locationId" required>
                    {locations?.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              <Field label={t('property.ownership')} htmlFor="property-ownership" error={error('ownership')}>
                <Select id="property-ownership" name="ownership" defaultValue={property?.ownership ?? 'own'}>
                  {HOUSING_OWNERSHIPS.map((o) => (
                    <option key={o} value={o}>
                      {t(`ownership.${o}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('property.name')} htmlFor="property-name" error={error('name')} className="sm:col-span-2">
                <Input id="property-name" name="name" required defaultValue={property?.name ?? ''} />
              </Field>
              <Field label={t('property.address')} htmlFor="property-address" error={error('address')} className="sm:col-span-2">
                <Input id="property-address" name="address" defaultValue={property?.address ?? ''} />
              </Field>
              <Field label={t('property.contactName')} htmlFor="property-contactName" error={error('siteContactName')}>
                <Input id="property-contactName" name="siteContactName" defaultValue={property?.siteContactName ?? ''} />
              </Field>
              <Field label={t('property.contactPhone')} htmlFor="property-contactPhone" error={error('siteContactPhone')}>
                <Input
                  id="property-contactPhone"
                  name="siteContactPhone"
                  type="tel"
                  defaultValue={property?.siteContactPhone ?? ''}
                />
              </Field>
              <Field label={t('property.rules')} htmlFor="property-rules" error={error('rules')} className="sm:col-span-2">
                <Textarea id="property-rules" name="rules" rows={2} defaultValue={property?.rules ?? ''} />
              </Field>
              <Field label={t('fields.notes')} htmlFor="property-notes" error={error('notes')} className="sm:col-span-2">
                <Textarea id="property-notes" name="notes" rows={2} defaultValue={property?.notes ?? ''} />
              </Field>
            </div>
          )}
        </ActionForm>
      )}
    </DialogButton>
  );
}

export function UnitFormButton({ propertyId }: { propertyId: number }) {
  const t = useTranslations('housing');
  return (
    <DialogButton label={t('unit.new')} title={t('unit.new')}>
      {(close) => (
        <ActionForm action={createUnitAction} onDone={close} submitLabel={t('actions.save')}>
          {(error) => (
            <div className="grid gap-4 sm:grid-cols-2">
              <input type="hidden" name="propertyId" value={propertyId} />
              <Field label={t('unit.number')} htmlFor="unit-number" error={error('number')}>
                <Input id="unit-number" name="number" required />
              </Field>
              <Field label={t('unit.floor')} htmlFor="unit-floor" error={error('floor')}>
                <Input id="unit-floor" name="floor" />
              </Field>
              <Field label={t('unit.kind')} htmlFor="unit-kind" error={error('kind')}>
                <Select id="unit-kind" name="kind" defaultValue="mixed">
                  {HOUSING_UNIT_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {t(`kind.${k}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('unit.bedCount')} htmlFor="unit-beds" error={error('bedCount')}>
                <Input id="unit-beds" name="bedCount" type="number" min={1} max={30} defaultValue={2} required />
              </Field>
            </div>
          )}
        </ActionForm>
      )}
    </DialogButton>
  );
}

export function LeaseFormButton({
  propertyId,
  today,
  currency,
}: {
  propertyId: number;
  today: string;
  currency: Currency;
}) {
  const t = useTranslations('housing');
  return (
    <DialogButton label={t('lease.new')} title={t('lease.new')}>
      {(close) => (
        <ActionForm action={createLeaseAction} onDone={close} submitLabel={t('actions.save')}>
          {(error) => (
            <div className="grid gap-4 sm:grid-cols-2">
              <input type="hidden" name="propertyId" value={propertyId} />
              <Field label={t('lease.landlord')} htmlFor="lease-landlord" error={error('landlordName')}>
                <Input id="lease-landlord" name="landlordName" required />
              </Field>
              <Field label={t('lease.contact')} htmlFor="lease-contact" error={error('landlordContact')}>
                <Input id="lease-contact" name="landlordContact" />
              </Field>
              <Field label={t('lease.start')} htmlFor="lease-start" error={error('startDate')}>
                <Input id="lease-start" name="startDate" type="date" required defaultValue={today} />
              </Field>
              <Field label={t('lease.end')} htmlFor="lease-end" error={error('endDate')}>
                <Input id="lease-end" name="endDate" type="date" />
              </Field>
              <Field label={t('lease.monthly')} htmlFor="lease-monthly" error={error('monthly')}>
                <MoneyInput id="lease-monthly" name="monthly" currencyName="currency" defaultCurrency={currency} required />
              </Field>
              <Field label={t('lease.noticeDays')} htmlFor="lease-notice" error={error('noticeDays')}>
                <Input id="lease-notice" name="noticeDays" type="number" min={0} max={365} />
              </Field>
              <Field label={t('lease.includes')} htmlFor="lease-includes" error={error('includes')} className="sm:col-span-2">
                <Input id="lease-includes" name="includes" />
              </Field>
              <Field label={t('fields.notes')} htmlFor="lease-notes" error={error('notes')} className="sm:col-span-2">
                <Textarea id="lease-notes" name="notes" rows={2} />
              </Field>
            </div>
          )}
        </ActionForm>
      )}
    </DialogButton>
  );
}

export function CostFormButton({
  propertyId,
  period,
  currency,
}: {
  propertyId: number;
  period: string;
  currency: Currency;
}) {
  const t = useTranslations('housing');
  return (
    <DialogButton label={t('cost.new')} title={t('cost.new')}>
      {(close) => (
        <ActionForm action={addCostAction} onDone={close} submitLabel={t('actions.save')}>
          {(error) => (
            <div className="grid gap-4 sm:grid-cols-2">
              <input type="hidden" name="propertyId" value={propertyId} />
              <Field label={t('cost.period')} htmlFor="cost-period" error={error('period')}>
                <Input id="cost-period" name="period" type="month" required defaultValue={period} />
              </Field>
              <Field label={t('cost.category')} htmlFor="cost-category" error={error('category')}>
                <Select id="cost-category" name="category" defaultValue="utilities">
                  {HOUSING_COST_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {t(`costCategory.${c}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('cost.amount')} htmlFor="cost-amount" error={error('amount')} className="sm:col-span-2">
                <MoneyInput id="cost-amount" name="amount" currencyName="currency" defaultCurrency={currency} required />
              </Field>
              <Field label={t('fields.notes')} htmlFor="cost-notes" error={error('notes')} className="sm:col-span-2">
                <Input id="cost-notes" name="notes" />
              </Field>
            </div>
          )}
        </ActionForm>
      )}
    </DialogButton>
  );
}

/** Uploads the scanned contract of a lease (replaces the one it had). */
export function LeaseFileButton({ leaseId, hasFile }: { leaseId: number; hasFile: boolean }) {
  const t = useTranslations('housing');
  const td = useTranslations('documents');
  const router = useRouter();
  const upload = async (form: FormData): Promise<ActionResult<null>> => {
    const file = form.get('file');
    if (file instanceof File && file.size > MAX_UPLOAD_BYTES) {
      return { ok: false, error: FILE_TOO_LARGE_ERROR, fieldErrors: { file: FILE_TOO_LARGE_ERROR } };
    }
    try {
      const response = await fetch(`/api/housing/leases/${leaseId}/file`, { method: 'POST', body: form });
      if (response.status === 413) return { ok: false, error: FILE_TOO_LARGE_ERROR, fieldErrors: { file: FILE_TOO_LARGE_ERROR } };
      return (await response.json()) as ActionResult<null>;
    } catch {
      return { ok: false, error: 'common.errors.unknown' };
    }
  };
  const label = hasFile ? t('lease.replaceFile') : t('lease.attachFile');
  return (
    <DialogButton label={label} title={label} variant="ghost" icon={false}>
      {(close) => (
        <ActionForm
          action={upload}
          onDone={() => {
            close();
            // A route handler, unlike a server action, does not refresh the page by itself.
            router.refresh();
          }}
          submitLabel={t('actions.save')}
        >
          {(error) => (
            <Field label={td('fields.file')} htmlFor={`lease-file-${leaseId}`} error={error('file')} hint={td('fileHint', { max: MAX_UPLOAD_MB })}>
              <Input id={`lease-file-${leaseId}`} name="file" type="file" accept={ACCEPT_ATTRIBUTE} required />
            </Field>
          )}
        </ActionForm>
      )}
    </DialogButton>
  );
}
