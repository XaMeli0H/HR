import { Briefcase } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Card, EmptyState } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { loadCandidate } from '@/features/candidates/load';
import { AccrualTable } from '@/features/commission/AccrualTable';
import { CommissionSummary } from '@/features/commission/CommissionSummary';
import { GenerateAccrualsButton } from '@/features/commission/GenerateAccrualsButton';
import { commissionTotals, listAccruals } from '@/features/commission/service';
import { CandidateHousing } from '@/features/housing/CandidateHousing';
import { PlacementActions, ReopenPlacementButton } from '@/features/placements/PlacementActions';
import { PlacementDetails } from '@/features/placements/PlacementDetails';
import { EditPlacementButton, PlacementForm, type VacancyOption } from '@/features/placements/PlacementForm';
import { listPlacements } from '@/features/placements/service';
import { getBaseCurrency } from '@/features/settings/service';
import { listVacancyOptions } from '@/features/vacancies/service';
import { requireUser } from '@/lib/auth';
import { today } from '@/lib/dates';

export default async function CandidateWorkPage({ params }: PageProps<'/candidates/[id]/work'>) {
  const db = await roomDb();
  await requireUser();
  const candidate = await loadCandidate((await params).id);
  const [t, baseCurrency, placements, totals, accruals] = await Promise.all([
    getTranslations(),
    getBaseCurrency(db),
    listPlacements(db, { candidateId: candidate.id }),
    commissionTotals(db, candidate.id),
    listAccruals(db, { candidateId: candidate.id }),
  ]);
  const todayDate = today();
  const active = placements.find((p) => p.status === 'agreed' || p.status === 'working');
  const past = placements.filter((p) => p !== active);
  const rowsByPlacement = new Map(placements.map((p) => [p.id, accruals.filter((a) => a.placementId === p.id)] as const));
  const activeRows = (active && rowsByPlacement.get(active.id)) || [];

  let linkForm = null;
  if (!active) {
    const vacancies: VacancyOption[] = (await listVacancyOptions(db)).map((v) => ({
      id: v.id,
      title: v.title,
      employerName: v.employerName,
      salaryMinor: v.salaryMinor,
      salaryCurrency: v.salaryCurrency,
      defaultCommissionBps: v.defaultCommissionBps,
    }));
    linkForm =
      candidate.status !== 'active' ? (
        <p className="text-muted text-sm">{t('placements.candidateNotActive')}</p>
      ) : vacancies.length === 0 ? (
        <EmptyState icon={<Briefcase className="size-8" aria-hidden />} title={t('placements.noOpenVacancies')} />
      ) : (
        <>
          <p className="text-muted mb-4 text-sm">{t('placements.linkHint')}</p>
          <PlacementForm mode="create" candidateId={candidate.id} vacancies={vacancies} today={todayDate} />
        </>
      );
  }

  return (
    <div className="flex flex-col gap-4">
      {active ? (
        <>
          <Card
            title={t('placements.current')}
            actions={
              <div className="flex items-start gap-2">
                <EditPlacementButton placement={active} />
                <PlacementActions
                  id={active.id}
                  status={active.status}
                  today={todayDate}
                />
              </div>
            }
          >
            <PlacementDetails placement={active} />
          </Card>
          <Card
            title={t('commission.accruals')}
            actions={
              active.status === 'working' && active.startDate ? (
                <GenerateAccrualsButton placementId={active.id} />
              ) : undefined
            }
          >
            {/* Rows of an agreed placement exist only from before "only working accrues"; still shown, as they count in totals. */}
            <div className="flex flex-col gap-3">
              {(active.status !== 'working' || !active.startDate) && (
                <p className="text-muted text-sm">{t('commission.notStarted')}</p>
              )}
              {activeRows.length > 0 ? (
                <AccrualTable rows={activeRows} baseCurrency={baseCurrency} today={todayDate} />
              ) : (
                active.status === 'working' &&
                active.startDate && <p className="text-muted text-sm">{t('commission.empty')}</p>
              )}
            </div>
          </Card>
        </>
      ) : (
        <Card title={t('placements.link')}>{linkForm}</Card>
      )}

      <CandidateHousing db={db} candidateId={candidate.id} />

      {placements.length > 0 && (
        <Card title={t('commission.title')}>
          <CommissionSummary {...totals} baseCurrency={baseCurrency} />
        </Card>
      )}

      {past.length > 0 && (
        <Card title={t('placements.past')}>
          <div className="flex flex-col gap-6">
            {past.map((p) => {
              const rows = rowsByPlacement.get(p.id) ?? [];
              return (
                <section key={p.id} className="flex flex-col gap-3">
                  <PlacementDetails placement={p} />
                  {p.status === 'ended' && (
                    <div className="flex justify-end">
                      <ReopenPlacementButton id={p.id} />
                    </div>
                  )}
                  {rows.length > 0 && <AccrualTable rows={rows} baseCurrency={baseCurrency} today={todayDate} />}
                </section>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}
