/** What an employee does: takes requests from clients, or fills vacancies. One person may do both. */
export const DUTIES = ['isSales', 'isRecruiter'] as const;
export type Duty = (typeof DUTIES)[number];

type Person = { id: number; name: string; disabledAt: number | null } & Record<Duty, boolean>;

/**
 * The one list of employees behind every «who is responsible» choice: active people with the
 * duty ticked in the settings. While nobody has it ticked, every active person is offered, so
 * that required fields can always be filled. `keep` = ids already chosen, never dropped.
 */
export function pickPeople(people: readonly Person[], duty: Duty, keep: Iterable<number | null | undefined> = []): { id: number; name: string }[] {
  const kept = new Set(keep);
  const active = people.filter((p) => p.disabledAt === null);
  const chosen = active.some((p) => p[duty]) ? active.filter((p) => p[duty]) : active;
  const ids = new Set(chosen.map((p) => p.id));
  return people.filter((p) => ids.has(p.id) || kept.has(p.id)).map(({ id, name }) => ({ id, name }));
}
