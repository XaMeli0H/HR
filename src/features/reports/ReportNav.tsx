import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/cn';
import { REPORT_IDS, reportQuery, type ReportId } from './filter';

/** Report tabs as plain links: the current report lives in the query string. */
export function ReportNav({ current, range }: { current: ReportId; range: { from?: string; to?: string } }) {
  const t = useTranslations('reports.tabs');
  return (
    <nav className="relative mb-4 flex gap-1 overflow-x-auto border-b">
      {REPORT_IDS.map((id) => (
        <Link
          key={id}
          href={`/reports${reportQuery(id, range, true)}`}
          aria-current={id === current ? 'page' : undefined}
          className={cn(
            '-mb-px border-b-2 px-3 py-2 text-sm whitespace-nowrap',
            id === current ? 'border-accent text-fg font-medium' : 'text-muted hover:text-fg border-transparent',
          )}
        >
          {t(id)}
        </Link>
      ))}
    </nav>
  );
}
