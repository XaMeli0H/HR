'use client';

import { Languages } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useTransition } from 'react';
import { LOCALE_COOKIE, LOCALES } from '@/i18n/config';
import { savePreference } from '@/lib/preferences';

const NAMES = { ru: 'Русский', ro: 'Română', en: 'English' } as const;

export function LocaleSwitcher() {
  const t = useTranslations('nav');
  const locale = useLocale();
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function choose(next: string) {
    savePreference(LOCALE_COOKIE, next);
    startTransition(() => router.refresh());
  }

  return (
    <label className="text-muted flex items-center gap-1 text-sm">
      <Languages className="size-4 max-sm:hidden" aria-hidden />
      <span className="sr-only">{t('language')}</span>
      <select
        value={locale}
        disabled={pending}
        onChange={(e) => choose(e.target.value)}
        className="text-fg rounded-md border bg-transparent px-1.5 py-1.5 max-sm:text-base sm:py-1"
      >
        {LOCALES.map((l) => (
          <option key={l} value={l} lang={l}>
            {NAMES[l]}
          </option>
        ))}
      </select>
    </label>
  );
}
