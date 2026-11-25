/**
 * A stored candidates-list query string, or '' when it is not a plain `?…`
 * query. The path is always `/candidates`, so the back link never leaves the list.
 */
export function safeQuery(value: string | null | undefined): string {
  return value && value.startsWith('?') && value.length <= 1000 && !/[#\s]/.test(value) ? value : '';
}
