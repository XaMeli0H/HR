import { NotFoundView } from '@/components/shell/NotFoundView';

/** Shown inside the app shell when a page calls notFound() (an unknown candidate id, say). */
export default function AppNotFound() {
  return <NotFoundView />;
}
