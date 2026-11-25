import { useLocale, useTranslations } from 'next-intl';
import type { ComponentProps } from 'react';
import { Select } from '@/components/ui';
import { countryOptions } from './countries';

type CountrySelectProps = Omit<ComponentProps<'select'>, 'children'> & {
  /** Label of the empty first option ("choose" in forms, "any" in filters). */
  emptyLabel: string;
};

/** Country select: frequent source countries first, then every other ISO country. */
export function CountrySelect({ emptyLabel, ...props }: CountrySelectProps) {
  const t = useTranslations('candidates.country');
  const { frequent, other } = countryOptions(useLocale());
  return (
    <Select {...props}>
      <option value="">{emptyLabel}</option>
      <optgroup label={t('frequent')}>
        {frequent.map((c) => (
          <option key={c.code} value={c.code}>
            {c.name}
          </option>
        ))}
      </optgroup>
      <optgroup label={t('all')}>
        {other.map((c) => (
          <option key={c.code} value={c.code}>
            {c.name}
          </option>
        ))}
      </optgroup>
    </Select>
  );
}
