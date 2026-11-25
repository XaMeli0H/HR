import { cookies } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';
import { APP_TIME_ZONE } from '@/lib/dates';
import { LOCALE_COOKIE, toLocale } from './config';
import { loadMessages } from './messages';

export default getRequestConfig(async () => {
  const locale = toLocale((await cookies()).get(LOCALE_COOKIE)?.value);
  return { locale, timeZone: APP_TIME_ZONE, messages: await loadMessages(locale) };
});
