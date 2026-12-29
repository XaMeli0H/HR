/** Which readings of the lists are older than what has been marked on them. */
export type ListAge = {
  /** Something was written at `at`, by the server's clock; without it, it may have been. */
  mark(at?: number): void;
  /** Whether the list read at `stamp` is behind a mark, and so is to be read anew. */
  isBehind(stamp: number): boolean;
};

export function listAge(): ListAge {
  let marked = 0;
  /** the latest reading shown */
  let newest = 0;
  return {
    mark(at) {
      // With the answer lost, everything shown so far counts as behind.
      marked = Math.max(marked, at ?? newest);
    },
    isBehind(stamp) {
      newest = Math.max(newest, stamp);
      if (stamp > marked) return false;
      // A refresh drops all the kept copies, so whatever is shown next is read after this mark.
      // Forgetting it also keeps a server clock set back from refreshing over and over.
      marked = 0;
      return true;
    },
  };
}
