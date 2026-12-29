import { z } from 'zod';
import {
  SEARCH_CONDITION_KINDS,
  SEARCH_CONDITION_ORIGINS,
  SEARCH_CONDITION_STATES,
  SEARCH_REQUEST_KINDS,
  SEARCH_REQUEST_STATES,
} from '@/db/enums';
import { LOCALES } from '@/i18n/config';
import {
  BRIEF_FIELD_MAX,
  CONDITION_TEXT_MAX,
  CONDITIONS_MAX,
  EXTRACT_ITEM_MAX,
  EXTRACT_MAX,
  REQUEST_TEXT_MAX,
  REQUEST_TITLE_MAX,
} from './const';
import { foldText } from './text';

/* What the form of a request sends. Used in the browser too: nothing of the server here. */

const TOO_LONG = 'search.errors.tooLong';

const id = z.number().int().positive();
const briefField = z.string().trim().max(BRIEF_FIELD_MAX, TOO_LONG);

/** Without empty ones and repeats; of two wordings that compare equal the first stays. */
function distinct(items: string[]): string[] {
  const seen = new Map<string, string>();
  for (const item of items) {
    const key = foldText(item);
    if (key && !seen.has(key)) seen.set(key, item);
  }
  return [...seen.values()];
}

const condition = z.object({
  id: id.optional(),
  kind: z.enum(SEARCH_CONDITION_KINDS),
  text: z.string().trim().min(1, 'search.errors.conditionRequired').max(CONDITION_TEXT_MAX, TOO_LONG),
  origin: z.enum(SEARCH_CONDITION_ORIGINS).default('user'),
  state: z.enum(SEARCH_CONDITION_STATES).default('active'),
});

export const requestSchema = z.object({
  kind: z.enum(SEARCH_REQUEST_KINDS),
  title: z.string().trim().min(1, 'search.errors.titleRequired').max(REQUEST_TITLE_MAX, TOO_LONG),
  text: z.string().trim().min(1, 'search.errors.textRequired').max(REQUEST_TEXT_MAX, TOO_LONG),
  brief: z.object({
    looking: briefField,
    author: briefField,
    geography: briefField,
    languages: briefField,
    extract: z
      .array(z.string().trim().max(EXTRACT_ITEM_MAX, TOO_LONG))
      .transform(distinct)
      .pipe(z.array(z.string()).max(EXTRACT_MAX, TOO_LONG)),
  }),
  language: z.enum(LOCALES),
  vacancyId: id.nullable(),
  conditions: z
    .array(condition)
    .max(CONDITIONS_MAX, 'search.errors.tooManyConditions')
    .refine((list) => list.some((c) => c.kind === 'must' && c.state === 'active'), 'search.errors.mustRequired'),
});

export type RequestInput = z.output<typeof requestSchema>;

export const requestStateSchema = z.object({ id, state: z.enum(SEARCH_REQUEST_STATES) });

export const requestIdSchema = z.object({ id });
