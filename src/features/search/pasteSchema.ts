import { z } from 'zod';
import { AUTHOR_NAME_MAX, SOURCE_TITLE_MAX, URL_MAX } from './const';

/**
 * The whole paste: larger texts are refused before any work is done. Next takes no more than 1 MB
 * into a server action (`bodySizeLimit`, left as it is), and a Cyrillic letter is 2 bytes there,
 * «€», «—» and «•» are 3. A larger limit would let Next turn the request down before this check,
 * and the person would see a failure instead of being told what is wrong.
 */
export const PASTE_TEXT_MAX = 300_000;

const TOO_LONG = 'search.errors.tooLong';

/* A form sends an optional field that was left alone as an empty string. */
export const pasteSchema = z.object({
  // A form sends a line break as two characters, while the field counts it as one against its limit.
  text: z
    .string()
    .overwrite((text) => text.replaceAll('\r\n', '\n'))
    .max(PASTE_TEXT_MAX, TOO_LONG),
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
