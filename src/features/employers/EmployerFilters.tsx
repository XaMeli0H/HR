import { Search } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button, buttonClass, FilterToggle, Input, Select } from '@/components/ui';
import { EMPLOYER_SHOW, type EmployerShow } from './schema';
import { EMPLOYER_STATUSES, RECRUITMENT_DIRECTIONS, type EmployerStatus, type RecruitmentDirection } from '@/db/enums';

type EmployerFiltersProps = {
  q?: string;
  includeArchived: boolean;
  /** Archived employers hidden by the switch; shown as a link to `showAllHref`. */
  hidden?: number;
  showAllHref?: string;
  status?: EmployerStatus;
  userId?: number;
  direction?: RecruitmentDirection;
  show?: EmployerShow;
  users: { id: number; name: string }[];
};

/** Search and the "show archived" switch as a plain GET form: the state lives in the URL. */
export function EmployerFilters({
  q,
  includeArchived,
  hidden = 0,
  showAllHref,
  status,
  userId,
  direction,
  show,
  users,
}: EmployerFiltersProps) {
  const t = useTranslations('employers.filters');
  const te = useTranslations('employers');
  const td = useTranslations('common.directions');
  const active = [includeArchived, status, userId, direction, show].filter(Boolean).length;
  return (
    <form method="get" action="/employers" className="mb-4 flex flex-wrap items-center gap-2">
      <Input
        type="search"
        name="q"
        defaultValue={q ?? ''}
        placeholder={t('qPlaceholder')}
        aria-label={t('q')}
        className="min-w-0 flex-1 sm:w-64 sm:flex-none"
      />
      <FilterToggle activeCount={active}>
        <Select name="status" defaultValue={status ?? ''} aria-label={te('fields.status')} className="w-auto">
          <option value="">{t('anyStatus')}</option>
          {EMPLOYER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {te(`statuses.${s}`)}
            </option>
          ))}
        </Select>
        <Select name="userId" defaultValue={userId ?? ''} aria-label={te('fields.salesUserId')} className="w-auto">
          <option value="">{t('anyManager')}</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </Select>
        <Select name="direction" defaultValue={direction ?? ''} aria-label={t('direction')} className="w-auto">
          <option value="">{t('anyDirection')}</option>
          {RECRUITMENT_DIRECTIONS.map((d) => (
            <option key={d} value={d}>
              {td(d)}
            </option>
          ))}
        </Select>
        <Select name="show" defaultValue={show ?? ''} aria-label={t('show')} className="w-auto">
          <option value="">{t('showAll')}</option>
          {EMPLOYER_SHOW.map((s) => (
            <option key={s} value={s}>
              {t(`shows.${s}`)}
            </option>
          ))}
        </Select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="archived" value="1" defaultChecked={includeArchived} className="accent-accent size-4" />
          {t('includeArchived')}
        </label>
        <Button type="submit" variant="secondary">
          <Search className="size-4" aria-hidden />
          {t('apply')}
        </Button>
        {(q || active > 0) && (
          <Link href="/employers" className={buttonClass('ghost')}>
            {t('reset')}
          </Link>
        )}
      </FilterToggle>
      {hidden > 0 && showAllHref && (
        <Link href={showAllHref} className="text-muted hover:text-fg text-sm underline-offset-2 hover:underline">
          {t('hiddenArchived', { count: hidden })}
        </Link>
      )}
    </form>
  );
}
