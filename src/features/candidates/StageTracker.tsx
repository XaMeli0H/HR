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
  daysOnCurrent: number;
  /** Candidate status; anything but `active` shows the tracker muted and not clickable. */
  status: CandidateStatus;
};

/** Nine stages like parcel tracking; a click on another step opens the "move to…" dialog of the card. */
export function StageTracker({ steps, currentIndex, daysOnCurrent, status }: StageTrackerProps) {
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
        {t('candidates.tracker.title', { current: currentIndex + 1, total: steps.length })}
        {muted && <StatusBadge status={status} />}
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
                  className={`absolute top-3.5 right-1/2 h-0.5 w-full -translate-y-1/2 ${
                    step.state === 'upcoming' ? 'bg-border' : muted ? 'bg-muted' : 'bg-accent'
                  }`}
                />
              )}
              <StepBody
                step={step}
                muted={muted}
                daysOnCurrent={daysOnCurrent}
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
  daysOnCurrent,
  number,
  onOpen,
}: {
  step: TrackerStepView;
  muted: boolean;
  daysOnCurrent: number;
  number: number;
  onOpen?: () => void;
}) {
  const t = useTranslations();
  const marker =
    step.state === 'done'
      ? `${muted ? 'bg-muted' : 'bg-accent'} text-accent-fg border-transparent`
      : step.state === 'current'
        ? `${muted ? 'border-muted' : 'border-accent bg-accent-soft text-accent'} bg-surface ring-2 ring-offset-0 ring-current`
        : 'bg-surface text-muted';
  const body = (
    <>
      <span
        className={`relative flex size-7 items-center justify-center rounded-full border text-xs font-semibold ${marker}`}
      >
        {step.state === 'done' ? <Check className="size-4" aria-hidden /> : number}
      </span>
      <span
        className={`px-1 text-center text-xs leading-tight break-words ${
          step.state === 'current' ? 'font-semibold' : step.state === 'upcoming' ? 'text-muted' : ''
        }`}
      >
        {t(`stages.${step.stage}`)}
      </span>
      <span className="sr-only">{t(`candidates.tracker.${step.state === 'current' ? 'currentStep' : step.state}`)}</span>
      {step.date && <span className="text-muted text-xs">{step.date}</span>}
      {step.state === 'current' && (
        <span className={`text-xs font-medium ${muted ? 'text-muted' : 'text-accent'}`}>
          {t('candidates.tracker.onStage', { count: daysOnCurrent })}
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
