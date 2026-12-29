/*
 * Some actions of the section give the queue more to do, and the page is not read anew after them.
 * This is how they tell the bar over the tabs: it goes on with the sorting wherever the person is.
 */

const NUDGE = 'search:queue';

/** For the browser, after an action that has added work to the queue without `revalidatePath`. */
export function nudgeQueue(): void {
  window.dispatchEvent(new Event(NUDGE));
}

/** Returns the function that ends the listening. */
export function onQueueNudge(listener: () => void): () => void {
  window.addEventListener(NUDGE, listener);
  return () => window.removeEventListener(NUDGE, listener);
}
