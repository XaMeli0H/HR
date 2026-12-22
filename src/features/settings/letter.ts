import type { Locale } from '@/i18n/config';

export type LetterText = {
  locale: Locale;
  appName: string;
  title: string;
  hello: string;
  text: string;
  loginLabel: string;
  login: string;
  button: string;
  link: string;
  linkHint: string;
  note: string;
  auto: string;
};

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const FONT = "font-family:-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";

/**
 * The look of a letter, after the sign-in page of the program (colours of the light theme in
 * globals.css): tables and inline styles only, since mail programs drop style sheets.
 * No pictures: they are often blocked, and nothing is loaded from outside.
 */
export function letterHtml(raw: LetterText): string {
  const l = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, escapeHtml(v)])) as Record<keyof LetterText, string>;
  return `<!doctype html>
<html lang="${l.locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>${l.title}</title>
</head>
<body style="margin:0;padding:0;background:#f7f7f8">
<div style="display:none;max-height:0;overflow:hidden">${l.text}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f7f7f8" style="background:#f7f7f8">
<tr><td align="center" style="padding:40px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;${FONT};color:#17181c">
<tr><td align="center" style="padding:0 0 24px;font-size:18px;font-weight:600;color:#2f5bea">${l.appName}</td></tr>
<tr><td bgcolor="#ffffff" style="background:#ffffff;border:1px solid #e3e4e8;border-radius:8px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td style="padding:14px 20px;border-bottom:1px solid #e3e4e8"><h1 style="margin:0;font-size:16px;line-height:1.5;font-weight:600">${l.title}</h1></td></tr>
<tr><td style="padding:20px">
<p style="margin:0 0 12px;font-size:15px;line-height:1.5">${l.hello}</p>
<p style="margin:0 0 20px;font-size:15px;line-height:1.5">${l.text}</p>
<div style="font-size:13px;line-height:1.5;color:#6b6f7a">${l.loginLabel}</div>
<div style="font-size:15px;line-height:1.5;font-weight:600;word-break:break-all">${l.login}</div>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:20px 0"><tr><td bgcolor="#2f5bea" style="background:#2f5bea;border-radius:6px">
<a href="${l.link}" style="display:inline-block;padding:11px 20px;font-size:15px;font-weight:500;color:#ffffff;text-decoration:none">${l.button}</a>
</td></tr></table>
<p style="margin:0;font-size:13px;line-height:1.5;color:#6b6f7a">${l.note}</p>
</td></tr>
<tr><td style="padding:14px 20px;border-top:1px solid #e3e4e8;font-size:12px;line-height:1.5;color:#6b6f7a">${l.linkHint}<br><a href="${l.link}" style="color:#2f5bea;word-break:break-all">${l.link}</a></td></tr>
</table>
</td></tr>
<tr><td align="center" style="padding:20px;font-size:12px;line-height:1.5;color:#6b6f7a">${l.auto}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

/** The same letter for programs that show plain text. */
export function letterText(l: LetterText): string {
  return [l.hello, l.text, `${l.loginLabel}: ${l.login}`, `${l.button}:\n${l.link}`, l.note, l.auto].join('\n\n');
}
