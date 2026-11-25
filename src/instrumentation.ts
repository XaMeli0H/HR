/** Runs once when the server starts: brings the database schema up to date. */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { db } = await import('@/db');
    const { migrate } = await import('@/db/migrate');
    await migrate(db);
  }
}
