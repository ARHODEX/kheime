import type express from 'express';
import { rateLimit } from 'express-rate-limit';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore.ts';
import { trustedRateLimitKeyGenerator } from '../security/clientIp.ts';
import {
  buildRichNotification,
  executeNotificationDelivery,
  getDeviceStatsSummary,
  getUserNotificationState,
  isNotificationReadForUser,
  isNotificationVisibleForUser,
  listAllDevicesSanitizedForAdmin,
  processDueScheduledNotifications,
  readAllDevices,
  readDeliveryLogs,
  retryFailedNotificationDeliveries,
  sanitizeNotificationForUser,
  sendAdminTestPush,
  type AdminTestPushMode,
  type CreateNotificationInput,
  type OrchestrationContext,
  type RichNotificationRecord,
} from '../services/notificationPlatform.ts';
import {
  getPushProvidersStatus,
  sanitizeDeepLink,
  sanitizeHttpOrRelativeUrl,
  sanitizeImageUrl,
  type PushPlatform,
} from '../services/pushProviders.ts';
import { previewAudienceSegment, type AudienceSegmentCriteria, type TrackMeta } from '../services/listeningIntelligence.ts';

type Deps = {
  store: MontiboxDataStore;
  authenticate: express.RequestHandler;
  adminAuthenticate: express.RequestHandler;
  isOwner?: (req: express.Request) => boolean;
  getMusicIndex: () => TrackMeta[];
  parseListQuery: (req: express.Request, opts: { defaultLimit: number; maxLimit: number }) => { page: number; limit: number; offset: number };
  paginateArray: <T>(items: T[], query: { page: number; limit: number; offset: number }) => {
    items: T[];
    total: number;
    page: number;
    limit: number;
    offset: number;
    hasMore: boolean;
  };
  logActivity: (req: express.Request, action: string, details: unknown) => Promise<void>;
  emitSync?: OrchestrationContext['emitSync'];
  adapters?: OrchestrationContext['adapters'];
};

function requestUsername(req: express.Request): string | null {
  const sessionUser = (req.session as { user?: { username?: string } } | undefined)?.user;
  if (sessionUser?.username) return sessionUser.username;
  const authUser = (req as express.Request & { authUser?: { username?: string } }).authUser;
  return authUser?.username || null;
}

const adminTestPushLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `admintest:${trustedRateLimitKeyGenerator(req)}`,
  message: { ok: false, error: 'تعداد ارسال‌های آزمایشی بیش از حد مجاز است؛ کمی صبر کنید.' },
});

export function registerNotificationRoutes(app: express.Express, deps: Deps): {
  runSchedulerTick: () => Promise<number>;
} {
  const { store, authenticate, adminAuthenticate, getMusicIndex, parseListQuery, paginateArray, logActivity } = deps;
  const ctx: OrchestrationContext = {
    store,
    getMusicIndex,
    emitSync: deps.emitSync,
    adapters: deps.adapters,
  };

  const getUserPlatformMap = async (): Promise<Map<string, Set<PushPlatform>>> => {
    const devices = await readAllDevices(store);
    const map = new Map<string, Set<PushPlatform>>();
    for (const d of devices) {
      if (!d.active) continue;
      const set = map.get(d.username) || new Set<PushPlatform>();
      set.add(d.platform);
      map.set(d.username, set);
    }
    return map;
  };

  // --- User In-App Notification Endpoints (backward-compatible) ---
  app.get('/api/notifications', authenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const username = requestUsername(req);
    const query = parseListQuery(req, { defaultLimit: 50, maxLimit: 100 });
    const row = username ? await store.getUserRow(username) : null;
    const state = row ? getUserNotificationState(row) : { readIds: [], dismissedIds: [] };
    const platformMap = row ? await getUserPlatformMap() : new Map<string, Set<PushPlatform>>();
    const index = getMusicIndex();

    const visible = [...store.notifications]
      .filter((n) => !row || isNotificationVisibleForUser(n, row, index, platformMap.get(row.username)))
      .sort((a, b) => (b.timestamp || b.createdAt || 0) - (a.timestamp || a.createdAt || 0))
      .map((n) => sanitizeNotificationForUser(n, { read: isNotificationReadForUser(n, state) }));

    const unreadCount = visible.filter((n) => !n.read).length;
    const page = paginateArray(visible, query);
    res.json({
      notifications: page.items,
      unreadCount,
      total: page.total,
      page: page.page,
      limit: page.limit,
      offset: page.offset,
      hasMore: page.hasMore,
    });
  });

  app.get('/api/notifications/unread-count', authenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const username = requestUsername(req);
    const row = username ? await store.getUserRow(username) : null;
    if (!row) return res.json({ unreadCount: 0 });
    const state = getUserNotificationState(row);
    const platformMap = await getUserPlatformMap();
    const index = getMusicIndex();
    const unreadCount = store.notifications.filter(
      (n) =>
        isNotificationVisibleForUser(n, row, index, platformMap.get(row.username)) &&
        !isNotificationReadForUser(n, state),
    ).length;
    res.json({ unreadCount });
  });

  app.post('/api/notifications/:id/read', authenticate, async (req, res) => {
    const username = requestUsername(req);
    if (!username) return res.status(401).json({ error: 'Unauthorized' });
    const row = await store.getUserRow(username);
    if (!row) return res.status(404).json({ error: 'User not found' });
    const id = String(req.params.id || '').trim();
    if (!id) return res.status(400).json({ error: 'Notification ID required' });
    const state = getUserNotificationState(row);
    if (!state.readIds.includes(id)) state.readIds.push(id);
    if (state.readIds.length > 500) state.readIds = state.readIds.slice(-500);
    row.notificationState = state;
    await store.saveUserRow(row);
    res.json({ ok: true, id, read: true });
  });

  app.post('/api/notifications/read-all', authenticate, async (req, res) => {
    const username = requestUsername(req);
    if (!username) return res.status(401).json({ error: 'Unauthorized' });
    const row = await store.getUserRow(username);
    if (!row) return res.status(404).json({ error: 'User not found' });
    const state = getUserNotificationState(row);
    state.readAllBefore = Date.now();
    row.notificationState = state;
    await store.saveUserRow(row);
    res.json({ ok: true, readAllBefore: state.readAllBefore });
  });

  app.post('/api/notifications/:id/dismiss', authenticate, async (req, res) => {
    const username = requestUsername(req);
    if (!username) return res.status(401).json({ error: 'Unauthorized' });
    const row = await store.getUserRow(username);
    if (!row) return res.status(404).json({ error: 'User not found' });
    const id = String(req.params.id || '').trim();
    const state = getUserNotificationState(row);
    if (id && !state.dismissedIds.includes(id)) state.dismissedIds.push(id);
    if (state.dismissedIds.length > 500) state.dismissedIds = state.dismissedIds.slice(-500);
    row.notificationState = state;
    await store.saveUserRow(row);
    res.json({ ok: true, id, dismissed: true });
  });

  // --- Admin Notification Management Endpoints ---
  app.get('/api/admin/notifications', adminAuthenticate, (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const query = parseListQuery(req, { defaultLimit: 50, maxLimit: 100 });
    const sorted = [...store.notifications].sort(
      (a, b) => (b.timestamp || b.createdAt || 0) - (a.timestamp || a.createdAt || 0),
    );
    const page = paginateArray(sorted, query);
    res.json({
      notifications: page.items,
      total: page.total,
      page: page.page,
      limit: page.limit,
      offset: page.offset,
      hasMore: page.hasMore,
    });
  });

  app.get('/api/admin/notifications/providers/status', adminAuthenticate, async (_req, res) => {
    const [providers, deviceStats] = await Promise.all([
      getPushProvidersStatus(store),
      getDeviceStatsSummary(store),
    ]);
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ ok: true, providers, devices: deviceStats });
  });

  app.get('/api/admin/notifications/devices', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const limit = Math.max(1, Math.min(300, Number(req.query.limit) || 100));
    const devices = await listAllDevicesSanitizedForAdmin(store, limit);
    res.json({ ok: true, devices });
  });

  app.post('/api/admin/notifications/test-send', adminAuthenticate, adminTestPushLimiter, async (req, res) => {
    const mode = String(req.body?.mode || '').trim() as AdminTestPushMode;
    const validModes = new Set<AdminTestPushMode>([
      'user',
      'device',
      'android_all',
      'android_webpush',
      'web_pwa',
      'all_active',
    ]);
    if (!validModes.has(mode)) {
      return res.status(400).json({ ok: false, error: 'حالت تست انتخاب‌شده معتبر نیست.' });
    }
    const adminUser = (req.session as { adminUser?: { username?: string } } | undefined)?.adminUser?.username || 'admin';
    const result = await sendAdminTestPush(ctx, {
      mode,
      username: typeof req.body?.username === 'string' ? req.body.username : undefined,
      deviceId: typeof req.body?.deviceId === 'string' ? req.body.deviceId : undefined,
      title: typeof req.body?.title === 'string' ? req.body.title : undefined,
      body: typeof req.body?.body === 'string' ? req.body.body : undefined,
      createdBy: adminUser,
    });
    if (result.ok === false) {
      return res.status(400).json(result);
    }
    void logActivity(req, 'Test Push Notification', {
      mode: result.mode,
      notificationId: result.notificationId,
      targetedDevices: result.targetedDevices,
      accepted: result.accepted,
      failed: result.failed,
      invalidRegistration: result.invalidRegistration,
    });
    res.json(result);
  });

  app.get('/api/admin/notifications/deliveries', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const notificationId = typeof req.query.notificationId === 'string' ? req.query.notificationId.trim() : '';
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const allLogs = await readDeliveryLogs(store);
    const filtered = allLogs.filter((l) => {
      if (notificationId && l.notificationId !== notificationId) return false;
      if (statusFilter && l.status !== statusFilter) return false;
      return true;
    });
    const query = parseListQuery(req, { defaultLimit: 50, maxLimit: 200 });
    const page = paginateArray(filtered, query);
    res.json({
      deliveries: page.items,
      total: page.total,
      page: page.page,
      limit: page.limit,
      offset: page.offset,
      hasMore: page.hasMore,
    });
  });

  app.post('/api/admin/notifications/segments/estimate', adminAuthenticate, async (req, res) => {
    const criteria = ((req.body?.segment || req.body || {}) as AudienceSegmentCriteria);
    const platformMap = await getUserPlatformMap();
    const preview = await previewAudienceSegment(store, criteria, getMusicIndex(), {
      sampleLimit: Math.min(20, Number(req.body?.sampleLimit) || 10),
      devicePlatformsByUser: platformMap,
    });
    res.json({ ok: true, ...preview });
  });

  const handleCreateOrSend = async (req: express.Request, res: express.Response) => {
    const body = (req.body || {}) as CreateNotificationInput;
    const title = String(body.title || '').trim();
    const messageBody = String(body.body ?? body.message ?? '').trim();
    if (!title || !messageBody) {
      return res.status(400).json({ error: 'Title and message/body required' });
    }

    if (body.idempotencyKey) {
      const existing = (store.notifications as RichNotificationRecord[]).find(
        (n) => n && n.idempotencyKey === String(body.idempotencyKey).trim(),
      );
      if (existing) {
        return res.json({ success: true, deduplicated: true, notification: existing });
      }
    }

    if (body.dryRun) {
      const preview = await previewAudienceSegment(
        store,
        body.target?.segment || { platforms: body.target?.platforms, category: body.category },
        getMusicIndex(),
        { sampleLimit: 10, devicePlatformsByUser: await getUserPlatformMap() },
      );
      return res.json({ success: true, dryRun: true, preview });
    }

    const adminUser = (req.session as { adminUser?: { username?: string } } | undefined)?.adminUser?.username || 'admin';
    const note = buildRichNotification({ ...body, title, body: messageBody, createdBy: adminUser });
    store.notifications.unshift(note);
    await store.saveNotifications();

    if (note.status === 'scheduled') {
      void logActivity(req, 'Schedule Notification', { id: note.id, title: note.title, scheduledAt: note.scheduledAt });
      return res.json({ success: true, scheduled: true, notification: note });
    }

    const executed = await executeNotificationDelivery(ctx, note.id);
    void logActivity(req, 'Create Notification', {
      id: note.id,
      title: note.title,
      channels: note.channels,
      targetMode: note.target.mode,
      pushAccepted: executed?.pushSummary.accepted ?? 0,
      pushFailed: executed?.pushSummary.failed ?? 0,
    });
    res.json({ success: true, notification: executed || note });
  };

  app.post('/api/admin/notifications', adminAuthenticate, handleCreateOrSend);
  app.post('/api/admin/notifications/send', adminAuthenticate, handleCreateOrSend);

  app.put('/api/admin/notifications/:id', adminAuthenticate, async (req, res) => {
    const { id } = req.params;
    const index = store.notifications.findIndex((n) => n.id === id);
    if (index === -1) return res.status(404).json({ error: 'Notification not found' });
    const prev = store.notifications[index] as RichNotificationRecord;
    const nextBody = req.body?.body ?? req.body?.message ?? prev.body ?? prev.message;
    const nextImage = req.body?.imageUrl !== undefined || req.body?.image !== undefined
      ? sanitizeImageUrl(req.body?.imageUrl ?? req.body?.image)
      : prev.imageUrl;
    const nextAction = req.body?.actionUrl !== undefined
      ? sanitizeHttpOrRelativeUrl(req.body?.actionUrl)
      : prev.actionUrl;
    const nextDeepLink = req.body?.deepLink !== undefined
      ? sanitizeDeepLink(req.body?.deepLink)
      : prev.deepLink;
    store.notifications[index] = {
      ...prev,
      title: String(req.body?.title || prev.title).slice(0, 160),
      message: String(nextBody).slice(0, 2000),
      body: String(nextBody).slice(0, 2000),
      type: String(req.body?.type || prev.type).slice(0, 32),
      category: req.body?.category || prev.category,
      priority: req.body?.priority || prev.priority,
      imageUrl: nextImage,
      image: nextImage,
      actionUrl: nextAction,
      deepLink: nextDeepLink,
      expiresAt: req.body?.expiresAt !== undefined && Number.isFinite(Number(req.body.expiresAt))
        ? Number(req.body.expiresAt)
        : prev.expiresAt,
      updatedAt: Date.now(),
    };
    await store.saveNotifications();
    deps.emitSync?.({ type: 'sync' });
    res.json({ success: true, notification: store.notifications[index] });
  });

  app.delete('/api/admin/notifications/:id', adminAuthenticate, async (req, res) => {
    const { id } = req.params;
    const index = store.notifications.findIndex((n) => n.id === id);
    if (index === -1) return res.status(404).json({ error: 'Notification not found' });
    store.notifications.splice(index, 1);
    await store.saveNotifications();
    deps.emitSync?.({ type: 'sync' });
    res.json({ success: true });
  });

  app.post('/api/admin/notifications/:id/cancel', adminAuthenticate, async (req, res) => {
    const note = store.notifications.find((n) => n.id === req.params.id) as RichNotificationRecord | undefined;
    if (!note) return res.status(404).json({ error: 'Notification not found' });
    if (note.status === 'sent' || note.status === 'partially_failed') {
      return res.status(409).json({ error: 'Notification already executed' });
    }
    note.status = 'cancelled';
    note.inAppStatus = 'cancelled';
    note.cancelledAt = Date.now();
    await store.saveNotifications();
    void logActivity(req, 'Cancel Notification', { id: note.id });
    res.json({ success: true, notification: note });
  });

  app.post('/api/admin/notifications/:id/retry', adminAuthenticate, async (req, res) => {
    const result = await retryFailedNotificationDeliveries(ctx, String(req.params.id || ''));
    if (!result) return res.status(404).json({ error: 'Notification not found' });
    void logActivity(req, 'Retry Notification', { id: req.params.id, ...result });
    res.json({ success: true, ...result });
  });

  app.post('/api/admin/notifications/:id/resend', adminAuthenticate, async (req, res) => {
    const note = store.notifications.find((n) => n.id === req.params.id) as RichNotificationRecord | undefined;
    if (!note) return res.status(404).json({ error: 'Notification not found' });
    const executed = await executeNotificationDelivery(ctx, note.id);
    res.json({ success: true, notification: executed || note });
  });

  return {
    runSchedulerTick: () => processDueScheduledNotifications(ctx),
  };
}
