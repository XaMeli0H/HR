/** `start` and `scrollLeft` are counted from the beginning of what the strip holds. */
type Strip = { width: number; start: number; tabWidth: number; scrollLeft: number };

/** Where to scroll the strip for the tab to be seen whole; a tab wider than the strip is shown from its beginning. */
export function tabScrollLeft({ width, start, tabWidth, scrollLeft }: Strip): number {
  if (start < scrollLeft || tabWidth > width) return start;
  return Math.max(scrollLeft, start + tabWidth - width);
}
