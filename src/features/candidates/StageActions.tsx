'use client';

import { ArrowRight, ArrowRightLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { createContext, useContext, useState, useTransition, type ReactNode } from 'react';
import { Button, Dialog, Field, FormError, Select, Textarea, useActionForm } from '@/components/ui';
import { nextStage, STAGES, type Stage } from '@/lib/stages';
import { changeStageAction } from './actions';

/** Preselected target in "move to…": the next stage, or the previous one on the last stage. */
function defaultTarget(stage: Stage): Stage {
  return nextStage(stage) ?? STAGES[STAGES.indexOf(stage) - 1];
}

function MoveForm({
  candidateId,
  target,
  stage,
  onDone,
}: {
  candidateId: number;
  target: Stage;
  stage: Stage;
  onDone: () => void;
}) {
  const t = useTranslations();
  const { onSubmit, pending, formError, fieldError } = useActionForm(changeStageAction, onDone);
  const id = `move-${candidateId}`;
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <input type="hidden" name="candidateId" value={candidateId} />
      <FormError message={formError} />
      <Field label={t('candidates.stage.toStage')} htmlFor={`${id}-stage`} error={fieldError('toStage')}>
        <Select id={`${id}-stage`} name="toStage" defaultValue={target} required>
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

const OpenMoveContext = createContext<((target?: Stage) => void) | null>(null);

/** Opens the "move to…" dialog, optionally with a stage preselected; null outside a `StageMoveProvider`. */
export function useOpenMove() {
  return useContext(OpenMoveContext);
}

/**
 * The one "move to…" dialog of a candidate card: the button in `StageActions`
 * and the steps of the tracker open it, and the move goes through the same action.
 */
export function StageMoveProvider({
  candidateId,
  stage,
  children,
}: {
  candidateId: number;
  stage: Stage;
  children: ReactNode;
}) {
  const t = useTranslations();
  const [target, setTarget] = useState<Stage | null>(null);
  const [opened, setOpened] = useState(0);
  const open = (to?: Stage) => {
    setTarget(to ?? defaultTarget(stage));
    setOpened((n) => n + 1);
  };
  const close = () => setTarget(null);
  return (
    <OpenMoveContext.Provider value={open}>
      {children}
      <Dialog open={target !== null} onClose={close} title={t('candidates.stage.moveTitle')}>
        {target && <MoveForm key={opened} candidateId={candidateId} target={target} stage={stage} onDone={close} />}
      </Dialog>
    </OpenMoveContext.Provider>
  );
}

/** "Next stage" in one click plus "move to…" any stage with an optional comment; inside a `StageMoveProvider`. */
export function StageActions({ candidateId, stage }: { candidateId: number; stage: Stage }) {
  const t = useTranslations();
  const openMove = useOpenMove();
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
        <Button size="sm" onClick={moveNext} disabled={!next || pending} title={nextLabel}>
          <ArrowRight className="size-4" aria-hidden />
          {t('candidates.stage.next')}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => openMove?.()} title={t('candidates.stage.moveTo')}>
          <ArrowRightLeft className="size-4" aria-hidden />
          {t('candidates.stage.moveTo')}
        </Button>
      </div>
      {error && <p className="text-danger text-xs">{error}</p>}
    </div>
  );
}
