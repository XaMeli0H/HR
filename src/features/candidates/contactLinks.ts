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

/** Quick contact links built from the free-text phone and messenger fields. */
export function contactLinks(phone: string | null | undefined, messenger: string | null | undefined): ContactLinks {
  const links: ContactLinks = {};
  const raw = phoneDigits(phone);
  // "00" in front is the same as "+"; WhatsApp and Telegram links take the bare international digits.
  const digits = raw?.replace(/^00/, '') ?? null;
  if (digits) {
    // A local number (no + or 00 in front) is dialled as typed, without a country code.
    const international = /^\s*(\+|00)/.test(phone ?? '');
    links.call = international ? `tel:+${digits}` : `tel:${digits}`;
    // WhatsApp and Telegram need the country code: a local number gets no messenger link.
    if (international) links.whatsapp = `https://wa.me/${digits}`;
  }
  const name = telegramName(messenger);
  if (name) links.telegram = `https://t.me/${name}`;
  else if (digits && /^\s*(\+|00)/.test(phone ?? '')) links.telegram = `https://t.me/+${digits}`;
  return links;
}
