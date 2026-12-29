'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { isCurrentTab } from './currentTab';

export type TabItem = {
  href: string;
  label: ReactNode;
  /** The tab is also the current one on the pages below its address. */
  nested?: true;
};

/** Navigation tabs: each tab is a page, the current one follows the URL. */
export function Tabs({ items }: { items: TabItem[] }) {
  const pathname = usePathname();
  return (
    <nav className="relative mb-4 flex gap-1 overflow-x-auto border-b">
      {items.map((item) => {
        const active = isCurrentTab(pathname, item);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              '-mb-px border-b-2 px-3 py-2.5 text-sm whitespace-nowrap transition-colors duration-150 sm:py-2',
              active ? 'border-accent text-fg font-medium' : 'text-muted hover:text-fg border-transparent',
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
