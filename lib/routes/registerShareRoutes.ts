import type { Express, Request, Response, NextFunction } from 'express';
import express from 'express';
import fs from 'fs';
import path from 'path';
import rateLimit from 'express-rate-limit';
import { trustedRateLimitKeyGenerator } from '../security/clientIp';
import { parseFile } from 'music-metadata';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { sendApiError, sendApiOk } from '../utils/http';
import { containInsideStorage } from '../utils/storagePath';
import { isAllowedPublicFile } from '../utils/publicMedia';
import { applyImageCdnCacheHeaders } from '../utils/cdnImageCache';
import { isMediaAssetId, isTrackId } from '../identity/trackIdentity';
import { buildTrackSeoSlug, matchTrackBySlugOrRef, safeSeoHandle } from '../../src/shared/seoSlug';
import { resolveSiteOrigin, loadSeoSettings } from '../services/seoService';
import {
  applyProtectedAudioHeaders,
  canMintStreamToken,
  capUnauthenticatedRangeEnd,
  createAudioStreamRateLimiter,
  createShareResolveRateLimiter,
  issuePlaybackCookie,
  signStreamToken,
  validateAudioStreamRequest,
} from '../utils/audioStreamGuard';
import { loadLyricsDoc } from '../services/lyricsStore';
import { findLyricsEntry } from '../../src/shared/lyricsPath';
import { parseLrcSyncedBody } from '../utils/lyricsSync';
import {
  buildCanonicalTargetKey,
  buildUniversalShareLinks,
  deterministicShareCodeForTrack,
  findShareByTargetKey,
  formatUniversalShareText,
  generateUniversalShareCode,
  isShareCodeFormat,
  loadUniversalShareMap,
  normalizeSharePlatform,
  saveUniversalShareMap,
  type UniversalShareKind,
  type UniversalShareRecord,
} from '../services/universalShare';

export type ResolvedSharePlaylistResult =
  | { status: 'not_found' | 'forbidden' }
  | {
      status: 'ok';
      scope: 'public' | 'album' | 'user';
      owner: string;
      playlistId: string;
      name: string;
      description?: string;
      curatorId?: string;
      cover?: string | null;
      isPublic: boolean;
      tracks: any[];
    };

export interface ShareRoutesDeps {
  store: MontiboxDataStore;
  storageDir: string;
  authenticate: (req: Request, res: Response, next: NextFunction) => void;
  getAuthUser?: (req: Request) => { username?: string; displayName?: string } | null;
  getMusicIndex: () => any[];
  reloadMusicIndexFromCacheIfStale: () => Promise<void>;
  lookupCatalogTrack: (key: unknown) => any | null;
  ensureTrackIdentity: (track: any) => Promise<any>;
  buildPublicTrackPayload: (matched: any) => Promise<Record<string, any>>;
  resolvePlaylistForShare: (params: {
    scope?: string;
    owner?: string;
    playlistId?: string;
    name?: string;
    viewerUsername?: string;
    isAdmin?: boolean;
    allowPrivateUnlisted?: boolean;
  }) => Promise<ResolvedSharePlaylistResult>;
  resolvePlaylistShortCode?: (code: string) => Promise<{ owner: string; id: string } | null>;
  resolveUserRowByIdentifier: (store: MontiboxDataStore, id: string) => Promise<any | null>;
  resolveArtistUsername: (store: MontiboxDataStore, name: string) => Promise<string | null>;
  safePublicUsername: (profile: Record<string, unknown>, fallback: string) => string;
  publicStageName: (profile: Record<string, unknown>, fallback: string) => string;
  isArtistUser: (profile: Record<string, unknown>) => boolean;
  isProfilePublic: (profile: Record<string, unknown>, username: string) => boolean;
  getArtistVerification: (profile: Record<string, unknown>) => unknown;
  loadNamayehCatalog: (store: MontiboxDataStore) => Promise<{ items: any[] }>;
  loadPlaylistShareMap: () => Promise<Record<string, import('../services/playlistShare').PlaylistShareRecord>>;
  savePlaylistShareMap: (map: Record<string, import('../services/playlistShare').PlaylistShareRecord>) => Promise<void>;
}

const streamAudioMime = (filePath: string): string => {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.m4a' || ext === '.mp4') return 'audio/mp4';
  if (ext === '.ogg') return 'audio/ogg';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.flac') return 'audio/flac';
  if (ext === '.aac') return 'audio/aac';
  if (ext === '.opus') return 'audio/opus';
  return 'application/octet-stream';
};

const serveRangeAudioStream = (
  req: Request,
  res: Response,
  fullPath: string,
  opts?: { isAuthenticated?: boolean },
): void => {
  const stat = fs.statSync(fullPath);
  const fileSize = stat.size;
  const contentType = streamAudioMime(fullPath);
  const range = req.headers.range;
  const isAuthenticated = Boolean(opts?.isAuthenticated);
  res.setHeader('Accept-Ranges', 'bytes');
  applyProtectedAudioHeaders(res);

  const pipeWithGuard = (stream: fs.ReadStream) => {
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.destroy();
    });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  };

  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!m || (!m[1] && !m[2]) || fileSize === 0) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`);
      res.end();
      return;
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
      res.end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
    res.setHeader('Content-Length', end - start + 1);
    res.setHeader('Content-Type', contentType);
    pipeWithGuard(fs.createReadStream(fullPath, { start, end, highWaterMark: 64 * 1024 }));
    return;
  }

  res.setHeader('Content-Length', fileSize);
  res.setHeader('Content-Type', contentType);
  pipeWithGuard(fs.createReadStream(fullPath, { highWaterMark: 64 * 1024 }));
};

function strField(val: unknown, maxLen = 500): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

const STORY_STYLE_PRESETS = [
  { id: 'cover' as const, label: 'کارت کاور' },
  { id: 'quote' as const, label: 'کارت شعر' },
];

function sanitizeCustomLyricLines(raw: unknown, maxLines = 4): string[] {
  const cleanLine = (s: unknown) =>
    String(s ?? '')
      .normalize('NFC')
      .replace(/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/g, '')
      .replace(/[\u0000-\u001F\u007F<>]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 96);

  if (Array.isArray(raw)) {
    const out: string[] = [];
    for (const item of raw) {
      const cleaned = cleanLine(item);
      if (cleaned) out.push(cleaned);
      if (out.length >= maxLines) break;
    }
    return out;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const parts = raw
      .slice(0, 320)
      .split(/\r?\n|\s*\|\s*/)
      .map(cleanLine)
      .filter(Boolean);
    return parts.slice(0, maxLines);
  }
  return [];
}

export function registerShareRoutes(app: Express, deps: ShareRoutesDeps): void {
  const {
    store,
    storageDir,
    authenticate,
    getAuthUser,
    getMusicIndex,
    reloadMusicIndexFromCacheIfStale,
    lookupCatalogTrack,
    ensureTrackIdentity,
    buildPublicTrackPayload,
    resolvePlaylistForShare,
    resolvePlaylistShortCode,
    resolveUserRowByIdentifier,
    resolveArtistUsername,
    safePublicUsername,
    publicStageName,
    isArtistUser,
    isProfilePublic,
    getArtistVerification,
    loadNamayehCatalog,
    loadPlaylistShareMap,
    savePlaylistShareMap,
  } = deps;

  const SYSTEM_PLAYLIST_OWNERS = new Set([
    'public',
    'montify',
    'khime-system',
    'public-album',
    'khime-daily',
    'montify-daily',
    'khime',
  ]);

  const shareStreamLimiter = createAudioStreamRateLimiter();
  const shareResolveLimiter = createShareResolveRateLimiter();

  const isReqAuthed = (req: Request): boolean => {
    const authUser = getAuthUser ? getAuthUser(req) : req.session?.user;
    return Boolean(authUser?.username || req.session?.adminRole);
  };

  const buildSignedStreamUrl = (req: Request, origin: string, safeRef: string): string | undefined => {
    if (!safeRef) return undefined;
    if (!canMintStreamToken(req, isReqAuthed(req))) return undefined;
    const tok = signStreamToken(safeRef, undefined, req);
    return `${origin}/api/share/stream/${encodeURIComponent(safeRef)}?st=${encodeURIComponent(tok)}`;
  };

  const sanitizeTrackForShare = (req: Request, rawTrack: any) => {
    if (!rawTrack || typeof rawTrack !== 'object') return rawTrack;
    if (canMintStreamToken(req, isReqAuthed(req))) return rawTrack;
    const { path: _omitPath, streamUrl: _omitStream, ...safe } = rawTrack as Record<string, unknown>;
    return safe;
  };

  const enrichTracksForShare = (req: Request, tracks: any[], origin: string) =>
    (Array.isArray(tracks) ? tracks : []).map((t) => {
      const tid = isTrackId(t?.trackId) ? String(t.trackId) : undefined;
      const slug = t?.slug || buildTrackSeoSlug(t);
      const safeRef = tid || slug;
      const signedStream = safeRef ? buildSignedStreamUrl(req, origin, safeRef) : undefined;
      const cleanTrack = sanitizeTrackForShare(req, t);
      return {
        ...cleanTrack,
        ...(tid ? { trackId: tid } : {}),
        slug,
        ...(safeRef
          ? {
              ...(signedStream ? { streamUrl: signedStream } : {}),
              coverUrl: t?.hasCover ? `${origin}/api/share/cover/${encodeURIComponent(safeRef)}` : null,
            }
          : {}),
      };
    });

  const formatAbsoluteCover = (rawCover: string | null | undefined, origin: string): string | null => {
    const c = String(rawCover || '').trim();
    if (!c) return null;
    return c.startsWith('http://') || c.startsWith('https://') ? c : `${origin.replace(/\/+$/, '')}${c.startsWith('/') ? '' : '/'}${c}`;
  };

  const shareCreateLimiter = rateLimit({
    windowMs: 60_000,
    max: 60,
    keyGenerator: trustedRateLimitKeyGenerator,
    validate: { keyGeneratorIpFallback: false },
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: {
        code: 'rate_limited',
        message: 'تعداد درخواست‌های اشتراک‌گذاری بیش از حد مجاز است. کمی صبر کنید.',
      },
    },
  });

  const normalizeRefForMatch = (raw: string): string =>
    String(raw || '')
      .normalize('NFC')
      .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')
      .trim();

  /** Resolve a track from trackId, mediaAssetId, shareCode, SEO slug, or path. */
  const resolveTrackByAnyRef = async (
    rawRef: string,
    opts?: { allowRawPath?: boolean },
  ): Promise<{ track: any; shareRecord: UniversalShareRecord | null } | null> => {
    let clean = strField(rawRef, 600);
    if (!clean) return null;
    try {
      clean = decodeURIComponent(clean);
    } catch {
      /* keep raw */
    }
    const cleanBidi = normalizeRefForMatch(clean);

    await reloadMusicIndexFromCacheIfStale();
    let shareRecord: UniversalShareRecord | null = null;

    if (isShareCodeFormat(clean)) {
      const map = await loadUniversalShareMap(store);
      const hit = map[clean.toUpperCase()];
      if (hit && hit.kind === 'track') {
        shareRecord = hit;
        const candidate = hit.trackId || hit.trackPath || hit.slug || '';
        const byCodeTrack = lookupCatalogTrack(candidate) || matchTrackBySlugOrRef(getMusicIndex(), candidate, { allowRawPath: true });
        if (byCodeTrack) return { track: byCodeTrack, shareRecord };
      }
    }

    const index = getMusicIndex();
    let direct =
      lookupCatalogTrack(clean) ||
      lookupCatalogTrack(cleanBidi) ||
      matchTrackBySlugOrRef(index, clean, opts) ||
      (cleanBidi !== clean ? matchTrackBySlugOrRef(index, cleanBidi, opts) : null);

    // Tolerant catalog path fallback (handles Unicode bidi isolates / NFC differences / basename matches)
    if (!direct && opts?.allowRawPath && (cleanBidi.includes('/') || /\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i.test(cleanBidi))) {
      const targetLower = cleanBidi.toLowerCase();
      const targetBase = path.posix.basename(targetLower);
      direct =
        index.find((t) => normalizeRefForMatch(String(t?.path || '')).toLowerCase() === targetLower) ||
        index.find((t) => path.posix.basename(normalizeRefForMatch(String(t?.path || '')).toLowerCase()) === targetBase) ||
        null;
    }

    if (!direct) return null;

    // Look up existing shareRecord for this track if one exists
    const tid = isTrackId(direct.trackId) ? direct.trackId : '';
    const map = await loadUniversalShareMap(store);
    const key = buildCanonicalTargetKey({ kind: 'track', trackId: tid, trackPath: direct.path });
    shareRecord = findShareByTargetKey(map, key);
    if (!shareRecord && direct.path) {
      shareRecord = findShareByTargetKey(map, buildCanonicalTargetKey({ kind: 'track', trackPath: direct.path }));
    }

    return { track: direct, shareRecord };
  };

  /** Ensure a share record exists for a resolved catalog track (mint on demand if missing). */
  const buildTrackShareBundle = async (
    req: Request,
    track: any,
    existingRecord?: UniversalShareRecord | null,
    autoplay = false,
  ) => {
    const hydratedTrack = await ensureTrackIdentity(track);
    const trackId = isTrackId(hydratedTrack?.trackId) ? String(hydratedTrack.trackId) : undefined;
    const mediaAssetId = isMediaAssetId(hydratedTrack?.mediaAssetId) ? String(hydratedTrack.mediaAssetId) : undefined;
    const slug = buildTrackSeoSlug(hydratedTrack);

    const settings = await loadSeoSettings(store).catch(() => null);
    const origin = resolveSiteOrigin(req, settings);
    const siteName = settings?.siteName || 'خیمه';

    let record: UniversalShareRecord | null = existingRecord || null;
    if (!record) {
      const map = await loadUniversalShareMap(store);
      const targetKey = buildCanonicalTargetKey({ kind: 'track', trackId, trackPath: hydratedTrack.path });
      record = findShareByTargetKey(map, targetKey);
      if (!record && hydratedTrack.path) {
        record = findShareByTargetKey(map, buildCanonicalTargetKey({ kind: 'track', trackPath: hydratedTrack.path }));
      }
      if (!record) {
        let code = deterministicShareCodeForTrack(trackId || hydratedTrack.path);
        while (map[code] && map[code].targetKey !== targetKey) code = generateUniversalShareCode();
        record = {
          code,
          targetKey,
          kind: 'track',
          trackId,
          mediaAssetId,
          trackPath: String(hydratedTrack.path || ''),
          slug,
          title: String(hydratedTrack.title || hydratedTrack.name || 'نوا'),
          subtitle: String(hydratedTrack.artist || ''),
          hasCover: Boolean(hydratedTrack.hasCover),
          duration: typeof hydratedTrack.duration === 'number' ? hydratedTrack.duration : undefined,
          createdAt: Date.now(),
          sourcePlatform: 'api',
          clicks: 0,
        };
        map[code] = record;
        await saveUniversalShareMap(store, map);
      }
    }

    const links = buildUniversalShareLinks({ origin, record, autoplay });
    const shareText = formatUniversalShareText(record, links.shareUrl, siteName);
    return { hydratedTrack, trackId, mediaAssetId, slug, record, links, shareText, origin };
  };

  // (.well-known/assetlinks.json & .well-known/apple-app-site-association
  //  are mounted at the very top of server.ts before middleware for <1ms 200 OK delivery)

  // =========================================================================
  // 2. GET /api/share & POST /api/share — Universal Cross-Platform Share Link Generator
  //    Supports: track (via trackId / ref / slug / path), playlist, album,
  //    artist, namayeh. Never exposes raw .mp3 paths in generated links.
  //    Supports BOTH POST (JSON body) and GET (query params) so restrictive CDNs
  //    never block sharing with 400 Http_Method.
  // =========================================================================
  const handleUniversalShareCreate = async (req: Request, res: Response, rawInput: Record<string, unknown>) => {
    try {
      const body = rawInput;
      const rawKind = strField(body.kind, 32).toLowerCase();
      const rawTrackId = strField(body.trackId, 128);
      const rawRef = strField(body.ref, 600);
      const rawPath = strField(body.path, 600);
      const rawSlug = strField(body.slug, 200);
      const rawOwner = strField(body.owner, 128);
      const rawPlaylistId = strField(body.id || body.playlistId, 200);
      const rawPlaylistName = strField(body.name || body.playlistName, 200);
      const rawScope = strField(body.scope, 32).toLowerCase();
      const rawAlbum = strField(body.album || body.albumName, 200);
      const rawArtist = strField(body.username || body.artist, 200);
      const rawNamayehId = strField(body.namayehId || body.videoId, 128);
      const autoplay = body.autoplay === true || body.autoplay === '1';

      const platformHeader = req.get('X-Khime-Client');
      const sourcePlatform = normalizeSharePlatform(body.platform || platformHeader);

      // Infer kind if omitted
      let kind: UniversalShareKind = 'track';
      if (rawKind === 'track' || rawKind === 'playlist' || rawKind === 'album' || rawKind === 'artist' || rawKind === 'namayeh') {
        kind = rawKind;
      } else if (rawNamayehId) {
        kind = 'namayeh';
      } else if (rawArtist && !rawTrackId && !rawPath && !rawSlug) {
        kind = 'artist';
      } else if (rawAlbum && !rawTrackId && !rawPath && !rawSlug) {
        kind = 'album';
      } else if ((rawPlaylistId || rawPlaylistName || rawOwner) && !rawTrackId && !rawPath && !rawSlug) {
        kind = 'playlist';
      }

      const settings = await loadSeoSettings(store).catch(() => null);
      const origin = resolveSiteOrigin(req, settings);
      const siteName = settings?.siteName || 'خیمه';
      const authUser = getAuthUser ? getAuthUser(req) : req.session?.user;
      const actor = authUser?.username || req.session?.user?.username || undefined;
      const isAdmin = Boolean(req.session?.adminRole);

      const map = await loadUniversalShareMap(store);
      let record: UniversalShareRecord | null = null;

      if (kind === 'track') {
        const candidate = rawTrackId || rawRef || rawSlug || rawPath;
        if (!candidate) {
          return sendApiError(res, 400, 'bad_request', 'شناسه نوا (trackId یا ref) الزامی است.');
        }
        await reloadMusicIndexFromCacheIfStale();
        const found = lookupCatalogTrack(candidate) || matchTrackBySlugOrRef(getMusicIndex(), candidate);
        if (!found) {
          return sendApiError(res, 404, 'not_found', 'نوای مورد نظر یافت نشد.');
        }
        const hydrated = await ensureTrackIdentity(found);
        const trackId = isTrackId(hydrated?.trackId) ? String(hydrated.trackId) : undefined;
        const mediaAssetId = isMediaAssetId(hydrated?.mediaAssetId) ? String(hydrated.mediaAssetId) : undefined;
        const slug = buildTrackSeoSlug(hydrated);
        const targetKey = buildCanonicalTargetKey({ kind: 'track', trackId, trackPath: hydrated.path });

        record =
          findShareByTargetKey(map, targetKey) ||
          (hydrated.path
            ? findShareByTargetKey(map, buildCanonicalTargetKey({ kind: 'track', trackPath: hydrated.path }))
            : null);

        if (record) {
          let dirty = false;
          if (trackId && record.trackId !== trackId) {
            record.trackId = trackId;
            record.targetKey = targetKey;
            dirty = true;
          }
          if (mediaAssetId && record.mediaAssetId !== mediaAssetId) {
            record.mediaAssetId = mediaAssetId;
            dirty = true;
          }
          if (slug && record.slug !== slug) {
            record.slug = slug;
            dirty = true;
          }
          if (dirty) await saveUniversalShareMap(store, map);
        } else {
          let code = deterministicShareCodeForTrack(trackId || hydrated.path);
          while (map[code] && map[code].targetKey !== targetKey) code = generateUniversalShareCode();
          record = {
            code,
            targetKey,
            kind: 'track',
            trackId,
            mediaAssetId,
            trackPath: String(hydrated.path || ''),
            slug,
            title: String(hydrated.title || hydrated.name || 'نوا'),
            subtitle: String(hydrated.artist || ''),
            hasCover: Boolean(hydrated.hasCover),
            duration: typeof hydrated.duration === 'number' ? hydrated.duration : undefined,
            createdAt: Date.now(),
            createdBy: actor,
            sourcePlatform,
            clicks: 0,
          };
          map[code] = record;
          await saveUniversalShareMap(store, map);
        }
      } else if (kind === 'playlist') {
        const pidInput = rawPlaylistId || rawPlaylistName || rawRef;
        if (!pidInput) {
          return sendApiError(res, 400, 'bad_request', 'شناسه یا نام پلی‌لیست الزامی است.');
        }
        const ownerInput = rawOwner || (rawScope === 'album' ? 'public-album' : 'public');
        let inferredScope: 'public' | 'album' | 'user' = 'public';
        if (rawScope === 'album' || ownerInput === 'public-album' || pidInput.startsWith('Albums/')) {
          inferredScope = 'album';
        } else if (rawScope === 'user' || (ownerInput && !SYSTEM_PLAYLIST_OWNERS.has(ownerInput) && !pidInput.startsWith('Playlists/') && !pidInput.startsWith('daily:'))) {
          inferredScope = 'user';
        }

        const resolvedPl = await resolvePlaylistForShare({
          scope: inferredScope,
          owner: ownerInput,
          playlistId: pidInput,
          name: rawPlaylistName || pidInput,
          viewerUsername: actor,
          isAdmin,
        });

        if (resolvedPl.status !== 'ok') {
          if (resolvedPl.status === 'forbidden') {
            return sendApiError(res, 403, 'forbidden', 'این پلی‌لیست خصوصی است و فقط مالک آن می‌تواند لینک اشتراک بسازد.');
          }
          return sendApiError(res, 404, 'not_found', 'پلی‌لیست مورد نظر یافت نشد.');
        }

        const okPl = resolvedPl as Extract<ResolvedSharePlaylistResult, { status: 'ok' }>;
        const targetKey = buildCanonicalTargetKey({
          kind: 'playlist',
          playlistScope: okPl.scope,
          playlistOwner: okPl.owner,
          playlistId: okPl.playlistId,
        });
        record = findShareByTargetKey(map, targetKey);
        if (record) {
          let dirty = false;
          if (record.title !== okPl.name || record.playlistName !== okPl.name) {
            record.title = okPl.name;
            record.playlistName = okPl.name;
            dirty = true;
          }
          if (okPl.cover && record.coverUrl !== okPl.cover) {
            record.coverUrl = okPl.cover;
            dirty = true;
          }
          if (okPl.curatorId && record.curatorId !== okPl.curatorId) {
            record.curatorId = okPl.curatorId;
            dirty = true;
          }
          if (record.trackCount !== okPl.tracks.length) {
            record.trackCount = okPl.tracks.length;
            dirty = true;
          }
          if (dirty) await saveUniversalShareMap(store, map);
        } else {
          let code = generateUniversalShareCode();
          while (map[code]) code = generateUniversalShareCode();
          record = {
            code,
            targetKey,
            kind: 'playlist',
            playlistOwner: okPl.owner,
            playlistId: okPl.playlistId,
            playlistScope: okPl.scope,
            playlistName: okPl.name,
            curatorId: okPl.curatorId,
            coverUrl: okPl.cover || undefined,
            trackCount: okPl.tracks.length,
            title: okPl.name,
            subtitle: okPl.scope === 'album' ? 'آلبوم' : 'پلی‌لیست',
            createdAt: Date.now(),
            createdBy: actor,
            sourcePlatform,
            clicks: 0,
          };
          map[code] = record;
          await saveUniversalShareMap(store, map);
        }
      } else if (kind === 'album') {
        const albumName = rawAlbum || rawPlaylistName || rawRef;
        if (!albumName) {
          return sendApiError(res, 400, 'bad_request', 'نام آلبوم الزامی است.');
        }
        const resolvedAlb = await resolvePlaylistForShare({
          scope: 'album',
          owner: 'public-album',
          playlistId: albumName,
          name: albumName,
        });
        const cleanName = resolvedAlb.status === 'ok' ? resolvedAlb.name : albumName;
        const cover = resolvedAlb.status === 'ok' ? resolvedAlb.cover || undefined : undefined;
        const trackCount = resolvedAlb.status === 'ok' ? resolvedAlb.tracks.length : undefined;

        const targetKey = buildCanonicalTargetKey({ kind: 'album', albumName: cleanName });
        record = findShareByTargetKey(map, targetKey);
        if (!record) {
          let code = generateUniversalShareCode();
          while (map[code]) code = generateUniversalShareCode();
          record = {
            code,
            targetKey,
            kind: 'album',
            albumName: cleanName,
            coverUrl: cover,
            trackCount,
            title: cleanName,
            subtitle: 'آلبوم',
            createdAt: Date.now(),
            createdBy: actor,
            sourcePlatform,
            clicks: 0,
          };
          map[code] = record;
          await saveUniversalShareMap(store, map);
        }
      } else if (kind === 'artist') {
        const artistRef = rawArtist || rawRef;
        if (!artistRef) {
          return sendApiError(res, 400, 'bad_request', 'شناسه مداح/هنرمند الزامی است.');
        }
        let handle = artistRef;
        let displayName = artistRef;
        const row = await resolveUserRowByIdentifier(store, artistRef).catch(() => null);
        if (row) {
          const prof = (row.profile || {}) as Record<string, unknown>;
          handle = safeSeoHandle(safePublicUsername(prof, row.username)) || row.username;
          displayName = publicStageName(prof, handle);
        } else {
          const byName = await resolveArtistUsername(store, artistRef).catch(() => null);
          if (byName) {
            const r2 = await resolveUserRowByIdentifier(store, byName).catch(() => null);
            const prof = (r2?.profile || {}) as Record<string, unknown>;
            handle = safeSeoHandle(safePublicUsername(prof, r2?.username || byName)) || byName;
            displayName = r2 ? publicStageName(prof, handle) : artistRef;
          }
        }
        const targetKey = buildCanonicalTargetKey({ kind: 'artist', artistUsername: handle });
        record = findShareByTargetKey(map, targetKey);
        if (!record) {
          let code = generateUniversalShareCode();
          while (map[code]) code = generateUniversalShareCode();
          record = {
            code,
            targetKey,
            kind: 'artist',
            artistUsername: handle,
            title: displayName,
            subtitle: 'صفحه مداح',
            createdAt: Date.now(),
            createdBy: actor,
            sourcePlatform,
            clicks: 0,
          };
          map[code] = record;
          await saveUniversalShareMap(store, map);
        }
      } else if (kind === 'namayeh') {
        const nid = rawNamayehId || rawRef;
        if (!nid) {
          return sendApiError(res, 400, 'bad_request', 'شناسه نمایه الزامی است.');
        }
        const catalog = await loadNamayehCatalog(store).catch(() => ({ items: [] as any[] }));
        const item = (catalog.items || []).find((v: any) => String(v?.id || '') === nid);
        if (!item || (item.status && item.status !== 'published' && !req.session?.adminRole)) {
          return sendApiError(res, 404, 'not_found', 'نمایه مورد نظر یافت نشد.');
        }
        const targetKey = buildCanonicalTargetKey({ kind: 'namayeh', namayehId: String(item.id) });
        record = findShareByTargetKey(map, targetKey);
        if (!record) {
          let code = generateUniversalShareCode();
          while (map[code]) code = generateUniversalShareCode();
          record = {
            code,
            targetKey,
            kind: 'namayeh',
            namayehId: String(item.id),
            title: String(item.title || 'نمایه'),
            subtitle: String(item.artistName || item.artistUsername || ''),
            createdAt: Date.now(),
            createdBy: actor,
            sourcePlatform,
            clicks: 0,
          };
          map[code] = record;
          await saveUniversalShareMap(store, map);
        }
      }

      if (!record) {
        return sendApiError(res, 400, 'bad_request', 'امکان ساخت لینک اشتراک‌گذاری با این مشخصات وجود ندارد.');
      }

      const links = buildUniversalShareLinks({ origin, record, autoplay });
      const shareText = formatUniversalShareText(record, links.shareUrl, siteName);

      res.setHeader('Cache-Control', 'no-store');
      return sendApiOk(res, {
        success: true,
        code: record.code,
        shareCode: record.code,
        kind: record.kind,
        ...(record.trackId ? { trackId: record.trackId } : {}),
        ...(record.mediaAssetId ? { mediaAssetId: record.mediaAssetId } : {}),
        ...(record.slug ? { slug: record.slug } : {}),
        ...links,
        shareText,
        preview: {
          title: record.title || '',
          subtitle: record.subtitle || '',
          ...(record.duration !== undefined ? { duration: record.duration } : {}),
          ...(record.hasCover !== undefined ? { hasCover: record.hasCover } : {}),
          ...(links.coverUrl ? { coverUrl: links.coverUrl } : {}),
          ogImageUrl: links.ogImageUrl,
          storyCardUrl: links.storyCardUrl,
          storyCardSquareUrl: links.storyCardSquareUrl,
          storyCardLandscapeUrl: links.storyCardLandscapeUrl,
          qrCodeUrl: links.qrCodeUrl,
        },
      });
    } catch (err) {
      console.error('[share create]', err);
      return sendApiError(res, 500, 'internal', 'خطایی در ایجاد لینک اشتراک‌گذاری رخ داد.');
    }
  };

  app.post('/api/share', shareCreateLimiter, async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    return handleUniversalShareCreate(req, res, body);
  });

  app.get('/api/share', shareCreateLimiter, async (req, res) => {
    const queryPayload = (req.query && typeof req.query === 'object' ? req.query : {}) as Record<string, unknown>;
    return handleUniversalShareCreate(req, res, queryPayload);
  });

  // =========================================================================
  // 3. GET /api/share/stream/:ref — Protected Audio Streaming
  //    Blocks bots, scrapers, direct downloads, and cross-site hotlinking.
  // =========================================================================
  app.get('/api/share/stream/:ref', shareStreamLimiter, async (req, res) => {
    try {
      const ref = strField(req.params.ref, 600);
      if (!ref) return sendApiError(res, 400, 'bad_request', 'Track reference required');

      const isAuthed = isReqAuthed(req);
      const guard = validateAudioStreamRequest(req, {
        ref,
        isAuthenticated: isAuthed,
        strictShare: true,
      });
      if (!guard.allowed) {
        return res.status(guard.status).send(guard.status === 429 ? 'Too Many Requests' : 'Forbidden');
      }

      const resolved = await resolveTrackByAnyRef(ref);
      if (!resolved?.track?.path) {
        return sendApiError(res, 404, 'not_found', 'Track not found');
      }

      const relPath = String(resolved.track.path);
      const fullPath = containInsideStorage(storageDir, relPath);
      if (!fullPath || !isAllowedPublicFile(relPath, fullPath, ['audio'])) {
        return sendApiError(res, 404, 'not_found', 'File not found');
      }
      if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        return sendApiError(res, 404, 'not_found', 'File not found');
      }
      serveRangeAudioStream(req, res, fullPath, { isAuthenticated: isAuthed });
    } catch (err) {
      console.error('[GET /api/share/stream/:ref]', err);
      if (!res.headersSent) {
        sendApiError(res, 500, 'internal', 'Stream error');
      }
    }
  });

  // =========================================================================
  // 4. GET /api/share/cover/:ref — Safe Track Cover Art by trackId / shareCode / slug
  // =========================================================================
  app.get('/api/share/cover/:ref', async (req, res) => {
    try {
      const ref = strField(req.params.ref, 600);
      if (!ref) return res.status(400).send('Missing ref');

      const resolved = await resolveTrackByAnyRef(ref);
      if (!resolved?.track?.path) {
        res.setHeader('Cache-Control', 'public, max-age=300');
        return res.status(404).send();
      }

      const relPath = String(resolved.track.path);
      const fullPath = containInsideStorage(storageDir, relPath);
      if (!fullPath || !isAllowedPublicFile(relPath, fullPath, ['image', 'audio']) || !fs.existsSync(fullPath)) {
        res.setHeader('Cache-Control', 'public, max-age=3600');
        return res.status(404).send();
      }

      const ext = path.extname(fullPath).toLowerCase();
      if (['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.svg'].includes(ext)) {
        applyImageCdnCacheHeaders(req, res, 'mutable');
        return res.sendFile(fullPath);
      }

      const sidecarDir = path.dirname(fullPath);
      const sidecarBase = path.basename(fullPath, path.extname(fullPath));
      for (const sidecarExt of ['.cover.webp', '.cover.jpg', '.cover.png']) {
        const sp = path.join(sidecarDir, `${sidecarBase}${sidecarExt}`);
        if (fs.existsSync(sp)) {
          applyImageCdnCacheHeaders(req, res, 'mutable');
          return res.sendFile(sp);
        }
      }

      try {
        const metadata = await parseFile(fullPath);
        const picture = metadata.common.picture?.[0];
        if (picture) {
          res.set('Content-Type', picture.format?.includes('/') ? picture.format : `image/${picture.format || 'jpeg'}`);
          res.set('Cache-Control', 'public, max-age=60, must-revalidate');
          return res.send(Buffer.from(picture.data));
        }
      } catch {
        // ignore parse errors, check folder covers below
      }

      for (const cf of ['cover.jpg', 'cover.png', 'folder.jpg', 'folder.png', 'album.jpg', 'album.png']) {
        const cp = path.join(sidecarDir, cf);
        if (fs.existsSync(cp)) {
          res.set('Cache-Control', 'public, max-age=60, must-revalidate');
          return res.sendFile(cp);
        }
      }

      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.status(404).send();
    } catch {
      return res.status(404).send();
    }
  });

  // =========================================================================
  // 4b. Shared Visual Asset Resolver for OG Showcase, Story Cards & Khime QR
  // =========================================================================
  const extractCoverFromTrackPathSafe = async (
    relTrackPath: string,
  ): Promise<{ coverFullPath: string | null; coverBuffer: Buffer | null }> => {
    let coverFullPath: string | null = null;
    let coverBuffer: Buffer | null = null;
    const fullPath = containInsideStorage(storageDir, relTrackPath);
    if (!fullPath || !fs.existsSync(fullPath)) return { coverFullPath, coverBuffer };
    const ext = path.extname(fullPath).toLowerCase();
    if (['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif'].includes(ext)) {
      return { coverFullPath: fullPath, coverBuffer: null };
    }
    const dir = path.dirname(fullPath);
    const base = path.basename(fullPath, ext);
    for (const se of ['.cover.webp', '.cover.jpg', '.cover.png']) {
      const candidate = path.join(dir, `${base}${se}`);
      if (fs.existsSync(candidate)) {
        return { coverFullPath: candidate, coverBuffer: null };
      }
    }
    try {
      const metadata = await parseFile(fullPath);
      const picture = metadata.common.picture?.[0];
      if (picture && picture.data && picture.data.length > 0) {
        coverBuffer = Buffer.from(picture.data);
        return { coverFullPath: null, coverBuffer };
      }
    } catch {
      /* ignore parse errors */
    }
    for (const cf of ['cover.jpg', 'cover.png', 'cover.webp', 'folder.jpg', 'folder.png', 'album.jpg', 'album.png']) {
      const candidate = path.join(dir, cf);
      if (fs.existsSync(candidate)) {
        coverFullPath = candidate;
        return { coverFullPath, coverBuffer: null };
      }
    }
    return { coverFullPath: null, coverBuffer: null };
  };

  const resolveCoverFromApiPath = async (rawCoverUrl: string | undefined): Promise<{ coverFullPath: string | null; coverBuffer: Buffer | null }> => {
    const raw = String(rawCoverUrl || '').trim();
    if (!raw) return { coverFullPath: null, coverBuffer: null };
    if (raw.includes('file=')) {
      try {
        const u = new URL(raw, 'http://local');
        const fp = containInsideStorage(storageDir, u.searchParams.get('file') || '');
        if (fp && fs.existsSync(fp)) {
          return { coverFullPath: fp, coverBuffer: null };
        }
      } catch {
        /* ignore */
      }
    }
    return { coverFullPath: null, coverBuffer: null };
  };

  type ShareCoupletItem = {
    index: number;
    lines: string[];
    text: string;
    time?: number;
    timeMs?: number;
  };

  const extractLyricCouplets = async (
    trackPath: string,
    trackId?: string,
  ): Promise<{ couplets: string[][]; coupletItems: ShareCoupletItem[]; isSynced: boolean }> => {
    try {
      const doc = await loadLyricsDoc(store);
      const found =
        findLyricsEntry(doc, trackPath).entry ||
        (trackId ? findLyricsEntry(doc, trackId).entry : null);
      if (!found) return { couplets: [], coupletItems: [], isSynced: false };

      const storedSynced =
        Array.isArray(found.syncedLines) && found.syncedLines.length > 0
          ? found.syncedLines
          : parseLrcSyncedBody(String(found.rawLrc || found.text || ''));
      const validSynced = storedSynced.filter(
        (l) => l && Number.isFinite(Number(l.time)) && typeof l.text === 'string' && l.text.trim().length > 3 && l.text.trim().length < 96,
      );

      if (validSynced.length > 0) {
        const couplets: string[][] = [];
        const coupletItems: ShareCoupletItem[] = [];
        for (let i = 0; i < validSynced.length; i += 2) {
          const first = validSynced[i];
          const second = validSynced[i + 1];
          const lines = second ? [first.text.trim(), second.text.trim()] : [first.text.trim()];
          const sec = Number(Number(first.time).toFixed(3));
          const idx = coupletItems.length;
          couplets.push(lines);
          coupletItems.push({
            index: idx,
            lines,
            text: lines.join('\n'),
            time: sec,
            timeMs: Math.round(sec * 1000),
          });
          if (coupletItems.length >= 16) break;
        }
        return { couplets, coupletItems, isSynced: true };
      }

      const rawText = String(found.text || '').trim();
      if (!rawText) return { couplets: [], coupletItems: [], isSynced: false };
      const lines = rawText
        .split(/\r?\n/)
        .map((l) => l.replace(/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/g, '').trim())
        .filter((l) => l.length > 3 && l.length < 96);
      const couplets: string[][] = [];
      const coupletItems: ShareCoupletItem[] = [];
      for (let i = 0; i < lines.length; i += 2) {
        const pair = lines[i + 1] ? [lines[i], lines[i + 1]] : [lines[i]];
        const idx = coupletItems.length;
        couplets.push(pair);
        coupletItems.push({
          index: idx,
          lines: pair,
          text: pair.join('\n'),
        });
        if (coupletItems.length >= 16) break;
      }
      return { couplets, coupletItems, isSynced: false };
    } catch {
      return { couplets: [], coupletItems: [], isSynced: false };
    }
  };

  const resolveVisualShareEntity = async (
    req: Request,
    rawParam: string,
    includeLyric = false,
    coupletIndex = 0,
    customLyricLines: string[] = [],
  ): Promise<{
    matched: boolean;
    cacheKey: string;
    kind: UniversalShareKind;
    title: string;
    subtitle: string;
    shareUrl: string;
    siteName: string;
    coverFullPath: string | null;
    coverBuffer: Buffer | null;
    lyricLines: string[];
    couplets: string[][];
    coupletItems: ShareCoupletItem[];
    isSynced: boolean;
    selectedCoupletIndex: number;
  }> => {
    const settings = await loadSeoSettings(store).catch(() => null);
    const origin = resolveSiteOrigin(req, settings);
    const siteName = settings?.siteName || 'خیمه';
    let cacheKey = `vis:${rawParam}`;
    let kind: UniversalShareKind = 'track';
    let title = siteName;
    let subtitle = `شنیدن در ${siteName}`;
    let shareUrl = `${origin}/`;
    let coverFullPath: string | null = null;
    let coverBuffer: Buffer | null = null;
    let lyricLines: string[] = [];
    let couplets: string[][] = [];
    let coupletItems: ShareCoupletItem[] = [];
    let isSynced = false;
    let selectedCoupletIndex = 0;
    const safeCoupletIdx = Number.isFinite(coupletIndex) && coupletIndex >= 0 ? Math.min(1000, Math.floor(coupletIndex)) : 0;

    const finalize = (matched: boolean) => {
      if (includeLyric && customLyricLines.length > 0) {
        lyricLines = customLyricLines.slice(0, 4);
      }
      return {
        matched,
        cacheKey,
        kind,
        title,
        subtitle,
        shareUrl,
        siteName,
        coverFullPath,
        coverBuffer,
        lyricLines,
        couplets,
        coupletItems,
        isSynced,
        selectedCoupletIndex,
      };
    };

    let cleanParam = strField(rawParam, 600);
    try {
      cleanParam = decodeURIComponent(cleanParam);
    } catch {
      /* keep raw */
    }
    if (cleanParam.startsWith('track:')) {
      cleanParam = cleanParam.slice('track:'.length);
    }

    // 1. Try Share Code first (tracks, playlists, albums, artists, namayehs)
    if (isShareCodeFormat(cleanParam)) {
      const map = await loadUniversalShareMap(store).catch(() => ({} as Record<string, UniversalShareRecord>));
      const rec = map[cleanParam.toUpperCase()];
      if (rec) {
        kind = rec.kind;
        cacheKey = `vis:code:${rec.code}`;
        shareUrl = `${origin}/s/${encodeURIComponent(rec.code)}`;
        title = String(rec.title || siteName).trim() || siteName;
        subtitle = String(rec.subtitle || siteName).trim() || siteName;

        if (rec.kind === 'track' && rec.trackPath) {
          const [cov, extracted] = await Promise.all([
            extractCoverFromTrackPathSafe(rec.trackPath),
            extractLyricCouplets(rec.trackPath, rec.trackId),
          ]);
          coverFullPath = cov.coverFullPath;
          coverBuffer = cov.coverBuffer;
          couplets = extracted.couplets;
          coupletItems = extracted.coupletItems;
          isSynced = extracted.isSynced;
          selectedCoupletIndex = couplets.length > 0 ? safeCoupletIdx % couplets.length : 0;
          if (includeLyric && couplets.length > 0) {
            lyricLines = couplets[selectedCoupletIndex] || [];
          }
          return finalize(true);
        }
        if (rec.kind === 'artist' && rec.artistUsername) {
          const row = await resolveUserRowByIdentifier(store, rec.artistUsername).catch(() => null);
          const profile = (row?.profile || {}) as Record<string, unknown>;
          if (row) {
            title = publicStageName(profile, rec.artistUsername);
            subtitle = `آثار رسمی در ${siteName}`;
          }
          const pic = String(profile.profilePic || '').trim();
          const cov = await resolveCoverFromApiPath(pic);
          coverFullPath = cov.coverFullPath;
          coverBuffer = cov.coverBuffer;
          return finalize(true);
        }
        if (rec.kind === 'playlist' || rec.kind === 'album') {
          let cov = await resolveCoverFromApiPath(rec.coverUrl);
          if (!cov.coverFullPath && !cov.coverBuffer) {
            const pl = await resolvePlaylistForShare({
              scope: rec.playlistScope || (rec.kind === 'album' ? 'album' : 'public'),
              owner: rec.playlistOwner || (rec.kind === 'album' ? 'public-album' : 'public'),
              playlistId: rec.playlistId || rec.albumName || rec.playlistName || rec.code,
              name: rec.playlistName || rec.albumName || rec.title,
              allowPrivateUnlisted: Boolean(rec.createdBy),
            }).catch(() => ({ status: 'not_found' as const }));
            if (pl.status === 'ok') {
              if (pl.cover) cov = await resolveCoverFromApiPath(pl.cover);
              if (!cov.coverFullPath && !cov.coverBuffer) {
                for (const t of pl.tracks.slice(0, 4)) {
                  if (t?.path) {
                    const tc = await extractCoverFromTrackPathSafe(String(t.path));
                    if (tc.coverFullPath || tc.coverBuffer) {
                      cov = tc;
                      break;
                    }
                  }
                }
              }
            }
          }
          coverFullPath = cov.coverFullPath;
          coverBuffer = cov.coverBuffer;
          return finalize(true);
        }
        if (rec.kind === 'namayeh' && rec.namayehId) {
          const catalog = await loadNamayehCatalog(store).catch(() => ({ items: [] as any[] }));
          const item = (catalog.items || []).find((v: any) => String(v?.id || '') === rec.namayehId);
          if (item?.thumbnailPath) {
            const cov = await extractCoverFromTrackPathSafe(String(item.thumbnailPath));
            coverFullPath = cov.coverFullPath;
            coverBuffer = cov.coverBuffer;
          }
          return finalize(true);
        }
      }
    }

    // 2. Explicit prefixed refs for SEO / OG / Story routes (artist:, album:, playlist:, namayeh:)
    if (cleanParam.startsWith('artist:')) {
      const uname = cleanParam.slice('artist:'.length);
      kind = 'artist';
      cacheKey = `vis:artist:${uname.toLowerCase()}`;
      let row = await resolveUserRowByIdentifier(store, uname).catch(() => null);
      if (!row) {
        const mapped = await resolveArtistUsername(store, uname).catch(() => null);
        if (mapped) row = await resolveUserRowByIdentifier(store, mapped).catch(() => null);
      }
      if (row) {
        const profile = (row.profile || {}) as Record<string, unknown>;
        const handle = safeSeoHandle(safePublicUsername(profile, row.username)) || uname;
        title = publicStageName(profile, handle);
        subtitle = `پروفایل رسمی در ${siteName}`;
        shareUrl = `${origin}/artist/${encodeURIComponent(handle)}`;
        const cov = await resolveCoverFromApiPath(String(profile.profilePic || ''));
        coverFullPath = cov.coverFullPath;
        coverBuffer = cov.coverBuffer;
        if (!coverFullPath && !coverBuffer) {
          const tracks = getMusicIndex() || [];
          const tMatch = tracks.find(
            (t) => String(t.artist || '').trim().toLowerCase() === title.trim().toLowerCase(),
          );
          if (tMatch?.path) {
            const tc = await extractCoverFromTrackPathSafe(String(tMatch.path));
            coverFullPath = tc.coverFullPath;
            coverBuffer = tc.coverBuffer;
          }
        }
      } else {
        title = uname;
        subtitle = `آثار و نواها در ${siteName}`;
        shareUrl = `${origin}/artist/${encodeURIComponent(uname)}`;
      }
      return finalize(true);
    }

    if (cleanParam.startsWith('album:')) {
      const alb = cleanParam.slice('album:'.length);
      kind = 'album';
      cacheKey = `vis:album:${alb}`;
      title = alb;
      subtitle = `آلبوم منتخب · ${siteName}`;
      shareUrl = `${origin}/album/${encodeURIComponent(alb)}`;
      const pl = await resolvePlaylistForShare({ scope: 'album', owner: 'public-album', playlistId: alb, name: alb }).catch(() => ({ status: 'not_found' as const }));
      if (pl.status === 'ok') {
        title = pl.name || alb;
        if (pl.cover) {
          const cov = await resolveCoverFromApiPath(pl.cover);
          coverFullPath = cov.coverFullPath;
          coverBuffer = cov.coverBuffer;
        }
        if (!coverFullPath && !coverBuffer) {
          for (const t of pl.tracks.slice(0, 4)) {
            if (t?.path) {
              const tc = await extractCoverFromTrackPathSafe(String(t.path));
              if (tc.coverFullPath || tc.coverBuffer) {
                coverFullPath = tc.coverFullPath;
                coverBuffer = tc.coverBuffer;
                break;
              }
            }
          }
        }
      }
      return finalize(true);
    }

    if (cleanParam.startsWith('playlist:')) {
      const rest = cleanParam.slice('playlist:'.length);
      const colonIdx = rest.indexOf(':');
      const owner = colonIdx >= 0 ? rest.slice(0, colonIdx) : 'public';
      const pid = colonIdx >= 0 ? rest.slice(colonIdx + 1) : rest;
      kind = 'playlist';
      cacheKey = `vis:playlist:${owner}:${pid}`;
      title = pid;
      subtitle = `گلچین نوا · ${siteName}`;
      shareUrl = `${origin}/playlist/${encodeURIComponent(owner)}/${encodeURIComponent(pid)}`;
      const pl = await resolvePlaylistForShare({
        scope: owner === 'public-album' ? 'album' : SYSTEM_PLAYLIST_OWNERS.has(owner) ? 'public' : 'user',
        owner,
        playlistId: pid,
        name: pid,
      }).catch(() => ({ status: 'not_found' as const }));
      if (pl.status === 'ok') {
        title = pl.name || pid;
        if (pl.tracks.length > 0) subtitle = `${pl.tracks.length.toLocaleString('fa-IR')} نوا · ${siteName}`;
        if (pl.cover) {
          const cov = await resolveCoverFromApiPath(pl.cover);
          coverFullPath = cov.coverFullPath;
          coverBuffer = cov.coverBuffer;
        }
        if (!coverFullPath && !coverBuffer) {
          for (const t of pl.tracks.slice(0, 4)) {
            if (t?.path) {
              const tc = await extractCoverFromTrackPathSafe(String(t.path));
              if (tc.coverFullPath || tc.coverBuffer) {
                coverFullPath = tc.coverFullPath;
                coverBuffer = tc.coverBuffer;
                break;
              }
            }
          }
        }
      }
      return finalize(true);
    }

    // 3. Direct Track lookup (trackId, mediaAssetId, SEO slug, shareCode, or raw path like Singles/...mp3)
    const resolvedTrack = await resolveTrackByAnyRef(cleanParam, { allowRawPath: true }).catch(() => null);
    if (resolvedTrack?.track) {
      const bundle = await buildTrackShareBundle(req, resolvedTrack.track, resolvedTrack.shareRecord).catch(() => null);
      const t = bundle?.hydratedTrack || resolvedTrack.track;
      const tid = isTrackId(t.trackId) ? String(t.trackId) : undefined;
      const slug = bundle?.slug || buildTrackSeoSlug(t);
      cacheKey = `vis:track:${tid || t.path}`;
      kind = 'track';
      title = String(t.title || t.name || 'نوا').replace(/\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i, '').trim() || 'نوا';
      subtitle = String(t.artist || 'مداح اهل‌بیت').trim() || siteName;
      const fallbackCode = tid || deterministicShareCodeForTrack(String(t.trackId || t.path || slug));
      shareUrl =
        bundle?.links?.shareUrl ||
        (resolvedTrack.shareRecord?.code
          ? `${origin}/s/${encodeURIComponent(resolvedTrack.shareRecord.code)}`
          : `${origin}/s/${encodeURIComponent(fallbackCode)}`);
      if (t.path) {
        const [cov, extracted] = await Promise.all([
          extractCoverFromTrackPathSafe(String(t.path)),
          extractLyricCouplets(String(t.path), tid),
        ]);
        coverFullPath = cov.coverFullPath;
        coverBuffer = cov.coverBuffer;
        couplets = extracted.couplets;
        coupletItems = extracted.coupletItems;
        isSynced = extracted.isSynced;
        selectedCoupletIndex = couplets.length > 0 ? safeCoupletIdx % couplets.length : 0;
        if (includeLyric && couplets.length > 0) {
          lyricLines = couplets[selectedCoupletIndex] || [];
        }
        return finalize(true);
      }
      return finalize(true);
    }

    return finalize(false);
  };

  // =========================================================================
  // 4c. GET /api/share/og/:ref — Horizontal 16:9 Story Card (1920×1080) OpenGraph PNG
  // =========================================================================
  app.get('/api/share/og/:ref', async (req, res) => {
    try {
      const rawParam = strField(req.params.ref, 300).replace(/\.png$/i, '');
      if (!rawParam) return res.status(400).send('Missing ref');

      const [{ renderShareStoryCardPng }, resolved] = await Promise.all([
        import('../services/shareStoryCard'),
        resolveVisualShareEntity(req, rawParam, false),
      ]);

      const png = await renderShareStoryCardPng({
        cacheKey: `og-landscape:${resolved.cacheKey}`,
        format: 'landscape',
        theme: 'emerald',
        title: resolved.title,
        subtitle: resolved.subtitle,
        shareUrl: resolved.shareUrl,
        siteName: resolved.siteName,
        includeQr: true,
        coverBuffer: resolved.coverBuffer,
        coverFullPath: resolved.coverFullPath,
      });
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=600, stale-while-revalidate=86400');
      return res.status(200).send(png);
    } catch (err) {
      console.error('[GET /api/share/og/:ref]', err);
      return res.status(404).send();
    }
  });

  // =========================================================================
  // 4d. GET /api/share/qr/:ref — Custom Khime-Branded QR Code with Center Logo
  //     Supports PNG (default) & SVG (?format=svg or .svg), themes & sizes
  // =========================================================================
  app.get('/api/share/qr/:ref', async (req, res) => {
    try {
      const rawParam = strField(req.params.ref, 300);
      if (!rawParam) return sendApiError(res, 400, 'bad_request', 'Share reference required');

      const isSvg =
        rawParam.toLowerCase().endsWith('.svg') ||
        String(req.query.format || '').trim().toLowerCase() === 'svg';
      const cleanRef = rawParam.replace(/\.(png|svg)$/i, '');

      const [
        { clampQrSize, normalizeCardTheme, normalizeQrSurface, renderKhimeQrPng, renderKhimeQrSvg },
        resolved,
      ] = await Promise.all([
        import('../services/khimeQrCode'),
        resolveVisualShareEntity(req, cleanRef, false),
      ]);

      const theme = normalizeCardTheme(req.query.theme);
      const size = clampQrSize(req.query.size, 512);
      const withFrame =
        String(req.query.frame ?? '1').trim().toLowerCase() !== '0' &&
        String(req.query.frame ?? 'true').trim().toLowerCase() !== 'false';
      const defaultSurface = theme === 'pearl' ? 'light' : 'light';
      const surface = normalizeQrSurface(req.query.surface, defaultSurface);
      const showCaption =
        withFrame &&
        surface !== 'transparent' &&
        String(req.query.caption ?? '1').trim().toLowerCase() !== '0' &&
        String(req.query.caption ?? 'true').trim().toLowerCase() !== 'false';
      const displayHost = resolved.shareUrl.replace(/^https?:\/\//i, '').split('?')[0].slice(0, 32);
      const caption = showCaption ? `${resolved.siteName} · اسکن برای شنیدن` : null;
      const subcaption = showCaption ? displayHost : null;

      if (isSvg) {
        const svg = await renderKhimeQrSvg({
          url: resolved.shareUrl,
          size,
          theme,
          withFrame,
          surface,
          caption,
          subcaption,
        });
        res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=600, stale-while-revalidate=86400');
        return res.status(200).send(svg);
      }

      const png = await renderKhimeQrPng({
        url: resolved.shareUrl,
        size,
        theme,
        withFrame,
        surface,
        caption,
        subcaption,
      });
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=600, stale-while-revalidate=86400');
      return res.status(200).send(png);
    } catch (err) {
      console.error('[GET /api/share/qr/:ref]', err);
      return sendApiError(res, 500, 'internal', 'Failed to generate Khime QR code');
    }
  });

  // =========================================================================
  // 4e. GET /api/share/story & POST /api/share/story
  //     One-Shot Mobile/Web Share Button Endpoint (supports BOTH GET & POST so
  //     restrictive CDN edges never block with 400/Http_Method).
  //     Mints/reuses share link AND returns server-rendered Story Card + QR URLs
  //     (or returns PNG directly when responseType === 'image' or ?raw=image)
  // =========================================================================
  const handleStorySharePayload = async (req: Request, res: Response, rawInput: Record<string, unknown>) => {
    try {
      const body = rawInput;
      const rawKind = strField(body.kind, 32).toLowerCase();
      const rawTrackId = strField(body.trackId, 128);
      const rawRef = strField(body.ref, 600);
      const rawPath = strField(body.path, 600);
      const rawSlug = strField(body.slug, 200);
      const rawOwner = strField(body.owner, 128);
      const rawPlaylistId = strField(body.id || body.playlistId, 200);
      const rawPlaylistName = strField(body.name || body.playlistName, 200);
      const rawScope = strField(body.scope, 32).toLowerCase();
      const rawAlbum = strField(body.album || body.albumName, 200);
      const rawArtist = strField(body.username || body.artist, 200);
      const rawNamayehId = strField(body.namayehId || body.videoId, 128);
      const autoplay = body.autoplay === true || body.autoplay === '1';

      const [
        { normalizeCardTheme },
        {
          normalizeStoryCardStyle,
          normalizeStoryFormat,
          renderShareStoryCardPng,
          STORY_FORMAT_PRESETS,
          STORY_THEME_PRESETS,
        },
      ] = await Promise.all([
        import('../services/khimeQrCode'),
        import('../services/shareStoryCard'),
      ]);
      const format = normalizeStoryFormat(body.format || req.query.format);
      const cardStyle = normalizeStoryCardStyle(body.style ?? body.cardStyle ?? req.query.style ?? req.query.cardStyle);
      const theme = normalizeCardTheme(body.theme || req.query.theme);
      const coupletRaw = Number(body.coupletIndex ?? body.couplet ?? req.query.coupletIndex ?? req.query.couplet ?? 0);
      const coupletIndex = Number.isFinite(coupletRaw) && coupletRaw >= 0 ? Math.min(1000, Math.floor(coupletRaw)) : 0;
      const customLyricLines = sanitizeCustomLyricLines(body.lyricText ?? body.lines ?? req.query.lyricText, 4);
      const includeQr =
        body.includeQr !== false &&
        body.includeQr !== 'false' &&
        body.includeQr !== '0' &&
        body.qr !== false &&
        body.qr !== 'false' &&
        body.qr !== '0';
      const explicitNoLyric =
        body.includeLyric === false ||
        body.includeLyric === 'false' ||
        body.includeLyric === '0' ||
        body.lyric === false ||
        body.lyric === 'false' ||
        body.lyric === '0';
      const includeLyric =
        !explicitNoLyric &&
        (cardStyle === 'quote' ||
          customLyricLines.length > 0 ||
          body.includeLyric === true ||
          body.includeLyric === 'true' ||
          body.includeLyric === '1' ||
          body.lyric === true ||
          body.lyric === 'true' ||
          body.lyric === '1');
      const wantsImage =
        String(req.query.raw || '').toLowerCase() === 'image' ||
        String(body.responseType || req.query.responseType || '').toLowerCase() === 'image';

      let targetRef = rawRef || rawTrackId || rawSlug || rawPlaylistId || rawAlbum || rawArtist || rawNamayehId || rawPath;
      let kind: UniversalShareKind = 'track';
      if (rawKind === 'track' || rawKind === 'playlist' || rawKind === 'album' || rawKind === 'artist' || rawKind === 'namayeh') {
        kind = rawKind;
      } else if (rawNamayehId) {
        kind = 'namayeh';
      } else if (rawArtist && !rawTrackId && !rawPath && !rawSlug) {
        kind = 'artist';
      } else if (rawAlbum && !rawTrackId && !rawPath && !rawSlug) {
        kind = 'album';
      } else if ((rawPlaylistId || rawPlaylistName || rawOwner) && !rawTrackId && !rawPath && !rawSlug) {
        kind = 'playlist';
      }

      const settings = await loadSeoSettings(store).catch(() => null);
      const origin = resolveSiteOrigin(req, settings);
      const siteName = settings?.siteName || 'خیمه';
      const authUser = getAuthUser ? getAuthUser(req) : req.session?.user;
      const actor = authUser?.username || req.session?.user?.username || undefined;
      const sourcePlatform = normalizeSharePlatform(body.platform || req.get('X-Khime-Client'));
      const map = await loadUniversalShareMap(store);

      let record: UniversalShareRecord | null = null;
      if (targetRef && isShareCodeFormat(targetRef) && map[targetRef.toUpperCase()]) {
        record = map[targetRef.toUpperCase()];
      } else if (kind === 'track') {
        const cand = rawTrackId || rawRef || rawSlug || rawPath;
        if (cand) {
          const resolvedTrack = await resolveTrackByAnyRef(cand, { allowRawPath: true });
          if (resolvedTrack?.track) {
            const bundle = await buildTrackShareBundle(req, resolvedTrack.track, resolvedTrack.shareRecord, autoplay);
            record = bundle.record;
          }
        }
      } else if (kind === 'playlist') {
        const pidInput = rawPlaylistId || rawPlaylistName || rawRef;
        if (pidInput) {
          const ownerInput = rawOwner || (rawScope === 'album' ? 'public-album' : 'public');
          const inferredScope: 'public' | 'album' | 'user' =
            rawScope === 'album' || ownerInput === 'public-album' || pidInput.startsWith('Albums/')
              ? 'album'
              : rawScope === 'user' || (ownerInput && !SYSTEM_PLAYLIST_OWNERS.has(ownerInput) && !pidInput.startsWith('Playlists/') && !pidInput.startsWith('daily:'))
                ? 'user'
                : 'public';
          const resolvedPl = await resolvePlaylistForShare({
            scope: inferredScope,
            owner: ownerInput,
            playlistId: pidInput,
            name: rawPlaylistName || pidInput,
            viewerUsername: actor,
            isAdmin: Boolean(req.session?.adminRole),
          });
          if (resolvedPl.status === 'forbidden') {
            return sendApiError(res, 403, 'forbidden', 'این پلی‌لیست خصوصی است و فقط مالک آن می‌تواند کارت اشتراک بسازد.');
          }
          if (resolvedPl.status === 'ok') {
            const targetKey = buildCanonicalTargetKey({
              kind: 'playlist',
              playlistScope: resolvedPl.scope,
              playlistOwner: resolvedPl.owner,
              playlistId: resolvedPl.playlistId,
            });
            record = findShareByTargetKey(map, targetKey);
            if (!record) {
              let code = generateUniversalShareCode();
              while (map[code]) code = generateUniversalShareCode();
              record = {
                code,
                targetKey,
                kind: 'playlist',
                playlistOwner: resolvedPl.owner,
                playlistId: resolvedPl.playlistId,
                playlistScope: resolvedPl.scope,
                playlistName: resolvedPl.name,
                curatorId: resolvedPl.curatorId,
                coverUrl: resolvedPl.cover || undefined,
                trackCount: resolvedPl.tracks.length,
                title: resolvedPl.name,
                subtitle: resolvedPl.scope === 'album' ? 'آلبوم' : 'پلی‌لیست',
                createdAt: Date.now(),
                createdBy: actor,
                sourcePlatform,
                clicks: 0,
              };
              map[code] = record;
              await saveUniversalShareMap(store, map);
            }
          }
        }
      } else if (kind === 'album') {
        const albName = rawAlbum || rawPlaylistName || rawRef;
        if (albName) {
          const targetKey = buildCanonicalTargetKey({ kind: 'album', albumName: albName });
          record = findShareByTargetKey(map, targetKey);
          if (!record) {
            const resolvedAlb = await resolvePlaylistForShare({ scope: 'album', owner: 'public-album', playlistId: albName, name: albName });
            let code = generateUniversalShareCode();
            while (map[code]) code = generateUniversalShareCode();
            record = {
              code,
              targetKey,
              kind: 'album',
              albumName: resolvedAlb.status === 'ok' ? resolvedAlb.name : albName,
              coverUrl: resolvedAlb.status === 'ok' ? resolvedAlb.cover || undefined : undefined,
              trackCount: resolvedAlb.status === 'ok' ? resolvedAlb.tracks.length : undefined,
              title: resolvedAlb.status === 'ok' ? resolvedAlb.name : albName,
              subtitle: 'آلبوم',
              createdAt: Date.now(),
              createdBy: actor,
              sourcePlatform,
              clicks: 0,
            };
            map[code] = record;
            await saveUniversalShareMap(store, map);
          }
        }
      } else if (kind === 'artist') {
        const artistRef = rawArtist || rawRef;
        if (artistRef) {
          let handle = artistRef;
          let displayName = artistRef;
          const row = await resolveUserRowByIdentifier(store, artistRef).catch(() => null);
          if (row) {
            const prof = (row.profile || {}) as Record<string, unknown>;
            handle = safeSeoHandle(safePublicUsername(prof, row.username)) || row.username;
            displayName = publicStageName(prof, handle);
          }
          const targetKey = buildCanonicalTargetKey({ kind: 'artist', artistUsername: handle });
          record = findShareByTargetKey(map, targetKey);
          if (!record) {
            let code = generateUniversalShareCode();
            while (map[code]) code = generateUniversalShareCode();
            record = {
              code,
              targetKey,
              kind: 'artist',
              artistUsername: handle,
              title: displayName,
              subtitle: 'صفحه مداح',
              createdAt: Date.now(),
              createdBy: actor,
              sourcePlatform,
              clicks: 0,
            };
            map[code] = record;
            await saveUniversalShareMap(store, map);
          }
        }
      } else if (kind === 'namayeh') {
        const nid = rawNamayehId || rawRef;
        if (nid) {
          const catalog = await loadNamayehCatalog(store).catch(() => ({ items: [] as any[] }));
          const item = (catalog.items || []).find((v: any) => String(v?.id || '') === nid);
          if (item && (!item.status || item.status === 'published' || req.session?.adminRole)) {
            const targetKey = buildCanonicalTargetKey({ kind: 'namayeh', namayehId: String(item.id) });
            record = findShareByTargetKey(map, targetKey);
            if (!record) {
              let code = generateUniversalShareCode();
              while (map[code]) code = generateUniversalShareCode();
              record = {
                code,
                targetKey,
                kind: 'namayeh',
                namayehId: String(item.id),
                title: String(item.title || 'نمایه'),
                subtitle: String(item.artistName || item.artistUsername || ''),
                createdAt: Date.now(),
                createdBy: actor,
                sourcePlatform,
                clicks: 0,
              };
              map[code] = record;
              await saveUniversalShareMap(store, map);
            }
          }
        }
      }

      if (!record) {
        return sendApiError(res, 404, 'not_found', 'محتوای مورد نظر برای ساخت کارت استوری یافت نشد.');
      }

      const links = buildUniversalShareLinks({ origin, record, autoplay });
      const shareText = formatUniversalShareText(record, links.shareUrl, siteName);
      const resolvedVisual = await resolveVisualShareEntity(
        req,
        record.code,
        includeLyric,
        coupletIndex,
        customLyricLines,
      );
      const effectiveIncludeLyric = includeLyric && resolvedVisual.lyricLines.length > 0;
      const effectiveStyle = cardStyle === 'quote' && effectiveIncludeLyric ? 'quote' : 'cover';
      const commonFlags = {
        theme,
        ...(effectiveStyle !== 'cover' ? { style: effectiveStyle } : {}),
        ...(includeQr ? {} : { qr: '0' }),
        ...(effectiveIncludeLyric
          ? customLyricLines.length > 0
            ? { lyric: '1', lyricText: customLyricLines.join('\n') }
            : { lyric: '1', couplet: String(resolvedVisual.selectedCoupletIndex) }
          : {}),
        v: '4',
      };
      const queryParams = new URLSearchParams({ format, ...commonFlags }).toString();
      const squareParams = new URLSearchParams({ format: 'square', ...commonFlags }).toString();
      const landscapeParams = new URLSearchParams({ format: 'landscape', ...commonFlags }).toString();
      const quoteParams = new URLSearchParams({
        format,
        theme,
        style: 'quote',
        lyric: '1',
        ...(includeQr ? {} : { qr: '0' }),
        ...(customLyricLines.length > 0
          ? { lyricText: customLyricLines.join('\n') }
          : { couplet: String(resolvedVisual.selectedCoupletIndex) }),
        v: '4',
      }).toString();
      const customizedStoryCardUrl = `${origin}/api/share/story/${encodeURIComponent(record.code)}.png?${queryParams}`;
      const customizedStorySquareUrl = `${origin}/api/share/story/${encodeURIComponent(record.code)}.png?${squareParams}`;
      const customizedStoryLandscapeUrl = `${origin}/api/share/story/${encodeURIComponent(record.code)}.png?${landscapeParams}`;
      const quoteCardUrl = `${origin}/api/share/story/${encodeURIComponent(record.code)}.png?${quoteParams}`;
      const customizedQrCodeUrl = `${origin}/api/share/qr/${encodeURIComponent(record.code)}.png?theme=${encodeURIComponent(theme)}&v=4`;

      if (wantsImage) {
        const png = await renderShareStoryCardPng({
          cacheKey: `${resolvedVisual.cacheKey}:${effectiveStyle}:${effectiveIncludeLyric ? resolvedVisual.lyricLines.join('|') : 'no_lyric'}`,
          format,
          cardStyle: effectiveStyle,
          theme,
          title: resolvedVisual.title,
          subtitle: resolvedVisual.subtitle,
          shareUrl: resolvedVisual.shareUrl,
          siteName: resolvedVisual.siteName,
          includeQr,
          lyricLines: effectiveIncludeLyric ? resolvedVisual.lyricLines : [],
          coverBuffer: resolvedVisual.coverBuffer,
          coverFullPath: resolvedVisual.coverFullPath,
        });
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=600, stale-while-revalidate=86400');
        return res.status(200).send(png);
      }

      res.setHeader('Cache-Control', 'no-store');
      return sendApiOk(res, {
        success: true,
        code: record.code,
        shareCode: record.code,
        kind: record.kind,
        format,
        style: effectiveStyle,
        theme,
        ...links,
        storyCardUrl: customizedStoryCardUrl,
        storyCardSquareUrl: customizedStorySquareUrl,
        storyCardLandscapeUrl: customizedStoryLandscapeUrl,
        quoteCardUrl,
        qrCodeUrl: customizedQrCodeUrl,
        shareText,
        studio: {
          formats: STORY_FORMAT_PRESETS,
          styles: STORY_STYLE_PRESETS,
          themes: STORY_THEME_PRESETS,
          supportsQr: true,
          hasLyrics: resolvedVisual.couplets.length > 0,
          isSynced: resolvedVisual.isSynced,
          coupletCount: resolvedVisual.couplets.length,
          selectedCoupletIndex: resolvedVisual.selectedCoupletIndex,
          couplets: resolvedVisual.coupletItems,
          storyCardUrlTemplate: `${origin}/api/share/story/${encodeURIComponent(record.code)}.png?format={format}&style={style}&theme={theme}&qr={qr}&lyric={lyric}&couplet={couplet}&v=4`,
          quoteCardUrlTemplate: `${origin}/api/share/story/${encodeURIComponent(record.code)}.png?format={format}&style=quote&theme={theme}&qr={qr}&lyric=1&couplet={couplet}&v=4`,
          qrCodeUrlTemplate: `${origin}/api/share/qr/${encodeURIComponent(record.code)}.png?theme={theme}&size=512&v=4`,
        },
        preview: {
          title: record.title || '',
          subtitle: record.subtitle || '',
          ...(record.duration !== undefined ? { duration: record.duration } : {}),
          ...(record.hasCover !== undefined ? { hasCover: record.hasCover } : {}),
          ...(links.coverUrl ? { coverUrl: links.coverUrl } : {}),
          ogImageUrl: links.ogImageUrl,
          storyCardUrl: customizedStoryCardUrl,
          storyCardSquareUrl: customizedStorySquareUrl,
          storyCardLandscapeUrl: customizedStoryLandscapeUrl,
          quoteCardUrl,
          qrCodeUrl: customizedQrCodeUrl,
        },
      });
    } catch (err) {
      console.error('[story share]', err);
      return sendApiError(res, 500, 'internal', 'خطا در ساخت کارت استوری اشتراک‌گذاری.');
    }
  };

  app.post('/api/share/story', shareCreateLimiter, async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    return handleStorySharePayload(req, res, body);
  });

  app.get('/api/share/story', shareCreateLimiter, async (req, res) => {
    const queryPayload = (req.query && typeof req.query === 'object' ? req.query : {}) as Record<string, unknown>;
    return handleStorySharePayload(req, res, queryPayload);
  });

  // =========================================================================
  // 4e-ter. GET /api/share/couplets/:ref — Mobile & Web Couplet Picker
  //         Returns clean lyric couplets + timestamps + Quote Story URL template
  // =========================================================================
  app.get('/api/share/couplets/:ref', async (req, res) => {
    try {
      const rawRef = strField(req.params.ref, 600);
      if (!rawRef) return sendApiError(res, 400, 'bad_request', 'Share reference required');

      const [{ STORY_FORMAT_PRESETS, STORY_THEME_PRESETS }, resolved] = await Promise.all([
        import('../services/shareStoryCard'),
        resolveVisualShareEntity(req, rawRef, true, 0),
      ]);

      if (!resolved.matched) {
        return sendApiError(res, 404, 'not_found', 'نوای مورد نظر یافت نشد.');
      }

      const settings = await loadSeoSettings(store).catch(() => null);
      const origin = resolveSiteOrigin(req, settings);
      const refEnc = encodeURIComponent(rawRef.replace(/\.png$/i, ''));

      res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
      return sendApiOk(res, {
        success: true,
        kind: resolved.kind,
        title: resolved.title,
        subtitle: resolved.subtitle,
        shareUrl: resolved.shareUrl,
        hasLyrics: resolved.coupletItems.length > 0,
        isSynced: resolved.isSynced,
        coupletCount: resolved.coupletItems.length,
        couplets: resolved.coupletItems,
        styles: STORY_STYLE_PRESETS,
        formats: STORY_FORMAT_PRESETS,
        themes: STORY_THEME_PRESETS,
        storyCardUrlTemplate: `${origin}/api/share/story/${refEnc}.png?format={format}&style={style}&theme={theme}&qr={qr}&lyric={lyric}&couplet={couplet}&v=4`,
        quoteCardUrlTemplate: `${origin}/api/share/story/${refEnc}.png?format={format}&style=quote&theme={theme}&qr={qr}&lyric=1&couplet={couplet}&v=4`,
      });
    } catch (err) {
      console.error('[GET /api/share/couplets/:ref]', err);
      return sendApiError(res, 500, 'internal', 'خطا در دریافت ابیات کارت استوری.');
    }
  });

  // =========================================================================
  // 4e-bis. GET /api/share/story/options — Mobile Story Studio Schema & Presets
  //         MUST be registered BEFORE /api/share/story/:ref
  // =========================================================================
  app.get('/api/share/story/options', async (req, res) => {
    try {
      const { STORY_FORMAT_PRESETS, STORY_THEME_PRESETS } = await import('../services/shareStoryCard');
      const refCandidate = strField(req.query.ref || req.query.trackId || req.query.path || req.query.slug, 600);
      const settings = await loadSeoSettings(store).catch(() => null);
      const origin = resolveSiteOrigin(req, settings);

      let entityMeta: Record<string, unknown> | undefined;
      if (refCandidate) {
        const resolved = await resolveVisualShareEntity(req, refCandidate, true, 0);
        if (resolved.matched) {
          const refEnc = encodeURIComponent(refCandidate.replace(/\.png$/i, ''));
          entityMeta = {
            kind: resolved.kind,
            title: resolved.title,
            subtitle: resolved.subtitle,
            shareUrl: resolved.shareUrl,
            hasLyrics: resolved.couplets.length > 0,
            isSynced: resolved.isSynced,
            coupletCount: resolved.couplets.length,
            couplets: resolved.coupletItems,
            storyCardUrlTemplate: `${origin}/api/share/story/${refEnc}.png?format={format}&style={style}&theme={theme}&qr={qr}&lyric={lyric}&couplet={couplet}&v=4`,
            quoteCardUrlTemplate: `${origin}/api/share/story/${refEnc}.png?format={format}&style=quote&theme={theme}&qr={qr}&lyric=1&couplet={couplet}&v=4`,
            qrCodeUrlTemplate: `${origin}/api/share/qr/${refEnc}.png?theme={theme}&size=512&v=4`,
          };
        }
      }

      res.setHeader('Cache-Control', refCandidate ? 'no-store' : 'public, max-age=300');
      return sendApiOk(res, {
        success: true,
        formats: STORY_FORMAT_PRESETS,
        styles: STORY_STYLE_PRESETS,
        themes: STORY_THEME_PRESETS,
        defaults: {
          format: 'story',
          style: 'cover',
          theme: 'emerald',
          includeQr: true,
          includeLyric: false,
          coupletIndex: 0,
        },
        ...(entityMeta ? { entity: entityMeta } : {}),
      });
    } catch (err) {
      console.error('[GET /api/share/story/options]', err);
      return sendApiError(res, 500, 'internal', 'Failed to load story options');
    }
  });

  // =========================================================================
  // 4f. GET /api/share/story/:ref & /api/share/card/:ref
  //     Server-rendered Story Card PNG (9:16, 1:1 square, 16:9 landscape)
  //     with Khime-branded QR + center logo in exact card placement
  //     Also supports ?meta=1 or ?responseType=json to return JSON metadata over GET
  // =========================================================================
  const handleRenderStoryCard = async (req: Request, res: Response) => {
    try {
      const queryRef = strField(req.query.trackId || req.query.path || req.query.ref, 600);
      const paramRef = strField(req.params.ref || (req.params as any)[0], 600).replace(/\.png$/i, '');
      const rawParam = !paramRef || paramRef === 'render' || paramRef === 'custom' ? queryRef : paramRef;
      if (!rawParam) return sendApiError(res, 400, 'bad_request', 'Share reference required');

      const [
        { normalizeCardTheme },
        {
          normalizeStoryCardStyle,
          normalizeStoryFormat,
          renderShareStoryCardPng,
          STORY_FORMAT_PRESETS,
          STORY_THEME_PRESETS,
        },
      ] = await Promise.all([
        import('../services/khimeQrCode'),
        import('../services/shareStoryCard'),
      ]);

      const format = normalizeStoryFormat(req.query.format);
      const cardStyle = normalizeStoryCardStyle(req.query.style ?? req.query.cardStyle);
      const theme = normalizeCardTheme(req.query.theme);
      const customLyricLines = sanitizeCustomLyricLines(req.query.lyricText ?? req.query.lines, 4);
      const explicitNoLyric = String(req.query.lyric || '').toLowerCase() === '0' || String(req.query.lyric || '').toLowerCase() === 'false';
      const includeLyric =
        !explicitNoLyric &&
        (cardStyle === 'quote' ||
          customLyricLines.length > 0 ||
          String(req.query.lyric || '') === '1' ||
          String(req.query.lyric || '').toLowerCase() === 'true');
      const includeQr = String(req.query.qr || '1') !== '0' && String(req.query.qr || 'true').toLowerCase() !== 'false';
      const coupletRaw = Number(req.query.coupletIndex ?? req.query.couplet ?? 0);
      const coupletIndex = Number.isFinite(coupletRaw) && coupletRaw >= 0 ? Math.min(1000, Math.floor(coupletRaw)) : 0;

      const resolved = await resolveVisualShareEntity(req, rawParam, includeLyric, coupletIndex, customLyricLines);
      if (!resolved.matched) {
        return sendApiError(res, 404, 'not_found', 'محتوای مورد نظر برای ساخت کارت یافت نشد.');
      }

      const effectiveIncludeLyric = includeLyric && resolved.lyricLines.length > 0;
      const effectiveStyle = cardStyle === 'quote' && effectiveIncludeLyric ? 'quote' : 'cover';

      const wantsMeta =
        String(req.query.meta || '') === '1' ||
        String(req.query.responseType || '').toLowerCase() === 'json';
      if (wantsMeta) {
        const settings = await loadSeoSettings(store).catch(() => null);
        const origin = resolveSiteOrigin(req, settings);
        const refEnc = encodeURIComponent(rawParam);
        const commonFlags = {
          theme,
          ...(effectiveStyle !== 'cover' ? { style: effectiveStyle } : {}),
          ...(includeQr ? {} : { qr: '0' }),
          ...(effectiveIncludeLyric
            ? customLyricLines.length > 0
              ? { lyric: '1', lyricText: customLyricLines.join('\n') }
              : { lyric: '1', couplet: String(resolved.selectedCoupletIndex) }
            : {}),
          v: '4',
        };
        const queryParams = new URLSearchParams({ format, ...commonFlags }).toString();
        const squareParams = new URLSearchParams({ format: 'square', ...commonFlags }).toString();
        const landscapeParams = new URLSearchParams({ format: 'landscape', ...commonFlags }).toString();
        const storyCardUrl = `${origin}/api/share/story/${refEnc}.png?${queryParams}`;
        const storyCardSquareUrl = `${origin}/api/share/story/${refEnc}.png?${squareParams}`;
        const storyCardLandscapeUrl = `${origin}/api/share/story/${refEnc}.png?${landscapeParams}`;
        const quoteCardUrl = `${origin}/api/share/story/${refEnc}.png?format=${encodeURIComponent(format)}&style=quote&theme=${encodeURIComponent(theme)}&lyric=1&couplet=${resolved.selectedCoupletIndex}&v=4`;
        const qrCodeUrl = `${origin}/api/share/qr/${refEnc}.png?theme=${encodeURIComponent(theme)}&v=4`;
        const ogImageUrl = `${origin}/api/share/og/${refEnc}.png?v=4`;
        res.setHeader('Cache-Control', 'no-store');
        return sendApiOk(res, {
          success: true,
          kind: resolved.kind,
          format,
          style: effectiveStyle,
          theme,
          shareUrl: resolved.shareUrl,
          shareText: `${resolved.title} · ${resolved.subtitle}\nشنیدن در ${resolved.siteName}:\n${resolved.shareUrl}`,
          ogImageUrl,
          storyCardUrl,
          storyCardSquareUrl,
          storyCardLandscapeUrl,
          quoteCardUrl,
          qrCodeUrl,
          studio: {
            formats: STORY_FORMAT_PRESETS,
            styles: STORY_STYLE_PRESETS,
            themes: STORY_THEME_PRESETS,
            supportsQr: true,
            hasLyrics: resolved.couplets.length > 0,
            isSynced: resolved.isSynced,
            coupletCount: resolved.couplets.length,
            selectedCoupletIndex: resolved.selectedCoupletIndex,
            couplets: resolved.coupletItems,
            storyCardUrlTemplate: `${origin}/api/share/story/${refEnc}.png?format={format}&style={style}&theme={theme}&qr={qr}&lyric={lyric}&couplet={couplet}&v=4`,
            quoteCardUrlTemplate: `${origin}/api/share/story/${refEnc}.png?format={format}&style=quote&theme={theme}&qr={qr}&lyric=1&couplet={couplet}&v=4`,
            qrCodeUrlTemplate: `${origin}/api/share/qr/${refEnc}.png?theme={theme}&size=512&v=4`,
          },
          preview: {
            title: resolved.title,
            subtitle: resolved.subtitle,
            ogImageUrl,
            storyCardUrl,
            storyCardSquareUrl,
            storyCardLandscapeUrl,
            quoteCardUrl,
            qrCodeUrl,
          },
        });
      }

      const png = await renderShareStoryCardPng({
        cacheKey: `${resolved.cacheKey}:${effectiveStyle}:${effectiveIncludeLyric ? resolved.lyricLines.join('|') : 'no_lyric'}`,
        format,
        cardStyle: effectiveStyle,
        theme,
        title: resolved.title,
        subtitle: resolved.subtitle,
        shareUrl: resolved.shareUrl,
        siteName: resolved.siteName,
        includeQr,
        lyricLines: effectiveIncludeLyric ? resolved.lyricLines : [],
        coverBuffer: resolved.coverBuffer,
        coverFullPath: resolved.coverFullPath,
      });

      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=600, stale-while-revalidate=86400');
      if (String(req.query.download || '') === '1') {
        const safeSlug = rawParam.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 36) || 'khime';
        res.setHeader('Content-Disposition', `attachment; filename="khime-${effectiveStyle}-${format}-${safeSlug}.png"`);
      }
      return res.status(200).send(png);
    } catch (err) {
      console.error('[GET /api/share/story/:ref]', err);
      return sendApiError(res, 500, 'internal', 'Failed to render story card');
    }
  };

  app.get('/api/share/story/:ref', handleRenderStoryCard);
  app.get('/api/share/story/*', handleRenderStoryCard);
  app.get('/api/share/card/:ref', handleRenderStoryCard);
  app.get('/api/share/card/*', handleRenderStoryCard);
  // =========================================================================
  // 5. Helper: Resolve any share payload to a rich unified JSON response
  // =========================================================================
  const buildUnifiedResolvedResponse = async (req: Request, res: Response, record: UniversalShareRecord) => {
    const settings = await loadSeoSettings(store).catch(() => null);
    const origin = resolveSiteOrigin(req, settings);
    const siteName = settings?.siteName || 'خیمه';
    const links = buildUniversalShareLinks({ origin, record });
    const shareText = formatUniversalShareText(record, links.shareUrl, siteName);

    if (record.kind === 'track') {
      await reloadMusicIndexFromCacheIfStale();
      const candidate = record.trackId || record.trackPath || record.slug || '';
      const matched = lookupCatalogTrack(candidate) || matchTrackBySlugOrRef(getMusicIndex(), candidate, { allowRawPath: true });
      if (!matched) return null;
      const hydrated = await ensureTrackIdentity(matched);
      const basePayload = await buildPublicTrackPayload(hydrated);
      const trackId = isTrackId(hydrated?.trackId) ? String(hydrated.trackId) : record.trackId;
      const signedStream = buildSignedStreamUrl(req, origin, trackId || record.code);
      if (signedStream) issuePlaybackCookie(req, res);
      const safeLinks = signedStream ? { ...links, streamUrl: signedStream } : links;
      const cleanTrackObj = sanitizeTrackForShare(req, basePayload.track);
      const cleanRelated = Array.isArray(basePayload.relatedTracks)
        ? basePayload.relatedTracks.map((t: any) => sanitizeTrackForShare(req, t))
        : undefined;
      const cleanLatest = Array.isArray(basePayload.latestTracks)
        ? basePayload.latestTracks.map((t: any) => sanitizeTrackForShare(req, t))
        : undefined;
      return {
        success: true,
        kind: 'track' as const,
        code: record.code,
        shareCode: record.code,
        ...(trackId ? { trackId } : {}),
        ...(hydrated?.mediaAssetId ? { mediaAssetId: hydrated.mediaAssetId } : {}),
        links: safeLinks,
        shareText,
        ...basePayload,
        ...(cleanRelated ? { relatedTracks: cleanRelated } : {}),
        ...(cleanLatest ? { latestTracks: cleanLatest } : {}),
        track: {
          ...cleanTrackObj,
          ...(trackId ? { trackId } : {}),
          ...(hydrated?.mediaAssetId ? { mediaAssetId: hydrated.mediaAssetId } : {}),
          slug: basePayload.slug,
          ...(signedStream ? { streamUrl: signedStream } : {}),
          coverUrl: hydrated?.hasCover ? links.coverUrl : null,
        },
      };
    }

    if (record.kind === 'playlist') {
      const authUser = getAuthUser ? getAuthUser(req) : req.session?.user;
      const viewer = authUser?.username || req.session?.user?.username;
      const resolvedPl = await resolvePlaylistForShare({
        scope: record.playlistScope || 'public',
        owner: record.playlistOwner || 'public',
        playlistId: record.playlistId || record.playlistName,
        name: record.playlistName || record.title,
        viewerUsername: viewer,
        isAdmin: Boolean(req.session?.adminRole),
        allowPrivateUnlisted: Boolean(record.createdBy),
      });
      if (resolvedPl.status !== 'ok') {
        return {
          success: true,
          kind: 'playlist' as const,
          code: record.code,
          shareCode: record.code,
          scope: record.playlistScope || 'public',
          owner: record.playlistOwner || 'public',
          playlistId: record.playlistId || record.playlistName,
          name: record.playlistName || record.title || record.playlistId,
          coverUrl: formatAbsoluteCover(record.coverUrl, origin),
          trackCount: record.trackCount || 0,
          playlist: {
            id: record.playlistId || record.playlistName,
            name: record.playlistName || record.title || record.playlistId,
            owner: record.playlistOwner || 'public',
            scope: record.playlistScope || 'public',
            cover: formatAbsoluteCover(record.coverUrl, origin),
            tracks: [],
          },
          tracks: [],
          links,
          shareText,
        };
      }
      const okPl = resolvedPl as Extract<ResolvedSharePlaylistResult, { status: 'ok' }>;
      const enrichedTracks = enrichTracksForShare(req, okPl.tracks, origin);
      const absCover = formatAbsoluteCover(okPl.cover || record.coverUrl, origin);
      return {
        success: true,
        kind: 'playlist' as const,
        code: record.code,
        shareCode: record.code,
        scope: okPl.scope,
        owner: okPl.owner,
        playlistId: okPl.playlistId,
        ...(okPl.curatorId ? { curatorId: okPl.curatorId } : {}),
        name: okPl.name,
        ...(okPl.description ? { description: okPl.description } : {}),
        coverUrl: absCover,
        trackCount: enrichedTracks.length,
        playlist: {
          id: okPl.playlistId,
          name: okPl.name,
          owner: okPl.owner,
          scope: okPl.scope,
          ...(okPl.curatorId ? { curatorId: okPl.curatorId } : {}),
          ...(okPl.description ? { description: okPl.description } : {}),
          cover: absCover,
          isPublic: okPl.isPublic,
          trackCount: enrichedTracks.length,
          tracks: enrichedTracks,
        },
        tracks: enrichedTracks,
        links,
        shareText,
      };
    }

    if (record.kind === 'album') {
      const albName = record.albumName || record.title || '';
      const resolvedAlb = await resolvePlaylistForShare({
        scope: 'album',
        owner: 'public-album',
        playlistId: albName,
        name: albName,
      });
      const enrichedTracks = resolvedAlb.status === 'ok' ? enrichTracksForShare(req, resolvedAlb.tracks, origin) : [];
      const absCover = formatAbsoluteCover(
        (resolvedAlb.status === 'ok' ? resolvedAlb.cover : null) || record.coverUrl,
        origin,
      );
      return {
        success: true,
        kind: 'album' as const,
        code: record.code,
        shareCode: record.code,
        scope: 'album',
        owner: 'public-album',
        playlistId: resolvedAlb.status === 'ok' ? resolvedAlb.playlistId : albName,
        name: resolvedAlb.status === 'ok' ? resolvedAlb.name : albName,
        coverUrl: absCover,
        trackCount: enrichedTracks.length,
        playlist: {
          id: resolvedAlb.status === 'ok' ? resolvedAlb.playlistId : albName,
          name: resolvedAlb.status === 'ok' ? resolvedAlb.name : albName,
          owner: 'public-album',
          scope: 'album',
          cover: absCover,
          isPublic: true,
          trackCount: enrichedTracks.length,
          tracks: enrichedTracks,
        },
        tracks: enrichedTracks,
        links,
        shareText,
      };
    }

    if (record.kind === 'artist') {
      const uname = record.artistUsername || '';
      const row = await resolveUserRowByIdentifier(store, uname).catch(() => null);
      const profile = (row?.profile || {}) as Record<string, unknown>;
      const handle = row ? safeSeoHandle(safePublicUsername(profile, row.username)) || row.username : uname;
      return {
        success: true,
        kind: 'artist' as const,
        code: record.code,
        shareCode: record.code,
        username: handle,
        displayName: row ? publicStageName(profile, handle) : record.title || uname,
        isArtist: row ? isArtistUser(profile) : true,
        verified: row ? Boolean(getArtistVerification(profile)) : false,
        links,
        shareText,
      };
    }

    if (record.kind === 'namayeh') {
      const catalog = await loadNamayehCatalog(store).catch(() => ({ items: [] as any[] }));
      const item = (catalog.items || []).find((v: any) => String(v?.id || '') === String(record.namayehId || ''));
      return {
        success: true,
        kind: 'namayeh' as const,
        code: record.code,
        shareCode: record.code,
        namayehId: record.namayehId,
        item: item || null,
        links,
        shareText,
      };
    }

    return null;
  };

  /** Mint/reuse a universal playlist share bundle from any ref (folder, daily:, curatorId, pl-xxxx, or shareCode). */
  const resolveAndMintPlaylistBundle = async (req: Request, res: Response, ref: string) => {
    const clean = strField(ref, 400);
    if (!clean) return null;
    const settings = await loadSeoSettings(store).catch(() => null);
    const origin = resolveSiteOrigin(req, settings);
    const map = await loadUniversalShareMap(store);

    if (isShareCodeFormat(clean)) {
      const hit = map[clean.toUpperCase()];
      if (hit && (hit.kind === 'playlist' || hit.kind === 'album')) {
        return buildUnifiedResolvedResponse(req, res, hit);
      }
    }

    let owner = 'public';
    let pid = clean;
    let scope: 'public' | 'album' | 'user' = 'public';

    if (/^pl-/i.test(clean) && resolvePlaylistShortCode) {
      const short = await resolvePlaylistShortCode(clean).catch(() => null);
      if (short) {
        owner = short.owner;
        pid = short.id;
        scope = owner === 'public-album' ? 'album' : SYSTEM_PLAYLIST_OWNERS.has(owner) ? 'public' : 'user';
      }
    } else if (clean.includes(':')) {
      const idx = clean.indexOf(':');
      const left = clean.slice(0, idx);
      const right = clean.slice(idx + 1);
      if (left !== 'daily' && left !== 'curated') {
        owner = left;
        pid = right;
        scope = owner === 'public-album' ? 'album' : SYSTEM_PLAYLIST_OWNERS.has(owner) ? 'public' : 'user';
      }
    }

    const authUser = getAuthUser ? getAuthUser(req) : req.session?.user;
    const resolvedPl = await resolvePlaylistForShare({
      scope,
      owner,
      playlistId: pid,
      name: pid,
      viewerUsername: authUser?.username,
      isAdmin: Boolean(req.session?.adminRole),
    });
    if (resolvedPl.status !== 'ok') return null;

    const targetKey = buildCanonicalTargetKey({
      kind: 'playlist',
      playlistScope: resolvedPl.scope,
      playlistOwner: resolvedPl.owner,
      playlistId: resolvedPl.playlistId,
    });
    let record = findShareByTargetKey(map, targetKey);
    if (!record) {
      let code = generateUniversalShareCode();
      while (map[code]) code = generateUniversalShareCode();
      record = {
        code,
        targetKey,
        kind: 'playlist',
        playlistOwner: resolvedPl.owner,
        playlistId: resolvedPl.playlistId,
        playlistScope: resolvedPl.scope,
        playlistName: resolvedPl.name,
        curatorId: resolvedPl.curatorId,
        coverUrl: resolvedPl.cover || undefined,
        trackCount: resolvedPl.tracks.length,
        title: resolvedPl.name,
        subtitle: resolvedPl.scope === 'album' ? 'آلبوم' : 'پلی‌لیست',
        createdAt: Date.now(),
        sourcePlatform: 'api',
        clicks: 0,
      };
      map[code] = record;
      await saveUniversalShareMap(store, map);
    }
    const enrichedTracks = enrichTracksForShare(req, resolvedPl.tracks, origin);
    const links = buildUniversalShareLinks({ origin, record });
    const siteName = settings?.siteName || 'خیمه';
    const shareText = formatUniversalShareText(record, links.shareUrl, siteName);
    const absCover = formatAbsoluteCover(resolvedPl.cover || record.coverUrl, origin);
    return {
      success: true,
      kind: 'playlist' as const,
      code: record.code,
      shareCode: record.code,
      scope: resolvedPl.scope,
      owner: resolvedPl.owner,
      playlistId: resolvedPl.playlistId,
      ...(resolvedPl.curatorId ? { curatorId: resolvedPl.curatorId } : {}),
      name: resolvedPl.name,
      ...(resolvedPl.description ? { description: resolvedPl.description } : {}),
      coverUrl: absCover,
      trackCount: enrichedTracks.length,
      playlist: {
        id: resolvedPl.playlistId,
        name: resolvedPl.name,
        owner: resolvedPl.owner,
        scope: resolvedPl.scope,
        ...(resolvedPl.curatorId ? { curatorId: resolvedPl.curatorId } : {}),
        ...(resolvedPl.description ? { description: resolvedPl.description } : {}),
        cover: absCover,
        isPublic: resolvedPl.isPublic,
        trackCount: enrichedTracks.length,
        tracks: enrichedTracks,
      },
      tracks: enrichedTracks,
      links,
      shareText,
    };
  };

  // =========================================================================
  // 6. GET /api/share/track/:ref — Dedicated Track Share Resolver
  //    Accepts shareCode, trackId (trk_...), mediaAssetId (med_...), or SEO slug
  // =========================================================================
  app.get('/api/share/track/:ref', shareResolveLimiter, async (req, res) => {
    try {
      const ref = strField(req.params.ref, 600);
      if (!ref) return sendApiError(res, 400, 'bad_request', 'Track reference required');

      const resolved = await resolveTrackByAnyRef(ref);
      if (!resolved) {
        return sendApiError(res, 404, 'not_found', 'Track not found');
      }

      const { hydratedTrack, trackId, mediaAssetId, record, links, shareText } = await buildTrackShareBundle(
        req,
        resolved.track,
        resolved.shareRecord,
      );
      const basePayload = await buildPublicTrackPayload(hydratedTrack);
      const settings = await loadSeoSettings(store).catch(() => null);
      const origin = resolveSiteOrigin(req, settings);
      const signedStream = buildSignedStreamUrl(req, origin, trackId || record.code);
      if (signedStream) issuePlaybackCookie(req, res);
      const safeLinks = signedStream ? { ...links, streamUrl: signedStream } : links;
      const cleanTrackObj = sanitizeTrackForShare(req, basePayload.track);
      const cleanRelated = Array.isArray(basePayload.relatedTracks)
        ? basePayload.relatedTracks.map((t: any) => sanitizeTrackForShare(req, t))
        : undefined;
      const cleanLatest = Array.isArray(basePayload.latestTracks)
        ? basePayload.latestTracks.map((t: any) => sanitizeTrackForShare(req, t))
        : undefined;

      return sendApiOk(res, {
        success: true,
        kind: 'track',
        code: record.code,
        shareCode: record.code,
        ...(trackId ? { trackId } : {}),
        ...(mediaAssetId ? { mediaAssetId } : {}),
        links: safeLinks,
        shareText,
        ...basePayload,
        ...(cleanRelated ? { relatedTracks: cleanRelated } : {}),
        ...(cleanLatest ? { latestTracks: cleanLatest } : {}),
        track: {
          ...cleanTrackObj,
          ...(trackId ? { trackId } : {}),
          ...(mediaAssetId ? { mediaAssetId } : {}),
          slug: basePayload.slug,
          ...(signedStream ? { streamUrl: signedStream } : {}),
          coverUrl: hydratedTrack?.hasCover ? links.coverUrl : null,
        },
      });
    } catch (err) {
      console.error('[GET /api/share/track/:ref]', err);
      return sendApiError(res, 500, 'internal', 'Failed to resolve shared track');
    }
  });

  // =========================================================================
  // 6b. GET /api/share/playlist/:ref — Dedicated Playlist Share Resolver
  //     Accepts shareCode, pl-xxxx short code, folder name, curatorId, or owner:id
  // =========================================================================
  app.get('/api/share/playlist/:ref', shareResolveLimiter, async (req, res) => {
    try {
      const ref = strField(req.params.ref, 400);
      if (!ref) return sendApiError(res, 400, 'bad_request', 'شناسه پلی‌لیست الزامی است.');

      const payload = await resolveAndMintPlaylistBundle(req, res, ref);
      if (!payload) {
        return sendApiError(res, 404, 'not_found', 'پلی‌لیست مورد نظر یافت نشد.');
      }
      return sendApiOk(res, payload);
    } catch (err) {
      console.error('[GET /api/share/playlist/:ref]', err);
      return sendApiError(res, 500, 'internal', 'خطا در بازیابی پلی‌لیست');
    }
  });

  // =========================================================================
  // 7. GET /api/share/resolve — Unified Query Resolver (backward-compatible + enhanced)
  // =========================================================================
  app.get('/api/share/resolve', shareResolveLimiter, async (req, res) => {
    try {
      let kind = strField(req.query.kind, 40).toLowerCase();
      const ref = strField(req.query.ref, 600);
      if (!ref) {
        return sendApiError(res, 400, 'bad_request', 'ref is required');
      }

      // If kind is omitted OR kind === 'code', auto-detect from shareCode / trk_ / med_
      if (!kind || kind === 'code' || kind === 'share') {
        if (isShareCodeFormat(ref)) {
          const map = await loadUniversalShareMap(store);
          const entry = map[ref.toUpperCase()];
          if (entry) {
            const payload = await buildUnifiedResolvedResponse(req, res, entry);
            if (payload) return sendApiOk(res, payload);
          }
        }
        if (ref.toLowerCase().startsWith('trk_') || ref.toLowerCase().startsWith('med_')) {
          kind = 'track';
        } else if (!kind) {
          kind = 'track';
        }
      }

      if (kind === 'track') {
        const resolved = await resolveTrackByAnyRef(ref);
        if (!resolved) return res.status(404).json({ error: 'Track not found' });
        const { hydratedTrack, trackId, mediaAssetId, record, links, shareText } = await buildTrackShareBundle(
          req,
          resolved.track,
          resolved.shareRecord,
        );
        const payload = await buildPublicTrackPayload(hydratedTrack);
        const settings = await loadSeoSettings(store).catch(() => null);
        const origin = resolveSiteOrigin(req, settings);
        const signedStream = buildSignedStreamUrl(req, origin, trackId || record.code);
        if (signedStream) issuePlaybackCookie(req, res);
        const safeLinks = signedStream ? { ...links, streamUrl: signedStream } : links;
        const cleanTrackObj = sanitizeTrackForShare(req, payload.track);
        const cleanRelated = Array.isArray(payload.relatedTracks)
          ? payload.relatedTracks.map((t: any) => sanitizeTrackForShare(req, t))
          : undefined;
        const cleanLatest = Array.isArray(payload.latestTracks)
          ? payload.latestTracks.map((t: any) => sanitizeTrackForShare(req, t))
          : undefined;
        return res.json({
          success: true,
          kind: 'track',
          code: record.code,
          shareCode: record.code,
          ...(trackId ? { trackId } : {}),
          ...(mediaAssetId ? { mediaAssetId } : {}),
          links: safeLinks,
          shareText,
          ...payload,
          ...(cleanRelated ? { relatedTracks: cleanRelated } : {}),
          ...(cleanLatest ? { latestTracks: cleanLatest } : {}),
          track: {
            ...cleanTrackObj,
            ...(trackId ? { trackId } : {}),
            ...(mediaAssetId ? { mediaAssetId } : {}),
            slug: payload.slug,
            ...(signedStream ? { streamUrl: signedStream } : {}),
            coverUrl: hydratedTrack?.hasCover ? links.coverUrl : null,
          },
        });
      }

      if (kind === 'artist') {
        const row = await resolveUserRowByIdentifier(store, ref).catch(() => null);
        if (row) {
          const profile = (row.profile || {}) as Record<string, unknown>;
          const handle = safeSeoHandle(safePublicUsername(profile, row.username));
          return res.json({
            kind: 'artist',
            username: handle || safePublicUsername(profile, row.username),
            displayName: publicStageName(profile, handle),
            isArtist: isArtistUser(profile),
            verified: Boolean(getArtistVerification(profile)),
          });
        }
        const byName = await resolveArtistUsername(store, ref).catch(() => null);
        if (byName) {
          const resolvedRow = await resolveUserRowByIdentifier(store, byName).catch(() => null);
          const profile = (resolvedRow?.profile || {}) as Record<string, unknown>;
          const handle = safeSeoHandle(safePublicUsername(profile, resolvedRow?.username || byName));
          return res.json({
            kind: 'artist',
            username: handle || byName,
            displayName: resolvedRow ? publicStageName(profile, handle) : ref,
            isArtist: true,
            verified: Boolean(getArtistVerification(profile)),
          });
        }
        return res.status(404).json({ error: 'Artist not found' });
      }

      if (kind === 'user') {
        const row = await resolveUserRowByIdentifier(store, ref).catch(() => null);
        if (!row) return res.status(404).json({ error: 'User not found' });
        const profile = (row.profile || {}) as Record<string, unknown>;
        if (!isProfilePublic(profile, row.username)) {
          return res.status(404).json({ error: 'User not found' });
        }
        const handle = safeSeoHandle(safePublicUsername(profile, row.username));
        return res.json({
          kind: 'user',
          username: handle || safePublicUsername(profile, row.username),
          displayName: String(profile.displayName || handle),
        });
      }

      if (kind === 'playlist') {
        const [scope, ...rest] = ref.split(':');
        const name = rest.join(':');
        if (!scope || !name) return res.status(400).json({ error: 'Invalid playlist ref' });
        return res.json({ kind: 'playlist', scope, name });
      }

      if (kind === 'album') {
        return res.json({ kind: 'album', name: ref });
      }

      if (kind === 'namayeh') {
        const catalog = await loadNamayehCatalog(store).catch(() => ({ items: [] as any[] }));
        const item = (catalog.items || []).find((v: any) => String(v?.id || '') === ref);
        if (!item) return res.status(404).json({ error: 'Namayeh not found' });
        return res.json({ kind: 'namayeh', namayehId: item.id, item });
      }

      if (kind === 'playlist-code') {
        const code = ref.toUpperCase().trim();
        const map = await loadPlaylistShareMap();
        const entry = map[code];
        if (entry) {
          return res.json({
            kind: 'playlist',
            code,
            scope: entry.scope,
            name: entry.name,
            path: entry.path,
            owner: entry.owner,
            playlistId: entry.playlistId,
          });
        }
        // Fallback to universal_share_links
        const uMap = await loadUniversalShareMap(store);
        const uEntry = uMap[code];
        if (uEntry && uEntry.kind === 'playlist') {
          return res.json({
            kind: 'playlist',
            code,
            scope: uEntry.playlistScope || 'public',
            name: uEntry.playlistName || uEntry.playlistId,
            owner: uEntry.playlistOwner || 'public',
            playlistId: uEntry.playlistId,
          });
        }
        return res.status(404).json({ error: 'Share code not found' });
      }

      return res.status(400).json({ error: 'Unsupported share kind' });
    } catch (err) {
      console.error('[GET /api/share/resolve]', err);
      return sendApiError(res, 500, 'internal', 'Failed to resolve share');
    }
  });

  // =========================================================================
  // 8. POST /api/share/playlist & GET /api/share/playlist — Legacy Playlist Share Code (public/album open)
  // =========================================================================
  const handleLegacyPlaylistShare = async (
    req: Request,
    res: Response,
    body: { owner?: unknown; id?: unknown; name?: unknown; path?: unknown; scope?: unknown },
  ) => {
    const owner = String(body.owner || '').trim();
    const name = String(body.name || body.id || '').trim();
    if (!name) return res.status(400).json({ error: 'Playlist name required' });

    let scope: 'public' | 'album' | 'user' = 'public';
    if (body.scope === 'album' || owner === 'public-album') scope = 'album';
    else if (owner && !SYSTEM_PLAYLIST_OWNERS.has(owner)) scope = 'user';

    const authUser = getAuthUser ? getAuthUser(req) : req.session?.user;
    if (scope === 'user') {
      const resolvedPl = await resolvePlaylistForShare({
        scope: 'user',
        owner,
        playlistId: String(body.id || name),
        name,
        viewerUsername: authUser?.username,
        isAdmin: Boolean(req.session?.adminRole),
      }).catch(() => ({ status: 'not_found' as const }));
      if (resolvedPl.status === 'forbidden') {
        return res.status(authUser?.username ? 403 : 401).json({ error: 'Authentication required for private playlist share' });
      }
    }

    const { generatePlaylistShareCode } = await import('../services/playlistShare');
    const map = await loadPlaylistShareMap();
    let code = generatePlaylistShareCode();
    while (map[code]) code = generatePlaylistShareCode();

    map[code] = {
      code,
      scope,
      name,
      path: body.path ? String(body.path) : undefined,
      owner: owner || undefined,
      playlistId: body.id ? String(body.id) : undefined,
      createdAt: Date.now(),
      createdBy: authUser?.username || 'guest',
    };
    await savePlaylistShareMap(map);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ code, scope, name });
  };

  app.post('/api/share/playlist', shareCreateLimiter, async (req, res) => {
    return handleLegacyPlaylistShare(req, res, (req.body || {}) as Record<string, unknown>);
  });

  app.get('/api/share/playlist', shareCreateLimiter, async (req, res) => {
    return handleLegacyPlaylistShare(req, res, (req.query || {}) as Record<string, unknown>);
  });

  // =========================================================================
  // 9. GET /api/share/:ref — Universal Single-Endpoint Resolver
  //    Accepts shareCode (K7M4P9X2), trackId (trk_...), mediaAssetId (med_...),
  //    or SEO slug. Increments share click counter on shareCode lookups.
  // =========================================================================
  app.get('/api/share/:ref', shareResolveLimiter, async (req, res) => {
    try {
      const ref = strField(req.params.ref, 600);
      if (!ref) {
        return sendApiError(res, 400, 'bad_request', 'شناسه اشتراک‌گذاری الزامی است.');
      }

      if (isShareCodeFormat(ref)) {
        const upper = ref.toUpperCase();
        const map = await loadUniversalShareMap(store);
        const entry = map[upper];
        if (entry) {
          entry.clicks = (Number(entry.clicks) || 0) + 1;
          entry.lastAccessedAt = Date.now();
          void saveUniversalShareMap(store, map).catch(() => undefined);

          const payload = await buildUnifiedResolvedResponse(req, res, entry);
          if (!payload) {
            return sendApiError(res, 404, 'not_found', 'محتوای اشتراک‌گذاری شده دیگر در دسترس نیست.');
          }
          res.setHeader('Cache-Control', 'no-cache');
          return sendApiOk(res, payload);
        }
      }

      // Direct trackId / mediaAssetId / slug lookup
      const resolvedTrack = await resolveTrackByAnyRef(ref);
      if (resolvedTrack) {
        const { hydratedTrack, trackId, mediaAssetId, record, links, shareText } = await buildTrackShareBundle(
          req,
          resolvedTrack.track,
          resolvedTrack.shareRecord,
        );
        const basePayload = await buildPublicTrackPayload(hydratedTrack);
        const settings = await loadSeoSettings(store).catch(() => null);
        const origin = resolveSiteOrigin(req, settings);
        const signedStream = buildSignedStreamUrl(req, origin, trackId || record.code);
        if (signedStream) issuePlaybackCookie(req, res);
        const safeLinks = signedStream ? { ...links, streamUrl: signedStream } : links;
        const cleanTrackObj = sanitizeTrackForShare(req, basePayload.track);
        const cleanRelated = Array.isArray(basePayload.relatedTracks)
          ? basePayload.relatedTracks.map((t: any) => sanitizeTrackForShare(req, t))
          : undefined;
        const cleanLatest = Array.isArray(basePayload.latestTracks)
          ? basePayload.latestTracks.map((t: any) => sanitizeTrackForShare(req, t))
          : undefined;
        return sendApiOk(res, {
          success: true,
          kind: 'track',
          code: record.code,
          shareCode: record.code,
          ...(trackId ? { trackId } : {}),
          ...(mediaAssetId ? { mediaAssetId } : {}),
          links: safeLinks,
          shareText,
          ...basePayload,
          ...(cleanRelated ? { relatedTracks: cleanRelated } : {}),
          ...(cleanLatest ? { latestTracks: cleanLatest } : {}),
          track: {
            ...cleanTrackObj,
            ...(trackId ? { trackId } : {}),
            ...(mediaAssetId ? { mediaAssetId } : {}),
            slug: basePayload.slug,
            ...(signedStream ? { streamUrl: signedStream } : {}),
            coverUrl: hydratedTrack?.hasCover ? links.coverUrl : null,
          },
        });
      }

      // Direct playlist fallback (pl-xxxx, curatorId, folder name, or legacy playlist code)
      const resolvedPl = await resolveAndMintPlaylistBundle(req, res, ref);
      if (resolvedPl) {
        return sendApiOk(res, resolvedPl);
      }

      return sendApiError(res, 404, 'not_found', 'لینک اشتراک‌گذاری یافت نشد یا منقضی شده است.');
    } catch (err) {
      console.error('[GET /api/share/:ref]', err);
      return sendApiError(res, 500, 'internal', 'خطا در بازیابی لینک اشتراک‌گذاری.');
    }
  });

  // =========================================================================
  // 10. GET /s/:ref — Cross-Platform Universal Short-Link Entry
  //     - JSON API callers (?format=json or Accept: application/json) receive JSON
  //     - Web browsers & social bots pass through to Vite/dist SSR HTML (with OG
  //       & Android App Links meta tags injected by seoService)
  // =========================================================================
  app.get('/s/:ref', shareResolveLimiter, async (req, res, next) => {
    const accept = String(req.headers.accept || '').toLowerCase();
    const wantsJson =
      req.query.format === 'json' ||
      (accept.includes('application/json') && !accept.includes('text/html'));
    if (!wantsJson) {
      return next();
    }
    const ref = strField(req.params.ref, 600);
    if (!ref) {
      return sendApiError(res, 400, 'bad_request', 'Share reference required');
    }
    if (isShareCodeFormat(ref)) {
      const map = await loadUniversalShareMap(store);
      const entry = map[ref.toUpperCase()];
      if (entry) {
        const payload = await buildUnifiedResolvedResponse(req, res, entry);
        if (payload) return sendApiOk(res, payload);
      }
    }
    const resolvedTrack = await resolveTrackByAnyRef(ref);
    if (resolvedTrack) {
      const { hydratedTrack, trackId, mediaAssetId, record, links, shareText } = await buildTrackShareBundle(
        req,
        resolvedTrack.track,
        resolvedTrack.shareRecord,
      );
      const basePayload = await buildPublicTrackPayload(hydratedTrack);
      const settings = await loadSeoSettings(store).catch(() => null);
      const origin = resolveSiteOrigin(req, settings);
      const signedStream = buildSignedStreamUrl(req, origin, trackId || record.code);
      if (signedStream) issuePlaybackCookie(req, res);
      const safeLinks = signedStream ? { ...links, streamUrl: signedStream } : links;
      const cleanTrackObj = sanitizeTrackForShare(req, basePayload.track);
      const cleanRelated = Array.isArray(basePayload.relatedTracks)
        ? basePayload.relatedTracks.map((t: any) => sanitizeTrackForShare(req, t))
        : undefined;
      const cleanLatest = Array.isArray(basePayload.latestTracks)
        ? basePayload.latestTracks.map((t: any) => sanitizeTrackForShare(req, t))
        : undefined;
      return sendApiOk(res, {
        success: true,
        kind: 'track',
        code: record.code,
        shareCode: record.code,
        ...(trackId ? { trackId } : {}),
        ...(mediaAssetId ? { mediaAssetId } : {}),
        links: safeLinks,
        shareText,
        ...basePayload,
        ...(cleanRelated ? { relatedTracks: cleanRelated } : {}),
        ...(cleanLatest ? { latestTracks: cleanLatest } : {}),
        track: {
          ...cleanTrackObj,
          ...(trackId ? { trackId } : {}),
          ...(mediaAssetId ? { mediaAssetId } : {}),
          slug: basePayload.slug,
          ...(signedStream ? { streamUrl: signedStream } : {}),
          coverUrl: hydratedTrack?.hasCover ? links.coverUrl : null,
        },
      });
    }
    const resolvedPl = await resolveAndMintPlaylistBundle(req, res, ref);
    if (resolvedPl) {
      return sendApiOk(res, resolvedPl);
    }
    return sendApiError(res, 404, 'not_found', 'Share link not found');
  });
}

// Keep unused express import referenced if strict
void express;
