import { getTranslations } from 'next-intl/server';
import { Badge, Card, PageHeader, Table, Td, Th } from '@/components/ui';
import { roomDb } from '@/lib/room';
import { AddUserButton } from '@/features/settings/AddUserButton';
import { BackupCard } from '@/features/settings/BackupCard';
import { getBackupOverview } from '@/features/settings/backup-status';
import { BaseCurrencyForm } from '@/features/settings/BaseCurrencyForm';
import { StaleDaysForm } from '@/features/settings/StaleDaysForm';
import { RateForm } from '@/features/settings/RateForm';
import { UserDuties } from '@/features/settings/UserDuties';
import { canManageStaff } from '@/features/settings/invites';
import { OwnerToggle } from '@/features/settings/OwnerToggle';
import { UserRowActions } from '@/features/settings/UserRowActions';
import { getBaseCurrency, getRates, getStaleDays, listUsers } from '@/features/settings/service';
import { requireUser } from '@/lib/auth';
import { formatDay } from '@/lib/dates';
import { CURRENCIES } from '@/lib/money';

export async function generateMetadata() {
  const t = await getTranslations('settings');
  return { title: t('title') };
}

export default async function SettingsPage() {
  const db = await roomDb();
  const me = await requireUser();
  const [t, users, base, rates, staleDays, backup, canManage] = await Promise.all([
    getTranslations('settings'),
    listUsers(db),
    getBaseCurrency(db),
    getRates(db),
    getStaleDays(db),
    // A copy holds every room: only a host sees its state.
    me.isHost ? getBackupOverview(process.env) : null,
    canManageStaff(db, me),
  ]);

  return (
    <>
      <PageHeader title={t('title')} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={t('users.title')} actions={canManage && <AddUserButton />}>
          <Table>
            <thead>
              <tr>
                <Th>{t('users.name')}</Th>
                <Th>{t('users.login')}</Th>
                <Th>{t('users.duties')}</Th>
                <Th>{t('users.createdAt')}</Th>
                <Th>{t('users.status')}</Th>
                <Th className="text-right">{t('users.actions')}</Th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id}>
                  <Td className={user.disabledAt === null ? 'font-medium' : 'text-muted font-medium'}>{user.name}</Td>
                  <Td label={t('users.login')} className="text-muted">{user.login}</Td>
                  <Td label={t('users.duties')}>
                    <UserDuties id={user.id} name={user.name} duties={{ isSales: user.isSales, isRecruiter: user.isRecruiter }} readOnly={!canManage} />
                    {me.isHost ? (
                      <OwnerToggle id={user.id} name={user.name} isOwner={user.isOwner} />
                    ) : (
                      user.isOwner && <Badge>{t('users.isOwner')}</Badge>
                    )}
                  </Td>
                  <Td label={t('users.createdAt')} className="text-muted">{formatDay(user.createdAt)}</Td>
                  <Td label={t('users.status')}>
                    {user.disabledAt === null && user.invited ? (
                      <Badge>{t('users.invited')}</Badge>
                    ) : user.disabledAt === null ? (
                      <Badge tone="success">{t('users.active')}</Badge>
                    ) : (
                      <Badge>{t('users.deactivated')}</Badge>
                    )}
                  </Td>
                  <Td actions>
                    <UserRowActions
                      id={user.id}
                      name={user.name}
                      disabled={user.disabledAt !== null}
                      isSelf={user.id === me.id}
                      invited={user.invited}
                      canManage={canManage}
                    />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <p className="text-muted mt-3 text-xs">{t('users.dutiesHint')}</p>
          <p className="text-muted mt-2 text-xs">{t('users.ownerHint')}</p>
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
        <Card title={t('candidates.title')}>
          <StaleDaysForm key={staleDays} days={staleDays} />
        </Card>
        {backup && <BackupCard overview={backup} />}
      </div>
    </>
  );
}
