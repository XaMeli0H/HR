/**
 * The best time of three runs, in milliseconds: the machine is busy with other tests too. The limits of the tests
 * stand far above it: they catch a time that grows with the square of the length, not a slow machine. A text that
 * takes long gets a test of its own: on a busy machine a sum of such measurements does not fit into the time limit
 * of one test.
 */
export function bestTime(work: () => unknown): number {
  const times = Array.from({ length: 3 }, () => {
    const started = performance.now();
    work();
    return performance.now() - started;
  });
  return Math.min(...times);
}
