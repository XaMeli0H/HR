'use client';

import { ChevronDown } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Input } from '@/components/ui';
import { countryOptions } from './countries';
import { DIAL_CODES, splitPhone } from './dialCodes';

/** Most countries the picker shows for a search; type more to narrow it. */
const SEARCH_LIMIT = 8;

type PhoneInputProps = {
  id: string;
  name: string;
  defaultValue: string;
  /** The candidate's country (ISO): its code is suggested until one is picked by hand. */
  country: string;
  invalid?: boolean;
};

/**
 * Phone field with a compact country-code button in front. The button opens a small
 * panel: frequent countries at once, any other country by typing its name or code.
 * The form gets one value, `+code number` (or the number as typed, without a code).
 */
export function PhoneInput({ id, name, defaultValue, country, invalid }: PhoneInputProps) {
  const t = useTranslations('candidates.phoneCode');
  const locale = useLocale();
  const initial = useMemo(() => splitPhone(defaultValue), [defaultValue]);
  const [picked, setPicked] = useState<string | null>(initial.code || (defaultValue ? '' : null));
  const [local, setLocal] = useState(initial.local);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const box = useRef<HTMLDivElement>(null);

  // Until a code is picked by hand (or the saved number has one), follow the candidate's country.
  const code = picked ?? DIAL_CODES[country] ?? '';

  const { frequent, all } = useMemo(() => {
    const { frequent, other } = countryOptions(locale);
    const withCode = (list: typeof other) =>
      list.filter((c) => DIAL_CODES[c.code]).map((c) => ({ ...c, dial: DIAL_CODES[c.code] }));
    const top = withCode(frequent);
    const own = country && !top.some((c) => c.code === country) ? withCode(other).filter((c) => c.code === country) : [];
    return { frequent: [...own, ...top], all: withCode([...frequent, ...other]) };
  }, [locale, country]);

  const shown = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return frequent;
    const digits = q.replace(/^\+|^00/, '');
    return all
      .filter((c) =>
        /^\d+$/.test(digits) ? c.dial.startsWith(digits) : c.name.toLocaleLowerCase().includes(q) || c.code.toLowerCase() === q,
      )
      .slice(0, SEARCH_LIMIT);
  }, [query, frequent, all]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  function choose(dial: string) {
    setPicked(dial);
    setOpen(false);
    setQuery('');
  }

  // A number typed with its own `+`/`00` keeps it; otherwise the picked code goes in front (trunk 0 dropped, except Italy).
  const typed = local.trim();
  const value = !typed || !code || /^(\+|00)/.test(typed) ? typed : `+${code} ${code === '39' ? typed : typed.replace(/^0/, '')}`;

  return (
    <div ref={box} className="relative flex gap-1.5">
      <input type="hidden" name={name} value={value} />
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={t('choose')}
        title={t('choose')}
        className="bg-bg text-fg hover:border-accent flex h-10 shrink-0 items-center gap-1 rounded-md border px-2 text-base tabular-nums sm:h-9 sm:text-sm"
      >
        {code ? `+${code}` : t('none')}
        <ChevronDown className="text-muted size-3.5" aria-hidden />
      </button>
      <Input
        id={id}
        type="tel"
        value={local}
        onChange={(e) => setLocal(e.target.value)}
        aria-invalid={invalid ? true : undefined}
      />
      {open && (
        <div className="bg-bg absolute top-full left-0 z-20 mt-1 w-72 rounded-md border p-2 shadow-lg">
          <Input
            type="search"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setOpen(false);
              if (e.key !== 'Enter') return;
              // Enter must not submit the form; it picks the first match.
              e.preventDefault();
              if (shown[0]) choose(shown[0].dial);
            }}
            placeholder={t('search')}
            aria-label={t('search')}
          />
          <ul className="mt-1 max-h-56 overflow-y-auto text-sm">
            {shown.map((c) => (
              <li key={c.code}>
                <button
                  type="button"
                  onClick={() => choose(c.dial)}
                  className="hover:bg-muted/10 flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left"
                >
                  <span className="truncate">{c.name}</span>
                  <span className="text-muted tabular-nums">+{c.dial}</span>
                </button>
              </li>
            ))}
            {shown.length === 0 && <li className="text-muted px-2 py-1.5">{t('noMatches')}</li>}
          </ul>
          {!query && <p className="text-muted mt-1 px-2 text-xs">{t('hint')}</p>}
          {code && (
            <button type="button" onClick={() => choose('')} className="text-muted mt-1 px-2 text-xs hover:underline">
              {t('clear')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
