'use client';

import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import type { Stage } from '@/lib/stages';
import { useOpenMove } from './StageActions';
import type { CandidateStatus } from './service';
import { StatusBadge } from './StatusBadge';

export type TrackerStepView = {
  stage: Stage;
  state: 'done' | 'current' | 'upcoming';
  /** Entry date, already formatted on the server; null when never entered. */
  date: string | null;
};

type StageTrackerProps = {
  steps: TrackerStepView[];
  currentIndex: number;
  stage: Stage;
  daysOnCurrent: number;
  /** The current stage is the last one: every step is shown as completed, in green. */
  completed: boolean;
  /** Candidate status; anything but `active` shows the tracker muted and not clickable. */
  status: CandidateStatus;
};

/** Nine stages like parcel tracking; a click on another step opens the "move to…" dialog of the card. */
export function StageTracker({ steps, currentIndex, stage, daysOnCurrent, completed, status }: StageTrackerProps) {
  const t = useTranslations();
  const openMove = useOpenMove();
  const boxRef = useRef<HTMLDivElement>(null);
  const muted = status !== 'active';
  const interactive = !muted && openMove !== null;

  // On a narrow window the current step must be visible when the page opens.
  useEffect(() => {
    const box = boxRef.current;
    const current = box?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!box || !current) return;
    box.scrollLeft = current.offsetLeft - (box.clientWidth - current.offsetWidth) / 2;
  }, [currentIndex]);

  return (
    <section aria-label={t('candidates.tracker.label')} className="bg-surface mb-4 rounded-lg border p-4">
      <h2 className="mb-3 flex flex-wrap items-center gap-2 text-sm font-semibold">
        {completed
          ? t('candidates.tracker.completed')
          : t('candidates.tracker.title', { current: currentIndex + 1, total: steps.length })}
        {muted && <StatusBadge status={status} stage={stage} />}
      </h2>
      <div ref={boxRef} className="relative overflow-x-auto pb-1">
        <ol className="flex min-w-max">
          {steps.map((step, i) => (
            <li
              key={step.stage}
              aria-current={step.state === 'current' ? 'step' : undefined}
              className="relative flex w-28 flex-1 flex-col items-center"
            >
              {i > 0 && (
                <span
                  aria-hidden
                  className={`absolute top-[1.125rem] right-1/2 h-0.5 w-full -translate-y-1/2 ${
                    step.state === 'upcoming' ? 'bg-border' : muted ? 'bg-muted' : completed ? 'bg-success' : 'bg-accent'
                  }`}
                />
              )}
              <StepBody
                step={step}
                muted={muted}
                daysOnCurrent={daysOnCurrent}
                completed={completed}
                number={i + 1}
                onOpen={interactive && step.state !== 'current' ? () => openMove?.(step.stage) : undefined}
              />
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function StepBody({
  step,
  muted,
  completed,
  daysOnCurrent,
  number,
  onOpen,
}: {
  step: TrackerStepView;
  muted: boolean;
  completed: boolean;
  daysOnCurrent: number;
  number: number;
  onOpen?: () => void;
}) {
  const t = useTranslations();
  // Done steps (and every step once the journey is completed) carry a check mark.
  const checked = step.state === 'done' || completed;
  const fill = muted ? 'bg-muted' : completed ? 'bg-success' : 'bg-accent';
  const marker = checked
    ? `${fill} text-accent-fg border-transparent`
    : step.state === 'current'
      ? muted
        ? 'bg-surface border-muted text-muted ring-2 ring-muted'
        : 'bg-accent-soft border-accent text-accent ring-2 ring-accent'
      : 'bg-surface text-muted';
  const body = (
    <>
      <span
        className={`relative z-10 flex size-7 items-center justify-center rounded-full border text-xs font-semibold ${marker}`}
      >
        {checked ? <Check className="size-4" aria-hidden /> : number}
      </span>
      <span
        className={`px-1 text-center text-xs leading-tight break-words ${
          step.state === 'current' ? (muted ? 'text-muted font-semibold' : 'font-semibold') : step.state === 'upcoming' ? 'text-muted' : muted ? 'text-muted' : ''
        }`}
      >
        {t(`stages.${step.stage}`)}
      </span>
      <span className="sr-only">{t(`candidates.tracker.${step.state === 'current' ? 'currentStep' : step.state}`)}</span>
      {step.date && <span className="text-muted text-xs">{step.date}</span>}
      {step.state === 'current' && !muted && !completed && (
        <span className="text-accent text-xs font-medium">
          {daysOnCurrent === 0
            ? t('candidates.tracker.onStageToday')
            : t('candidates.tracker.onStage', { count: daysOnCurrent })}
        </span>
      )}
    </>
  );
  const layout = 'flex w-full flex-col items-center gap-1 rounded-md px-1 py-1';
  if (!onOpen) return <div className={layout}>{body}</div>;
  return (
    <button
      type="button"
      onClick={onOpen}
      title={t('candidates.stage.nextTo', { stage: t(`stages.${step.stage}`) })}
      className={`${layout} hover:bg-surface-hover cursor-pointer`}
    >
      {body}
    </button>
  );
}
