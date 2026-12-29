'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge, Button, ConfirmButton, FormError, Select, Textarea } from '@/components/ui';
import { cn } from '@/lib/cn';
import { CONDITIONS_MAX } from './const';
import {
  addCondition,
  changeConditionText,
  CONDITION_GROUPS,
  conditionNumbers,
  fullGroup,
  moveCondition,
  negationAdvice,
  removeCondition,
  takeAdvice,
  toggleCondition,
  type ChangeForm,
  type ConditionRow,
  type FormErrors,
  type RequestFormState,
} from './requestForm';
import { cutText } from './text';
import type { SearchConditionKind } from './types';

/* Where the cursor goes after a change. */
const textId = (key: number) => `condition-${key}-text`;
const groupId = (key: number) => `condition-${key}-group`;
const addId = (kind: SearchConditionKind) => `conditions-${kind}-add`;

/** How many letters of a condition fit on a line of a phone. */
const LINE_LETTERS = 30;

/** A condition inside a hint: enough of it to be recognised, not the whole of a long one. */
const quote = (text: string) => cutText(text.trim(), 60, '…');

type ConditionGroupsProps = { form: RequestFormState; errors: FormErrors | undefined; onChange: ChangeForm };

/** The conditions of a request by what they do. They stay one list: the server knows them by their numbers in it. */
export function ConditionGroups({ form, errors, onChange }: ConditionGroupsProps) {
  const t = useTranslations('search.requests');
  const tAll = useTranslations();
  const full = fullGroup(form.conditions);
  const numbers = conditionNumbers(form.conditions);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted text-sm">{t('conditions.tip')}</p>

      {CONDITION_GROUPS.map((kind) => {
        const rows = form.conditions.filter((row) => row.kind === kind);
        const error = kind === 'must' ? errors?.fields.must : undefined;
        return (
          <div key={kind} className="border-t pt-4">
            {/* With an error of its own the group takes the focus as a field would. */}
            <fieldset
              tabIndex={error ? -1 : undefined}
              data-invalid={error ? true : undefined}
              className="flex min-w-0 flex-col gap-2"
            >
              <legend className="mb-1 text-sm font-semibold">{t(`groups.${kind}.title`)}</legend>
              <p className="text-muted text-xs">{t(`groups.${kind}.text`)}</p>
              {rows.length > 0 && (
                // On a narrow screen a condition takes two lines: the rule shows where it ends.
                <ul className="max-lg:divide-y">
                  {rows.map((row) => (
                    <Condition
                      key={row.key}
                      row={row}
                      number={numbers[row.key]}
                      form={form}
                      error={errors?.rows[row.key]}
                      onChange={onChange}
                    />
                  ))}
                </ul>
              )}
              <FormError message={error && tAll(error)} />
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Button
                  id={addId(kind)}
                  variant="secondary"
                  size="sm"
                  disabled={full !== null}
                  onClick={() => onChange(addCondition(form, kind), textId(form.nextKey))}
                >
                  <Plus className="size-4" aria-hidden />
                  {t('conditions.add')}
                </Button>
                {/* In the page before the last condition is added, so that it is read out. */}
                <p role="status" className="text-muted text-xs">
                  {full === kind && t('conditions.full', { max: CONDITIONS_MAX })}
                </p>
              </div>
            </fieldset>
          </div>
        );
      })}
    </div>
  );
}

type ConditionProps = {
  row: ConditionRow;
  /** Its place on the screen: by it a screen reader tells the fields of one condition from another's. */
  number: number;
  form: RequestFormState;
  error: string | undefined;
  onChange: ChangeForm;
};

/** On a phone the text and the bin are on one line, the group and the switch on the next. */
function Condition({ row, number, form, error, onChange }: ConditionProps) {
  const t = useTranslations('search.requests');
  const tAll = useTranslations();
  const { key, kind, text } = row;
  const off = row.state === 'off';
  // A condition that is switched off is not checked, so it does not matter how it is worded.
  const advice = off ? null : negationAdvice(row);
  const wording = advice?.wording && quote(advice.wording);
  // Among what is not wanted a negation may be meant as it is: only another wording is offered.
  const stays = advice?.kind === kind;
  const groupName = t(`groups.${advice?.kind ?? kind}.title`);
  const notesId = `condition-${key}-notes`;

  function write(typed: string) {
    const next = changeConditionText(form, key, typed);
    // Enter or a pasted list has made new rows: the typing goes on in the last of them.
    onChange(next, next.nextKey === form.nextKey ? undefined : textId(next.nextKey - 1));
  }

  function move(value: string) {
    const group = CONDITION_GROUPS.find((item) => item === value);
    if (group) onChange(moveCondition(form, key, group), groupId(key));
  }

  const remove = () => onChange(removeCondition(form, key), addId(kind));
  const bin = (
    <>
      <Trash2 className="size-4" aria-hidden />
      <span className="sr-only">{t('conditions.remove', { text: text.trim() || '…' })}</span>
    </>
  );

  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 py-2 lg:grid-cols-[minmax(0,1fr)_auto_auto]">
      <div className="flex min-w-0 flex-col gap-1.5">
        <Textarea
          id={textId(key)}
          // Only for browsers that cannot size a field by its text.
          rows={Math.ceil(text.length / LINE_LETTERS) || 1}
          className={cn('field-sizing-content min-h-10 sm:min-h-9', off && 'opacity-60')}
          value={text}
          aria-label={t('conditions.text', { n: number })}
          aria-describedby={notesId}
          aria-invalid={error ? true : undefined}
          onChange={(e) => write(e.target.value)}
        />
        <div id={notesId} className="flex flex-col items-start gap-1 text-xs empty:hidden">
          {row.origin === 'ai' && <Badge>{t('conditions.byAi')}</Badge>}
          {off && <p className="text-muted">{t('conditions.off')}</p>}
          {error && <p className="text-danger">{tAll(error)}</p>}
          {advice && (
            <p className="wrap-anywhere">
              {wording && !stays
                ? t('conditions.negation', { group: groupName, wording })
                : t(`conditions.negationText.${kind}`, { group: groupName, text: quote(text) })}
            </p>
          )}
        </div>
        {wording && (
          <Button
            variant="secondary"
            size="sm"
            // The wording may take more than one line of a phone.
            className="h-auto! min-h-9 self-start py-1 text-left wrap-anywhere whitespace-normal! sm:min-h-8"
            onClick={() => onChange(takeAdvice(form, key), textId(key))}
          >
            {stays ? t('conditions.negationWrite', { wording }) : t('conditions.negationMove', { group: groupName })}
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 max-lg:col-span-2 max-lg:row-start-2">
        <div className="w-44 lg:w-40">
          <Select
            id={groupId(key)}
            aria-label={t('conditions.group', { n: number })}
            value={kind}
            onChange={(e) => move(e.target.value)}
          >
            {CONDITION_GROUPS.map((group) => (
              <option key={group} value={group}>
                {t(`groups.${group}.title`)}
              </option>
            ))}
          </Select>
        </div>
        <label className="flex min-h-10 items-center gap-2 text-sm sm:min-h-9">
          <input
            type="checkbox"
            className="accent-accent size-4"
            aria-label={t('conditions.activeName', { n: number })}
            checked={!off}
            onChange={() => onChange(toggleCondition(form, key))}
          />
          {t('conditions.active')}
        </label>
      </div>

      <div className="max-lg:col-start-2 max-lg:row-start-1">
        {text.trim() === '' ? (
          <Button variant="ghost" onClick={remove}>
            {bin}
          </Button>
        ) : (
          <ConfirmButton
            variant="ghost"
            message={<span className="wrap-anywhere">{t('conditions.removeConfirm', { text })}</span>}
            onConfirm={remove}
          >
            {bin}
          </ConfirmButton>
        )}
      </div>
    </li>
  );
}
