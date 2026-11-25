import { getFormatter, getTranslations } from 'next-intl/server';
import { Card, PageHeader, Table, Td, Th } from '@/components/ui';
import { db } from '@/db';
import { AddUserButton } from '@/features/settings/AddUserButton';
import { BaseCurrencyForm } from '@/features/settings/BaseCurrencyForm';
import { RateForm } from '@/features/settings/RateForm';
import { getBaseCurrency, getRates, listUsers } from '@/features/settings/service';
import { requireUser } from '@/lib/auth';
import { CURRENCIES } from '@/lib/money';

export async function generateMetadata() {
  const t = await getTranslations('settings');
  return { title: t('title') };
}

export default async function SettingsPage() {
  await requireUser();
  const [t, format, users, base, rates] = await Promise.all([
    getTranslations('settings'),
    getFormatter(),
    listUsers(db),
    getBaseCurrency(db),
    getRates(db),
  ]);

  return (
    <>
      <PageHeader title={t('title')} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={t('users.title')} actions={<AddUserButton />}>
          <Table>
            <thead>
              <tr>
                <Th>{t('users.name')}</Th>
                <Th>{t('users.login')}</Th>
                <Th>{t('users.createdAt')}</Th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id}>
                  <Td className="font-medium">{user.name}</Td>
                  <Td className="text-muted">{user.login}</Td>
                  <Td className="text-muted">{format.dateTime(user.createdAt, { dateStyle: 'medium' })}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
        <Card title={t('currency.title')}>
          <div className="flex flex-col gap-6">
            <BaseCurrencyForm key={base} base={base} />
            <div className="flex flex-col gap-3">
              <h3 className="text-sm font-semibold">{t('currency.rates')}</h3>
              {CURRENCIES.filter((c) => c !== base).map((c) => (
                <RateForm key={`${base}-${c}`} currency={c} base={base} rateMicro={rates[c]} />
              ))}
            </div>
          </div>
        </Card>
      </div>
    </>
  );
}
