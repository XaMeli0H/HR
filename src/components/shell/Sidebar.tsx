'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/cn';
import { NAV_ITEMS } from './nav';

function isActive(pathname: string, href: string) {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * `overdueCount` is shown as a badge on the deadlines item; nothing when 0.
 * `vertical`: always a column (the phone drawer); otherwise a row up to `md`.
 */
export function Sidebar({ overdueCount = 0, vertical = false }: { overdueCount?: number; vertical?: boolean }) {
  const pathname = usePathname();
  const t = useTranslations('nav');
  return (
    <nav aria-label={t('menu')} className={cn(
        'relative flex w-full max-w-full min-w-0 gap-0.5',
        vertical ? 'flex-col' : 'overflow-x-auto md:flex-col',
      )}
    >
      {NAV_ITEMS.map(({ href, key, icon: Icon }) => {
        const active = isActive(pathname, href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex shrink-0 items-center gap-2.5 rounded-md px-2.5 text-sm whitespace-nowrap transition-colors duration-150',
              vertical ? 'py-2.5' : 'py-1.5',
              active ? 'bg-accent-soft text-accent font-medium' : 'text-fg hover:bg-surface-hover',
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden />
            {t(key)}
            {href === '/deadlines' && overdueCount > 0 && (
              <span className="bg-danger ml-auto rounded-full px-1.5 text-xs font-medium text-white">
                <span aria-hidden>{overdueCount}</span>
                <span className="sr-only">{t('overdue', { count: overdueCount })}</span>
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
