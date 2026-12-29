import { z } from 'zod';

const id = z.coerce.number().int().positive();
/** A checkbox of the form: present (any value) when ticked, absent when not. */
const enabled = z
  .string()
  .optional()
  .transform((value) => value !== undefined);
// Spaces between digits are dropped ("10 000"); a comma or a point is not, "10,5" must not become 105.
// Only the shape of the text here: the range is checked where the limit is saved.
const monthlyLimitUsd = z
  .string()
  .overwrite((value) => value.replace(/\s/g, ''))
  .regex(/^\d*$/, 'search.errors.limitInvalid')
  .transform((value) => (value === '' ? null : Number(value)));

export const roomSearchSchema = z.object({ id, enabled, monthlyLimitUsd });
export type RoomSearchInput = z.infer<typeof roomSearchSchema>;
