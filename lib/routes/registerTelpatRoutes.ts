import type { Express, RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import type { TelpatController } from '../realtime/socketHandlers';

export type TelpatRouteDeps = {
  store: MontiboxDataStore;
  adminAuthenticate: RequestHandler;
  telpat: TelpatController;
  logActivity?: (req: any, action: string, details?: string) => void;
};

/**
 * Registers public discovery/preview REST endpoints and Admin moderation/settings endpoints
 * for the Telpat collaborative listening module.
 */
export function registerTelpatRoutes(app: Express, deps: TelpatRouteDeps): void {
  const { store, adminAuthenticate, telpat, logActivity } = deps;

  const getActorUsername = (req: any): string =>
    String(req?.session?.adminUsername || req?.session?.user?.username || 'admin');

  const isAdminSession = (req: any): boolean =>
    Boolean(req?.session?.admin === true || req?.session?.user?.isAdmin === true);

  const publicDiscoveryLimiter = rateLimit({
    windowMs: 60_000,
    max: Math.max(20, Number(process.env.TELPAT_PUBLIC_RATE_LIMIT || 60)),
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, message: 'تعداد درخواست‌ها زیاد است. کمی بعد دوباره تلاش کنید.' },
  });

  const roomPreviewLimiter = rateLimit({
    windowMs: 60_000,
    max: Math.max(10, Number(process.env.TELPAT_PREVIEW_RATE_LIMIT || 20)),
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, message: 'تعداد بررسی کد اتاق زیاد است. کمی بعد دوباره تلاش کنید.' },
  });

  // --- Public listener discovery & invite preview ---

  app.get('/api/telpat/public', publicDiscoveryLimiter, async (_req, res) => {
    try {
      const rooms = await telpat.getPublicJamList();
      const maxRooms = telpat.getTelpatMaxOpenRooms();
      const activeRooms = await telpat.countOpenJamRooms();
      res.json({
        ok: true,
        discoveryEnabled: store.appConfig.publicTelpatDiscoveryEnabled !== false,
        rooms,
        capacity: {
          maxRooms,
          activeRooms,
          openSlots: Math.max(0, maxRooms - activeRooms),
        },
      });
    } catch (error) {
      console.error('[Telpat] GET /api/telpat/public failed', error);
      res.status(500).json({ ok: false, message: 'دریافت فهرست اتاق‌های عمومی با خطا مواجه شد.' });
    }
  });

  app.get('/api/telpat/rooms/:jamId', roomPreviewLimiter, async (req, res) => {
    try {
      const preview = await telpat.getPublicRoomPreview(String(req.params.jamId || ''), isAdminSession(req));
      if (!preview) {
        res.status(404).json({ ok: false, message: 'اتاق تِلپَت یافت نشد یا بسته شده است.' });
        return;
      }
      res.json({ ok: true, room: preview });
    } catch (error) {
      console.error('[Telpat] GET /api/telpat/rooms/:jamId failed', error);
      res.status(500).json({ ok: false, message: 'دریافت اطلاعات اتاق با خطا مواجه شد.' });
    }
  });

  // --- Admin monitoring, moderation & settings ---

  app.get('/api/admin/spotify-jams/rooms', adminAuthenticate, async (_req, res) => {
    try {
      const rooms = await telpat.getSpotifyJamSummaries();
      const maxRooms = telpat.getTelpatMaxOpenRooms();
      res.json({
        rooms,
        capacity: {
          maxRooms,
          activeRooms: rooms.length,
          openSlots: Math.max(0, maxRooms - rooms.length),
        },
        discoveryEnabled: store.appConfig.publicTelpatDiscoveryEnabled !== false,
        storageMode: telpat.getStorageMode(),
        storeHealth: telpat.getStoreHealth(),
      });
    } catch (error) {
      console.error('[Telpat] GET /api/admin/spotify-jams/rooms failed', error);
      res.status(500).json({ message: 'دریافت فهرست اتاق‌های تِلپَت با خطا مواجه شد.' });
    }
  });

  app.get('/api/admin/spotify-jams/audit', adminAuthenticate, async (req, res) => {
    try {
      const limit = Math.max(1, Math.min(300, Number(req.query.limit || 100)));
      const auditLogs = await telpat.getAuditLogs(limit);
      res.json({ auditLogs, storageMode: telpat.getStorageMode() });
    } catch (error) {
      console.error('[Telpat] GET /api/admin/spotify-jams/audit failed', error);
      res.status(500).json({ message: 'دریافت گزارش رخدادهای تِلپَت با خطا مواجه شد.' });
    }
  });

  app.post('/api/admin/spotify-jams/rooms/:jamId/notify', adminAuthenticate, async (req, res) => {
    try {
      const jamId = String(req.params.jamId || '').toUpperCase().trim();
      const message = String(req.body?.message || '').trim();
      if (!message) {
        res.status(400).json({ message: 'متن پیام الزامی است.' });
        return;
      }
      const actor = getActorUsername(req);
      const outcome = await telpat.notifyJamRoom(jamId, message, actor);
      if (!outcome.ok) {
        res.status(404).json({ message: outcome.error || 'اتاق تِلپَت یافت نشد.' });
        return;
      }
      logActivity?.(req, 'Telpat Notify', `Room ${jamId}: ${message.slice(0, 120)}`);
      res.json({ success: true });
    } catch (error) {
      console.error('[Telpat] POST notify failed', error);
      res.status(500).json({ message: 'ارسال پیام به اتاق با خطا مواجه شد.' });
    }
  });

  app.post('/api/admin/spotify-jams/rooms/:jamId/set-closing', adminAuthenticate, async (req, res) => {
    try {
      const jamId = String(req.params.jamId || '').toUpperCase().trim();
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : undefined;
      const closingInSeconds = req.body?.closingInSeconds !== undefined
        ? Number(req.body.closingInSeconds)
        : undefined;
      const actor = getActorUsername(req);
      const outcome = await telpat.setJamClosing(jamId, {
        reason,
        closingInSeconds,
        actorUsername: actor,
      });
      if (!outcome.ok) {
        res.status(404).json({ message: outcome.error || 'اتاق تِلپَت یافت نشد.' });
        return;
      }
      logActivity?.(req, 'Telpat Set Closing', `Room ${jamId}${closingInSeconds ? ` (${closingInSeconds}s)` : ''}`);
      res.json({ success: true, closingAt: outcome.closingAt || null });
    } catch (error) {
      console.error('[Telpat] POST set-closing failed', error);
      res.status(500).json({ message: 'تغییر وضعیت بستن اتاق با خطا مواجه شد.' });
    }
  });

  app.post('/api/admin/spotify-jams/rooms/:jamId/close', adminAuthenticate, async (req, res) => {
    try {
      const jamId = String(req.params.jamId || '').toUpperCase().trim();
      const reason = String(req.body?.reason || 'اتاق تِلپَت توسط مدیر بسته شد.').trim();
      const existed = await telpat.finalizeJamClose(jamId, reason, 'spotify_jam.admin_close');
      logActivity?.(req, 'Telpat Force Close', `Room ${jamId}: ${reason.slice(0, 120)}`);
      res.json({ success: true, alreadyClosed: !existed });
    } catch (error) {
      console.error('[Telpat] POST close failed', error);
      res.status(500).json({ message: 'بستن اتاق با خطا مواجه شد.' });
    }
  });

  app.get('/api/admin/telpat/settings', adminAuthenticate, async (_req, res) => {
    try {
      const activeRooms = await telpat.countOpenJamRooms();
      const maxRooms = telpat.getTelpatMaxOpenRooms();
      res.json({
        maxRooms,
        activeRooms,
        openSlots: Math.max(0, maxRooms - activeRooms),
        publicTelpatDiscoveryEnabled: store.appConfig.publicTelpatDiscoveryEnabled !== false,
        storageMode: telpat.getStorageMode(),
        storeHealth: telpat.getStoreHealth(),
      });
    } catch (error) {
      console.error('[Telpat] GET /api/admin/telpat/settings failed', error);
      res.status(500).json({ message: 'دریافت تنظیمات تِلپَت با خطا مواجه شد.' });
    }
  });

  app.post('/api/admin/telpat-capacity', adminAuthenticate, async (req, res) => {
    try {
      const raw = Number(req.body?.maxRooms);
      if (!Number.isFinite(raw) || raw < 1 || raw > 500) {
        res.status(400).json({ message: 'ظرفیت باید عددی بین ۱ تا ۵۰۰ باشد.' });
        return;
      }
      const maxRooms = Math.floor(raw);
      store.appConfig.telpatMaxOpenRooms = maxRooms;
      await store.saveAppConfig();
      await telpat.emitSpotifyJamAdminUpdate();
      const activeRooms = await telpat.countOpenJamRooms();
      logActivity?.(req, 'Telpat Capacity Updated', `maxRooms=${maxRooms}`);
      res.json({
        success: true,
        capacity: {
          maxRooms,
          activeRooms,
          openSlots: Math.max(0, maxRooms - activeRooms),
        },
      });
    } catch (error) {
      console.error('[Telpat] POST /api/admin/telpat-capacity failed', error);
      res.status(500).json({ message: 'ذخیره ظرفیت تِلپَت با خطا مواجه شد.' });
    }
  });

  app.post('/api/admin/telpat-discovery', adminAuthenticate, async (req, res) => {
    try {
      const enabled = Boolean(req.body?.enabled);
      store.appConfig.publicTelpatDiscoveryEnabled = enabled;
      await store.saveAppConfig();
      await telpat.broadcastPublicJamList();
      await telpat.emitSpotifyJamAdminUpdate();
      logActivity?.(req, 'Telpat Discovery Updated', `enabled=${enabled}`);
      res.json({ success: true, publicTelpatDiscoveryEnabled: enabled });
    } catch (error) {
      console.error('[Telpat] POST /api/admin/telpat-discovery failed', error);
      res.status(500).json({ message: 'ذخیره تنظیمات نمایش اتاق‌های عمومی با خطا مواجه شد.' });
    }
  });
}
