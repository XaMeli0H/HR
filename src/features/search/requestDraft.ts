import { z } from 'zod';
import {
  SEARCH_CONDITION_KINDS,
  SEARCH_CONDITION_ORIGINS,
  SEARCH_CONDITION_STATES,
  SEARCH_REQUEST_KINDS,
} from '@/db/enums';
import { LOCALES, type Locale } from '@/i18n/config';
import type { RequestDraft } from './draft';
import { applyDraft, emptyForm, formFromRequest, plainText, shownRows, type RequestFormState } from './requestForm';
import type { RequestWithConditions } from './requests';

/*
 * What the form of a request keeps in its tab, so that neither a reload nor a visit to another
 * page takes away what is not saved yet. Used in the browser: from the server's files only
 * types are taken.
 */

/** The form with all that is needed to go on with it later; kept in the tab as it is. */
export type Unsaved = {
  form: RequestFormState;
  /** The form when its description, conditions and details last agreed, see `leftBehind`. */
  base: RequestFormState;
  /** The second step is open. */
  checking: boolean;
  /** `updatedAt` of the request the form was made from, `null` for a new one. */
  updatedAt: number | null;
};

/** Where the tab keeps it: each person and room apart, each request apart, and the one not created yet. */
export function unsavedKey(roomId: number, userId: number, requestId: number | undefined): string {
  return `hr.search.request.${roomId}.${userId}.${requestId ?? 'new'}`;
}

/** The form with nothing unsaved in it: a stored request, or an empty one. */
export function opened(request: RequestWithConditions | undefined, locale: Locale): Unsaved {
  const form = request ? formFromRequest(request) : emptyForm(locale);
  return { form, base: form, checking: request !== undefined, updatedAt: request?.updatedAt ?? null };
}

/** With the AI's draft in it. */
export function withDraft(unsaved: Unsaved, draft: RequestDraft): Unsaved {
  const form = applyDraft(unsaved.form, draft);
  return { ...unsaved, form, base: form, checking: true };
}

/** After a save: `request` is the server's answer to this form. */
export function afterSave(unsaved: Unsaved, request: RequestWithConditions): Unsaved {
  const form = formFromRequest(request, unsaved.form);
  return { ...unsaved, form, base: form, updatedAt: request.updatedAt };
}

/** What a person would find different between two forms: not the keys, the ids or who worded a condition. */
function content(form: RequestFormState): string {
  const { kind, text, title, brief, language, vacancyId, conditions } = form;
  const { looking, author, geography, languages, extract } = brief;
  const texts = [text, title, looking.trim() === title.trim() ? '' : looking, author, geography, languages, extract];
  return JSON.stringify([
    kind,
    language,
    // Only a request for people has a vacancy: with another kind it is neither shown nor stored.
    kind === 'candidate' ? vacancyId : null,
    texts.map(plainText),
    shownRows(conditions)
      .map((row) => [row.kind, plainText(row.text), row.state])
      .filter(([, words]) => words !== ''),
  ]);
}

/** What to keep of a form, or `null` when it says the same as `original`: then there is nothing to lose. */
export function unsavedValue(unsaved: Unsaved, original: Unsaved): string | null {
  return content(unsaved.form) === content(original.form) ? null : JSON.stringify(unsaved);
}

/* No limits of length here: a text that is too long comes back too, to be made shorter. */
const formSchema = z.object({
  kind: z.enum(SEARCH_REQUEST_KINDS),
  text: z.string(),
  title: z.string(),
  brief: z.object({
    looking: z.string(),
    author: z.string(),
    geography: z.string(),
    languages: z.string(),
    extract: z.string(),
  }),
  language: z.enum(LOCALES),
  vacancyId: z.number().nullable(),
  conditions: z.array(
    z.object({
      key: z.number(),
      id: z.number().optional(),
      kind: z.enum(SEARCH_CONDITION_KINDS),
      text: z.string(),
      origin: z.enum(SEARCH_CONDITION_ORIGINS),
      state: z.enum(SEARCH_CONDITION_STATES),
    }),
  ),
  nextKey: z.number(),
});

const unsavedSchema: z.ZodType<Unsaved> = z.object({
  form: formSchema,
  base: formSchema,
  checking: z.boolean(),
  updatedAt: z.number().nullable(),
});

/** Reads what was kept; something spoilt or written by another version of the program counts as nothing. */
export function readUnsaved(raw: string | null): Unsaved | null {
  try {
    return unsavedSchema.safeParse(JSON.parse(raw ?? 'null')).data ?? null;
  } catch {
    return null;
  }
}

/**
 * What is given back when the page is opened again, or `null` when nothing is: `request` is as
 * the server has it now. `outdated` means that somebody has changed it meanwhile.
 */
export function resume(
  raw: string | null,
  request: RequestWithConditions | undefined,
  locale: Locale,
): { unsaved: Unsaved; outdated: boolean } | null {
  // An archived request cannot be edited: it is shown as it is stored.
  const kept = request?.state === 'archived' ? null : readUnsaved(raw);
  // The same as stored: it was saved, only the answer did not get back to the page.
  if (!kept || content(kept.form) === content(opened(request, locale).form)) return null;

  const ids = new Set(request?.conditions.map((condition) => condition.id));
  // The server refuses the id of a condition it no longer has: without one it is stored as new.
  const conditions = kept.form.conditions.map((row) =>
    row.id === undefined || ids.has(row.id) ? row : { ...row, id: undefined },
  );
  return {
    // Its own `updatedAt` stays: until a save the change by somebody else is news after every reload.
    unsaved: { ...kept, form: { ...kept.form, conditions } },
    outdated: (request?.updatedAt ?? 0) > (kept.updatedAt ?? 0),
  };
}
