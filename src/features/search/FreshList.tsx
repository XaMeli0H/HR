'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { listAge } from './listAge';

/** One account for the tab: marks made on one list put the others behind too. */
const lists = listAge();

/** `at`: when the server wrote the mark; not given when no answer says so. */
export function markStale(at?: number) {
  lists.mark(at);
}

/**
 * The «back» button, or a page still on its way, may bring a list read before a mark was written.
 * Only such a list is read again: a refresh drops all the kept copies, and «back» would then lose
 * the place in a long list. A list read after the mark is left alone.
 */
export function FreshList({ stamp }: { stamp: number }) {
  const router = useRouter();
  useEffect(() => {
    if (lists.isBehind(stamp)) router.refresh();
  }, [router, stamp]);
  return null;
}
