/* System notification for Khime. silent stays false so the phone uses its own alert sound. */
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'خیمه', message: event.data ? event.data.text() : '' };
  }
  const title = String(data.title || 'خیمه').slice(0, 120);
  const body = String(data.message || '').slice(0, 280);
  const id = String(data.id || Date.now());
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/pwa.png',
      badge: '/pwa.png',
      lang: 'fa',
      dir: 'rtl',
      silent: false,
      renotify: true,
      tag: `khime-ding-${id}`,
      vibrate: [180, 80, 180],
      data: { url: '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ('focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow('/');
      return undefined;
    }),
  );
});
