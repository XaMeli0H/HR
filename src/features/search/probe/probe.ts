import { z } from 'zod';
import { SEARCH_ANSWERS, SEARCH_CONDITION_KINDS, SEARCH_REQUEST_KINDS, SEARCH_VERDICTS } from '@/db/enums';
import { LOCALES } from '@/i18n/config';
import candidates from './candidates.json';
import house from './house.json';
import sofa from './sofa.json';

/*
 * Invented adverts with the answers expected of the model: pasted by hand they show the search
 * at work, and run through the real model they tell how often it is right. The .txt files hold
 * the same adverts for pasting.
 */

const probeSetSchema = z.strictObject({
  name: z.string(),
  /** Neutral on purpose: a quote from the name of the source counts too and would answer a condition. */
  sourceTitle: z.string(),
  request: z.strictObject({
    kind: z.enum(SEARCH_REQUEST_KINDS),
    title: z.string(),
    text: z.string(),
    language: z.enum(LOCALES),
    brief: z.strictObject({
      looking: z.string().min(1),
      author: z.string(),
      geography: z.string(),
      languages: z.string(),
      extract: z.array(z.string()),
    }),
    conditions: z.array(z.strictObject({ key: z.string(), kind: z.enum(SEARCH_CONDITION_KINDS), text: z.string() })),
  }),
  adverts: z.array(
    z.strictObject({
      id: z.string(),
      text: z.string(),
      /** What the advert is there to check. */
      note: z.string(),
      /**
       * Whether the advert is about the request at all. A find is lost only when the quick screening
       * drops a "fits" or a "maybe": it may drop a relevant "no" itself, the opposite is said plainly.
       */
      relevant: z.boolean(),
      /** By the key of the condition; empty for an advert that is not relevant. */
      answers: z.record(z.string(), z.strictObject({ answer: z.enum(SEARCH_ANSWERS), quote: z.string().nullable() })),
      verdict: z.enum(SEARCH_VERDICTS),
      /** Why sensible people could answer differently; such adverts are counted apart. */
      doubtful: z.string().optional(),
    }),
  ),
});

export type ProbeSet = z.infer<typeof probeSetSchema>;

// The type of a JSON import knows nothing of the allowed values, so they are checked here.
// Parsed as one object, so that an error names the set it is in.
export const PROBE_SETS: ProbeSet[] = Object.values(
  z
    .strictObject({ candidates: probeSetSchema, house: probeSetSchema, sofa: probeSetSchema })
    .parse({ candidates, house, sofa }),
);
