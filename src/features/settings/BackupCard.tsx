import { getFormatter, getTranslations } from 'next-intl/server';
import { Badge, Card } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatDateTime } from '@/lib/dates';
import type { BackupOverview } from './backup-status';

/** Read-only backup health for the settings page (server component; no button starts a backup). */
export async function BackupCard({ overview }: { overview: BackupOverview }) {
  const [t, format] = await Promise.all([getTranslations('settings.backup'), getFormatter()]);
  const { status, health } = overview;

  if (overview.remote) {
    return (
      <Card title={t('title')}>
        <p className="text-muted text-sm">{t('remote')}</p>
      </Card>
    );
  }

  if (!status) {
    const unreadable = health.kind === 'unreadable';
    return (
      <Card title={t('title')} actions={unreadable ? <Badge tone="warning">{t('state.unreadable')}</Badge> : undefined}>
        <div className="flex flex-col gap-2 text-sm">
          <p className={cn(unreadable && 'bg-warning-soft text-warning rounded-md px-3 py-2')}>{unreadable ? t('unreadable') : t('none')}</p>
          <p className="text-muted">{t('noneHint')}</p>
        </div>
      </Card>
    );
  }

  const size = (bytes: number) =>
    bytes < 1024 * 1024
      ? format.number(Math.max(1, Math.round(bytes / 1024)), { style: 'unit', unit: 'kilobyte' })
      : bytes < 1024 ** 3
        ? format.number(bytes / 1024 ** 2, { style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 })
        : format.number(bytes / 1024 ** 3, { style: 'unit', unit: 'gigabyte', maximumFractionDigits: 1 });
  const yesNo = (v: boolean | null, nullText: string) => (v === null ? nullText : v ? t('yes') : t('no'));
  const alert =
    health.kind === 'failed'
      ? t('failed')
      : health.kind === 'stale'
        ? t('stale')
        : health.kind === 'unencrypted'
          ? t('unencrypted')
          : health.kind === 'noUpload'
            ? t('noUpload')
            : null;
  const reason = health.kind === 'failed' ? status.error : status.warning;

  // Details of the last GOOD copy, also after a failed run (older status files: this run's fields).
  const good =
    status.lastSuccess ??
    (status.ok && status.file !== null && status.sizeBytes !== null && status.lastSuccessAt !== null
      ? { at: status.lastSuccessAt, file: status.file, sizeBytes: status.sizeBytes, encrypted: status.encrypted ?? false, uploaded: status.uploaded }
      : null);
  const rows: [string, string][] = [
    [t('lastSuccess'), good ? formatDateTime(good.at) : status.lastSuccessAt !== null ? formatDateTime(status.lastSuccessAt) : t('never')],
  ];
  if (good) {
    rows.push([t('size'), size(good.sizeBytes)]);
    rows.push([t('encrypted'), yesNo(good.encrypted, t('no'))]);
    rows.push([t('uploaded'), yesNo(good.uploaded, t('notConfigured'))]);
  }
  rows.push([t('lastRun'), formatDateTime(status.lastRunAt)]);

  return (
    <Card title={t('title')} actions={<Badge tone={health.tone}>{t(`state.${health.kind === 'none' || health.kind === 'unreadable' ? 'ok' : health.kind}`)}</Badge>}>
      <div className="flex flex-col gap-3 text-sm">
        {(alert || reason) && (
          <div
            role={health.tone === 'danger' ? 'alert' : undefined}
            className={cn(
              'flex flex-col gap-1 rounded-md px-3 py-2',
              health.tone === 'danger' ? 'bg-danger-soft text-danger' : 'bg-warning-soft text-warning',
            )}
          >
            {alert && <p>{alert}</p>}
            {reason && <p>{t('reason', { text: reason })}</p>}
          </div>
        )}
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-muted">{t('readOnly')}</p>
      </div>
    </Card>
  );
}
