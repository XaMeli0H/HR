/**
 * Whether this click is going to open another page of the app through the client router:
 * a plain left click on a link to a different address of this site. Clicks that open a new
 * tab, download a file or stay on the same address are not navigations.
 */
export function isAppNavigationClick(event: MouseEvent): boolean {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return false;
  }
  const link = (event.target as Element | null)?.closest?.('a');
  if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return false;
  const url = new URL(link.href, location.href);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return false;
  return url.pathname !== location.pathname || url.search !== location.search;
}
