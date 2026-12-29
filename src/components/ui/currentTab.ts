/** Whether the tab is the one for this address; a `nested` tab also stays on the pages below its own. */
export function isCurrentTab(pathname: string, item: { href: string; nested?: true }): boolean {
  return pathname === item.href || (item.nested === true && pathname.startsWith(`${item.href}/`));
}
