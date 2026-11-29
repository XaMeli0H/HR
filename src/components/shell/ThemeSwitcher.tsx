'use client';

import { Monitor, Moon, Sun } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { cn } from '@/lib/cn';
import { THEME_COOKIE, THEMES, savePreference, type Theme } from '@/lib/preferences';

const ICONS = { light: Sun, dark: Moon, system: Monitor } as const;

export function ThemeSwitcher({ initial }: { initial: Theme }) {
  const t = useTranslations('nav.theme');
  const [theme, setTheme] = useState(initial);

  function choose(next: Theme) {
    setTheme(next);
    savePreference(THEME_COOKIE, next);
    document.documentElement.setAttribute('data-theme', next);
  }

  return (
    <div role="radiogroup" aria-label={t('label')} className="flex rounded-md border p-0.5">
      {THEMES.map((value) => {
        const Icon = ICONS[value];
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={theme === value}
            title={t(value)}
            aria-label={t(value)}
            onClick={() => choose(value)}
            className={cn(
              'rounded p-2 sm:p-1.5',
              theme === value ? 'bg-surface-hover text-fg' : 'text-muted hover:text-fg',
            )}
          >
            <Icon className="size-4" aria-hidden />
          </button>
        );
      })}
    </div>
  );
}
