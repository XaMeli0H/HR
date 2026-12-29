import type { z } from 'zod';
import type { Locale } from '@/i18n/config';
import { CONDITIONS_MAX, REQUEST_TEXT_MAX } from './const';
import type { RequestDraft } from './draft';
import { formatUsd } from './money';
import { looksNegative, withoutNegation } from './negation';
import { positive } from './params';
import type { RecheckEstimate } from './recheck';
import type { RequestWithConditions, VacancyPart } from './requests';
import type { requestSchema } from './requestSchema';
import { cutText, LINE_BREAK } from './text';
import type {
  SearchBrief,
  SearchConditionKind,
  SearchConditionOrigin,
  SearchConditionState,
  SearchRequestKind,
} from './types';

/*
 * What the form of a request holds and everything that can go wrong in it, and two small
 * things its page needs. Used in the browser: from the server's files only types are taken.
 */

/** The groups of conditions in the order they are shown. */
export const CONDITION_GROUPS = ['must', 'plus', 'exclude', 'minus'] as const satisfies readonly SearchConditionKind[];

/**
 * Where a condition worded as a negation is offered to go: what is not wanted has groups of its
 * own. A negation already there may be meant as it is, so it stays.
 */
const ADVISED_KIND: Record<SearchConditionKind, SearchConditionKind> = {
  must: 'exclude',
  plus: 'minus',
  exclude: 'exclude',
  minus: 'minus',
};

export type ConditionRow = {
  /** Lives as long as the row is on the screen; never given out twice. */
  key: number;
  /** Absent until the condition is stored. */
  id?: number;
  kind: SearchConditionKind;
  text: string;
  origin: SearchConditionOrigin;
  state: SearchConditionState;
};

export type RequestFormState = {
  kind: SearchRequestKind;
  text: string;
  title: string;
  /** `extract` is typed one thing per line. */
  brief: Omit<SearchBrief, 'extract'> & { extract: string };
  language: Locale;
  vacancyId: number | null;
  conditions: ConditionRow[];
  nextKey: number;
};

/** What a part of the form calls with the changed form; `focusId` is where the cursor goes then. */
export type ChangeForm = (next: RequestFormState, focusId?: string) => void;

export function emptyForm(language: Locale): RequestFormState {
  return {
    kind: 'candidate',
    text: '',
    title: '',
    brief: { looking: '', author: '', geography: '', languages: '', extract: '' },
    language,
    vacancyId: null,
    conditions: [],
    nextKey: 1,
  };
}

/** A row left empty is no condition: Enter after the last one opens a row nobody may need. */
function filledRows(conditions: ConditionRow[]): ConditionRow[] {
  return conditions.filter((row) => row.text.trim() !== '');
}

/**
 * The brief as the form shows it. In place of an empty «What we are looking for» the server puts
 * the title: shown as if written by hand, it would stay behind once the title is changed.
 */
function formBrief(brief: SearchBrief, title: string): RequestFormState['brief'] {
  const looking = brief.looking.trim() === title.trim() ? '' : brief.looking;
  return { ...brief, looking, extract: extractText(brief.extract) };
}

/**
 * The form of a stored request. After a save `before` is the form that was sent: its
 * conditions come back in the same order, so their rows stay the same rows on the screen.
 */
export function formFromRequest(request: RequestWithConditions, before?: RequestFormState): RequestFormState {
  const first = before?.nextKey ?? 1;
  const sent = filledRows(before?.conditions ?? []);
  return {
    kind: request.kind,
    text: request.text,
    title: request.title,
    brief: formBrief(request.brief, request.title),
    language: request.language,
    vacancyId: request.vacancyId,
    conditions: request.conditions.map(({ id, kind, text, origin, state }, index) => ({
      key: sent[index]?.key ?? first + index,
      id,
      kind,
      text,
      origin,
      state,
    })),
    nextKey: first + request.conditions.length,
  };
}

/** The AI's draft instead of the title, the details and the conditions; the rest is the person's. */
export function applyDraft(form: RequestFormState, draft: RequestDraft): RequestFormState {
  return {
    ...form,
    title: draft.title,
    brief: formBrief(draft.brief, draft.title),
    conditions: draft.conditions.map((condition, index) => ({ ...condition, key: form.nextKey + index, state: 'active' })),
    nextKey: form.nextKey + draft.conditions.length,
  };
}

/** Whether anything is written in what a draft replaces. */
export function draftWouldErase({ title, brief, conditions }: RequestFormState): boolean {
  return [title, ...Object.values(brief), ...conditions.map((row) => row.text)].some((text) => text.trim() !== '');
}

/** A text the way two of them are compared: extra spaces and empty lines change nothing in it. */
export function plainText(text: string): string {
  return extractItems(text)
    .map((line) => line.replace(/\s+/g, ' '))
    .join('\n');
}

/** The conditions at work the way two sets of them are compared: their order changes nothing. */
function wordings(conditions: ConditionRow[]): string[] {
  return filledRows(conditions)
    .filter((row) => row.state === 'active')
    .map((row) => `${row.kind} ${plainText(row.text)}`)
    .sort();
}

/**
 * What has stayed as it was while the rest changed: the conditions under another description,
 * the details under another title or other required conditions. `base` is the form when all of
 * it last agreed. Only a reminder: what has stayed may well be right.
 */
export function leftBehind(form: RequestFormState, base: RequestFormState): { conditions: boolean; details: boolean } {
  const same = (read: (view: RequestFormState) => unknown) => JSON.stringify(read(form)) === JSON.stringify(read(base));
  const description = (view: RequestFormState) => [view.kind, plainText(view.text)];
  const conditions = (view: RequestFormState) => wordings(view.conditions);
  const musts = (view: RequestFormState) => wordings(view.conditions.filter((row) => row.kind === 'must'));
  const subject = (view: RequestFormState) => [plainText(view.title), musts(view)];
  const details = ({ brief }: RequestFormState) => [plainText(brief.looking), plainText(brief.geography)];
  return {
    conditions: conditions(form).length > 0 && same(conditions) && !same(description),
    details: details(form).some((text) => text !== '') && same(details) && !same(subject),
  };
}

/** The rows in the order they are seen: group after group. */
export function shownRows(conditions: ConditionRow[]): ConditionRow[] {
  return CONDITION_GROUPS.flatMap((kind) => conditions.filter((row) => row.kind === kind));
}

/** The number of each row on the screen, by its key: a screen reader tells the rows apart by it. */
export function conditionNumbers(conditions: ConditionRow[]): Record<number, number> {
  return Object.fromEntries(shownRows(conditions).map((row, index) => [row.key, index + 1]));
}

/** The group that took the last condition there is room for: said there, it is said once and in sight. */
export function fullGroup(conditions: ConditionRow[]): SearchConditionKind | null {
  if (conditions.length < CONDITIONS_MAX) return null;
  return conditions.reduce((last, row) => (row.key > last.key ? row : last)).kind;
}

/** A request does not run without a required condition: filling by hand starts with one. */
export function startByHand(form: RequestFormState): RequestFormState {
  return form.conditions.length > 0 ? form : addCondition(form, 'must');
}

function newRow(key: number, kind: SearchConditionKind, text = ''): ConditionRow {
  return { key, kind, text, origin: 'user', state: 'active' };
}

/**
 * A condition of the AI reworded by a person is the person's own. The origin of a stored one
 * is not rewritten, so it goes without its id and is stored as a new one.
 */
function reworded(row: ConditionRow, text: string): ConditionRow {
  if (text === row.text) return row;
  return row.origin === 'ai' ? { ...row, id: undefined, origin: 'user', text } : { ...row, text };
}

export function addCondition(form: RequestFormState, kind: SearchConditionKind): RequestFormState {
  if (form.conditions.length >= CONDITIONS_MAX) return form;
  return { ...form, conditions: [...form.conditions, newRow(form.nextKey, kind)], nextKey: form.nextKey + 1 };
}

export function removeCondition(form: RequestFormState, key: number): RequestFormState {
  return { ...form, conditions: form.conditions.filter((row) => row.key !== key) };
}

/** Into another group, as the last one there: next to the button that adds a condition. */
export function moveCondition(form: RequestFormState, key: number, kind: SearchConditionKind): RequestFormState {
  const row = form.conditions.find((item) => item.key === key);
  if (!row || row.kind === kind) return form;
  return { ...form, conditions: [...form.conditions.filter((item) => item !== row), { ...row, kind }] };
}

export function toggleCondition(form: RequestFormState, key: number): RequestFormState {
  return {
    ...form,
    conditions: form.conditions.map((row) =>
      row.key === key ? { ...row, state: row.state === 'active' ? 'off' : 'active' } : row,
    ),
  };
}

/**
 * The text typed into a row. A condition is one line: Enter opens the next row, and a pasted
 * list becomes a row of each line, or everything in it would be one condition.
 */
export function changeConditionText(form: RequestFormState, key: number, typed: string): RequestFormState {
  const index = form.conditions.findIndex((row) => row.key === key);
  if (index < 0) return form;

  let texts = [typed];
  if (LINE_BREAK.test(typed)) {
    const lines = extractItems(typed);
    if (lines.length === 0) return form;
    texts = lines.length === 1 ? [lines[0], ''] : lines;
    // What does not fit stays in the last row that does, to be seen and sorted out.
    const room = CONDITIONS_MAX - form.conditions.length;
    if (texts.length > room + 1) texts = [...texts.slice(0, room), texts.slice(room).join(' ').trim()];
  }

  const row = form.conditions[index];
  const [own, ...others] = texts;
  return {
    ...form,
    conditions: [
      ...form.conditions.slice(0, index),
      reworded(row, own),
      ...others.map((text, i) => newRow(form.nextKey + i, row.kind, text)),
      ...form.conditions.slice(index + 1),
    ],
    nextKey: form.nextKey + others.length,
  };
}

/**
 * What to say about a condition worded as a negation: a quote can hardly prove one. `kind` is
 * the group it is offered for, maybe its own; `wording` is the text without the negation, or
 * `null` when only a person can reword it.
 */
export function negationAdvice({ kind, text }: ConditionRow): { kind: SearchConditionKind; wording: string | null } | null {
  return looksNegative(text) ? { kind: ADVISED_KIND[kind], wording: withoutNegation(text) } : null;
}

/** Takes the advice about a negation: the offered wording, in the group it is offered for. */
export function takeAdvice(form: RequestFormState, key: number): RequestFormState {
  const row = form.conditions.find((item) => item.key === key);
  const advice = row && negationAdvice(row);
  return advice?.wording ? moveCondition(changeConditionText(form, key, advice.wording), key, advice.kind) : form;
}

/** The description of a vacancy as the words of a request, within what the field takes. */
export function vacancyText(parts: VacancyPart[], label: (field: VacancyPart['field']) => string): string {
  return cutText(parts.map(({ field, value }) => `${label(field)}: ${value}`).join('\n'), REQUEST_TEXT_MAX, '…');
}

export function extractText(items: string[]): string {
  return items.join('\n');
}

export function extractItems(text: string): string[] {
  return text
    .split(LINE_BREAK)
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/** The form as `requestSchema` takes it. */
export function requestInput(form: RequestFormState): z.input<typeof requestSchema> {
  const { kind, title, text, brief, language, vacancyId, conditions } = form;
  return {
    kind,
    title,
    text,
    brief: { ...brief, extract: extractItems(brief.extract) },
    language,
    vacancyId,
    conditions: filledRows(conditions).map((row) => ({
      id: row.id,
      kind: row.kind,
      text: row.text,
      origin: row.origin,
      state: row.state,
    })),
  };
}

export type FormErrors = {
  /** By the key of the row: it stays with its row whatever is added or removed around. */
  rows: Record<number, string>;
  /** By the field; `must` is the group of required conditions, `conditions` is the list as a whole. */
  fields: Record<string, string>;
};

/** What the form asks the server for, one thing at a time. */
export type FormJob = 'draft' | 'vacancy' | 'save';

/** How the last of them failed; `error` is a message key. */
export type FormFailure = { job: FormJob; error: string; errors: FormErrors };

/** The server's refusal laid out over the form; `conditions` are its rows at the time of sending. */
export function formErrors(fieldErrors: Record<string, string> | undefined, conditions: ConditionRow[]): FormErrors {
  const sent = filledRows(conditions);
  const errors: FormErrors = { rows: {}, fields: {} };
  for (const [path, error] of Object.entries(fieldErrors ?? {})) {
    const [, list, index] = /^(conditions|brief\.extract)\.(\d+)/.exec(path) ?? [];
    const row = list === 'conditions' ? sent[Number(index)] : undefined;
    if (row) errors.rows[row.key] ??= error;
    else if (error === 'search.errors.mustRequired') errors.fields.must = error;
    else errors.fields[list ?? path] ??= error;
  }
  return errors;
}

/** What a second look may cost. `from` is `null` when it rounds to nothing: «from $0.00» would read as free. */
export function priceRange(
  { minMicroUsd, maxMicroUsd }: Pick<RecheckEstimate, 'minMicroUsd' | 'maxMicroUsd'>,
  locale: string,
): { from: string | null; to: string } {
  const from = formatUsd(minMicroUsd, locale);
  return { from: from === formatUsd(0, locale) ? null : from, to: formatUsd(maxMicroUsd, locale) };
}

/** The request an address names; anything but a plainly written number names none. */
export function parseRequestId(raw: string): number | null {
  return positive(raw) ?? null;
}
