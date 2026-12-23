import { getTranslations } from 'next-intl/server';
import { roomDb } from '@/lib/room';
import { CandidateForm } from '@/features/candidates/CandidateForm';
import { loadCandidate } from '@/features/candidates/load';
import { pickPeople } from '@/features/settings/people';
import { listRoomPeople } from '@/features/settings/service';
import { requireUser } from '@/lib/auth';

export default async function EditCandidatePage({ params }: PageProps<'/candidates/[id]/edit'>) {
  const db = await roomDb();
  await requireUser();
  const [candidate, t, users] = await Promise.all([
    loadCandidate((await params).id),
    getTranslations('candidates'),
    listRoomPeople(db),
  ]);
  return (
    <>
      <h2 className="mb-4 text-lg font-semibold">{t('editTitle')}</h2>
      <CandidateForm candidate={candidate} users={pickPeople(users, 'isRecruiter', [candidate.responsibleUserId, candidate.attractedByUserId])} />
    </>
  );
}
