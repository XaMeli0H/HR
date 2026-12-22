import { getLocale, getTranslations } from 'next-intl/server';
import { toLocale } from '@/i18n/config';
import { appUrl, sendMail } from '@/lib/mail';
import type { LinkKind } from './invites';
import { letterHtml, letterText } from './letter';

/** What the person who invites learns. The link itself goes only to the mailbox it was made for. */
export type InviteResult = { email: string; sent: boolean };

/**
 * The letter with a password link, in the language the program is set to for whoever sends it.
 * The link carries the language too, so the page it opens speaks the same one.
 */
export async function sendLink(kind: LinkKind, to: { email: string; name: string }, token: string): Promise<InviteResult> {
  const locale = toLocale(await getLocale());
  const [t, common] = await Promise.all([
    getTranslations({ locale, namespace: 'auth.mail' }),
    getTranslations({ locale, namespace: 'common' }),
  ]);
  const link = `${appUrl()}/password?token=${token}&lang=${locale}`;
  const subject = t(`${kind}.subject`);
  const letter = {
    locale,
    appName: common('appName'),
    title: subject,
    hello: t('hello', { name: to.name }),
    text: t(`${kind}.text`),
    loginLabel: t('loginLabel'),
    login: to.email,
    button: t(`${kind}.button`),
    link,
    linkHint: t('link'),
    note: t(`${kind}.note`),
    auto: t('auto'),
  };
  const sent = await sendMail({ to: to.email, subject, text: letterText(letter), html: letterHtml(letter) });
  return { email: to.email, sent };
}
