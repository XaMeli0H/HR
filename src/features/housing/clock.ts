import { AsyncLocalStorage } from 'node:async_hooks';
import { today } from '@/lib/dates';

/*
 * "Today" for the housing rules (an overdue stay holds its bed through today). Normally the
 * real date; the demo loader counts everything from its own day and runs under `withToday`.
 */
const store = new AsyncLocalStorage<string>();

export function housingToday(): string {
  return store.getStore() ?? today();
}

export function withToday<T>(day: string, fn: () => Promise<T>): Promise<T> {
  return store.run(day, fn);
}
