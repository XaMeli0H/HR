'use client';

import { MessageSquareText, Plus, Trash2, Users } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  Badge,
  Button,
  Card,
  ConfirmButton,
  Dialog,
  EmptyState,
  Field,
  FormError,
  SearchSelect,
  Select,
  Table,
  Td,
  Textarea,
  Th,
  useActionForm,
} from '@/components/ui';
import { VACANCY_CANDIDATE_STAGES, type VacancyCandidateStage } from '@/db/enums';
import { STAGE_TONES } from './stages';
import { addVacancyCandidateAction, removeVacancyCandidateAction, updateVacancyCandidateAction } from './actions';

export type VacancyCandidateRow = {
  id: number;
  candidateId: number;
  candidateName: string;
  stage: VacancyCandidateStage;
  clientFeedback: string | null;
};

function AddCandidateButton({ vacancyId, options }: { vacancyId: number; options: { id: number; name: string }[] }) {
  const t = useTranslations('vacancies.pipeline');
  const tc = useTranslations('common');
  const [open, setOpen] = useState(false);
  const { onSubmit, pending, formError, fieldError } = useActionForm(addVacancyCandidateAction, () => setOpen(false));
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden />
        {t('add')}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('add')}>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <input type="hidden" name="vacancyId" value={vacancyId} />
          <FormError message={formError} />
          <Field label={t('candidate')} htmlFor="vacancy-candidate" error={fieldError('candidateId')} hint={t('addHint')}>
            <SearchSelect id="vacancy-candidate" name="candidateId" options={options} emptyLabel={t('chooseCandidate')} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {tc('actions.cancel')}
            </Button>
            <Button type="submit" disabled={pending}>
              {tc('actions.save')}
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

function EditCandidateButton({ row }: { row: VacancyCandidateRow }) {
  const t = useTranslations('vacancies.pipeline');
  const tc = useTranslations('common');
  const [open, setOpen] = useState(false);
  const { onSubmit, pending, formError, fieldError } = useActionForm(updateVacancyCandidateAction, () => setOpen(false));
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <MessageSquareText className="size-4" aria-hidden />
        {t('edit')}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={row.candidateName}>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <input type="hidden" name="id" value={row.id} />
          <FormError message={formError} />
          <Field label={t('stage')} htmlFor={`vc-stage-${row.id}`} error={fieldError('stage')}>
            <Select id={`vc-stage-${row.id}`} name="stage" defaultValue={row.stage}>
              {VACANCY_CANDIDATE_STAGES.map((s) => (
                <option key={s} value={s}>
                  {t(`stages.${s}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('feedback')} htmlFor={`vc-feedback-${row.id}`} error={fieldError('clientFeedback')} hint={t('feedbackHint')}>
            <Textarea id={`vc-feedback-${row.id}`} name="clientFeedback" rows={4} maxLength={5000} defaultValue={row.clientFeedback ?? ''} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {tc('actions.cancel')}
            </Button>
            <Button type="submit" disabled={pending}>
              {tc('actions.save')}
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

function RemoveCandidateButton({ row }: { row: VacancyCandidateRow }) {
  const t = useTranslations();
  const [error, setError] = useState<string>();
  async function remove() {
    const result = await removeVacancyCandidateAction({ id: row.id });
    setError(result.ok ? undefined : t(result.error));
  }
  return (
    <>
      <ConfirmButton
        size="sm"
        variant="ghost"
        message={t('vacancies.pipeline.removeConfirm', { name: row.candidateName })}
        onConfirm={remove}
      >
        <Trash2 className="size-4" aria-hidden />
        <span className="sr-only">{t('vacancies.pipeline.remove')}</span>
      </ConfirmButton>
      <FormError message={error} />
    </>
  );
}

/** Candidates considered for the vacancy: stage of each and what the client said. */
export function VacancyCandidates({
  vacancyId,
  rows,
  options,
}: {
  vacancyId: number;
  rows: VacancyCandidateRow[];
  /** active candidates not yet on this vacancy */
  options: { id: number; name: string }[];
}) {
  const t = useTranslations('vacancies.pipeline');
  return (
    <Card title={t('title')} actions={<AddCandidateButton vacancyId={vacancyId} options={options} />}>
      {rows.length === 0 ? (
        <EmptyState icon={<Users className="size-8" aria-hidden />} title={t('empty')} />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>{t('candidate')}</Th>
              <Th>{t('stage')}</Th>
              <Th>{t('feedback')}</Th>
              <Th className="text-right">
                <span className="sr-only">{t('edit')}</span>
              </Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <Td className="font-medium">
                  <Link href={`/candidates/${r.candidateId}`} className="hover:text-accent">
                    {r.candidateName}
                  </Link>
                </Td>
                <Td label={t('stage')}>
                  <Badge tone={STAGE_TONES[r.stage]}>{t(`stages.${r.stage}`)}</Badge>
                </Td>
                <Td label={t('feedback')} className="text-sm whitespace-pre-wrap">
                  {r.clientFeedback || <span className="text-muted">{t('noFeedback')}</span>}
                </Td>
                <Td className="text-right whitespace-nowrap">
                  <div className="flex items-center justify-end gap-1">
                    <EditCandidateButton row={r} />
                    <RemoveCandidateButton row={r} />
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}
