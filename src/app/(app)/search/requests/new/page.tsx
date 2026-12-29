import { ChevronLeft } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { searchAi } from '@/features/search/ai';
import { searchRoom } from '@/features/search/guard';
import { RequestEditor } from '@/features/search/RequestEditor';
import { listVacancyOptions } from '@/features/vacancies/service';

/** The AI is asked for the conditions from here, and its answer may take minutes. */
export const maxDuration = 300;

export async function generateMetadata() {
  await searchRoom();
  const t = await getTranslations('search');
  return { title: `${t('requests.new')} — ${t('title')}` };
}

export default async function NewSearchRequestPage() {
  const { db, user } = await searchRoom();
  const [t, vacancies] = await Promise.all([getTranslations('search.requests'), listVacancyOptions(db)]);

  return (
    <div className="max-w-4xl">
      <Link href="/search/requests" className="text-muted hover:text-fg mb-2 inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" aria-hidden />
        {t('back')}
      </Link>
      <h2 className="mb-4 text-lg font-semibold">{t('new')}</h2>
      <RequestEditor
        // Only what the choice shows goes to the browser: a vacancy also holds pay and commission.
        vacancies={vacancies.map(({ id, title, employerName }) => ({ id, title, employerName }))}
        aiReady={searchAi().configured}
        roomId={db.roomId}
        userId={user.id}
      />
    </div>
  );
}
