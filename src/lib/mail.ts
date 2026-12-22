import { onVercel, type EnvLike } from './hosting';

/** Letters go out through Resend (https://resend.com), by its HTTP interface. */
const RESEND_URL = 'https://api.resend.com/emails';
const TIMEOUT_MS = 10_000;

export type Letter = { to: string; subject: string; text: string; html: string };

export function mailConfigured(env: EnvLike = process.env): boolean {
  return Boolean(env.RESEND_API_KEY && env.HR_MAIL_FROM);
}

/**
 * The address of this installation, for links in letters. Never taken from the request: a
 * forged Host header would send somebody's password link to another site.
 */
export function appUrl(env: EnvLike = process.env): string {
  if (env.HR_APP_URL) return env.HR_APP_URL.replace(/\/+$/, '');
  if (onVercel(env)) {
    const host = env.VERCEL_ENV === 'production' ? env.VERCEL_PROJECT_PRODUCTION_URL : env.VERCEL_URL;
    if (host) return `https://${host}`;
  }
  return `http://localhost:${env.PORT || 3000}`;
}

/** Sends one letter; false when mail is not set up or the service refused. Never throws. */
export async function sendMail(letter: Letter, env: EnvLike = process.env, send: typeof fetch = fetch): Promise<boolean> {
  if (!mailConfigured(env)) return false;
  try {
    const response = await send(RESEND_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        'User-Agent': 'hr-app',
      },
      body: JSON.stringify({ from: env.HR_MAIL_FROM, to: [letter.to], subject: letter.subject, text: letter.text, html: letter.html }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // The answer may repeat the recipient's address: only the status goes to the log.
    if (!response.ok) console.error('mail: the service refused the letter, status', response.status);
    return response.ok;
  } catch (error) {
    console.error('mail: the letter was not sent', error instanceof Error ? error.name : 'unknown error');
    return false;
  }
}
