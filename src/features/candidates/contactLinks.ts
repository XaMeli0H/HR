import { DIAL_CODES } from './dialCodes';

export type ContactLinks = { call?: string; whatsapp?: string; telegram?: string };

const USERNAME = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;
/** Messenger names people type into the field; never a Telegram username. */
const APP_NAMES = new Set(['whatsapp', 'viber', 'telegram', 'signal', 'skype', 'imessage', 'facetime']);

/** Digits of a phone number, or null when there are too few to be a phone. */
function phoneDigits(phone: string | null | undefined): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= 6 ? digits : null;
}

function telegramName(messenger: string | null | undefined): string | null {
  const text = (messenger ?? '').trim();
  if (!text) return null;
  const link = /(?:https?:\/\/)?(?:www\.)?t\.me\/@?([A-Za-z0-9_]+)/i.exec(text);
  const name = link ? link[1] : text.replace(/^@/, '');
  return USERNAME.test(name) && !APP_NAMES.has(name.toLowerCase()) ? name : null;
}

/**
 * International digits of a phone: as typed after `+` / `00`, otherwise the candidate's
 * country code in front of the local number (one leading trunk `0` dropped). A number
 * that already begins with that country code and is longer than a local one is kept.
 * Null when the country code is unknown.
 */
function internationalDigits(phone: string | null | undefined, country: string | null | undefined): string | null {
  const raw = phoneDigits(phone);
  if (!raw) return null;
  if (/^\s*(\+|00)/.test(phone ?? '')) return raw.replace(/^00/, '');
  const code = country ? DIAL_CODES[country.toUpperCase()] : undefined;
  if (!code) return null;
  if (raw.startsWith(code) && raw.length > 10) return raw;
  return code + raw.replace(/^0/, '');
}

/** Quick contact links built from the free-text phone and messenger fields and the candidate's country. */
export function contactLinks(
  phone: string | null | undefined,
  messenger: string | null | undefined,
  country?: string | null,
): ContactLinks {
  const links: ContactLinks = {};
  // With a known country code every link uses the full international number;
  // otherwise a local number is dialled as typed and gets no messenger link.
  const intl = internationalDigits(phone, country);
  const raw = phoneDigits(phone);
  if (intl) links.call = `tel:+${intl}`;
  else if (raw) links.call = `tel:${raw}`;
  if (intl) links.whatsapp = `https://wa.me/${intl}`;
  const name = telegramName(messenger);
  if (name) links.telegram = `https://t.me/${name}`;
  else if (intl) links.telegram = `https://t.me/+${intl}`;
  return links;
}
