'use client';

import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Input } from './Input';
import { Select } from './Select';

/** Most options a picker renders at once; type to narrow the rest. */
export const PICKER_LIMIT = 200;

type SearchSelectProps = {
  id: string;
  name: string;
  options: { id: number; name: string }[];
  /** Label of the "nothing chosen" option (value ''). */
  emptyLabel: string;
  limit?: number;
};

/**
 * A select that never renders more than `limit` options: a search box above it
 * narrows the list by name (any alphabet, case-insensitive). The chosen option
 * stays in the list while searching. Enter in the search box never submits the
 * form: it picks the only remaining match, if there is exactly one. Small lists
 * show no search box.
 */
export function SearchSelect({ id, name, options, emptyLabel, limit = PICKER_LIMIT }: SearchSelectProps) {
  const t = useTranslations('common.picker');
  const [query, setQuery] = useState('');
  const [value, setValue] = useState('');
  const searchable = options.length > limit;

  const { shown, matching, only } = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    const found = q ? options.filter((o) => o.name.toLocaleLowerCase().includes(q)) : options;
    const first = found.slice(0, limit);
    const chosen = options.find((o) => String(o.id) === value);
    if (chosen && !first.includes(chosen)) first.unshift(chosen);
    return { shown: first, matching: found.length, only: found.length === 1 ? found[0] : undefined };
  }, [options, query, value, limit]);

  return (
    <div className="flex flex-col gap-1.5">
      {searchable && (
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // Enter must not submit the surrounding form; it picks the match when exactly one is left.
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (only) setValue(String(only.id));
          }}
          placeholder={t('searchHint')}
          aria-label={t('searchHint')}
          aria-controls={id}
        />
      )}
      <Select id={id} name={name} value={value} onChange={(e) => setValue(e.target.value)}>
        <option value="">{emptyLabel}</option>
        {shown.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </Select>
      {searchable && matching > limit && (
        <p className="text-muted text-xs">{t('tooMany', { shown: limit, count: matching })}</p>
      )}
      {searchable && matching === 0 && <p className="text-muted text-xs">{t('noMatches')}</p>}
    </div>
  );
}
