import { Wallet } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { Card, EmptyState, Table, Td, Th } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { loadCandidate } from '@/features/candidates/load';
import { DeleteRecordButton } from '@/features/expenses/DeleteRecordButton';
import { ExpenseFormButton } from '@/features/expenses/ExpenseFormButton';
import { listReimbursements } from '@/features/expenses/reimbursements';
import { ReimbursementFormButton } from '@/features/expenses/ReimbursementFormButton';
import { expenseTotals, listExpenses } from '@/features/expenses/service';
import { getBaseCurrency } from '@/features/settings/service';
import { requireUser } from '@/lib/auth';
import { formatDate, today } from '@/lib/dates';
import { formatMoney, type Currency } from '@/lib/money';

export default async function CandidateExpensesPage({ params }: PageProps<'/candidates/[id]/expenses'>) {
  const db = await roomDb();
  await requireUser();
  const candidate = await loadCandidate((await params).id);
  const [t, locale, baseCurrency, expenses, reimbursements, totals] = await Promise.all([
    getTranslations(),
    getLocale(),
    getBaseCurrency(db),
    listExpenses(db, { candidateId: candidate.id }),
    listReimbursements(db, { candidateId: candidate.id }),
    expenseTotals(db, candidate.id),
  ]);
  const todayDate = today();
  const money = (minor: number, currency: Currency = baseCurrency) => formatMoney(minor, currency, locale);
  /** Original amount, with the base amount below it when they differ. */
  const amountCell = (r: { amountMinor: number; currency: Currency; baseAmountMinor: number }) => (
    <Td label={t('expenses.fields.amount')} className="text-right whitespace-nowrap">
      {money(r.amountMinor, r.currency)}
      {r.currency !== baseCurrency && <span className="text-muted block text-xs">{money(r.baseAmountMinor)}</span>}
    </Td>
  );
  const labelOf = (e: (typeof expenses)[number]) =>
    t('expenses.expenseLabel', {
      date: formatDate(e.date),
      category: t(`expenses.categories.${e.category}`),
      amount: money(e.amountMinor, e.currency),
    });
  const labels = new Map(expenses.map((e) => [e.id, labelOf(e)]));
  const reimbursable = expenses.filter((e) => e.reimbursableBy !== 'none').map((e) => ({ id: e.id, label: labelOf(e) }));
  const categories = Object.entries(totals.byCategory).sort((a, b) => b[1] - a[1]);

  return (
    <div className="flex flex-col gap-4">
      <Card
        title={t('expenses.title')}
        actions={
          <ExpenseFormButton candidateId={candidate.id} today={todayDate} defaultStage={candidate.stage} />
        }
      >
        {expenses.length === 0 ? (
          <EmptyState icon={<Wallet className="size-8" aria-hidden />} title={t('expenses.empty')} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t('expenses.fields.date')}</Th>
                <Th>{t('expenses.fields.category')}</Th>
                <Th>{t('expenses.fields.stage')}</Th>
                <Th className="text-right">{t('expenses.fields.amount')}</Th>
                <Th>{t('expenses.fields.reimbursableBy')}</Th>
                <Th>{t('expenses.fields.description')}</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {expenses.map((e) => (
                <tr key={e.id}>
                  <Td className="text-muted whitespace-nowrap">{formatDate(e.date)}</Td>
                  <Td label={t('expenses.fields.category')}>{t(`expenses.categories.${e.category}`)}</Td>
                  <Td label={t('expenses.fields.stage')} className="text-muted">{e.stage ? t(`stages.${e.stage}`) : t('expenses.noStage')}</Td>
                  {amountCell(e)}
                  <Td label={t('expenses.fields.reimbursableBy')} className="text-muted">{t(`expenses.reimbursableBy.${e.reimbursableBy}`)}</Td>
                  <Td label={t('expenses.fields.description')} className="text-muted">{e.description}</Td>
                  <Td actions>
                    <div className="flex items-start justify-end gap-1">
                      <ExpenseFormButton
                        candidateId={candidate.id}
                        today={todayDate}
                        defaultStage={candidate.stage}
                        expense={e}
                      />
                      <DeleteRecordButton kind="expense" id={e.id} />
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      {expenses.length > 0 && (
        <Card title={t('expenses.totals')}>
          <p className="text-lg font-semibold">
            {t('expenses.total')}: {money(totals.baseTotalMinor)}
          </p>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {categories.map(([category, minor]) => (
              <li key={category} className="flex justify-between gap-4">
                <span className="text-muted">{t(`expenses.categories.${category}`)}</span>
                <span>{money(minor)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card
        title={t('expenses.reimbursements.title')}
        actions={<ReimbursementFormButton candidateId={candidate.id} today={todayDate} expenses={reimbursable} />}
      >
        <dl className="mb-4 grid gap-4 sm:grid-cols-3">
          <div>
            <dt className="text-muted text-xs">{t('expenses.reimbursable')}</dt>
            <dd className="font-semibold">{money(totals.reimbursableBaseMinor)}</dd>
          </div>
          <div>
            <dt className="text-muted text-xs">{t('expenses.reimbursed')}</dt>
            <dd className="font-semibold">{money(totals.reimbursedBaseMinor)}</dd>
          </div>
          <div>
            <dt className="text-muted text-xs">{t('expenses.outstanding')}</dt>
            <dd className="text-warning font-semibold">{money(totals.outstandingBaseMinor)}</dd>
          </div>
        </dl>
        {reimbursements.length === 0 ? (
          <p className="text-muted text-sm">{t('expenses.reimbursements.empty')}</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t('expenses.fields.date')}</Th>
                <Th>{t('expenses.fields.payer')}</Th>
                <Th className="text-right">{t('expenses.fields.amount')}</Th>
                <Th>{t('expenses.fields.expense')}</Th>
                <Th>{t('expenses.fields.notes')}</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {reimbursements.map((r) => (
                <tr key={r.id}>
                  <Td className="text-muted whitespace-nowrap">{formatDate(r.date)}</Td>
                  <Td label={t('expenses.fields.payer')}>{t(`expenses.payers.${r.payer}`)}</Td>
                  {amountCell(r)}
                  <Td label={t('expenses.fields.expense')} className="text-muted">
                    {r.expenseId ? (labels.get(r.expenseId) ?? t('expenses.noExpense')) : t('expenses.noExpense')}
                  </Td>
                  <Td label={t('expenses.fields.notes')} className="text-muted">{r.notes}</Td>
                  <Td actions>
                    <div className="flex justify-end">
                      <DeleteRecordButton kind="reimbursement" id={r.id} />
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
