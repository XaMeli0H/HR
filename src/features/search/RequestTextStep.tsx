'use client';

import { useTranslations } from 'next-intl';
import { Button, Card, ConfirmButton, Field, FormError, Select, Textarea } from '@/components/ui';
import { SEARCH_REQUEST_KINDS } from '@/db/enums';
import { draftWouldErase, type ChangeForm, type FormFailure, type FormJob, type RequestFormState } from './requestForm';
import type { SearchRequestKind } from './types';

/** A vacancy that is no longer open comes without its employer. */
export type VacancyOption = { id: number; title: string; employerName?: string };

/** Ready texts to start from, by their names in the messages. */
const EXAMPLES: Record<SearchRequestKind, readonly string[]> = {
  candidate: ['drivers', 'welders', 'carers'],
  other: ['home', 'sofa', 'parcels'],
};

type RequestTextStepProps = {
  form: RequestFormState;
  /** What the form is waiting for right now. */
  job: FormJob | undefined;
  failure: FormFailure | undefined;
  vacancies: VacancyOption[];
  aiReady: boolean;
  /** The second step is open. */
  checking: boolean;
  onChange: ChangeForm;
  onTakeVacancy: () => void;
  onDraft: () => void;
  onByHand: () => void;
};

/** The first step: what is being looked for, in the person's own words. */
export function RequestTextStep({
  form,
  job,
  failure,
  vacancies,
  aiReady,
  checking,
  onChange,
  onTakeVacancy,
  onDraft,
  onByHand,
}: RequestTextStepProps) {
  const t = useTranslations('search.requests');
  const words = useTranslations('search.words');
  const tAll = useTranslations();
  const { kind, text, title, vacancyId } = form;
  const drafting = job === 'draft';

  const vacancyError = failure?.job === 'vacancy' ? failure.error : failure?.errors.fields.vacancyId;
  const textError = failure?.errors.fields.text;
  // The server speaks of any request; here the person is asked for what they are looking for.
  const textMessage = textError === 'search.errors.textRequired' ? t('textRequired') : textError && tAll(textError);
  const takeLabel = t(job === 'vacancy' ? 'takingVacancy' : 'takeVacancy');

  return (
    <Card title={t('step1')}>
      <div className="flex flex-col gap-4">
        <fieldset className="min-w-0">
          <legend className="mb-1.5 text-sm font-medium">{t('kind')}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {SEARCH_REQUEST_KINDS.map((value) => (
              <label
                key={value}
                className="has-checked:border-accent has-checked:ring-accent flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-checked:ring-1 has-disabled:cursor-auto has-disabled:opacity-60"
              >
                <input
                  type="radio"
                  name="request-kind"
                  className="accent-accent mt-0.5 size-4 shrink-0"
                  checked={kind === value}
                  onChange={() => onChange({ ...form, kind: value })}
                />
                <span className="flex min-w-0 flex-col">
                  <span className="text-sm font-medium">{words(`requestKinds.${value}`)}</span>
                  <span className="text-muted text-xs">{t(`kinds.${value}`)}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        {kind === 'candidate' && vacancies.length > 0 && (
          <Field
            label={t('vacancy')}
            htmlFor="request-vacancy"
            hint={t('vacancyHint')}
            error={vacancyError && tAll(vacancyError)}
          >
            <div id="request-take" className="flex flex-col items-start gap-2 sm:flex-row">
              <div className="w-full min-w-0 sm:flex-1">
                <Select
                  id="request-vacancy"
                  value={vacancyId ?? ''}
                  aria-invalid={vacancyError ? true : undefined}
                  onChange={(e) => onChange({ ...form, vacancyId: Number(e.target.value) || null })}
                >
                  <option value="">{t('vacancyNone')}</option>
                  {vacancies.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.employerName ? `${v.title} — ${v.employerName}` : v.title}
                    </option>
                  ))}
                </Select>
              </div>
              {/* Not by the choice itself: the arrow keys choose every vacancy on their way. */}
              {text.trim() === '' && title.trim() === '' ? (
                <Button variant="secondary" disabled={vacancyId === null} onClick={onTakeVacancy}>
                  {takeLabel}
                </Button>
              ) : (
                <ConfirmButton
                  disabled={vacancyId === null}
                  message={t('takeVacancyConfirm')}
                  onConfirm={onTakeVacancy}
                >
                  {takeLabel}
                </ConfirmButton>
              )}
            </div>
          </Field>
        )}

        <Field label={t('text')} htmlFor="request-text" hint={t('textHint')} error={textMessage}>
          <Textarea
            id="request-text"
            rows={6}
            className="field-sizing-content max-h-96 min-h-32"
            value={text}
            aria-required
            aria-invalid={textError ? true : undefined}
            onChange={(e) => onChange({ ...form, text: e.target.value })}
          />
        </Field>
        {text.trim() === '' && (
          <div className="flex flex-col items-start text-sm">
            <p className="text-muted">{t('examplesTitle')}</p>
            {EXAMPLES[kind].map((name) => {
              const example = t(`examples.${kind}.${name}`);
              return (
                <button
                  key={name}
                  type="button"
                  className="text-accent py-1.5 text-left hover:underline disabled:opacity-50"
                  onClick={() => onChange({ ...form, text: example }, 'request-text')}
                >
                  {example}
                </button>
              );
            })}
          </div>
        )}

        <FormError message={failure?.job === 'draft' ? tAll(failure.error) : undefined} />
        <div className="flex flex-col gap-2">
          <div id="request-draft" className="flex flex-wrap items-center gap-2">
            {checking && draftWouldErase(form) ? (
              <ConfirmButton disabled={!aiReady} message={t('redraftConfirm')} onConfirm={onDraft}>
                {t(drafting ? 'drafting' : 'redraft')}
              </ConfirmButton>
            ) : (
              <Button variant={aiReady && !checking ? 'primary' : 'secondary'} disabled={!aiReady} onClick={onDraft}>
                {t(drafting ? 'drafting' : 'draft')}
              </Button>
            )}
            {!checking && (
              <Button variant={aiReady ? 'ghost' : 'primary'} onClick={onByHand}>
                {t('byHand')}
              </Button>
            )}
          </div>
          <p className="text-muted text-xs">{t(aiReady ? 'draftHint' : 'noAi')}</p>
          <p role="status" className="sr-only">
            {drafting && t('drafting')}
          </p>
        </div>
      </div>
    </Card>
  );
}
