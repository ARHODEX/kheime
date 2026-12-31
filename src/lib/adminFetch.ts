import { authHeaders } from './accessToken';

export const ADMIN_CSRF_HEADERS: Readonly<Record<string, string>> = {
  'X-Khime-Client': 'web',
  'X-Requested-With': 'XMLHttpRequest',
};

const TUNNELABLE_METHODS = new Set(['PUT', 'PATCH', 'DELETE']);

function isAdminOrManagerApi(input: string): boolean {
  const path = input.split('?')[0];
  return path.startsWith('/api/admin/') || path === '/api/admin' || path.startsWith('/api/manager/') || path === '/api/manager';
}

function shouldRetryWithMethodOverride(res: Response): boolean {
  if (res.status === 405 || res.status === 501) return true;
  if (res.headers.has('wcdn-nfc-reason')) return true;
  // Reverse proxies / WAFs commonly return non-JSON 400/403 HTML pages when blocking PATCH/PUT/DELETE.
  if (res.status === 400 || res.status === 403) {
    const ct = String(res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) return true;
  }
  return false;
}

/**
 * Shared fetch wrapper for all Admin / Manager API calls.
 * - Always sends credentials, no-store cache, Bearer token (if any), and anti-CSRF headers
 *   (`X-Khime-Client: web`, `X-Requested-With: XMLHttpRequest`) without clobbering caller headers.
 * - Automatically retries blocked `PUT`/`PATCH`/`DELETE` requests once over `POST` with
 *   `X-HTTP-Method-Override` so CDN/WAF proxies (e.g. WCDN) that restrict HTTP verbs do not break admin actions.
 */
export async function adminFetch(input: string, init?: RequestInit): Promise<Response> {
  const headers = authHeaders(init?.headers);
  if (!headers.has('X-Khime-Client')) headers.set('X-Khime-Client', 'web');
  if (!headers.has('X-Requested-With')) headers.set('X-Requested-With', 'XMLHttpRequest');

  const method = String(init?.method || 'GET').toUpperCase();
  const baseInit: RequestInit = {
    ...init,
    method,
    headers,
    credentials: 'include',
    cache: 'no-store',
  };

  const res = await fetch(input, baseInit);

  if (TUNNELABLE_METHODS.has(method) && isAdminOrManagerApi(input) && shouldRetryWithMethodOverride(res)) {
    const retryHeaders = new Headers(headers);
    retryHeaders.set('X-HTTP-Method-Override', method);
    return fetch(input, {
      ...baseInit,
      method: 'POST',
      headers: retryHeaders,
    });
  }

  return res;
}

export async function readAdminErrorMessage(res: Response, fallback: string): Promise<string> {
  const contentType = String(res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('application/json')) {
    const data = await res.json().catch(() => ({})) as { message?: string; error?: string };
    const msg = String(data.message || '').trim();
    if (msg) return msg;
    const code = String(data.error || '').trim();
    if (code === 'csrf_origin_denied' || code === 'csrf_referer_denied' || code === 'csrf_cross_site_denied' || code === 'csrf_header_required') {
      return `خطای امنیتی درخواست (${code})`;
    }
    if (code === 'session_revoked' || code === 'forbidden' || res.status === 401) {
      return 'نشست مدیریت منقضی شده است؛ لطفاً دوباره وارد شوید.';
    }
    if (code) return `${fallback} (${code})`;
  }
  if (res.status === 401 || res.status === 403) {
    return `${fallback} (HTTP ${res.status})`;
  }
  if (res.status === 405 || res.status === 501) {
    return `${fallback} (متد HTTP پشتیبانی نشد: ${res.status})`;
  }
  return res.status >= 400 ? `${fallback} (HTTP ${res.status})` : fallback;
}
