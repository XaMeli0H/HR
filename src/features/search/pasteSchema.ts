import { z } from 'zod';
import { AUTHOR_NAME_MAX, SOURCE_TITLE_MAX, URL_MAX } from './const';

/** The whole paste: larger texts are refused before any work is done. */
export const PASTE_TEXT_MAX = 500_000;

const TOO_LONG = 'search.errors.tooLong';

/* A form sends an optional field that was left alone as an empty string. */
export const pasteSchema = z.object({
  text: z.string().max(PASTE_TEXT_MAX, TOO_LONG),
  sourceTitle: z.string().trim().max(SOURCE_TITLE_MAX, TOO_LONG).optional(),
  sourceUrl: z
    .string()
    .trim()
    .refine((url) => url === '' || /^https?:\/\//i.test(url), 'search.errors.urlInvalid')
    .max(URL_MAX, TOO_LONG)
    .transform((url) => url || undefined)
    .optional(),
  authorName: z.string().trim().max(AUTHOR_NAME_MAX, TOO_LONG).optional(),
});

export type PasteInput = z.infer<typeof pasteSchema>;
