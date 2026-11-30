import { ChevronLeft } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Card, PageHeader } from '@/components/ui';
import { IMPORT_COLUMNS } from '@/features/housing/csvImport';
import { ImportForm } from '@/features/housing/ImportForm';
import { toCsv } from '@/features/reports/csv';
import { requireUser } from '@/lib/auth';

export async function generateMetadata() {
  const t = await getTranslations('housing');
  return { title: t('import.title') };
}

export default async function HousingImportPage() {
  await requireUser();
  const t = await getTranslations('housing');
  const template = toCsv(
    IMPORT_COLUMNS.map((c) => t(`import.col.${c}`)),
    [
      ['Кишинёв', 'Дом на Мира', 'ул. Мира 1', t('ownership.own'), '1', '1', t('kind.male'), '1', '', 'Ravi Kumar', '01.12.2026', '', t('payer.worker'), '3000', 'MDL'],
      ['Кишинёв', 'Дом на Мира', 'ул. Мира 1', t('ownership.own'), '1', '1', t('kind.male'), '2', '', '', '', '', '', '', ''],
    ],
  );
  return (
    <>
      <Link href="/housing" className="text-muted hover:text-fg mb-2 inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" aria-hidden />
        {t('title')}
      </Link>
      <PageHeader title={t('import.title')} description={t('import.hint')} />
      <Card>
        <ImportForm template={template} />
      </Card>
    </>
  );
}
