/**
 * KLib Reader server helper. Readest's helper routes (web translation proxies,
 * Edge voices, book-info lookup) only answer signed-in Readest users. KLib has no
 * accounts, so these routes answer requests coming from KLib's own site or apps
 * instead. The origin check keeps other websites from using the routes from a
 * browser; it is not a defence against scripts, so the routes keep their per-caller
 * rate limits (keyed by IP address here).
 */
import type { NextRequest } from 'next/server';
import { validateUserAndToken } from '@/utils/access';
import { KLIB_ACCOUNTS_ENABLED, KLIB_WEB_URL } from '@/klib';

const isKLibOrigin = (request: NextRequest): boolean => {
  const source = request.headers.get('origin') || request.headers.get('referer');
  if (!source) return false;
  try {
    const url = new URL(source);
    // Compare with the address the browser used (the Host header) too:
    // request.nextUrl.host is the address the server listens on, which is
    // 0.0.0.0:3000 when the dev server is opened to the home network
    // (pnpm dev-web -- -H 0.0.0.0).
    if (url.host === request.nextUrl.host || url.host === request.headers.get('host')) return true;
    if (KLIB_WEB_URL && url.origin === new URL(KLIB_WEB_URL).origin) return true;
    // KLib's own desktop and phone apps.
    return url.protocol === 'tauri:' || url.host === 'tauri.localhost';
  } catch {
    return false;
  }
};

export const validateKLibRequest = async (request: NextRequest) => {
  const result = await validateUserAndToken(request.headers.get('authorization'));
  if (result.user && result.token) return result;
  if (KLIB_ACCOUNTS_ENABLED || !isKLibOrigin(request)) return result;
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  return { user: { id: `klib:${ip}`, email: undefined }, token: 'klib-anonymous' };
};
