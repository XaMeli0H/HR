'use client';

import { unstable_isUnrecognizedActionError, useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore, useTransition } from 'react';
import { flushSync } from 'react-dom';
import { useRoomId } from '@/components/shell/RoomContext';
import { Button, Card, ConfirmButton, Field, FormError, Input, Select, Textarea } from '@/components/ui';
import { LOCALES, toLocale, type Locale } from '@/i18n/config';
import type { ActionResult } from '@/lib/action';
import { cn } from '@/lib/cn';
import { ROOM_FIELD } from '@/lib/room-field';
import { ConditionGroups } from './ConditionGroups';
import { EXTRACT_ITEM_MAX, EXTRACT_MAX } from './const';
import type { RequestDraft } from './draft';
import { createRequestAction, draftRequestAction, updateRequestAction, vacancyTextAction } from './requestActions';
import { afterSave, holdsOnly, opened, resume, unsavedKey, unsavedValue, withDraft, type Unsaved } from './requestDraft';
import {
  formErrors,
  leftBehind,
  requestInput,
  startByHand,
  vacancyText,
  type ChangeForm,
  type FormErrors,
  type FormFailure,
  type FormJob,
  type RequestFormState,
} from './requestForm';
import type { RequestWithConditions } from './requests';
import { RequestTextStep, type VacancyOption } from './RequestTextStep';

const LANGUAGES: Record<Locale, string> = { ru: 'Русский', ro: 'Română', en: 'English' };

/** The details that are plain text, by their names in the messages. */
const DETAILS = ['looking', 'author', 'geography', 'languages'] as const;

/** Those of them that say what the request is about: shown while the block is closed. */
const GIST = ['looking', 'geography'] as const;

/** Where each question is asked from: the focus comes back there when no field is to blame for a refusal. */
const ASKED_BY: Record<FormJob, string> = {
  draft: '#request-draft button',
  vacancy: '#request-take button',
  save: '#request-save',
};

/*
 * What is not saved yet lives in sessionStorage of this tab: a phone unloads a tab left for a
 * chat, and some errors ask to reload the page. Without storage the form works, only nothing is kept.
 */
function load(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function keep(key: string, value: string | null) {
  try {
    // Removed first: when the new value does not fit, the old one must not come back after a reload.
    sessionStorage.removeItem(key);
    if (value !== null) sessionStorage.setItem(key, value);
  } catch {
    // storage unavailable or full
  }
}

/** The drafts the AI is still making, by the key of the form that has asked for them. */
const awaited = new Map<string, Promise<ActionResult<RequestDraft>>>();

/**
 * A draft is paid for: it goes into what the tab keeps even when the person has left the page,
 * and if they are back before it comes, the form made anew waits for it as the old one did.
 */
function awaitDraft(key: string, unsaved: Unsaved, answer: Promise<ActionResult<RequestDraft>>) {
  const kept = answer
    .then((result) => {
      if (result.ok) keep(key, JSON.stringify(withDraft(unsaved, result.data)));
      return result;
    })
    .finally(() => awaited.delete(key));
  awaited.set(key, kept);
  return kept;
}

/** The server's answer; a question that did not get through is a refusal too, and what is written stays. */
async function answered<T>(ask: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await ask();
  } catch (error) {
    console.error(error);
    const outdated = unstable_isUnrecognizedActionError(error);
    return { ok: false, error: outdated ? 'common.errors.outdated' : 'common.errors.unknown' };
  }
}

const subscribe = () => () => {};

type RequestEditorProps = {
  /** Absent for a new request. */
  request?: RequestWithConditions;
  vacancies: VacancyOption[];
  aiReady: boolean;
  /** Whose form it is: what is not saved yet is kept for each person and room apart. */
  roomId: number;
  userId: number;
};

/**
 * The form of a request, new or stored: what is looked for in the person's words, then the
 * conditions made of them. Not a `<form>`: Enter in the title would create a request half-checked.
 */
export function RequestEditor({ roomId, userId, ...props }: RequestEditorProps) {
  // The server knows nothing of what the tab keeps: the form is made anew, once, when the browser has it.
  const ready = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const storageKey = unsavedKey(roomId, userId, props.request?.id);

  // Opened in the archive, a request is only shown. Back at work, its form is made anew from what the
  // tab keeps; a form that was open when the request went to the archive stays as it is.
  const archived = props.request?.state === 'archived';
  const [shelved, setShelved] = useState(archived);
  if (shelved && !archived) setShelved(false);

  const key = shelved ? 'archived' : storageKey;
  return <Form key={ready ? key : 'server'} storageKey={ready ? storageKey : null} {...props} />;
}

type FormProps = Omit<RequestEditorProps, 'roomId' | 'userId'> & {
  /** Under what the tab keeps this form; `null` until the browser has taken over. */
  storageKey: string | null;
};

function Form({ request, vacancies, aiReady, storageKey }: FormProps) {
  const t = useTranslations('search.requests');
  const tAll = useTranslations();
  const locale = toLocale(useLocale());
  const roomId = useRoomId();
  const router = useRouter();
  const archived = request?.state === 'archived';

  const [kept] = useState(() => {
    if (storageKey === null) return null;
    const offered = vacancies.map((vacancy) => vacancy.id);
    return resume(load(storageKey), request, locale, offered);
  });
  /** A draft asked for before the person left this page. */
  const [late] = useState(() => (storageKey === null || archived ? undefined : awaited.get(storageKey)));
  const [state, setState] = useState(() => kept?.unsaved ?? opened(request, locale));
  const { form, base, checking } = state;
  /** What is said above a form that was given back. */
  const [notice, setNotice] = useState<'restored' | 'outdated' | null>(
    kept && (kept.outdated ? 'outdated' : 'restored'),
  );
  /** The request as the form last got it: the next save is checked against its `updatedAt`. */
  const [stored, setStored] = useState(request);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [job, setJob] = useState<FormJob | undefined>(late && 'draft');
  const [failure, setFailure] = useState<FormFailure>();
  /** Whether the last save has changed what the adverts are checked by. */
  const [saved, setSaved] = useState<'same' | 'changed'>();
  const [leaving, startLeaving] = useTransition();
  const busy = useRef(late !== undefined);
  const root = useRef<HTMLDivElement>(null);

  const [wasArchived, setWasArchived] = useState(archived);
  if (archived !== wasArchived) {
    setWasArchived(archived);
    // «First bring it back to work» has been done.
    if (!archived) setFailure(undefined);
  }

  const original = useMemo(() => opened(stored, locale), [stored, locale]);
  useEffect(() => {
    // Neither before what was kept is read nor over a request that is only shown.
    if (storageKey !== null && !archived) keep(storageKey, unsavedValue(state, original));
  }, [storageKey, archived, state, original]);

  /**
   * Draws a change at once: the focus can go only to what is already on the screen. It goes to
   * the first of `targets` that is there.
   */
  function show(draw: () => void, ...targets: (string | undefined)[]) {
    flushSync(draw);
    for (const target of targets) {
      const found = target && root.current?.querySelector<HTMLElement>(target);
      if (!found) continue;
      // A button takes the focus where it is: the page must not jump from the row that was removed.
      found.focus({ preventScroll: found instanceof HTMLButtonElement });
      if (found instanceof HTMLTextAreaElement) found.setSelectionRange(found.value.length, found.value.length);
      return;
    }
  }

  const change: ChangeForm = (next, focusId) => {
    const draw = () => {
      setState((old) => ({ ...old, form: next }));
      setSaved(undefined);
    };
    if (focusId) show(draw, `#${focusId}`);
    else draw();
  };

  /** Draws what the server has answered. The form was locked meanwhile: its rows are the ones that were sent. */
  function settle<T>(name: FormJob, result: ActionResult<T>, apply: (data: T) => void, target?: string) {
    busy.current = false;
    // The person has left the page meanwhile: a form that is gone must not lead them anywhere.
    if (!root.current) return;

    if (result.ok) {
      const { data } = result;
      show(() => {
        setJob(undefined);
        apply(data);
      }, target);
      return;
    }
    const { error, fieldErrors } = result;
    const errors = formErrors(fieldErrors, form.conditions);
    show(
      () => {
        setJob(undefined);
        setFailure({ job: name, error, errors });
        // An error inside the closed block would not be seen.
        if (Object.keys(errors.fields).some((field) => field.startsWith('brief.'))) setDetailsOpen(true);
      },
      '[aria-invalid="true"], [data-invalid]',
      ASKED_BY[name],
    );
    // Sent to the archive meanwhile: the page is to show it, and what is written stays.
    if (error === 'search.errors.archived') router.refresh();
  }

  /**
   * One question to the server at a time. Not a transition on purpose: while one lasts, React
   * holds back all the others, links included, and the AI may think for minutes. For the same
   * reason nothing is returned to `ConfirmButton`, which would wait inside a transition of its own.
   */
  async function ask<T>(
    name: FormJob,
    send: () => Promise<ActionResult<T>>,
    apply: (data: T) => void,
    target?: string,
  ) {
    // A second tap before the form is locked must not send it twice.
    if (busy.current) return;
    busy.current = true;
    // At once: what is set inside the confirmation's transition would be drawn with the answer.
    show(() => {
      setJob(name);
      setFailure(undefined);
      setSaved(undefined);
    });
    settle(name, await answered(send), apply, target);
  }

  function takeVacancy() {
    const { vacancyId } = form;
    if (vacancyId === null) return;
    void ask(
      'vacancy',
      () => vacancyTextAction({ vacancyId, [ROOM_FIELD]: roomId }),
      ({ title, parts }) => {
        const text = vacancyText(parts, (field) => t(`vacancyParts.${field}`));
        // `base` stays: the conditions made of another description are now behind this one.
        setState((old) => ({ ...old, form: { ...old.form, title, text } }));
      },
      '#request-text',
    );
  }

  const placeDraft = (drafted: RequestDraft) => setState((old) => withDraft(old, drafted));

  function draft() {
    const { kind, text, language } = form;
    void ask(
      'draft',
      () => {
        const answer = draftRequestAction({ kind, text, language, [ROOM_FIELD]: roomId });
        return storageKey === null ? answer : awaitDraft(storageKey, state, answer);
      },
      placeDraft,
      '#request-check',
    );
  }

  const settleLate = useEffectEvent((result: ActionResult<RequestDraft>) => {
    settle('draft', result, placeDraft, '#request-check');
  });
  useEffect(() => {
    if (!late) return;
    let here = true;
    void answered(() => late).then((result) => {
      if (here) settleLate(result);
    });
    return () => {
      here = false;
    };
  }, [late]);

  function fillByHand() {
    show(() => {
      setState((old) => ({ ...old, form: startByHand(old.form), checking: true }));
      setFailure(undefined);
    }, '#request-check');
  }

  /** Back to what is stored, as the page has it now: somebody may have changed it meanwhile. */
  function restart() {
    show(() => {
      setState(opened(request, locale));
      setStored(request);
      setNotice(null);
      setFailure(undefined);
      setSaved(undefined);
    }, '#request-text');
  }

  /**
   * What the server has taken need not be kept here, even when the person has left meanwhile.
   * What they have written after coming back stays.
   */
  function forget<T>(result: ActionResult<T>): ActionResult<T> {
    if (result.ok && storageKey !== null && holdsOnly(load(storageKey), form)) keep(storageKey, null);
    return result;
  }

  function save() {
    const input = { ...requestInput(form), [ROOM_FIELD]: roomId };
    if (stored) {
      void ask(
        'save',
        () => updateRequestAction({ ...input, id: stored.id, expectedUpdatedAt: stored.updatedAt }).then(forget),
        (next) => {
          setState((old) => afterSave(old, next));
          setStored(next);
          setNotice(null);
          setSaved(next.version === stored.version ? 'same' : 'changed');
        },
        '#request-save',
      );
    } else {
      void ask(
        'save',
        () => createRequestAction(input).then(forget),
        // The form stays locked until the page of the request is there.
        ({ id }) => startLeaving(() => router.push(`/search/requests/${id}?created=1`)),
      );
    }
  }

  const saving = job === 'save' || leaving;
  const titleError = failure?.errors.fields.title;
  const left = leftBehind(form, base);

  return (
    // Until what the tab keeps is read the form is about to be made anew: what is put in it now would be lost.
    <div ref={root} inert={storageKey === null}>
      {archived && (
        <p className="bg-warning-soft mb-4 rounded-md px-3 py-2 text-sm">{tAll('search.errors.archived')}</p>
      )}
      <fieldset disabled={job !== undefined || leaving || archived} className="flex min-w-0 flex-col gap-4">
        {notice && (
          <div
            className={cn(
              'flex flex-col items-start gap-2 rounded-md px-3 py-2 text-sm',
              notice === 'outdated' ? 'bg-warning-soft' : 'bg-accent-soft',
            )}
          >
            <p>{t(notice)}</p>
            <ConfirmButton size="sm" message={t('restartConfirm')} onConfirm={restart}>
              {t('restart')}
            </ConfirmButton>
          </div>
        )}
        <RequestTextStep
          form={form}
          job={job}
          failure={failure}
          vacancies={vacancies}
          aiReady={aiReady}
          checking={checking}
          onChange={change}
          onTakeVacancy={takeVacancy}
          onDraft={draft}
          onByHand={fillByHand}
        />

        {checking && (
          <Card
            title={
              <span id="request-check" tabIndex={-1}>
                {t('step2')}
              </span>
            }
          >
            <div className="flex flex-col gap-4">
              <Field label={t('title')} htmlFor="request-title" error={titleError && tAll(titleError)}>
                <Input
                  id="request-title"
                  value={form.title}
                  aria-required
                  aria-invalid={titleError ? true : undefined}
                  onChange={(e) => change({ ...form, title: e.target.value })}
                />
              </Field>
              <ConditionGroups form={form} errors={failure?.errors} onChange={change} />
              <Details
                form={form}
                errors={failure?.errors}
                left={left.details}
                open={detailsOpen}
                onToggle={setDetailsOpen}
                onChange={change}
              />

              {/* Always there, or it is not read out; the margin takes back the gap while it is empty. */}
              <div role="status" className="text-sm empty:-mt-4">
                {left.conditions && <p className="bg-warning-soft rounded-md px-3 py-2">{t('conditions.left')}</p>}
              </div>
              <FormError message={failure?.job === 'save' ? tAll(failure.error) : undefined} />
              <div className="flex flex-wrap items-center gap-3">
                <Button id="request-save" onClick={save}>
                  {request ? (saving ? t('saving') : tAll('common.actions.save')) : t(saving ? 'creating' : 'create')}
                </Button>
                <p role="status" className="text-sm">
                  {saved && t(saved === 'same' ? 'savedSame' : request?.state === 'paused' ? 'savedPaused' : 'saved')}
                </p>
              </div>
            </div>
          </Card>
        )}
      </fieldset>
    </div>
  );
}

type DetailsProps = {
  form: RequestFormState;
  errors: FormErrors | undefined;
  /** The title or the conditions have changed and the details have not. */
  left: boolean;
  open: boolean;
  onToggle: (open: boolean) => void;
  onChange: ChangeForm;
};

/** What helps the AI besides the conditions. A draft fills it in, so it can stay closed. */
function Details({ form, errors, left, open, onToggle, onChange }: DetailsProps) {
  const t = useTranslations('search.requests.details');
  const tAll = useTranslations();
  const { brief, language } = form;
  const extractError = errors?.fields['brief.extract'];
  const gist = GIST.filter((name) => brief[name].trim() !== '');

  return (
    <div className="border-t pt-4">
      <details open={open} onToggle={(e) => onToggle(e.currentTarget.open)}>
        <summary className="cursor-pointer py-1 text-sm font-semibold">
          {t('title')}
          {!open && (
            <span className="text-muted block font-normal">
              {gist.length === 0
                ? t('empty')
                : gist.map((name) => (
                    <span key={name} className="block truncate">
                      {t(`${name}.label`)}: {brief[name]}
                    </span>
                  ))}
            </span>
          )}
        </summary>
        <div className="mt-3 flex flex-col gap-4">
          {DETAILS.map((name) => {
            const error = errors?.fields[`brief.${name}`];
            return (
              <Field
                key={name}
                label={t(`${name}.label`)}
                htmlFor={`request-${name}`}
                hint={t(`${name}.hint`)}
                error={error && tAll(error)}
              >
                <Textarea
                  id={`request-${name}`}
                  rows={2}
                  value={brief[name]}
                  aria-invalid={error ? true : undefined}
                  onChange={(e) => onChange({ ...form, brief: { ...brief, [name]: e.target.value } })}
                />
              </Field>
            );
          })}
          <Field
            label={t('extract.label')}
            htmlFor="request-extract"
            hint={t('extract.hint', { max: EXTRACT_MAX })}
            // The server says «too long» both of the list and of a line in it.
            error={extractError && t('extract.error', { max: EXTRACT_MAX, length: EXTRACT_ITEM_MAX })}
          >
            <Textarea
              id="request-extract"
              rows={4}
              value={brief.extract}
              aria-invalid={extractError ? true : undefined}
              onChange={(e) => onChange({ ...form, brief: { ...brief, extract: e.target.value } })}
            />
          </Field>
          <Field label={t('language.label')} htmlFor="request-language" hint={t('language.hint')}>
            <div className="sm:w-60">
              <Select
                id="request-language"
                value={language}
                onChange={(e) => onChange({ ...form, language: toLocale(e.target.value) })}
              >
                {LOCALES.map((value) => (
                  <option key={value} value={value} lang={value}>
                    {LANGUAGES[value]}
                  </option>
                ))}
              </Select>
            </div>
          </Field>
        </div>
      </details>
      {/* Below the fields, so that they do not move under the cursor; always there, or it is not read out. */}
      <div role="status" className="text-sm">
        {left && <p className="bg-warning-soft mt-3 rounded-md px-3 py-2">{t('left')}</p>}
      </div>
    </div>
  );
}
