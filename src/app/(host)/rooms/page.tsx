import { DoorOpen, Gauge } from 'lucide-react';
import Link from 'next/link';
import { after } from 'next/server';
import { getLocale, getNow, getTranslations } from 'next-intl/server';
import { Badge, buttonClass, Card, EmptyState, PageHeader, Table, Td, Th } from '@/components/ui';
import { db } from '@/db';
import { AddHostButton } from '@/features/rooms/AddHostButton';
import { CreateRoomButton } from '@/features/rooms/CreateRoomButton';
import { HostPasswordButton } from '@/features/rooms/HostPasswordButton';
import { RoomRowActions } from '@/features/rooms/RoomRowActions';
import { listHosts, listRooms } from '@/features/rooms/service';
import { cleanupIfDue } from '@/features/search/cleanup';
import { MICRO_PER_USD } from '@/features/search/const';
import { SEARCH_OFF, searchOfRooms } from '@/features/search/host';
import { formatUsd, limitState } from '@/features/search/money';
import { SearchRoomCell } from '@/features/search/SearchRoomCell';
import { utcMonth } from '@/features/search/time';
import { formatDay } from '@/lib/dates';
import { requireHost } from '@/lib/room';

export async function generateMetadata() {
  const t = await getTranslations('rooms');
  return { title: t('title') };
}

/** The host's start page: the rooms, and the way into each. */
export default async function RoomsPage() {
  await requireHost();
  const now = (await getNow()).getTime();
  after(() => cleanupIfDue(db, now));
  const [t, tSpeed, tSearch, locale, rooms, hosts, searches] = await Promise.all([
    getTranslations('rooms'),
    getTranslations('speed'),
    getTranslations('search'),
    getLocale(),
    listRooms(db),
    listHosts(db),
    searchOfRooms(db, utcMonth(now)),
  ]);

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <>
            <Link href="/speed" className={buttonClass('secondary', 'sm')}>
              <Gauge className="size-4" aria-hidden />
              {tSpeed('open')}
            </Link>
            <HostPasswordButton />
          </>
        }
      />
      <Card title={t('list')} actions={<CreateRoomButton />}>
        {rooms.length === 0 ? (
          <EmptyState icon={<DoorOpen className="size-8" aria-hidden />} title={t('empty')} description={t('emptyHint')} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t('name')}</Th>
                <Th>{t('candidates')}</Th>
                <Th>{t('employees')}</Th>
                <Th>{tSearch('title')}</Th>
                <Th>{t('createdAt')}</Th>
                <Th className="text-right">{t('actions')}</Th>
              </tr>
            </thead>
            <tbody>
              {rooms.map((room) => {
                const search = searches.get(room.id) ?? SEARCH_OFF;
                return (
                  <tr key={room.id}>
                    <Td>
                      <span className="flex flex-wrap items-center gap-2 font-medium">
                        {room.name}
                        {room.demo === 'done' && <Badge>{t('demoBadge')}</Badge>}
                        {room.demo === 'started' && <Badge tone="danger">{t('demoBroken')}</Badge>}
                      </span>
                    </Td>
                    <Td label={t('candidates')}>{room.candidates}</Td>
                    <Td label={t('employees')}>{room.employees}</Td>
                    <Td label={tSearch('title')}>
                      <SearchRoomCell
                        id={room.id}
                        name={room.name}
                        enabled={search.enabled}
                        monthlyLimitUsd={search.monthlyLimitUsd}
                        spent={formatUsd(search.spentMicroUsd, locale)}
                        limit={formatUsd((search.monthlyLimitUsd ?? 0) * MICRO_PER_USD, locale)}
                        state={limitState(search.spentMicroUsd, search.monthlyLimitUsd)}
                        collected={search.collected}
                      />
                    </Td>
                    <Td label={t('createdAt')}>{formatDay(room.createdAt)}</Td>
                    <Td actions>
                      <RoomRowActions
                        id={room.id}
                        name={room.name}
                        canLoadDemo={room.demo === null && room.candidates === 0}
                        canLoadHousing={room.candidates >= 6 && room.housingLocations === 0}
                      />
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
        <p className="text-muted mt-4 text-sm">{t('staffHint')}</p>
      </Card>
      <Card className="mt-6" title={t('hosts.title')} actions={<AddHostButton />}>
        <Table stack={false}>
          <thead>
            <tr>
              <Th>{t('name')}</Th>
              <Th>{t('hosts.login')}</Th>
            </tr>
          </thead>
          <tbody>
            {hosts.map((host) => (
              <tr key={host.id}>
                <Td className="font-medium">{host.name}</Td>
                <Td className="text-muted">{host.login}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
        <p className="text-muted mt-4 text-sm">{t('hosts.hint')}</p>
      </Card>
    </>
  );
}
