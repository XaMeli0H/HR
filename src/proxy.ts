import { NextResponse, type NextRequest } from 'next/server';
import { LOCALE_COOKIE, LOCALES } from '@/i18n/config';
import { SESSION_COOKIE } from '@/lib/auth-cookie';

const PUBLIC_PATHS = ['/login', '/setup', '/forgot', '/password'];

/** A password link names the language of its letter; a language already chosen in the browser wins. */
function linkLocale(request: NextRequest) {
  if (request.nextUrl.pathname !== '/password' || request.cookies.has(LOCALE_COOKIE)) return undefined;
  return LOCALES.find((l) => l === request.nextUrl.searchParams.get('lang'));
}

/** Optimistic check: no session cookie → /login. Pages and actions verify the session itself. */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const locale = linkLocale(request);
  if (locale) {
    request.cookies.set(LOCALE_COOKIE, locale);
    const response = NextResponse.next({ request: { headers: request.headers } });
    response.cookies.set(LOCALE_COOKIE, locale, { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' });
    return response;
  }
  if (PUBLIC_PATHS.includes(pathname) || request.cookies.has(SESSION_COOKIE)) {
    return NextResponse.next();
  }
  return NextResponse.redirect(new URL('/login', request.url));
}

export const config = {
  // `/api/*` route handlers check the session themselves and answer 401 (not a
  // redirect to an HTML page); skipping the proxy also keeps it from buffering,
  // and cutting at 10 MB, the body of a document upload.
  matcher: ['/((?!api/|_next/static|_next/image|favicon.ico).*)'],
};
