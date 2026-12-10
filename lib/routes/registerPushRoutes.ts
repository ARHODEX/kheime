import type express from 'express';
import { sendApiError } from '../utils/http.ts';
import {
  ensureVapidKeys,
  parsePushSubscription,
  removePushSubscription,
  savePushSubscription,
  type PushSubscriptionRecord,
} from '../services/webPush.ts';

type DocStore = {
  loadAppDocument<T = unknown>(id: string): Promise<T | null>;
  saveAppDocument(id: string, payload: unknown): Promise<void>;
};

function requestUsername(req: express.Request): string | null {
  const sessionUser = (req.session as { user?: { username?: string } } | undefined)?.user;
  if (sessionUser?.username) return sessionUser.username;
  const headerUser = (req as express.Request & { authUser?: { username?: string } }).authUser;
  return headerUser?.username || null;
}

export function registerPushRoutes(
  app: express.Express,
  store: DocStore,
  authenticate: express.RequestHandler,
): void {
  app.get('/api/user/push/public-key', async (_req, res) => {
    const keys = await ensureVapidKeys(store);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ publicKey: keys.publicKey });
  });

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
    res.json({ ok: true });
  });

  app.delete('/api/user/push/subscribe', authenticate, async (req, res) => {
    const username = requestUsername(req);
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
    if (!username) {
      sendApiError(res, 401, 'unauthorized', 'نشست ورود یافت نشد.');
      return;
    }
    if (endpoint) await removePushSubscription(store, endpoint, username);
    res.json({ ok: true });
  });
}
