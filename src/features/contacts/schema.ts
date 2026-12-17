import { z } from 'zod';
import { CONTACT_CHANNELS } from '@/db/enums';
import { today } from '@/lib/dates';

const id = z.coerce.number().int().positive();

export const addContactSchema = z
  .object({
    candidateId: id,
    contactedOn: z.iso
      .date('contacts.errors.dateInvalid')
      .refine((d) => d <= today(), 'contacts.errors.dateFuture'),
    channel: z.enum(CONTACT_CHANNELS, 'contacts.errors.channelInvalid'),
    result: z.string().trim().min(1, 'contacts.errors.resultRequired').max(2000, 'contacts.errors.resultRequired'),
    nextContactOn: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z.iso.date('contacts.errors.dateInvalid').optional(),
    ),
  })
  .refine((v) => !v.nextContactOn || v.nextContactOn >= v.contactedOn, {
    message: 'contacts.errors.nextBeforeContact',
    path: ['nextContactOn'],
  });

export const contactIdSchema = z.object({ id });
