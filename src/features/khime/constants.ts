/** Khime-wide constants (session, fetch defaults). */

import { authFetchInit } from '../../lib/accessToken';

export { authFetchInit, getStoredAccessToken, setStoredAccessToken, clearStoredAccessToken } from '../../lib/accessToken';

/** @deprecated Use authFetchInit() — includes cookie + Bearer token. */
export const AUTH_FETCH_INIT: RequestInit = { credentials: 'include', cache: 'no-store' };

export function khimeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return fetch(input, authFetchInit(init));
}

export const KHIME_SESSION_REOPEN_MOBILE_PLAYER = 'khime:reopenMobilePlayerExpanded';

export const PROGRESS_CLOCK_MS = 250;
