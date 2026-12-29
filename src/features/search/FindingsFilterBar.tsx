'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { Field, Select } from '@/components/ui';
import { cn } from '@/lib/cn';
import { filteredHref, FINDINGS_VERDICTS, findingsHref, type FindingsQuery } from './findingsView';

type BarProps = { query: FindingsQuery; requests: { id: number; name: string }[] };

/** The fields start from the address: when a link or the back button changes it, they start again from the new one. */
export function FindingsFilterBar(props: BarProps) {
  return <FilterForm key={findingsHref(props.query)} {...props} />;
}

/** The request and the verdict of the findings: a choice goes straight into the address, back to the start of the list. */
function FilterForm({ query, requests }: BarProps) {
  const t = useTranslations('search');
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <form
      onChange={(e) => {
        const href = filteredHref(query.show, new FormData(e.currentTarget));
        startTransition(() => router.replace(href, { scroll: false }));
      }}
      className={cn('mb-4 flex flex-wrap items-end gap-3 transition-opacity', pending && 'opacity-60')}
      aria-busy={pending}
    >
      <Field label={t('findings.request')} htmlFor="sf-request" className="w-full sm:w-64">
        <Select id="sf-request" name="request" defaultValue={query.requestId ?? ''}>
          <option value="">{t('findings.allRequests')}</option>
          {requests.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('findings.verdict')} htmlFor="sf-verdict" className="w-full sm:w-48">
        <Select id="sf-verdict" name="verdict" defaultValue={query.verdict ?? ''}>
          <option value="">{t('findings.allVerdicts')}</option>
          {FINDINGS_VERDICTS.map((v) => (
            <option key={v} value={v}>
              {t(`words.verdicts.${v}`)}
            </option>
          ))}
        </Select>
      </Field>
    </form>
  );
}
