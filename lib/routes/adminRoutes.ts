import express from 'express';
import os from 'os';
import path from 'path';
import fs from 'fs';
import bcrypt from 'bcryptjs';
import { collectServerTelemetrySnapshot } from '../services/serverTelemetryService';
import type { Server } from 'socket.io';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { requireAdminSession, requireOwnerSession, sanitizePublicProfile, requireUserSession } from '../utils/auth';
import { hashFmPassword } from '../utils/fmPassword';
import { sendApiError } from '../utils/http';
import { parseListQuery, paginateArray } from '../utils/apiPagination';
import { logActivity, getAdminUsers } from './authRoutes';
import { loadBehaviorDoc } from '../services/behaviorAnalytics';
import {
  getOnlineUsers,
  getPublicJamIds,
  getJamSession,
  removePublicJam,
  getAllJamSessions,
  redisClient,
} from '../persistence/redisClient';
import { registerCatalogAdminRoutes } from './registerCatalogAdminRoutes';
import { registerAdminArtistRoutes } from './registerAdminArtistRoutes';
import { registerAdminNamayehRoutes } from './registerAdminNamayehRoutes';
import { registerHomeExploreAdminRoutes } from './registerHomeExploreAdminRoutes';
import { upsertArtistIndexEntry } from '../services/artistIndex';
import { resolveUserRowByIdentifier, safePublicUsername, renameUserAccount } from '../services/usernameService';
import {
  loadSuggestionsConfig,
  buildDailySuggestionsPayload,
  syncAllUsersCuratedLibraryPlaylists,
  SUGGEST_TRACKS_MIN,
  SUGGEST_TRACKS_MAX,
  SUGGEST_PLAYLIST_COUNT,
  SUGGEST_MIN_GENRE_TRACKS,
} from '../services/suggestionsHelper';
import {
  LyricsSettingsDoc,
  DEFAULT_LYRICS_SETTINGS,
  mergeLyricsSettings,
  validateLyricsRoutes,
  fetchLyricsWithRoutes,
  buildLyricsTemplateVars,
  maskSecretsInCommand,
  type LyricsFetchExecResult,
  type LyricsRouteFetchOutcome,
} from '../services/lyricsFetcher';

export interface AdminRoutesDeps {
  store: MontiboxDataStore;
  io: Server;
  storageDir: string;
  playlistsDir: string;
  albumsDir: string;
  getMusicIndex: () => any[];
  setMusicIndex: (tracks: any[]) => void;
  rebuildMusicIndexPathMap: () => void;
  reloadMusicIndexFromCacheIfStale: () => Promise<void>;
  isIndexing: () => boolean;
  indexMusic: (opts?: { quiet?: boolean }) => Promise<void>;
  scheduleMusicIndexSoon: () => void;
  indexSingleTrackFromFile: (p: string) => Promise<any>;
  healthSamples: any[];
  getApiScope: () => string;
  lookupMusicIndexByRelativePath: (p: string) => any;
}

export function registerAdminRoutes(app: express.Express, deps: AdminRoutesDeps) {
  const {
    store,
    io,
    storageDir,
    playlistsDir,
    albumsDir,
    getMusicIndex,
    setMusicIndex,
    rebuildMusicIndexPathMap,
    reloadMusicIndexFromCacheIfStale,
    isIndexing,
    indexMusic,
    scheduleMusicIndexSoon,
    indexSingleTrackFromFile,
    healthSamples,
    getApiScope,
    lookupMusicIndexByRelativePath,
  } = deps;

  const authenticate = requireUserSession;
  const adminAuthenticate = requireAdminSession;
  const ownerAuthenticate = requireOwnerSession;

  const sanitizeFileName = (raw: string): string =>
    raw
      .replace(/[\\/]/g, '_')
      .replace(/[^a-zA-Z0-9._\-\u0600-\u06FF\u0750-\u077F\s]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);

  const runLyricsProviderFetch = async (opts: {
    settings: LyricsSettingsDoc;
    trackName: string;
    artistName: string;
    username: string;
    source: 'sync' | 'test' | 'ovh';
    providerUrl?: string;
    onPhase?: (message: string) => void;
  }): Promise<{
    vars: ReturnType<typeof buildLyricsTemplateVars>;
    rendered: string;
    result: LyricsFetchExecResult;
    outcome: LyricsRouteFetchOutcome;
  }> => {
    const vars = buildLyricsTemplateVars(
      opts.trackName,
      opts.artistName,
      opts.settings.lyricsProviderBaseUrl,
    );
    if (opts.providerUrl) {
      vars.url = opts.providerUrl;
    }

    if (opts.source === 'ovh') {
      opts.onPhase?.('Source 2: lyrics.ovh…');
    } else if (opts.providerUrl?.includes('/get?')) {
      opts.onPhase?.('LRCLIB get…');
    } else if (opts.providerUrl?.includes('/search?')) {
      opts.onPhase?.('LRCLIB search…');
    } else {
      opts.onPhase?.('LRCLIB…');
    }

    const outcome = await fetchLyricsWithRoutes({
      settings: opts.settings,
      vars,
      onPhase: opts.onPhase,
      responseFormat: opts.source === 'ovh' ? 'ovh' : 'lrclib',
    });

    const chainSummary = outcome.attempts
      .map((a) => `${a.routeLabel}:${a.result.status}`)
      .join(' → ');

    await store.insertLyricsFetchLog({
      userId: opts.username,
      username: opts.username,
      trackName: opts.trackName,
      artistName: opts.artistName,
      url: vars.url,
      commandTemplate: chainSummary || outcome.commandTemplate,
      renderedCommand: outcome.rendered,
      routeLabel: outcome.routeLabel,
      status: outcome.result.status,
      resultCount: outcome.result.resultCount,
      exitCode: outcome.result.exitCode,
      stdoutPreview: outcome.result.stdoutPreview,
      stderrPreview: outcome.result.stderrPreview,
      errorMessage: outcome.result.errorMessage,
      durationMs: outcome.result.durationMs,
      createdAt: Date.now(),
      source: opts.source,
    });

    return { vars, rendered: outcome.rendered, result: outcome.result, outcome };
  };

  const CAPACITY_WARN_RSS = Number(process.env.CAPACITY_WARN_RSS_RATIO || 0.82);
  const CAPACITY_CRIT_RSS = Number(process.env.CAPACITY_CRIT_RSS_RATIO || 0.92);
  let lastCapacityEmit = { warn: 0, critical: 0, admin: 0 };

  const getTelpatMaxOpenRooms = () => {
    const n = Number(store.appConfig.telpatMaxOpenRooms);
    return Number.isFinite(n) ? Math.max(1, Math.min(500, Math.floor(n))) : 10;
  };

  const countOpenJamRooms = async () => {
    const sessions = await getAllJamSessions();
    return sessions.filter((session) => session.status !== 'closed').length;
  };

  const getPublicJamList = async () => {
    if (store.appConfig.publicTelpatDiscoveryEnabled === false) {
      return [];
    }
    const publicIds = await getPublicJamIds();
    const list = [];
    for (const id of publicIds) {
      const session = await getJamSession(id);
      if (!session) {
        await removePublicJam(id);
        continue;
      }
      list.push({
        id: session.id,
        hostName: session.hostName,
        membersCount: session.members.length,
        memberPreview: session.members.slice(0, 8).map((m: any) => m.displayName || m.username),
        currentTrack: session.playbackState?.track?.title || session.playbackState?.track?.name || null,
        isPublic: true
      });
    }
    return list;
  };

  const getSpotifyJamSummaries = async () => {
    const sessions = await getAllJamSessions();
    const summaries = [];
    for (const session of sessions) {
      if (session.status === 'closed') continue;
      const hostSock = io.sockets.sockets.get(session.hostId);
      const hostConnected = Boolean(hostSock && hostSock.connected);
      const members = [];
      for (const m of session.members) {
        const sock = io.sockets.sockets.get(m.socketId);
        const connected = Boolean(sock && sock.connected);
        const grace = !connected && m.disconnectGraceUntil != null && Date.now() < m.disconnectGraceUntil;
        members.push({
          username: m.username,
          displayName: m.displayName,
          connected: connected || grace,
          reconnecting: grace,
        });
      }
      const track = session.playbackState.track;
      summaries.push({
        id: session.id,
        leader: session.hostName,
        leaderUserId: session.hostUsername,
        participantCount: session.members.length,
        connectedCount: members.filter((m) => m.connected).length,
        createdAt: session.createdAt,
        lastActiveAt: session.lastActivityAt,
        idleTimeMs: Math.max(0, Date.now() - session.lastActivityAt),
        status: session.status,
        isPublic: session.isPublic,
        controlPolicy: session.controlPolicy || 'everyone',
        currentTrack: track?.title || track?.name || null,
        currentArtist: track?.artist || null,
        isPlaying: Boolean(session.playbackState.isPlaying),
        queueLength: session.queue.length,
        hostConnected,
        members,
        chatActive: Boolean(session.lastChatAt && Date.now() - session.lastChatAt < 10 * 60 * 1000),
        lastChatAt: session.lastChatAt || null,
        closingReason: session.closingReason || null,
      });
    }
    return summaries;
  };

  const emitSpotifyJamAdminUpdate = async () => {
    const summaries = await getSpotifyJamSummaries();
    const maxRooms = getTelpatMaxOpenRooms();
    const activeRooms = summaries.length;
    io.to('spotify-jam-admin').emit('admin:spotify_jams:update', {
      rooms: summaries,
      capacity: {
        maxRooms,
        activeRooms,
        openSlots: Math.max(0, maxRooms - activeRooms),
      },
      ts: Date.now()
    });
  };

  const saveAdminUsers = async (admins: any[]) => {
    await store.saveAppDocument('admin_users', { admins });
  };

  const isAdmin = (req: express.Request) => {
    return req.session.user && (req.session.user.username === 'admin' || !!req.session.adminRole);
  };

  const defaultPublicTrustPage = () => ({
    version: 1 as const,
    title: 'امنیت و حریم خصوصی',
    updatedAt: Date.now(),
    sections: [
      {
        title: 'اطلاعاتی که خیمه ذخیره می‌کند',
        body:
          'ما مشخصات حساب کاربری شما (نام کاربری، نام نمایشی، تصویر پروفایل اختیاری)، لیست‌های پخش، نوحه‌های پسندیده شده، تاریخچه پخش، سبک‌های مورد علاقه و داده‌های نشست تلپات که ایجاد یا به آن ملحق می‌شوید را ذخیره می‌کنیم. پخش نوحه از کوکی نشست شما استفاده می‌کند — ما اطلاعات شما را نمی‌فروشیم.',
      },
      {
        title: 'کارهایی که انجام نمی‌دهیم',
        body:
          'ما هیچ تبلیغاتی در این برنامه نمایش نمی‌دهیم. ما هزینه‌ای برای گوش دادن به نوحه دریافت نمی‌کنیم. شمارش بازدیدکنندگان از هش یک‌طرفه آدرس IP شما در روز استفاده می‌کند تا بتوانیم میزان ترافیک را بدون ذخیره آدرس‌های IP واقعی در تحلیل‌ها تخمین بزنیم.',
      },
      {
        title: 'کوکی‌ها و نشست‌ها',
        body:
          'یک کوکی نشست امضا شده شما را در سیستم وارد نگه می‌دارد. در محیط واقعی، شما باید سایت را از طریق HTTPS سرویس‌دهی کنید و مقدار SESSION_COOKIE_SECURE=1 را روی سرور تنظیم کنید.',
      },
      {
        title: 'تماس با ما',
        body:
          'اگر به راهنمایی در مورد حساب کاربری نیاز دارید یا می‌خواهید حساب شما حذف شود، با مدیریت این نمونه تماس بگیرید (به بخش پشتیبانی / برندینگ در برنامه مراجعه کنید).',
      },
    ],
  });

  const computeReadiness = async () => {
    const trustDoc = await store.loadAppDocument<any>('public_trust_page');
    const trustOk = !!(trustDoc && trustDoc.version === 1 && Array.isArray(trustDoc.sections) && trustDoc.sections.length >= 2);
    const items = [
      {
        id: 'node_env',
        label: 'محیط NODE_ENV روی production',
        ok: process.env.NODE_ENV === 'production',
        hint: process.env.NODE_ENV === 'production' ? 'production فعال است' : `وضعیت: ${process.env.NODE_ENV || 'تنظیم نشده'}`,
      },
      {
        id: 'session_secure',
        label: 'کوکی نشست فقط روی HTTPS',
        ok: process.env.SESSION_COOKIE_SECURE === '1',
        hint: 'برای HTTPS مقدار SESSION_COOKIE_SECURE=1 بگذارید',
      },
      {
        id: 'session_secret',
        label: 'SESSION_SECRET تنظیم و طولانی',
        ok: Boolean(process.env.SESSION_SECRET && String(process.env.SESSION_SECRET).length >= 24),
        hint: 'در production از secret پیش‌فرض استفاده نکنید',
      },
      {
        id: 'mongo',
        label: 'ذخیره‌سازی کاربران در MongoDB',
        ok: !!store.mongo,
        hint: store.mongo ? 'MongoDB متصل است' : 'فعلاً users/ روی دیسک (مناسب توسعه)',
      },
      {
        id: 'trust_proxy',
        label: 'اعتماد به پروکسی (IP درست پشت nginx)',
        ok: true,
        hint: 'برای IP واقعی کاربران پشت nginx فعال است',
      },
      {
        id: 'static_dist',
        label: 'سرو فایل‌های build فرانت (اختیاری)',
        ok: process.env.SERVE_STATIC_DIST === '1',
        hint: 'پس از vite build در production توصیه می‌شود',
      },
      {
        id: 'trust_page',
        label: 'صفحه اعتماد / حریم خصوصی در پایگاه داده',
        ok: trustOk,
        hint: trustOk
          ? 'سند public_trust_page موجود است'
          : 'تا ذخیره از ادمین، متن پیش‌فرض نمایش داده می‌شود',
      },
    ];
    const passed = items.filter((i) => i.ok).length;
    return { items, score: { passed, total: items.length } };
  };

  const emitNotificationsSync = () => {
    io.emit('notifications:sync', { notifications: [...store.notifications] });
  };

  // Admin routes registration

  app.get('/api/admin/spotify-jams/rooms', adminAuthenticate, async (_req, res) => {
    res.json({
      rooms: await getSpotifyJamSummaries(),
      capacity: {
        maxRooms: getTelpatMaxOpenRooms(),
        activeRooms: await countOpenJamRooms(),
        openSlots: Math.max(0, getTelpatMaxOpenRooms() - (await countOpenJamRooms())),
      }
    });
  });

  app.post('/api/admin/spotify-jams/rooms/:jamId/notify', adminAuthenticate, async (req, res) => {
    const { jamId } = req.params;
    const { message } = req.body;
    if (!message) return res.status(400).json({ error: 'message required' });
    io.to(`jam:${jamId}`).emit('jam:notification', { message });
    res.json({ success: true });
  });

  app.post('/api/admin/spotify-jams/rooms/:jamId/set-closing', adminAuthenticate, async (req, res) => {
    const { jamId } = req.params;
    const { closingInSeconds } = req.body;
    const sec = Number(closingInSeconds);
    if (isNaN(sec) || sec <= 0) return res.status(400).json({ error: 'closingInSeconds required' });

    const session = await getJamSession(jamId);
    if (!session) return res.status(404).json({ error: 'Session not found' });

    session.status = 'closing';
    session.closingReason = `اتاق به دستور مدیر تا ${sec} ثانیه دیگر بسته خواهد شد.`;
    await redisClient.setex(`khime:jam:${jamId}`, 86400, JSON.stringify(session));

    io.to(`jam:${jamId}`).emit('jam:session', session);
    io.to(`jam:${jamId}`).emit('jam:notification', { message: session.closingReason });
    res.json({ success: true });
  });

  app.post('/api/admin/spotify-jams/rooms/:jamId/close', adminAuthenticate, async (req, res) => {
    const { jamId } = req.params;
    const reason = String(req.body?.reason || 'مدیر این اتاق را بست.').trim();

    // Call finalizeJamClose logic locally
    const session = await getJamSession(jamId);
    if (session) {
      session.status = 'closed';
      session.closingReason = reason;
      for (const member of session.members) {
        await redisClient.del(`khime:socket_to_jam:${member.socketId}`);
        io.sockets.sockets.get(member.socketId)?.leave(`jam:${jamId}`);
      }
      await redisClient.del(`khime:jam:${jamId}`);
      await redisClient.srem('khime:active_jams', jamId);
      await redisClient.srem('khime:public_jams', jamId);
    } else {
      await redisClient.del(`khime:socket_to_jam:${jamId}`);
    }
    await redisClient.del(`khime:jam_chat:${jamId}`);
    await redisClient.del(`khime:jam_reports:${jamId}`);
    await redisClient.srem('khime:public_jams', jamId);
    io.to(`jam:${jamId}`).emit('jam:notification', { message: reason });
    io.to(`jam:${jamId}`).emit('jam:closed', { jamId, reason });
    io.emit('jam:public_list', await getPublicJamList());
    await emitSpotifyJamAdminUpdate();

    res.json({ success: true });
  });

  app.get('/api/admin/spotify-jams/audit', adminAuthenticate, async (_req, res) => {
    const raws = await redisClient.lrange('khime:spotify_jam_audit', 0, -1);
    const audits = raws.map((r) => {
      try {
        return JSON.parse(r);
      } catch {
        return null;
      }
    }).filter(Boolean);
    res.json({ auditLogs: audits });
  });

  app.get('/api/admin/users/:username/history', adminAuthenticate, async (req, res) => {
    const row = await resolveUserRowByIdentifier(store, req.params.username);
    if (!row) return res.json({ history: [], stats: { daily: {} } });
    res.json({
      history: Array.isArray(row.listeningHistory) ? row.listeningHistory : [],
      stats: row.listeningStats && typeof row.listeningStats === 'object' ? row.listeningStats : { daily: {} },
    });
  });

  app.get('/api/admin/feedback', adminAuthenticate, async (req, res) => {
    const doc = await store.loadAppDocument<{ entries: any[] }>('feedback') || { entries: [] };
    const query = parseListQuery(req, { defaultLimit: 30, maxLimit: 100 });
    const sorted = [...doc.entries].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const page = paginateArray(sorted, query);
    res.json({
      entries: page.items,
      total: page.total,
      page: page.page,
      limit: page.limit,
      offset: page.offset,
      hasMore: page.hasMore,
    });
  });

  app.post('/api/admin/feedback/:id/seen', adminAuthenticate, async (req, res) => {
    const doc = await store.loadAppDocument<{ entries: any[] }>('feedback') || { entries: [] };
    const target = doc.entries.find(e => e.id === req.params.id);
    if (!target) return res.status(404).json({ error: 'Not found' });
    target.seen = true;
    await store.saveAppDocument('feedback', doc);
    res.json({ success: true });
  });

  app.delete('/api/admin/feedback/:id', adminAuthenticate, async (req, res) => {
    const doc = await store.loadAppDocument<{ entries: any[] }>('feedback') || { entries: [] };
    const idx = doc.entries.findIndex(e => e.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Not found' });
    doc.entries.splice(idx, 1);
    await store.saveAppDocument('feedback', doc);
    res.json({ success: true });
  });

  app.get('/api/admin/lyrics-count', adminAuthenticate, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const doc = await store.loadAppDocument<{ entries: Record<string, any> }>('lyrics') || { entries: {} };
      res.json({ totalEntries: Object.keys(doc.entries || {}).length });
    } catch (e) {
      console.error('[admin/lyrics-count]', e);
      res.status(500).json({ error: 'lyrics_count_failed' });
    }
  });

  app.get('/api/admin/lyrics-settings', adminAuthenticate, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const raw = await store.loadAppDocument<Partial<LyricsSettingsDoc>>('lyrics_settings');
      const settings = mergeLyricsSettings(raw);
      const stats = await store.loadLyricsFetchStats();
      const recentLogs = await store.listLyricsFetchLogs(20);
      const doc = await store.loadAppDocument<{ entries: Record<string, any> }>('lyrics') || { entries: {} };
      res.json({
        settings,
        stats,
        recentLogs,
        storedLyricsCount: Object.keys(doc.entries || {}).length,
        defaults: DEFAULT_LYRICS_SETTINGS(),
      });
    } catch (e) {
      console.error('[admin/lyrics-settings GET]', e);
      res.status(500).json({ error: 'lyrics_settings_load_failed' });
    }
  });

  app.put('/api/admin/lyrics-settings', adminAuthenticate, express.json(), async (req, res) => {
    const body = (req.body || {}) as Partial<LyricsSettingsDoc>;
    try {
      const raw = await store.loadAppDocument<Partial<LyricsSettingsDoc>>('lyrics_settings');
      const current = mergeLyricsSettings(raw);
      const merged = mergeLyricsSettings({ ...current, ...body });
      const validationErr = validateLyricsRoutes(merged.lyricsRoutes);
      if (validationErr) return res.status(400).json({ error: validationErr });
      await store.saveAppDocument('lyrics_settings', merged);
      res.json({ success: true, settings: merged });
    } catch (e) {
      console.error('[admin/lyrics-settings PUT]', e);
      res.status(500).json({ error: 'lyrics_settings_save_failed' });
    }
  });

  app.post('/api/admin/lyrics-settings/reset', adminAuthenticate, async (req, res) => {
    try {
      const settings = DEFAULT_LYRICS_SETTINGS();
      await store.saveAppDocument('lyrics_settings', settings);
      res.json({ success: true, settings });
    } catch (e) {
      console.error('[admin/lyrics-settings reset]', e);
      res.status(500).json({ error: 'lyrics_settings_reset_failed' });
    }
  });

  app.post('/api/admin/lyrics-settings/test', adminAuthenticate, express.json(), async (req, res) => {
    const trackName = String(req.body?.trackName || '').trim();
    const artistName = String(req.body?.artistName || '').trim();
    if (!trackName) return res.status(400).json({ error: 'trackName is required' });
    const adminUser = req.session.user?.username || 'admin';
    try {
      const raw = await store.loadAppDocument<Partial<LyricsSettingsDoc>>('lyrics_settings');
      const settings = mergeLyricsSettings(raw);
      if (!settings.lyricsFetcherEnabled) {
        return res.status(400).json({
          success: false,
          error: 'Lyrics fetcher is disabled.',
        });
      }
      const validationErr = validateLyricsRoutes(settings.lyricsRoutes);
      if (validationErr) return res.status(400).json({ error: validationErr });

      const { vars, rendered, result, outcome } = await runLyricsProviderFetch({
        settings,
        trackName,
        artistName,
        username: adminUser,
        source: 'test',
      });

      res.json({
        success: result.status === 'success',
        status: result.status,
        routeLabel: outcome.routeLabel,
        durationMs: result.durationMs,
        exitCode: result.exitCode,
        resultCount: result.resultCount,
        stdoutPreview: result.stdoutPreview,
        stderrPreview: result.stderrPreview,
        errorMessage: result.errorMessage,
        url: vars.url,
        renderedCommand: maskSecretsInCommand(rendered),
        attempts: outcome.attempts.map((a) => ({
          routeLabel: a.routeLabel,
          attempt: a.attempt,
          status: a.result.status,
          durationMs: a.result.durationMs,
          exitCode: a.result.exitCode,
          resultCount: a.result.resultCount,
          errorMessage: a.result.errorMessage,
          renderedCommand: maskSecretsInCommand(a.renderedCommand),
        })),
      });
    } catch (e) {
      console.error('[admin/lyrics-settings test]', e);
      res.status(500).json({ error: 'lyrics_test_failed', message: String(e) });
    }
  });

  app.get('/api/admin/suggestions-config', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const cfg = await loadSuggestionsConfig(store);
      const genreCounts: Record<string, number> = {};
      for (const t of getMusicIndex()) {
        if (Array.isArray(t.genres)) {
          for (const g of t.genres) genreCounts[g] = (genreCounts[g] || 0) + 1;
        }
      }
      const catalogGenres = Object.entries(genreCounts)
        .map(([genre, count]) => ({ genre, count }))
        .sort((a, b) => b.count - a.count);
      const preview = await buildDailySuggestionsPayload(store, getMusicIndex, cfg);
      res.json({
        config: cfg,
        catalogGenres,
        preview,
        suggestionsMode: cfg.customDailyPlaylists.length > 0 ? 'custom' : 'auto',
        musicCatalogTracks: getMusicIndex().length,
      });
    } catch (e) {
      console.error('[admin/suggestions-config GET]', e);
      res.status(500).json({ error: 'Failed to load suggestions config' });
    }
  });

  app.put('/api/admin/suggestions-config', adminAuthenticate, async (req, res) => {
    const body = (req.body || {}) as any;
    try {
      const rawCfg = (await store.loadAppDocument<any>('suggestions_config')) || {};
      const nextBust = (Number(rawCfg.cacheBustNonce) || 0) + 1;
      // Build map of existing paths per playlist so PUT doesn't wipe track assignments
      const existingPathsById: Record<string, string[] | undefined> = {};
      for (const p of Array.isArray(rawCfg.customDailyPlaylists) ? rawCfg.customDailyPlaylists : []) {
        if (p && p.id) existingPathsById[String(p.id)] = Array.isArray(p.paths) ? p.paths : undefined;
      }
      const dailyTracksMin = Math.max(1, Math.min(200, Number(body.dailyTracksMin) || SUGGEST_TRACKS_MIN));
      let dailyTracksMax = Math.max(1, Math.min(200, Number(body.dailyTracksMax) || SUGGEST_TRACKS_MAX));
      if (dailyTracksMax < dailyTracksMin) dailyTracksMax = dailyTracksMin;
      const toSave = {
        cacheBustNonce: nextBust,
        dailyRefreshMinutes: Math.max(5, Math.min(7 * 24 * 60, Number(body.dailyRefreshMinutes) || 24 * 60)),
        dailyPlaylistCount: Math.max(1, Math.min(50, Number(body.dailyPlaylistCount) || SUGGEST_PLAYLIST_COUNT)),
        dailyTracksMin,
        dailyTracksMax,
        dailyMinGenreTracks: Math.max(1, Math.min(500, Number(body.dailyMinGenreTracks) || SUGGEST_MIN_GENRE_TRACKS)),
        customDailyPlaylists: Array.isArray(body.customDailyPlaylists)
          ? body.customDailyPlaylists
              .filter((x: any) => x && String(x.id || '').trim())
              .map((x: any) => {
                const id = String(x.id || '').trim();
                const name = String(x.name || '').trim() || 'Playlist';
                const genres = Array.isArray(x.genres)
                  ? x.genres.map((g: any) => String(g).trim()).filter(Boolean)
                  : [];
                // Preserve existing paths if the body omits them (prevents accidental wipe)
                const paths = Array.isArray(x.paths)
                  ? x.paths.map((p: any) => String(p).trim()).filter(Boolean)
                  : (existingPathsById[id] ?? undefined);
                let trackCount: number | undefined;
                if (x.trackCount !== undefined && x.trackCount !== null && Number.isFinite(Number(x.trackCount))) {
                  trackCount = Math.max(1, Math.min(200, Math.floor(Number(x.trackCount))));
                }
                const trackMin =
                  x.trackMin !== undefined && x.trackMin !== null
                    ? Math.max(1, Math.min(200, Number(x.trackMin)))
                    : undefined;
                const trackMax =
                  x.trackMax !== undefined && x.trackMax !== null
                    ? Math.max(1, Math.min(200, Number(x.trackMax)))
                    : undefined;
                if (trackCount === undefined && trackMin !== undefined && trackMax !== undefined && trackMin === trackMax) {
                  trackCount = trackMin;
                }
                const showOnHome = x.showOnHome !== false;
                const visible = x.visible !== false;
                const coverPath = x.coverPath ? String(x.coverPath).trim() : null;
                return { id, name, genres, paths, trackCount, trackMin, trackMax, showOnHome, visible, coverPath };
              })
          : [],
      };
      await store.saveAppDocument('suggestions_config', toSave);
      io.emit('suggestions:daily_updated', { cacheBustNonce: nextBust });
      void syncAllUsersCuratedLibraryPlaylists(store, getMusicIndex).catch((err) =>
        console.error('[admin/suggestions-config] sync user libraries:', err),
      );
      void logActivity(req, 'Suggestions config', 'Admin updated daily suggestions configuration', store);
      res.json({ ok: true, config: await loadSuggestionsConfig(store) });
    } catch (e) {
      console.error('[admin/suggestions-config PUT]', e);
      res.status(500).json({ error: 'Failed to save suggestions config' });
    }
  });

  app.post('/api/admin/suggestions-config/refresh', adminAuthenticate, async (req, res) => {
    try {
      const raw = (await store.loadAppDocument<any>('suggestions_config')) || {};
      const next = {
        ...raw,
        cacheBustNonce: (Number(raw.cacheBustNonce) || 0) + 1,
      };
      await store.saveAppDocument('suggestions_config', next);
      io.emit('suggestions:daily_updated', { cacheBustNonce: Number(next.cacheBustNonce) || 0 });
      void logActivity(req, 'Suggestions refresh', 'Admin forced daily suggestions cache refresh', store);
      res.json({ ok: true, config: await loadSuggestionsConfig(store) });
    } catch (e) {
      console.error('[admin/suggestions-config/refresh]', e);
      res.status(500).json({ error: 'Failed to refresh suggestions' });
    }
  });

  /** Add or remove a single track from a specific curated playlist's paths array. */
  app.patch('/api/admin/suggestions-config/playlist-track', adminAuthenticate, async (req, res) => {
    const playlistId = String(req.body?.playlistId || '').trim();
    const trackPath = String(req.body?.trackPath || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
    const action = String(req.body?.action || '') as 'add' | 'remove';
    if (!playlistId || !trackPath || !['add', 'remove'].includes(action)) {
      return res.status(400).json({ error: 'playlistId, trackPath and action (add|remove) required' });
    }
    try {
      console.log('[catalog/attach] action:', action, 'playlistId:', playlistId, 'trackPath:', trackPath);
      const raw = (await store.loadAppDocument<any>('suggestions_config')) || {};
      const playlists: any[] = Array.isArray(raw.customDailyPlaylists) ? [...raw.customDailyPlaylists] : [];
      // Match by id first; fall back to case-insensitive name match
      let idx = playlists.findIndex((p: any) => String(p.id || '') === playlistId);
      if (idx === -1) {
        idx = playlists.findIndex(
          (p: any) => String(p.name || '').toLowerCase() === playlistId.toLowerCase(),
        );
      }
      // Playlist exists on disk but was never saved to the DB config — auto-create its entry
      if (idx === -1) {
        const defaultName = playlistId.replace(/^(?:Playlists|Albums)\//, '');
        playlists.push({ id: playlistId, name: defaultName, paths: [], genres: [], visible: true, showOnHome: false });
        idx = playlists.length - 1;
        console.log('[catalog/attach] created new DB entry for playlist:', playlistId);
      }
      console.log('[catalog/attach] found playlist at index:', idx, playlists[idx]?.name);
      const pl = { ...playlists[idx] };
      const paths: string[] = Array.isArray(pl.paths) ? [...pl.paths] : [];
      const alreadyIn = paths.includes(trackPath);
      console.log('[catalog/attach] track already in playlist:', alreadyIn);
      if (action === 'add') {
        if (!alreadyIn) paths.push(trackPath);
      } else {
        const i = paths.indexOf(trackPath);
        if (i !== -1) paths.splice(i, 1);
      }
      pl.paths = paths;
      playlists[idx] = pl;
      await store.saveAppDocument('suggestions_config', { ...raw, customDailyPlaylists: playlists });
      console.log('[catalog/attach] saved successfully, trackCount:', paths.length);
      res.json({ success: true, playlistId, trackCount: paths.length, action });
      try { io.emit('suggestions:daily_updated', { cacheBustNonce: Number(raw.cacheBustNonce) || 0 }); } catch {}
    } catch (e) {
      console.error('[admin/suggestions-config/playlist-track]', e);
      res.status(500).json({ error: 'toggle_failed' });
    }
  });

  app.get('/api/admin/system-stats', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const snap = await collectServerTelemetrySnapshot();
      res.json({
        memory: {
          total: snap.mem.total,
          free: snap.mem.free,
          available: snap.mem.available,
          used: snap.mem.processRss,
          activeUsed: snap.mem.used,
          usagePercent: snap.mem.usedPercent,
        },
        cpu: {
          model: snap.cpu.model,
          cores: snap.cpu.cores,
          usagePercent: snap.cpu.currentLoad,
        },
        uptime: snap.uptimeSeconds,
        platform: os.platform(),
        release: os.release(),
      });
    } catch (err) {
      console.error('System stats error:', err);
      res.status(500).json({ error: 'Failed to fetch system stats' });
    }
  });

  app.get('/api/admin/monitoring', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const snapshot = await collectServerTelemetrySnapshot();
      res.json(snapshot);
    } catch (err) {
      console.error('Monitoring error:', err);
      res.status(500).json({ error: 'Failed to fetch monitoring stats' });
    }
  });

  app.get('/api/admin/online-users', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const formatActiveUserSong = (song: any): string | null => {
      if (song == null) return null;
      if (typeof song === 'string') return song.trim() || null;
      if (typeof song === 'object') {
        const title = String(song.title || song.name || '').trim();
        const artist = String(song.artist || '').trim();
        if (title && artist) return `${title} — ${artist}`;
        if (title) return title;
        const path = String(song.path || '').trim();
        if (path) return path.split(/[/\\]/).pop()?.trim() || path;
      }
      return null;
    };
    const onlineList = await getOnlineUsers();
    const users = onlineList.map((u: any) => ({
      username: u.username,
      displayName: u.displayName,
      profilePic: u.profilePic ?? null,
      status: u.status || 'idle',
      song: formatActiveUserSong(u.song),
      ip: u.ip || null,
      socketId: u.socketId || null,
      lastSeen: typeof u.lastSeen === 'number' ? u.lastSeen : Date.now(),
    }));
    res.json({ users, count: users.length });
  });

  app.get('/api/public/config', (_req, res) => {
    res.json({
      fileManagerRequiresUnlock: true,
    });
  });

  app.get('/api/admin/config', adminAuthenticate, (req, res) => {
    res.json({
      fmPasswordConfigured: !!String(store.appConfig.fmPassword || '').trim(),
      referralCodes: store.appConfig.referralCodes,
      expiredReferralCodes: store.appConfig.expiredReferralCodes,
      publicTelpatDiscoveryEnabled: store.appConfig.publicTelpatDiscoveryEnabled !== false,
      telpatMaxOpenRooms: getTelpatMaxOpenRooms(),
    });
  });

  app.post('/api/admin/telpat-capacity', ownerAuthenticate, async (req, res) => {
    const max = Number((req.body as any)?.maxOpenRooms);
    if (!Number.isFinite(max)) return res.status(400).json({ error: 'maxOpenRooms required' });
    store.appConfig.telpatMaxOpenRooms = Math.max(1, Math.min(500, Math.floor(max)));
    await store.saveAppConfigAsync();
    emitSpotifyJamAdminUpdate();
    void logActivity(req, 'telpat_capacity', { maxOpenRooms: store.appConfig.telpatMaxOpenRooms }, store);
    res.json({ success: true, telpatMaxOpenRooms: store.appConfig.telpatMaxOpenRooms });
  });

  app.post('/api/admin/update-fm-password', ownerAuthenticate, async (req, res) => {
    const { newPassword } = req.body;
    if (!newPassword || typeof newPassword !== 'string') return res.status(400).json({ error: 'New password required' });
    store.appConfig.fmPassword = await hashFmPassword(newPassword);
    await store.saveAppConfigAsync();
    void logActivity(req, 'Update FM Password', 'Admin updated file manager password', store);
    res.json({ success: true });
  });

  app.post('/api/admin/telpat-discovery', ownerAuthenticate, async (req, res) => {
    const enabled = !((req.body as any)?.enabled === false);
    store.appConfig.publicTelpatDiscoveryEnabled = enabled;
    await store.saveAppConfigAsync();
    if (!enabled) {
      io.emit('jam:public_list', []);
    } else {
      io.emit('jam:public_list', await getPublicJamList());
    }
    void logActivity(req, 'telpat_discovery_toggle', { enabled }, store);
    res.json({ success: true, publicTelpatDiscoveryEnabled: enabled });
  });

  app.post('/api/admin/music-reindex', adminAuthenticate, (req, res) => {
    if (getApiScope() !== 'all' && getApiScope() !== 'montify') {
      return res.status(400).json({ error: 'Music index not available in this process scope' });
    }
    if (process.env.MONTIBOX_SKIP_MUSIC_INDEX === '1') {
      return res.status(400).json({ error: 'Music indexing disabled (MONTIBOX_SKIP_MUSIC_INDEX=1)' });
    }
    if (isIndexing()) {
      return res.status(409).json({ error: 'Index already running' });
    }
    void indexMusic({ quiet: false }).catch((e) => console.error('[MusicIndex] Admin reindex crashed:', e));
    void logActivity(req, 'music_reindex_requested', {}, store);
    res.json({ success: true, started: true });
  });

  app.get('/api/public/trust', async (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=120');
    try {
      const saved = await store.loadAppDocument<any>('public_trust_page');
      if (saved && saved.version === 1 && Array.isArray(saved.sections) && saved.sections.length > 0) {
        res.json(saved);
        return;
      }
    } catch {}
    res.json(defaultPublicTrustPage());
  });

  app.get('/api/admin/readiness', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.json(await computeReadiness());
  });

  app.post('/api/admin/trust-page', adminAuthenticate, async (req, res) => {
    const body = req.body || {};
    const title = String(body.title || 'Privacy & trust').trim().slice(0, 120);
    const sections = Array.isArray(body.sections) ? body.sections : [];
    const cleaned = sections
      .filter((s: any) => s && typeof s.title === 'string')
      .map((s: any) => ({
        title: String(s.title).trim().slice(0, 160),
        body: String(s.body || '')
          .trim()
          .slice(0, 12000),
      }))
      .filter((s: any) => s.title && s.body)
      .slice(0, 24);
    if (cleaned.length < 1) return res.status(400).json({ error: 'At least one section with title and body required' });
    const doc = { version: 1 as const, title, sections: cleaned, updatedAt: Date.now() };
    await store.saveAppDocument('public_trust_page', doc);
    void logActivity(req, 'trust_page_update', { sections: cleaned.length }, store);
    res.json({ ok: true, page: doc });
  });

  app.get('/api/admin/analytics', adminAuthenticate, async (req, res) => {
    const { summarizePlatformAnalytics } = await import('../services/platformAnalytics');
    const days = Math.min(120, Math.max(1, Number(req.query.days) || 14));
    const summary = await summarizePlatformAnalytics(store, days);
    res.json({
      ...summary,
      note: 'بازدیدکنندگان یکتا با هش IP (محدود) شمارش می‌شوند؛ جمع روزها به‌معنای یکتا در کل دوره نیست.',
    });
  });

  app.get('/api/admin/visit-log', adminAuthenticate, async (req, res) => {
    const { listShellVisitLog } = await import('../services/shellVisitLog');
    const limit = Math.min(2000, Math.max(1, Number(req.query.limit) || 400));
    try {
      const entries = await listShellVisitLog(store, limit);
      res.json({
        entries,
        note: 'هر ردیف هنگام بازدید از پوسته خیمه ثبت می‌شود (همان بازه حدود ۷۵ ثانیه‌ای dedupe). ستون کاربر فقط اگر قبلاً وارد شده باشد پر می‌شود.',
      });
    } catch (e) {
      console.error('[admin/visit-log]', e);
      res.status(500).json({ error: 'visit_log_failed' });
    }
  });

  app.get('/api/admin/health-timeline', adminAuthenticate, (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({
      samples: healthSamples.slice(-180),
      intervalSec: 30,
      thresholds: { warnRssRatio: CAPACITY_WARN_RSS, critRssRatio: CAPACITY_CRIT_RSS },
    });
  });

  app.get('/api/admin/incidents', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const doc = await store.loadAppDocument<{ version: 1; items: any[] }>('server_incidents');
    res.json({ items: Array.isArray(doc?.items) ? doc.items : [] });
  });

  app.post('/api/admin/broadcast-capacity', adminAuthenticate, (req, res) => {
    const message = String(req.body?.message || '').trim();
    const levelRaw = String(req.body?.level || 'warn').toLowerCase();
    const level = levelRaw === 'critical' ? 'critical' : 'warn';
    if (!message || message.length > 420) return res.status(400).json({ error: 'message required, max 420 chars' });
    const now = Date.now();
    const minGap = 5 * 60 * 1000;
    if (now - lastCapacityEmit.admin < minGap) {
      return res.status(429).json({
        error: 'Too soon before another manual broadcast',
        retryAfterMs: minGap - (now - lastCapacityEmit.admin),
      });
    }
    lastCapacityEmit.admin = now;
    io.emit('system:capacity', { level, message, at: now, source: 'admin' });
    void logActivity(req, 'capacity_broadcast', { message, level }, store);
    res.json({ ok: true });
  });

  app.get('/api/admin/users/stats', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const names = await store.listUsernames();
      let totalPlaylists = 0;
      let totalLikes = 0;
      let eitaaUsersCount = 0;
      let transitionalEitaaCount = 0;
      for (const username of names) {
        const row = await store.getUserRow(username);
        if (!row) continue;
        totalPlaylists += row.playlists.length;
        totalLikes += row.favorites.length;
        const p = (row.profile || {}) as Record<string, unknown>;
        const isEitaa =
          p.signupSource === 'eitaa' ||
          p.originSource === 'eitaa' ||
          Boolean(p.eitaaUserId || p.eitaaId || p.eitaa_id || p.eitaaUsername);
        if (isEitaa) {
          if (p.transitionalFromEitaa) transitionalEitaaCount += 1;
          else eitaaUsersCount += 1;
        }
      }
      const behaviorDoc = await loadBehaviorDoc(store).catch(() => null);
      const guestCount = behaviorDoc ? Object.keys(behaviorDoc.guests || {}).length : 0;
      res.json({
        totalUsers: names.filter(Boolean).length,
        totalPlaylists,
        totalLikes,
        eitaaUsersCount,
        transitionalEitaaCount,
        guestCount,
      });
    } catch (e) {
      console.error('admin/users/stats', e);
      res.status(500).json({ error: 'Failed to load stats' });
    }
  });

  app.get('/api/admin/users/:username', adminAuthenticate, async (req, res) => {
    const row = await resolveUserRowByIdentifier(store, req.params.username);
    if (!row) return res.status(404).json({ error: 'User not found' });
    const profile = row.profile as Record<string, unknown>;
    const safeUname = safePublicUsername(profile, row.username);
    res.json({
      user: {
        username: safeUname,
        displayName: String(profile.displayName || safeUname),
        profilePic: profile.profilePic,
        role: profile.role || 'user',
        signupSource: profile.signupSource || null,
        originSource: profile.originSource || null,
        eitaaUsername: profile.eitaaUsername || null,
        transitionalFromEitaa: Boolean(profile.transitionalFromEitaa),
        createdAt: Number(profile.createdAt) || 0,
        referralCode: profile.referralCode || null,
        playlistsCount: row.playlists.length,
        favoritesCount: row.favorites.length,
        playlists: row.playlists,
        favorites: row.favorites,
      },
    });
  });

  app.get('/api/admin/users', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const query = parseListQuery(req, { defaultLimit: 50, maxLimit: 100 });
      const filter = String(req.query.filter || 'all').trim();
      const names = (await store.listUsernames()).filter(Boolean);
      let eitaaCount = 0;
      let eitaaTransitionalCount = 0;
      const summaries = await Promise.all(
        names.map(async (username) => {
          const row = await store.getUserRow(username);
          if (!row) return null;
          const profile = row.profile as Record<string, unknown>;
          const uname = safePublicUsername(profile, row.username);
          const displayName = String(profile.displayName || uname);
          const isEitaa =
            profile.signupSource === 'eitaa' ||
            profile.originSource === 'eitaa' ||
            Boolean(profile.eitaaUserId || profile.eitaaId || profile.eitaa_id || profile.eitaaUsername);
          const isTransitional = Boolean(profile.transitionalFromEitaa);
          if (isEitaa) {
            if (isTransitional) eitaaTransitionalCount += 1;
            else eitaaCount += 1;
          }
          if (filter === 'eitaa' && !(isEitaa && !isTransitional)) return null;
          if (filter === 'eitaa-transitional' && !isTransitional) return null;
          if (query.q) {
            const low = query.q.toLowerCase();
            if (
              !uname.toLowerCase().includes(low) &&
              !displayName.toLowerCase().includes(low) &&
              !String(profile.eitaaUsername || '').toLowerCase().includes(low)
            ) {
              return null;
            }
          }
          return {
            username: uname,
            displayName,
            profilePic: profile.profilePic,
            role: profile.role || 'user',
            signupSource: profile.signupSource || (isEitaa ? 'eitaa' : undefined),
            originSource: profile.originSource || undefined,
            eitaaUsername: profile.eitaaUsername || null,
            transitionalFromEitaa: isTransitional,
            createdAt: Number(profile.createdAt) || 0,
            referralCode: profile.referralCode || null,
            playlistsCount: row.playlists.length,
            favoritesCount: row.favorites.length,
          };
        }),
      );
      const filtered = summaries.filter(Boolean) as Record<string, unknown>[];
      const page = paginateArray(filtered, { ...query, q: '' });
      res.json({
        users: page.items,
        total: page.total,
        page: page.page,
        limit: page.limit,
        offset: page.offset,
        hasMore: page.hasMore,
        counts: {
          eitaa: eitaaCount,
          eitaaTransitional: eitaaTransitionalCount,
        },
      });
    } catch (e) {
      console.error('Error listing users:', e);
      res.status(500).json({ error: 'Failed to list users' });
    }
  });

  app.post('/api/admin/users/:username/password', ownerAuthenticate, async (req, res) => {
    const row = await resolveUserRowByIdentifier(store, req.params.username);
    if (!row) return res.status(404).json({ error: 'User not found' });
    const { newPassword } = req.body;
    (row.profile as any).password = await bcrypt.hash(newPassword, 10);
    await store.saveUserRow(row);
    void logActivity(req, 'Change Password', 'User changed their password', store);
    res.json({ success: true });
  });

  app.post('/api/admin/users/:username/update', adminAuthenticate, async (req, res) => {
    const row = await resolveUserRowByIdentifier(store, req.params.username);
    if (!row) return res.status(404).json({ error: 'User not found' });
    const { displayName, role } = req.body;

    const profile = row.profile as Record<string, unknown>;
    if (displayName) profile.displayName = displayName;
    if (role === 'artist' || role === 'user') {
      profile.role = role;
      delete profile.adminRole;
      if (role === 'user') delete profile.artistVerification;
    }
    row.profile = profile;
    await store.saveUserRow(row);
    await upsertArtistIndexEntry(store, row.username, profile);
    const { syncNamayehArtistDisplayName } = await import('../services/namayehStore');
    await syncNamayehArtistDisplayName(store, String(row.id || row.username), row.username, String(profile.displayName || row.username));
    res.json({ success: true, role: profile.role || 'user' });
  });

  app.delete('/api/admin/users/:username', ownerAuthenticate, async (req, res) => {
    const resolved = await resolveUserRowByIdentifier(store, req.params.username);
    if (!resolved) return res.status(404).json({ error: 'User not found' });
    const username = resolved.username;
    if (username === 'admin') return res.status(403).json({ error: 'Cannot delete super admin' });
    await store.deleteUser(username);
    void logActivity(req, 'delete_user', { username }, store);
    io.emit('admin:users:update');
    res.json({ success: true });
  });

  app.post('/api/admin/login', async (req, res) => {
    const { username, password } = req.body;

    const envAdminUser = String(process.env.ADMIN_USERNAME || "").trim();
    const envAdminPass = String(process.env.ADMIN_PASSWORD || "");
    if (envAdminUser && envAdminPass && username === envAdminUser && password === envAdminPass) {
      let row = await store.getUserRow(username);
      if (!row) {
        row = {
          username,
          profile: {
            username,
            password: "",
            displayName: "مدیر کل",
            profilePic: null,
            createdAt: Date.now(),
          },
          playlists: [],
          favorites: [],
          favoritePlaylists: [],
          listeningHistory: [],
          listeningStats: { daily: {} },
          profileFiles: {},
        };
        await store.saveUserRow(row);
      }
      req.session.user = { username, displayName: "مدیر کل" };
      req.session.adminRole = 'owner';
      return res.json({ success: true, user: req.session.user, role: 'owner' });
    }

    const admins = await getAdminUsers(store);
    const adminUser = admins.find(a => a.username === username);

    if (adminUser && await bcrypt.compare(password, adminUser.passwordHash)) {
      let row = await store.getUserRow(username);
      if (!row) {
        row = {
          username,
          profile: {
            username,
            password: adminUser.passwordHash,
            displayName: adminUser.role === 'owner' ? 'Administrator' : username,
            profilePic: null,
            createdAt: Date.now(),
          },
          playlists: [],
          favorites: [],
          favoritePlaylists: [],
          listeningHistory: [],
          listeningStats: { daily: {} },
          profileFiles: {},
        };
        await store.saveUserRow(row);
      }
      const profile = row.profile as any;
      req.session.user = { username, displayName: profile.displayName };
      req.session.adminRole = adminUser.role;
      res.json({ success: true, user: req.session.user, role: adminUser.role });
    } else {
      res.status(401).json({ error: 'Invalid admin credentials' });
    }
  });

  app.get('/api/admin/admins', ownerAuthenticate, async (req, res) => {
    const admins = await getAdminUsers(store);
    res.json({ admins: admins.map(a => ({ username: a.username, role: a.role, createdAt: a.createdAt })) });
  });

  app.post('/api/admin/admins', ownerAuthenticate, async (req, res) => {
    const { username, password, role } = req.body;
    if (!username || !password || !role) return res.status(400).json({ error: 'Missing fields' });
    if (role !== 'limited') return res.status(400).json({ error: 'Only limited admins can be created' });

    const admins = await getAdminUsers(store);
    if (admins.some(a => a.username === username)) return res.status(400).json({ error: 'Admin already exists' });

    admins.push({
      username,
      passwordHash: await bcrypt.hash(password, 10),
      role: 'limited',
      createdAt: Date.now()
    });
    await saveAdminUsers(admins);

    res.json({ success: true });
  });

  app.delete('/api/admin/admins/:username', ownerAuthenticate, async (req, res) => {
    const { username } = req.params;
    const admins = await getAdminUsers(store);
    const adminIndex = admins.findIndex(a => a.username === username);
    if (adminIndex === -1) return res.status(404).json({ error: 'Admin not found' });
    if (admins[adminIndex].role === 'owner') return res.status(400).json({ error: 'Cannot delete owner' });

    admins.splice(adminIndex, 1);
    await saveAdminUsers(admins);
    res.json({ success: true });
  });

  app.put('/api/admin/admins/:username/password', ownerAuthenticate, async (req, res) => {
    const { username } = req.params;
    const { password } = req.body;
    if (!password) return res.status(400).json({ error: 'Password required' });

    const admins = await getAdminUsers(store);
    const adminIndex = admins.findIndex(a => a.username === username);
    if (adminIndex === -1) return res.status(404).json({ error: 'Admin not found' });
    if (admins[adminIndex].role === 'owner') return res.status(400).json({ error: 'Use owner credentials endpoint' });

    admins[adminIndex].passwordHash = await bcrypt.hash(password, 10);
    await saveAdminUsers(admins);
    res.json({ success: true });
  });

  app.put('/api/admin/owner/credentials', ownerAuthenticate, async (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'Username and password required' });

    const admins = await getAdminUsers(store);
    const owner = admins.find(a => a.role === 'owner');
    if (!owner) return res.status(500).json({ error: 'Owner not found' });

    if (username !== owner.username && admins.some(a => a.username === username && a.role !== 'owner')) {
      return res.status(400).json({ error: 'Username taken by another admin' });
    }

    const oldUsername = owner.username;
    if (oldUsername !== username) {
      const row = await store.getUserRow(oldUsername);
      if (row) {
        row.profile.password = await bcrypt.hash(password, 10);
        await store.saveUserRow(row);
        await renameUserAccount(store, oldUsername, username, { storageDir });
      }
    }

    owner.username = username;
    owner.passwordHash = await bcrypt.hash(password, 10);
    await saveAdminUsers(admins);

    if (req.session.user) {
      req.session.user.username = username;
    }
    res.json({ success: true });
  });

  app.get('/api/notifications', authenticate, (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const query = parseListQuery(req, { defaultLimit: 50, maxLimit: 100 });
    const sorted = [...store.notifications].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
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

  app.get('/api/admin/notifications', adminAuthenticate, (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const query = parseListQuery(req, { defaultLimit: 50, maxLimit: 100 });
    const sorted = [...store.notifications].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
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

  app.post('/api/admin/notifications', adminAuthenticate, async (req, res) => {
    const { title, message, type } = req.body;
    if (!title || !message) return res.status(400).json({ error: 'Title and message required' });

    const newNotification = {
      id: Date.now().toString(),
      title,
      message,
      type: type || 'info',
      timestamp: Date.now()
    };

    store.notifications.unshift(newNotification);
    await store.saveNotifications();

    io.emit('notification:new', newNotification);
    emitNotificationsSync();

    void logActivity(req, 'Create Notification', { title }, store);
    res.json({ success: true, notification: newNotification });
  });

  app.put('/api/admin/notifications/:id', adminAuthenticate, async (req, res) => {
    const { id } = req.params;
    const { title, message, type } = req.body;

    const index = store.notifications.findIndex(n => n.id === id);
    if (index === -1) return res.status(404).json({ error: 'Notification not found' });

    store.notifications[index] = {
      ...store.notifications[index],
      title: title || store.notifications[index].title,
      message: message || store.notifications[index].message,
      type: type || store.notifications[index].type,
      updatedAt: Date.now()
    };

    await store.saveNotifications();
    emitNotificationsSync();
    io.emit('notification:updated', store.notifications[index]);
    res.json({ success: true, notification: store.notifications[index] });
  });

  app.delete('/api/admin/notifications/:id', adminAuthenticate, async (req, res) => {
    const { id } = req.params;
    const index = store.notifications.findIndex(n => n.id === id);
    if (index === -1) return res.status(404).json({ error: 'Notification not found' });

    store.notifications.splice(index, 1);
    await store.saveNotifications();
    emitNotificationsSync();
    io.emit('notification:deleted', { id });
    res.json({ success: true });
  });

  app.post('/api/admin/notifications/:id/resend', adminAuthenticate, (req, res) => {
    const { id } = req.params;
    const notification = store.notifications.find(n => n.id === id);
    if (!notification) return res.status(404).json({ error: 'Notification not found' });

    io.emit('notification:new', notification);
    emitNotificationsSync();
    res.json({ success: true });
  });

  // Mount existing registers with matching credentials/auth
  registerCatalogAdminRoutes(app, {
    store,
    storageDir,
    playlistsDir,
    albumsDir,
    usersMusicsDirName: 'Users-Musics',
    allowedAudioExts: ['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma'],
    sanitizeFileName,
    adminAuthenticate,
    getMusicIndex,
    setMusicIndex,
    rebuildMusicIndexPathMap,
    loadMusicIndexCache: async () => {
      const fb = { version: 1 as const, updatedAt: 0, tracks: {} };
      try {
        const parsed = await store.loadMusicIndexCache<any>(null);
        if (!parsed || parsed.version !== 1 || typeof parsed.tracks !== 'object') return fb;
        return parsed;
      } catch (error) {
        return fb;
      }
    },
    saveMusicIndexCache: (cache) => {
      store.saveMusicIndexCache(cache);
    },
    lookupTrackByPath: (p) => lookupMusicIndexByRelativePath(p),
    scheduleMusicIndexSoon,
    indexSingleTrackFromFile,
  });

  registerAdminArtistRoutes(app, {
    store,
    adminAuthenticate,
    adminUsername: (req) => req.session.user?.username || 'admin',
    platformAdminUsernames: async () => (await getAdminUsers(store)).map((a) => a.username),
    storageDir,
    usersMusicsDirName: 'Users-Musics',
    allowedAudioExts: ['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma'],
    sanitizeFileName,
    getMusicIndex,
    setMusicIndex,
    rebuildMusicIndexPathMap,
    loadMusicIndexCache: async () => {
      const fb = { version: 1 as const, updatedAt: 0, tracks: {} };
      try {
        const parsed = await store.loadMusicIndexCache<any>(null);
        if (!parsed || parsed.version !== 1 || typeof parsed.tracks !== 'object') return fb;
        return parsed;
      } catch {
        return fb;
      }
    },
    saveMusicIndexCache: (cache) => {
      store.saveMusicIndexCache(cache);
    },
    indexSingleTrackFromFile,
    scheduleMusicIndexSoon,
  });

  registerAdminNamayehRoutes(app, {
    store,
    storageDir,
    adminAuthenticate,
    getMusicIndex,
  });

  registerHomeExploreAdminRoutes(app, {
    store,
    adminAuthenticate,
    getMusicIndex,
    storageDir,
    playlistsDir,
    albumsDir,
  });
}
