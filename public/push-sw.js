/* Khime Push & Controlled Update Service Worker Extension
 * Imported into Workbox SW via importScripts('/push-sw.js').
 * Security: strict same-origin deep-link sanitization, no token storage.
 */

function khimeSanitizeUrl(raw) {
  if (typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (!trimmed) return '/';
  // Allow only relative same-origin paths (block protocol-relative '//' and javascript:/data:/external).
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed, self.location.origin);
    if (parsed.origin === self.location.origin && (parsed.protocol === 'https:' || parsed.protocol === 'http:')) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}` || '/';
    }
  } catch {
    /* invalid URL -> fall back to '/' */
  }
  return '/';
}

function khimeSafeImageUrl(raw) {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  try {
    const parsed = new URL(trimmed, self.location.origin);
    if (parsed.protocol === 'https:' || parsed.origin === self.location.origin) {
      return parsed.href;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

self.addEventListener('message', (event) => {
  if (event && event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('push', (event) => {
  let data = {};
  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') data = parsed;
    } catch {
      try {
        data = { title: 'خیمه', message: event.data.text() };
      } catch {
        data = { title: 'خیمه', message: '' };
      }
    }
  }

  const title = String(data.title || 'خیمه').slice(0, 120);
  const body = String(data.message || data.body || '').slice(0, 280);
  const id = String(data.id || data.notificationId || Date.now()).slice(0, 64);
  const targetUrl = khimeSanitizeUrl(data.url || data.deepLink || data.link || (data.data && data.data.url));
  const image = khimeSafeImageUrl(data.image);
  const icon = khimeSafeImageUrl(data.icon) || '/pwa-192.png';
  const badge = khimeSafeImageUrl(data.badge) || '/pwa-maskable-192.png';

  const rawActions = Array.isArray(data.actions) ? data.actions.slice(0, 2) : [];
  const actions = rawActions
    .filter((a) => a && typeof a === 'object' && a.action && a.title)
    .map((a) => ({
      action: String(a.action).slice(0, 40),
      title: String(a.title).slice(0, 40),
      url: khimeSanitizeUrl(a.url || targetUrl),
    }));

  const actionUrlMap = {};
  for (const a of actions) {
    actionUrlMap[a.action] = a.url;
  }

  const options = {
    body,
    icon,
    badge,
    lang: 'fa',
    dir: 'rtl',
    silent: Boolean(data.silent === true),
    renotify: Boolean(data.renotify !== false),
    tag: String(data.tag || `khime-ding-${id}`).slice(0, 80),
    vibrate: [180, 80, 180],
    data: {
      url: targetUrl,
      id,
      actionUrls: actionUrlMap,
    },
  };

  if (image) options.image = image;
  if (actions.length > 0) {
    options.actions = actions.map((a) => ({ action: a.action, title: a.title }));
  }

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const payload = (event.notification && event.notification.data) || {};
  const actionUrl = event.action && payload.actionUrls && payload.actionUrls[event.action];
  const targetUrl = khimeSanitizeUrl(actionUrl || payload.url || '/');

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
      for (const client of list) {
        if (!('focus' in client)) continue;
        try {
          const clientOrigin = new URL(client.url).origin;
          if (clientOrigin === self.location.origin) {
            if ('navigate' in client && client.url !== new URL(targetUrl, self.location.origin).href) {
              try {
                await client.navigate(targetUrl);
              } catch {
                /* ignore if navigate blocked (e.g. cross-state) */
              }
            }
            return client.focus();
          }
        } catch {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        try {
          client.postMessage({ type: 'KHIME_PUSH_SUBSCRIPTION_CHANGED' });
        } catch {
          /* ignore closed clients */
        }
      }
    }),
  );
});
