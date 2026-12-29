'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
} from 'react';
import { flushSync } from 'react-dom';
import { Button, Card, Field, FormError, Input, Textarea, useActionForm } from '@/components/ui';
import { MAX_PASTE_ITEMS, MAX_TEXT_LENGTH } from './const';
import { pasteAdvertsAction } from './pasteActions';
import { PASTE_TEXT_MAX } from './pasteSchema';
import {
  countAdverts,
  difference,
  draftKey,
  EMPTY_DRAFT,
  insertSeparator,
  isFull,
  isSlowToType,
  pasteBeside,
  pasteOutcome,
  readDraft,
  storedDraft,
  willSort,
  type PasteDraft,
} from './pasteView';

const LINK = 'text-accent hover:underline';

/*
 * The draft lives in sessionStorage of this tab: a phone unloads a tab left for a chat, and some
 * errors ask to reload the page. Without storage the form works, only nothing is kept.
 */
function loadDraft(key: string): PasteDraft {
  try {
    return readDraft(sessionStorage.getItem(key));
  } catch {
    return EMPTY_DRAFT;
  }
}

function saveDraft(key: string, draft: PasteDraft) {
  try {
    const stored = storedDraft(draft);
    // Removed first: when the new value does not fit, the old one must not come back after a reload.
    sessionStorage.removeItem(key);
    if (stored !== null) sessionStorage.setItem(key, stored);
  } catch {
    // storage unavailable or full
  }
}

/**
 * Types the new text into the field, so that Ctrl+Z takes it back; false when the browser did not do it
 * or typing would stop the page.
 */
function typeInto(field: HTMLTextAreaElement, text: string): boolean {
  field.focus();
  if (field.value === text) return true;
  const { start, end, typed } = difference(field.value, text);
  if (isSlowToType(field.value, typed)) return false;
  field.setSelectionRange(start, end);
  // Deprecated, but nothing else leaves the browser its undo.
  document.execCommand(typed === '' ? 'delete' : 'insertText', false, typed);
  return field.value === text;
}

const subscribe = () => () => {};

/** `hasActive`: some request is at work and will sort what is pasted. */
type Props = { hasActive: boolean; roomId: number; userId: number };

/** The paste of adverts and what came of it. */
export function PasteForm({ hasActive, roomId, userId }: Props) {
  // The server knows nothing of the draft: the form is made anew, once, when the browser has it.
  const ready = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const key = draftKey(roomId, userId);
  return <Form key={ready ? key : 'server'} hasActive={hasActive} storageKey={ready ? key : null} />;
}

function Form({ hasActive, storageKey }: { hasActive: boolean; storageKey: string | null }) {
  const t = useTranslations('search.sources');
  const [draft, setDraft] = useState(() => (storageKey === null ? EMPTY_DRAFT : loadDraft(storageKey)));
  const { text } = draft;
  const textRef = useRef<HTMLTextAreaElement>(null);
  // Until the draft is read the form is about to be made anew: what is put in it now would be lost.
  const waking = storageKey === null;
  // A paste may be huge: typing does not wait for the count, nor for the draft to be stored.
  const deferred = useDeferredValue(draft);
  const { count, tooLong, byChat } = useMemo(() => countAdverts(deferred.text), [deferred.text]);
  useEffect(() => {
    // Before the draft is read, the empty form must not wipe it.
    if (storageKey !== null) saveDraft(storageKey, deferred);
  }, [storageKey, deferred]);

  const change = (name: keyof PasteDraft) => (event: { target: { value: string } }) => {
    const { value } = event.target;
    setDraft((old) => ({ ...old, [name]: value }));
  };

  const { onSubmit, pending, result, formError, fieldError } = useActionForm(pasteAdvertsAction, () => {
    // Only the text goes: the next portion usually comes from the same group.
    setDraft((old) => ({ ...old, text: '' }));
    // The person may have left the screen while the text was on its way.
    if (storageKey !== null) saveDraft(storageKey, { ...loadDraft(storageKey), text: '' });
    textRef.current?.focus();
  });
  const done = !pending && result?.ok ? result.data : null;

  function rewrite(field: HTMLTextAreaElement, next: { text: string; caret: number }) {
    // The cursor can be set only when the new text is in the field.
    if (!typeInto(field, next.text)) flushSync(() => setDraft((old) => ({ ...old, text: next.text })));
    field.setSelectionRange(next.caret, next.caret);
    // A selection set from a script does not scroll: at the end of a long draft the line would be out of sight.
    if (next.caret === next.text.length) field.scrollTop = field.scrollHeight;
  }

  function separate() {
    const field = textRef.current;
    if (!field) return;
    // After what is selected: the button takes nothing away.
    const next = insertSeparator(field.value, field.selectionEnd);
    if (next.text.length <= PASTE_TEXT_MAX) rewrite(field, next);
  }

  function paste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const field = event.currentTarget;
    const pasted = event.clipboardData.getData('text/plain');
    if (field.readOnly || pasted === '') return;
    const next = pasteBeside(field.value, field.selectionStart, field.selectionEnd, pasted);
    if (!next) return;
    event.preventDefault();
    rewrite(field, next);
  }

  const invalid = (name: string) => (fieldError(name) ? true : undefined);

  return (
    <Card title={t('formTitle')}>
      {!hasActive && (
        <p className="text-muted mb-4 text-sm">
          {t.rich('noRequests', {
            link: (chunks) => (
              <Link href="/search/requests" className={LINK}>
                {chunks}
              </Link>
            ),
          })}
        </p>
      )}
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Field label={t('text')} htmlFor="paste-text" error={fieldError('text')} hint={t('textHint')}>
            <Textarea
              ref={textRef}
              id="paste-text"
              name="text"
              rows={11}
              required
              maxLength={PASTE_TEXT_MAX}
              value={text}
              // What is typed while the text is on its way would be cleared with it.
              readOnly={pending || waking}
              aria-invalid={invalid('text')}
              onChange={change('text')}
              onPaste={paste}
            />
          </Field>
          {/* Always there, or it is not read out; the margin takes back the gap while it is empty. */}
          <p role="status" className="text-warning text-xs empty:-mt-2">
            {isFull(text) && t('full', { max: PASTE_TEXT_MAX })}
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button variant="secondary" size="sm" disabled={pending} onClick={separate}>
              {t('separator')}
            </Button>
            {/* Always there too: whoever does not see the screen hears how the text was parted. */}
            <p role="status" className={count > MAX_PASTE_ITEMS ? 'text-danger text-sm' : 'text-muted text-sm'}>
              {count > MAX_PASTE_ITEMS
                ? t('countOver', { count, max: MAX_PASTE_ITEMS })
                : count > 0 && t(byChat ? 'countChat' : 'count', { count })}
            </p>
            {tooLong > 0 && <p className="text-warning text-sm">{t('tooLong', { count: tooLong, max: MAX_TEXT_LENGTH })}</p>}
          </div>
        </div>

        {/* Right under the text: on a phone the focus goes back there, and the outcome has to be in sight. */}
        <div role="status" aria-live="polite" className="flex flex-col gap-1 text-sm empty:-mt-4">
          {done && (
            <>
              {pasteOutcome(done).map((line, i) => (
                <p key={line.key} className={i === 0 ? 'text-base font-semibold' : 'text-muted'}>
                  {t(`outcome.${line.key}`, { count: line.count, max: MAX_TEXT_LENGTH })}
                </p>
              ))}
              {willSort(done) && (
                <p className="mt-1">
                  {hasActive ? (
                    <>
                      {t('sorting')}{' '}
                      <Link href="/search" className={LINK}>
                        {t('toFindings')}
                      </Link>
                    </>
                  ) : (
                    t('waiting')
                  )}
                </p>
              )}
            </>
          )}
        </div>

        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="mb-1 text-sm font-semibold">{t('from')}</legend>
          <p className="text-muted text-xs">{t('fromHint')}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('sourceTitle')} htmlFor="paste-source-title" error={fieldError('sourceTitle')} hint={t('sourceTitleHint')}>
              <Input
                id="paste-source-title"
                name="sourceTitle"
                value={draft.sourceTitle}
                readOnly={waking}
                onChange={change('sourceTitle')}
                aria-invalid={invalid('sourceTitle')}
              />
            </Field>
            <Field label={t('sourceUrl')} htmlFor="paste-source-url" error={fieldError('sourceUrl')} hint={t('sourceUrlHint')}>
              <Input
                id="paste-source-url"
                name="sourceUrl"
                type="url"
                inputMode="url"
                value={draft.sourceUrl}
                readOnly={waking}
                onChange={change('sourceUrl')}
                aria-invalid={invalid('sourceUrl')}
              />
            </Field>
            <Field label={t('authorName')} htmlFor="paste-author" error={fieldError('authorName')} hint={t(byChat ? 'authorNameChatHint' : 'authorNameHint')}>
              <Input
                id="paste-author"
                name="authorName"
                value={draft.authorName}
                readOnly={waking}
                onChange={change('authorName')}
                aria-invalid={invalid('authorName')}
              />
            </Field>
          </div>
        </fieldset>

        <FormError message={formError} />
        <Button type="submit" className="self-start" disabled={pending}>
          {pending ? t('adding') : t('add')}
        </Button>
      </form>
    </Card>
  );
}
