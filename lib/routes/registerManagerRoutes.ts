import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { trustedRateLimitKeyGenerator } from '../security/clientIp';
import type { Express, Request, Response } from 'express';
import { parseFile } from 'music-metadata';
import {
  ensureOptimizedTrackSidecarFromAudio,
  optimizeBannerImage,
  optimizeCollectionCover,
  optimizeProfilePhoto,
  writeOptimizedTrackSidecar,
} from '../utils/imageOptimizer';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  createManagerAuthenticate,
  getManagedArtist,
  getManagedManagerUsername,
  issueManagerToken,
  requireManagerPermission,
  resolveManagerFromRequest,
  revokeManagerBearer,
  type ManagerProfile,
} from '../utils/managerAuth';
import {
  resolveUserRowByIdentifier,
  safePublicUsername,
} from '../services/usernameService';
import { applyImageCdnCacheHeaders } from '../utils/cdnImageCache';
import { trackBelongsToArtist } from '../services/artistAnalytics';
import { syncArtistsForSingleTrack } from '../services/artistAutoSync';
import { sendApiError } from '../utils/http';
import { containInsideStorage } from '../utils/storagePath';
import {
  loadNamayehCatalog,
  saveNamayehCatalog,
  getArtistProfile,
  loadUsernameAliases,
  type NamayehItem,
} from '../services/namayehStore';
import {
  setTrackOverride,
  setManyTrackOverrides,
  removeTrackOverride,
  loadMetadataOverrides,
  bumpCatalogVersion,
  type TrackMetadataOverride,
} from '../services/musicMetadataOverrides';
import {
  canEmbedMetadataInFile,
  embedTrackCoverInFile,
  embedTrackMetadataInFile,
} from '../media/embedTrackMetadata';
import { syncManyTracksInAllUserLibraries } from '../services/syncTrackFieldsInUserLibraries';
import { loadCatalogGenreRegistry, saveCatalogGenreRegistry } from '../services/catalogGenreRegistry';
import { upsertArtistIndexEntry } from '../services/artistIndex';
import { loadTrackPlayStats, trackStatsKey } from '../services/trackPlayStats';
import { meili, LYRICS_INDEX } from '../services/meiliClient';
import { invalidateCatalogArtistsCache } from '../services/catalogArtistsCache';
import { followerCountFromDoc, loadArtistFollows } from '../services/artistFollows';
import { getNamayehViewCounts, getNamayehSaveCounts } from '../services/namayehEngagement';
import { getNamayehLikeCounts } from '../services/namayehLikes';
import { emptyDeviceCounters, pickDeviceCount, type ClientDevice } from '../services/analyticsDevice';
import { parseDeviceFilter } from '../services/campaignAnalytics';

// ── Analytics cache (keyed by "username:range") ───────────────
const analyticsCache = new Map<string, { data: unknown; ts: number }>();
const ANALYTICS_CACHE_TTL = 5 * 60 * 1000;

export function invalidateManagerAnalyticsCache(artistUsername: string): void {
  for (const key of [...analyticsCache.keys()]) {
    if (key.startsWith(`${artistUsername}:`)) analyticsCache.delete(key);
  }
}

const MANAGER_MUSIC_MAX_BYTES = Number(process.env.MANAGER_MUSIC_MAX_BYTES || 150 * 1024 * 1024);
const MANAGER_PHOTO_MAX_BYTES = 8 * 1024 * 1024;
const MANAGER_BANNER_MAX_BYTES = 12 * 1024 * 1024;
const MANAGER_NAMAYEH_MAX_BYTES = Number(process.env.MANAGER_NAMAYEH_MAX_BYTES || 300 * 1024 * 1024);
const MANAGER_CHUNK_SIZE_BYTES = 2 * 1024 * 1024; // 2MB chunks bypass strict Nginx/CDN/Cloud Run body limits
const SAFE_UPLOAD_ID_RE = /^[a-f0-9]{24}$/;

const AUDIO_EXTS = new Set(['.mp3', '.m4a', '.ogg', '.wav', '.flac', '.aac', '.wma']);
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v']);

function safePath(root: string, rel: string): string | null {
  return containInsideStorage(root, rel);
}

function artistStorageDir(storageDir: string, artistUsername: string): string {
  return path.join(storageDir, 'Artists', artistUsername);
}

function sanitizeName(raw: string): string {
  return raw
    .replace(/[/\\:*?"<>|]/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

export type ManagerRouteDeps = {
  store: MontiboxDataStore;
  storageDir: string;
  getMusicIndex: () => Record<string, unknown>[];
  setMusicIndex?: (tracks: Record<string, unknown>[]) => void;
  rebuildMusicIndexPathMap?: () => void;
  loadMusicIndexCache?: () => Promise<{
    version: 1;
    updatedAt: number;
    tracks: Record<string, { size: number; modified: number; track: Record<string, unknown> }>;
  }>;
  saveMusicIndexCache?: (cache: {
    version: 1;
    updatedAt: number;
    tracks: Record<string, { size: number; modified: number; track: Record<string, unknown> }>;
  }) => void;
  scheduleMusicIndexSoon: () => void;
  loadLyricsDoc?: () => Promise<{ entries: Record<string, unknown> }>;
  mutateLyricsDoc?: (mutator: (doc: { entries: Record<string, unknown> }) => { doc: { entries: Record<string, unknown> }; result: unknown; verify?: Array<{ key: string; expectedUpdatedAt: number | null }> }) => Promise<unknown>;
  invalidateLyricsDocCache?: () => void;
};

export function registerManagerRoutes(app: Express, deps: ManagerRouteDeps): void {
  const {
    store,
    storageDir,
    getMusicIndex,
    setMusicIndex,
    rebuildMusicIndexPathMap,
    loadMusicIndexCache,
    saveMusicIndexCache,
    scheduleMusicIndexSoon,
    loadLyricsDoc,
    mutateLyricsDoc,
    invalidateLyricsDocCache,
  } = deps;
  const managerAuthenticate = createManagerAuthenticate(store);

  const loadManagedArtistCtx = async (artistUsername: string) => {
    const row = (await resolveUserRowByIdentifier(store, artistUsername).catch(() => null))
      ?? (await store.getUserRow(artistUsername).catch(() => null));
    const canonicalUsername = row?.username || artistUsername;
    const profile = (row?.profile || {}) as Record<string, unknown>;
    const legacy = Array.isArray(profile.legacyUsernames)
      ? (profile.legacyUsernames as unknown[]).map((u) => String(u || '').trim()).filter(Boolean)
      : [];
    const legacyAliases = new Set<string>(legacy);
    try {
      const rawAliases = await loadUsernameAliases(store);
      for (const [oldName, target] of Object.entries(rawAliases)) {
        if (target === canonicalUsername && oldName.trim()) {
          legacyAliases.add(oldName.trim());
        }
      }
    } catch { /* non-critical */ }
    const aliases = new Set<string>([
      canonicalUsername.trim().toLowerCase(),
      artistUsername.trim().toLowerCase(),
      ...[...legacyAliases].map((u) => u.toLowerCase()),
    ]);
    const displayName = String(profile.displayName || safePublicUsername(profile, canonicalUsername)).trim();
    return {
      row,
      canonicalUsername,
      profile,
      displayName,
      displayNameLower: displayName.toLowerCase(),
      aliases,
      legacyAliases,
      safeHandle: safePublicUsername(profile, canonicalUsername),
    };
  };

  const ownsTrackInArtist = (
    relPath: string,
    ctx: Awaited<ReturnType<typeof loadManagedArtistCtx>>,
  ) => {
    const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = norm.split('/');
    if (parts.length >= 2 && parts[0].toLowerCase() === 'artists' && ctx.aliases.has(parts[1].trim().toLowerCase())) {
      return { owned: true, track: getMusicIndex().find((t) => String(t.path || '').replace(/\\/g, '/') === norm) };
    }
    const track = getMusicIndex().find((t) => {
      const p = String(t.path || '').replace(/\\/g, '/');
      if (p !== norm) return false;
      return trackBelongsToArtist(t, ctx.canonicalUsername, ctx.profile, ctx.legacyAliases);
    });
    return { owned: !!track, track };
  };

  const tempDir = path.join(storageDir, '..', 'uploads', 'manager-temp');
  fs.mkdirSync(tempDir, { recursive: true });

  const musicUpload = multer({
    dest: tempDir,
    limits: { fileSize: MANAGER_MUSIC_MAX_BYTES },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      if (!AUDIO_EXTS.has(ext)) { cb(new Error('invalid_audio')); return; }
      cb(null, true);
    },
  });

  const photoUpload = multer({
    dest: tempDir,
    limits: { fileSize: MANAGER_PHOTO_MAX_BYTES },
    fileFilter: (_req, file, cb) => {
      if (!file.mimetype?.startsWith('image/')) { cb(new Error('invalid_image')); return; }
      cb(null, true);
    },
  });

  const bannerUpload = multer({
    dest: tempDir,
    limits: { fileSize: MANAGER_BANNER_MAX_BYTES },
    fileFilter: (_req, file, cb) => {
      if (!file.mimetype?.startsWith('image/')) { cb(new Error('invalid_image')); return; }
      cb(null, true);
    },
  });

  const namayehUpload = multer({
    dest: tempDir,
    limits: { fileSize: MANAGER_NAMAYEH_MAX_BYTES },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      if (!VIDEO_EXTS.has(ext) && !file.mimetype?.startsWith('video/')) {
        cb(new Error('invalid_video')); return;
      }
      cb(null, true);
    },
  });

  const coverUpload = multer({
    dest: tempDir,
    limits: { fileSize: MANAGER_PHOTO_MAX_BYTES },
    fileFilter: (_req, file, cb) => {
      if (!file.mimetype?.startsWith('image/')) { cb(new Error('invalid_image')); return; }
      cb(null, true);
    },
  });

  const chunkTempRoot = path.join(tempDir, 'chunks');
  fs.mkdirSync(chunkTempRoot, { recursive: true });
  const chunkUpload = multer({
    dest: chunkTempRoot,
    limits: { fileSize: MANAGER_CHUNK_SIZE_BYTES + 1024 * 1024 },
  });

  const wrapUpload =
    (mw: (req: Request, res: Response, cb: (err?: any) => void) => void, maxMb: number) =>
    (req: Request, res: Response, next: () => void) => {
      mw(req, res, (err?: any) => {
        if (!err) return next();
        if (err?.code === 'LIMIT_FILE_SIZE') {
          return sendApiError(
            res,
            413,
            'payload_too_large',
            `حجم فایل بیشتر از سقف مجاز (${maxMb} مگابایت) است.`,
          );
        }
        if (err?.message === 'invalid_audio') {
          return sendApiError(res, 400, 'bad_request', 'فرمت فایل صوتی پشتیبانی نمی‌شود.');
        }
        if (err?.message === 'invalid_video') {
          return sendApiError(res, 400, 'bad_request', 'فرمت فایل ویدیویی پشتیبانی نمی‌شود.');
        }
        if (err?.message === 'invalid_image') {
          return sendApiError(res, 400, 'bad_request', 'فرمت تصویر پشتیبانی نمی‌شود.');
        }
        return sendApiError(res, 400, 'upload_error', 'خطا در دریافت فایل آپلودشده.');
      });
    };

  const loginLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 20,
    keyGenerator: trustedRateLimitKeyGenerator,
    validate: { keyGeneratorIpFallback: false },
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: { code: 'rate_limited', message: 'تعداد تلاش بیش از حد مجاز — یک دقیقه صبر کنید.' } },
  });

  const logAction = (
    managerUsername: string,
    artistUsername: string,
    action: string,
    details?: Record<string, unknown>,
  ) => {
    void store.appendActivity({
      type: 'manager_action',
      action,
      managerUsername,
      artistUsername,
      timestamp: Date.now(),
      ...details,
    });
  };

  // ──────────────────────────────────────────────────────────
  // AUTH
  // ──────────────────────────────────────────────────────────

  app.post('/api/manager/auth/login', loginLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const { username, password } = req.body || {};
    if (!username || !password) {
      return sendApiError(res, 400, 'bad_request', 'نام کاربری و رمز عبور الزامی است.');
    }
    const cleanInput = String(username).trim().toLowerCase();
    let row = await resolveUserRowByIdentifier(store, cleanInput);
    if (!row) {
      // Fallback: case-insensitive scan if user file was saved with mixed casing
      const all = await store.listUsernames();
      const hit = all.find((u) => u.trim().toLowerCase() === cleanInput);
      if (hit) row = await store.getUserRow(hit);
    }
    if (!row) return sendApiError(res, 401, 'unauthorized', 'نام کاربری یا رمز عبور اشتباه است.');

    const mgrProfile = row.profile as Record<string, unknown>;
    const mp = mgrProfile.managerProfile as ManagerProfile | undefined;
    if (!mp?.passwordHash || !mp.artistUsername) {
      return sendApiError(res, 401, 'unauthorized', 'نام کاربری یا رمز عبور اشتباه است.');
    }

    const match = await bcrypt.compare(String(password), mp.passwordHash);
    if (!match) {
      return sendApiError(res, 401, 'unauthorized', 'نام کاربری یا رمز عبور اشتباه است.');
    }

    const actualManagerUsername = String(row.username || cleanInput);
    const artistRow = await resolveUserRowByIdentifier(store, mp.artistUsername);
    const canonicalArtistUsername = artistRow?.username || mp.artistUsername;
    if (artistRow && mp.artistUsername !== canonicalArtistUsername) {
      mp.artistUsername = canonicalArtistUsername;
      mgrProfile.managerProfile = mp;
      row.profile = mgrProfile;
      await store.saveUserRow(row).catch(() => undefined);
    }

    const artistProfile = (artistRow?.profile || {}) as Record<string, unknown>;
    const displayName = String(mgrProfile.displayName || safePublicUsername(mgrProfile, actualManagerUsername));

    req.session.managerUsername = actualManagerUsername;
    req.session.artistUsername = canonicalArtistUsername;
    req.session.managerDisplayName = displayName;
    req.session.managerPermissions = mp.permissions;

    // Wait for FileSessionStore / MongoStore write BEFORE returning response so immediate
    // navigation to /manager never races with an unpersisted session file!
    await new Promise<void>((resolve, reject) => {
      req.session.save((err) => (err ? reject(err) : resolve()));
    });

    const token = await issueManagerToken(store, {
      managerUsername: actualManagerUsername,
      artistUsername: canonicalArtistUsername,
      displayName,
      permissions: mp.permissions,
    });

    logAction(actualManagerUsername, canonicalArtistUsername, 'login');

    res.json({
      success: true,
      token,
      managerUsername: safePublicUsername(mgrProfile, actualManagerUsername),
      artistUsername: safePublicUsername(artistProfile, canonicalArtistUsername),
      displayName,
      permissions: mp.permissions,
    });
  });

  app.post('/api/manager/auth/logout', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const mgr = getManagedManagerUsername(req);
    const art = req.session?.artistUsername;
    await revokeManagerBearer(store, req).catch(() => undefined);
    req.session.destroy(() => {
      res.clearCookie('khime_manager_sid');
      if (mgr && art) logAction(mgr, art, 'logout');
      res.json({ success: true });
    });
  });

  app.get('/api/manager/auth/me', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const resolved = await resolveManagerFromRequest(store, req);
    if (!resolved) {
      return res.json({ loggedIn: false });
    }
    const stillManager = await resolveUserRowByIdentifier(store, resolved.managerUsername).catch(() => null);
    const profile = stillManager?.profile as Record<string, unknown> | undefined;
    if (!profile?.managerProfile) {
      req.session.destroy(() => undefined);
      await revokeManagerBearer(store, req).catch(() => undefined);
      return res.json({ loggedIn: false });
    }
    const artistRow = await resolveUserRowByIdentifier(store, resolved.artistUsername).catch(() => null);
    const artistProfile = (artistRow?.profile || {}) as Record<string, unknown>;
    res.json({
      loggedIn: true,
      managerUsername: safePublicUsername(profile, resolved.managerUsername),
      artistUsername: safePublicUsername(artistProfile, resolved.artistUsername),
      displayName: resolved.displayName,
      permissions: resolved.permissions,
    });
  });

  // ──────────────────────────────────────────────────────────
  // PROFILE
  // ──────────────────────────────────────────────────────────

  app.get('/api/manager/profile', managerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ctx = await loadManagedArtistCtx(getManagedArtist(req));
    if (!ctx.row) return sendApiError(res, 404, 'not_found', 'آرتیست یافت نشد.');
    const ap = getArtistProfile(ctx.profile);
    res.json({
      username: ctx.safeHandle,
      displayName: ctx.profile.displayName,
      stageName: ap.stageName,
      headline: ap.headline,
      bio: ap.bio,
      bannerUrl: ap.bannerUrl,
      profilePic: ctx.profile.profilePic,
    });
  });

  app.put('/api/manager/profile', managerAuthenticate, requireManagerPermission('editProfile'), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ctx = await loadManagedArtistCtx(getManagedArtist(req));
    if (!ctx.row) return sendApiError(res, 404, 'not_found', 'آرتیست یافت نشد.');
    const profile = ctx.profile;
    const ap = getArtistProfile(profile);
    const { displayName, bio, headline, stageName } = req.body || {};
    if (typeof displayName === 'string') profile.displayName = displayName.slice(0, 60);
    profile.artistProfile = {
      ...ap,
      ...(typeof bio === 'string' ? { bio: bio.slice(0, 1000) } : {}),
      ...(typeof headline === 'string' ? { headline: headline.slice(0, 120) } : {}),
      ...(typeof stageName === 'string' ? { stageName: stageName.slice(0, 60) } : {}),
    };
    ctx.row.profile = profile;
    await store.saveUserRow(ctx.row);
    await upsertArtistIndexEntry(store, ctx.canonicalUsername, profile);
    logAction(getManagedManagerUsername(req), ctx.canonicalUsername, 'edit_profile');
    res.json({ success: true });
  });

  // Public endpoint — serves artist profile photos stored under ArtistBanners/{slug}/
  app.get('/api/artist-photo/:slug/:file', (req, res) => {
    const slug = path.basename(String(req.params.slug || ''));
    const file = path.basename(String(req.params.file || ''));
    if (!slug || !file) return res.status(400).end();
    const filePath = path.join(storageDir, 'ArtistBanners', slug, file);
    if (!fs.existsSync(filePath)) return res.status(404).end();
    applyImageCdnCacheHeaders(req, res, 'mutable');
    res.type('image/webp');
    res.sendFile(filePath);
  });

  app.post('/api/manager/profile/photo', managerAuthenticate, requireManagerPermission('editProfile'), photoUpload.single('photo'), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const file = req.file;
    if (!file) return sendApiError(res, 400, 'bad_request', 'فایل تصویر ارسال نشد.');
    const artistUsername = getManagedArtist(req);
    const artistSlug = artistUsername.replace(/\s+/g, '_');
    try {
      const { full: webpBuf, thumb: thumbBuf } = await optimizeProfilePhoto(file.path);
      fs.existsSync(file.path) && fs.unlinkSync(file.path);

      const artistPhotoDir = path.join(storageDir, 'ArtistBanners', artistSlug);
      await fs.promises.mkdir(artistPhotoDir, { recursive: true });
      await fs.promises.writeFile(path.join(artistPhotoDir, 'profile.webp'), webpBuf);
      await fs.promises.writeFile(path.join(artistPhotoDir, 'profile_thumb.webp'), thumbBuf);

      const ts = Date.now();
      // Serve the FULL-resolution profile.webp (not the 80px thumb) — the app uses this URL for
      // the large profile header, so pointing it at the thumb was the source of the blur.
      const photoUrl = `/api/artist-photo/${encodeURIComponent(artistSlug)}/profile.webp`;
      const profilePicUrl = `${photoUrl}?t=${ts}`;

      // Best-effort: update artist UserRow profilePic if the row exists
      const artistRow = await store.getUserRow(artistUsername).catch(() => null);
      if (artistRow) {
        artistRow.profile = { ...artistRow.profile, profilePic: photoUrl };
        await store.saveUserRow(artistRow).catch((e: unknown) => console.error('[manager/photo] saveUserRow failed:', e));
      }

      // Update catalog_artist_covers so the browse list reflects the new photo
      const coverKey = String(artistUsername).trim().toLowerCase().replace(/\s+/g, ' ');
      const covers = (await store.loadAppDocument<Record<string, string>>('catalog_artist_covers')) ?? {};
      covers[coverKey] = photoUrl;
      await store.saveAppDocument('catalog_artist_covers', covers);

      const indexProfile = (artistRow?.profile as Record<string, unknown>) ?? { username: artistUsername, displayName: artistUsername, isArtist: true, role: 'artist' };
      await upsertArtistIndexEntry(store, artistUsername, { ...indexProfile, profilePic: photoUrl });
      invalidateCatalogArtistsCache();
      logAction(getManagedManagerUsername(req), artistUsername, 'upload_profile_photo');
      res.json({ success: true, profilePic: profilePicUrl });
    } catch (err) {
      fs.existsSync(file.path) && fs.unlinkSync(file.path);
      console.error('[manager/photo]', err);
      sendApiError(res, 500, 'internal', 'خطا در پردازش تصویر.');
    }
  });

  app.post('/api/manager/banner', managerAuthenticate, requireManagerPermission('editBanner'), bannerUpload.single('banner'), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const file = req.file;
    if (!file) return sendApiError(res, 400, 'bad_request', 'فایل بنر ارسال نشد.');
    const artistUsername = getManagedArtist(req);
    try {
      const row = await store.getUserRow(artistUsername);
      if (!row) { fs.existsSync(file.path) && fs.unlinkSync(file.path); return sendApiError(res, 404, 'not_found', 'آرتیست یافت نشد.'); }

      const bannerDir = path.join(storageDir, 'ArtistBanners');
      fs.mkdirSync(bannerDir, { recursive: true });
      const bannerPath = path.join(bannerDir, `${artistUsername}.webp`);
      const bannerOpt = await optimizeBannerImage(file.path, 'profile_banner');
      await fs.promises.writeFile(bannerPath, bannerOpt.buffer);
      fs.existsSync(file.path) && fs.unlinkSync(file.path);

      const ap = getArtistProfile(row.profile as Record<string, unknown>);
      // Use the correct serving endpoint /api/artist/banner/:username (not /api/artist-banner/)
      const bannerUrl = `/api/artist/banner/${encodeURIComponent(artistUsername)}`;
      row.profile = { ...row.profile, artistProfile: { ...ap, bannerUrl } };
      await store.saveUserRow(row);
      await upsertArtistIndexEntry(store, artistUsername, row.profile as Record<string, unknown>);
      invalidateCatalogArtistsCache();
      logAction(getManagedManagerUsername(req), artistUsername, 'upload_banner');
      res.json({ success: true, bannerUrl: `${bannerUrl}?v=${Date.now()}` });
    } catch (err) {
      fs.existsSync(file.path) && fs.unlinkSync(file.path);
      console.error('[manager/banner]', err);
      sendApiError(res, 500, 'internal', 'خطا در پردازش بنر.');
    }
  });

  // ──────────────────────────────────────────────────────────
  // MUSIC
  // ──────────────────────────────────────────────────────────

  app.get('/api/manager/music', managerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ctx = await loadManagedArtistCtx(getManagedArtist(req));

    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(50, Math.max(1, Number(req.query.pageSize) || 20));

    const all = getMusicIndex().filter((t) =>
      trackBelongsToArtist(t, ctx.canonicalUsername, ctx.profile, ctx.legacyAliases),
    );
    const total = all.length;
    const start = (page - 1) * pageSize;
    const slice = all.slice(start, start + pageSize);

    // Enrich with hasLyrics flag
    let lyricsEntries: Record<string, unknown> = {};
    try {
      const lyricsDoc = await store.loadAppDocument<{ entries: Record<string, unknown> }>('lyrics');
      if (lyricsDoc?.entries) lyricsEntries = lyricsDoc.entries;
    } catch { /* ignore */ }
    const tracks = slice.map((t) => {
      const p = String(t.path || '').replace(/\\/g, '/');
      const entry = lyricsEntries[p] as { text?: unknown; kind?: unknown; syncedLines?: unknown } | undefined;
      const hasText = !!(entry && typeof entry.text === 'string' && entry.text.trim().length > 0);
      const hasSynced = !!(entry && Array.isArray(entry.syncedLines) && entry.syncedLines.length > 0);
      const hasLyrics = hasText || hasSynced;
      const lyricsKind: 'synced' | 'plain' | null = hasLyrics
        ? entry?.kind === 'synced' || hasSynced
          ? 'synced'
          : 'plain'
        : null;
      return { ...t, hasLyrics, lyricsKind };
    });

    res.json({ tracks, total, page, pageSize, totalPages: Math.ceil(total / pageSize) });
  });

  app.post('/api/manager/music/upload', managerAuthenticate, requireManagerPermission('uploadMusic'), wrapUpload(musicUpload.single('file'), Math.round(MANAGER_MUSIC_MAX_BYTES / 1024 / 1024)), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const file = req.file;
    if (!file) return sendApiError(res, 400, 'bad_request', 'فایل صوتی ارسال نشد.');
    const artistUsername = getManagedArtist(req);

    try {
      const ext = path.extname(file.originalname).toLowerCase();
      if (!AUDIO_EXTS.has(ext)) {
        fs.existsSync(file.path) && fs.unlinkSync(file.path);
        return sendApiError(res, 400, 'bad_request', 'فرمت فایل پشتیبانی نمی‌شود.');
      }

      const { title, album, category, genre } = req.body || {};
      const destDir = album
        ? safePath(storageDir, `Artists/${artistUsername}/${sanitizeName(String(album))}`)
        : safePath(storageDir, `Artists/${artistUsername}`);

      if (!destDir) {
        fs.existsSync(file.path) && fs.unlinkSync(file.path);
        return sendApiError(res, 400, 'bad_request', 'مسیر نامعتبر.');
      }
      fs.mkdirSync(destDir, { recursive: true });

      const baseName = sanitizeName(path.basename(file.originalname, ext)) || 'track';
      const stamp = Date.now().toString(36);
      const finalName = `${stamp}_${baseName}${ext}`;
      const finalPath = path.join(destDir, finalName);

      try { fs.renameSync(file.path, finalPath); } catch {
        fs.copyFileSync(file.path, finalPath);
        fs.unlinkSync(file.path);
      }

      // Use the manager's display name as the canonical artist name, ignoring file metadata.
      const artistRow = await store.getUserRow(artistUsername).catch(() => null);
      const artistDisplayName = String(
        (artistRow?.profile as Record<string, unknown> | undefined)?.displayName || artistUsername,
      );

      let parsedTitle = baseName;
      let parsedAlbum = album || '';
      let duration = 0;
      let hasCover = false;
      try {
        const extractedSidecar = await ensureOptimizedTrackSidecarFromAudio(finalPath).catch(() => false);
        const m = await parseFile(finalPath);
        parsedTitle = m.common.title || baseName;
        parsedAlbum = m.common.album || album || '';
        duration = m.format.duration || 0;
        hasCover = extractedSidecar || !!m.common.picture?.[0];
      } catch { /* keep defaults */ }

      const relPath = path.relative(storageDir, finalPath).replace(/\\/g, '/');

      // Always write artist override so differing file metadata never creates a second identity.
      const styleName = String(genre || category || '').trim().slice(0, 60);
      // Register a brand-new style in the shared registry so it shows up everywhere.
      if (styleName) {
        try {
          const registry = await loadCatalogGenreRegistry(store);
          if (!registry.includes(styleName)) await saveCatalogGenreRegistry(store, [...registry, styleName]);
        } catch { /* non-critical */ }
      }
      // The panel is the single source of truth for album and style — we keep only the
      // cover and (optionally) the title from the file's own metadata. So album/genre are
      // ALWAYS written from what was entered here: a value when provided, or an explicit
      // empty (''/[]) to clear whatever the file had embedded. Otherwise a file's own
      // album/genre would leak onto Khime alongside the manager's choice.
      await setTrackOverride(store, relPath, {
        artist: artistDisplayName,
        ...(title ? { title: String(title).slice(0, 200) } : {}),
        album: album ? String(album).slice(0, 200) : '',
        category: styleName ? styleName.slice(0, 100) : '',
        genres: styleName ? [styleName] : [],
      });

      await syncArtistsForSingleTrack(store, {
        path: relPath,
        artist: artistDisplayName,
        title: title ? String(title) : parsedTitle,
        artistUsername,
      });

      scheduleMusicIndexSoon();
      void bumpCatalogVersion(store); // live-notify public app + admin of catalog change
      invalidateManagerAnalyticsCache(artistUsername);
      logAction(getManagedManagerUsername(req), artistUsername, 'upload_music', { file: finalName });

      res.json({
        success: true,
        path: relPath,
        title: (title ? String(title) : parsedTitle),
        artist: artistDisplayName,
        album: album ? String(album) : '', // panel is source of truth; file album is ignored
        duration,
        hasCover,
      });
    } catch (err) {
      fs.existsSync(file.path) && fs.unlinkSync(file.path);
      console.error('[manager/music/upload]', err);
      sendApiError(res, 500, 'internal', 'خطا در آپلود فایل.');
    }
  });

  app.put('/api/manager/music/:encodedPath', managerAuthenticate, requireManagerPermission('uploadMusic'), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ctx = await loadManagedArtistCtx(getManagedArtist(req));
    const artistUsername = ctx.canonicalUsername;
    const relPath = decodeURIComponent(req.params.encodedPath).replace(/\\/g, '/').replace(/^\/+/, '');
    const { owned } = ownsTrackInArtist(relPath, ctx);
    if (!owned) return sendApiError(res, 403, 'forbidden', 'دسترسی به این فایل مجاز نیست.');

    const { title, album, category, year, created_date } = req.body || {};
    const patch: Record<string, unknown> = {};
    if (typeof title === 'string') patch.title = title.slice(0, 200);
    if (typeof album === 'string') patch.album = album.slice(0, 200);
    if (typeof category === 'string') {
      patch.category = category.slice(0, 100);
      // The app and admin read the track's style from `genres`, so keep it in sync with the
      // category here (mirrors the upload handler). Otherwise editing the style on a manager
      // track left the displayed genre stale/empty until it was re-set in the admin panel.
      const style = category.trim();
      patch.genres = style ? [style.slice(0, 60)] : [];
    }
    if (year !== undefined) patch.year = year ? Number(year) : null;
    if (typeof created_date === 'string') patch.created_date = created_date;

    if (Object.keys(patch).length === 0) return sendApiError(res, 400, 'bad_request', 'هیچ فیلدی برای بروزرسانی ارسال نشد.');
    await setTrackOverride(store, relPath, patch as Parameters<typeof setTrackOverride>[2]);
    scheduleMusicIndexSoon();
    void bumpCatalogVersion(store); // live-notify public app + admin of catalog change
    logAction(getManagedManagerUsername(req), artistUsername, 'edit_track', { relPath });
    res.json({ success: true });
  });

  app.delete('/api/manager/music/:encodedPath', managerAuthenticate, requireManagerPermission('uploadMusic'), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ctx = await loadManagedArtistCtx(getManagedArtist(req));
    const artistUsername = ctx.canonicalUsername;
    const relPath = decodeURIComponent(req.params.encodedPath).replace(/\\/g, '/').replace(/^\/+/, '');
    const { owned } = ownsTrackInArtist(relPath, ctx);
    if (!owned) return sendApiError(res, 403, 'forbidden', 'دسترسی به این فایل مجاز نیست.');

    const fullPath = safePath(storageDir, relPath);
    if (!fullPath) return sendApiError(res, 400, 'bad_request', 'مسیر نامعتبر.');
    if (!fs.existsSync(fullPath)) return sendApiError(res, 404, 'not_found', 'فایل یافت نشد.');

    fs.unlinkSync(fullPath);
    // Clean up any sidecar cover files
    try {
      const dir = path.dirname(fullPath);
      const base = path.basename(fullPath, path.extname(fullPath));
      for (const ext of ['.cover.webp', '.cover.jpg', '.cover.jpeg', '.cover.png']) {
        const sp = path.join(dir, `${base}${ext}`);
        if (fs.existsSync(sp)) fs.unlinkSync(sp);
      }
    } catch { /* non-critical */ }
    await removeTrackOverride(store, relPath);
    if (setMusicIndex) {
      setMusicIndex(
        getMusicIndex().filter((t) => String(t.path || '').replace(/\\/g, '/').replace(/^\/+/, '') !== relPath),
      );
    }
    if (loadMusicIndexCache && saveMusicIndexCache) {
      try {
        const cache = await loadMusicIndexCache();
        for (const k of Object.keys(cache.tracks || {})) {
          if (k.replace(/\\/g, '/').replace(/^\/+/, '') === relPath) delete cache.tracks[k];
        }
        cache.updatedAt = Date.now();
        saveMusicIndexCache(cache);
      } catch { /* non-critical */ }
    }
    if (rebuildMusicIndexPathMap) rebuildMusicIndexPathMap();
    scheduleMusicIndexSoon();
    void bumpCatalogVersion(store); // live-notify public app + admin of catalog change
    invalidateManagerAnalyticsCache(artistUsername);
    logAction(getManagedManagerUsername(req), artistUsername, 'delete_track', { relPath });
    res.json({ success: true });
  });

  app.post('/api/manager/music/:encodedPath/cover', managerAuthenticate, requireManagerPermission('uploadMusic'), coverUpload.single('cover'), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const file = req.file;
    if (!file) return sendApiError(res, 400, 'bad_request', 'فایل کاور ارسال نشد.');
    const ctx = await loadManagedArtistCtx(getManagedArtist(req));
    const artistUsername = ctx.canonicalUsername;
    const relPath = decodeURIComponent(req.params.encodedPath).replace(/\\/g, '/').replace(/^\/+/, '');
    const { owned } = ownsTrackInArtist(relPath, ctx);
    const audioFull = owned ? safePath(storageDir, relPath) : null;
    if (!owned || !audioFull || !fs.existsSync(audioFull)) {
      fs.existsSync(file.path) && fs.unlinkSync(file.path);
      return sendApiError(res, owned ? 404 : 403, owned ? 'not_found' : 'forbidden', owned ? 'فایل صوتی یافت نشد.' : 'دسترسی به این فایل مجاز نیست.');
    }

    try {
      const opt = await writeOptimizedTrackSidecar(audioFull, file.path);
      fs.existsSync(file.path) && fs.unlinkSync(file.path);

      if (canEmbedMetadataInFile(audioFull)) {
        try {
          await embedTrackCoverInFile(audioFull, opt.result.embedJpegBuffer, '.jpg');
        } catch (embedErr) {
          console.warn('[manager/music/cover] non-fatal embed cover failed:', embedErr);
        }
      }

      const coverBust = Date.now();
      await setTrackOverride(store, relPath, { hasCover: true, coverBust });

      const idx = getMusicIndex();
      const idxPos = idx.findIndex((t) => String(t.path || '').replace(/\\/g, '/').replace(/^\/+/, '') === relPath);
      if (idxPos >= 0) {
        idx[idxPos] = { ...idx[idxPos], hasCover: true, coverBust };
        setMusicIndex?.(idx);
      }
      if (loadMusicIndexCache && saveMusicIndexCache) {
        try {
          const cache = await loadMusicIndexCache();
          const entry = cache.tracks?.[relPath];
          if (entry?.track) {
            entry.track = { ...entry.track, hasCover: true, coverBust };
            const st = fs.statSync(audioFull);
            entry.size = st.size;
            entry.modified = st.mtimeMs;
            cache.updatedAt = Date.now();
            saveMusicIndexCache(cache);
          }
        } catch { /* non-critical */ }
      }
      rebuildMusicIndexPathMap?.();
      scheduleMusicIndexSoon();
      void bumpCatalogVersion(store);
      invalidateManagerAnalyticsCache(artistUsername);
      logAction(getManagedManagerUsername(req), artistUsername, 'upload_cover', { relPath });
      res.json({ success: true, hasCover: true, coverBust });
    } catch (err) {
      fs.existsSync(file.path) && fs.unlinkSync(file.path);
      console.error('[manager/music/cover]', err);
      sendApiError(res, 500, 'internal', 'خطا در پردازش کاور.');
    }
  });

  app.post('/api/manager/music/:encodedPath/lyrics', managerAuthenticate, requireManagerPermission('editLyrics'), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ctx = await loadManagedArtistCtx(getManagedArtist(req));
    const artistUsername = ctx.canonicalUsername;
    const relPath = decodeURIComponent(req.params.encodedPath).replace(/\\/g, '/').replace(/^\/+/, '');
    const { owned, track: trackInIndex } = ownsTrackInArtist(relPath, ctx);
    if (!owned) {
      return sendApiError(res, 403, 'forbidden', 'دسترسی به این فایل مجاز نیست.');
    }

    const { lyrics } = req.body || {};
    if (typeof lyrics !== 'string') return sendApiError(res, 400, 'bad_request', 'متن شعر ارسال نشد.');

    // Save atomically to main lyrics doc (preserving concurrent publishes to other tracks)
    const { mutateLyricsDoc: storeMutateLyricsDoc } = await import('../services/lyricsStore');
    const runMutate = mutateLyricsDoc
      ? (fn: (doc: { entries: Record<string, unknown> }) => any) => mutateLyricsDoc(fn)
      : (fn: (doc: any) => any) => storeMutateLyricsDoc(store, fn);

    await runMutate((doc) => {
      const prev = doc.entries[relPath] as { updatedAt?: number; history?: Array<{ username: string; at: number }> } | undefined;
      const now = Math.max(Date.now(), (prev?.updatedAt || 0) + 1);
      doc.entries[relPath] = {
        text: lyrics,
        kind: 'plain',
        source: 'manager',
        updatedBy: artistUsername,
        updatedAt: now,
        history: [...((prev?.history || []).slice(-9)), { username: artistUsername, at: now }],
      };
      return {
        doc,
        result: true,
        verify: [{ key: relPath, expectedUpdatedAt: now }],
      };
    });
    if (invalidateLyricsDocCache) invalidateLyricsDocCache();

    // Sync to Meilisearch (await per spec)
    try {
      const track = trackInIndex ?? getMusicIndex().find((t) => String(t.path || '').replace(/\\/g, '/') === relPath);
      const meiliId = Buffer.from(relPath).toString('base64').replace(/[^a-zA-Z0-9]/g, '');
      await meili.index(LYRICS_INDEX).addDocuments([{
        id: meiliId,
        path: relPath,
        title: String(track?.title || track?.name || ''),
        artist: String(track?.artist || artistUsername),
        lyrics,
        coverUrl: (track?.hasCover && track?.path) ? `/api/cover?file=${encodeURIComponent(String(track.path))}` : '',
      }]);
    } catch (e) {
      console.error('[manager/lyrics/meili]', e);
    }

    invalidateManagerAnalyticsCache(artistUsername);
    logAction(getManagedManagerUsername(req), artistUsername, 'edit_lyrics', { relPath });
    res.json({ success: true, message: 'لیریکس ذخیره و ایندکس شد' });
  });

  // ──────────────────────────────────────────────────────────
  // GENRES / STYLES (shared registry with the admin catalog)
  // ──────────────────────────────────────────────────────────

  app.get('/api/manager/genres', managerAuthenticate, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const genres = await loadCatalogGenreRegistry(store);
    res.json({ genres: genres.sort((a, b) => a.localeCompare(b, 'fa')) });
  });

  app.post('/api/manager/genres', managerAuthenticate, requireManagerPermission('uploadMusic'), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const name = String(req.body?.name || '').trim().slice(0, 60);
    if (!name) return sendApiError(res, 400, 'bad_request', 'نام سبک الزامی است.');
    const registry = await loadCatalogGenreRegistry(store);
    if (!registry.includes(name)) await saveCatalogGenreRegistry(store, [...registry, name]);
    res.json({ success: true, name });
  });

  // ──────────────────────────────────────────────────────────
  // ALBUMS
  // ──────────────────────────────────────────────────────────

  app.get('/api/manager/albums', managerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ctx = await loadManagedArtistCtx(getManagedArtist(req));
    const artistUsername = ctx.canonicalUsername;
    const artistDir = artistStorageDir(storageDir, artistUsername);

    // Load DB metadata for all albums of this artist (check both canonical & session key)
    const metaDocId = `manager_album_meta_${artistUsername}`;
    const metaDoc = await store.loadAppDocument<Record<string, { coverUrl?: string; createdAt?: number }>>(metaDocId);
    const meta = metaDoc ?? {};

    // Albums from filesystem (manager-created)
    const fsAlbumMap = new Map<string, { trackCount: number; source: 'db' }>();
    const fsAlbumLowSet = new Set<string>();
    const fsDirsToCheck = new Set<string>([artistDir]);
    for (const alias of ctx.legacyAliases) {
      if (alias.trim()) fsDirsToCheck.add(artistStorageDir(storageDir, alias.trim()));
    }
    for (const dir of fsDirsToCheck) {
      if (!fs.existsSync(dir)) continue;
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!e.isDirectory()) continue;
        const albumPath = path.join(dir, e.name);
        const files = fs.readdirSync(albumPath).filter((f) => AUDIO_EXTS.has(path.extname(f).toLowerCase()));
        if (!fsAlbumMap.has(e.name)) {
          fsAlbumMap.set(e.name, { trackCount: files.length, source: 'db' });
          fsAlbumLowSet.add(e.name.trim().toLowerCase());
        }
      }
    }

    // Albums from music index metadata (bilingual: prefer Persian `album`, fallback to `albumEn`)
    const metaAlbumMap = new Map<string, { album: string; albumEn: string; trackCount: number; coverUrl: string | null }>();
    for (const t of getMusicIndex()) {
      if (!trackBelongsToArtist(t, artistUsername, ctx.profile, ctx.legacyAliases)) continue;
      const albumFa = String(t.album || '').trim();
      const albumEn = String(t.albumEn || '').trim();
      if (!albumFa && !albumEn) continue;
      if (
        (albumFa && fsAlbumLowSet.has(albumFa.toLowerCase())) ||
        (albumEn && fsAlbumLowSet.has(albumEn.toLowerCase()))
      ) {
        continue; // already counted in fs albums
      }
      const groupKey = albumFa ? `fa:${albumFa.toLowerCase()}` : `en:${albumEn.toLowerCase()}`;
      const existing = metaAlbumMap.get(groupKey) ?? {
        album: albumFa,
        albumEn,
        trackCount: 0,
        coverUrl: null,
      };
      if (!existing.album && albumFa) existing.album = albumFa;
      if (!existing.albumEn && albumEn) existing.albumEn = albumEn;
      existing.trackCount += 1;
      if (!existing.coverUrl && t.hasCover && t.path) {
        const bust = Number(t.coverBust || 0);
        existing.coverUrl = `/api/cover?file=${encodeURIComponent(String(t.path))}${bust ? `&t=${bust}` : ''}`;
      }
      metaAlbumMap.set(groupKey, existing);
    }

    const albums = [
      ...Array.from(fsAlbumMap.entries()).map(([name, data]) => ({
        name,
        album: name,
        albumEn: '',
        trackCount: data.trackCount,
        source: 'db' as const,
        coverUrl: meta[name]?.coverUrl ?? null,
        createdAt: meta[name]?.createdAt ?? null,
      })),
      ...Array.from(metaAlbumMap.values()).map((data) => {
        const displayName = data.album || data.albumEn;
        const savedMeta =
          meta[displayName] ||
          (data.album ? meta[data.album] : undefined) ||
          (data.albumEn ? meta[data.albumEn] : undefined);
        return {
          name: displayName,
          album: data.album,
          albumEn: data.albumEn,
          trackCount: data.trackCount,
          source: 'metadata' as const,
          coverUrl: savedMeta?.coverUrl ?? data.coverUrl ?? null,
          createdAt: savedMeta?.createdAt ?? null,
        };
      }),
    ];

    res.json({ albums });
  });

  app.post('/api/manager/albums/:name/cover', managerAuthenticate, requireManagerPermission('manageAlbums'), coverUpload.single('cover'), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const file = req.file;
    if (!file) return sendApiError(res, 400, 'bad_request', 'فایل کاور ارسال نشد.');
    const artistUsername = getManagedArtist(req);
    const albumName = sanitizeName(decodeURIComponent(req.params.name));
    try {
      const coversDir = path.join(storageDir, '.album-covers', artistUsername);
      fs.mkdirSync(coversDir, { recursive: true });
      const coverFile = `${albumName}.webp`;
      const coverPath = path.join(coversDir, coverFile);
      const albumOpt = await optimizeCollectionCover(file.path, { maxSize: 1200, fit: 'inside' });
      await fs.promises.writeFile(coverPath, albumOpt.buffer);
      fs.existsSync(file.path) && fs.unlinkSync(file.path);

      const coverUrl = `/api/manager/album-cover/${encodeURIComponent(artistUsername)}/${encodeURIComponent(albumName)}?v=${Date.now()}`;
      const metaDocId = `manager_album_meta_${artistUsername}`;
      const metaDoc = await store.loadAppDocument<Record<string, { coverUrl?: string; createdAt?: number }>>(metaDocId);
      const meta = metaDoc ?? {};
      meta[albumName] = { ...meta[albumName], coverUrl, createdAt: meta[albumName]?.createdAt ?? Date.now() };
      await store.saveAppDocument(metaDocId, meta);

      logAction(getManagedManagerUsername(req), artistUsername, 'upload_album_cover', { albumName });
      res.json({ success: true, coverUrl });
    } catch (err) {
      fs.existsSync(file.path) && fs.unlinkSync(file.path);
      console.error('[manager/albums/cover]', err);
      sendApiError(res, 500, 'internal', 'خطا در پردازش کاور.');
    }
  });

  app.get('/api/manager/album-cover/:artistUsername/:albumName', async (req, res) => {
    const artistUsername = String(req.params.artistUsername || '').replace(/\.\./g, '');
    const albumName = sanitizeName(decodeURIComponent(req.params.albumName));
    const coverPath = path.join(storageDir, '.album-covers', artistUsername, `${albumName}.webp`);
    if (!fs.existsSync(coverPath)) return res.status(404).end();
    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    fs.createReadStream(coverPath).pipe(res);
  });

  app.post('/api/manager/albums', managerAuthenticate, requireManagerPermission('manageAlbums'), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const artistUsername = getManagedArtist(req);
    const { name } = req.body || {};
    if (!name || typeof name !== 'string') return sendApiError(res, 400, 'bad_request', 'نام آلبوم الزامی است.');
    const albumName = sanitizeName(String(name));
    if (!albumName) return sendApiError(res, 400, 'bad_request', 'نام آلبوم نامعتبر است.');
    const albumDir = safePath(storageDir, `Artists/${artistUsername}/${albumName}`);
    if (!albumDir) return sendApiError(res, 400, 'bad_request', 'نام آلبوم نامعتبر است.');
    try {
      if (fs.existsSync(albumDir)) return sendApiError(res, 409, 'conflict', 'آلبوم با این نام قبلاً وجود دارد.');
      fs.mkdirSync(albumDir, { recursive: true });
      // Record creation metadata in DB
      const metaDocId = `manager_album_meta_${artistUsername}`;
      const metaDoc = await store.loadAppDocument<Record<string, { coverUrl?: string; createdAt?: number }>>(metaDocId);
      const meta = metaDoc ?? {};
      meta[albumName] = { createdAt: Date.now(), ...meta[albumName] };
      await store.saveAppDocument(metaDocId, meta);
      scheduleMusicIndexSoon();
      void bumpCatalogVersion(store);
      logAction(getManagedManagerUsername(req), artistUsername, 'create_album', { albumName });
      res.json({ success: true, name: albumName });
    } catch (err) {
      console.error('[manager/albums create]', err);
      sendApiError(res, 500, 'internal', 'ساخت آلبوم ناموفق بود.');
    }
  });

  app.put('/api/manager/albums/:name', managerAuthenticate, requireManagerPermission('manageAlbums'), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ctx = await loadManagedArtistCtx(getManagedArtist(req));
    const artistUsername = ctx.canonicalUsername;
    const rawOldName = decodeURIComponent(req.params.name).trim();
    const oldName = sanitizeName(rawOldName);
    const oldCandidates = new Set<string>(
      [rawOldName, oldName].map((s) => s.trim().toLowerCase()).filter(Boolean),
    );
    const { newName } = req.body || {};
    if (!newName || typeof newName !== 'string') return sendApiError(res, 400, 'bad_request', 'نام جدید الزامی است.');
    const cleanNew = sanitizeName(String(newName));
    const oldDir = safePath(storageDir, `Artists/${artistUsername}/${oldName}`);
    const newDir = safePath(storageDir, `Artists/${artistUsername}/${cleanNew}`);
    if (!oldDir || !newDir) return sendApiError(res, 400, 'bad_request', 'نام آلبوم نامعتبر است.');

    // Metadata-only album: no filesystem directory — rename album field in all matching tracks.
    if (!fs.existsSync(oldDir)) {
      const idx = getMusicIndex();
      const matching = idx.filter((t) => {
        if (!trackBelongsToArtist(t, artistUsername, ctx.profile, ctx.legacyAliases)) return false;
        const alb = String(t.album || '').trim().toLowerCase();
        const albEn = String(t.albumEn || '').trim().toLowerCase();
        return (alb && oldCandidates.has(alb)) || (albEn && oldCandidates.has(albEn));
      });
      if (matching.length === 0) return sendApiError(res, 404, 'not_found', 'آلبوم یافت نشد.');
      const overrideUpdates = new Map<string, TrackMetadataOverride>();
      const libUpdates = new Map<string, Record<string, unknown>>();
      const cache = loadMusicIndexCache ? await loadMusicIndexCache() : null;
      for (const t of matching) {
        const rel = String(t.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
        if (!rel) continue;
        overrideUpdates.set(rel, { album: cleanNew });
        libUpdates.set(rel, { album: cleanNew });
        (t as Record<string, unknown>).album = cleanNew;
        if (cache?.tracks?.[rel]?.track) {
          cache.tracks[rel].track = { ...cache.tracks[rel].track, album: cleanNew };
        }
        const fp = containInsideStorage(storageDir, rel);
        if (fp && fs.existsSync(fp) && canEmbedMetadataInFile(fp)) {
          await embedTrackMetadataInFile(fp, { album: cleanNew }).catch(() => undefined);
        }
      }
      await setManyTrackOverrides(store, overrideUpdates);
      if (cache && saveMusicIndexCache) {
        cache.updatedAt = Date.now();
        saveMusicIndexCache(cache);
      }
      if (setMusicIndex) setMusicIndex(idx);
      if (rebuildMusicIndexPathMap) rebuildMusicIndexPathMap();
      await syncManyTracksInAllUserLibraries(store, libUpdates).catch(() => undefined);
      scheduleMusicIndexSoon();
      void bumpCatalogVersion(store); // live-notify public app + admin of catalog change
      invalidateManagerAnalyticsCache(artistUsername);
      logAction(getManagedManagerUsername(req), artistUsername, 'rename_album_metadata', { oldName, newName: cleanNew, trackCount: matching.length });
      return res.json({ success: true });
    }

    if (fs.existsSync(newDir)) return sendApiError(res, 409, 'conflict', 'آلبوم با نام جدید قبلاً وجود دارد.');
    fs.renameSync(oldDir, newDir);
    scheduleMusicIndexSoon();
    void bumpCatalogVersion(store); // live-notify public app + admin of catalog change
    logAction(getManagedManagerUsername(req), artistUsername, 'rename_album', { oldName, newName: cleanNew });
    res.json({ success: true });
  });

  app.delete('/api/manager/albums/:name', managerAuthenticate, requireManagerPermission('manageAlbums'), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ctx = await loadManagedArtistCtx(getManagedArtist(req));
    const artistUsername = ctx.canonicalUsername;
    const rawName = decodeURIComponent(req.params.name).trim();
    const albumName = sanitizeName(rawName);
    const targetNamesLow = new Set<string>(
      [rawName, albumName].map((s) => s.trim().toLowerCase()).filter(Boolean),
    );
    try {
      const artistDir = artistStorageDir(storageDir, artistUsername);

      // Find the real on-disk album directory by raw OR sanitized name.
      let albumDir: string | null = null;
      if (fs.existsSync(artistDir)) {
        for (const e of fs.readdirSync(artistDir, { withFileTypes: true })) {
          if (!e.isDirectory()) continue;
          if (e.name === rawName || e.name === albumName || sanitizeName(e.name) === albumName) {
            albumDir = path.join(artistDir, e.name);
            break;
          }
        }
      }

      // Refuse to silently delete real audio tracks — ask the manager to remove them first.
      if (albumDir && fs.existsSync(albumDir)) {
        const audio = fs.readdirSync(albumDir).filter((f) => AUDIO_EXTS.has(path.extname(f).toLowerCase()));
        if (audio.length > 0) {
          return sendApiError(res, 409, 'conflict', `آلبوم خالی نیست (${audio.length} ترک). ابتدا ترک‌ها را حذف کنید.`);
        }
      }

      // Clear BOTH `album` and `albumEn` from every matching metadata track (case-insensitive)
      // so bilingual Telegram-bot-uploaded albums do not reappear under their English name.
      const idx = getMusicIndex();
      const matching = idx.filter((t) => {
        if (!trackBelongsToArtist(t, artistUsername, ctx.profile, ctx.legacyAliases)) return false;
        const alb = String(t.album || '').trim().toLowerCase();
        const albEn = String(t.albumEn || '').trim().toLowerCase();
        return (alb && targetNamesLow.has(alb)) || (albEn && targetNamesLow.has(albEn));
      });

      const deletedKeysLow = new Set<string>(targetNamesLow);
      const overrideUpdates = new Map<string, TrackMetadataOverride>();
      const libUpdates = new Map<string, Record<string, unknown>>();
      const cache = loadMusicIndexCache ? await loadMusicIndexCache() : null;
      let clearedCount = 0;

      for (const t of matching) {
        const rel = String(t.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
        if (!rel) continue;
        const oldFa = String(t.album || '').trim().toLowerCase();
        const oldEn = String(t.albumEn || '').trim().toLowerCase();
        if (oldFa) deletedKeysLow.add(oldFa);
        if (oldEn) deletedKeysLow.add(oldEn);

        overrideUpdates.set(rel, { album: '', albumEn: '' });
        libUpdates.set(rel, { album: '', albumEn: '' });
        (t as Record<string, unknown>).album = '';
        delete (t as Record<string, unknown>).albumEn;
        if (cache?.tracks?.[rel]?.track) {
          const nextCached: Record<string, unknown> = { ...cache.tracks[rel].track, album: '' };
          delete nextCached.albumEn;
          cache.tracks[rel].track = nextCached;
        }
        const fp = containInsideStorage(storageDir, rel);
        if (fp && fs.existsSync(fp) && canEmbedMetadataInFile(fp)) {
          await embedTrackMetadataInFile(fp, { album: '' }).catch(() => undefined);
        }
        clearedCount += 1;
      }

      if (overrideUpdates.size > 0) {
        await setManyTrackOverrides(store, overrideUpdates);
      }
      if (cache && saveMusicIndexCache && clearedCount > 0) {
        cache.updatedAt = Date.now();
        saveMusicIndexCache(cache);
      }
      if (clearedCount > 0) {
        if (setMusicIndex) setMusicIndex(idx);
        if (rebuildMusicIndexPathMap) rebuildMusicIndexPathMap();
        await syncManyTracksInAllUserLibraries(store, libUpdates).catch(() => undefined);
      }

      // Remove the (now audio-free) directory, including leftover non-audio files such as a cover image.
      let removedDir = false;
      if (albumDir && fs.existsSync(albumDir)) {
        fs.rmSync(albumDir, { recursive: true, force: true });
        removedDir = true;
      }

      if (!removedDir && clearedCount === 0) {
        return sendApiError(res, 404, 'not_found', 'آلبوم یافت نشد.');
      }

      // Drop the album's saved-meta entry (cover/createdAt) across Persian/English keys.
      try {
        const metaDocId = `manager_album_meta_${artistUsername}`;
        const metaDoc = await store.loadAppDocument<Record<string, unknown>>(metaDocId);
        if (metaDoc) {
          let metaChanged = false;
          for (const k of Object.keys(metaDoc)) {
            if (deletedKeysLow.has(k.trim().toLowerCase())) {
              delete metaDoc[k];
              metaChanged = true;
            }
          }
          if (metaChanged) await store.saveAppDocument(metaDocId, metaDoc);
        }
      } catch { /* non-critical */ }

      // Cleanup stale album references from all users' savedAlbums
      try {
        const artistKeysLow = new Set<string>([
          ...ctx.aliases,
          ctx.displayNameLower,
        ]);
        const usernames = await store.listUsernames();
        for (const uname of usernames) {
          const urow = await store.getUserRow(uname);
          if (!urow) continue;
          const saved = (urow as Record<string, unknown>).savedAlbums as Array<{ name: string; artistName: string }> | undefined;
          if (!Array.isArray(saved)) continue;
          const filtered = saved.filter((a) => {
            const nameLow = String(a?.name || '').trim().toLowerCase();
            const artistLow = String(a?.artistName || '').trim().toLowerCase();
            return !(deletedKeysLow.has(nameLow) && (!artistLow || artistKeysLow.has(artistLow)));
          });
          if (filtered.length !== saved.length) {
            (urow as Record<string, unknown>).savedAlbums = filtered;
            await store.saveUserRow(urow);
          }
        }
      } catch { /* non-critical */ }

      scheduleMusicIndexSoon();
      void bumpCatalogVersion(store); // live-notify public app + admin of catalog change
      invalidateManagerAnalyticsCache(artistUsername);
      logAction(getManagedManagerUsername(req), artistUsername, 'delete_album', { albumName, trackCount: clearedCount, removedDir });
      res.json({ success: true, trackCount: clearedCount, removedDir });
    } catch (err) {
      console.error('[manager/albums delete]', err);
      sendApiError(res, 500, 'internal', 'حذف آلبوم ناموفق بود.');
    }
  });

  // ──────────────────────────────────────────────────────────
  // NAMAYEH
  // ──────────────────────────────────────────────────────────

  app.get('/api/manager/namayeh', managerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ctx = await loadManagedArtistCtx(getManagedArtist(req));
    const catalog = await loadNamayehCatalog(store);
    const items = catalog.items.filter((i) => {
      if (ctx.aliases.has(String(i.artistUsername || '').trim().toLowerCase())) return true;
      if (String(i.artistDisplayName || '').trim().toLowerCase() === ctx.displayNameLower) return true;
      return false;
    });
    const ids = items.map((i) => i.id);
    const [viewCounts, likeCounts] = await Promise.all([
      getNamayehViewCounts(store, ids),
      getNamayehLikeCounts(store, ids),
    ]);
    const enriched = items.map((i) => ({
      ...i,
      artistUsername: ctx.safeHandle,
      videoUrl: `/api/namayeh/media/${encodeURIComponent(i.id)}`,
      viewCount: viewCounts[i.id] ?? 0,
      likeCount: likeCounts[i.id] ?? 0,
    }));
    res.json({ items: enriched });
  });

  app.post('/api/manager/namayeh/upload', managerAuthenticate, requireManagerPermission('uploadNamayeh'), wrapUpload(namayehUpload.single('video'), Math.round(MANAGER_NAMAYEH_MAX_BYTES / 1024 / 1024)), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const file = req.file;
    if (!file) return sendApiError(res, 400, 'bad_request', 'فایل ویدیو ارسال نشد.');
    const ctx = await loadManagedArtistCtx(getManagedArtist(req));
    const artistUsername = ctx.canonicalUsername;

    try {
      const ext = path.extname(file.originalname).toLowerCase() || '.mp4';
      const namayehDir = path.join(storageDir, 'Namayeh', artistUsername);
      fs.mkdirSync(namayehDir, { recursive: true });
      const videoId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
      const finalName = `${videoId}${ext}`;
      const finalPath = path.join(namayehDir, finalName);

      try { fs.renameSync(file.path, finalPath); } catch {
        fs.copyFileSync(file.path, finalPath);
        fs.unlinkSync(file.path);
      }

      const { title = finalName, linkedTrackPath = '' } = req.body || {};
      const artistDisplayName = ctx.displayName;
      const fileSizeBytes = fs.statSync(finalPath).size;

      // Resolve the linked track's title/artist from the index so the feed shows the
      // track name (not the raw file path). Empty title made LinkedTrackPreviewBar fall
      // back to track.path.
      const linkedNorm = String(linkedTrackPath).replace(/\\/g, '/').replace(/^\/+/, '');
      const linkedTrack = linkedNorm
        ? getMusicIndex().find((t) => String(t.path || '').replace(/\\/g, '/') === linkedNorm)
        : undefined;

      const newItem: NamayehItem = {
        id: videoId,
        artistUsername,
        artistDisplayName,
        title: String(title).slice(0, 200),
        description: '',
        videoRelPath: `Namayeh/${artistUsername}/${finalName}`,
        linkedTrackPath: linkedNorm,
        linkedTrackTitle: String(linkedTrack?.title || linkedTrack?.name || ''),
        linkedTrackArtist: String(linkedTrack?.artist || artistDisplayName),
        durationSec: null,
        fileSizeBytes,
        aspectMode: 'story',
        createdAt: Date.now(),
      };

      const catalog = await loadNamayehCatalog(store);
      catalog.items.unshift(newItem);
      await saveNamayehCatalog(store, catalog);
      logAction(getManagedManagerUsername(req), artistUsername, 'upload_namayeh', { videoId });
      res.json({ success: true, id: videoId, item: { ...newItem, artistUsername: ctx.safeHandle } });
    } catch (err) {
      fs.existsSync(file.path) && fs.unlinkSync(file.path);
      console.error('[manager/namayeh/upload]', err);
      sendApiError(res, 500, 'internal', 'خطا در آپلود ویدیو.');
    }
  });

  app.patch('/api/manager/namayeh/:id', managerAuthenticate, requireManagerPermission('uploadNamayeh'), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ctx = await loadManagedArtistCtx(getManagedArtist(req));
    const artistUsername = ctx.canonicalUsername;
    const { id } = req.params;
    const { title, linkedTrackPath } = req.body || {};
    const catalog = await loadNamayehCatalog(store);
    const item = catalog.items.find((i) => i.id === id);
    if (!item) return sendApiError(res, 404, 'not_found', 'نمایه یافت نشد.');
    if (!ctx.aliases.has(String(item.artistUsername || '').trim().toLowerCase())) {
      return sendApiError(res, 403, 'forbidden', 'دسترسی مجاز نیست.');
    }
    item.artistUsername = artistUsername;
    if (typeof title === 'string' && title.trim()) item.title = title.trim().slice(0, 120);
    if (typeof linkedTrackPath === 'string') {
      const norm = linkedTrackPath.replace(/\\/g, '/').replace(/^\/+/, '');
      item.linkedTrackPath = norm;
      // Re-resolve the linked track's title/artist so the feed shows the name, not the path.
      const lt = norm ? getMusicIndex().find((t) => String(t.path || '').replace(/\\/g, '/') === norm) : undefined;
      item.linkedTrackTitle = String(lt?.title || lt?.name || '');
      item.linkedTrackArtist = String(lt?.artist || item.artistDisplayName || '');
    }
    await saveNamayehCatalog(store, catalog);
    logAction(getManagedManagerUsername(req), artistUsername, 'edit_namayeh', { id });
    res.json({ success: true });
  });

  app.delete('/api/manager/namayeh/:id', managerAuthenticate, requireManagerPermission('uploadNamayeh'), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ctx = await loadManagedArtistCtx(getManagedArtist(req));
    const artistUsername = ctx.canonicalUsername;
    const { id } = req.params;
    const catalog = await loadNamayehCatalog(store);
    const idx = catalog.items.findIndex((i) => i.id === id);
    if (idx === -1) return sendApiError(res, 404, 'not_found', 'نمایه یافت نشد.');

    const item = catalog.items[idx];
    if (!ctx.aliases.has(String(item.artistUsername || '').trim().toLowerCase())) {
      return sendApiError(res, 403, 'forbidden', 'این نمایه متعلق به شما نیست.');
    }

    const fullPath = safePath(storageDir, item.videoRelPath);
    if (fullPath && fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    catalog.items.splice(idx, 1);
    await saveNamayehCatalog(store, catalog);
    logAction(getManagedManagerUsername(req), artistUsername, 'delete_namayeh', { id });
    res.json({ success: true });
  });

  // ──────────────────────────────────────────────────────────
  // STATS
  // ──────────────────────────────────────────────────────────

  app.get('/api/manager/stats', managerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ctx = await loadManagedArtistCtx(getManagedArtist(req));
    const artistUsername = ctx.canonicalUsername;
    const allIdx = getMusicIndex();
    const tracks = allIdx.filter((t) =>
      trackBelongsToArtist(t, artistUsername, ctx.profile, ctx.legacyAliases),
    );

    const catalog = await loadNamayehCatalog(store);
    const namayehs = catalog.items.filter((i) => ctx.aliases.has(String(i.artistUsername || '').trim().toLowerCase()));

    let totalPlays = 0;
    let topTrack: Record<string, unknown> | null = null;
    let topPlays = 0;
    try {
      const playStats = await loadTrackPlayStats(store);
      for (const t of tracks) {
        // Use the SAME key normalization the writer uses (trackStatsKey), with a raw-path
        // fallback — otherwise any normalization difference makes the count read 0.
        const raw = String(t.path || '').replace(/\\/g, '/');
        const count = (playStats.tracks[trackStatsKey(raw)]?.playCount
          ?? playStats.tracks[raw]?.playCount) || 0;
        totalPlays += count;
        if (count > topPlays) { topPlays = count; topTrack = { ...t, plays: count }; }
      }
    } catch { /* play stats unavailable */ }

    const albums = new Set<string>();
    for (const t of tracks) {
      const albFa = String(t.album || '').trim();
      const albEn = String(t.albumEn || '').trim();
      const key = albFa || albEn;
      if (key) albums.add(key.toLowerCase());
    }
    // Also count manager-created album folders (which may have no tracks yet) so the
    // dashboard matches the Albums tab — otherwise a freshly created album shows 0.
    try {
      const artistDir = artistStorageDir(storageDir, artistUsername);
      if (fs.existsSync(artistDir)) {
        for (const e of fs.readdirSync(artistDir, { withFileTypes: true })) {
          if (e.isDirectory()) albums.add(e.name.trim().toLowerCase());
        }
      }
    } catch { /* fs unavailable — fall back to track-derived albums */ }

    const recentUploads = [...tracks]
      .sort((a, b) => Number(b.modified || 0) - Number(a.modified || 0))
      .slice(0, 5);

    res.json({
      totalTracks: tracks.length,
      totalAlbums: albums.size,
      totalPlays,
      totalNamayehs: namayehs.length,
      topTrack,
      recentUploads,
    });
  });

  // ──────────────────────────────────────────────────────────
  // ANALYTICS
  // ──────────────────────────────────────────────────────────

  app.get('/api/manager/analytics', managerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const artistUsername = getManagedArtist(req);
    if (!artistUsername) return sendApiError(res, 401, 'unauthorized', 'دسترسی ندارید.');

    const rawRange = Number(req.query.range) || 30;
    const rangeNorm: 7 | 30 | 90 = ([7, 30, 90] as const).includes(rawRange as 7 | 30 | 90)
      ? (rawRange as 7 | 30 | 90)
      : 30;
    const device = parseDeviceFilter(req.query.device);
    const bust = req.query.bust === '1';
    const cacheKey = `${artistUsername}:${rangeNorm}:${device}`;
    const cached = analyticsCache.get(cacheKey);
    if (!bust && cached && Date.now() - cached.ts < ANALYTICS_CACHE_TTL) {
      return res.json(cached.data);
    }

    const ctx = await loadManagedArtistCtx(artistUsername);
    const artistRow = ctx.row;
    const artistProfile = ctx.profile;
    const allTracks = getMusicIndex();
    const artistTracks = allTracks.filter((t) => trackBelongsToArtist(t, ctx.canonicalUsername, artistProfile));


    // Include both raw and stats-normalized keys so daily trends match playStats writers.
    const artistPathSet = new Set<string>();
    for (const t of artistTracks) {
      const raw = String(t.path || '').replace(/\\/g, '/');
      if (!raw) continue;
      artistPathSet.add(raw);
      artistPathSet.add(trackStatsKey(raw));
    }

    // Play counts + unique listeners from stats doc
    const statsDoc = await loadTrackPlayStats(store);
    const totalListenerSet = new Set<string>();

    const tracksWithStats = artistTracks.map((t) => {
      const p = String(t.path || '').replace(/\\/g, '/');
      const trackStat = statsDoc.tracks[trackStatsKey(p)] ?? statsDoc.tracks[p];
      const playsByDevice = { ...emptyDeviceCounters(), ...(trackStat?.playsByDevice || {}) };
      const playCount =
        device === 'all'
          ? trackStat?.playCount ?? 0
          : pickDeviceCount(playsByDevice, device as ClientDevice);
      const uniqueListeners = trackStat ? Object.keys(trackStat.userLastCountedAt).length : 0;
      if (trackStat) Object.keys(trackStat.userLastCountedAt).forEach((u) => totalListenerSet.add(u));
      const coverUrl = t.hasCover ? `/api/cover?file=${encodeURIComponent(String(t.path || ''))}` : null;
      return {
        path: String(t.path || ''),
        title: String(t.title || t.name || ''),
        album: String(t.album || ''),
        coverUrl,
        playCount,
        playsByDevice,
        uniqueListeners,
        createdDate: (t.createdDate ?? null) as number | null,
        likeCount: 0,
      };
    });

    const totalPlays = tracksWithStats.reduce((s, t) => s + t.playCount, 0);
    const totalUniqueListeners = totalListenerSet.size;

    // Follower count
    let followerCount = 0;
    try {
      const followsDoc = await loadArtistFollows(store);
      followerCount = followerCountFromDoc(followsDoc, artistUsername);
    } catch { /* ok */ }

    // Catalog quality
    const tracksWithCovers = artistTracks.filter((t) => t.hasCover).length;
    let tracksWithLyrics = 0;
    if (loadLyricsDoc) {
      try {
        const lyricsDoc = await loadLyricsDoc();
        const lyricsKeys = new Set(
          Object.entries(lyricsDoc.entries as Record<string, { text?: string }>)
            .filter(([, e]) => e?.text?.trim())
            .map(([k]) => k.replace(/^\/+/, '').replace(/\\/g, '/')),
        );
        tracksWithLyrics = tracksWithStats.filter((t) =>
          lyricsKeys.has(String(t.path).replace(/^\/+/, '').replace(/\\/g, '/')),
        ).length;
      } catch { /* ok */ }
    }

    // Time constants
    const now = Date.now();
    const DAY_MS = 24 * 60 * 60 * 1000;
    const TEHRAN_OFFSET_MS = (3 * 60 + 30) * 60 * 1000; // UTC+3:30
    const cutoff = now - rangeNorm * DAY_MS;

    const pathToTitle = new Map(tracksWithStats.map((t) => [String(t.path).replace(/\\/g, '/'), t.title]));

    // Daily play trend (respects rangeNorm)
    const trendMap: Record<string, number> = {};
    const trendTracksMap: Record<string, Set<string>> = {};
    for (let i = rangeNorm - 1; i >= 0; i--) {
      const d = new Date(now - i * DAY_MS).toISOString().slice(0, 10);
      trendMap[d] = 0;
      trendTracksMap[d] = new Set();
    }
    // Weekly trend — last 12 weeks (always full, not range-bounded)
    const weeklyBuckets = new Array(12).fill(0) as number[];
    const cutoffWeekly = now - 12 * 7 * DAY_MS;
    // Hourly distribution (Tehran time, bounded by range)
    const hourlyBuckets = new Array(24).fill(0) as number[];
    // Day-of-week distribution (Tehran time, bounded by range)
    const dowBuckets = new Array(7).fill(0) as number[];

    for (const [key, trackStat] of Object.entries(statsDoc.tracks)) {
      if (!artistPathSet.has(key)) continue;
      const trackTitle = pathToTitle.get(key) || '';
      for (const ts of Object.values(trackStat.userLastCountedAt)) {
        // Daily trend
        if (ts >= cutoff) {
          const dateStr = new Date(ts).toISOString().slice(0, 10);
          if (trendMap[dateStr] !== undefined) {
            trendMap[dateStr]++;
            if (trackTitle) trendTracksMap[dateStr].add(trackTitle);
          }
          // Hourly & day-of-week (Tehran time)
          const localTs = ts + TEHRAN_OFFSET_MS;
          const hour = Math.floor((localTs % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
          hourlyBuckets[Math.min(23, Math.max(0, hour))]++;
          const dow = new Date(localTs).getUTCDay(); // 0=Sun … 6=Sat
          dowBuckets[dow]++;
        }
        // Weekly trend
        if (ts >= cutoffWeekly) {
          const weeksAgo = Math.floor((now - ts) / (7 * DAY_MS));
          if (weeksAgo >= 0 && weeksAgo < 12) weeklyBuckets[weeksAgo]++;
        }
      }
    }

    const playTrend = Object.entries(trendMap).map(([date, plays]) => ({
      date,
      plays,
      tracks: Array.from(trendTracksMap[date] || []),
    }));

    // Weekly trend: oldest first (index 11 = oldest bucket)
    const weeklyTrend = Array.from({ length: 12 }, (_, i) => {
      const weeksAgo = 11 - i;
      const d = new Date(now - (weeksAgo + 1) * 7 * DAY_MS);
      const label = `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
      return { label, plays: weeklyBuckets[11 - i] };
    });

    const hourlyDist = hourlyBuckets.map((plays, hour) => ({ hour, plays }));

    const DOW_LABELS = ['یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه', 'شنبه'];
    const dayOfWeekDist = DOW_LABELS.map((label, i) => ({ day: i, label, plays: dowBuckets[i] }));

    const peakDay = playTrend.reduce<{ date: string; plays: number } | null>(
      (best, d) => (!best || d.plays > best.plays ? { date: d.date, plays: d.plays } : best),
      null,
    );

    // Likes — scan user favorites
    const likeMap: Record<string, number> = {};
    try {
      const usernames = await store.listUsernames();
      await Promise.all(
        usernames.map(async (un) => {
          const row = await store.getUserRow(un).catch(() => null);
          if (!row) return;
          const favs = Array.isArray(row.favorites) ? row.favorites : [];
          for (const fav of favs as Array<Record<string, unknown>>) {
            const favPath = String(fav?.path || '').replace(/\\/g, '/');
            if (favPath && artistPathSet.has(favPath)) {
              likeMap[favPath] = (likeMap[favPath] ?? 0) + 1;
            }
          }
        }),
      );
    } catch (e) {
      console.error('[manager/analytics] likes scan failed:', e);
    }

    const totalLikes = Object.values(likeMap).reduce((s, n) => s + n, 0);
    for (const t of tracksWithStats) {
      t.likeCount = likeMap[String(t.path).replace(/\\/g, '/')] ?? 0;
    }

    tracksWithStats.sort((a, b) => b.playCount - a.playCount);
    const topTracks = tracksWithStats.slice(0, 10);

    // Album stats
    const albumMap = new Map<string, { trackCount: number; totalPlays: number; totalLikes: number }>();
    for (const t of tracksWithStats) {
      const album = t.album || '—';
      const existing = albumMap.get(album) ?? { trackCount: 0, totalPlays: 0, totalLikes: 0 };
      existing.trackCount++;
      existing.totalPlays += t.playCount;
      existing.totalLikes += t.likeCount;
      albumMap.set(album, existing);
    }
    const albums = [...albumMap.entries()]
      .map(([name, s]) => ({ name, ...s }))
      .sort((a, b) => b.totalPlays - a.totalPlays);

    // Namayeh stats with real view/like/save counts
    const namayehCatalog = await loadNamayehCatalog(store);
    const artistNamayehs = namayehCatalog.items.filter((item) => {
      const u = String(item.artistUsername || '').trim().toLowerCase();
      return ctx.aliases.has(u) || String(item.artistDisplayName || '').trim().toLowerCase() === ctx.displayNameLower;
    });
    const namayehIds = artistNamayehs.map((i) => i.id);
    let viewMap: Record<string, number> = {};
    let namayehLikeMap: Record<string, number> = {};
    let saveMap: Record<string, number> = {};
    try {
      [viewMap, namayehLikeMap, saveMap] = await Promise.all([
        getNamayehViewCounts(store, namayehIds),
        getNamayehLikeCounts(store, namayehIds),
        getNamayehSaveCounts(store, namayehIds),
      ]);
    } catch { /* ok */ }
    const namayehs = artistNamayehs.map((item) => ({
      id: item.id,
      title: item.title,
      viewCount: viewMap[item.id] || 0,
      likeCount: namayehLikeMap[item.id] || 0,
      saveCount: saveMap[item.id] || 0,
    }));
    const totalNamayehViews = namayehs.reduce((s, n) => s + n.viewCount, 0);

    const playsByDeviceTotal = tracksWithStats.reduce(
      (acc, t) => {
        acc.web += t.playsByDevice.web || 0;
        acc.ios += t.playsByDevice.ios || 0;
        acc.android += t.playsByDevice.android || 0;
        acc.unknown += t.playsByDevice.unknown || 0;
        return acc;
      },
      emptyDeviceCounters(),
    );

    const data = {
      range: rangeNorm,
      device,
      summary: {
        totalTracks: artistTracks.length,
        totalPlays,
        totalLikes,
        totalNamayehs: namayehs.length,
        totalNamayehViews,
        uniqueListeners: totalUniqueListeners,
        followerCount,
        tracksWithCovers,
        tracksWithLyrics,
        playsByDevice: playsByDeviceTotal,
      },
      topTracks,
      allTracks: tracksWithStats,
      playTrend,
      weeklyTrend,
      hourlyDist,
      dayOfWeekDist,
      peakDay,
      albums,
      namayehs,
    };

    analyticsCache.set(cacheKey, { data, ts: Date.now() });
    res.json(data);
  });

  // ── Chunked Uploads (2MB chunks — immune to reverse-proxy 413 limits) ─────
  const cleanupStaleChunks = () => {
    try {
      const cutoff = Date.now() - 2 * 60 * 60 * 1000;
      for (const entry of fs.readdirSync(chunkTempRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const full = path.join(chunkTempRoot, entry.name);
        const st = fs.statSync(full);
        if (st.mtimeMs < cutoff) {
          fs.rmSync(full, { recursive: true, force: true });
        }
      }
    } catch {
      /* ignore cleanup errors */
    }
  };

  app.post('/api/manager/uploads/chunk/init', managerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    cleanupStaleChunks();
    const kind = String(req.body?.kind || '').trim();
    if (kind !== 'music' && kind !== 'namayeh') {
      return sendApiError(res, 400, 'bad_request', 'نوع آپلود نامعتبر است.');
    }
    const perm: keyof ManagerProfile['permissions'] = kind === 'music' ? 'uploadMusic' : 'uploadNamayeh';
    const mgrPerms = (req as any).managerPermissions as ManagerProfile['permissions'] | undefined;
    if (mgrPerms && !mgrPerms[perm]) {
      return sendApiError(res, 403, 'forbidden', 'شما مجوز این نوع آپلود را ندارید.');
    }

    const filename = String(req.body?.filename || '').trim();
    const ext = path.extname(filename).toLowerCase();
    const totalSize = Number(req.body?.totalSize || 0);
    const maxBytes = kind === 'music' ? MANAGER_MUSIC_MAX_BYTES : MANAGER_NAMAYEH_MAX_BYTES;
    const allowedExts = kind === 'music' ? AUDIO_EXTS : VIDEO_EXTS;

    if (!filename || !allowedExts.has(ext)) {
      return sendApiError(
        res,
        400,
        'bad_request',
        kind === 'music' ? 'فرمت فایل صوتی پشتیبانی نمی‌شود.' : 'فرمت فایل ویدیویی پشتیبانی نمی‌شود.',
      );
    }
    if (!Number.isFinite(totalSize) || totalSize <= 0) {
      return sendApiError(res, 400, 'bad_request', 'حجم فایل نامعتبر است.');
    }
    if (totalSize > maxBytes) {
      return sendApiError(
        res,
        413,
        'payload_too_large',
        `حجم فایل بیشتر از سقف مجاز (${Math.round(maxBytes / 1024 / 1024)} مگابایت) است.`,
      );
    }

    const uploadId = crypto.randomBytes(12).toString('hex');
    const sessionDir = path.join(chunkTempRoot, uploadId);
    fs.mkdirSync(sessionDir, { recursive: true });
    const ctx = await loadManagedArtistCtx(getManagedArtist(req));
    const meta = {
      uploadId,
      kind,
      artistUsername: ctx.canonicalUsername,
      managerUsername: getManagedManagerUsername(req),
      filename,
      ext,
      totalSize,
      totalChunks: Math.ceil(totalSize / MANAGER_CHUNK_SIZE_BYTES),
      metadata: req.body?.metadata && typeof req.body.metadata === 'object' ? req.body.metadata : {},
      createdAt: Date.now(),
    };
    fs.writeFileSync(path.join(sessionDir, 'meta.json'), JSON.stringify(meta), { mode: 0o600 });
    res.status(201).json({
      success: true,
      uploadId,
      chunkSize: MANAGER_CHUNK_SIZE_BYTES,
      totalChunks: meta.totalChunks,
    });
  });

  app.post(
    '/api/manager/uploads/chunk/append',
    managerAuthenticate,
    wrapUpload(chunkUpload.single('chunk'), Math.ceil((MANAGER_CHUNK_SIZE_BYTES + 1024 * 1024) / 1024 / 1024)),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const file = req.file;
      const uploadId = String(req.body?.uploadId || '').trim();
      const index = Number(req.body?.index);
      if (!file || !SAFE_UPLOAD_ID_RE.test(uploadId) || !Number.isInteger(index) || index < 0) {
        if (file?.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
        return sendApiError(res, 400, 'bad_request', 'پارامتر قطعه فایل نامعتبر است.');
      }
      const sessionDir = path.join(chunkTempRoot, uploadId);
      const metaPath = path.join(sessionDir, 'meta.json');
      if (!fs.existsSync(metaPath)) {
        fs.existsSync(file.path) && fs.unlinkSync(file.path);
        return sendApiError(res, 404, 'not_found', 'نشست آپلود یافت نشد یا منقضی شده است.');
      }
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      const ctx = await loadManagedArtistCtx(getManagedArtist(req));
      if (meta.artistUsername !== ctx.canonicalUsername) {
        fs.existsSync(file.path) && fs.unlinkSync(file.path);
        return sendApiError(res, 403, 'forbidden', 'دسترسی به این آپلود مجاز نیست.');
      }
      if (index >= meta.totalChunks) {
        fs.existsSync(file.path) && fs.unlinkSync(file.path);
        return sendApiError(res, 400, 'bad_request', 'شماره قطعه خارج از محدوده است.');
      }
      const destChunk = path.join(sessionDir, `part-${String(index).padStart(6, '0')}`);
      try {
        fs.renameSync(file.path, destChunk);
      } catch {
        fs.copyFileSync(file.path, destChunk);
        fs.unlinkSync(file.path);
      }
      res.json({ success: true, index });
    },
  );

  app.post('/api/manager/uploads/chunk/complete', managerAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const uploadId = String(req.body?.uploadId || '').trim();
    if (!SAFE_UPLOAD_ID_RE.test(uploadId)) {
      return sendApiError(res, 400, 'bad_request', 'شناسه آپلود نامعتبر است.');
    }
    const sessionDir = path.join(chunkTempRoot, uploadId);
    const metaPath = path.join(sessionDir, 'meta.json');
    if (!fs.existsSync(metaPath)) {
      return sendApiError(res, 404, 'not_found', 'نشست آپلود یافت نشد یا منقضی شده است.');
    }
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    const ctx = await loadManagedArtistCtx(getManagedArtist(req));
    if (meta.artistUsername !== ctx.canonicalUsername) {
      return sendApiError(res, 403, 'forbidden', 'دسترسی به این آپلود مجاز نیست.');
    }

    const assembledPath = path.join(sessionDir, `assembled${meta.ext}`);
    try {
      const outFd = fs.openSync(assembledPath, 'w', 0o600);
      try {
        let written = 0;
        for (let i = 0; i < meta.totalChunks; i += 1) {
          const partPath = path.join(sessionDir, `part-${String(i).padStart(6, '0')}`);
          if (!fs.existsSync(partPath)) {
            throw new Error(`missing_chunk:${i}`);
          }
          const buf = fs.readFileSync(partPath);
          fs.writeSync(outFd, buf);
          written += buf.length;
        }
        if (written !== meta.totalSize) {
          throw new Error('size_mismatch');
        }
      } finally {
        fs.closeSync(outFd);
      }

      const md = meta.metadata || {};
      if (meta.kind === 'music') {
        const album = md.album ? String(md.album) : '';
        const title = md.title ? String(md.title) : '';
        const category = md.category ? String(md.category) : '';
        const genre = md.genre ? String(md.genre) : '';
        const destDir = album
          ? safePath(storageDir, `Artists/${ctx.canonicalUsername}/${sanitizeName(album)}`)
          : safePath(storageDir, `Artists/${ctx.canonicalUsername}`);
        if (!destDir) throw new Error('invalid_dest');
        fs.mkdirSync(destDir, { recursive: true });
        const baseName = sanitizeName(path.basename(meta.filename, meta.ext)) || 'track';
        const finalName = `${Date.now().toString(36)}_${baseName}${meta.ext}`;
        const finalPath = path.join(destDir, finalName);
        try {
          fs.renameSync(assembledPath, finalPath);
        } catch {
          fs.copyFileSync(assembledPath, finalPath);
          fs.unlinkSync(assembledPath);
        }
        let parsedTitle = baseName;
        let duration = 0;
        let hasCover = false;
        try {
          const m = await parseFile(finalPath);
          parsedTitle = m.common.title || baseName;
          duration = m.format.duration || 0;
          hasCover = !!m.common.picture?.[0];
        } catch { /* keep defaults */ }
        const relPath = path.relative(storageDir, finalPath).replace(/\\/g, '/');
        const styleName = String(genre || category || '').trim().slice(0, 60);
        if (styleName) {
          try {
            const registry = await loadCatalogGenreRegistry(store);
            if (!registry.includes(styleName)) await saveCatalogGenreRegistry(store, [...registry, styleName]);
          } catch { /* non-critical */ }
        }
        await setTrackOverride(store, relPath, {
          artist: ctx.displayName,
          ...(title ? { title: title.slice(0, 200) } : {}),
          album: album ? album.slice(0, 200) : '',
          category: styleName ? styleName.slice(0, 100) : '',
          genres: styleName ? [styleName] : [],
        });
        await syncArtistsForSingleTrack(store, {
          path: relPath,
          artist: ctx.displayName,
          title: title || parsedTitle,
          artistUsername: ctx.canonicalUsername,
        });
        scheduleMusicIndexSoon();
        void bumpCatalogVersion(store);
        invalidateManagerAnalyticsCache(ctx.canonicalUsername);
        logAction(meta.managerUsername, ctx.canonicalUsername, 'upload_music_chunked', { file: finalName });
        res.json({
          success: true,
          path: relPath,
          title: title || parsedTitle,
          artist: ctx.displayName,
          album,
          duration,
          hasCover,
        });
      } else {
        const namayehDir = path.join(storageDir, 'Namayeh', ctx.canonicalUsername);
        fs.mkdirSync(namayehDir, { recursive: true });
        const videoId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
        const finalName = `${videoId}${meta.ext}`;
        const finalPath = path.join(namayehDir, finalName);
        try {
          fs.renameSync(assembledPath, finalPath);
        } catch {
          fs.copyFileSync(assembledPath, finalPath);
          fs.unlinkSync(assembledPath);
        }
        const linkedNorm = String(md.linkedTrackPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
        const linkedTrack = linkedNorm
          ? getMusicIndex().find((t) => String(t.path || '').replace(/\\/g, '/') === linkedNorm)
          : undefined;
        const fileSizeBytes = fs.statSync(finalPath).size;
        const newItem: NamayehItem = {
          id: videoId,
          artistUsername: ctx.canonicalUsername,
          artistDisplayName: ctx.displayName,
          title: String(md.title || finalName).slice(0, 200),
          description: '',
          videoRelPath: `Namayeh/${ctx.canonicalUsername}/${finalName}`,
          linkedTrackPath: linkedNorm,
          linkedTrackTitle: String(linkedTrack?.title || linkedTrack?.name || ''),
          linkedTrackArtist: String(linkedTrack?.artist || ctx.displayName),
          durationSec: null,
          fileSizeBytes,
          aspectMode: 'story',
          createdAt: Date.now(),
        };
        const catalog = await loadNamayehCatalog(store);
        catalog.items.unshift(newItem);
        await saveNamayehCatalog(store, catalog);
        logAction(meta.managerUsername, ctx.canonicalUsername, 'upload_namayeh_chunked', { videoId });
        res.json({ success: true, id: videoId, item: { ...newItem, artistUsername: ctx.safeHandle } });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.startsWith('missing_chunk:')) {
        return sendApiError(res, 400, 'missing_chunk', 'یکی از قطعات فایل دریافت نشد. لطفاً دوباره تلاش کنید.');
      }
      if (msg === 'size_mismatch') {
        return sendApiError(res, 400, 'size_mismatch', 'حجم فایل نهایی با فایل اصلی مطابقت ندارد.');
      }
      console.error('[manager/uploads/chunk/complete]', err);
      return sendApiError(res, 500, 'internal', 'تکمیل آپلود با خطا مواجه شد.');
    } finally {
      try {
        fs.rmSync(sessionDir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  });
}
