import { Wallet } from 'lucide-react';
import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { Card, EmptyState, PageHeader, Table, Td, Th } from '@/components/ui';
import { db } from '@/db';
import { ExpenseFilters } from '@/features/expenses/ExpenseFilters';
import { expenseFilterSchema } from '@/features/expenses/schema';
import { listExpenses } from '@/features/expenses/service';
import { getBaseCurrency } from '@/features/settings/service';
import { requireUser } from '@/lib/auth';
import { formatDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';

export async function generateMetadata() {
  const t = await getTranslations('expenses');
  return { title: t('title') };
}

export default async function ExpensesPage({ searchParams }: PageProps<'/expenses'>) {
  await requireUser();
  const filter = expenseFilterSchema.parse(await searchParams);
  const [t, locale, rows, baseCurrency] = await Promise.all([
    getTranslations(),
    getLocale(),
    listExpenses(db, filter),
    getBaseCurrency(db),
  ]);
  const total = rows.reduce((sum, r) => sum + r.baseAmountMinor, 0);
  const filtered = Object.values(filter).some(Boolean);

  return (
    <>
      <PageHeader
        title={t('expenses.title')}
        description={t('expenses.summary', { count: rows.length, total: formatMoney(total, baseCurrency, locale) })}
      />
      <ExpenseFilters filter={filter} />
      <Card>
        {rows.length === 0 ? (
          <EmptyState
            icon={<Wallet className="size-8" aria-hidden />}
            title={filtered ? t('expenses.emptyFiltered') : t('expenses.emptyAll')}
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t('expenses.fields.date')}</Th>
                <Th>{t('expenses.fields.candidate')}</Th>
                <Th>{t('expenses.fields.category')}</Th>
                <Th>{t('expenses.fields.stage')}</Th>
                <Th className="text-right">{t('expenses.fields.amount')}</Th>
                <Th>{t('expenses.fields.reimbursableBy')}</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id}>
                  <Td className="text-muted whitespace-nowrap">{formatDate(e.date)}</Td>
                  <Td className="font-medium">
                    <Link href={`/candidates/${e.candidateId}/expenses`} className="hover:text-accent">
                      {e.candidateName}
                    </Link>
                  </Td>
                  <Td>{t(`expenses.categories.${e.category}`)}</Td>
                  <Td className="text-muted">{e.stage ? t(`stages.${e.stage}`) : t('expenses.noStage')}</Td>
                  <Td className="text-right whitespace-nowrap">
                    {formatMoney(e.amountMinor, e.currency, locale)}
                    {e.currency !== baseCurrency && (
                      <span className="text-muted block text-xs">
                        {formatMoney(e.baseAmountMinor, baseCurrency, locale)}
                      </span>
                    )}
                  </Td>
                  <Td className="text-muted">{t(`expenses.reimbursableBy.${e.reimbursableBy}`)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
