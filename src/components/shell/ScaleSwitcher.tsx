'use client';

import { ZoomIn } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { SCALE_COOKIE, SCALES, savePreference, toScale, type Scale } from '@/lib/preferences';

/** Changes the root font size; the whole interface is sized in rem. */
export function ScaleSwitcher({ initial }: { initial: Scale }) {
  const t = useTranslations('nav');
  const [scale, setScale] = useState(initial);

  function choose(value: string) {
    const next = toScale(value);
    setScale(next);
    savePreference(SCALE_COOKIE, String(next));
    document.documentElement.style.setProperty('font-size', `${next}%`);
  }

  return (
    <label className="text-muted flex items-center gap-1 text-sm">
      <ZoomIn className="size-4" aria-hidden />
      <span className="sr-only">{t('scale')}</span>
      <select
        value={scale}
        onChange={(e) => choose(e.target.value)}
        className="text-fg rounded-md border bg-transparent px-1.5 py-1.5 max-sm:text-base sm:py-1"
      >
        {SCALES.map((s) => (
          <option key={s} value={s}>
            {s}%
          </option>
        ))}
      </select>
    </label>
  );
}
