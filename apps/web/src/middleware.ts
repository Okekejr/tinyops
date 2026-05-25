import { getToken } from 'next-auth/jwt';
import { NextRequest, NextResponse } from 'next/server';
import { sanitizeCallbackUrl } from '@/lib/sanitize-callback-url';

const AUTH_PAGES = new Set(['/login', '/signup', '/forgot-password', '/reset-password']);
const PUBLIC_PAGES = new Set(['/', '/pricing', '/docs', '/terms', '/privacy']);
const PUBLIC_PREFIXES = ['/changelog'];

function isPublicPage(pathname: string) {
  return PUBLIC_PAGES.has(pathname) || pathname.startsWith('/api/') || pathname.startsWith('/transfer-undo') || PUBLIC_PREFIXES.some((p) => pathname.startsWith(p));
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // NEXTAUTH_SECRET is validated at startup by src/env.ts — guaranteed to be present
  const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET });
  const isAuthenticated = !!token;

  if (isAuthenticated) {
    // New users who haven't onboarded → force onboarding (skip public/auth/invite pages)
    if (token.needsOnboarding && !pathname.startsWith('/onboarding') && !pathname.startsWith('/invite/') && !isPublicPage(pathname) && !AUTH_PAGES.has(pathname)) {
      return NextResponse.redirect(new URL('/onboarding', request.url));
    }

    // Authenticated user on home page → dashboard
    if (pathname === '/') {
      return NextResponse.redirect(new URL('/dashboard', request.url));
    }

    // Authenticated user on auth pages → dashboard (or callbackUrl)
    if (AUTH_PAGES.has(pathname)) {
      // Allow reset-password with a valid token param
      if (pathname === '/reset-password' && request.nextUrl.searchParams.get('token')) {
        return NextResponse.next();
      }

      const rawCallbackUrl = request.nextUrl.searchParams.get('callbackUrl');
      const callbackUrl = sanitizeCallbackUrl(rawCallbackUrl);
      const safeCallback = !AUTH_PAGES.has(callbackUrl) ? callbackUrl : '/dashboard';
      return NextResponse.redirect(new URL(safeCallback, request.url));
    }
  }

  if (!isAuthenticated) {
    // Unauthenticated user on a protected page → login
    if (!isPublicPage(pathname) && !AUTH_PAGES.has(pathname)) {
      const loginUrl = new URL('/login', request.url);
      loginUrl.searchParams.set('callbackUrl', pathname);
      return NextResponse.redirect(loginUrl);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon\\.ico|icon\\.svg|.*\\.png$|.*\\.jpg$|api/).*)',
  ],
};
