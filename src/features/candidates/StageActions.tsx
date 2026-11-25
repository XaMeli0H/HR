'use client';

import { ArrowRight, ArrowRightLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button, Dialog, Field, FormError, Select, Textarea, useActionForm } from '@/components/ui';
import { nextStage, STAGES, type Stage } from '@/lib/stages';
import { changeStageAction } from './actions';

/** Preselected target in "move to…": the next stage, or the previous one on the last stage. */
function defaultTarget(stage: Stage): Stage {
  return nextStage(stage) ?? STAGES[STAGES.indexOf(stage) - 1];
}

function MoveForm({ candidateId, stage, onDone }: { candidateId: number; stage: Stage; onDone: () => void }) {
  const t = useTranslations();
  const { onSubmit, pending, formError, fieldError } = useActionForm(changeStageAction, onDone);
  const id = `move-${candidateId}`;
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <input type="hidden" name="candidateId" value={candidateId} />
      <FormError message={formError} />
      <Field label={t('candidates.stage.toStage')} htmlFor={`${id}-stage`} error={fieldError('toStage')}>
        <Select id={`${id}-stage`} name="toStage" defaultValue={defaultTarget(stage)} required>
          {STAGES.map((s) => (
            <option key={s} value={s} disabled={s === stage}>
              {t(`stages.${s}`)}
            </option>
          ))}
        </Select>
      </Field>
      <Field
        label={t('candidates.stage.comment')}
        htmlFor={`${id}-comment`}
        hint={t('candidates.stage.commentHint')}
        error={fieldError('comment')}
      >
        <Textarea id={`${id}-comment`} name="comment" rows={2} />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {t('common.actions.cancel')}
        </Button>
        <Button type="submit" disabled={pending}>
          {t('candidates.stage.move')}
        </Button>
      </div>
    </form>
  );
}

type StageActionsProps = {
  candidateId: number;
  stage: Stage;
  /** Icon-only buttons for funnel cards. */
  compact?: boolean;
};

/** "Next stage" in one click plus "move to…" any stage with an optional comment. */
export function StageActions({ candidateId, stage, compact }: StageActionsProps) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const next = nextStage(stage);

  function moveNext() {
    if (!next) return;
    startTransition(async () => {
      const result = await changeStageAction({ candidateId, toStage: next });
      setError(result.ok ? undefined : t(result.error));
    });
  }

  const nextLabel = next ? t('candidates.stage.nextTo', { stage: t(`stages.${next}`) }) : t('candidates.stage.last');
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          variant={compact ? 'secondary' : 'primary'}
          onClick={moveNext}
          disabled={!next || pending}
          title={nextLabel}
          aria-label={compact ? nextLabel : undefined}
        >
          <ArrowRight className="size-4" aria-hidden />
          {!compact && t('candidates.stage.next')}
        </Button>
        <Button
          size="sm"
          variant={compact ? 'ghost' : 'secondary'}
          onClick={() => setOpen(true)}
          title={t('candidates.stage.moveTo')}
          aria-label={compact ? t('candidates.stage.moveTo') : undefined}
        >
          <ArrowRightLeft className="size-4" aria-hidden />
          {!compact && t('candidates.stage.moveTo')}
        </Button>
      </div>
      {error && <p className="text-danger text-xs">{error}</p>}
      <Dialog open={open} onClose={() => setOpen(false)} title={t('candidates.stage.moveTitle')}>
        <MoveForm candidateId={candidateId} stage={stage} onDone={() => setOpen(false)} />
      </Dialog>
    </div>
  );
}
