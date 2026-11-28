import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import { roomName } from '@/lib/hosting';
import { getPreferences } from '@/lib/preferences-server';
import './globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('common');
  // With several installations open side by side, the tab says which one it is.
  const room = roomName();
  const name = room ? `${t('appName')} (${room})` : t('appName');
  return { title: { default: name, template: `%s · ${name}` } };
}

/** Language, theme and scale come from cookies, so the first paint is already right. */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  const { theme, scale } = await getPreferences();
  return (
    <html lang={locale} data-theme={theme} style={{ fontSize: `${scale}%` }}>
      <body>
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
