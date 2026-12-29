import type { SearchRating } from './types';

/** The field for why a finding suits or does not. Leaving it saves what is typed. */
export type ReasonField = {
  typed: string;
  /** the mark the words were typed for */
  typedFor: SearchRating;
  /** the reason the server has; empty when there is none */
  saved: string;
  /** the reason on its way to the server; null when none is */
  sent: string | null;
};

export function openReason(mark: SearchRating, reason: string | null): ReasonField {
  const saved = reason ?? '';
  return { typed: saved, typedFor: mark, saved, sent: null };
}

export function typeReason(field: ReasonField, typed: string, mark: SearchRating): ReasonField {
  return { ...field, typed, typedFor: mark };
}

/**
 * The reason to be saved now: empty to erase the one there is, null when there is nothing to do.
 * A press of the save button leaves the field first, so what is on its way already is not sent again.
 */
export function reasonToSend(field: ReasonField, mark: SearchRating, by: 'leaving' | 'button'): string | null {
  const said = field.typed.trim();
  if (mark === 'none' || said === (field.sent ?? field.saved)) return null;
  // Why an advert does not suit is no reason for the opposite mark: only a person may give it to that one.
  if (by === 'leaving' && field.typedFor !== mark) return null;
  return said;
}

export function reasonSent(field: ReasonField, said: string, mark: SearchRating): ReasonField {
  return { ...field, typedFor: mark, sent: said };
}

/** `ok` false: it was not saved, as far as is known; what is typed stays and may be sent again. */
export function reasonAnswered(field: ReasonField, said: string, ok: boolean): ReasonField {
  return { ...field, saved: ok ? said : field.saved, sent: field.sent === said ? null : field.sent };
}

/** The saved reason goes with the mark it was given for; words not saved yet stay. */
export function reasonAfterMark(field: ReasonField, mark: SearchRating): ReasonField {
  const left = { ...field, saved: '' };
  return field.typed.trim() === field.saved ? { ...left, typed: '', typedFor: mark } : left;
}
