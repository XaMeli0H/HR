import { NotFoundView } from '@/components/shell/NotFoundView';

/** Unknown URLs: rendered in the root layout, outside the app shell. */
export default function NotFound() {
  return <NotFoundView standalone />;
}
