import { and, eq, gte, isNotNull, isNull } from 'drizzle-orm';
import type { Db } from '@/db';
import {
  candidates,
  housingBeds,
  housingBookings,
  housingLeases,
  housingProperties,
  housingStays,
  housingUnits,
} from '@/db/schema';
import { addDays } from './status';

/*
 * Housing items of the common «Сроки» list (derived, never stored):
 *  - arrival: an active booking, due on its first day (past it = nobody checked in);
 *  - checkout: an open stay with a planned check-out, due that day (past it = overdue);
 *  - lease: an active rent contract with an end date, due on the last day to give notice
 *    (end minus the notice period) or on its end; gone once the end has passed.
 */

export type HousingReminder = {
  source: 'arrival' | 'checkout' | 'lease';
  id: number;
  candidateId: number | null;
  candidateName: string | null;
  /** where: "property · room N · bed M" pieces, the UI puts them together */
  place: { propertyId: number; propertyName: string; unitNumber: string | null; bedNumber: string | null };
  /** bookings of a guest: the guest's name */
  guestName?: string | null;
  /** leases: the end of the contract (dueDate is the notice deadline when there is one) */
  leaseEnd?: string;
  dueDate: string;
};

const name = (c: { firstName: string | null; lastName: string | null }) =>
  [c.firstName, c.lastName].filter(Boolean).join(' ') || null;

export async function housingReminders(db: Db, today: string, candidateId?: number): Promise<HousingReminder[]> {
  const roomId = db.roomId;
  // Three independent reads, asked together.
  const checkouts = async () => {
    const out: HousingReminder[] = [];
    const stays = await db
      .select({
        id: housingStays.id,
        candidateId: housingStays.candidateId,
        firstName: candidates.firstName,
        lastName: candidates.lastName,
        dueDate: housingStays.plannedCheckOutDate,
        propertyId: housingProperties.id,
        propertyName: housingProperties.name,
        unitNumber: housingUnits.number,
        bedNumber: housingBeds.number,
      })
      .from(housingStays)
      .innerJoin(candidates, and(eq(candidates.id, housingStays.candidateId), eq(candidates.roomId, roomId)))
      .innerJoin(housingBeds, and(eq(housingBeds.id, housingStays.bedId), eq(housingBeds.roomId, roomId)))
      .innerJoin(housingUnits, and(eq(housingUnits.id, housingBeds.unitId), eq(housingUnits.roomId, roomId)))
      .innerJoin(housingProperties, and(eq(housingProperties.id, housingUnits.propertyId), eq(housingProperties.roomId, roomId)))
      .where(
        and(
          eq(housingStays.roomId, roomId),
          isNull(housingStays.actualCheckOutDate),
          isNotNull(housingStays.plannedCheckOutDate),
          candidateId ? eq(housingStays.candidateId, candidateId) : undefined,
        ),
      );
    for (const s of stays) {
      out.push({
        source: 'checkout',
        id: s.id,
        candidateId: s.candidateId,
        candidateName: name(s),
        place: { propertyId: s.propertyId, propertyName: s.propertyName, unitNumber: s.unitNumber, bedNumber: s.bedNumber },
        dueDate: s.dueDate!,
      });
    }
    return out;
  };

  const arrivals = async () => {
    const out: HousingReminder[] = [];
    const bookings = await db
      .select({
        id: housingBookings.id,
        candidateId: housingBookings.candidateId,
        guestName: housingBookings.guestName,
        firstName: candidates.firstName,
        lastName: candidates.lastName,
        dueDate: housingBookings.fromDate,
        propertyId: housingProperties.id,
        propertyName: housingProperties.name,
        unitNumber: housingUnits.number,
        bedNumber: housingBeds.number,
      })
      .from(housingBookings)
      .leftJoin(candidates, and(eq(candidates.id, housingBookings.candidateId), eq(candidates.roomId, roomId)))
      .innerJoin(housingBeds, and(eq(housingBeds.id, housingBookings.bedId), eq(housingBeds.roomId, roomId)))
      .innerJoin(housingUnits, and(eq(housingUnits.id, housingBeds.unitId), eq(housingUnits.roomId, roomId)))
      .innerJoin(housingProperties, and(eq(housingProperties.id, housingUnits.propertyId), eq(housingProperties.roomId, roomId)))
      .where(
        and(
          eq(housingBookings.roomId, roomId),
          eq(housingBookings.status, 'active'),
          candidateId ? eq(housingBookings.candidateId, candidateId) : undefined,
        ),
      );
    for (const b of bookings) {
      out.push({
        source: 'arrival',
        id: b.id,
        candidateId: b.candidateId,
        candidateName: b.candidateId === null ? null : name({ firstName: b.firstName, lastName: b.lastName }),
        guestName: b.guestName,
        place: { propertyId: b.propertyId, propertyName: b.propertyName, unitNumber: b.unitNumber, bedNumber: b.bedNumber },
        dueDate: b.dueDate,
      });
    }
    return out;
  };

  const leaseEnds = async () => {
    const out: HousingReminder[] = [];
    if (candidateId === undefined) {
      const leases = await db
        .select({
          id: housingLeases.id,
          endDate: housingLeases.endDate,
          noticeDays: housingLeases.noticeDays,
          propertyId: housingProperties.id,
          propertyName: housingProperties.name,
        })
        .from(housingLeases)
        .innerJoin(housingProperties, and(eq(housingProperties.id, housingLeases.propertyId), eq(housingProperties.roomId, roomId)))
        .where(
          and(
            eq(housingLeases.roomId, roomId),
            eq(housingLeases.status, 'active'),
            isNull(housingProperties.archivedAt),
            isNotNull(housingLeases.endDate),
            gte(housingLeases.endDate, today),
          ),
        );
      for (const l of leases) {
        const end = l.endDate!;
        out.push({
          source: 'lease',
          id: l.id,
          candidateId: null,
          candidateName: null,
          place: { propertyId: l.propertyId, propertyName: l.propertyName, unitNumber: null, bedNumber: null },
          leaseEnd: end,
          dueDate: l.noticeDays ? addDays(end, -l.noticeDays) : end,
        });
      }
    }
    return out;
  };

  return (await Promise.all([checkouts(), arrivals(), leaseEnds()])).flat();
}
