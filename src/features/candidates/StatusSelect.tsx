'use client';

import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Select } from '@/components/ui';
import { CANDIDATE_STATUSES } from '@/db/enums';
import { setStatusAction } from './actions';
import type { Stage } from '@/lib/stages';
import type { CandidateStatus } from './service';
import { statusView } from './statusView';

/** Changes the candidate status as soon as another option is picked. */
export function StatusSelect({ id, status, stage }: { id: number; status: CandidateStatus; stage: Stage }) {
  const t = useTranslations();
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  function change(next: CandidateStatus) {
    startTransition(async () => {
      const result = await setStatusAction({ id, status: next });
      setError(result.ok ? undefined : t(result.error));
    });
  }

  return (
    <div className="flex shrink-0 flex-col gap-1">
      <Select
        aria-label={t('candidates.fields.status')}
        value={status}
        disabled={pending}
        onChange={(e) => change(e.target.value as CandidateStatus)}
        className={`h-8 w-auto min-w-44 ${statusView(status, stage).tone === 'success' ? 'text-success' : ''}`}
      >
        {CANDIDATE_STATUSES.map((s) => (
          <option key={s} value={s}>
            {t(`candidates.statuses.${s === 'active' ? statusView('active', stage).labelKey : s}`)}
          </option>
        ))}
      </Select>
      {error && <p className="text-danger text-xs">{error}</p>}
    </div>
  );
}
