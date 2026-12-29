import { createHash } from 'node:crypto';
import { takeContacts } from './contacts';
import { foldText, withoutMarks } from './text';

export { findContacts } from './contacts';

/*
 * Fingerprints by which a repeated advert is recognised without a model. Reposts change
 * the phone, the link, the punctuation; the words stay.
 */

/** The words of a text without its contacts; «C++» and «C#» are different words. */
function wordsOf(rest: string): string {
  return rest.replace(/((?<=\p{L})[+#]+)|[^\p{L}\p{N}]+/gu, (_match, sign?: string) => sign ?? ' ').trim();
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Everything an advert is recognised by: looking for the contacts takes long, so all of it comes from one search. */
export function fingerprint(text: string): { textHash: string; contactsHash: string | null } {
  const { contacts, rest } = takeContacts(text);
  return {
    // An advert of nothing but contacts must not look the same as every other such advert.
    textHash: sha256(wordsOf(rest) || foldText(withoutMarks(text))),
    contactsHash: contacts.length ? sha256(contacts.join('\n')) : null,
  };
}

/** Fingerprint of the words of a text: contacts, punctuation, case and spacing do not change it. sha256, hex. */
export function textHash(text: string): string {
  return fingerprint(text).textHash;
}

/** Fingerprint of the contacts in a text; null when it has none. sha256, hex. */
export function contactsHash(text: string): string | null {
  return fingerprint(text).contactsHash;
}
