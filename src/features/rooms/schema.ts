import { z } from 'zod';
import { ROOM_NAME_MAX_LENGTH } from './limits';

const id = z.coerce.number().int().positive();
const name = z.string().trim().min(1).max(ROOM_NAME_MAX_LENGTH);

/** `demo` is the checkbox of the form: present (any value) when ticked. */
export const createRoomSchema = z.object({ name, demo: z.string().optional() });
export const renameRoomSchema = z.object({ id, name });
export const roomIdSchema = z.object({ id });
export const hostPasswordSchema = z.object({ password: z.string().min(8, 'auth.errors.passwordTooShort').max(256) });
