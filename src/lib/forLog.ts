/**
 * What of an error may go to the server's log. The message, the stack and the `params` of a failed
 * query hold its values: texts, names, phones. The words of the database, in the cause, name only
 * the columns.
 */
export function forLog(error: unknown): unknown {
  // It is drizzle's `DrizzleQueryError`, known by its fields and not by its class: in a Next build the
  // pages have a copy of drizzle of their own, and the connection is opened by another one.
  if (error instanceof Error && 'query' in error && 'params' in error) return { query: error.query, cause: error.cause };
  return error;
}
