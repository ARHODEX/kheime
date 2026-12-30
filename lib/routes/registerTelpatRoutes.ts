import crypto from 'crypto';
import type { Express, RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { trustedRateLimitKeyGenerator } from '../security/clientIp';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import type { TelpatController } from '../realtime/socketHandlers';
import {
  appendTelpatPolicyAudit,
  evaluateTelpatAccess,
  getTelpatPolicy,
  normalizeTelpatUsername,
  validateAndMergeTelpatPolicy,
} from '../services/telpatPolicy';

export type ScheduledCeremonyRecord = {
  id: string;
  title: string;
  hostDisplayName: string;
  hostUsername?: string;
  scheduledAt: number;
  occasion: string;
  description?: string;
  activeRoomId?: string | null;
  status: 'scheduled' | 'live' | 'ended';
  createdAt: number;
  createdBy?: string;
};

const CEREMONIES_DOC_ID = 'telpat_scheduled_ceremonies';

export type TelpatRouteDeps = {
  store: MontiboxDataStore;
  adminAuthenticate: RequestHandler;
  ownerAuthenticate: RequestHandler;
  telpat: TelpatController;
  logActivity?: (req: any, action: string, details?: string) => void;
};

/**
 * Registers public discovery/preview REST endpoints and Admin moderation/control endpoints
 * for the Telpat collaborative listening module.
 */
export function registerTelpatRoutes(app: Express, deps: TelpatRouteDeps): void {
  const { store, adminAuthenticate, ownerAuthenticate, telpat, logActivity } = deps;

  const loadCeremoniesSynced = async (): Promise<ScheduledCeremonyRecord[]> => {
    const doc = await store.loadAppDocument<{ items?: ScheduledCeremonyRecord[] }>(CEREMONIES_DOC_ID).catch(() => null);
    const items: ScheduledCeremonyRecord[] = Array.isArray(doc?.items) ? [...doc.items] : [];
    const now = Date.now();
    let changed = false;

    for (const c of items) {
      if (c.status === 'live' && c.activeRoomId) {
        const preview = await telpat.getPublicRoomPreview(c.activeRoomId, true).catch(() => null);
        if (!preview || preview.status === 'closed') {
          c.status = 'ended';
          c.activeRoomId = null;
          changed = true;
        }
      } else if (
        c.status === 'scheduled' &&
        c.scheduledAt <= now &&
        now - c.scheduledAt < 4 * 3600_000 &&
        telpat.getPolicy().enabled &&
        !telpat.getPolicy().maintenanceMode
      ) {
        const launched = await telpat.createScheduledCeremonyRoom({
          ceremonyId: c.id,
          title: c.title,
          hostDisplayName: c.hostDisplayName,
          hostUsername: c.hostUsername,
          occasion: c.occasion,
        }).catch(() => ({ ok: false as const }));
        if (launched.ok && launched.roomId) {
          c.status = 'live';
          c.activeRoomId = launched.roomId;
          changed = true;
        }
      }
    }

    if (changed) {
      await store.saveAppDocument(CEREMONIES_DOC_ID, { items }).catch(() => undefined);
    }
    return items.sort((a, b) => a.scheduledAt - b.scheduledAt);
  };

  const getActorUsername = (req: any): string =>
    String(req?.session?.adminUsername || req?.session?.user?.username || 'admin');

  const getSessionUsername = (req: any): string | null => {
    const raw = req?.user?.username || req?.session?.user?.username || req?.session?.adminUsername || null;
    return raw ? String(raw) : null;
  };

  const isAdminSession = (req: any): boolean =>
    Boolean(req?.session?.admin === true || req?.session?.user?.isAdmin === true);

  const publicDiscoveryLimiter = rateLimit({
    windowMs: 60_000,
    max: Math.max(20, Number(process.env.TELPAT_PUBLIC_RATE_LIMIT || 60)),
    keyGenerator: trustedRateLimitKeyGenerator,
    validate: { keyGeneratorIpFallback: false },
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, message: 'تعداد درخواست‌ها زیاد است. کمی بعد دوباره تلاش کنید.' },
  });

  const roomPreviewLimiter = rateLimit({
    windowMs: 60_000,
    max: Math.max(10, Number(process.env.TELPAT_PREVIEW_RATE_LIMIT || 20)),
    keyGenerator: trustedRateLimitKeyGenerator,
    validate: { keyGeneratorIpFallback: false },
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, message: 'تعداد بررسی کد اتاق زیاد است. کمی بعد دوباره تلاش کنید.' },
  });

  // --- Public listener access status, discovery & invite preview ---

  app.get('/api/telpat/access-status', publicDiscoveryLimiter, (req, res) => {
    const policy = telpat.getPolicy();
    const username = getSessionUsername(req);
    const discover = evaluateTelpatAccess(policy, username, 'discover');
    const create = evaluateTelpatAccess(policy, username, 'create');
    const join = evaluateTelpatAccess(policy, username, 'join');
    res.json({
      ok: true,
      enabled: policy.enabled && policy.accessMode !== 'disabled',
      maintenanceMode: policy.maintenanceMode,
      allowCreate: create.allowed,
      allowJoin: join.allowed,
      allowed: discover.allowed,
      code: create.allowed ? 'OK' : create.code,
      reason: create.allowed ? 'دسترسی مجاز است.' : create.reason,
      unavailableMessage: policy.unavailableMessage,
      chatEnabled: policy.chatEnabled,
    });
  });

  app.get('/api/telpat/public', publicDiscoveryLimiter, async (req, res) => {
    try {
      const policy = telpat.getPolicy();
      const username = getSessionUsername(req);
      const discover = evaluateTelpatAccess(policy, username, 'discover');
      if (!discover.allowed) {
        res.json({
          ok: true,
          discoveryEnabled: false,
          telpatEnabled: policy.enabled && policy.accessMode !== 'disabled',
          maintenanceMode: policy.maintenanceMode,
          unavailableMessage: discover.reason,
          rooms: [],
          capacity: {
            maxRooms: telpat.getTelpatMaxOpenRooms(),
            activeRooms: 0,
            openSlots: 0,
          },
        });
        return;
      }
      const [rooms, maxRooms, activeRooms, activeRoom, allCeremonies] = await Promise.all([
        telpat.getPublicJamList(),
        Promise.resolve(telpat.getTelpatMaxOpenRooms()),
        telpat.countOpenJamRooms(),
        username ? telpat.findActiveRoomForUsername(username) : Promise.resolve(null),
        loadCeremoniesSynced(),
      ]);
      const now = Date.now();
      const visibleCeremonies = allCeremonies.filter(
        (c) => c.status === 'live' || (c.status === 'scheduled' && c.scheduledAt > now - 3600_000),
      );
      res.json({
        ok: true,
        discoveryEnabled: store.appConfig.publicTelpatDiscoveryEnabled !== false,
        telpatEnabled: policy.enabled,
        maintenanceMode: policy.maintenanceMode,
        allowCreate: policy.allowCreate,
        allowJoin: policy.allowJoin,
        activeRoomId: activeRoom?.id || null,
        activeRoomIsHost: Boolean(activeRoom?.isHost),
        rooms,
        ceremonies: visibleCeremonies,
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
      const admin = isAdminSession(req);
      if (!admin) {
        const policy = telpat.getPolicy();
        const decision = evaluateTelpatAccess(policy, getSessionUsername(req), 'discover');
        if (!decision.allowed) {
          res.status(403).json({ ok: false, code: decision.code, message: decision.reason });
          return;
        }
      }
      const preview = await telpat.getPublicRoomPreview(String(req.params.jamId || ''), admin);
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

  // --- Admin monitoring, metrics & room details ---

  app.get('/api/admin/spotify-jams/rooms', adminAuthenticate, async (_req, res) => {
    try {
      const [rooms, metrics] = await Promise.all([
        telpat.getSpotifyJamSummaries(),
        telpat.getRealMetrics(),
      ]);
      const maxRooms = telpat.getTelpatMaxOpenRooms();
      res.json({
        rooms,
        metrics,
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

  app.get('/api/admin/telpat/rooms/:jamId', adminAuthenticate, async (req, res) => {
    try {
      const detail = await telpat.getRoomDetail(String(req.params.jamId || ''));
      if (!detail) {
        res.status(404).json({ message: 'اتاق تِلپَت یافت نشد یا بسته شده است.' });
        return;
      }
      res.json({ room: detail });
    } catch (error) {
      console.error('[Telpat] GET room detail failed', error);
      res.status(500).json({ message: 'دریافت جزئیات اتاق با خطا مواجه شد.' });
    }
  });

  app.get('/api/admin/telpat/metrics', adminAuthenticate, async (_req, res) => {
    try {
      const metrics = await telpat.getRealMetrics();
      const maxRooms = telpat.getTelpatMaxOpenRooms();
      res.json({
        ...metrics,
        maxRooms,
        openSlots: Math.max(0, maxRooms - metrics.totalActive),
        policy: telpat.getPolicy(),
        storageMode: telpat.getStorageMode(),
        storeHealth: telpat.getStoreHealth(),
      });
    } catch (error) {
      console.error('[Telpat] GET metrics failed', error);
      res.status(500).json({ message: 'دریافت آمار تِلپَت با خطا مواجه شد.' });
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

  // --- Room moderation actions ---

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

  app.post('/api/admin/spotify-jams/rooms/:jamId/lock', ownerAuthenticate, async (req, res) => {
    try {
      const jamId = String(req.params.jamId || '').toUpperCase().trim();
      const locked = Boolean(req.body?.locked);
      const actor = getActorUsername(req);
      const outcome = await telpat.setRoomLocked(jamId, locked, actor);
      if (!outcome.ok) {
        res.status(404).json({ message: outcome.error || 'اتاق یافت نشد.' });
        return;
      }
      logActivity?.(req, locked ? 'Telpat Room Locked' : 'Telpat Room Unlocked', `Room ${jamId}`);
      res.json({ success: true, locked: outcome.locked });
    } catch (error) {
      console.error('[Telpat] POST lock failed', error);
      res.status(500).json({ message: 'تغییر وضعیت قفل اتاق با خطا مواجه شد.' });
    }
  });

  app.post('/api/admin/spotify-jams/rooms/:jamId/kick', ownerAuthenticate, async (req, res) => {
    try {
      const jamId = String(req.params.jamId || '').toUpperCase().trim();
      const username = String(req.body?.username || '').trim();
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : undefined;
      if (!username) {
        res.status(400).json({ message: 'نام کاربری عضو الزامی است.' });
        return;
      }
      const outcome = await telpat.kickMember(jamId, username, getActorUsername(req), reason);
      if (!outcome.ok) {
        res.status(404).json({ message: outcome.error || 'عملیات ناموفق بود.' });
        return;
      }
      logActivity?.(req, 'Telpat Kick Member', `Room ${jamId}: ${username}`);
      res.json({ success: true });
    } catch (error) {
      console.error('[Telpat] POST kick failed', error);
      res.status(500).json({ message: 'اخراج عضو با خطا مواجه شد.' });
    }
  });

  app.post('/api/admin/spotify-jams/rooms/:jamId/transfer-host', ownerAuthenticate, async (req, res) => {
    try {
      const jamId = String(req.params.jamId || '').toUpperCase().trim();
      const nextHostUsername = String(req.body?.nextHostUsername || '').trim();
      if (!nextHostUsername) {
        res.status(400).json({ message: 'نام کاربری میزبان جدید الزامی است.' });
        return;
      }
      const outcome = await telpat.transferHost(jamId, nextHostUsername, getActorUsername(req));
      if (!outcome.ok) {
        res.status(404).json({ message: outcome.error || 'انتقال میزبانی ناموفق بود.' });
        return;
      }
      logActivity?.(req, 'Telpat Transfer Host', `Room ${jamId} -> ${nextHostUsername}`);
      res.json({ success: true });
    } catch (error) {
      console.error('[Telpat] POST transfer-host failed', error);
      res.status(500).json({ message: 'انتقال میزبانی با خطا مواجه شد.' });
    }
  });

  app.post('/api/admin/spotify-jams/rooms/:jamId/clear-queue', ownerAuthenticate, async (req, res) => {
    try {
      const jamId = String(req.params.jamId || '').toUpperCase().trim();
      const outcome = await telpat.clearQueue(jamId, getActorUsername(req));
      if (!outcome.ok) {
        res.status(404).json({ message: outcome.error || 'اتاق یافت نشد.' });
        return;
      }
      logActivity?.(req, 'Telpat Clear Queue', `Room ${jamId} (${outcome.clearedCount || 0} tracks)`);
      res.json({ success: true, clearedCount: outcome.clearedCount || 0 });
    } catch (error) {
      console.error('[Telpat] POST clear-queue failed', error);
      res.status(500).json({ message: 'پاک‌سازی صف با خطا مواجه شد.' });
    }
  });

  // --- Policy & Global Controls ---

  app.get('/api/admin/telpat/settings', adminAuthenticate, async (_req, res) => {
    try {
      const activeRooms = await telpat.countOpenJamRooms();
      const maxRooms = telpat.getTelpatMaxOpenRooms();
      res.json({
        maxRooms,
        activeRooms,
        openSlots: Math.max(0, maxRooms - activeRooms),
        publicTelpatDiscoveryEnabled: store.appConfig.publicTelpatDiscoveryEnabled !== false,
        policy: telpat.getPolicy(),
        storageMode: telpat.getStorageMode(),
        storeHealth: telpat.getStoreHealth(),
      });
    } catch (error) {
      console.error('[Telpat] GET /api/admin/telpat/settings failed', error);
      res.status(500).json({ message: 'دریافت تنظیمات تِلپَت با خطا مواجه شد.' });
    }
  });

  app.get('/api/admin/telpat/policy', adminAuthenticate, (_req, res) => {
    res.json({
      policy: telpat.getPolicy(),
      publicTelpatDiscoveryEnabled: store.appConfig.publicTelpatDiscoveryEnabled !== false,
      telpatMaxOpenRooms: telpat.getTelpatMaxOpenRooms(),
    });
  });

  app.put('/api/admin/telpat/policy', ownerAuthenticate, async (req, res) => {
    try {
      const patch = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const prev = getTelpatPolicy(store.appConfig as Record<string, any>);
      let next = validateAndMergeTelpatPolicy(prev, patch);
      const actor = getActorUsername(req);
      next = appendTelpatPolicyAudit(next, {
        actor,
        action: 'policy.update',
        target: 'global',
        reason: `enabled=${next.enabled}, maintenance=${next.maintenanceMode}, mode=${next.accessMode}, shutdown=${next.shutdownPolicy}`,
      });
      store.appConfig.telpatPolicy = next;
      await store.saveAppConfigAsync();
      const effect = await telpat.applyGlobalPolicyChange(prev, next, actor);
      logActivity?.(req, 'Telpat Policy Updated', `enabled=${next.enabled}, mode=${next.accessMode}, affected=${effect.affectedRooms}`);
      res.json({ success: true, policy: next, affectedRooms: effect.affectedRooms });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ذخیره سیاست تِلپَت با خطا مواجه شد.';
      res.status(400).json({ message: msg });
    }
  });

  // --- Selective User Access Management ---

  app.get('/api/admin/telpat/access', adminAuthenticate, (_req, res) => {
    const policy = telpat.getPolicy();
    res.json({
      accessMode: policy.accessMode,
      allowlist: policy.allowlist,
      denylist: policy.denylist,
      userExpiry: policy.userExpiry,
      accessAudit: policy.accessAudit,
    });
  });

  app.get('/api/admin/telpat/access/check', adminAuthenticate, (req, res) => {
    const username = normalizeTelpatUsername(req.query.username);
    if (!username) {
      res.status(400).json({ message: 'نام کاربری الزامی است.' });
      return;
    }
    const policy = telpat.getPolicy();
    const createDecision = evaluateTelpatAccess(policy, username, 'create');
    const joinDecision = evaluateTelpatAccess(policy, username, 'join');
    res.json({
      username,
      inAllowlist: policy.allowlist.includes(username),
      inDenylist: policy.denylist.includes(username),
      expiry: policy.userExpiry[username] || null,
      create: createDecision,
      join: joinDecision,
    });
  });

  app.post('/api/admin/telpat/access/user', ownerAuthenticate, async (req, res) => {
    try {
      const username = normalizeTelpatUsername(req.body?.username);
      const listAction = String(req.body?.action || '').trim();
      const note = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 160) : undefined;
      if (!username) {
        res.status(400).json({ message: 'نام کاربری معتبر الزامی است.' });
        return;
      }
      if (!['allow', 'deny', 'remove_allow', 'remove_deny', 'clear_expiry'].includes(listAction)) {
        res.status(400).json({ message: 'عملیات دسترسی نامعتبر است.' });
        return;
      }
      const prev = getTelpatPolicy(store.appConfig as Record<string, any>);
      const allow = new Set(prev.allowlist);
      const deny = new Set(prev.denylist);
      const expiry = { ...prev.userExpiry };

      if (listAction === 'allow') {
        allow.add(username);
        deny.delete(username);
        if (req.body?.expiresAt !== undefined) {
          const ts = Number(req.body.expiresAt);
          if (Number.isFinite(ts) && ts > 0) expiry[username] = ts;
          else delete expiry[username];
        }
      } else if (listAction === 'deny') {
        deny.add(username);
        allow.delete(username);
        delete expiry[username];
      } else if (listAction === 'remove_allow') {
        allow.delete(username);
        delete expiry[username];
      } else if (listAction === 'remove_deny') {
        deny.delete(username);
      } else if (listAction === 'clear_expiry') {
        delete expiry[username];
      }

      const actor = getActorUsername(req);
      let next = {
        ...prev,
        allowlist: Array.from(allow),
        denylist: Array.from(deny),
        userExpiry: expiry,
      };
      next = appendTelpatPolicyAudit(next, {
        actor,
        action: `access.${listAction}`,
        target: username,
        reason: note,
      });
      store.appConfig.telpatPolicy = next;
      await store.saveAppConfigAsync();
      logActivity?.(req, 'Telpat User Access Updated', `${listAction} ${username}`);
      res.json({
        success: true,
        accessMode: next.accessMode,
        allowlist: next.allowlist,
        denylist: next.denylist,
        userExpiry: next.userExpiry,
        accessAudit: next.accessAudit,
      });
    } catch (error) {
      console.error('[Telpat] POST access/user failed', error);
      res.status(500).json({ message: 'به‌روزرسانی دسترسی کاربر با خطا مواجه شد.' });
    }
  });

  app.get('/api/admin/telpat/users/search', adminAuthenticate, async (req, res) => {
    try {
      const q = String(req.query.q || '').trim().toLowerCase();
      if (!q) {
        res.json({ users: [] });
        return;
      }
      const policy = telpat.getPolicy();
      const usernames = await store.listUsernames();
      const matches = [];
      for (const rawName of usernames) {
        const row = await store.getUserRow(rawName).catch(() => null);
        if (!row) continue;
        const uname = normalizeTelpatUsername(row.username);
        const displayName = String(row.profile?.displayName || row.username || '').trim();
        if (!uname.includes(q) && !displayName.toLowerCase().includes(q)) continue;
        const evalCreate = evaluateTelpatAccess(policy, uname, 'create');
        matches.push({
          username: row.username,
          displayName,
          isArtist: Boolean(row.profile?.isArtist),
          inAllowlist: policy.allowlist.includes(uname),
          inDenylist: policy.denylist.includes(uname),
          expiry: policy.userExpiry[uname] || null,
          eligible: evalCreate.allowed,
          code: evalCreate.code,
          reason: evalCreate.reason,
        });
        if (matches.length >= 25) break;
      }
      res.json({ users: matches });
    } catch (error) {
      console.error('[Telpat] GET users/search failed', error);
      res.status(500).json({ message: 'جستجوی کاربران با خطا مواجه شد.' });
    }
  });

  app.post('/api/admin/telpat-capacity', ownerAuthenticate, async (req, res) => {
    try {
      const raw = Number(req.body?.maxRooms);
      if (!Number.isFinite(raw) || raw < 1 || raw > 500) {
        res.status(400).json({ message: 'ظرفیت باید عددی بین ۱ تا ۵۰۰ باشد.' });
        return;
      }
      const maxRooms = Math.floor(raw);
      store.appConfig.telpatMaxOpenRooms = maxRooms;
      await store.saveAppConfigAsync();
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

  app.post('/api/admin/telpat-discovery', ownerAuthenticate, async (req, res) => {
    try {
      const enabled = Boolean(req.body?.enabled);
      store.appConfig.publicTelpatDiscoveryEnabled = enabled;
      await store.saveAppConfigAsync();
      await telpat.broadcastPublicJamList();
      await telpat.emitSpotifyJamAdminUpdate();
      logActivity?.(req, 'Telpat Discovery Updated', `enabled=${enabled}`);
      res.json({ success: true, publicTelpatDiscoveryEnabled: enabled });
    } catch (error) {
      console.error('[Telpat] POST /api/admin/telpat-discovery failed', error);
      res.status(500).json({ message: 'ذخیره تنظیمات نمایش اتاق‌های عمومی با خطا مواجه شد.' });
    }
  });

  // --- Scheduled Public Heyat Ceremonies ---

  app.get('/api/admin/telpat/ceremonies', adminAuthenticate, async (_req, res) => {
    try {
      const ceremonies = await loadCeremoniesSynced();
      res.json({ ceremonies });
    } catch (error) {
      console.error('[Telpat] GET ceremonies failed', error);
      res.status(500).json({ message: 'دریافت فهرست مراسم‌های زمان‌بندی‌شده ناموفق بود.' });
    }
  });

  app.post('/api/admin/telpat/ceremonies', adminAuthenticate, async (req, res) => {
    try {
      const title = String(req.body?.title || '').trim().slice(0, 140);
      const hostDisplayName = String(req.body?.hostDisplayName || '').trim().slice(0, 80);
      const hostUsername = String(req.body?.hostUsername || '').trim().slice(0, 64) || undefined;
      const occasion = String(req.body?.occasion || 'general').trim().slice(0, 60) || 'general';
      const description = String(req.body?.description || '').trim().slice(0, 280) || undefined;
      const scheduledAt = Number(req.body?.scheduledAt);

      if (!title || !hostDisplayName || !Number.isFinite(scheduledAt) || scheduledAt <= 0) {
        res.status(400).json({ message: 'عنوان مراسم، نام مداح/میزبان و زمان شروع معتبر الزامی است.' });
        return;
      }

      const items = await loadCeremoniesSynced();
      const record: ScheduledCeremonyRecord = {
        id: crypto.randomUUID(),
        title,
        hostDisplayName,
        hostUsername,
        scheduledAt,
        occasion,
        description,
        activeRoomId: null,
        status: 'scheduled',
        createdAt: Date.now(),
        createdBy: getActorUsername(req),
      };
      items.push(record);
      await store.saveAppDocument(CEREMONIES_DOC_ID, { items });
      logActivity?.(req, 'Telpat Ceremony Scheduled', `${title} (${hostDisplayName})`);
      res.json({ success: true, ceremony: record });
    } catch (error) {
      console.error('[Telpat] POST ceremony failed', error);
      res.status(500).json({ message: 'ثبت مراسم زمان‌بندی‌شده با خطا مواجه شد.' });
    }
  });

  app.post('/api/admin/telpat/ceremonies/:id/launch', adminAuthenticate, async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const items = await loadCeremoniesSynced();
      const idx = items.findIndex((c) => c.id === id);
      if (idx === -1) {
        res.status(404).json({ message: 'مراسم یافت نشد.' });
        return;
      }
      const ceremony = items[idx];
      const launched = await telpat.createScheduledCeremonyRoom({
        ceremonyId: ceremony.id,
        title: ceremony.title,
        hostDisplayName: ceremony.hostDisplayName,
        hostUsername: ceremony.hostUsername || getActorUsername(req),
        occasion: ceremony.occasion,
      });
      if (!launched.ok || !launched.roomId) {
        res.status(400).json({ message: launched.error || 'شروع مراسم ناموفق بود.' });
        return;
      }
      ceremony.status = 'live';
      ceremony.activeRoomId = launched.roomId;
      await store.saveAppDocument(CEREMONIES_DOC_ID, { items });
      logActivity?.(req, 'Telpat Ceremony Launched', `${ceremony.title} -> Room ${launched.roomId}`);
      res.json({ success: true, ceremony, roomId: launched.roomId });
    } catch (error) {
      console.error('[Telpat] POST ceremony launch failed', error);
      res.status(500).json({ message: 'راه‌اندازی مراسم با خطا مواجه شد.' });
    }
  });

  app.delete('/api/admin/telpat/ceremonies/:id', adminAuthenticate, async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const items = await loadCeremoniesSynced();
      const next = items.filter((c) => c.id !== id);
      await store.saveAppDocument(CEREMONIES_DOC_ID, { items: next });
      logActivity?.(req, 'Telpat Ceremony Deleted', id);
      res.json({ success: true });
    } catch (error) {
      console.error('[Telpat] DELETE ceremony failed', error);
      res.status(500).json({ message: 'حذف مراسم با خطا مواجه شد.' });
    }
  });
}

