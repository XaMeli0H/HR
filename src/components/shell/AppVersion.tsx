import { getTranslations } from 'next-intl/server';
import { cn } from '@/lib/cn';
import { deployedVersion } from '@/lib/version';

/**
 * Which build this is, in small print at the bottom of the screen. On the hosted site it is
 * the short commit number (`data-version` carries it too, whatever the language): after a
 * release it must match the commit that was sent. Anywhere else it says there is no number.
 * `short`: the number alone, for a narrow place; nothing when there is none.
 */
export async function AppVersion({ short = false, className }: { short?: boolean; className?: string }) {
  const t = await getTranslations('common');
  const version = deployedVersion();
  if (short) {
    return (
      version && (
        <p className={cn('text-muted text-[0.625rem]', className)} title={t('version', { version })} data-version={version}>
          {version}
        </p>
      )
    );
  }
  return (
    <p className={cn('text-muted text-xs', className)} data-version={version ?? undefined}>
      {version ? t('version', { version }) : t('versionUnknown')}
    </p>
  );
}
