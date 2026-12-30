import type express from 'express';
import { rateLimit } from 'express-rate-limit';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore.ts';
import { trustedRateLimitKeyGenerator } from '../security/clientIp.ts';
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
  normalizePlatform,
  recordClientPushReceipt,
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

const pushDeviceWriteLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 45,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const uname = requestUsername(req);
    return uname ? `pushdev:${uname}` : `pushdev_ip:${trustedRateLimitKeyGenerator(req)}`;
  },
  message: { ok: false, error: 'تعداد درخواست‌های ثبت دستگاه بیش از حد مجاز است؛ کمی بعد تلاش کنید.' },
});

const pushReceiptLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const uname = requestUsername(req);
    return uname ? `pushrcpt:${uname}` : `pushrcpt_ip:${trustedRateLimitKeyGenerator(req)}`;
  },
  message: { ok: false, error: 'تعداد گزارش‌های دریافت اعلان بیش از حد مجاز است.' },
});

export function registerPushRoutes(
  app: express.Express,
  store: MontiboxDataStore,
  authenticate: express.RequestHandler,
): void {
  // Web Push VAPID public key endpoint (never exposes private key)
  app.get('/api/user/push/public-key', async (_req, res) => {
    const keys = await ensureVapidKeys(store);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ publicKey: keys.publicKey });
  });

  // Web Push subscribe endpoint (preserved + synced into unified push_devices registry)
  app.post('/api/user/push/subscribe', authenticate, pushDeviceWriteLimiter, async (req, res) => {
    const username = requestUsername(req);
    if (!username) {
      sendApiError(res, 401, 'unauthorized', 'نشست ورود یافت نشد.');
      return;
    }
    const subPayload = req.body?.subscription && typeof req.body.subscription === 'object' ? req.body.subscription : req.body;
    const record: PushSubscriptionRecord | null = parsePushSubscription(subPayload, username);
    if (!record) {
      sendApiError(res, 400, 'bad_request', 'اشتراک اعلان نامعتبر یا غیرمجاز است.');
      return;
    }
    const rawPlat = normalizePlatform(req.body?.platform);
    const platform = rawPlat === 'other' ? 'web' : rawPlat;
    await savePushSubscription(store, record);
    const regResult = await registerPushDevice(store, username, {
      platform,
      provider: 'webpush',
      subscription: { endpoint: record.endpoint, keys: record.keys },
      appVersion: req.body?.appVersion,
      osVersion: req.body?.osVersion,
      deviceName: req.body?.deviceName,
      deviceId: req.body?.deviceId,
    });
    if (regResult.ok === false) {
      sendApiError(res, 400, 'bad_request', regResult.error);
      return;
    }
    res.json({ ok: true });
  });

  // Web Push / UnifiedPush unsubscribe endpoint (preserves backward compatibility)
  app.delete('/api/user/push/subscribe', authenticate, pushDeviceWriteLimiter, async (req, res) => {
    const username = requestUsername(req);
    if (!username) {
      sendApiError(res, 401, 'unauthorized', 'نشست ورود یافت نشد.');
      return;
    }
    const endpoint =
      typeof req.body?.endpoint === 'string'
        ? req.body.endpoint.trim()
        : typeof req.body?.subscription?.endpoint === 'string'
          ? req.body.subscription.endpoint.trim()
          : '';
    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim() : '';
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';

    let deactivated = false;
    if (endpoint || deviceId || token) {
      if (endpoint) await removePushSubscription(store, endpoint, username);
      deactivated = await deactivatePushDevice(store, username, {
        ...(endpoint ? { endpoint } : {}),
        ...(deviceId ? { deviceId } : {}),
        ...(token ? { token } : {}),
        reason: 'web_unsubscribe',
      });
    }
    res.json({ ok: true, deactivated });
  });

  // Cross-platform device registration:
  // Supports Android UnifiedPush/WebPush (platform='android', provider='webpush', subscription without token),
  // Android FCM v1, Web/PWA Web Push, and iOS APNs.
  // Always binds device to authenticated username (never trusts client-supplied username/userId).
  app.post('/api/user/push/devices', authenticate, pushDeviceWriteLimiter, async (req, res) => {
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

  app.post('/api/user/push/devices/rotate', authenticate, pushDeviceWriteLimiter, async (req, res) => {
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

  app.delete('/api/user/push/devices/:deviceId', authenticate, pushDeviceWriteLimiter, async (req, res) => {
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

  // Authentic client delivery/open confirmation endpoint (never fakes receipts)
  app.post('/api/user/push/receipt', authenticate, pushReceiptLimiter, async (req, res) => {
    const username = requestUsername(req);
    if (!username) {
      sendApiError(res, 401, 'unauthorized', 'نشست ورود یافت نشد.');
      return;
    }
    const notificationId = typeof req.body?.notificationId === 'string' ? req.body.notificationId.trim() : '';
    const event = req.body?.event === 'delivered' || req.body?.event === 'opened' ? req.body.event : null;
    if (!notificationId || !event) {
      sendApiError(res, 400, 'bad_request', 'پارامترهای notificationId و event معتبر نیستند.');
      return;
    }
    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim() : undefined;
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : undefined;
    const result = await recordClientPushReceipt(store, {
      username,
      notificationId,
      event,
      deviceId,
      endpoint,
    });
    if (result.ok === false) {
      sendApiError(res, 404, 'not_found', result.error);
      return;
    }
    res.json({ ok: true, status: result.status });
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
