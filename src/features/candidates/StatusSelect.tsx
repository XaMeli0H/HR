'use client';

import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button, Dialog, Field, Select, Textarea } from '@/components/ui';
import { CANDIDATE_STATUSES, REJECTION_REASONS, type RejectionReason } from '@/db/enums';
import { setStatusAction } from './actions';
import type { Stage } from '@/lib/stages';
import type { CandidateStatus } from './service';
import { statusView } from './statusView';

/** Changes the candidate status as soon as another option is picked. */
export function StatusSelect({ id, status, stage }: { id: number; status: CandidateStatus; stage: Stage }) {
  const t = useTranslations();
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  const [askReason, setAskReason] = useState(false);
  const [reason, setReason] = useState<RejectionReason | ''>('');
  const [comment, setComment] = useState('');

  function change(next: CandidateStatus, rejection?: { reason: RejectionReason; comment: string }) {
    startTransition(async () => {
      const result = await setStatusAction({
        id,
        status: next,
        rejectionReason: rejection?.reason,
        rejectionComment: rejection?.comment,
      });
      setError(result.ok ? undefined : t(result.error));
      if (result.ok) setAskReason(false);
    });
  }

  function pick(next: CandidateStatus) {
    if (next !== 'rejected') return change(next);
    setReason('');
    setComment('');
    setError(undefined);
    setAskReason(true);
  }

  return (
    <div className="flex shrink-0 flex-col gap-1">
      <Select
        aria-label={t('candidates.fields.status')}
        value={status}
        disabled={pending}
        onChange={(e) => pick(e.target.value as CandidateStatus)}
        className={`h-8 w-auto min-w-44 ${statusView(status, stage).tone === 'success' ? 'text-success' : ''}`}
      >
        {CANDIDATE_STATUSES.map((s) => (
          <option key={s} value={s}>
            {t(`candidates.statuses.${s === 'active' ? statusView('active', stage).labelKey : s}`)}
          </option>
        ))}
      </Select>
      {error && <p className="text-danger text-xs">{error}</p>}
      <Dialog open={askReason} onClose={() => setAskReason(false)} title={t('candidates.rejection.title')}>
        <form
          className="flex flex-col gap-4 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (reason) change('rejected', { reason, comment });
          }}
        >
          <Field label={t('candidates.fields.rejectionReason')} htmlFor="rejection-reason">
            <Select
              id="rejection-reason"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value as RejectionReason | '')}
            >
              <option value="">{t('candidates.rejection.choose')}</option>
              {REJECTION_REASONS.map((r) => (
                <option key={r} value={r}>
                  {t(`candidates.rejectionReasons.${r}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('candidates.fields.rejectionComment')} htmlFor="rejection-comment">
            <Textarea
              id="rejection-comment"
              rows={3}
              maxLength={1000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </Field>
          {error && <p className="text-danger text-sm">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setAskReason(false)}>
              {t('common.actions.cancel')}
            </Button>
            <Button type="submit" disabled={pending || !reason}>
              {t('common.actions.save')}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
