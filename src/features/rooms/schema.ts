import { z } from 'zod';
import { email } from '@/features/settings/schema';
import { ROOM_NAME_MAX_LENGTH } from './limits';

const id = z.coerce.number().int().positive();
const name = z.string().trim().min(1).max(ROOM_NAME_MAX_LENGTH);

/** `demo` is the checkbox of the form: present (any value) when ticked. */
export const createRoomSchema = z
  .object({
    name,
    demo: z.string().optional(),
    /** the owner is optional, but a name and an address only come together */
    ownerName: z.string().trim().max(128).optional(),
    ownerEmail: z.union([z.literal(''), email]).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.ownerName && !value.ownerEmail) ctx.addIssue({ code: 'custom', path: ['ownerEmail'], message: 'common.errors.required' });
    if (value.ownerEmail && !value.ownerName) ctx.addIssue({ code: 'custom', path: ['ownerName'], message: 'common.errors.required' });
  });
export const renameRoomSchema = z.object({ id, name });
export const roomIdSchema = z.object({ id });
export const hostPasswordSchema = z.object({ password: z.string().min(8, 'auth.errors.passwordTooShort').max(256) });
