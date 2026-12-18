import { z } from 'zod';
import { db } from '@/db';
import { PAGE_TIMING_KINDS } from '@/db/schema';
import { recordTiming } from '@/features/speed/service';
import { getCurrentUser } from '@/lib/auth';

const timingSchema = z.object({
  address: z.string().max(500),
  kind: z.enum(PAGE_TIMING_KINDS),
  ms: z.number(),
});

/**
 * One page-opening time sent by the browser (see SpeedReporter). Only from a signed-in user;
 * the body comes as text because `navigator.sendBeacon` sends it that way.
 */
export async function POST(request: Request) {
  if (!(await getCurrentUser())) return new Response(null, { status: 401 });
  let body: unknown;
  try {
    body = JSON.parse(await request.text());
  } catch {
    return new Response(null, { status: 400 });
  }
  const parsed = timingSchema.safeParse(body);
  if (!parsed.success) return new Response(null, { status: 400 });
  const stored = await recordTiming(db, parsed.data);
  return new Response(null, { status: stored ? 204 : 400 });
}
