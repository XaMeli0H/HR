import { useTranslations } from 'next-intl';
import { Table, Td, Th } from '@/components/ui';
import type { DirectionCounts, DirectionSummary } from './crm';

const COLUMNS: (keyof DirectionCounts)[] = ['needed', 'openVacancies', 'closedVacancies', 'found', 'presented', 'agreed', 'hired'];

/** Recruitment results split by direction: local, foreign and (if any) vacancies without a direction. */
export function DirectionSummaryTable({ summary }: { summary: DirectionSummary }) {
  const t = useTranslations('employers.summary');
  const td = useTranslations('common.directions');
  const unsetUsed = COLUMNS.some((c) => summary.unset[c] > 0);
  const rows = (['local', 'foreign', ...(unsetUsed ? ['unset'] : [])] as (keyof DirectionSummary)[]).map((key) => ({
    key,
    counts: summary[key],
  }));
  return (
    <Table>
      <thead>
        <tr>
          <Th>{t('direction')}</Th>
          {COLUMNS.map((c) => (
            <Th key={c} className="text-right">
              {t(c)}
            </Th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(({ key, counts }) => (
          <tr key={key}>
            <Td label={t('direction')} className="font-medium">
              {key === 'unset' ? t('unset') : td(key)}
            </Td>
            {COLUMNS.map((c) => (
              <Td key={c} label={t(c)} className="text-right tabular-nums">
                {counts[c]}
              </Td>
            ))}
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
