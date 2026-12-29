/**
 * Runs once when the server starts: brings the database schema up to date.
 * Not on Vercel: there the build does it (`pnpm build:vercel`), so that a cold
 * start does not wait for the database and the server needs no migration files.
 * Such a server stays up between requests, so it also cleans the search every hour;
 * on Vercel a timer has nowhere to live, and the cleaning runs when pages are opened.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { onVercel } = await import('@/lib/hosting');
  if (!onVercel()) {
    const { db } = await import('@/db');
    const { migrate } = await import('@/db/migrate');
    await migrate(db);
    const { keepSearchClean } = await import('@/features/search/cleanup');
    keepSearchClean(db);
  }
}
