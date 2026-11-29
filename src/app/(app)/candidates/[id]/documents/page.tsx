import { FileText } from 'lucide-react';
import { getFormatter, getTranslations } from 'next-intl/server';
import { Badge, Card, EmptyState, Table, Td, Th } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { loadCandidate } from '@/features/candidates/load';
import { DeleteDocumentButton } from '@/features/documents/DeleteDocumentButton';
import { DocumentFormButton } from '@/features/documents/DocumentFormButton';
import { listDocuments } from '@/features/documents/service';
import { documentStatus, type DocumentStatus } from '@/features/documents/status';
import { requireUser } from '@/lib/auth';
import { formatDate, today } from '@/lib/dates';

const STATUS_TONES = { ok: 'success', expiring: 'warning', expired: 'danger' } as const;

export default async function CandidateDocumentsPage({ params }: PageProps<'/candidates/[id]/documents'>) {
  const db = await roomDb();
  await requireUser();
  const candidate = await loadCandidate((await params).id);
  const [t, format, documents] = await Promise.all([
    getTranslations('documents'),
    getFormatter(),
    listDocuments(db, candidate.id),
  ]);
  const todayDate = today();

  const size = (bytes: number) =>
    bytes < 1024 * 1024
      ? format.number(Math.max(1, Math.round(bytes / 1024)), { style: 'unit', unit: 'kilobyte' })
      : format.number(bytes / (1024 * 1024), { style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 });
  const status = (s: DocumentStatus) =>
    s === 'none' ? <span className="text-muted">—</span> : <Badge tone={STATUS_TONES[s]}>{t(`status.${s}`)}</Badge>;

  return (
    <Card title={t('title')} actions={<DocumentFormButton candidateId={candidate.id} />}>
      {documents.length === 0 ? (
        <EmptyState icon={<FileText className="size-8" aria-hidden />} title={t('empty')} />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>{t('fields.type')}</Th>
              <Th>{t('fields.title')}</Th>
              <Th>{t('fields.file')}</Th>
              <Th>{t('fields.issuedAt')}</Th>
              <Th>{t('fields.expiresAt')}</Th>
              <Th>{t('fields.status')}</Th>
              <Th className="text-right">{t('fields.size')}</Th>
              <Th>{t('fields.uploadedBy')}</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {documents.map((d) => (
              <tr key={d.id}>
                <Td className="whitespace-nowrap">{t(`types.${d.type}`)}</Td>
                <Td label={t('fields.title')}>
                  {d.title ?? <span className="text-muted">—</span>}
                  {d.notes && <span className="text-muted block text-xs">{d.notes}</span>}
                </Td>
                <Td label={t('fields.file')}>
                  <a
                    href={`/api/files/${d.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-accent break-all hover:underline"
                    title={t('download')}
                  >
                    {d.fileName}
                  </a>
                </Td>
                <Td label={t('fields.issuedAt')} className="text-muted whitespace-nowrap">{d.issuedAt ? formatDate(d.issuedAt) : '—'}</Td>
                <Td label={t('fields.expiresAt')} className="text-muted whitespace-nowrap">{d.expiresAt ? formatDate(d.expiresAt) : '—'}</Td>
                <Td label={t('fields.status')}>{status(documentStatus(d.expiresAt, todayDate))}</Td>
                <Td label={t('fields.size')} className="text-muted text-right whitespace-nowrap">{size(d.sizeBytes)}</Td>
                <Td label={t('fields.uploadedBy')} className="text-muted">{d.uploadedByName}</Td>
                <Td actions>
                  <div className="flex justify-end">
                    <DeleteDocumentButton id={d.id} fileName={d.fileName} />
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}
