'use client';

import { ErrorView } from '@/components/shell/ErrorView';

/** Errors above the app pages (in the app layout itself, or on the sign-in pages). */
export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorView error={error} retry={retry} standalone />;
}
