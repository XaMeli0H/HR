/*
 * The search counts its days and months in UTC: the monthly limit and the daily counts
 * must not depend on where the server or the employee is.
 */

/** `YYYY-MM-DD` of the instant `ms`, UTC. */
export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** `YYYY-MM` of the instant `ms`, UTC. */
export function utcMonth(ms: number): string {
  return new Date(ms).toISOString().slice(0, 7);
}
