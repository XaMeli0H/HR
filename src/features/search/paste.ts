import { LINE_BREAK, visibleText } from './text';

/*
 * The cutting of a paste into adverts. The paste screen counts them with the same function as the
 * server, so nothing of the server may be imported here.
 */

/** The separator line the screen offers. */
export const SEPARATOR = '---';

/** A line of nothing but three or more hyphens. A phone turns two typed ones into «—», so that counts for two. */
function isSeparator(line: string): boolean {
  return /^[-–]{3,}$/.test(line.replace(/\s+/g, '').replaceAll('—', '--'));
}

/** Splits pasted text into adverts at the separator lines. */
export function splitPasted(text: string): string[] {
  const parts: string[][] = [[]];
  // An unseen sign in a separator line must not keep it from being one.
  for (const line of visibleText(text).split(LINE_BREAK)) {
    if (isSeparator(line)) parts.push([]);
    else parts[parts.length - 1].push(line);
  }
  return parts.map((lines) => lines.join('\n').trim()).filter((part) => part !== '');
}
