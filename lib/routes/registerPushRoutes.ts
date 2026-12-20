import type express from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore.ts';
import { sendApiError } from '../utils/http.ts';
import {
  ensureVapidKeys,
  parsePushSubscription,
  removePushSubscription,
  savePushSubscription,
  type PushSubscriptionRecord,
} from '../services/webPush.ts';
import {
  deactivatePushDevice,
  getUserNotificationPreferences,
  listUserDevicesSanitized,
  registerPushDevice,
  rotatePushDeviceToken,
  sanitizePreferencePatch,
} from '../services/notificationPlatform.ts';

function requestUsername(req: express.Request): string | null {
  const sessionUser = (req.session as { user?: { username?: string } } | undefined)?.user;
  if (sessionUser?.username) return sessionUser.username;
  const headerUser = (req as express.Request & { authUser?: { username?: string } }).authUser;
  return headerUser?.username || null;
}

export function registerPushRoutes(
  app: express.Express,
  store: MontiboxDataStore,
  authenticate: express.RequestHandler,
): void {
  // Existing Web Push VAPID public key endpoint (preserved)
  app.get('/api/user/push/public-key', async (_req, res) => {
    const keys = await ensureVapidKeys(store);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ publicKey: keys.publicKey });
  });

  // Existing Web Push subscribe endpoint (preserved + synced into unified push_devices registry)
  app.post('/api/user/push/subscribe', authenticate, async (req, res) => {
    const username = requestUsername(req);
    if (!username) {
      sendApiError(res, 401, 'unauthorized', 'نشست ورود یافت نشد.');
      return;
    }
    const record: PushSubscriptionRecord | null = parsePushSubscription(req.body, username);
    if (!record) {
      sendApiError(res, 400, 'bad_request', 'اشتراک اعلان نامعتبر است.');
      return;
    }
    await savePushSubscription(store, record);
    await registerPushDevice(store, username, {
      platform: req.body?.platform === 'pwa' ? 'pwa' : 'web',
      provider: 'webpush',
      subscription: { endpoint: record.endpoint, keys: record.keys },
      appVersion: req.body?.appVersion,
      osVersion: req.body?.osVersion,
      deviceName: req.body?.deviceName,
      deviceId: req.body?.deviceId,
    });
    res.json({ ok: true });
  });

  // Existing Web Push unsubscribe endpoint (preserved + deactivates in unified registry)
  app.delete('/api/user/push/subscribe', authenticate, async (req, res) => {
    const username = requestUsername(req);
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
    if (!username) {
      sendApiError(res, 401, 'unauthorized', 'نشست ورود یافت نشد.');
      return;
    }
    if (endpoint) {
      await removePushSubscription(store, endpoint, username);
      await deactivatePushDevice(store, username, { endpoint, reason: 'web_unsubscribe' });
    }
    res.json({ ok: true });
  });

  // Cross-platform device registration (Android FCM, iOS APNs/FCM, Web/PWA)
  // Always binds device to authenticated username (ignores any client-supplied userId/username).
  app.post('/api/user/push/devices', authenticate, async (req, res) => {
    const username = requestUsername(req);
    if (!username) {
      sendApiError(res, 401, 'unauthorized', 'نشست ورود یافت نشد.');
      return;
    }
    const result = await registerPushDevice(store, username, (req.body || {}) as Record<string, unknown>);
    if (result.ok === false) {
      sendApiError(res, 400, 'bad_request', result.error);
      return;
    }
    const { token: _t, subscription: _s, ...safeDevice } = result.device;
    res.json({ ok: true, device: { ...safeDevice, hasToken: true } });
  });

  app.get('/api/user/push/devices', authenticate, async (req, res) => {
    const username = requestUsername(req);
    if (!username) {
      sendApiError(res, 401, 'unauthorized', 'نشست ورود یافت نشد.');
      return;
    }
    const devices = await listUserDevicesSanitized(store, username);
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ ok: true, devices });
  });

  app.post('/api/user/push/devices/rotate', authenticate, async (req, res) => {
    const username = requestUsername(req);
    if (!username) {
      sendApiError(res, 401, 'unauthorized', 'نشست ورود یافت نشد.');
      return;
    }
    const body = (req.body || {}) as {
      deviceId?: string;
      oldToken?: string;
      newToken?: string;
      subscription?: { endpoint: string; keys: { p256dh: string; auth: string } };
    };
    const result = await rotatePushDeviceToken(store, username, body);
    if (result.ok === false) {
      sendApiError(res, 400, 'bad_request', result.error);
      return;
    }
    const { token: _t, subscription: _s, ...safeDevice } = result.device;
    res.json({ ok: true, device: { ...safeDevice, hasToken: true } });
  });

  app.delete('/api/user/push/devices/:deviceId', authenticate, async (req, res) => {
    const username = requestUsername(req);
    if (!username) {
      sendApiError(res, 401, 'unauthorized', 'نشست ورود یافت نشد.');
      return;
    }
    const removed = await deactivatePushDevice(store, username, {
      deviceId: String(req.params.deviceId || '').trim(),
      reason: 'device_logout',
    });
    res.json({ ok: true, deactivated: removed });
  });

  // Per-user notification preferences (opt-out of non-essential marketing, quiet hours, daily cap)
  app.get('/api/user/notification-preferences', authenticate, async (req, res) => {
    const username = requestUsername(req);
    if (!username) {
      sendApiError(res, 401, 'unauthorized', 'نشست ورود یافت نشد.');
      return;
    }
    const row = await store.getUserRow(username);
    if (!row) {
      sendApiError(res, 404, 'not_found', 'کاربر یافت نشد.');
      return;
    }
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ ok: true, preferences: getUserNotificationPreferences(row) });
  });

  app.put('/api/user/notification-preferences', authenticate, async (req, res) => {
    const username = requestUsername(req);
    if (!username) {
      sendApiError(res, 401, 'unauthorized', 'نشست ورود یافت نشد.');
      return;
    }
    const row = await store.getUserRow(username);
    if (!row) {
      sendApiError(res, 404, 'not_found', 'کاربر یافت نشد.');
      return;
    }
    const current = getUserNotificationPreferences(row);
    const updated = sanitizePreferencePatch(req.body, current);
    row.notificationPreferences = updated;
    await store.saveUserRow(row);
    res.json({ ok: true, preferences: updated });
  });
}
