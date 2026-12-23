'use client';

import { useState } from 'react';
import { cn } from '@/lib/cn';

type CheckboxGroupProps = {
  id: string;
  /** The form gets one value under this name: the ticked values joined with commas. */
  name: string;
  options: { value: string; label: string }[];
  defaultValue?: string[];
  /** Accessible name of the group. */
  label: string;
  invalid?: boolean;
};

/** Several choices at once, as a wrapping row of checkboxes. */
export function CheckboxGroup({ id, name, options, defaultValue = [], label, invalid }: CheckboxGroupProps) {
  const [picked, setPicked] = useState(defaultValue);
  return (
    <div
      id={id}
      role="group"
      aria-label={label}
      className={cn('flex min-h-9 flex-wrap items-center gap-x-4 gap-y-2 rounded-md border px-3 py-1.5', invalid && 'border-danger')}
    >
      <input type="hidden" name={name} value={picked.join(',')} />
      {options.map((o) => (
        <label key={o.value} className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={picked.includes(o.value)}
            onChange={(e) => setPicked((now) => (e.target.checked ? [...now, o.value] : now.filter((v) => v !== o.value)))}
            className="accent-accent size-4"
          />
          {o.label}
        </label>
      ))}
    </div>
  );
}
