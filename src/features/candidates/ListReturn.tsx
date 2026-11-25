'use client';

import Link from 'next/link';
import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { safeQuery } from './listQuery';

/** sessionStorage key holding the query string of the candidates list last shown in this tab. */
const KEY = 'hr.candidates.listQuery';


/** The stored list query; '' when missing, unsafe or storage is unavailable. */
function readQuery(): string {
  try {
    return safeQuery(sessionStorage.getItem(KEY));
  } catch {
    return '';
  }
}

/** sessionStorage of this tab changes only by our own navigation, so there is nothing to subscribe to. */
const subscribe = () => () => {};

/** Placed on the candidates list: remembers its filters and page (`?status=…&page=N`) for the card's back link. */
export function RememberListQuery({ query }: { query: string }) {
  useEffect(() => {
    try {
      sessionStorage.setItem(KEY, safeQuery(query));
    } catch {
      // storage unavailable (private mode): the back link falls back to the default list
    }
  }, [query]);
  return null;
}

/**
 * Back link of the candidate card: the list with the filters and page it was
 * opened from, or the default list. The server snapshot is `/candidates`;
 * the client value is read after hydration, so hydration matches.
 */
export function BackToList({ className, children }: { className?: string; children: ReactNode }) {
  const query = useSyncExternalStore(subscribe, readQuery, () => '');
  return (
    <Link href={`/candidates${query}`} className={className}>
      {children}
    </Link>
  );
}
