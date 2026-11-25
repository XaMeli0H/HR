import { z } from 'zod';
import { DOCUMENT_TYPES } from '@/db/enums';

const id = z.coerce.number().int().positive();
const optionalText = (max: number) => z.string().trim().max(max).optional();
const optionalDate = z.union([z.literal('').transform(() => null), z.iso.date()]).optional();

/** Upload form fields. A form without a chosen file still sends an empty, nameless `File`. */
export const uploadDocumentSchema = z.object({
  candidateId: id,
  type: z.enum(DOCUMENT_TYPES),
  title: optionalText(200),
  issuedAt: optionalDate,
  expiresAt: optionalDate,
  notes: optionalText(1000),
  file: z
    .instanceof(File, { message: 'documents.errors.fileRequired' })
    .refine((file) => file.name !== '' || file.size > 0, 'documents.errors.fileRequired'),
});

export const idSchema = z.object({ id });
