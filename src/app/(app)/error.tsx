'use client';

import { ErrorView } from '@/components/shell/ErrorView';

/** Error boundary of the app pages; the shell (sidebar, top bar) stays visible. */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorView error={error} retry={retry} />;
}
