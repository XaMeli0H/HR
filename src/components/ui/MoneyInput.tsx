import { CURRENCIES, minorToInput, type Currency } from '@/lib/money';
import { Input } from './Input';
import { Select } from './Select';

type MoneyInputProps = {
  id?: string;
  /** Form field for the amount text; parse it on the server with parseMoney. */
  name: string;
  /** Form field for the currency code. */
  currencyName: string;
  defaultMinor?: number | null;
  defaultCurrency?: Currency;
  invalid?: boolean;
  required?: boolean;
};

/** Amount typed as text ("1 234,50") plus a currency select. */
export function MoneyInput({
  id,
  name,
  currencyName,
  defaultMinor,
  defaultCurrency = 'MDL',
  invalid,
  required,
}: MoneyInputProps) {
  return (
    <div className="flex gap-2">
      <Input
        id={id}
        name={name}
        inputMode="decimal"
        autoComplete="off"
        defaultValue={defaultMinor == null ? '' : minorToInput(defaultMinor)}
        aria-invalid={invalid || undefined}
        required={required}
        className="flex-1"
      />
      <Select name={currencyName} defaultValue={defaultCurrency} className="w-24">
        {CURRENCIES.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </Select>
    </div>
  );
}
