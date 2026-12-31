import { apiUrl } from '../../lib/utils/normalizeApiPath';

const STORAGE_KEY = 'khime_access_token';

export function getStoredAccessToken(): string | null {
  try {
    const t = localStorage.getItem(STORAGE_KEY);
    return t && t.trim() ? t.trim() : null;
  } catch {
    return null;
  }
}

export function setStoredAccessToken(token: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, token.trim());
  } catch {
    /* ignore */
  }
}

export function clearStoredAccessToken(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

export function authHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  const token = getStoredAccessToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return headers;
}

/** Default fetch init: cookie + Bearer token when available. */
export function authFetchInit(init?: RequestInit): RequestInit {
  const headers = authHeaders(init?.headers);
  if (!headers.has('X-Khime-Client')) {
    const isEitaa =
      typeof window !== 'undefined' &&
      (window.location.pathname === '/eitaa' ||
        window.location.pathname.startsWith('/eitaa/') ||
        Boolean(document.querySelector('meta[name="khime-eitaa-mode"][content="1"]')));
    headers.set('X-Khime-Client', isEitaa ? 'eitaa' : 'web');
  }
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }
  return {
    credentials: 'include',
    cache: 'no-store',
    ...init,
    headers,
  };
}

/** fetch with normalized /api path (no trailing slash), Bearer + cookies. */
export function authFetch(input: string, init?: RequestInit): Promise<Response> {
  return fetch(apiUrl(input), authFetchInit(init));
}
