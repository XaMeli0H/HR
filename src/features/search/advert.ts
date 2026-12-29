/* How an advert is shown. Client-safe. */

const LONG_CHARS = 600;
const LONG_LINES = 8;

/**
 * The address to make a link of, or null unless it is an `http:` or `https:` one. Given back as
 * parsed, so always full: `https:/api/x` as it came would lead to our own site.
 */
export function webUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const { protocol, href } = new URL(value);
    return protocol === 'http:' || protocol === 'https:' ? href : null;
  } catch {
    return null;
  }
}

/** Whether the text is shown folded at first. Judged by the text itself, so the server and the browser agree. */
export function isLongAdvert(text: string): boolean {
  return text.length > LONG_CHARS || text.split('\n').length > LONG_LINES;
}
