import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE } from '@/lib/auth-cookie';

const PUBLIC_PATHS = ['/login', '/setup', '/forgot', '/password'];

/** Optimistic check: no session cookie → /login. Pages and actions verify the session itself. */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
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
