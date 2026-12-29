import type { ProductAnalyticsEventPayload } from '../shared/analyticsEvents';

const ENDPOINT = '/api/analytics/event';
const LANDING_FLAG_KEY = 'khime:landing_sent';
const LAST_SEARCH_KEY = 'khime:last_search_q';
const LANDING_PLAYED_KEY = 'khime:landing_played';

let queue: ProductAnalyticsEventPayload[] = [];
let flushTimer: number | null = null;

function safeSessionGet(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSessionSet(key: string, val: string): void {
  try {
    window.sessionStorage.setItem(key, val);
  } catch {
    // ignore storage failures
  }
}

function flushNow(): void {
  if (flushTimer != null) {
    window.clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (queue.length === 0) return;
  const batch = queue.splice(0, 12);
  const body = JSON.stringify({ events: batch });
  try {
    if (navigator.sendBeacon) {
      const blob = new Blob([body], { type: 'application/json' });
      const ok = navigator.sendBeacon(ENDPOINT, blob);
      if (ok) return;
    }
  } catch {
    // fallback to fetch
  }
  void fetch(ENDPOINT, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body,
    keepalive: true,
  }).catch(() => undefined);
}

export function trackAnalyticsEvent(payload: ProductAnalyticsEventPayload): void {
  if (typeof window === 'undefined') return;
  const browserLang = typeof navigator !== 'undefined' ? navigator.language || '' : '';
  const enriched: ProductAnalyticsEventPayload = {
    ...payload,
    path: payload.path || window.location.pathname || '/',
    referrer: payload.referrer || document.referrer || undefined,
    language: payload.language || browserLang || undefined,
  };
  queue.push(enriched);
  if (queue.length >= 8) {
    flushNow();
    return;
  }
  if (flushTimer == null) {
    flushTimer = window.setTimeout(flushNow, 1500);
  }
}

export function trackPageView(path?: string): void {
  if (typeof window === 'undefined') return;
  const currentPath = path || window.location.pathname || '/';
  if (!safeSessionGet(LANDING_FLAG_KEY)) {
    safeSessionSet(LANDING_FLAG_KEY, '1');
    trackAnalyticsEvent({
      event: 'landing_page_view',
      path: currentPath,
      referrer: document.referrer || undefined,
    });
  }
  trackAnalyticsEvent({
    event: 'page_view',
    path: currentPath,
    referrer: document.referrer || undefined,
  });
}

export function rememberSearchQuery(q: string): void {
  const clean = q.trim().toLowerCase().slice(0, 96);
  if (clean.length >= 2) safeSessionSet(LAST_SEARCH_KEY, JSON.stringify({ q: clean, ts: Date.now() }));
}

export function consumeRecentSearchQuery(): string | null {
  const raw = safeSessionGet(LAST_SEARCH_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { q?: string; ts?: number };
    if (parsed?.q && typeof parsed.ts === 'number' && Date.now() - parsed.ts < 5 * 60_000) {
      return parsed.q;
    }
  } catch {
    // ignore
  }
  return null;
}

export function markLandingPlayConversion(): boolean {
  if (safeSessionGet(LANDING_PLAYED_KEY)) return false;
  safeSessionSet(LANDING_PLAYED_KEY, '1');
  return true;
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => flushNow());
}
