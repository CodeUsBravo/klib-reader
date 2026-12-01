import { KLIB_ACCOUNTS_ENABLED } from '@/klib';
import { getAccessToken } from './access';

export const fetchWithTimeout = (url: string, options: RequestInit = {}, timeout = 10000) => {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort('Request timed out'), timeout);

  return fetch(url, {
    ...options,
    signal: controller.signal,
  }).finally(() => clearTimeout(id));
};

export const fetchWithAuth = async (url: string, options: RequestInit) => {
  const token = await getAccessToken();
  // KLib has no accounts: its own helper routes (Edge voices, web translation,
  // book-info lookup) accept requests from KLib's site and apps without a
  // sign-in (utils/klibServer.ts), so send those requests without a token.
  if (!token && KLIB_ACCOUNTS_ENABLED) {
    throw new Error('Not authenticated');
  }
  const headers = token
    ? { ...options.headers, Authorization: `Bearer ${token}` }
    : { ...options.headers };

  const response = await fetch(url, { ...options, headers });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    // Routes answer either { error: 'text' } or { error: { message } }; show the
    // text in both cases (an object logged as is shows up as "Error: {}").
    const error = errorData.error;
    const message: string | undefined = typeof error === 'string' ? error : error?.message;
    console.error('Error:', message || response.statusText);
    throw new Error(message || 'Request failed');
  }

  return response;
};
