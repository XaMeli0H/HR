import { DoorOpen } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from '@/components/ui';
import { db } from '@/db';
import { CreateRoomButton } from '@/features/rooms/CreateRoomButton';
import { HostPasswordButton } from '@/features/rooms/HostPasswordButton';
import { RoomRowActions } from '@/features/rooms/RoomRowActions';
import { listRooms } from '@/features/rooms/service';
import { formatDay } from '@/lib/dates';
import { requireHost } from '@/lib/room';

export async function generateMetadata() {
  const t = await getTranslations('rooms');
  return { title: t('title') };
}

/** The host's start page: the rooms, and the way into each. */
export default async function RoomsPage() {
  await requireHost();
  const [t, rooms] = await Promise.all([getTranslations('rooms'), listRooms(db)]);

  return (
    <>
      <PageHeader title={t('title')} description={t('description')} actions={<HostPasswordButton />} />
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
                <Th>{t('createdAt')}</Th>
                <Th className="text-right">{t('actions')}</Th>
              </tr>
            </thead>
            <tbody>
              {rooms.map((room) => (
                <tr key={room.id}>
                  <Td>
                    <span className="flex flex-wrap items-center gap-2 font-medium">
                      {room.name}
                      {room.demo === 'done' && <Badge>{t('demoBadge')}</Badge>}
                      {room.demo === 'started' && <Badge tone="danger">{t('demoBroken')}</Badge>}
                    </span>
                  </Td>
                  <Td>{room.candidates}</Td>
                  <Td>{room.employees}</Td>
                  <Td>{formatDay(room.createdAt)}</Td>
                  <Td actions>
                    <RoomRowActions
                      id={room.id}
                      name={room.name}
                      canLoadDemo={room.demo === null && room.candidates === 0}
                    />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        <p className="text-muted mt-4 text-sm">{t('staffHint')}</p>
      </Card>
    </>
  );
}
