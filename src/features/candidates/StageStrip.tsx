import { useTranslations } from 'next-intl';
import { STAGES, stageIndex, type Stage } from '@/lib/stages';

/** Compact progress of a candidate list row: nine segments and "4 of 9"; derived from the stage alone. */
export function StageStrip({ stage }: { stage: Stage }) {
  const t = useTranslations();
  const current = stageIndex(stage);
  const completed = current === STAGES.length - 1;
  return (
    <div className="flex flex-col gap-1">
      <span>{t(`stages.${stage}`)}</span>
      <div className="flex items-center gap-2">
        <span aria-hidden className="flex gap-0.5">
          {STAGES.map((s, i) => (
            <span
              key={s}
              className={`h-1.5 w-2.5 rounded-sm ${
                completed
                  ? 'bg-success'
                  : i < current
                    ? 'bg-accent'
                    : i === current
                      ? 'bg-accent ring-accent ring-offset-surface ring-1 ring-offset-1'
                      : 'bg-border'
              }`}
            />
          ))}
        </span>
        <span className="text-muted text-xs whitespace-nowrap">
          {t('candidates.tracker.progress', { current: current + 1, total: STAGES.length })}
        </span>
      </div>
    </div>
  );
}
