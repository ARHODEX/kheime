import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { randomBytes } from 'crypto';
import type { Express, Request, Response } from 'express';
import { parseFile } from 'music-metadata';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { paginateArray, parseListQuery } from '../utils/apiPagination';
import { containInsideStorage } from '../utils/storagePath';
import { applyImageCdnCacheHeaders } from '../utils/cdnImageCache';
import {
  applyProtectedAudioHeaders,
  capUnauthenticatedRangeEnd,
  createAudioStreamRateLimiter,
  validateAudioStreamRequest,
} from '../utils/audioStreamGuard';
import { trackActiveMediaStream } from '../services/serverTelemetryService';
import {
  loadArtistIndex,
  rebuildArtistIndex,
  resolveArtistUsername,
  searchArtistIndex,
  upsertArtistIndexEntry,
} from '../services/artistIndex';
import { parseSmartQuery, scoreFieldAgainstQuery } from '../services/smartPersianSearch';
import { trackBelongsToArtist } from '../services/artistAnalytics';
import { syncArtistsForSingleTrack } from '../services/artistAutoSync';
import { compareByTrackOrder } from '../services/smartAudioMetadata';
import {
  canUseArtistStudio,
  getArtistProfile,
  getArtistVerification,
  isArtistUser,
  isVerifiedArtist,
  isProfilePublic,
  loadNamayehCatalog,
  loadUsernameAliases,
  publicStageName,
  resolveUsernameAlias,
  saveNamayehCatalog,
  type NamayehItem,
} from '../services/namayehStore';
import {
  isPhoneLikeHandle,
  renameUserAccount,
  resolveUserRowByIdentifier,
  safePublicUsername,
} from '../services/usernameService';
import { setupFfmpeg, isFfmpegAvailable } from '../media/ffmpegSetup';
import { getNamayehLikeCounts, toggleNamayehLike, userLikedNamayehIds } from '../services/namayehLikes';
import { bumpCampaignMetric, touchCampaignUser } from '../services/campaignAnalytics';
import { detectClientDevice } from '../services/analyticsDevice';
import {
  getNamayehViewCounts,
  recordNamayehView,
  reportNamayeh,
  toggleNamayehSave,
  userSavedNamayehIds,
} from '../services/namayehEngagement';
import { extractNamayehThumbnail, namayehFileSizeBytes, probeVideoDurationSec, trimNamayehVideo } from '../services/namayehVideo';
import { enqueue, registerWorker } from '../queue/queue';
import { optimizeBannerImage } from '../utils/imageOptimizer';
import { followArtist, followState, listFollowingArtists, unfollowArtist } from '../services/artistFollows';
import { getRequestAdmin, getRequestUser, optionalUserSession } from '../utils/auth';
import { extractReportForensics } from '../utils/reportForensics';

function moveFileSafe(src: string, dest: string): void {
  try {
    fs.renameSync(src, dest);
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === 'EXDEV') {
      fs.copyFileSync(src, dest);
      fs.unlinkSync(src);
    } else {
      throw err;
    }
  }
}

function resolveVideoExt(originalname: string, mimetype?: string): string {
  const rawExt = path.extname(String(originalname || '')).toLowerCase();
  if (rawExt && ['.mp4', '.webm', '.mov', '.m4v'].includes(rawExt)) return rawExt;
  const mime = String(mimetype || '').toLowerCase();
  if (mime.includes('webm')) return '.webm';
  if (mime.includes('quicktime') || mime.includes('mov')) return '.mov';
  if (mime.includes('x-m4v')) return '.m4v';
  if (mime.includes('mp4') || mime.startsWith('video/')) return '.mp4';
  return rawExt;
}

const MAX_NAMAYEH_BYTES = Number(process.env.NAMAYEH_MAX_BYTES || 80 * 1024 * 1024);
const MAX_NAMAYEH_DURATION_SEC = Number(process.env.NAMAYEH_MAX_DURATION_SEC || 240);
const VIDEO_EXTS = ['.mp4', '.webm', '.mov', '.m4v'];

export type NamayehRouteDeps = {
  store: MontiboxDataStore;
  storageDir: string;
  allowedAudioExts: string[];
  usersMusicsDirName: string;
  sanitizeFileName: (raw: string) => string;
  authenticate: (req: Request, res: Response, next: () => void) => void;
  getMusicIndex: () => Record<string, unknown>[];
  rebuildMusicIndexPathMap: () => void;
  appendTrackToUploadedPlaylist: (playlists: unknown[], username: string, track: Record<string, unknown>) => void;
  ensureUploadedMusicsPlaylist: (playlists: unknown[], username: string) => unknown;
  onArtistTrackPublished?: (uploaderUsername: string, trackEntry: Record<string, unknown>) => void;
};

function safePath(storageDir: string, rel: string): string | null {
  return containInsideStorage(storageDir, rel);
}

function normalizeKey(s: string): string {
  return String(s || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function registerNamayehRoutes(app: Express, deps: NamayehRouteDeps) {
  void setupFfmpeg();

  const {
    store,
    storageDir,
    allowedAudioExts,
    usersMusicsDirName,
    sanitizeFileName,
    authenticate,
    getMusicIndex,
    rebuildMusicIndexPathMap,
    appendTrackToUploadedPlaylist,
    ensureUploadedMusicsPlaylist,
  } = deps;

  const namayehRoot = path.join(storageDir, 'Namayeh');
  fs.mkdirSync(namayehRoot, { recursive: true });

  const artistBannerDir = path.join(storageDir, 'ArtistBanners');
  fs.mkdirSync(artistBannerDir, { recursive: true });

  const tempDir = path.join(storageDir, 'uploads', 'namayeh-temp');
  fs.mkdirSync(tempDir, { recursive: true });

  const videoUpload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, tempDir),
      filename: (_req, file, cb) => cb(null, `${Date.now()}_${sanitizeFileName(file.originalname)}`),
    }),
    limits: { fileSize: MAX_NAMAYEH_BYTES },
  });

  const requireArtist = async (req: Request, res: Response, next: () => void) => {
    const rawUsername = getRequestUser(req)?.username;
    if (!rawUsername) return res.status(401).json({ error: 'login_required' });
    const row = await resolveUserRowByIdentifier(store, rawUsername);
    if (!row) return res.status(401).json({ error: 'login_required' });
    if (req.session?.user && req.session.user.username !== row.username) {
      req.session.user.username = row.username;
    }
    const profile = row.profile as Record<string, unknown>;
    const isAdmin = Boolean(getRequestAdmin(req));
    if (!canUseArtistStudio(profile, isAdmin)) {
      return res.status(403).json({ error: 'artist_required' });
    }
    next();
  };

  const serializeItem = (item: NamayehItem) => ({
    ...item,
    videoUrl: `/api/namayeh/media/${encodeURIComponent(item.id)}`,
  });

  const enrichFeedItems = async (items: NamayehItem[], username?: string) => {
    const ids = items.map((i) => i.id);
    const [counts, views, liked, saved] = await Promise.all([
      getNamayehLikeCounts(store, ids),
      getNamayehViewCounts(store, ids),
      username ? userLikedNamayehIds(store, username, ids) : Promise.resolve({} as Record<string, boolean>),
      username ? userSavedNamayehIds(store, username, ids) : Promise.resolve({} as Record<string, boolean>),
    ]);
    const verifiedCache = new Map<string, boolean>();
    const profilePicCache = new Map<string, string | null>();
    const publicUsernameCache = new Map<string, string>();
    const resolveArtistMeta = async (artistUsername: string) => {
      if (publicUsernameCache.has(artistUsername)) return;
      const row = await resolveUserRowByIdentifier(store, artistUsername);
      const canonical = row?.username || artistUsername;
      const profile = (row?.profile || {}) as Record<string, unknown>;
      verifiedCache.set(artistUsername, isVerifiedArtist(profile, canonical));
      profilePicCache.set(artistUsername, typeof profile.profilePic === 'string' ? profile.profilePic : null);
      publicUsernameCache.set(artistUsername, safePublicUsername(profile, canonical));
    };
    const out = [];
    for (const item of items) {
      await resolveArtistMeta(item.artistUsername);
      let linkedTrackTitle = item.linkedTrackTitle;
      let linkedTrackArtist = item.linkedTrackArtist;
      let linkedTrackPath = item.linkedTrackPath;
      if (!String(linkedTrackTitle || '').trim() && item.linkedTrackPath) {
        const norm = String(item.linkedTrackPath).replace(/\\/g, '/').replace(/^\/+/, '');
        const idx = getMusicIndex();
        const byPath = (p: string) => idx.find((t) => String(t.path || '').replace(/\\/g, '/') === p);
        // 1) exact, 2) mojibake repair (latin1→utf8), 3) basename match
        let lt = byPath(norm);
        if (!lt) {
          try {
            const repaired = Buffer.from(norm, 'latin1').toString('utf8');
            if (repaired && repaired !== norm) { const r = byPath(repaired); if (r) { lt = r; linkedTrackPath = repaired; } }
          } catch { /* not mojibake */ }
        }
        if (!lt) {
          const base = norm.split('/').pop() || norm;
          lt = idx.find((t) => (String(t.path || '').replace(/\\/g, '/').split('/').pop() || '') === base);
          if (lt) linkedTrackPath = String(lt.path || '').replace(/\\/g, '/');
        }
        if (lt) {
          linkedTrackTitle = String(lt.title || lt.name || '');
          if (!String(linkedTrackArtist || '').trim()) linkedTrackArtist = String(lt.artist || '');
        }
      }
      out.push({
        ...serializeItem(item),
        artistUsername: publicUsernameCache.get(item.artistUsername) || safePublicUsername({}, item.artistUsername),
        linkedTrackTitle,
        linkedTrackArtist,
        linkedTrackPath,
        aspectMode: item.aspectMode === 'landscape' ? 'landscape' : 'story',
        likeCount: counts[item.id] ?? 0,
        viewCount: views[item.id] ?? 0,
        likedByMe: !!liked[item.id],
        savedByMe: !!saved[item.id],
        artistVerified: verifiedCache.get(item.artistUsername) ?? false,
        artistProfilePic: profilePicCache.get(item.artistUsername) ?? null,
      });
    }
    return out;
  };

  app.post('/api/namayeh/items/:id/view', authenticate, async (req, res) => {
    const id = String(req.params.id || '').trim();
    const username = getRequestUser(req)?.username || 'guest';
    if (!id) return res.status(400).json({ error: 'id_required' });
    const doc = await loadNamayehCatalog(store);
    if (!doc.items.some((i) => i.id === id)) return res.status(404).json({ error: 'not_found' });
    try {
      const viewCount = await recordNamayehView(store, id, username);
      const device = detectClientDevice(req);
      void bumpCampaignMetric(store, 'namayehViews', 1, { device, username: username !== 'guest' ? username : undefined }).catch(() => undefined);
      if (username && username !== 'guest') void touchCampaignUser(store, username, { device, kind: 'namayeh' }).catch(() => undefined);
      res.json({ viewCount });
    } catch (err) {
      console.error('[namayeh/view]', err);
      res.status(500).json({ error: 'view_failed' });
    }
  });

  app.post('/api/namayeh/items/:id/save', authenticate, async (req, res) => {
    const id = String(req.params.id || '').trim();
    const username = getRequestUser(req)?.username;
    if (!username) return res.status(401).json({ error: 'login_required' });
    if (!id) return res.status(400).json({ error: 'id_required' });
    const doc = await loadNamayehCatalog(store);
    if (!doc.items.some((i) => i.id === id)) return res.status(404).json({ error: 'not_found' });
    try {
      const result = await toggleNamayehSave(store, id, username);
      const device = detectClientDevice(req);
      if (result.saved) void bumpCampaignMetric(store, 'namayehSaves', 1, { device, username }).catch(() => undefined);
      void touchCampaignUser(store, username, { device, kind: 'namayeh' }).catch(() => undefined);
      res.json(result);
    } catch (err) {
      console.error('[namayeh/save]', err);
      res.status(500).json({ error: 'save_failed' });
    }
  });

  app.post('/api/namayeh/items/:id/report', authenticate, async (req, res) => {
    const id = String(req.params.id || '').trim();
    const username = getRequestUser(req)?.username;
    if (!username) return res.status(401).json({ error: 'login_required' });
    if (!id) return res.status(400).json({ error: 'id_required' });
    const doc = await loadNamayehCatalog(store);
    if (!doc.items.some((i) => i.id === id)) return res.status(404).json({ error: 'not_found' });
    try {
      const forensics = extractReportForensics(req);
      await reportNamayeh(store, id, username, String(req.body?.reason || 'other'), forensics);
      res.json({ success: true });
    } catch (err) {
      console.error('[namayeh/report]', err);
      res.status(500).json({ error: 'report_failed' });
    }
  });

  app.post('/api/namayeh/items/:id/like', authenticate, async (req, res) => {
    const id = String(req.params.id || '').trim();
    const username = getRequestUser(req)?.username;
    if (!username) return res.status(401).json({ error: 'login_required' });
    if (!id) return res.status(400).json({ error: 'id_required' });
    const doc = await loadNamayehCatalog(store);
    if (!doc.items.some((i) => i.id === id)) return res.status(404).json({ error: 'not_found' });
    try {
      const result = await toggleNamayehLike(store, id, username);
      const device = detectClientDevice(req);
      if ((result as { liked?: boolean }).liked) {
        void bumpCampaignMetric(store, 'namayehLikes', 1, { device, username }).catch(() => undefined);
      }
      void touchCampaignUser(store, username, { device, kind: 'like' }).catch(() => undefined);
      res.json(result);
    } catch (err) {
      console.error('[namayeh/like]', err);
      res.status(500).json({ error: 'like_failed' });
    }
  });

  app.get('/api/namayeh/feed', optionalUserSession, async (req, res) => {
    const query = parseListQuery(req, { defaultLimit: 8, maxLimit: 20 });
    const q = query.q.toLowerCase();
    const username = getRequestUser(req)?.username;

    const doc = await loadNamayehCatalog(store);
    let items = [...doc.items].sort((a, b) => b.createdAt - a.createdAt);
    if (q) {
      items = items.filter((it) => {
        const hay = [it.title, it.description, it.artistDisplayName, it.linkedTrackTitle, it.linkedTrackArtist]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      });
    }
    const page = paginateArray(items, query);
    const enriched = await enrichFeedItems(page.items, username);
    res.json({
      items: enriched,
      total: page.total,
      page: page.page,
      limit: page.limit,
      offset: page.offset,
      hasMore: page.hasMore,
    });
  });

  app.get('/api/namayeh/items/:id', optionalUserSession, async (req, res) => {
    const id = String(req.params.id || '').trim();
    const doc = await loadNamayehCatalog(store);
    const item = doc.items.find((i) => i.id === id);
    if (!item) return res.status(404).json({ error: 'not_found' });
    res.json({ item: serializeItem(item) });
  });

  const namayehMediaLimiter = createAudioStreamRateLimiter();

  app.get('/api/namayeh/media/:id', optionalUserSession, namayehMediaLimiter, async (req, res) => {
    const id = String(req.params.id || '').trim();
    const isAuthenticated = Boolean((req as Request & { session?: { user?: { username?: string } } }).session?.user?.username);
    const guard = validateAudioStreamRequest(req, {
      ref: `namayeh:${id}`,
      isAuthenticated,
      strictShare: false,
    });
    if (!guard.allowed) {
      return res.status(guard.status).send(guard.status === 429 ? 'Too Many Requests' : 'Forbidden');
    }
    const doc = await loadNamayehCatalog(store);
    const item = doc.items.find((i) => i.id === id);
    if (!item) return res.status(404).json({ error: 'not_found' });
    const full = safePath(storageDir, item.videoRelPath);
    if (!full || !fs.existsSync(full)) return res.status(404).json({ error: 'file_missing' });
    const ext = path.extname(full).toLowerCase();
    const type =
      ext === '.webm' ? 'video/webm' : ext === '.mov' ? 'video/quicktime' : 'video/mp4';
    // Stream with manual range handling. res.sendFile() lets the `send` module parse the
    // Range header and throws RangeNotSatisfiableError (416) up to Express — which spams the
    // logs — whenever a player asks for a byte range past EOF (common while seeking, and
    // guaranteed for any 0-byte/corrupt upload). Handling ranges here returns a clean 416 and
    // lets us swallow client-abort stream errors quietly.
    let stat: fs.Stats;
    try {
      stat = fs.statSync(full);
    } catch {
      return res.status(404).json({ error: 'file_missing' });
    }
    const fileSize = stat.size;
    res.setHeader('Accept-Ranges', 'bytes');
    applyProtectedAudioHeaders(res);
    res.type(type);
    const onStreamError = () => {
      if (!res.headersSent) res.status(500).end();
      else res.end();
    };
    const range = req.headers.range;
    if (range) {
      // RFC 7233: an absent or oversized range end means "to EOF" — clamp it, don't reject
      // with 416 (which breaks seeking and fails range-aware clients/load tests).
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (!m || (!m[1] && !m[2]) || fileSize === 0) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`);
        return res.end();
      }
      let start: number;
      let end: number;
      if (!m[1]) {
        const suffix = parseInt(m[2], 10);
        start = Math.max(0, fileSize - suffix);
        end = fileSize - 1;
      } else {
        start = parseInt(m[1], 10);
        const requestedEnd = m[2] ? Math.min(parseInt(m[2], 10), fileSize - 1) : fileSize - 1;
        end = capUnauthenticatedRangeEnd(start, requestedEnd, fileSize, isAuthenticated);
      }
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= fileSize) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`);
        return res.end();
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
      res.setHeader('Content-Length', end - start + 1);
      const stream = fs.createReadStream(full, { start, end, highWaterMark: 64 * 1024 });
      const tracker = trackActiveMediaStream({ kind: 'video', filePath: full, storageDir, rangeRequested: true });
      stream.on('data', (chunk) => tracker.addBytes(chunk.length));
      stream.once('close', tracker.close);
      stream.on('error', () => {
        tracker.close();
        onStreamError();
      });
      res.once('close', () => {
        tracker.close();
        stream.destroy();
      });
      stream.pipe(res);
      return;
    }
    res.setHeader('Content-Length', fileSize);
    const stream = fs.createReadStream(full, { highWaterMark: 64 * 1024 });
    const tracker = trackActiveMediaStream({ kind: 'video', filePath: full, storageDir, rangeRequested: false });
    stream.on('data', (chunk) => tracker.addBytes(chunk.length));
    stream.once('close', tracker.close);
    stream.on('error', () => {
      tracker.close();
      onStreamError();
    });
    res.once('close', () => {
      tracker.close();
      stream.destroy();
    });
    stream.pipe(res);
  });

  const thumbDir = path.join(namayehRoot, 'thumbnails');
  fs.mkdirSync(thumbDir, { recursive: true });

  // Phase 1 — pre-generate namayeh thumbnails off the request path (ffmpeg is heavy). The
  // GET /api/namayeh/thumbnail/:id handler below still extracts inline on a cache miss, so
  // this is purely additive: when the queue is off/down nothing changes (lazy generation on
  // first view); when it's on, the thumbnail is ready before anyone asks.
  registerWorker(
    'namayeh-thumb',
    async (job) => {
      const { id, videoRelPath } = (job.data || {}) as { id?: string; videoRelPath?: string };
      if (!id || !videoRelPath) return;
      const thumbPath = path.join(thumbDir, `${id}.webp`);
      if (fs.existsSync(thumbPath)) return; // already generated
      const videoFull = safePath(storageDir, videoRelPath);
      if (!videoFull || !fs.existsSync(videoFull)) return;
      await extractNamayehThumbnail(videoFull, thumbPath);
      console.log('[namayeh-thumb] generated thumbnail for', id);
    },
    { concurrency: 2 },
  );

  app.get('/api/namayeh/thumbnail/:id', async (req, res) => {
    const id = String(req.params.id || '').trim();
    if (!id) return res.status(400).end();
    const doc = await loadNamayehCatalog(store);
    const item = doc.items.find((i) => i.id === id);
    if (!item) return res.status(404).end();

    const thumbPath = path.join(thumbDir, `${id}.webp`);
    if (fs.existsSync(thumbPath)) {
      applyImageCdnCacheHeaders(req, res, 'derived_thumbnail');
      res.type('image/webp');
      return res.sendFile(thumbPath);
    }

    const videoFull = safePath(storageDir, item.videoRelPath);
    if (!videoFull || !fs.existsSync(videoFull)) return res.status(404).end();

    try {
      await extractNamayehThumbnail(videoFull, thumbPath);
      if (!fs.existsSync(thumbPath)) return res.status(404).end();
      applyImageCdnCacheHeaders(req, res, 'derived_thumbnail');
      res.type('image/webp');
      res.sendFile(thumbPath);
    } catch {
      return res.status(404).end();
    }
  });

  app.post(
    '/api/namayeh/upload',
    authenticate,
    requireArtist,
    videoUpload.single('video'),
    async (req, res) => {
      const file = req.file;
      const username = getRequestUser(req)?.username || '';
      if (!username) return res.status(401).json({ error: 'login_required' });
      if (!file) return res.status(400).json({ error: 'no_file' });

      try {
        const ext = resolveVideoExt(file.originalname, file.mimetype);
        if (!VIDEO_EXTS.includes(ext)) {
          fs.existsSync(file.path) && fs.unlinkSync(file.path);
          return res.status(400).json({
            error: 'invalid_video_format',
            message: 'فرمت ویدیو پشتیبانی نمی‌شود. از MP4، WebM یا MOV استفاده کنید.',
            allowed: VIDEO_EXTS,
          });
        }

        const title = String(req.body?.title || '').trim();
        const description = String(req.body?.description || '').trim().slice(0, 280);
        const linkedTrackPath = String(req.body?.linkedTrackPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
        if (!title || !linkedTrackPath) {
          fs.existsSync(file.path) && fs.unlinkSync(file.path);
          return res.status(400).json({
            error: 'title_and_track_required',
            message: 'عنوان نمایه و انتخاب نوحه مرتبط الزامی است.',
          });
        }

        const track = getMusicIndex().find((t) => String(t.path) === linkedTrackPath);
        if (!track) {
          fs.existsSync(file.path) && fs.unlinkSync(file.path);
          return res.status(400).json({
            error: 'track_not_found',
            message: 'نوحه انتخاب‌شده در فهرست یافت نشد.',
          });
        }

        const row = await store.getUserRow(username);
        const profile = (row?.profile || {}) as Record<string, unknown>;
        const displayName = publicStageName(profile, username);

        const trimStartRaw = Number(req.body?.trimStartSec);
        const trimEndRaw = Number(req.body?.trimEndSec);
        const needsTrimFlag = String(req.body?.needsTrim ?? '').trim();
        const hasValidRange =
          Number.isFinite(trimStartRaw) &&
          Number.isFinite(trimEndRaw) &&
          trimEndRaw > trimStartRaw + 0.4;
        const shouldTrim = needsTrimFlag === '0' ? false : hasValidRange;

        const id = randomBytes(8).toString('hex');
        const userDir = path.join(namayehRoot, username);
        fs.mkdirSync(userDir, { recursive: true });
        const finalName = `${id}${ext}`;
        const destFull = path.join(userDir, finalName);

        if (shouldTrim) {
          const clipLen = trimEndRaw - trimStartRaw;
          if (clipLen > MAX_NAMAYEH_DURATION_SEC) {
            fs.existsSync(file.path) && fs.unlinkSync(file.path);
            return res.status(400).json({
              error: 'video_too_long',
              message: `حداکثر مدت مجاز نمایه ${MAX_NAMAYEH_DURATION_SEC} ثانیه است.`,
              maxSec: MAX_NAMAYEH_DURATION_SEC,
            });
          }
          await setupFfmpeg();
          if (isFfmpegAvailable()) {
            await trimNamayehVideo(file.path, destFull, trimStartRaw, trimEndRaw);
            try {
              if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
            } catch {
              /* ignore */
            }
          } else if (trimStartRaw <= 0.35 && needsTrimFlag !== '1') {
            moveFileSafe(file.path, destFull);
          } else {
            fs.existsSync(file.path) && fs.unlinkSync(file.path);
            return res.status(503).json({
              error: 'ffmpeg_unavailable',
              message: 'سرویس برش ویدیو (ffmpeg) در دسترس نیست؛ لطفاً ویدیو را بدون برش یا کوتاه‌تر آپلود کنید.',
            });
          }
        } else {
          moveFileSafe(file.path, destFull);
        }

        const videoRelPath = `Namayeh/${username}/${finalName}`;
        const fileSizeBytes = namayehFileSizeBytes(destFull);

        let durationSec: number | null = null;
        try {
          durationSec = await probeVideoDurationSec(destFull);
          if (durationSec != null && durationSec > MAX_NAMAYEH_DURATION_SEC) {
            fs.existsSync(destFull) && fs.unlinkSync(destFull);
            return res.status(400).json({
              error: 'video_too_long',
              message: `حداکثر مدت مجاز نمایه ${MAX_NAMAYEH_DURATION_SEC} ثانیه است.`,
              maxSec: MAX_NAMAYEH_DURATION_SEC,
            });
          }
        } catch {
          durationSec = null;
        }

        const aspectRaw = String(req.body?.aspectMode || '').trim().toLowerCase();
        const aspectMode = aspectRaw === 'landscape' ? 'landscape' : 'story';

        const item: NamayehItem = {
          id,
          artistId: row?.id,
          artistUsername: username,
          artistDisplayName: displayName,
          title,
          description,
          videoRelPath,
          linkedTrackPath,
          linkedTrackTitle: String(track.title || track.name || ''),
          linkedTrackArtist: String(track.artist || ''),
          durationSec,
          fileSizeBytes,
          aspectMode,
          createdAt: Date.now(),
        };

        const doc = await loadNamayehCatalog(store);
        doc.items.unshift(item);
        await saveNamayehCatalog(store, doc);

        void enqueue('namayeh-thumb', 'extract', { id, videoRelPath });

        res.json({ success: true, item: serializeItem(item) });
      } catch (err: unknown) {
        try {
          if (file?.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
        } catch {
          /* ignore */
        }
        const errMsg = err instanceof Error ? err.message : '';
        console.error('[namayeh/upload]', err);
        if (errMsg === 'ffmpeg_unavailable' || /cannot find ffmpeg/i.test(errMsg)) {
          return res.status(503).json({
            error: 'ffmpeg_unavailable',
            message: 'سرویس برش ویدیو (ffmpeg) روی سرور نصب نیست.',
          });
        }
        res.status(500).json({ error: 'upload_failed', message: 'آپلود نمایه با خطا مواجه شد.' });
      }
    },
  );

  const collectArtistTracks = (
    username: string,
    profile: Record<string, unknown>,
    legacyAliases?: ReadonlySet<string>,
  ) => {
    return getMusicIndex().filter((t) => trackBelongsToArtist(t, username, profile, legacyAliases));
  };

  const mergeArtistTracks = async (
    username: string,
    profile: Record<string, unknown>,
    row: { playlists?: unknown },
  ) => {
    const rawAliases = await loadUsernameAliases(store).catch(() => ({} as Record<string, string>));
    const legacySet = new Set<string>();
    for (const [oldName, target] of Object.entries(rawAliases)) {
      if (target === username && oldName.trim()) legacySet.add(oldName.trim());
    }
    const catalogTracks = collectArtistTracks(username, profile, legacySet);
    const userPlaylists = Array.isArray(row.playlists) ? (row.playlists as Record<string, unknown>[]) : [];
    const playlistTracks: Record<string, unknown>[] = [];
    for (const pl of userPlaylists) {
      const tr = Array.isArray(pl.tracks) ? (pl.tracks as Record<string, unknown>[]) : [];
      for (const t of tr) playlistTracks.push(t);
    }
    const indexByPath = new Map(getMusicIndex().map((t) => [String(t.path || ''), t]));
    const byPath = new Map<string, Record<string, unknown>>();
    for (const t of [...catalogTracks, ...playlistTracks]) {
      const p = String(t.path || '');
      if (!p) continue;
      const indexed = indexByPath.get(p);
      const merged = indexed
        ? {
            ...t,
            hasCover: Boolean((t as { hasCover?: boolean }).hasCover) || Boolean(indexed.hasCover),
            title: (t as { title?: string }).title || indexed.title || indexed.name,
            name: (t as { name?: string }).name || indexed.name,
            artist: (t as { artist?: string }).artist || indexed.artist,
            duration: (t as { duration?: number }).duration ?? indexed.duration,
          }
        : t;
      byPath.set(p, merged);
    }
    return Array.from(byPath.values()).sort((a, b) => {
      const am = Number((a as { modified?: number }).modified) || 0;
      const bm = Number((b as { modified?: number }).modified) || 0;
      return bm - am;
    });
  };

  app.get('/api/studio/track-options', authenticate, requireArtist, async (req, res) => {
    const query = parseListQuery(req, { defaultLimit: 100, maxLimit: 500 });
    const username = getRequestUser(req)?.username || '';
    if (!username) return res.status(401).json({ error: 'login_required' });
    const row = await store.getUserRow(username);
    const profile = (row?.profile || {}) as Record<string, unknown>;
    const isAdmin = Boolean(getRequestAdmin(req));

    let pool: Record<string, unknown>[];
    if (isArtistUser(profile) && row) {
      pool = await mergeArtistTracks(username, profile, row);
    } else if (isAdmin) {
      pool = getMusicIndex().map((t) => ({
        path: t.path,
        title: t.title || t.name,
        artist: t.artist,
        modified: t.modified,
      }));
    } else {
      pool = [];
    }

    if (query.q) {
      const low = query.q.toLowerCase();
      pool = pool.filter((t) => {
        const hay = [t.title, t.name, t.artist, t.path].map((x) => String(x || '').toLowerCase()).join(' ');
        return hay.includes(low);
      });
    }

    const page = paginateArray(pool, query);
    res.json({
      items: page.items.map((t) => ({
        path: String(t.path || ''),
        title: String(t.title || t.name || ''),
        artist: String(t.artist || ''),
      })),
      total: page.total,
      page: page.page,
      limit: page.limit,
      offset: page.offset,
      hasMore: page.hasMore,
    });
  });

  /** Resolve artist account id (username) from display/stage name via index — not a full DB scan. */
  app.get('/api/artists/resolve', async (req, res) => {
    const name = String(req.query.name || '').trim();
    if (!name) return res.status(400).json({ error: 'name_required' });
    const resolvedName = await resolveArtistUsername(store, name);
    if (!resolvedName) return res.status(404).json({ error: 'not_found' });
    const row = await resolveUserRowByIdentifier(store, resolvedName);
    if (!row) return res.status(404).json({ error: 'not_found' });
    const username = row.username;
    const profile = row.profile as Record<string, unknown>;
    if (!isArtistUser(profile)) return res.status(404).json({ error: 'not_found' });
    res.json({
      id: row.id || undefined,
      username: safePublicUsername(profile, username),
      stageName: publicStageName(profile, username),
      verified: isVerifiedArtist(profile, username),
    });
  });

  /** @deprecated Use GET /api/artists/resolve?name= */
  app.get('/api/artists/lookup', async (req, res) => {
    const name = String(req.query.name || '').trim();
    if (!name) return res.status(400).json({ error: 'name_required' });
    const resolvedName = await resolveArtistUsername(store, name);
    if (!resolvedName) return res.status(404).json({ error: 'not_found' });
    const row = await resolveUserRowByIdentifier(store, resolvedName);
    if (!row) return res.status(404).json({ error: 'not_found' });
    const username = row.username;
    const profile = row.profile as Record<string, unknown>;
    if (!isArtistUser(profile)) return res.status(404).json({ error: 'not_found' });
    res.json({
      id: row.id || undefined,
      username: safePublicUsername(profile, username),
      stageName: publicStageName(profile, username),
      verified: isVerifiedArtist(profile, username),
    });
  });

  app.get('/api/artists/search', async (req, res) => {
    const query = parseListQuery(req, { defaultLimit: 20, maxLimit: 50 });
    const rawQ = String(req.query.q || '').trim();
    const low = normalizeKey(rawQ);

    // Pre-compute catalog artist name → track count (split multi-artist fields)
    const catalogArtistMap = new Map<string, { displayName: string; count: number }>();
    for (const track of getMusicIndex()) {
      const raw = String((track as Record<string, unknown>).artist || '').trim();
      if (!raw) continue;
      for (const name of raw.split(/[،,\/|]/).map((s) => s.trim()).filter(Boolean)) {
        const key = normalizeKey(name);
        if (!key) continue;
        if (!catalogArtistMap.has(key)) catalogArtistMap.set(key, { displayName: name, count: 0 });
        catalogArtistMap.get(key)!.count++;
      }
    }

    const trackCountFor = (stageName: string, displayName: string): number => {
      const byStage = catalogArtistMap.get(normalizeKey(stageName))?.count ?? 0;
      const byDisplay = catalogArtistMap.get(normalizeKey(displayName))?.count ?? 0;
      return Math.max(byStage, byDisplay);
    };

    // 1. Registered artists via index
    let doc = await loadArtistIndex(store);
    if (!Object.keys(doc.byName).length) doc = await rebuildArtistIndex(store);
    const indexMatches = searchArtistIndex(doc, rawQ, { offset: 0, limit: 2000 });

    const seen = new Set<string>();
    const allResults: {
      username: string | null; displayName: string; stageName: string;
      profilePic: string | null; verified: boolean; trackCount: number;
    }[] = [];

    for (const { username } of indexMatches) {
      const row = await resolveUserRowByIdentifier(store, username);
      if (!row) continue;
      const canonical = row.username;
      if (seen.has(canonical)) continue;
      seen.add(canonical);
      const profile = row.profile as Record<string, unknown>;
      const stageName = publicStageName(profile, canonical);
      const displayName = String(profile.displayName || stageName || safePublicUsername(profile, canonical));
      allResults.push({
        username: safePublicUsername(profile, canonical),
        displayName,
        stageName,
        profilePic: (profile.profilePic as string) || null,
        verified: isVerifiedArtist(profile, canonical),
        trackCount: trackCountFor(stageName, displayName),
      });
    }

    // 2. Catalog-only artists (not registered as Khime users)
    const parsedArtistQ = parseSmartQuery(rawQ);
    for (const [key, { displayName, count }] of catalogArtistMap) {
      if (rawQ) {
        const s = Math.max(
          scoreFieldAgainstQuery(displayName, parsedArtistQ).score,
          scoreFieldAgainstQuery(key, parsedArtistQ).score,
        );
        if (s < 32) continue;
      }
      const registeredUsername = doc.byName[key];
      if (registeredUsername && seen.has(registeredUsername)) continue;
      if (seen.has(key)) continue;
      seen.add(key);
      allResults.push({
        username: null,
        displayName,
        stageName: displayName,
        profilePic: null,
        verified: false,
        trackCount: count,
      });
    }

    // Sort: verified first, then by track count descending
    allResults.sort((a, b) => {
      if (a.verified !== b.verified) return a.verified ? -1 : 1;
      return b.trackCount - a.trackCount;
    });

    const total = allResults.length;
    const paged = allResults.slice(query.offset, query.offset + query.limit);
    res.json({
      items: paged,
      total,
      page: query.page,
      limit: query.limit,
      offset: query.offset,
      hasMore: query.offset + query.limit < total,
    });
  });

  app.get('/api/artists/:username', async (req, res) => {
    const rawUsername = String(req.params.username || '').trim();
    if (['lookup', 'resolve', 'search'].includes(rawUsername)) {
      return res.status(400).json({ error: 'invalid_username' });
    }
    let row = await resolveUserRowByIdentifier(store, rawUsername);

    // The caller may have passed a stage/display name (common from mobile and from track
    // rows) rather than the account username. Resolve it to the real username via the artist index.
    if (!row) {
      const resolvedUser = await resolveArtistUsername(store, rawUsername);
      if (resolvedUser) {
        row = await resolveUserRowByIdentifier(store, resolvedUser);
      }
    }

    if (!row) {
      // Artist has no Khime account — build a synthetic profile from Namayeh catalog
      const doc = await loadNamayehCatalog(store);
      const artistItems = doc.items.filter(
        (i) => i.artistId === rawUsername || i.artistUsername === rawUsername,
      );
      if (!artistItems.length) return res.status(404).json({ error: 'not_found' });
      const first = artistItems[0];
      return res.json({
        username: isPhoneLikeHandle(rawUsername) ? safePublicUsername({}, rawUsername) : rawUsername,
        displayName: first.artistDisplayName,
        profilePic: null,
        profileColor: null,
        role: 'user',
        artistProfile: {
          stageName: first.artistDisplayName,
          headline: '',
          bio: '',
          bannerUrl: null,
        },
        isArtist: true,
        verified: false,
        trackCount: 0,
        namayehCount: artistItems.length,
        followerCount: 0,
        isFollowing: false,
      });
    }

    const username = row.username;
    const profile = row.profile as Record<string, unknown>;
    const publicHandle = safePublicUsername(profile, username);
    const stage = publicStageName(profile, publicHandle);
    const ap = getArtistProfile(profile);
    const allTracks = await mergeArtistTracks(username, profile, row);
    const doc = await loadNamayehCatalog(store);
    const namayehCount = doc.items.filter(
      (i) => (row.id && i.artistId === row.id) || i.artistUsername === username,
    ).length;
    const viewer = getRequestUser(req)?.username || null;
    const follow = await followState(store, username, viewer);

    res.json({
      id: row.id || undefined,
      username: publicHandle,
      displayName: String(profile.displayName || publicHandle),
      profilePic: profile.profilePic || null,
      role: profile.role || 'user',
      artistProfile: {
        stageName: stage,
        headline: ap.headline || '',
        bio: ap.bio || String(profile.bio || ''),
        bannerUrl: ap.bannerUrl || null,
      },
      isArtist: isArtistUser(profile),
      verified: isVerifiedArtist(profile, username),
      trackCount: allTracks.length,
      namayehCount,
      followerCount: follow.followerCount,
      isFollowing: follow.isFollowing,
    });
  });

  const resolveArtistFollowTarget = async (raw: string): Promise<string> => {
    const clean = String(raw || '').trim();
    if (!clean) return '';
    const row = await resolveUserRowByIdentifier(store, clean);
    if (row) return row.username;
    const byIdx = await resolveArtistUsername(store, clean);
    if (byIdx) {
      const idxRow = await resolveUserRowByIdentifier(store, byIdx);
      return idxRow?.username || byIdx;
    }
    return clean;
  };

  // Follow system (artists only)
  app.get('/api/artists/:username/follow', async (req, res) => {
    const rawUsername = String(req.params.username || '').trim();
    if (!rawUsername) return res.status(400).json({ error: 'username_required' });
    const username = await resolveArtistFollowTarget(rawUsername);
    const viewer = getRequestUser(req)?.username || null;
    const state = await followState(store, username, viewer);
    res.json(state);
  });

  app.post('/api/artists/:username/follow', authenticate, async (req, res) => {
    const rawUsername = String(req.params.username || '').trim();
    const viewer = getRequestUser(req)?.username;
    if (!viewer) return res.status(401).json({ error: 'login_required' });
    if (!rawUsername) return res.status(400).json({ error: 'username_required' });
    const row = await resolveUserRowByIdentifier(store, rawUsername);
    if (!row) return res.status(404).json({ error: 'not_found' });
    const username = row.username;
    if (viewer === username) return res.status(400).json({ error: 'cannot_follow_self' });
    try {
      const result = await followArtist(store, username, viewer);
      void bumpCampaignMetric(store, 'follows', 1).catch(() => undefined);
      void touchCampaignUser(store, viewer).catch(() => undefined);
      res.json(result);
    } catch (err) {
      console.error('[artists/follow POST]', err);
      res.status(500).json({ error: 'follow_failed' });
    }
  });

  app.delete('/api/artists/:username/follow', authenticate, async (req, res) => {
    const rawUsername = String(req.params.username || '').trim();
    const viewer = getRequestUser(req)?.username;
    if (!viewer) return res.status(401).json({ error: 'login_required' });
    if (!rawUsername) return res.status(400).json({ error: 'username_required' });
    const username = await resolveArtistFollowTarget(rawUsername);
    try {
      const result = await unfollowArtist(store, username, viewer);
      res.json(result);
    } catch (err) {
      console.error('[artists/follow DELETE]', err);
      res.status(500).json({ error: 'unfollow_failed' });
    }
  });

  app.get('/api/user/following', authenticate, async (req, res) => {
    const viewer = getRequestUser(req)?.username;
    if (!viewer) return res.status(401).json({ error: 'login_required' });
    try {
      const usernames = await listFollowingArtists(store, viewer);
      const artists = await Promise.all(
        usernames.map(async (username) => {
          const row = await resolveUserRowByIdentifier(store, username);
          if (!row) {
            const safe = safePublicUsername({}, username);
            return { username: safe, displayName: safe, stageName: safe, profilePic: null };
          }
          const profile = row.profile as Record<string, unknown>;
          const safe = safePublicUsername(profile, row.username);
          return {
            username: safe,
            displayName: String(profile.displayName || safe),
            stageName: publicStageName(profile, row.username),
            profilePic: (profile.profilePic as string) || null,
            verified: isVerifiedArtist(profile, row.username),
          };
        }),
      );
      res.json({ artists, total: artists.length });
    } catch (err) {
      console.error('[user/following]', err);
      res.status(500).json({ error: 'load_failed' });
    }
  });

  app.get('/api/users/:username/following', async (req, res) => {
    const rawTarget = String(req.params.username || '').trim();
    if (!rawTarget) return res.status(400).json({ error: 'username_required' });
    const targetRow = await resolveUserRowByIdentifier(store, rawTarget);
    if (!targetRow) return res.status(404).json({ error: 'not_found' });
    const target = targetRow.username;
    const viewer = getRequestUser(req)?.username || null;
    if (viewer !== target) {
      const profile = targetRow.profile as Record<string, unknown>;
      if (!isProfilePublic(profile, target)) {
        return res.status(403).json({ error: 'profile_private' });
      }
    }
    try {
      const usernames = await listFollowingArtists(store, target);
      const artists = await Promise.all(
        usernames.map(async (username) => {
          const row = await resolveUserRowByIdentifier(store, username);
          if (!row) {
            const safe = safePublicUsername({}, username);
            return { username: safe, displayName: safe, stageName: safe, profilePic: null };
          }
          const profile = row.profile as Record<string, unknown>;
          const safe = safePublicUsername(profile, row.username);
          return {
            username: safe,
            displayName: String(profile.displayName || safe),
            stageName: publicStageName(profile, row.username),
            profilePic: (profile.profilePic as string) || null,
            verified: isVerifiedArtist(profile, row.username),
          };
        }),
      );
      res.json({ artists, total: artists.length });
    } catch (err) {
      console.error('[users/following]', err);
      res.status(500).json({ error: 'load_failed' });
    }
  });

  app.get('/api/artists/:username/tracks', async (req, res) => {
    const rawUsername = String(req.params.username || '').trim();
    const row = await resolveUserRowByIdentifier(store, rawUsername);
    if (!row) return res.status(404).json({ error: 'not_found' });
    const username = row.username;
    const profile = row.profile as Record<string, unknown>;
    const query = parseListQuery(req, { defaultLimit: 50, maxLimit: 100 });
    const allTracks = await mergeArtistTracks(username, profile, row);
    const page = paginateArray(allTracks, query);
    res.json({
      items: page.items,
      total: page.total,
      page: page.page,
      limit: page.limit,
      offset: page.offset,
      hasMore: page.hasMore,
    });
  });

  app.get('/api/artists/:username/namayehs', async (req, res) => {
    const rawUsername = String(req.params.username || '').trim();
    const row = await resolveUserRowByIdentifier(store, rawUsername);
    if (!row) {
      return res.status(404).json({ error: 'not_found' });
    }
    const username = row.username;
    const profile = (row.profile || {}) as Record<string, unknown>;
    const query = parseListQuery(req, { defaultLimit: 12, maxLimit: 50 });
    const doc = await loadNamayehCatalog(store);

    // Build normalized lookup of track paths belonging to this artist so reels created by
    // any account using this artist's tracks also appear on their profile.
    const artistTracks = await mergeArtistTracks(username, profile, row);
    const artistTrackPaths = new Set<string>();
    for (const t of artistTracks) {
      const p = String(t.path || '').replace(/\\/g, '/').replace(/^\/+/, '').trim().toLowerCase();
      if (p) artistTrackPaths.add(p);
    }

    const ownershipFlag = new Map<string, boolean>();
    const sorted = doc.items
      .filter((i) => {
        const isOwned = Boolean((row.id && i.artistId === row.id) || i.artistUsername === username);
        if (isOwned) {
          ownershipFlag.set(i.id, false);
          return true;
        }
        const linkedRaw = String(i.linkedTrackPath || '')
          .replace(/\\/g, '/')
          .replace(/^\/+/, '')
          .trim()
          .toLowerCase();
        if (linkedRaw && artistTrackPaths.has(linkedRaw)) {
          ownershipFlag.set(i.id, true);
          return true;
        }
        return false;
      })
      .sort((a, b) => b.createdAt - a.createdAt);

    const page = paginateArray(sorted, query);
    const viewer = getRequestUser(req)?.username;
    const enriched = (await enrichFeedItems(page.items, viewer)).map((item) => ({
      ...item,
      isLinkedOnly: ownershipFlag.get(item.id) === true,
    }));
    res.json({
      items: enriched,
      total: page.total,
      page: page.page,
      limit: page.limit,
      offset: page.offset,
      hasMore: page.hasMore,
    });
  });

  // ── GET /api/artists/:username/top-tracks ────────────────────────────
  app.get('/api/artists/:username/top-tracks', async (req, res) => {
    const rawUsername = String(req.params.username || '').trim();
    const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 5));
    const row = await resolveUserRowByIdentifier(store, rawUsername);
    if (!row) return res.status(404).json({ error: 'not_found' });
    const username = row.username;
    const profile = row.profile as Record<string, unknown>;
    const allTracks = await mergeArtistTracks(username, profile, row);
    let playStats: Record<string, number> = {};
    try {
      const { loadTrackPlayStats } = await import('../services/trackPlayStats');
      const ps = await loadTrackPlayStats(store);
      for (const [p, v] of Object.entries(ps.tracks || {})) {
        playStats[p] = (v as { playCount?: number }).playCount ?? 0;
      }
    } catch { /* ignore */ }
    const sorted = [...allTracks].sort((a, b) => {
      const pa = playStats[String(a.path || '')] ?? 0;
      const pb = playStats[String(b.path || '')] ?? 0;
      return pb - pa;
    });
    res.json({ tracks: sorted.slice(0, limit) });
  });

  // ── GET /api/artists/:username/analytics (owner or admin only) ──────
  app.get('/api/artists/:username/analytics', async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const viewer = getRequestUser(req);
    const isAdmin = Boolean(getRequestAdmin(req));
    if (!viewer && !isAdmin) {
      return res.status(401).json({ error: 'unauthorized' });
    }
    const rawUsername = String(req.params.username || '').trim();
    const row = await resolveUserRowByIdentifier(store, rawUsername);
    if (!row) return res.status(404).json({ error: 'not_found' });
    if (!isAdmin && viewer?.username !== row.username) {
      return res.status(403).json({ error: 'forbidden' });
    }
    try {
      const days = Math.min(90, Math.max(7, Number(req.query.days) || 30));
      const profile = row.profile as Record<string, unknown>;
      const allTracks = await mergeArtistTracks(row.username, profile, row);
      const { getArtistDeepAnalytics } = await import('../services/deepListeningAnalytics');
      const report = await getArtistDeepAnalytics(store, allTracks, days);
      res.json(report);
    } catch (err) {
      console.error('[artists/analytics]', err);
      res.status(500).json({ error: 'artist_analytics_failed' });
    }
  });

  // ── GET /api/artists/:username/albums ────────────────────────────────
  app.get('/api/artists/:username/albums', async (req, res) => {
    const rawUsername = String(req.params.username || '').trim();
    const row = await resolveUserRowByIdentifier(store, rawUsername);
    if (!row) return res.status(404).json({ error: 'not_found' });
    const username = row.username;
    const profile = row.profile as Record<string, unknown>;
    const allTracks = await mergeArtistTracks(username, profile, row);
    const albumMap = new Map<
      string,
      { album: string; albumEn: string; tracks: typeof allTracks; image: string | null }
    >();
    for (const t of allTracks) {
      const rec = t as Record<string, unknown>;
      const albumFa = String(rec.album || '').trim();
      const albumEn = String(rec.albumEn || '').trim();
      if (!albumFa && !albumEn) continue;
      const key = albumFa ? `fa:${albumFa.toLowerCase()}` : `en:${albumEn.toLowerCase()}`;
      if (!albumMap.has(key)) albumMap.set(key, { album: albumFa, albumEn, tracks: [], image: null });
      const entry = albumMap.get(key)!;
      if (!entry.album && albumFa) entry.album = albumFa;
      if (!entry.albumEn && albumEn) entry.albumEn = albumEn;
      entry.tracks.push(t);
      if (!entry.image && rec.hasCover && t.path) {
        entry.image = `/api/cover?file=${encodeURIComponent(String(t.path))}`;
      }
    }
    // Load manager-uploaded album cover overrides
    let albumMeta: Record<string, { coverUrl?: string; createdAt?: number }> = {};
    try {
      albumMeta = await store.loadAppDocument<Record<string, { coverUrl?: string; createdAt?: number }>>(`manager_album_meta_${username}`) ?? {};
    } catch { /* ignore */ }

    const albums = Array.from(albumMap.values()).map((data) => {
      const name = data.album || data.albumEn;
      const meta = albumMeta[name] || (data.albumEn ? albumMeta[data.albumEn] : undefined);
      return {
        name,
        album: data.album,
        albumEn: data.albumEn,
        coverUrl: meta?.coverUrl ?? data.image,
        trackCount: data.tracks.length,
        createdDate: meta?.createdAt ?? null,
      };
    });
    res.json({ albums });
  });

  // ── GET /api/albums/:albumName/tracks ────────────────────────────────
  app.get('/api/albums/:albumName/tracks', async (req, res) => {
    const albumName = decodeURIComponent(String(req.params.albumName || '')).trim();
    const albumNameLow = albumName.toLowerCase();
    const artistName = String(req.query.artistName || '').trim();
    const musicIndex = getMusicIndex();
    const tracks = musicIndex
      .filter((t) => {
        const album = String(t.album || '').trim();
        const albumEn = String(t.albumEn || '').trim();
        const matchesAlbum =
          (album && album.toLowerCase() === albumNameLow) ||
          (albumEn && albumEn.toLowerCase() === albumNameLow);
        if (!matchesAlbum) return false;
        if (artistName) {
          const a = String(t.artist || '').trim().toLowerCase();
          return a === artistName.toLowerCase();
        }
        return true;
      })
      .sort(compareByTrackOrder);
    const resolvedAlbumFa = String(tracks.find((t) => String(t.album || '').trim())?.album || '').trim();
    const resolvedAlbumEn = String(tracks.find((t) => String(t.albumEn || '').trim())?.albumEn || '').trim();
    const displayName = resolvedAlbumFa || resolvedAlbumEn || albumName;
    const trackCoverUrl = tracks.find((t) => t.hasCover && t.path)
      ? `/api/cover?file=${encodeURIComponent(String(tracks.find((t) => t.hasCover && t.path)!.path))}`
      : null;
    let managerCoverUrl: string | null = null;
    const resolvedArtist = artistName ? await resolveArtistUsername(store, artistName) : null;
    if (resolvedArtist) {
      try {
        const meta = await store.loadAppDocument<Record<string, { coverUrl?: string }>>(
          `manager_album_meta_${resolvedArtist}`,
        );
        managerCoverUrl =
          meta?.[displayName]?.coverUrl ??
          meta?.[albumName]?.coverUrl ??
          (resolvedAlbumEn ? meta?.[resolvedAlbumEn]?.coverUrl : undefined) ??
          null;
      } catch { /* ignore */ }
    }
    const coverUrl = managerCoverUrl ?? trackCoverUrl;
    res.json({
      album: {
        name: displayName,
        album: resolvedAlbumFa,
        albumEn: resolvedAlbumEn,
        coverUrl,
        artistName: tracks[0]?.artist ?? artistName,
        trackCount: tracks.length,
      },
      tracks,
    });
  });

  const serveBanner = async (req: import('express').Request, res: import('express').Response) => {
    const rawUsername = String(req.params.username || '').trim();
    const row = await resolveUserRowByIdentifier(store, rawUsername);
    const candidates = [row?.username, rawUsername].filter((x): x is string => Boolean(x));
    let full: string | null = null;
    for (const cand of candidates) {
      const safeName = path.basename(`${cand}.webp`);
      const p = path.join(artistBannerDir, safeName);
      if (p.startsWith(artistBannerDir) && fs.existsSync(p)) {
        full = p;
        break;
      }
    }
    if (!full) return res.status(404).end();
    applyImageCdnCacheHeaders(req, res, 'mutable');
    res.type('image/webp');
    res.sendFile(full);
  };
  app.get('/api/artist/banner/:username', serveBanner);
  // Legacy alias — old manager uploads returned /api/artist-banner/:username
  app.get('/api/artist-banner/:username', serveBanner);

  app.post(
    '/api/artist/profile/banner',
    authenticate,
    requireArtist,
    multer({
      storage: multer.diskStorage({
        destination: (_req, _file, cb) => cb(null, tempDir),
        filename: (_req, file, cb) => cb(null, `banner_${Date.now()}_${sanitizeFileName(file.originalname)}`),
      }),
      limits: { fileSize: 8 * 1024 * 1024 },
    }).single('banner'),
    async (req, res) => {
      const rawUsername = getRequestUser(req)?.username;
      if (!rawUsername) return res.status(401).json({ error: 'login_required' });
      const row = await resolveUserRowByIdentifier(store, rawUsername);
      if (!row) return res.status(404).json({ error: 'not_found' });
      const username = row.username;
      const file = req.file;
      if (!file) return res.status(400).json({ error: 'no_file' });
      try {
        const dest = path.join(artistBannerDir, `${path.basename(username)}.webp`);
        const bannerOpt = await optimizeBannerImage(file.path, 'profile_banner');
        await fs.promises.writeFile(dest, bannerOpt.buffer);
        fs.unlinkSync(file.path);
        const bannerUrl = `/api/artist/banner/${encodeURIComponent(username)}?v=${Date.now()}`;
        const profile = row.profile as Record<string, unknown>;
        const prev = getArtistProfile(profile);
        profile.artistProfile = { ...prev, bannerUrl };
        row.profile = profile;
        await store.saveUserRow(row);
        await upsertArtistIndexEntry(store, username, profile);
        res.json({ success: true, bannerUrl });
      } catch (err) {
        try {
          if (file?.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
        } catch {
          /* ignore */
        }
        console.error('[artist/banner]', err);
        res.status(500).json({ error: 'banner_upload_failed' });
      }
    },
  );

  app.patch('/api/artist/profile', authenticate, requireArtist, async (req, res) => {
    const rawUsername = getRequestUser(req)?.username;
    if (!rawUsername) return res.status(401).json({ error: 'login_required' });
    let row = await resolveUserRowByIdentifier(store, rawUsername);
    if (!row) return res.status(404).json({ error: 'not_found' });
    let username = row.username;

    if (req.body?.username !== undefined && String(req.body.username).trim() !== '') {
      const requested = String(req.body.username).trim();
      if (requested.toLowerCase() !== username.toLowerCase()) {
        const renamed = await renameUserAccount(store, username, requested, { storageDir });
        if (!('newUsername' in renamed)) {
          return res.status(renamed.status).json({ error: renamed.code, message: renamed.message });
        }
        row = renamed.row;
        username = renamed.newUsername;
        if (req.session.user) {
          req.session.user.username = username;
        }
      }
    }

    const profile = row.profile as Record<string, unknown>;
    const prev = getArtistProfile(profile);
    const next = {
      ...prev,
      ...(req.body?.stageName != null ? { stageName: String(req.body.stageName).trim() } : {}),
      ...(req.body?.headline != null ? { headline: String(req.body.headline).trim() } : {}),
      ...(req.body?.bio != null ? { bio: String(req.body.bio).trim() } : {}),
      ...(req.body?.bannerUrl != null ? { bannerUrl: String(req.body.bannerUrl).trim() || null } : {}),
    };
    profile.artistProfile = next;
    if (req.body?.bio != null) profile.bio = String(req.body.bio).trim();
    row.profile = profile;
    await store.saveUserRow(row);
    await upsertArtistIndexEntry(store, username, profile);
    res.json({ success: true, username: safePublicUsername(profile, username), artistProfile: next });
  });

  void rebuildArtistIndex(store).catch((err) => console.warn('[artist-index] rebuild failed', err));

  /** Artist music upload with genre (extends user upload destination). */
  app.post(
    '/api/artist/uploads/track',
    authenticate,
    requireArtist,
    multer({
      storage: multer.diskStorage({
        destination: (_req, _file, cb) => cb(null, tempDir),
        filename: (_req, file, cb) => cb(null, `audio_${Date.now()}_${sanitizeFileName(file.originalname)}`),
      }),
      limits: { fileSize: MAX_NAMAYEH_BYTES },
    }).single('file'),
    async (req, res) => {
      const rawUsername = getRequestUser(req)?.username;
      if (!rawUsername) return res.status(401).json({ error: 'login_required' });
      const row = await resolveUserRowByIdentifier(store, rawUsername);
      const username = row?.username || rawUsername;
      const file = req.file;
      if (!file) return res.status(400).json({ error: 'no_file' });

      try {
        const ext = path.extname(file.originalname).toLowerCase();
        if (!allowedAudioExts.includes(ext)) {
          fs.unlinkSync(file.path);
          return res.status(400).json({ error: 'invalid_format' });
        }

        const title = String(req.body?.title || '').trim();
        const album = String(req.body?.album || '').trim() || '???????';
        const genre = String(req.body?.genre || '').trim();
        if (!genre) {
          fs.unlinkSync(file.path);
          return res.status(400).json({ error: 'genre_required' });
        }
        const genres = [genre];

        const usersMusicsDir = path.join(storageDir, 'Playlists', usersMusicsDirName);
        fs.mkdirSync(usersMusicsDir, { recursive: true });

        const baseName = sanitizeFileName(path.basename(file.originalname, ext)) || 'track';
        const finalName = `${Date.now().toString(36)}_${username}_${baseName}${ext}`;
        const destPath = path.join(usersMusicsDir, finalName);
        fs.renameSync(file.path, destPath);

        const row = await store.getUserRow(username);
        const profile = (row?.profile || {}) as Record<string, unknown>;
        const metaArtist = publicStageName(profile, username);

        let metaTitle = title;
        let duration = 0;
        let hasCover = false;
        try {
          const m = await parseFile(destPath);
          if (!metaTitle) metaTitle = m.common.title || baseName;
          duration = m.format.duration || 0;
          hasCover = !!m.common.picture?.[0];
        } catch {
          if (!metaTitle) metaTitle = baseName;
        }

        const stats = fs.statSync(destPath);
        const relativePath = `Playlists/${usersMusicsDirName}/${finalName}`;
        const trackEntry: Record<string, unknown> = {
          name: finalName,
          path: relativePath,
          title: metaTitle,
          artist: metaArtist,
          album,
          duration,
          hasCover,
          genres,
          modified: stats.mtimeMs,
          size: stats.size,
          uploadedBy: username,
        };

        await syncArtistsForSingleTrack(store, trackEntry);
        const list = getMusicIndex();
        list.push(trackEntry);
        rebuildMusicIndexPathMap();

        if (row) {
          const playlists = Array.isArray(row.playlists) ? [...row.playlists] : [];
          ensureUploadedMusicsPlaylist(playlists, username);
          appendTrackToUploadedPlaylist(playlists, username, trackEntry);
          row.playlists = playlists;
          await store.saveUserRow(row);
        }

        deps.onArtistTrackPublished?.(username, trackEntry);

        res.json({ success: true, track: trackEntry });
      } catch (err) {
        console.error('[artist/uploads/track]', err);
        res.status(500).json({ error: 'upload_failed' });
      }
    },
  );
}