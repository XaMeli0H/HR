import { ChevronLeft } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Button, Card, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { listHousingAudit } from '@/features/housing/events';
import { AUDIT_ENTITIES, auditParamsSchema } from '@/features/housing/schema';
import { requireUser } from '@/lib/auth';
import { formatDate, formatDateTime } from '@/lib/dates';
import { roomDb } from '@/lib/room';

export async function generateMetadata() {
  const t = await getTranslations('housing');
  return { title: t('audit.title') };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** `{from: "2046-01-01", to: null}` → `from: 01.01.2046, to: —`. */
function details(data: Record<string, unknown> | null): string {
  if (!data) return '';
  return Object.entries(data)
    .map(([k, v]) => `${k}: ${v === null || v === undefined ? '—' : typeof v === 'string' && DATE.test(v) ? formatDate(v) : String(v)}`)
    .join(', ');
}

export default async function HousingAuditPage({ searchParams }: PageProps<'/housing/audit'>) {
  const db = await roomDb();
  await requireUser();
  const params = auditParamsSchema.parse(await searchParams);
  const page = params.page ?? 1;
  const [t, { rows, hasMore }] = await Promise.all([
    getTranslations('housing'),
    listHousingAudit(db, { entity: params.entity, page }),
  ]);
  const href = (p: number) => {
    const q = new URLSearchParams();
    if (params.entity) q.set('entity', params.entity);
    if (p > 1) q.set('page', String(p));
    const s = q.toString();
    return s ? `/housing/audit?${s}` : '/housing/audit';
  };
  const label = (group: 'entity' | 'action', key: string) =>
    t.has(`audit.${group}.${key}`) ? t(`audit.${group}.${key}` as 'audit.entity.stay') : key;

  return (
    <>
      <Link href="/housing" className="text-muted hover:text-fg mb-2 inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" aria-hidden />
        {t('title')}
      </Link>
      <PageHeader title={t('audit.title')} />
      <form className="mb-4 flex flex-wrap items-end gap-3" action="/housing/audit">
        <Select name="entity" defaultValue={params.entity ?? ''} aria-label={t('audit.what')} className="sm:w-auto">
          <option value="">{t('audit.any')}</option>
          {AUDIT_ENTITIES.map((e) => (
            <option key={e} value={e}>
              {t(`audit.entity.${e}`)}
            </option>
          ))}
        </Select>
        <Button type="submit" variant="secondary">
          {t('actions.show')}
        </Button>
      </form>
      <Card>
        {rows.length === 0 ? (
          <p className="text-muted text-sm">{t('audit.none')}</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t('audit.when')}</Th>
                <Th>{t('audit.who')}</Th>
                <Th>{t('audit.what')}</Th>
                <Th>{t('audit.details')}</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <Td className="whitespace-nowrap tabular-nums">{formatDateTime(r.at)}</Td>
                  <Td label={t('audit.who')}>{r.userName ?? <span className="text-muted">{t('audit.system')}</span>}</Td>
                  <Td label={t('audit.what')}>
                    {label('entity', r.entity)} #{r.entityId} · {label('action', r.action)}
                  </Td>
                  <Td label={t('audit.details')} className="text-muted text-xs break-all">
                    {details(r.data)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        {(page > 1 || hasMore) && (
          <div className="mt-3 flex justify-between text-sm">
            {page > 1 ? (
              <Link href={href(page - 1)} className="hover:text-accent">
                ← {t('audit.newer')}
              </Link>
            ) : (
              <span />
            )}
            {hasMore && (
              <Link href={href(page + 1)} className="hover:text-accent">
                {t('audit.older')} →
              </Link>
            )}
          </div>
        )}
      </Card>
    </>
  );
}
