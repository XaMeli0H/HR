import { ArrowDownRight, Circle, Diamond, TriangleAlert, X } from 'lucide-react';
import type { BedStatus } from './status';

/*
 * One look for a bed status everywhere (plan, timeline, overview): a colour, stripes on the
 * statuses that are "in between" (soon free, booked, closed) and a small sign, so the status
 * reads without colour too.
 */

export type BedTone = BedStatus | 'overdue';

/** Filled background with white text. */
export const BED_FILL: Record<BedTone, string> = {
  occupied: 'bg-bed-occupied text-white',
  free: 'bg-bed-free text-white',
  soon_free: 'bg-bed-soon stripes text-white',
  reserved: 'bg-bed-reserved stripes text-white',
  unavailable: 'bg-bed-closed stripes text-white',
  overdue: 'bg-bed-overdue text-white',
};

/** Just the colour (bars, dots). */
export const BED_BG: Record<BedTone, string> = {
  occupied: 'bg-bed-occupied',
  free: 'bg-bed-free',
  soon_free: 'bg-bed-soon',
  reserved: 'bg-bed-reserved',
  unavailable: 'bg-bed-closed',
  overdue: 'bg-bed-overdue',
};

export function BedSign({ tone, className = 'size-4' }: { tone: BedTone; className?: string }) {
  const props = { className, 'aria-hidden': true, strokeWidth: 2.5 } as const;
  switch (tone) {
    case 'occupied':
      return <Circle {...props} fill="currentColor" />;
    case 'free':
      return <Circle {...props} />;
    case 'soon_free':
      return <ArrowDownRight {...props} />;
    case 'reserved':
      return <Diamond {...props} fill="currentColor" />;
    case 'unavailable':
      return <X {...props} />;
    case 'overdue':
      return <TriangleAlert {...props} />;
  }
}
