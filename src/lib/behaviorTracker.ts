/**
 * Lightweight client-side behavioral & guest tracker for Web, PWA, and Eitaa WebView.
 * Uses a persistent anonymous guestId so guest listeners are tracked separately from
 * registered users and seamlessly linked once they sign in.
 */

const GUEST_STORAGE_KEY = 'khime_guest_id';

export type ClientBehaviorEvent = {
  eventType: 'play' | 'progress' | 'complete' | 'playlist' | 'search' | 'like' | 'follow' | 'visit';
  trackPath?: string;
  title?: string;
  artist?: string;
  genres?: string[];
  playlistId?: string;
  playlistName?: string;
  query?: string;
  listenSec?: number;
};

function generateGuestId(): string {
  const bytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return `g_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export function getOrCreateGuestId(): string {
  if (typeof window === 'undefined') return '';
  try {
    const existing = localStorage.getItem(GUEST_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{6,80}$/.test(existing)) return existing;
    const next = generateGuestId();
    localStorage.setItem(GUEST_STORAGE_KEY, next);
    return next;
  } catch {
    return '';
  }
}

export function detectClientPlatform(): 'web' | 'pwa' | 'eitaa' {
  if (typeof window === 'undefined') return 'web';
  if (
    window.location.pathname === '/eitaa' ||
    window.location.pathname.startsWith('/eitaa/') ||
    Boolean(document.querySelector('meta[name="khime-eitaa-mode"][content="1"]'))
  ) {
    return 'eitaa';
  }
  try {
    if (window.matchMedia('(display-mode: standalone)').matches || (window.navigator as { standalone?: boolean }).standalone) {
      return 'pwa';
    }
  } catch {
    /* ignore */
  }
  return 'web';
}

export function withGuestHeader(init?: RequestInit): RequestInit {
  const guestId = getOrCreateGuestId();
  const headers = new Headers(init?.headers || undefined);
  if (guestId && !headers.has('X-Khime-Guest-Id')) {
    headers.set('X-Khime-Guest-Id', guestId);
  }
  if (!headers.has('X-Khime-Client')) {
    headers.set('X-Khime-Client', detectClientPlatform());
  }
  return {
    ...init,
    headers,
  };
}

export function trackBehaviorEvent(event: ClientBehaviorEvent): void {
  if (typeof window === 'undefined') return;
  const guestId = getOrCreateGuestId();
  const payload = JSON.stringify({
    ...event,
    guestId: guestId || undefined,
    platform: detectClientPlatform(),
  });
  try {
    void fetch('/api/behavior/event', {
      method: 'POST',
      credentials: 'include',
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
        'X-Khime-Client': detectClientPlatform(),
        ...(guestId ? { 'X-Khime-Guest-Id': guestId } : {}),
      },
      body: payload,
    }).catch(() => undefined);
  } catch {
    /* non-blocking */
  }
}
