import { ChevronLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { buttonClass } from './Button';

type PaginationProps = {
  page: number;
  pageCount: number;
  total: number;
  /** Path of the list, e.g. `/candidates`. */
  pathname: string;
  /** Every other query parameter of the page; kept on each link. */
  params?: Record<string, string | number | boolean | undefined | null>;
  /** Query parameter that carries the page number. */
  param?: string;
};

/** Query string for `page` that keeps every other parameter; page 1 drops the parameter. */
export function pageHref(pathname: string, params: PaginationProps['params'], page: number, param = 'page'): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (key !== param && value !== undefined && value !== null && value !== false && value !== '') {
      query.set(key, String(value));
    }
  }
  if (page > 1) query.set(param, String(page));
  const text = query.toString();
  return text ? `${pathname}?${text}` : pathname;
}

/**
 * Previous / next links, "page X of Y" and the total, driven by the `?page=`
 * query parameter. Renders only the total when everything fits on one page,
 * nothing for an empty list.
 */
export function Pagination({ page, pageCount, total, pathname, params, param = 'page' }: PaginationProps) {
  const t = useTranslations('common.pagination');
  if (total === 0) return null;
  const link = (to: number, enabled: boolean, children: ReactNode, rel: string) =>
    enabled ? (
      <Link href={pageHref(pathname, params, to, param)} rel={rel} className={buttonClass('secondary', 'sm')}>
        {children}
      </Link>
    ) : (
      <span aria-disabled="true" className={cn(buttonClass('secondary', 'sm'), 'pointer-events-none opacity-50')}>
        {children}
      </span>
    );
  return (
    <nav aria-label={t('label')} className="relative mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
      <span className="text-muted">{t('total', { count: total })}</span>
      {pageCount > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          {link(
            page - 1,
            page > 1,
            <>
              <ChevronLeft className="size-4" aria-hidden />
              {t('previous')}
            </>,
            'prev',
          )}
          <span className="text-muted">{t('pageOf', { page, pageCount })}</span>
          {link(
            page + 1,
            page < pageCount,
            <>
              {t('next')}
              <ChevronRight className="size-4" aria-hidden />
            </>,
            'next',
          )}
        </div>
      )}
    </nav>
  );
}
