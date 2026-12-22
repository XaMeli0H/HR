import { getTranslations } from 'next-intl/server';
import { appUrl, sendMail } from '@/lib/mail';
import type { LinkKind } from './invites';

/** What the person who invites sees: the link itself is the way out when the letter does not arrive. */
export type InviteResult = { email: string; link: string; sent: boolean };

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The letter with a password link, in the language of the page it is sent from. */
export async function sendLink(kind: LinkKind, to: { email: string; name: string }, token: string): Promise<InviteResult> {
  const t = await getTranslations('auth.mail');
  const link = `${appUrl()}/password?token=${token}`;
  const lines = [t('hello', { name: to.name }), t(`${kind}.text`), t('login', { login: to.email })];
  const note = t(`${kind}.note`);
  const sent = await sendMail({
    to: to.email,
    subject: t(`${kind}.subject`),
    text: [...lines, link, note].join('\n\n'),
    html: [
      ...lines.map((line) => `<p>${escapeHtml(line)}</p>`),
      `<p><a href="${link}">${escapeHtml(t(`${kind}.button`))}</a></p>`,
      `<p>${escapeHtml(note)}</p>`,
    ].join(''),
  });
  return { email: to.email, link, sent };
}
