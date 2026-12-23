import { useLocale, useTranslations } from 'next-intl';
import type { ComponentProps } from 'react';
import { Select } from '@/components/ui';
import { countryName } from './countries';
import { MAIN_COUNTRIES, OTHER } from './profile';

type CountrySelectProps = Omit<ComponentProps<'select'>, 'children'> & {
  /** Label of the empty first option ("choose" in forms, "any" in filters). */
  emptyLabel: string;
};

/** The main countries and «another country». */
export function CountrySelect({ emptyLabel, ...props }: CountrySelectProps) {
  const t = useTranslations('candidates.country');
  const locale = useLocale();
  return (
    <Select {...props}>
      <option value="">{emptyLabel}</option>
      {MAIN_COUNTRIES.map((code) => (
        <option key={code} value={code}>
          {countryName(code, locale)}
        </option>
      ))}
      <option value={OTHER}>{t('other')}</option>
    </Select>
  );
}
