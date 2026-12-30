import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import type { Server } from 'socket.io';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import type { TelpatController } from '../realtime/socketHandlers';
import {
  addPublicJam,
  deleteJamChatHistory,
  deleteJamSession,
  getJamChatHistory,
  getJamSession,
  pushJamAudit,
  removePublicJam,
  saveJamChatMessage,
  saveJamSession,
} from '../persistence/telpatStore';
import { evaluateTelpatAccess, normalizeTelpatUsername } from '../services/telpatPolicy';

export type MahfelApiRouteDeps = {
  store: MontiboxDataStore;
  io: Server;
  telpat: TelpatController;
  getMusicIndex?: () => Record<string, any>[];
};

type AuthedUser = {
  username: string;
  displayName: string;
  profilePic: string | null;
  isAdmin: boolean;
};

const MAX_QUEUE_LEN = 100;
const MAX_CHAT_HISTORY = 120;
const MAX_CHAT_LEN = 500;
const SAFE_ROOM_ID_RE = /^[A-Z0-9_-]{3,32}$/;

function resolveRequestUser(req: Request): AuthedUser | null {
  const r = req as any;
  const session = r.session;
  const userObj = r.user || session?.user;
  if (userObj && typeof userObj === 'object') {
    const username = normalizeTelpatUsername(userObj.username || '');
    if (username) {
      return {
        username,
        displayName: String(userObj.displayName || userObj.name || username).trim().slice(0, 80) || username,
        profilePic: typeof userObj.profilePic === 'string' && userObj.profilePic.trim() ? userObj.profilePic.trim().slice(0, 400) : null,
        isAdmin: Boolean(userObj.isAdmin || session?.admin === true || ['admin', 'owner'].includes(String(userObj.role || '').toLowerCase())),
      };
    }
  }
  if (session?.admin === true) {
    const username = normalizeTelpatUsername(session.adminUsername || 'admin') || 'admin';
    return {
      username,
      displayName: String(session.adminDisplayName || 'مدیر خیمه').trim().slice(0, 80) || 'مدیر خیمه',
      profilePic: null,
      isAdmin: true,
    };
  }
  return null;
}

function normalizeRoomId(raw: unknown): string {
  return String(raw || '').toUpperCase().trim();
}

function sanitizeTrackInput(raw: any): Record<string, any> | null {
  if (!raw || typeof raw !== 'object') return null;
  const trackPath = String(raw.path || '').trim().slice(0, 800);
  if (!trackPath) return null;
  return {
    path: trackPath,
    name: String(raw.name || raw.title || 'نوای بدون نام').trim().slice(0, 300),
    title: String(raw.title || raw.name || 'نوای بدون نام').trim().slice(0, 300),
    artist: String(raw.artist || 'ناشناس').trim().slice(0, 300),
    cover: typeof raw.cover === 'string' && raw.cover.trim() ? raw.cover.trim().slice(0, 500) : null,
    duration: Number.isFinite(Number(raw.duration)) ? Math.max(0, Number(raw.duration)) : 0,
  };
}

function canUserControlPlayback(session: any, user: AuthedUser): boolean {
  if (user.isAdmin) return true;
  if (normalizeTelpatUsername(session.hostUsername) === user.username) return true;
  const mode = String(session.controlMode || (session.allowMemberControl ? 'all' : 'host'));
  if (mode === 'all') return true;
  if (mode === 'selected') {
    const controllers = Array.isArray(session.controllers) ? session.controllers : [];
    return controllers.map((u: string) => normalizeTelpatUsername(u)).includes(user.username);
  }
  return false;
}

function isUserInRoom(session: any, username: string): boolean {
  if (normalizeTelpatUsername(session.hostUsername) === username) return true;
  const members = Array.isArray(session.members) ? session.members : [];
  return members.some((m: any) => normalizeTelpatUsername(m?.username) === username);
}

function emitRoomSync(io: Server, jamId: string, event: string, payload: any): void {
  const room = `jam:${jamId}`;
  io.to(room).emit(event, payload);
  // Dual-emit Mahfel alias event for new mobile clients while keeping jam:* backward compatible.
  if (event.startsWith('jam:')) {
    io.to(room).emit(`mahfel:${event.slice(4)}`, payload);
  }
}

function serializeRoom(session: any) {
  return {
    id: session.id,
    title: session.title || `محفل ${session.hostDisplayName || session.hostUsername}`,
    hostUsername: session.hostUsername,
    hostDisplayName: session.hostDisplayName || session.hostUsername,
    hostProfilePic: session.hostProfilePic || null,
    isPublic: Boolean(session.isPublic),
    locked: Boolean(session.locked),
    controlMode: session.controlMode || (session.allowMemberControl ? 'all' : 'host'),
    allowMemberControl: Boolean(session.allowMemberControl),
    controllers: Array.isArray(session.controllers) ? session.controllers : [],
    currentTrack: session.currentTrack || null,
    isPlaying: Boolean(session.isPlaying),
    progress: Number(session.progress || 0),
    positionUpdatedAt: Number(session.positionUpdatedAt || Date.now()),
    queue: Array.isArray(session.queue) ? session.queue : [],
    members: Array.isArray(session.members) ? session.members : [],
    memberCount: Array.isArray(session.members) ? session.members.length : 0,
    createdAt: Number(session.createdAt || Date.now()),
    updatedAt: Number(session.updatedAt || Date.now()),
  };
}

function requireUser(req: Request, res: Response): AuthedUser | null {
  const user = resolveRequestUser(req);
  if (!user) {
    res.status(401).json({ message: 'برای استفاده از API محفل ابتدا وارد حساب کاربری شوید.' });
    return null;
  }
  return user;
}

/**
 * Complete REST + Socket.IO synchronized API for Mahfel (محفل) group listening rooms.
 * Keeps existing /api/telpat/* routes and jam:* Socket.IO events 100% backward compatible.
 */
export function registerMahfelApiRoutes(app: Express, deps: MahfelApiRouteDeps): void {
  const { io, telpat } = deps;

  // Machine-readable API specification for mobile/external clients.
  app.get('/api/mahfel/docs', (_req, res) => {
    res.json({
      name: 'Khime Mahfel API',
      version: '1.0.0',
      description: 'API کامل REST و Socket.IO برای اتاق‌های هم‌شنوی زنده محفل (مناسب اپلیکیشن موبایل و وب)',
      auth: {
        type: 'session-cookie',
        note: 'احراز هویت بر پایه نشست (Session Cookie) خیمه انجام می‌شود. هویت کاربر هیچ‌گاه از بدنه درخواست اعتماد نمی‌شود.',
      },
      basePath: '/api/mahfel',
      endpoints: [
        { method: 'GET', path: '/api/mahfel/docs', auth: false, summary: 'مستندات کامل API محفل' },
        { method: 'GET', path: '/api/mahfel/access-status', auth: false, summary: 'بررسی دسترسی کاربر و کلید سراسری محفل' },
        { method: 'GET', path: '/api/mahfel/rooms', auth: false, summary: 'فهرست اتاق‌های عمومی فعال و ظرفیت سرور' },
        { method: 'GET', path: '/api/mahfel/rooms/me', auth: true, summary: 'اتاق فعال فعلی کاربر' },
        { method: 'POST', path: '/api/mahfel/rooms', auth: true, body: '{ title?, isPublic?, controlMode?, currentTrack? }', summary: 'ایجاد اتاق محفل جدید (هر کاربر هم‌زمان فقط یک اتاق فعال)' },
        { method: 'GET', path: '/api/mahfel/rooms/:id', auth: true, summary: 'دریافت وضعیت کامل اتاق (پخش، صف، اعضا، تنظیمات)' },
        { method: 'POST', path: '/api/mahfel/rooms/:id/join', auth: true, summary: 'پیوستن به اتاق محفل' },
        { method: 'POST', path: '/api/mahfel/rooms/:id/leave', auth: true, summary: 'خروج از اتاق محفل' },
        { method: 'POST', path: '/api/mahfel/rooms/:id/close', auth: true, summary: 'بستن اتاق (فقط میزبان یا مدیر)' },
        { method: 'POST', path: '/api/mahfel/rooms/:id/playback', auth: true, body: '{ action: "play"|"pause"|"seek"|"track", progress?, track? }', summary: 'کنترل پخش زنده همگام با Socket.IO' },
        { method: 'GET', path: '/api/mahfel/rooms/:id/queue', auth: true, summary: 'دریافت صف پخش اتاق' },
        { method: 'POST', path: '/api/mahfel/rooms/:id/queue', auth: true, body: '{ track: { path, name, artist, cover?, duration? } }', summary: 'افزودن نوا به صف پخش' },
        { method: 'DELETE', path: '/api/mahfel/rooms/:id/queue/:index', auth: true, summary: 'حذف نوا از صف پخش با اندیس' },
        { method: 'PATCH', path: '/api/mahfel/rooms/:id/settings', auth: true, body: '{ title?, isPublic?, controlMode?, allowMemberControl? }', summary: 'تغییر تنظیمات اتاق (میزبان یا مدیر)' },
        { method: 'POST', path: '/api/mahfel/rooms/:id/host/transfer', auth: true, body: '{ username }', summary: 'انتقال میزبانی به یکی از اعضا' },
        { method: 'POST', path: '/api/mahfel/rooms/:id/members/:username/kick', auth: true, body: '{ reason? }', summary: 'اخراج عضو از اتاق (میزبان یا مدیر)' },
        { method: 'GET', path: '/api/mahfel/rooms/:id/chat', auth: true, summary: 'تاریخچه گفت‌وگوی اتاق' },
        { method: 'POST', path: '/api/mahfel/rooms/:id/chat', auth: true, body: '{ text }', summary: 'ارسال پیام در گفت‌وگوی زنده اتاق' },
      ],
      realtime: {
        transport: 'Socket.IO',
        roomChannel: 'jam:<ROOM_ID>',
        eventsEmittedByServer: [
          'jam:state_updated / mahfel:state_updated',
          'jam:queue_updated / mahfel:queue_updated',
          'jam:chat_message / mahfel:chat_message',
          'jam:members_updated / mahfel:members_updated',
          'jam:settings_updated / mahfel:settings_updated',
          'jam:closed / mahfel:closed',
        ],
      },
    });
  });

  app.get('/api/mahfel/access-status', (req, res) => {
    const user = resolveRequestUser(req);
    const access = evaluateTelpatAccess(
      telpat.getPolicy(),
      user?.username || null,
      'discover',
    );
    res.json({ ...access, serviceName: 'محفل' });
  });

  app.get('/api/mahfel/rooms', async (_req, res) => {
    try {
      const [rooms, openRoomCount] = await Promise.all([
        telpat.getPublicJamList(),
        telpat.countOpenJamRooms(),
      ]);
      res.json({
        rooms,
        openRoomCount,
        maxOpenRooms: telpat.getTelpatMaxOpenRooms(),
      });
    } catch {
      res.status(500).json({ message: 'دریافت فهرست محفل‌های فعال با خطا مواجه شد.' });
    }
  });

  app.get('/api/mahfel/rooms/me', async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    try {
      const active = await telpat.findActiveRoomForUsername(user.username);
      if (!active) {
        res.json({ activeRoom: null });
        return;
      }
      const session = await getJamSession(active.id);
      res.json({
        activeRoom: session ? { ...serializeRoom(session), isHost: active.isHost } : null,
      });
    } catch {
      res.status(500).json({ message: 'بررسی محفل فعال کاربر با خطا مواجه شد.' });
    }
  });

  app.post('/api/mahfel/rooms', async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    try {
      const access = evaluateTelpatAccess(
        telpat.getPolicy(),
        user.username,
        'create',
      );
      if (!access.allowed) {
        res.status(403).json({ message: access.reason || 'سرویس محفل در دسترس نیست.' });
        return;
      }

      const existing = await telpat.findActiveRoomForUsername(user.username);
      if (existing) {
        res.status(409).json({
          message: 'شما هم‌اکنون در یک محفل فعال هستید. ابتدا از آن خارج شوید یا آن را ببندید.',
          activeRoomId: existing.id,
        });
        return;
      }

      const maxRooms = telpat.getTelpatMaxOpenRooms();
      const openCount = await telpat.countOpenJamRooms();
      if (openCount >= maxRooms) {
        res.status(429).json({ message: 'ظرفیت محفل‌های فعال سرور تکمیل شده است.' });
        return;
      }

      const jamId = crypto.randomBytes(3).toString('hex').toUpperCase();
      const now = Date.now();
      const isPublic = req.body?.isPublic !== false;
      const controlModeRaw = String(req.body?.controlMode || 'host');
      const controlMode =
        controlModeRaw === 'all' || controlModeRaw === 'selected' ? controlModeRaw : 'host';
      const title =
        String(req.body?.title || `محفل ${user.displayName}`).trim().slice(0, 80) ||
        `محفل ${user.displayName}`;
      const currentTrack = sanitizeTrackInput(req.body?.currentTrack);

      const session = {
        id: jamId,
        title,
        hostUsername: user.username,
        hostDisplayName: user.displayName,
        hostProfilePic: user.profilePic,
        isPublic,
        locked: false,
        controlMode,
        allowMemberControl: controlMode === 'all',
        controllers: [] as string[],
        currentTrack,
        isPlaying: Boolean(currentTrack && req.body?.isPlaying),
        progress: Math.max(0, Number(req.body?.progress || 0) || 0),
        positionUpdatedAt: now,
        queue: [] as any[],
        history: [] as any[],
        members: [
          {
            username: user.username,
            displayName: user.displayName,
            profilePic: user.profilePic,
            isHost: true,
            joinedAt: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      };

      await saveJamSession(session);
      if (isPublic) await addPublicJam(jamId);
      await pushJamAudit({
        at: now,
        action: 'mahfel_api_create',
        jamId,
        actor: user.username,
      });
      void telpat.broadcastPublicJamList();
      void telpat.emitSpotifyJamAdminUpdate();

      res.status(201).json({ room: serializeRoom(session) });
    } catch {
      res.status(500).json({ message: 'ایجاد محفل جدید با خطا مواجه شد.' });
    }
  });

  app.get('/api/mahfel/rooms/:id', async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const jamId = normalizeRoomId(req.params.id);
    if (!SAFE_ROOM_ID_RE.test(jamId)) {
      res.status(400).json({ message: 'شناسه محفل نامعتبر است.' });
      return;
    }
    const session = await getJamSession(jamId);
    if (!session) {
      res.status(404).json({ message: 'محفل یافت نشد یا بسته شده است.' });
      return;
    }
    if (!session.isPublic && !user.isAdmin && !isUserInRoom(session, user.username)) {
      res.status(403).json({ message: 'این محفل خصوصی است.' });
      return;
    }
    res.json({ room: serializeRoom(session) });
  });

  app.post('/api/mahfel/rooms/:id/join', async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const jamId = normalizeRoomId(req.params.id);
    if (!SAFE_ROOM_ID_RE.test(jamId)) {
      res.status(400).json({ message: 'شناسه محفل نامعتبر است.' });
      return;
    }
    const session = await getJamSession(jamId);
    if (!session) {
      res.status(404).json({ message: 'محفل یافت نشد.' });
      return;
    }
    if (session.locked && !user.isAdmin && !isUserInRoom(session, user.username)) {
      res.status(403).json({ message: 'ورود به این محفل موقتاً قفل شده است.' });
      return;
    }
    const existingOther = await telpat.findActiveRoomForUsername(user.username);
    if (existingOther && existingOther.id !== jamId) {
      res.status(409).json({
        message: 'ابتدا از محفل فعلی خود خارج شوید.',
        activeRoomId: existingOther.id,
      });
      return;
    }

    const members = Array.isArray(session.members) ? session.members : [];
    if (!members.some((m: any) => normalizeTelpatUsername(m?.username) === user.username)) {
      members.push({
        username: user.username,
        displayName: user.displayName,
        profilePic: user.profilePic,
        isHost: normalizeTelpatUsername(session.hostUsername) === user.username,
        joinedAt: Date.now(),
      });
      session.members = members;
      session.updatedAt = Date.now();
      await saveJamSession(session);
      emitRoomSync(io, jamId, 'jam:members_updated', { jamId, members: session.members });
      void telpat.broadcastPublicJamList();
      void telpat.emitSpotifyJamAdminUpdate();
    }

    res.json({ room: serializeRoom(session) });
  });

  app.post('/api/mahfel/rooms/:id/leave', async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const jamId = normalizeRoomId(req.params.id);
    const session = await getJamSession(jamId);
    if (!session) {
      res.json({ ok: true });
      return;
    }
    if (normalizeTelpatUsername(session.hostUsername) === user.username) {
      await telpat.finalizeJamClose(jamId, 'میزبان محفل را ترک کرد.', 'mahfel_api_host_left');
      res.json({ ok: true, closed: true });
      return;
    }
    session.members = (Array.isArray(session.members) ? session.members : []).filter(
      (m: any) => normalizeTelpatUsername(m?.username) !== user.username,
    );
    session.updatedAt = Date.now();
    await saveJamSession(session);
    emitRoomSync(io, jamId, 'jam:members_updated', { jamId, members: session.members });
    void telpat.broadcastPublicJamList();
    void telpat.emitSpotifyJamAdminUpdate();
    res.json({ ok: true, closed: false });
  });

  app.post('/api/mahfel/rooms/:id/close', async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const jamId = normalizeRoomId(req.params.id);
    const session = await getJamSession(jamId);
    if (!session) {
      res.status(404).json({ message: 'محفل یافت نشد.' });
      return;
    }
    if (!user.isAdmin && normalizeTelpatUsername(session.hostUsername) !== user.username) {
      res.status(403).json({ message: 'فقط میزبان یا مدیر اجازه بستن محفل را دارد.' });
      return;
    }
    await telpat.finalizeJamClose(jamId, 'محفل توسط میزبان بسته شد.', 'mahfel_api_close');
    emitRoomSync(io, jamId, 'jam:closed', { jamId, reason: 'محفل بسته شد.' });
    await deleteJamSession(jamId).catch(() => {});
    await removePublicJam(jamId).catch(() => {});
    await deleteJamChatHistory(jamId).catch(() => {});
    res.json({ ok: true });
  });

  app.post('/api/mahfel/rooms/:id/playback', async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const jamId = normalizeRoomId(req.params.id);
    const session = await getJamSession(jamId);
    if (!session) {
      res.status(404).json({ message: 'محفل یافت نشد.' });
      return;
    }
    if (!canUserControlPlayback(session, user)) {
      res.status(403).json({ message: 'شما مجوز کنترل پخش در این محفل را ندارید.' });
      return;
    }

    const action = String(req.body?.action || '').trim().toLowerCase();
    const now = Date.now();
    if (action === 'play') {
      session.isPlaying = true;
      if (Number.isFinite(Number(req.body?.progress))) {
        session.progress = Math.max(0, Number(req.body.progress));
      }
    } else if (action === 'pause') {
      session.isPlaying = false;
      if (Number.isFinite(Number(req.body?.progress))) {
        session.progress = Math.max(0, Number(req.body.progress));
      }
    } else if (action === 'seek') {
      session.progress = Math.max(0, Number(req.body?.progress || 0) || 0);
    } else if (action === 'track') {
      const nextTrack = sanitizeTrackInput(req.body?.track);
      if (!nextTrack) {
        res.status(400).json({ message: 'اطلاعات نوا نامعتبر است.' });
        return;
      }
      session.currentTrack = nextTrack;
      session.progress = Math.max(0, Number(req.body?.progress || 0) || 0);
      if (typeof req.body?.isPlaying === 'boolean') {
        session.isPlaying = req.body.isPlaying;
      }
    } else {
      res.status(400).json({ message: 'عملیات پخش نامعتبر است (play | pause | seek | track).' });
      return;
    }

    session.positionUpdatedAt = now;
    session.updatedAt = now;
    await saveJamSession(session);
    emitRoomSync(io, jamId, 'jam:state_updated', {
      jamId,
      currentTrack: session.currentTrack,
      isPlaying: session.isPlaying,
      progress: session.progress,
      positionUpdatedAt: session.positionUpdatedAt,
      updatedBy: user.username,
    });
    res.json({ room: serializeRoom(session) });
  });

  app.get('/api/mahfel/rooms/:id/queue', async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const jamId = normalizeRoomId(req.params.id);
    const session = await getJamSession(jamId);
    if (!session) {
      res.status(404).json({ message: 'محفل یافت نشد.' });
      return;
    }
    res.json({ queue: Array.isArray(session.queue) ? session.queue : [] });
  });

  app.post('/api/mahfel/rooms/:id/queue', async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const jamId = normalizeRoomId(req.params.id);
    const session = await getJamSession(jamId);
    if (!session) {
      res.status(404).json({ message: 'محفل یافت نشد.' });
      return;
    }
    if (!isUserInRoom(session, user.username) && !user.isAdmin) {
      res.status(403).json({ message: 'ابتدا به این محفل بپیوندید.' });
      return;
    }
    const track = sanitizeTrackInput(req.body?.track);
    if (!track) {
      res.status(400).json({ message: 'مشخصات نوا نامعتبر است.' });
      return;
    }
    const queue = Array.isArray(session.queue) ? session.queue : [];
    if (queue.length >= MAX_QUEUE_LEN) {
      res.status(400).json({ message: `حداکثر ${MAX_QUEUE_LEN} نوا در صف پخش مجاز است.` });
      return;
    }
    queue.push({ ...track, addedBy: user.username, addedAt: Date.now() });
    session.queue = queue;
    session.updatedAt = Date.now();
    await saveJamSession(session);
    emitRoomSync(io, jamId, 'jam:queue_updated', { jamId, queue: session.queue });
    res.status(201).json({ queue: session.queue });
  });

  app.delete('/api/mahfel/rooms/:id/queue/:index', async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const jamId = normalizeRoomId(req.params.id);
    const session = await getJamSession(jamId);
    if (!session) {
      res.status(404).json({ message: 'محفل یافت نشد.' });
      return;
    }
    if (!canUserControlPlayback(session, user)) {
      res.status(403).json({ message: 'شما مجوز ویرایش صف پخش را ندارید.' });
      return;
    }
    const idx = Number(req.params.index);
    const queue = Array.isArray(session.queue) ? session.queue : [];
    if (!Number.isInteger(idx) || idx < 0 || idx >= queue.length) {
      res.status(400).json({ message: 'اندیس صف نامعتبر است.' });
      return;
    }
    queue.splice(idx, 1);
    session.queue = queue;
    session.updatedAt = Date.now();
    await saveJamSession(session);
    emitRoomSync(io, jamId, 'jam:queue_updated', { jamId, queue: session.queue });
    res.json({ queue: session.queue });
  });

  app.patch('/api/mahfel/rooms/:id/settings', async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const jamId = normalizeRoomId(req.params.id);
    const session = await getJamSession(jamId);
    if (!session) {
      res.status(404).json({ message: 'محفل یافت نشد.' });
      return;
    }
    if (!user.isAdmin && normalizeTelpatUsername(session.hostUsername) !== user.username) {
      res.status(403).json({ message: 'فقط میزبان یا مدیر می‌تواند تنظیمات محفل را تغییر دهد.' });
      return;
    }
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    if (typeof b.title === 'string' && b.title.trim()) {
      session.title = b.title.trim().slice(0, 80);
    }
    if (typeof b.isPublic === 'boolean') {
      session.isPublic = b.isPublic;
      if (b.isPublic) await addPublicJam(jamId);
      else await removePublicJam(jamId);
    }
    if (b.controlMode === 'host' || b.controlMode === 'all' || b.controlMode === 'selected') {
      session.controlMode = b.controlMode;
      session.allowMemberControl = b.controlMode === 'all';
    } else if (typeof b.allowMemberControl === 'boolean') {
      session.allowMemberControl = b.allowMemberControl;
      session.controlMode = b.allowMemberControl ? 'all' : 'host';
    }
    session.updatedAt = Date.now();
    await saveJamSession(session);
    emitRoomSync(io, jamId, 'jam:settings_updated', {
      jamId,
      title: session.title,
      isPublic: session.isPublic,
      controlMode: session.controlMode,
      allowMemberControl: session.allowMemberControl,
    });
    void telpat.broadcastPublicJamList();
    void telpat.emitSpotifyJamAdminUpdate();
    res.json({ room: serializeRoom(session) });
  });

  app.post('/api/mahfel/rooms/:id/host/transfer', async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const jamId = normalizeRoomId(req.params.id);
    const session = await getJamSession(jamId);
    if (!session) {
      res.status(404).json({ message: 'محفل یافت نشد.' });
      return;
    }
    if (!user.isAdmin && normalizeTelpatUsername(session.hostUsername) !== user.username) {
      res.status(403).json({ message: 'فقط میزبان یا مدیر می‌تواند میزبانی را منتقل کند.' });
      return;
    }
    const nextHost = normalizeTelpatUsername(req.body?.username || '');
    if (!nextHost) {
      res.status(400).json({ message: 'نام کاربری میزبان جدید نامعتبر است.' });
      return;
    }
    const result = await telpat.transferHost(jamId, nextHost, user.username);
    if (!result.ok) {
      res.status(400).json({ message: result.error || 'انتقال میزبانی ناموفق بود.' });
      return;
    }
    const updated = await getJamSession(jamId);
    res.json({ ok: true, room: updated ? serializeRoom(updated) : null });
  });

  app.post('/api/mahfel/rooms/:id/members/:username/kick', async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const jamId = normalizeRoomId(req.params.id);
    const session = await getJamSession(jamId);
    if (!session) {
      res.status(404).json({ message: 'محفل یافت نشد.' });
      return;
    }
    if (!user.isAdmin && normalizeTelpatUsername(session.hostUsername) !== user.username) {
      res.status(403).json({ message: 'فقط میزبان یا مدیر می‌تواند اعضا را حذف کند.' });
      return;
    }
    const target = normalizeTelpatUsername(req.params.username || '');
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 160) : undefined;
    const result = await telpat.kickMember(jamId, target, user.username, reason);
    if (!result.ok) {
      res.status(400).json({ message: result.error || 'حذف عضو ناموفق بود.' });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/mahfel/rooms/:id/chat', async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const jamId = normalizeRoomId(req.params.id);
    const session = await getJamSession(jamId);
    if (!session) {
      res.status(404).json({ message: 'محفل یافت نشد.' });
      return;
    }
    if (!session.isPublic && !user.isAdmin && !isUserInRoom(session, user.username)) {
      res.status(403).json({ message: 'دسترسی به گفت‌وگوی این محفل مجاز نیست.' });
      return;
    }
    const limit = Math.max(1, Math.min(MAX_CHAT_HISTORY, Number(req.query.limit || 80)));
    const messages = await getJamChatHistory(jamId, limit);
    res.json({ messages });
  });

  app.post('/api/mahfel/rooms/:id/chat', async (req, res) => {
    const clientHdr = String(req.headers['x-khime-client'] || '').trim().toLowerCase();
    if (clientHdr === 'eitaa') {
      res.status(403).json({ code: 'eitaa_chat_disabled', message: 'گفت‌وگوی درون‌برنامکی در نسخه برنامک ایتا غیرفعال است.' });
      return;
    }
    const user = requireUser(req, res);
    if (!user) return;
    const jamId = normalizeRoomId(req.params.id);
    const session = await getJamSession(jamId);
    if (!session) {
      res.status(404).json({ message: 'محفل یافت نشد.' });
      return;
    }
    if (!user.isAdmin && !isUserInRoom(session, user.username)) {
      res.status(403).json({ message: 'ابتدا به این محفل بپیوندید.' });
      return;
    }
    const text = String(req.body?.text || '').trim().slice(0, MAX_CHAT_LEN);
    if (!text) {
      res.status(400).json({ message: 'متن پیام نمی‌تواند خالی باشد.' });
      return;
    }
    const message = {
      id: crypto.randomUUID(),
      jamId,
      username: user.username,
      displayName: user.displayName,
      profilePic: user.profilePic,
      text,
      at: Date.now(),
    };
    await saveJamChatMessage(jamId, message, MAX_CHAT_HISTORY);
    emitRoomSync(io, jamId, 'jam:chat_message', message);
    res.status(201).json({ message });
  });
}
