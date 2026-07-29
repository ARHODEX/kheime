import express from 'express';
import path from 'path';
import fs from 'fs';
import sharp from 'sharp';
import multer from 'multer';
import { parseFile } from 'music-metadata';
import type { Server } from 'socket.io';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { bumpPlatformMetric } from '../services/platformAnalytics';
import { tryIncrementTrackPlayCount } from '../services/trackPlayStats';
import { detectClientDevice } from '../services/analyticsDevice';
import { requireUserSession, optionalUserSession, sanitizePublicProfile } from '../utils/auth';
import { sendApiError } from '../utils/http';
import { parseListQuery, paginateArray } from '../utils/apiPagination';
import { catalogPathFromLyricsClientInput, findLyricsEntry } from '../../src/shared/lyricsPath';
import {
  normalizeLrclibResponse,
  parseLrcSyncedBody,
  pickBestLrclibHit,
  plainTextFromSynced,
  type SyncedLyricLine,
} from '../utils/lyricsSync';
import {
  buildLyricsOvhUrl,
  buildLyricsTemplateVars,
  lrclibUrlForMode,
  type LrclibLookupMode,
  DEFAULT_LYRICS_SETTINGS,
  extractOvhLyricsText,
  fetchLyricsWithRoutes,
  maskSecretsInCommand,
  mergeLyricsSettings,
  validateLyricsRoutes,
  type LyricsFetchExecResult,
  type LyricsRouteFetchOutcome,
  type LyricsSettingsDoc,
} from '../services/lyricsFetcher';
import {
  loadHomeExploreCuration,
  resolveCatalogArtistDisplay,
  trackMatchesCatalogArtist,
} from '../services/homeExploreCuration';
import { buildGenreRowsFromRegistry, enrichGenreRowsWithCoverMosaic, loadCatalogGenreRegistry } from '../services/catalogGenreRegistry';
import {
  UPLOADED_MUSICS_PLAYLIST_ID,
  appendTrackToUploadedPlaylist,
  canSeeUploadedMusicsPlaylist,
  createUploadedMusicsPlaylist,
  ensureUploadedMusicsPlaylist,
  isUploadedMusicsPlaylist,
  removeTrackFromUploadedPlaylist,
} from '../../src/shared/uploadedPlaylist';
import {
  CURATED_DAILY_PREFIX,
  PUBLIC_ALBUM_PREFIX,
  PUBLIC_PLAYLIST_PREFIX,
  canSavePlaylistToLibrary,
  enrichSavedLibraryPlaylist,
  parseCuratorIdFromCatalogRef,
  playlistLibraryRef,
  preparePlaylistForLibrarySave,
  sameLibraryPlaylist,
  snapshotFromDailyBuilt,
  snapshotFromPublicAlbum,
  snapshotFromPublicPlaylist,
  syncCuratedDailyFavoritesAsync,
  type SavedLibraryPlaylist,
} from '../../src/shared/playlistLibraryRefs';
import { extractUserPreferredGenres, mergeUserPreferences } from '../services/userPreferences';
import { buildBrowseInitExploreExtras, fetchBrowseFeaturedArtists, fetchCatalogArtistsBrowse } from './registerHomeExploreAdminRoutes';
import { buildNewReleasesPlaylistPayload } from '../../src/shared/newReleasesPlaylist';
import { isArtistUser, isProfilePublic } from '../services/namayehStore';
import { logActivity } from './authRoutes';
import {
  loadSuggestionsConfig as loadSuggestionsConfigShared,
  buildDailySuggestionsPayload as buildDailySuggestionsPayloadShared,
  buildCuratedDailySnapshotForLibrary as buildCuratedDailySnapshotForLibraryShared,
  syncAllUsersCuratedLibraryPlaylists as syncAllUsersCuratedLibraryPlaylistsShared,
  buildCustomDailyPlaylist as buildCustomDailyPlaylistShared,
  resolveTrackByCatalogPath as resolveTrackByCatalogPathShared,
  resolveDailyPlaylistTracks as resolveDailyPlaylistTracksShared,
  ResolvedSuggestionsConfig,
  CustomDailyPlaylistConfig,
} from '../services/suggestionsHelper';
import { trackReleaseTimestamp } from '../services/latestUploads';

// Module-level so it can be invalidated from other route files
let _catalogArtistsCache: { data: unknown; ts: number; q: string } | null = null;
const _CATALOG_ARTISTS_TTL = 60_000;
export function invalidateCatalogArtistsCache(): void { _catalogArtistsCache = null; }

export interface MusicRoutesDeps {
  store: MontiboxDataStore;
  io: Server;
  storageDir: string;
  playlistsDir: string;
  albumsDir: string;
  getMusicIndex: () => any[];
  setMusicIndex: (tracks: any[]) => void;
  rebuildMusicIndexPathMap: () => void;
  lookupMusicIndexByRelativePath: (p: string) => any;
  reloadMusicIndexFromCacheIfStale: () => Promise<void>;
  getLoadingProgress: () => { progress: number; stage: string };
  getMusicIndexStatus: () => any;
  getApiScope: () => string;
  getServeWeb: () => boolean;
  isIndexing: () => boolean;
  indexMusic: (opts?: { quiet?: boolean }) => Promise<void>;
  scheduleMusicIndexSoon: () => void;
  indexSingleTrackFromFile: (p: string) => Promise<any>;
}

export function registerMusicRoutes(app: express.Express, deps: MusicRoutesDeps) {
  const {
    store,
    io,
    storageDir,
    playlistsDir,
    albumsDir,
    getMusicIndex,
    setMusicIndex,
    rebuildMusicIndexPathMap,
    lookupMusicIndexByRelativePath,
    reloadMusicIndexFromCacheIfStale,
    getLoadingProgress,
    getMusicIndexStatus,
    getApiScope,
    getServeWeb,
    isIndexing,
    indexMusic,
    scheduleMusicIndexSoon,
    indexSingleTrackFromFile,
  } = deps;

  const authenticate = requireUserSession;

  // Constants/Configs
  const SUGGEST_TRACKS_MIN = 8;
  const SUGGEST_TRACKS_MAX = 24;
  const SUGGEST_MIN_GENRE_TRACKS = 5;
  const SUGGEST_PLAYLIST_COUNT = 6;
  const TASTE_PLAYLIST_SIZE = 25;
  const PREFS_PLAYLIST_SIZE = 25;
  const TASTE_MIN_HISTORY = 5;

  const dailySuggestCache: Record<string, { generatedAt: number; payload: any }> = {};
  const tasteCache: Record<string, { generatedAt: number; payload: any }> = {};

  const userUpdateQueues = new Map<string, Promise<void>>();

  // Helper functions
  const prefsGenreSignature = (g: string[]) =>
    [...new Set((g || []).filter((x) => typeof x === 'string' && x.trim()))].sort().join('\u0000');

  const normalizeGenreKey = (g: string) => String(g || '').trim().toLowerCase();

  const buildPreferredGenreSet = (genres: string[]) =>
    new Set(genres.map(normalizeGenreKey).filter(Boolean));

  const trackMatchesPreferredGenres = (track: any, prefSet: Set<string>) => {
    if (!prefSet.size || !track) return false;
    const trackGenres: string[] = Array.isArray(track.genres) ? track.genres : [];
    if (trackGenres.some((g) => prefSet.has(normalizeGenreKey(g)))) return true;
    const cat = normalizeGenreKey(track.category || '');
    return Boolean(cat && prefSet.has(cat));
  };

  const filterTracksByPreferredGenres = (preferredGenres: string[]) => {
    const prefSet = buildPreferredGenreSet(preferredGenres);
    return getMusicIndex().filter((t) => trackMatchesPreferredGenres(t, prefSet));
  };

  const todayKey = () => {
    const d = new Date();
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  };

  const seededRng = (seed: number) => {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  const hashString = (input: string) => {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < input.length; i++) {
      h = Math.imul(h ^ input.charCodeAt(i), 16777619);
    }
    return h >>> 0;
  };

  const shuffleInPlace = <T,>(arr: T[], rng: () => number) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  };

  const slugify = (input: string) =>
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');

  const projectTrack = (track: any) => ({
    name: track.name,
    path: track.path,
    title: track.title,
    artist: track.artist,
    album: track.album,
    duration: track.duration,
    hasCover: track.hasCover,
    genres: track.genres,
  });

  const pickMosaic = (tracks: any[], count = 4) => {
    const result: string[] = [];
    const seenAlbums = new Set<string>();
    const seenPaths = new Set<string>();

    const albumKey = (t: any) => {
      const key = (t?.album || '').trim().toLowerCase();
      return key || `__no-album-${(t?.path || '').toLowerCase()}`;
    };

    // Pass 1: tracks with covers + unique album.
    for (const t of tracks) {
      if (!t?.path) continue;
      if (!t.hasCover) continue;
      const ak = albumKey(t);
      if (seenAlbums.has(ak)) continue;
      seenAlbums.add(ak);
      seenPaths.add(t.path);
      result.push(t.path);
      if (result.length >= count) return result;
    }

    // Pass 2: any track with cover (even repeating album) but unique path.
    for (const t of tracks) {
      if (!t?.path || seenPaths.has(t.path)) continue;
      if (!t.hasCover) continue;
      seenPaths.add(t.path);
      result.push(t.path);
      if (result.length >= count) return result;
    }

    // Pass 3: anything else with a unique path.
    for (const t of tracks) {
      if (!t?.path || seenPaths.has(t.path)) continue;
      seenPaths.add(t.path);
      result.push(t.path);
      if (result.length >= count) return result;
    }

    return result;
  };

  const PLAYLIST_FLAIR = [
    'Daily Mix', 'Heat', 'Pulse', 'Refuge', 'Late Night', 'Sunrise',
    'Throwback', 'Fresh Cuts', 'On Repeat', 'Mood Board', 'Slow Burn', 'Heavy Rotation',
  ];

  const buildGenrePlaylist = (
    genre: string,
    dayKey: string,
    opts?: {
      tracksMin?: number;
      tracksMax?: number;
      minGenreTracks?: number;
      seedExtra?: string;
    },
  ): any | null => {
    const minGenreTracks = opts?.minGenreTracks ?? SUGGEST_MIN_GENRE_TRACKS;
    const tracksMin = opts?.tracksMin ?? SUGGEST_TRACKS_MIN;
    const tracksMax = opts?.tracksMax ?? SUGGEST_TRACKS_MAX;
    const seedExtra = opts?.seedExtra ?? '';
    const matches = getMusicIndex().filter(t => Array.isArray(t.genres) && t.genres.includes(genre));
    if (matches.length < minGenreTracks) return null;

    const local = matches.slice();
    const rng = seededRng(hashString(`${dayKey}:${genre}:${seedExtra}`));
    shuffleInPlace(local, rng);

    const target = Math.min(
      tracksMax,
      Math.max(tracksMin, Math.floor(tracksMin + rng() * (tracksMax - tracksMin + 1))),
    );
    const tracks = local.slice(0, Math.min(target, local.length)).map(projectTrack);

    const flair = PLAYLIST_FLAIR[Math.floor(rng() * PLAYLIST_FLAIR.length)];
    const coverTrack = tracks.find((t: any) => t.hasCover) || tracks[0];
    const rawForMosaic = tracks.map((t: any) => getMusicIndex().find((x) => x.path === t.path)).filter(Boolean);
    const coverMosaic = pickMosaic(rawForMosaic, 4);

    return {
      id: `daily:${dayKey}:${slugify(genre)}`,
      kind: 'daily',
      name: `${genre} • ${flair}`,
      genre,
      description: `نوحه‌های تازه در سبک ${genre} — هر روز به‌روز می‌شود.`,
      coverPath: coverTrack?.hasCover ? coverTrack.path : null,
      coverMosaic,
      trackCount: tracks.length,
      tracks,
    };
  };

  const loadSuggestionsConfig = () => loadSuggestionsConfigShared(store);

  const buildDailySuggestionsPayload = (
    cfg?: ResolvedSuggestionsConfig,
    personalize?: { username: string; preferredGenres: string[] },
    opts?: { homeOnly?: boolean },
  ) => buildDailySuggestionsPayloadShared(store, getMusicIndex, cfg, personalize, opts);

  const buildCuratedDailySnapshotForLibrary = (
    curatorId: string,
    username?: string,
  ) => buildCuratedDailySnapshotForLibraryShared(store, getMusicIndex, curatorId, username);

  const buildCustomDailyPlaylist = (
    pl: any,
    dayKey: string,
    period: number,
    cfg: any,
    userSalt = '',
  ) => buildCustomDailyPlaylistShared(pl, dayKey, period, cfg, getMusicIndex, userSalt);

  const resolveTrackByCatalogPath = (rawPath: string) =>
    resolveTrackByCatalogPathShared(rawPath, getMusicIndex);

  const resolveLibraryPlaylistWithTracks = async (catalogRef: string, username: string) => {
    const ref = String(catalogRef || '').trim();
    if (!ref) return null;

    if (ref.startsWith(CURATED_DAILY_PREFIX)) {
      const curatorId = parseCuratorIdFromCatalogRef(ref);
      if (!curatorId) return null;
      const cfg = await loadSuggestionsConfig();
      const pl = cfg.customDailyPlaylists.find((c) => c.id === curatorId);
      if (!pl) return null;
      const dayKey = todayKey();
      const refreshMs = cfg.dailyRefreshMinutes * 60 * 1000;
      const period = Math.floor(Date.now() / refreshMs);
      const built = buildCustomDailyPlaylist(pl, dayKey, period, cfg, username);
      if (!built) return null;
      const snap = snapshotFromDailyBuilt(built as Record<string, unknown>, curatorId);
      return {
        ...snap,
        tracks: built.tracks,
        owner: 'montify-daily',
      };
    }

    if (ref.startsWith(PUBLIC_PLAYLIST_PREFIX)) {
      const folderPath = ref.slice(PUBLIC_PLAYLIST_PREFIX.length);
      const name = folderPath.replace(/^Playlists\//, '');
      const playlistPath = path.join(playlistsDir, name);
      if (!fs.existsSync(playlistPath)) return null;
      const files = fs
        .readdirSync(playlistPath)
        .filter((f) => MUSIC_FILE_EXTENSIONS.has(path.extname(f).toLowerCase()));
      const tracks = await Promise.all(
        files.map(async (f) => {
          const catalogPath = `Playlists/${name}/${f}`;
          const indexed = resolveTrackByCatalogPath(catalogPath);
          if (indexed) return projectTrack(indexed);
          const full = path.join(playlistPath, f);
          const stats = fs.statSync(full);
          let metadata: Record<string, unknown> = {};
          try {
            const m = await parseFile(full);
            metadata = {
              artist: m.common.artist,
              album: m.common.album,
              title: m.common.title,
              duration: m.format.duration,
              hasCover: !!m.common.picture?.[0],
            };
          } catch {
            /* ignore metadata errors */
          }
          return projectTrack({
            name: f,
            path: catalogPath,
            size: stats.size,
            modified: stats.mtime.getTime(),
            hasCover:
              Boolean(metadata.hasCover) ||
              fs.existsSync(path.join(playlistPath, f.replace(/\.[^.]+$/, '.jpg'))),
            ...metadata,
          });
        }),
      );
      return {
        ...snapshotFromPublicPlaylist({ name, path: folderPath }),
        tracks,
      };
    }

    if (ref.startsWith(PUBLIC_ALBUM_PREFIX)) {
      const folderPath = ref.slice(PUBLIC_ALBUM_PREFIX.length);
      const albumName = folderPath.replace(/^Albums\//, '');
      const albumPath = path.join(albumsDir, albumName);
      if (!fs.existsSync(albumPath)) return null;
      const files = fs
        .readdirSync(albumPath)
        .filter((f) => MUSIC_FILE_EXTENSIONS.has(path.extname(f).toLowerCase()));
      const tracks = await Promise.all(
        files.map(async (f) => {
          const catalogPath = `Albums/${albumName}/${f}`;
          const indexed = resolveTrackByCatalogPath(catalogPath);
          if (indexed) return projectTrack(indexed);
          const full = path.join(albumPath, f);
          const stats = fs.statSync(full);
          let metadata: Record<string, unknown> = {};
          try {
            const m = await parseFile(full);
            metadata = {
              artist: m.common.artist,
              album: m.common.album,
              title: m.common.title,
              duration: m.format.duration,
              hasCover: !!m.common.picture?.[0],
              trackNo: m.common.track?.no ?? null,
              discNo: m.common.disk?.no ?? null,
            };
          } catch {
            /* ignore metadata errors */
          }
          return projectTrack({
            name: f,
            path: catalogPath,
            size: stats.size,
            modified: stats.mtime.getTime(),
            hasCover:
              Boolean(metadata.hasCover) ||
              fs.existsSync(path.join(albumPath, f.replace(/\.[^.]+$/, '.jpg'))),
            ...metadata,
          });
        }),
      );
      tracks.sort((a: any, b: any) => {
        const da = a.discNo != null ? Number(a.discNo) : 0;
        const db = b.discNo != null ? Number(b.discNo) : 0;
        if (da !== db) return da - db;
        const ta = a.trackNo != null ? Number(a.trackNo) : 9999;
        const tb = b.trackNo != null ? Number(b.trackNo) : 9999;
        if (ta !== tb) return ta - tb;
        return String(a.name || '').localeCompare(String(b.name || ''), undefined, { numeric: true, sensitivity: 'base' });
      });
      const first = files[0];
      const cover = first ? `/api/cover?file=${encodeURIComponent(`Albums/${albumName}/${first}`)}` : null;
      return {
        ...snapshotFromPublicAlbum({ name: albumName, path: folderPath, cover }),
        tracks,
      };
    }

    return null;
  };

  const syncAllUsersCuratedLibraryPlaylists = () =>
    syncAllUsersCuratedLibraryPlaylistsShared(store, getMusicIndex);

  const normalizeUserFavoritePlaylists = async (username: string, favorites: unknown[]) => {
    const cfg = await loadSuggestionsConfig();
    const activeIds = new Set(cfg.customDailyPlaylists.map((c) => c.id));
    let synced = await syncCuratedDailyFavoritesAsync(favorites, activeIds, (curatorId) =>
      buildCuratedDailySnapshotForLibrary(curatorId, username),
    );
    return synced.map((item) => {
      if (!item || typeof item !== 'object') return item;
      return enrichSavedLibraryPlaylist(item as Record<string, unknown>);
    });
  };

  const getDb = () => {
    if (store.mongo) {
      return store.getClient().db(process.env.MONGO_DB_NAME || 'montibox');
    }
    return null;
  };

  const getFallbackPlaylists = (): any[] => {
    try {
      const items = fs.readdirSync(playlistsDir, { withFileTypes: true });
      return items
        .filter(item => item.isDirectory())
        .map(item => {
          const playlistPath = path.join(playlistsDir, item.name);
          let cover = null;
          const exts = ['.jpg', '.jpeg', '.png', '.webp'];
          for (const ext of exts) {
            if (fs.existsSync(path.join(playlistPath, 'cover' + ext))) {
              cover = `/api/stream?file=Playlists/${item.name}/cover${ext}`;
              break;
            }
          }
          return {
            name: item.name,
            path: "Playlists/" + item.name,
            cover,
            isPublic: true
          };
        });
    } catch {
      return [];
    }
  };

  const MUSIC_FILE_EXTENSIONS = new Set(['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma']);

  const enrichTrackDuration = (track: Record<string, unknown>) => {
    const d = track.duration;
    if (typeof d === 'number' && Number.isFinite(d) && d > 0) return track;
    const indexed = lookupMusicIndexByRelativePath(String(track.path || ''));
    const id = indexed?.duration;
    if (typeof id === 'number' && Number.isFinite(id) && id > 0) {
      return { ...track, duration: id };
    }
    return track;
  };

  async function sortedMusicFilesInAlbumFolder(albumPath: string): Promise<string[]> {
    if (!fs.existsSync(albumPath)) return [];
    const files = fs.readdirSync(albumPath).filter((f) => MUSIC_FILE_EXTENSIONS.has(path.extname(f).toLowerCase()));
    if (files.length === 0) return [];
    const enriched = await Promise.all(
      files.map(async (name) => {
        const fullPath = path.join(albumPath, name);
        try {
          const m = await parseFile(fullPath);
          const trackNo = m.common.track?.no ?? null;
          const discNo = m.common.disk?.no ?? null;
          return {
            name,
            trackNo: trackNo != null ? Number(trackNo) : 9999,
            discNo: discNo != null ? Number(discNo) : 0,
          };
        } catch {
          return { name, trackNo: 9999, discNo: 0 };
        }
      }),
    );
    enriched.sort((a, b) => {
      if (a.discNo !== b.discNo) return a.discNo - b.discNo;
      if (a.trackNo !== b.trackNo) return a.trackNo - b.trackNo;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });
    return enriched.map((x) => x.name);
  }

  const updateListeningDuration = async (username: string, songId: string, duration: number) => {
    const d = Number(duration);
    if (isNaN(d) || d <= 0) return;
    await store.incrementListeningDuration(username, songId, d);
    const secs = Math.min(3600, Math.floor(d));
    void bumpPlatformMetric(store, 'listenSeconds', secs).catch(() => undefined);
    try {
      const { bumpCampaignMetric, touchCampaignUser } = await import('../services/campaignAnalytics');
      void bumpCampaignMetric(store, 'listenSeconds', secs, { username }).catch(() => undefined);
      void touchCampaignUser(store, username, { kind: 'listen', isPlaying: true }).catch(() => undefined);
    } catch {
      /* optional while campaign analytics loads */
    }
  };

  // Profile Temp Upload Config
  const profileTempDir = store.mongo ? path.join(storageDir, 'profile-temp') : path.join(store.usersDir, 'temp');
  fs.mkdirSync(profileTempDir, { recursive: true });
  const PROFILE_PHOTO_MIN_BYTES = 8 * 1024;
  const PROFILE_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
  const profileUpload = multer({
    dest: profileTempDir,
    limits: { fileSize: PROFILE_PHOTO_MAX_BYTES },
    fileFilter: (_req, file, cb) => {
      if (!file.mimetype?.startsWith('image/')) {
        cb(new Error('invalid_image'));
        return;
      }
      cb(null, true);
    },
  });

  // User banner upload (applies to normal users and artists)
  const userBannerDir = path.join(storageDir, 'UserBanners');
  fs.mkdirSync(userBannerDir, { recursive: true });

  const DAILY_UPLOAD_LIMIT = Number(process.env.UPLOAD_DAILY_LIMIT || 5);
  const MAX_UPLOAD_BYTES = Number(process.env.UPLOAD_MAX_BYTES || 50 * 1024 * 1024);
  const USERS_MUSICS_DIR_NAME = 'Users-Musics';
  const usersMusicsDir = path.join(playlistsDir, USERS_MUSICS_DIR_NAME);
  fs.mkdirSync(usersMusicsDir, { recursive: true });

  const allowedAudioExts = ['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma'];
  const sanitizeFileName = (raw: string): string =>
    raw
      .replace(/[\\/]/g, '_')
      .replace(/[^a-zA-Z0-9._\-\u0600-\u06FF\u0750-\u077F\s]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);

  const trackUploadTempDir = path.join(storageDir, 'uploads', 'tracks-temp');
  fs.mkdirSync(trackUploadTempDir, { recursive: true });
  const trackUpload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, trackUploadTempDir),
      filename: (_req, file, cb) => cb(null, `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}-${sanitizeFileName(file.originalname)}`),
    }),
    limits: { fileSize: MAX_UPLOAD_BYTES },
  });

  const uploadsDir = path.join(storageDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const upload = multer({ dest: uploadsDir });

  type UploadLogEntry = {
    username: string;
    displayName: string;
    fileName: string;
    originalName: string;
    title: string;
    artist: string;
    album: string;
    duration: number;
    sizeBytes: number;
    path: string;
    uploadedAt: number;
  };
  type UploadLogShape = {
    uploads: UploadLogEntry[];
    byDate: Record<string, Record<string, number>>;
  };

  const emptyUploadLog = (): UploadLogShape => ({ uploads: [], byDate: {} });

  const pruneByDate = (byDate: UploadLogShape['byDate']) => {
    const keep = new Set<string>();
    const today = new Date();
    for (let i = 0; i < 35; i++) {
      const d = new Date(today);
      d.setUTCDate(today.getUTCDate() - i);
      keep.add(d.toISOString().slice(0, 10));
    }
    Object.keys(byDate).forEach((k) => { if (!keep.has(k)) delete byDate[k]; });
  };

  const loadUploadLog = async (): Promise<UploadLogShape> => {
    const log = (await store.loadAppDocument<UploadLogShape>('upload_log')) || emptyUploadLog();
    if (!log.uploads) log.uploads = [];
    if (!log.byDate) log.byDate = {};
    return log;
  };
  const saveUploadLog = async (log: UploadLogShape): Promise<void> => {
    log.uploads = log.uploads.slice(0, 500);
    pruneByDate(log.byDate);
    await store.saveAppDocument('upload_log', log);
  };

  const safeRenameSync = (src: string, dest: string) => {
    try {
      fs.renameSync(src, dest);
    } catch (err: any) {
      if (err.code === 'EXDEV') {
        fs.copyFileSync(src, dest);
        fs.unlinkSync(src);
      } else {
        throw err;
      }
    }
  };

  const dirSizeBytes = (root: string): number => {
    let total = 0;
    try {
      const stack = [root];
      while (stack.length) {
        const cur = stack.pop()!;
        if (!fs.existsSync(cur)) continue;
        const st = fs.statSync(cur);
        if (st.isFile()) { total += st.size; continue; }
        if (st.isDirectory()) {
          for (const name of fs.readdirSync(cur)) stack.push(path.join(cur, name));
        }
      }
    } catch { /* ignore */ }
    return total;
  };

  // Lyrics helpers
  type LyricsEntry = {
    text: string;
    kind?: 'plain' | 'synced';
    source?: 'lrclib' | 'lyrics.ovh' | 'manual' | null;
    syncedLines?: SyncedLyricLine[];
    lrclibId?: number | null;
    updatedBy: string;
    updatedAt: number;
    history: { username: string; at: number }[];
  };

  type LyricsSyncUsageDoc = { counts: Record<string, number> };

  const lyricsSyncDailyLimit = Math.max(1, Math.min(100, Number(process.env.LYRICS_SYNC_DAILY_LIMIT) || 10));

  const lyricsSyncUtcDay = () => new Date().toISOString().slice(0, 10);

  const loadLyricsSyncUsage = async (): Promise<LyricsSyncUsageDoc> => {
    const d = await store.loadAppDocument<LyricsSyncUsageDoc>('lyrics_sync_usage');
    return d && d.counts ? d : { counts: {} };
  };

  const loadLyricsSettingsDoc = async (): Promise<LyricsSettingsDoc> => {
    const raw = await store.loadAppDocument<Partial<LyricsSettingsDoc>>('lyrics_settings');
    return mergeLyricsSettings(raw);
  };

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

  let lyricsDocCache: { entries: Record<string, LyricsEntry> } | null = null;
  let lyricsDocCacheAt = 0;
  const LYRICS_DOC_CACHE_MS = 2500;
  const loadLyricsDoc = async (): Promise<{ entries: Record<string, LyricsEntry> }> => {
    const now = Date.now();
    if (lyricsDocCache && now - lyricsDocCacheAt < LYRICS_DOC_CACHE_MS) {
      return lyricsDocCache;
    }
    const doc = await store.loadAppDocument<{ entries: Record<string, LyricsEntry> }>('lyrics');
    const normalized = doc && doc.entries ? doc : { entries: {} };
    lyricsDocCache = normalized;
    lyricsDocCacheAt = now;
    return normalized;
  };
  const invalidateLyricsDocCache = () => {
    lyricsDocCache = null;
    lyricsDocCacheAt = 0;
  };

  const findLyricsStorageKey = (doc: { entries: Record<string, LyricsEntry> }, rawPath: string) => {
    const { storageKey, entry } = findLyricsEntry(doc, rawPath);
    return { storageKey, entry: entry as LyricsEntry | null };
  };

  type PlaylistShareMap = Record<string, import('../services/playlistShare').PlaylistShareRecord>;

  const loadPlaylistShareMap = async (): Promise<PlaylistShareMap> => {
    const doc = (await store.loadAppDocument<PlaylistShareMap>('playlist_share_codes')) || {};
    return doc && typeof doc === 'object' ? doc : {};
  };

  const savePlaylistShareMap = async (map: PlaylistShareMap) => {
    const keys = Object.keys(map);
    if (keys.length > 5000) {
      const sorted = keys.sort((a, b) => (map[b]?.createdAt || 0) - (map[a]?.createdAt || 0));
      for (const k of sorted.slice(5000)) delete map[k];
    }
    await store.saveAppDocument('playlist_share_codes', map);
  };

  // ROUTES IMPLEMENTATION

  app.get('/api/system/loading', (_req, res) => {
    const lp = getLoadingProgress();
    res.json({
      progress: lp.progress,
      stage: lp.stage,
      musicIndex: getMusicIndexStatus(),
      tracksLoaded: getMusicIndex().length,
      scope: getApiScope(),
      serveWeb: getServeWeb(),
    });
  });

  app.get('/api/search', async (req, res) => {
    await reloadMusicIndexFromCacheIfStale();
    const { runUnifiedSearch } = await import('../services/unifiedSearch');
    const excludeUsername = (req as any).session?.user?.username as string | undefined;
    const payload = await runUnifiedSearch(req, {
      store,
      musicIndex: getMusicIndex(),
      playlistsDir,
      excludeUsername,
    });
    res.json(payload);
  });

  app.get('/api/browse/init', async (req, res) => {
    const categoryCounts: Record<string, number> = {};
    getMusicIndex().forEach((track) => {
      if (track.category) {
        categoryCounts[track.category] = (categoryCounts[track.category] || 0) + 1;
      }
    });

    const explore = await buildBrowseInitExploreExtras(
      store,
      getMusicIndex(),
      storageDir,
      playlistsDir,
      albumsDir,
    );

    res.json({
      genres: explore.genres,
      categories: Object.entries(categoryCounts)
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count),
      featuredArtists: explore.featuredArtists,
      latestUploads: explore.latestUploads,
      newReleases: explore.newReleases,
      artists: [],
      trendingArtists: [],
    });
  });

  app.get('/api/browse/latest-uploads', async (req, res) => {
    await reloadMusicIndexFromCacheIfStale();
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const payload = buildNewReleasesPlaylistPayload(getMusicIndex());
    res.json({
      ...payload,
      tracks: payload.tracks.slice(0, limit),
      playlist: { ...payload.playlist, trackCount: Math.min(limit, payload.tracks.length) },
    });
  });

  app.get('/api/browse/featured-artists', async (req, res) => {
    await reloadMusicIndexFromCacheIfStale();
    const rawLimit = req.query.limit;
    const limit =
      rawLimit != null && String(rawLimit).trim() !== ''
        ? Math.min(100, Math.max(1, Number(rawLimit)))
        : undefined;
    const payload = await fetchBrowseFeaturedArtists(store, getMusicIndex(), limit);
    res.json(payload);
  });

  app.get('/api/browse/catalog-artists', async (req, res) => {
    try {
      await reloadMusicIndexFromCacheIfStale();
      const query = parseListQuery(req, { defaultLimit: 80, maxLimit: 200 });
      const q = String(query.q || '');
      const verifiedOnly = req.query.verifiedOnly === 'true';
      // Serve from cache only for the default (no-query, offset-0, no-filter) case
      if (!q && !verifiedOnly && query.offset === 0 && _catalogArtistsCache && Date.now() - _catalogArtistsCache.ts < _CATALOG_ARTISTS_TTL) {
        res.setHeader('X-Cache', 'HIT');
        return res.json(_catalogArtistsCache.data);
      }
      const payload = await fetchCatalogArtistsBrowse(store, getMusicIndex(), {
        q: query.q,
        offset: query.offset,
        limit: query.limit,
        verifiedOnly,
      });
      if (!q && !verifiedOnly && query.offset === 0) {
        _catalogArtistsCache = { data: payload, ts: Date.now(), q };
      }
      res.json(payload);
    } catch (err) {
      console.error('[browse/catalog-artists]', err);
      res.status(500).json({ error: 'catalog_artists_failed' });
    }
  });

  app.get('/api/browse/genre/:genre', (req, res) => {
    const { genre } = req.params;
    const tracks = getMusicIndex().filter(track =>
      track.genres && Array.isArray(track.genres) && track.genres.includes(genre)
    );
    // Newest release first (falls back to upload/mtime via trackReleaseTimestamp)
    tracks.sort((a, b) => trackReleaseTimestamp(b) - trackReleaseTimestamp(a));
    res.json({ genre, tracks });
  });

  app.get('/api/browse/category/:category', (req, res) => {
    const { category } = req.params;
    const tracks = getMusicIndex().filter(track => track.category === category);
    tracks.sort((a, b) => trackReleaseTimestamp(b) - trackReleaseTimestamp(a));
    res.json({ category, tracks });
  });

  app.get('/api/browse/artist/:artist', async (req, res) => {
    const { artist } = req.params;
    const curation = await loadHomeExploreCuration(store);
    const displayName = resolveCatalogArtistDisplay(artist, curation.catalogArtistAliases);
    const aliases = curation.catalogArtistAliases || {};
    const tracks = getMusicIndex().filter((track) =>
      trackMatchesCatalogArtist(artist, track, aliases),
    );
    // Newest release first
    tracks.sort((a, b) => trackReleaseTimestamp(b) - trackReleaseTimestamp(a));
    res.json({ artist, displayName, tracks });
  });

  app.get('/api/browse/album/:album', (req, res) => {
    const { album } = req.params;
    const tracks = getMusicIndex().filter(track => track.album === album);
    tracks.sort((a, b) => {
      const trackA = a.trackNo || 999;
      const trackB = b.trackNo || 999;
      if (trackA !== trackB) return trackA - trackB;
      return (a.discNo || 0) - (b.discNo || 0);
    });
    res.json({ album, tracks });
  });

  app.get('/api/suggestions/daily', async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const cfg = await loadSuggestionsConfig();
    const refreshMs = cfg.dailyRefreshMinutes * 60 * 1000;
    const period = Math.floor(Date.now() / refreshMs);
    const username = (req as any).session?.user?.username as string | undefined;
    let personalize: { username: string; preferredGenres: string[] } | undefined;
    if (username) {
      const row = await store.getUserRow(username);
      const preferredGenres = extractUserPreferredGenres(row);
      personalize = { username, preferredGenres };
    }
    const cacheTag = username || 'anon';
    const homeOnly = String(req.query.scope || '') !== 'all';
    const cacheKey = `daily:${period}:${cfg.cacheBustNonce}:u:${cacheTag}:scope:${homeOnly ? 'home' : 'all'}`;
    if (dailySuggestCache[cacheKey]) return res.json(dailySuggestCache[cacheKey].payload);

    const payload = await buildDailySuggestionsPayloadShared(
      store,
      getMusicIndex,
      cfg,
      personalize,
      { homeOnly },
    );
    dailySuggestCache[cacheKey] = { generatedAt: Date.now(), payload };
    res.json(payload);
  });

  app.get('/api/suggestions/daily/tracks', async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const id = String(req.query.id || req.query.playlist || '').trim();
    if (!id) return res.status(400).json({ error: 'id is required' });

    const username = (req as any).session?.user?.username as string | undefined;
    let personalize: { username: string; preferredGenres: string[] } | undefined;
    if (username) {
      const row = await store.getUserRow(username);
      personalize = { username, preferredGenres: extractUserPreferredGenres(row) };
    }

    await reloadMusicIndexFromCacheIfStale();
    const resolved = await resolveDailyPlaylistTracksShared(store, getMusicIndex, id, personalize);
    if (!resolved) {
      return res.status(404).json({ error: 'Daily playlist not found', id });
    }
    res.json(resolved);
  });

  app.get('/api/suggestions/foryou', authenticate, async (req, res) => {
    await reloadMusicIndexFromCacheIfStale();

    const username = req.session.user.username;
    const dayKey = todayKey();

    const row = await store.getUserRow(username);
    if (!row) return res.status(404).json({ error: 'User not found' });

    const history: any[] = Array.isArray(row.listeningHistory) ? row.listeningHistory : [];
    const heardPaths = new Set<string>();
    const genreWeights: Record<string, number> = {};
    const artistWeights: Record<string, number> = {};

    const indexByPath: Record<string, any> = {};
    for (const t of getMusicIndex()) {
      if (t?.path) indexByPath[t.path] = t;
    }

    const markHeard = (rawPath: string) => {
      const p = catalogPathFromLyricsClientInput(rawPath);
      if (!p) return;
      heardPaths.add(p);
    };

    for (const entry of history) {
      const songId: string = entry?.songId;
      if (!songId) continue;
      markHeard(songId);
      const plays = Math.max(1, Number(entry.playCount) || 1);
      const indexed = indexByPath[songId] || lookupMusicIndexByRelativePath(songId);
      if (indexed) {
        markHeard(indexed.path);
        const genres: string[] = (indexed.genres || []).filter(Boolean);
        const artist: string = indexed.artist || entry.artist;
        for (const g of genres) genreWeights[g] = (genreWeights[g] || 0) + plays;
        if (artist) artistWeights[artist] = (artistWeights[artist] || 0) + plays;
      }
    }

    const rng = seededRng(hashString(`foryou:${dayKey}:${username}`));
    let preferredGenres = extractUserPreferredGenres(row);
    if (preferredGenres.length > 0) {
      const merged = mergeUserPreferences(row);
      const prevJson = JSON.stringify(row.preferences?.genres || []);
      const nextJson = JSON.stringify(merged.genres || []);
      if (prevJson !== nextJson) {
        row.preferences = merged;
        try {
          await store.saveUserRow(row);
        } catch (e) {
          console.error('[ForYou] Failed to persist migrated genre preferences:', e);
        }
      }
    }

    const buildPrefsPlaylistPayload = (tracks: any[]) => {
      const coverTrack = tracks.find((t: any) => t.hasCover) || tracks[0];
      const coverMosaic = pickMosaic(tracks, 4);
      return {
        id: `foryou:prefs:${dayKey}:${username}`,
        kind: 'preferences' as const,
        name: 'گلچین برای شما',
        description: `گلچین روزانه از سبک‌های مورد علاقه شما: ${preferredGenres.join('، ')}.`,
        coverPath: coverTrack?.hasCover ? coverTrack.path : null,
        coverMosaic,
        trackCount: tracks.length,
        tracks,
      };
    };

    const buildHistoryPlaylistPayload = (tracks: any[]) => {
      const topGenre = Object.entries(genreWeights).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
      const coverTrack = tracks.find((t: any) => t.hasCover) || tracks[0];
      const coverMosaic = pickMosaic(tracks, 4);
      return {
        id: `foryou:history:${dayKey}:${username}`,
        kind: 'taste' as const,
        name: 'پیشنهاد ویژه برای شما',
        description: topGenre
          ? `بر اساس علاقه شما به ${topGenre} و مداحان مشابه.`
          : 'گلچین روزانه شخصی‌سازی شده بر اساس سابقه گوش دادن شما.',
        coverPath: coverTrack?.hasCover ? coverTrack.path : null,
        coverMosaic,
        trackCount: tracks.length,
        tracks,
      };
    };

    const buildHistoryTracks = () => {
      const scored: { track: any; score: number }[] = [];
      for (const track of getMusicIndex()) {
        const pathKey = catalogPathFromLyricsClientInput(track.path);
        if (heardPaths.has(pathKey)) continue;
        let score = 0;
        if (Array.isArray(track.genres)) {
          for (const g of track.genres) {
            score += (genreWeights[g] || 0) * 2;
          }
        }
        if (track.artist && artistWeights[track.artist]) {
          score += artistWeights[track.artist] * 3;
        }
        if (score > 0) scored.push({ track, score });
      }
      scored.sort((a, b) => b.score - a.score);
      const topSlice = scored.slice(0, Math.max(TASTE_PLAYLIST_SIZE * 3, TASTE_PLAYLIST_SIZE));
      shuffleInPlace(topSlice, rng);
      let tracks = topSlice.slice(0, TASTE_PLAYLIST_SIZE).map((s) => projectTrack(s.track));
      if (tracks.length === 0 && getMusicIndex().length > 0) {
        const pool = getMusicIndex().filter(
          (t) => !heardPaths.has(catalogPathFromLyricsClientInput(t.path)),
        );
        shuffleInPlace(pool, rng);
        tracks = pool.slice(0, TASTE_PLAYLIST_SIZE).map(projectTrack);
      }
      return tracks;
    };

    const historyCount = history.filter((e) => e?.songId).length;

    if (historyCount >= TASTE_MIN_HISTORY) {
      const historyTracks = buildHistoryTracks();
      if (historyTracks.length > 0) {
        return res.json({
          date: dayKey,
          type: 'history',
          playlist: buildHistoryPlaylistPayload(historyTracks),
        });
      }
    }

    if (preferredGenres.length > 0) {
      const sig = prefsGenreSignature(preferredGenres);
      const pf = row.pickedForYou as { date?: string; preferredGenres?: string[]; playlist?: any } | null | undefined;
      const cachedTracks =
        pf &&
        pf.date === dayKey &&
        pf.playlist &&
        prefsGenreSignature(Array.isArray(pf.preferredGenres) ? pf.preferredGenres : []) === sig
          ? Array.isArray(pf.playlist.tracks)
            ? pf.playlist.tracks
            : []
          : [];

      if (cachedTracks.length > 0) {
        const pl = pf!.playlist;
        return res.json({
          date: dayKey,
          type: 'preferences',
          playlist: {
            id: `foryou:prefs:${dayKey}:${username}`,
            kind: 'preferences',
            name: pl.name || 'گلچین برای شما',
            description:
              pl.description ||
              `گلچین روزانه از سبک‌های مورد علاقه شما: ${preferredGenres.join('، ')}.`,
            coverPath: pl.coverPath ?? null,
            coverMosaic: pl.coverMosaic,
            trackCount: pl.trackCount ?? cachedTracks.length,
            tracks: cachedTracks.map((t: any) =>
              t?.path && t?.title ? t : projectTrack(t),
            ),
          },
        });
      }

      let local = filterTracksByPreferredGenres(preferredGenres);
      if (local.length === 0 && getMusicIndex().length > 0) {
        local = getMusicIndex().slice();
      }
      shuffleInPlace(local, rng);
      const prefTracks = local.slice(0, PREFS_PLAYLIST_SIZE).map(projectTrack);

      if (prefTracks.length > 0) {
        const innerPlaylist = {
          id: `prefs:${dayKey}:${username}`,
          kind: 'preferences',
          name: 'گلچین برای شما',
          description: `گلچین روزانه از سبک‌های مورد علاقه شما: ${preferredGenres.join('، ')}.`,
          coverPath: prefTracks.find((t: any) => t.hasCover)?.path ?? prefTracks[0]?.path ?? null,
          coverMosaic: pickMosaic(prefTracks, 4),
          trackCount: prefTracks.length,
          tracks: prefTracks,
        };
        row.pickedForYou = { date: dayKey, preferredGenres: [...preferredGenres], playlist: innerPlaylist };
        try {
          await store.saveUserRow(row);
        } catch (e) {
          console.error('[ForYou] Failed to persist pickedForYou:', e);
        }
        return res.json({
          date: dayKey,
          type: 'preferences',
          playlist: buildPrefsPlaylistPayload(prefTracks),
        });
      }
    }

    if (getMusicIndex().length > 0) {
      const pool = getMusicIndex().slice();
      shuffleInPlace(pool, rng);
      const tracks = pool.slice(0, PREFS_PLAYLIST_SIZE).map(projectTrack);
      const usePrefs = preferredGenres.length > 0;
      return res.json({
        date: dayKey,
        type: usePrefs ? 'preferences' : 'history',
        playlist: usePrefs
          ? buildPrefsPlaylistPayload(tracks)
          : buildHistoryPlaylistPayload(tracks),
      });
    }

    if (preferredGenres.length > 0) {
      return res.json({
        date: dayKey,
        type: 'preferences',
        playlist: null,
        message:
          'گلچین سبک‌های شما در حال آماده‌سازی است. آرشیو نوحه‌ها هنوز در حال بارگذاری است — لحظاتی دیگر دوباره تلاش کنید.',
        preferredGenres,
        missing: {
          history: historyCount,
          requiredHistory: TASTE_MIN_HISTORY,
          genres: preferredGenres.length,
          catalogTracks: getMusicIndex().length,
        },
      });
    }

    return res.json({
      date: dayKey,
      type: 'onboarding',
      playlist: null,
      message:
        'چند سبک مورد علاقه خود را انتخاب کنید تا یک میکس روزانه اختصاصی برای شما بسازیم.',
      missing: {
        history: historyCount,
        requiredHistory: TASTE_MIN_HISTORY,
        genres: 0,
        catalogTracks: getMusicIndex().length,
      },
    });
  });

  app.get('/api/suggestions/my-taste', authenticate, async (req, res) => {
    await reloadMusicIndexFromCacheIfStale();

    const username = req.session.user.username;
    const dayKey = todayKey();
    const cacheKey = `${dayKey}:${username}`;
    const cached = tasteCache[cacheKey];
    if (cached) return res.json(cached.payload);

    const row = await store.getUserRow(username);
    const history: any[] = Array.isArray(row?.listeningHistory) ? row!.listeningHistory : [];
    const heard = new Set<string>();
    const genreWeights: Record<string, number> = {};
    const artistWeights: Record<string, number> = {};

    const indexByPath: Record<string, any> = {};
    for (const t of getMusicIndex()) indexByPath[t.path] = t;

    for (const entry of history) {
      const songId: string = entry?.songId;
      if (!songId) continue;
      const plays = Math.max(1, Number(entry.playCount) || 1);
      heard.add(songId);
      const indexed = indexByPath[songId];
      const genres: string[] = (indexed?.genres || []).filter(Boolean);
      const artist: string | undefined = indexed?.artist || entry.artist;
      for (const g of genres) genreWeights[g] = (genreWeights[g] || 0) + plays;
      if (artist) artistWeights[artist] = (artistWeights[artist] || 0) + plays;
    }

    if (heard.size < TASTE_MIN_HISTORY) {
      const payload = {
        date: dayKey,
        playlist: null,
        onboarding: {
          heard: heard.size,
          required: TASTE_MIN_HISTORY,
          message: `حداقل به ${TASTE_MIN_HISTORY} نوحه مختلف گوش دهید تا بتوانیم سلیقه شما را شناسایی کنیم.`,
        },
      };
      tasteCache[cacheKey] = { generatedAt: Date.now(), payload };
      return res.json(payload);
    }

    const rng = seededRng(hashString(`taste:${dayKey}:${username}`));

    const scored: { track: any; score: number }[] = [];
    for (const track of getMusicIndex()) {
      if (heard.has(track.path)) continue;
      let score = 0;
      if (Array.isArray(track.genres)) {
        for (const g of track.genres) score += (genreWeights[g] || 0) * 2;
      }
      if (track.artist && artistWeights[track.artist]) {
        score += artistWeights[track.artist] * 3;
      }
      if (score > 0) scored.push({ track, score });
    }

    scored.sort((a, b) => b.score - a.score);
    const topSlice = scored.slice(0, Math.max(TASTE_PLAYLIST_SIZE * 3, TASTE_PLAYLIST_SIZE));
    shuffleInPlace(topSlice, rng);
    const tracks = topSlice.slice(0, TASTE_PLAYLIST_SIZE).map(s => projectTrack(s.track));

    const topGenre = Object.entries(genreWeights).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    const coverTrack = tracks.find((t: any) => t.hasCover) || tracks[0];
    const coverMosaic = pickMosaic(tracks, 4);

    const payload = {
      date: dayKey,
      playlist: tracks.length === 0 ? null : {
        id: `taste:${dayKey}:${username}`,
        kind: 'taste',
        name: 'پیشنهاد ویژه برای شما',
        description: topGenre
          ? `گلچین روزانه بر اساس سابقه گوش دادن شما — با گرایش به ${topGenre}.`
          : 'گلچین روزانه شخصی‌سازی شده بر اساس سابقه گوش دادن شما.',
        coverPath: coverTrack?.hasCover ? coverTrack.path : null,
        coverMosaic,
        trackCount: tracks.length,
        tracks,
        signals: {
          historySize: heard.size,
          topGenre,
          topArtists: Object.entries(artistWeights).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name]) => name),
        },
      },
    };
    tasteCache[cacheKey] = { generatedAt: Date.now(), payload };
    res.json(payload);
  });

  app.get('/api/suggestions/by-preferences', authenticate, async (req, res) => {
    await reloadMusicIndexFromCacheIfStale();

    const username = req.session.user.username;
    const dayKey = todayKey();

    const row = await store.getUserRow(username);
    if (!row) return res.status(404).json({ error: 'User not found' });
    const preferredGenres = extractUserPreferredGenres(row);
    if (preferredGenres.length === 0) {
      return res.json({ date: dayKey, playlist: null, preferredGenres: [] });
    }
    const sig = prefsGenreSignature(preferredGenres);
    const pf = row.pickedForYou as { date?: string; preferredGenres?: string[]; playlist?: any } | null | undefined;
    if (
      pf &&
      pf.date === dayKey &&
      prefsGenreSignature(Array.isArray(pf.preferredGenres) ? pf.preferredGenres : []) === sig
    ) {
      const cachedTracks = Array.isArray(pf.playlist?.tracks) ? pf.playlist.tracks : [];
      if (cachedTracks.length > 0) {
        return res.json({
          date: dayKey,
          preferredGenres,
          playlist: pf.playlist,
        });
      }
      row.pickedForYou = null;
    }

    const rng = seededRng(hashString(`prefs:${dayKey}:${username}`));
    let matches = filterTracksByPreferredGenres(preferredGenres);
    if (matches.length === 0 && getMusicIndex().length > 0) matches = getMusicIndex().slice();
    const local = matches.slice();
    shuffleInPlace(local, rng);
    const tracks = local.slice(0, PREFS_PLAYLIST_SIZE).map(projectTrack);
    const coverTrack = tracks.find((t: any) => t.hasCover) || tracks[0];
    const coverMosaic = pickMosaic(tracks, 4);

    const payload = {
      date: dayKey,
      preferredGenres,
      playlist: tracks.length === 0 ? null : {
        id: `prefs:${dayKey}:${username}`,
        kind: 'preferences',
        name: 'گلچین برای شما',
        description: `گلچین روزانه از سبک‌های مورد علاقه شما: ${preferredGenres.join('، ')}.`,
        coverPath: coverTrack?.hasCover ? coverTrack.path : null,
        coverMosaic,
        trackCount: tracks.length,
        tracks,
      },
    };
    row.pickedForYou = { date: dayKey, preferredGenres: [...preferredGenres], playlist: payload.playlist };
    try {
      await store.saveUserRow(row);
    } catch (e) {
      console.error('[PrefsPlaylist] Failed to persist pickedForYou:', e);
    }
    res.json(payload);
  });

  app.get('/api/suggestions/genres', async (_req, res) => {
    await reloadMusicIndexFromCacheIfStale();
    const counts: Record<string, number> = {};
    for (const track of getMusicIndex()) {
      if (Array.isArray(track.genres)) {
        for (const g of track.genres) {
          if (!g) continue;
          counts[g] = (counts[g] || 0) + 1;
        }
      }
    }
    const registry = await loadCatalogGenreRegistry(store);
    const genres = enrichGenreRowsWithCoverMosaic(
      buildGenreRowsFromRegistry(registry, counts),
      getMusicIndex(),
      pickMosaic,
    );
    res.json({ genres });
  });

  app.get('/api/user/preferences', authenticate, async (req, res) => {
    const username = req.session.user.username;
    const row = await store.getUserRow(username);
    if (!row) return res.status(404).json({ error: 'User not found' });
    const merged = mergeUserPreferences(row);
    if (JSON.stringify(row.preferences?.genres || []) !== JSON.stringify(merged.genres || [])) {
      row.preferences = merged;
      await store.saveUserRow(row);
    }
    res.json({ preferences: merged });
  });

  app.put('/api/user/preferences', authenticate, async (req, res) => {
    const username = req.session.user.username;
    const row = await store.getUserRow(username);
    if (!row) return res.status(404).json({ error: 'User not found' });

    const rawGenres = req.body?.genres;
    if (rawGenres !== undefined && !Array.isArray(rawGenres)) {
      return res.status(400).json({ error: 'genres must be an array of strings' });
    }
    const genres = Array.isArray(rawGenres)
      ? Array.from(new Set(rawGenres.filter((g: any) => typeof g === 'string' && g.trim()))).slice(0, 12)
      : (row.preferences?.genres || []);

    const prevSig = prefsGenreSignature(Array.isArray(row.preferences?.genres) ? row.preferences!.genres! : []);
    const nextSig = prefsGenreSignature(genres);

    const allowedFields = ['genres', 'lastReadNotificationTime', 'theme', 'language'];
    const updates: any = {};
    for (const key of allowedFields) {
      if (req.body[key] !== undefined) {
        updates[key] = req.body[key];
      }
    }

    row.preferences = { ...(row.preferences || {}), ...updates, genres };

    if (prevSig !== nextSig) {
      delete row.pickedForYou;
      await logActivity(req, 'Update Preferences', { type: 'genres', count: genres.length }, store);
    } else if (Object.keys(updates).length > 0) {
      await logActivity(req, 'Update Preferences', { fields: Object.keys(updates) }, store);
    }

    await store.saveUserRow(row);

    const dayKey = todayKey();
    delete tasteCache[`foryou:${dayKey}:${username}`];
    for (const k of Object.keys(dailySuggestCache)) {
      if (k.includes(`:u:${username}:`) || k.endsWith(`:u:${username}`)) delete dailySuggestCache[k];
    }

    res.json({ preferences: row.preferences });
  });

  app.get('/api/music/download', (req, res) => {
    const requested = String(req.query.file || '');
    if (!requested) return res.status(400).json({ error: 'file parameter is required' });

    const safeRel = requested.replace(/^[/\\]+/, '');
    const absolute = path.join(storageDir, safeRel);
    const normalized = path.normalize(absolute);
    if (!normalized.startsWith(path.normalize(storageDir))) {
      return res.status(400).json({ error: 'Invalid file path' });
    }
    if (!fs.existsSync(normalized) || !fs.statSync(normalized).isFile()) {
      return res.status(404).json({ error: 'File not found' });
    }

    const downloadName = path.basename(normalized);
    const safeAsciiName = downloadName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, "'");
    const ext = path.extname(normalized).toLowerCase();
    const mimeByExt: Record<string, string> = {
      '.mp3': 'audio/mpeg',
      '.m4a': 'audio/mp4',
      '.aac': 'audio/aac',
      '.flac': 'audio/flac',
      '.wav': 'audio/wav',
      '.ogg': 'audio/ogg',
      '.opus': 'audio/ogg',
    };
    res.setHeader('Content-Type', mimeByExt[ext] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeAsciiName}"; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
    );
    res.download(normalized, downloadName, (err: any) => {
      if (err && !res.headersSent) {
        res.status(500).json({ error: 'Failed to download file' });
      }
    });
  });

  app.get('/api/lyrics', async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    const trackPath = String(req.query.path || '');
    if (!trackPath) {
      console.warn('[lyrics] GET 400 missing path');
      return res.status(400).json({ error: 'path is required' });
    }
    const canon = catalogPathFromLyricsClientInput(trackPath);
    try {
      const doc = await loadLyricsDoc();
      const { entry } = findLyricsStorageKey(doc, trackPath);
      if (!entry) {
        return res.json({
          text: '',
          kind: 'plain',
          source: null,
          syncedLines: null,
          updatedBy: null,
          updatedAt: null,
        });
      }
      const kind =
        entry.kind ||
        (Array.isArray(entry.syncedLines) && entry.syncedLines.length > 0 ? 'synced' : 'plain');
      res.json({
        ...entry,
        kind,
        source: entry.source ?? null,
        syncedLines:
          kind === 'synced' && Array.isArray(entry.syncedLines) && entry.syncedLines.length
            ? entry.syncedLines
            : null,
      });
    } catch (e) {
      console.error('[lyrics] GET error', { canon, err: String(e) });
      res.status(500).json({ error: 'lyrics_read_failed' });
    }
  });

  const fireAndForgetMeiliSync = (pathStr: string, lyricsText: string, tracks: any[]) => {
    void (async () => {
      try {
        const { meili, LYRICS_INDEX } = await import('../services/meiliClient');
        const idx = meili.index(LYRICS_INDEX);
        const track = tracks.find((t: any) => String(t.path || '') === pathStr) as any;
        if (!track) return;
        const meiliId = Buffer.from(pathStr).toString('base64').replace(/[^a-zA-Z0-9]/g, '');
        const docToInsert = {
          id: meiliId,
          path: pathStr,
          title: String(track.title || track.name || ''),
          artist: String(track.artist || ''),
          lyrics: lyricsText || '',
          coverUrl: String(track.coverUrl || ''),
          createdDate: Number(track.createdDate || track.created_date || 0)
        };
        await idx.addDocuments([docToInsert]);
      } catch (e) {
        console.error('[meili] auto-sync failed:', e);
      }
    })();
  };

  app.put('/api/lyrics', authenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    const username = req.session.user.username;
    const rawPath = String(req.body?.path || '');
    const text = String(req.body?.text ?? '').trim();
    if (!rawPath) {
      return res.status(400).json({ error: 'path is required' });
    }
    if (text.length > 20000) {
      return res.status(400).json({ error: 'Lyrics are too long (max 20000 chars)' });
    }

    const storageKey = catalogPathFromLyricsClientInput(rawPath);
    if (!storageKey) {
      return res.status(400).json({ error: 'path is required' });
    }

    try {
      const doc = await loadLyricsDoc();
      const { storageKey: legacyKey, entry: prev } = findLyricsStorageKey(doc, rawPath);
      if (legacyKey && legacyKey !== storageKey) {
        delete doc.entries[legacyKey];
      }

      const history = (prev?.history || []).slice(-9);
      history.push({ username, at: Date.now() });
      doc.entries[storageKey] = {
        text,
        kind: 'plain',
        source: 'manual',
        syncedLines: undefined,
        lrclibId: undefined,
        updatedBy: username,
        updatedAt: Date.now(),
        history,
      };
      await store.saveAppDocument('lyrics', doc);
      invalidateLyricsDocCache();
      fireAndForgetMeiliSync(storageKey, text, getMusicIndex());
      res.json(doc.entries[storageKey]);
    } catch (e) {
      res.status(500).json({ error: 'lyrics_save_failed' });
    }
  });

  app.post('/api/lyrics/sync', express.json(), authenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const username = req.session.user.username;
    const rawPath = String(req.body?.path || '');
    const storageKey = catalogPathFromLyricsClientInput(rawPath);
    if (!storageKey) {
      return res.status(400).json({ ok: false, error: 'bad_path' });
    }

    const title =
      String(req.body?.title || req.body?.name || '').trim() || path.basename(storageKey, path.extname(storageKey));
    const artist = String(req.body?.artist || '').trim();
    const durationSec = Number(req.body?.duration);
    const durOk = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : undefined;

    const isLyricsSyncExempt = username === 'admin';
    const uKey = `${username}:${lyricsSyncUtcDay()}`;
    const usageBefore = await loadLyricsSyncUsage();
    const usedBefore = usageBefore.counts[uKey] || 0;

    if (!isLyricsSyncExempt && usedBefore >= lyricsSyncDailyLimit) {
      return res.status(429).json({
        ok: false,
        error: 'lyrics_sync_limit',
        message: `You've reached today's limit of ${lyricsSyncDailyLimit} lyric syncs. Try again tomorrow.`,
        remaining: 0,
      });
    }

    const bumpUsageAfterSuccessfulSave = async (): Promise<number | null> => {
      if (isLyricsSyncExempt) return null;
      const d = await loadLyricsSyncUsage();
      const next = (d.counts[uKey] || 0) + 1;
      d.counts[uKey] = next;
      await store.saveAppDocument('lyrics_sync_usage', d);
      return Math.max(0, lyricsSyncDailyLimit - next);
    };

    const persistEntry = async (payload: {
      text: string;
      kind: 'plain' | 'synced';
      source: 'lrclib' | 'lyrics.ovh';
      syncedLines?: SyncedLyricLine[];
      lrclibId?: number | null;
    }) => {
      const doc = await loadLyricsDoc();
      const { storageKey: legacyKey } = findLyricsStorageKey(doc, rawPath);
      if (legacyKey && legacyKey !== storageKey) {
        delete doc.entries[legacyKey];
      }
      const prev = doc.entries[storageKey];
      const history = (prev?.history || []).slice(-9);
      history.push({ username, at: Date.now() });
      doc.entries[storageKey] = {
        text: payload.text,
        kind: payload.kind,
        source: payload.source,
        syncedLines: payload.syncedLines && payload.syncedLines.length ? payload.syncedLines : undefined,
        lrclibId: payload.lrclibId ?? undefined,
        updatedBy: username,
        updatedAt: Date.now(),
        history,
      };
      await store.saveAppDocument('lyrics', doc);
      invalidateLyricsDocCache();
      fireAndForgetMeiliSync(storageKey, payload.text, getMusicIndex());
      const remaining = await bumpUsageAfterSuccessfulSave();
      return { entry: doc.entries[storageKey], remaining };
    };

    const remainingIfNoSave = () =>
      isLyricsSyncExempt ? null : Math.max(0, lyricsSyncDailyLimit - usedBefore);

    const useStream =
      req.query.stream === '1' || String(req.headers.accept || '').includes('application/x-ndjson');
    const phases: string[] = [];
    const emitPhase = (message: string) => {
      phases.push(message);
      if (useStream) {
        if (!res.headersSent) {
          res.setHeader('Content-Type', 'application/x-ndjson');
        }
        res.write(`${JSON.stringify({ type: 'phase', message })}\n`);
      }
    };
    const finish = (payload: Record<string, unknown>, status = 200) => {
      const body = { ...payload, phases };
      if (useStream) {
        res.write(`${JSON.stringify({ type: 'done', ...body })}\n`);
        return res.end();
      }
      return res.status(status).json(body);
    };

    try {
      const settings = await loadLyricsSettingsDoc();
      if (!settings.lyricsFetcherEnabled) {
        emitPhase('Lyrics fetcher is disabled in admin settings.');
        return finish({
          ok: false,
          error: 'lyrics_fetcher_disabled',
          message: 'Lyrics sync is turned off. Ask an admin to enable it.',
          remaining: remainingIfNoSave(),
        });
      }

      const lrclibOrder: LrclibLookupMode[] =
        settings.lyricsLrclibOrder?.length > 0
          ? settings.lyricsLrclibOrder
          : ['get', 'search'];

      const saveBestLrclibHit = async (
        items: ReturnType<typeof normalizeLrclibResponse>,
        via: LrclibLookupMode,
      ): Promise<boolean> => {
        const best = pickBestLrclibHit(items, { title, artist, durationSec: durOk });
        if (!best) return false;

        emitPhase(via === 'get' ? 'Matched LRCLIB direct lookup…' : 'Matching LRCLIB result…');
        const syncRaw = String(best.syncedLyrics ?? '').trim();
        const plainRaw = String(best.plainLyrics ?? '').trim();
        let syncedLines = syncRaw ? parseLrcSyncedBody(syncRaw) : [];
        let kind: 'plain' | 'synced' = 'plain';
        let text = '';
        if (syncedLines.length > 0) {
          kind = 'synced';
          text = plainTextFromSynced(syncedLines);
        } else if (plainRaw) {
          kind = 'plain';
          text = plainRaw;
        } else if (syncRaw) {
          kind = 'plain';
          text = syncRaw;
        }
        if (!text.trim() && syncedLines.length === 0) return false;

        const { entry, remaining } = await persistEntry({
          text: text.trim() || plainTextFromSynced(syncedLines),
          kind: syncedLines.length > 0 ? 'synced' : kind,
          source: 'lrclib',
          syncedLines: syncedLines.length > 0 ? syncedLines : undefined,
          lrclibId: typeof best.id === 'number' ? best.id : null,
        });
        emitPhase(via === 'get' ? 'Lyrics saved from LRCLIB (get).' : 'Lyrics saved from LRCLIB.');
        finish({
          ok: true,
          kind: entry.kind,
          source: entry.source,
          text: entry.text,
          syncedLines: entry.syncedLines || null,
          remaining,
          message:
            entry.kind === 'synced'
              ? via === 'get'
                ? 'Synced lyrics saved from LRCLIB (direct lookup).'
                : 'Synced lyrics saved from LRCLIB.'
              : via === 'get'
                ? 'Plain lyrics saved from LRCLIB (direct lookup).'
                : 'Plain lyrics saved from LRCLIB.',
        });
        return true;
      };

      const trySaveFromLrclibResult = async (
        result: LyricsFetchExecResult,
        via: LrclibLookupMode,
      ): Promise<boolean> => {
        if (
          result.status === 'timeout' ||
          result.status === 'error' ||
          result.status === 'parse_error'
        ) {
          return false;
        }
        return saveBestLrclibHit(normalizeLrclibResponse(result.parsedJson), via);
      };

      let lrResult: LyricsFetchExecResult | null = null;
      for (let step = 0; step < lrclibOrder.length; step++) {
        const mode = lrclibOrder[step]!;
        const stepLabel = mode === 'get' ? 'LRCLIB get' : 'LRCLIB search';
        emitPhase(
          step === 0
            ? `Trying ${stepLabel}…`
            : `${stepLabel} (step ${step + 1}/${lrclibOrder.length})…`,
        );
        const lookupUrl = lrclibUrlForMode(
          mode,
          settings.lyricsProviderBaseUrl,
          title,
          artist,
        );
        const { result } = await runLyricsProviderFetch({
          settings,
          trackName: title,
          artistName: artist,
          username,
          source: 'sync',
          providerUrl: lookupUrl,
          onPhase: emitPhase,
        });
        lrResult = result;
        if (await trySaveFromLrclibResult(result, mode)) {
          return;
        }
      }

      if (!lrResult || lrResult.status === 'not_found') {
        emitPhase('No match on LRCLIB — trying source 2…');
      } else if (
        lrResult &&
        (lrResult.status === 'timeout' ||
          lrResult.status === 'error' ||
          lrResult.status === 'parse_error')
      ) {
        emitPhase('LRCLIB unavailable — trying source 2 (lyrics.ovh)…');
      }

      if (settings.lyricsFallbackOvhEnabled) {
        const ovhUrl = buildLyricsOvhUrl(title, artist, settings.lyricsOvhBaseUrl);
        const { result: ovhResult } = await runLyricsProviderFetch({
          settings,
          trackName: title,
          artistName: artist,
          username,
          source: 'ovh',
          providerUrl: ovhUrl,
          onPhase: emitPhase,
        });
        const ovhLyrics = extractOvhLyricsText(ovhResult.parsedJson);
        if (ovhLyrics) {
          const { entry, remaining } = await persistEntry({
            text: ovhLyrics,
            kind: 'plain',
            source: 'lyrics.ovh',
          });
          emitPhase('Lyrics saved from lyrics.ovh.');
          return finish({
            ok: true,
            kind: entry.kind,
            source: entry.source,
            text: entry.text,
            syncedLines: null,
            remaining,
            message: 'Plain lyrics saved from lyrics.ovh.',
          });
        }
        if (ovhResult.status === 'not_found') {
          emitPhase('No lyrics on lyrics.ovh either.');
        } else if (
          ovhResult.status === 'timeout' ||
          ovhResult.status === 'error' ||
          ovhResult.status === 'parse_error'
        ) {
          emitPhase(ovhResult.errorMessage || 'lyrics.ovh request failed.');
        }
      }

      if (
        lrResult &&
        (lrResult.status === 'timeout' ||
          lrResult.status === 'error' ||
          lrResult.status === 'parse_error')
      ) {
        const msg =
          lrResult.status === 'timeout'
            ? 'Could not reach LRCLIB or lyrics.ovh. Check network or proxy routes in admin.'
            : lrResult.errorMessage ||
              'Lyrics services unreachable. Check admin lyrics routes.';
        return finish({
          ok: false,
          error: lrResult.status === 'timeout' ? 'lyrics_sync_timeout' : 'lyrics_sync_upstream',
          message: msg,
          remaining: remainingIfNoSave(),
        });
      }

      return finish({
        ok: false,
        notFound: true,
        message: 'No lyrics found on LRCLIB or lyrics.ovh. Existing lyrics were left unchanged.',
        remaining: remainingIfNoSave(),
      });
    } catch (e) {
      console.error('[lyrics/sync]', e);
      return finish(
        {
          ok: false,
          error: 'lyrics_sync_upstream',
          message: 'Could not reach lyrics services. Try again later.',
          remaining: remainingIfNoSave(),
        },
        502,
      );
    }
  });

  app.get('/api/storage/info', (_req, res) => {
    const usedPlaylists = dirSizeBytes(playlistsDir);
    const usedUploads = dirSizeBytes(usersMusicsDir);
    const softCapBytes = Number(process.env.UPLOAD_SOFT_CAP_BYTES || (50 * 1024 * 1024 * 1024));
    const perUserDailyMb = Number(process.env.UPLOAD_PER_USER_DAILY_MB || 200);
    const perFileMb = Number(process.env.UPLOAD_PER_FILE_MAX_MB || 20);
    res.json({
      usedBytes: usedPlaylists,
      uploadsUsedBytes: usedUploads,
      softCapBytes,
      usedFraction: softCapBytes > 0 ? Math.min(1, usedPlaylists / softCapBytes) : 0,
      uploadsFraction: softCapBytes > 0 ? Math.min(1, usedUploads / softCapBytes) : 0,
      limits: {
        perUserDailyMb,
        perFileMb,
      },
    });
  });

  app.post('/api/feedback', authenticate, async (req, res) => {
    const username = req.session.user.username;
    const displayName = req.session.user.displayName || username;
    const message = String(req.body?.message || '').trim();
    if (!message) return res.status(400).json({ error: 'Message is required' });
    if (message.length > 4000) return res.status(400).json({ error: 'Message is too long (max 4000 chars)' });

    const doc = await store.loadAppDocument<{ entries: any[] }>('feedback') || { entries: [] };
    const entry = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      username,
      displayName,
      message,
      userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
      createdAt: Date.now(),
      seen: false,
    };
    doc.entries.unshift(entry);
    if (doc.entries.length > 1000) doc.entries.length = 1000;
    await store.saveAppDocument('feedback', doc);

    try {
      io.emit('admin:feedback:new', { id: entry.id, username, displayName, createdAt: entry.createdAt });
    } catch { /* ignore */ }

    res.json({ success: true, id: entry.id });
  });

  app.get('/api/share/resolve', async (req, res) => {
    const kind = String(req.query.kind || '');
    const ref = String(req.query.ref || '');
    if (!kind || !ref) return res.status(400).json({ error: 'kind and ref are required' });

    if (kind === 'track') {
      let trackPath: string;
      try {
        trackPath = Buffer.from(ref.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf-8');
      } catch {
        return res.status(400).json({ error: 'Invalid ref' });
      }
      const track = getMusicIndex().find(t => t.path === trackPath);
      if (!track) return res.status(404).json({ error: 'Track not found' });
      return res.json({
        kind: 'track',
        track: {
          name: track.name,
          path: track.path,
          title: track.title,
          artist: track.artist,
          album: track.album,
          duration: track.duration,
          hasCover: track.hasCover,
          genres: track.genres,
        },
      });
    }

    if (kind === 'playlist') {
      const [scope, ...rest] = ref.split(':');
      const name = rest.join(':');
      if (!scope || !name) return res.status(400).json({ error: 'Invalid playlist ref' });
      return res.json({ kind: 'playlist', scope, name });
    }

    if (kind === 'playlist-code') {
      const code = ref.toUpperCase().trim();
      const map = await loadPlaylistShareMap();
      const entry = map[code];
      if (!entry) return res.status(404).json({ error: 'Share code not found' });
      return res.json({ kind: 'playlist', code, scope: entry.scope, name: entry.name, path: entry.path, owner: entry.owner, playlistId: entry.playlistId });
    }

    return res.status(400).json({ error: 'Unsupported share kind' });
  });

  app.post('/api/share/playlist', authenticate, async (req, res) => {
    const body = (req.body || {}) as { owner?: string; id?: string; name?: string; path?: string; scope?: string };
    const owner = String(body.owner || '').trim();
    const name = String(body.name || body.id || '').trim();
    if (!name) return res.status(400).json({ error: 'Playlist name required' });

    let scope: 'public' | 'album' | 'user' = 'public';
    if (body.scope === 'album' || owner === 'public-album') scope = 'album';
    else if (owner && owner !== 'public' && owner !== 'montify' && owner !== 'public-album') scope = 'user';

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
      createdBy: req.session.user!.username,
    };
    await savePlaylistShareMap(map);
    res.json({ code, scope, name });
  });

  app.get('/api/user/stats', authenticate, async (req, res) => {
    const username = req.session.user!.username;
    const row = await store.getUserRow(username);
    if (!row) return res.json({ history: [], stats: { daily: {} } });
    await reloadMusicIndexFromCacheIfStale();
    const rawHistory = Array.isArray(row.listeningHistory) ? row.listeningHistory : [];
    const history = rawHistory.map((entry: any) => {
      const songId = entry?.songId;
      if (!songId) return entry;
      const indexed =
        getMusicIndex().find((t: any) => t.path === songId) ||
        lookupMusicIndexByRelativePath(String(songId));
      const title = indexed?.title?.trim();
      if (!title) return entry;
      return { ...entry, title, songName: title };
    });
    res.json({
      history,
      stats: row.listeningStats && typeof row.listeningStats === 'object' ? row.listeningStats : { daily: {} },
    });
  });

  app.post('/api/music/play', authenticate, async (req, res) => {
    const { songId, songName, artist, coverUrl, device: bodyDevice } = req.body || {};
    const username = req.session.user.username;
    const device = detectClientDevice(req, bodyDevice);
    const existing = await store.getUserRow(username);
    if (!existing) return res.status(404).json({ error: 'User not found' });

    const currentQueue = userUpdateQueues.get(username) || Promise.resolve();

    const nextUpdate = currentQueue.then(async () => {
      const row = await store.getUserRow(username);
      if (!row) throw new Error('User not found');
      let history = Array.isArray(row.listeningHistory) ? [...row.listeningHistory] : [];
      const existingSong = history.find((s: any) => s.songId === songId) as any;
      if (existingSong) {
        existingSong.playCount = (Number(existingSong.playCount) || 0) + 1;
        if (songName) existingSong.songName = songName;
        if (artist) existingSong.artist = artist;
        if (coverUrl) existingSong.coverUrl = coverUrl;
      } else {
        history.push({ songId, songName, artist, coverUrl, playCount: 1, totalDuration: 0 });
      }
      row.listeningHistory = history;
      await store.saveUserRow(row);
      if (songId) {
        void tryIncrementTrackPlayCount(store, String(songId), username, device).catch((err) => {
          console.warn('[track play stats]', err);
        });
      }
      try {
        const dayKey = todayKey();
        delete tasteCache[`${dayKey}:${username}`];
        delete tasteCache[`foryou:${dayKey}:${username}`];
      } catch {}
    }).catch((err) => {
      console.error(`[Queue] Error processing play event for ${username}:`, err);
    });

    userUpdateQueues.set(username, nextUpdate);

    nextUpdate
      .then(() => {
        res.json({ success: true, device });
      })
      .catch(() => {
        res.status(500).json({ error: 'Failed to log play' });
      });
  });

  // Batch play logging for the mobile app: lets it buffer plays offline and push them in one
  // request. Body: { plays: [{ songId, songName?, artist?, coverUrl?, playCount?, durationSec? }] }.
  // songId MUST be the track's `path` (same as POST /api/music/play). Per-track anti-abuse
  // cooldown still applies to the manager-facing trackPlayStats, exactly like single plays.
  app.post('/api/music/play/batch', authenticate, async (req, res) => {
    const username = req.session.user.username;
    const device = detectClientDevice(req, req.body?.device);
    const rawPlays = Array.isArray(req.body?.plays) ? req.body.plays : [];
    if (!rawPlays.length) return res.status(400).json({ error: 'plays array required' });

    const existing = await store.getUserRow(username);
    if (!existing) return res.status(404).json({ error: 'User not found' });

    // Aggregate by songId (cap to guard against oversized payloads).
    type Agg = { songId: string; songName: string; artist: string; coverUrl: string; count: number; duration: number };
    const agg = new Map<string, Agg>();
    for (const p of rawPlays.slice(0, 1000)) {
      const songId = String((p as Record<string, unknown>)?.songId || '').trim();
      if (!songId) continue;
      const cur: Agg = agg.get(songId) || { songId, songName: '', artist: '', coverUrl: '', count: 0, duration: 0 };
      cur.count += Math.max(1, Math.floor(Number((p as Record<string, unknown>)?.playCount) || 1));
      cur.duration += Math.max(0, Number((p as Record<string, unknown>)?.durationSec ?? (p as Record<string, unknown>)?.totalDuration) || 0);
      const pn = (p as Record<string, unknown>)?.songName;
      const pa = (p as Record<string, unknown>)?.artist;
      const pc = (p as Record<string, unknown>)?.coverUrl;
      if (pn) cur.songName = String(pn);
      if (pa) cur.artist = String(pa);
      if (pc) cur.coverUrl = String(pc);
      agg.set(songId, cur);
    }
    if (agg.size === 0) return res.status(400).json({ error: 'no valid plays (songId required)' });

    const currentQueue = userUpdateQueues.get(username) || Promise.resolve();
    const nextUpdate = currentQueue.then(async () => {
      const row = await store.getUserRow(username);
      if (!row) throw new Error('User not found');
      const history = Array.isArray(row.listeningHistory) ? [...row.listeningHistory] : [];
      for (const item of agg.values()) {
        const ex = history.find((s: any) => s.songId === item.songId) as any;
        if (ex) {
          ex.playCount = (Number(ex.playCount) || 0) + item.count;
          ex.totalDuration = (Number(ex.totalDuration) || 0) + item.duration;
          if (item.songName) ex.songName = item.songName;
          if (item.artist) ex.artist = item.artist;
          if (item.coverUrl) ex.coverUrl = item.coverUrl;
        } else {
          history.push({ songId: item.songId, songName: item.songName, artist: item.artist, coverUrl: item.coverUrl, playCount: item.count, totalDuration: item.duration });
        }
      }
      row.listeningHistory = history;
      await store.saveUserRow(row);
      for (const item of agg.values()) {
        void tryIncrementTrackPlayCount(store, item.songId, username, device).catch((err) => {
          console.warn('[track play stats batch]', err);
        });
      }
      try {
        const dayKey = todayKey();
        delete tasteCache[`${dayKey}:${username}`];
        delete tasteCache[`foryou:${dayKey}:${username}`];
      } catch {}
    }).catch((err) => {
      console.error(`[Queue] Error processing batch play for ${username}:`, err);
    });

    userUpdateQueues.set(username, nextUpdate);
    nextUpdate
      .then(() => res.json({ success: true, recorded: agg.size, device }))
      .catch(() => res.status(500).json({ error: 'Failed to log plays' }));
  });

  app.post('/api/music/duration', authenticate, async (req, res) => {
    const { songId, duration } = req.body;
    const username = req.session.user.username;
    if (!songId || duration === undefined) return res.status(400).json({ error: 'Missing data' });

    try {
      await updateListeningDuration(username, songId, duration);
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed to update duration' });
    }
  });

  app.post('/api/user/profile', authenticate, (req, res, next) => {
    profileUpload.single('photo')(req, res, (err: unknown) => {
      if (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg === 'invalid_image') {
          return res.status(400).json({ error: 'invalid_image', message: 'فقط فایل تصویر مجاز است' });
        }
        if ((err as { code?: string }).code === 'LIMIT_FILE_SIZE') {
          return res.status(400).json({ error: 'file_too_large', message: 'حجم تصویر بیش از حد مجاز است' });
        }
        return res.status(400).json({ error: 'upload_failed' });
      }
      next();
    });
  }, async (req, res) => {
    const { displayName, bio, publicProfileEnabled } = req.body;
    const username = req.session.user!.username;
    const row = await store.getUserRow(username);
    if (!row) return res.status(404).json({ error: 'User not found' });
    const profile = row.profile as any;

    if (displayName !== undefined) profile.displayName = String(displayName);
    if (bio !== undefined) profile.bio = bio;
    if (publicProfileEnabled !== undefined) {
      const v = String(publicProfileEnabled).trim().toLowerCase();
      profile.publicProfileEnabled = v === '1' || v === 'true' || v === 'yes' || v === 'on';
    }

    if (req.file) {
      if (req.file.size < PROFILE_PHOTO_MIN_BYTES) {
        try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
        return res.status(400).json({
          error: 'file_too_small',
          message: 'حجم تصویر کمتر از حد مجاز است',
        });
      }
      try {
        const { processProfilePhotoFromTemp, PROFILE_PHOTO_FULL_NAME, PROFILE_PHOTO_THUMB_NAME, profilePhotoApiPath } = await import('../services/profilePhotoProcess');
        const { full, thumb } = await processProfilePhotoFromTemp(req.file.path);
        await store.writeProfilePhotoVariants(username, full, thumb);
        const v = Date.now();
        profile.profilePic = profilePhotoApiPath(username, PROFILE_PHOTO_THUMB_NAME, v);
        profile.profilePhotoUrl = profilePhotoApiPath(username, PROFILE_PHOTO_FULL_NAME, v);
      } catch (e) {
        console.error('[user/profile photo]', e);
        return res.status(500).json({ error: 'photo_process_failed', message: 'پردازش تصویر ناموفق بود' });
      }
    }

    row.profile = profile;
    delete row.profileFiles;
    await store.saveUserRow(row);
    req.session.user!.displayName = profile.displayName;
    const { syncNamayehArtistDisplayName } = await import('../services/namayehStore');
    await syncNamayehArtistDisplayName(store, String(row.id || row.username), row.username, String(profile.displayName || row.username));
    if (profile.profilePic) {
      (req.session.user as { profilePic?: string | null }).profilePic = profile.profilePic;
    }
    await logActivity(req, 'Update Profile', 'User updated their profile information', store);
    res.json({ success: true, user: profile });
  });

  app.get('/api/user/banner/:username', async (req, res) => {
    const username = String(req.params.username || '').trim();
    const full = path.join(userBannerDir, `${username}.webp`);
    if (!fs.existsSync(full)) return res.status(404).end();
    res.type('image/webp');
    res.sendFile(full);
  });

  app.post('/api/user/profile/banner', authenticate, multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, path.join(storageDir, 'uploads')),
      filename: (_req, file, cb) => cb(null, `user_banner_${Date.now()}_${file.originalname}`),
    }),
    limits: { fileSize: 8 * 1024 * 1024 },
  }).single('banner'), async (req, res) => {
    const username = req.session.user!.username;
    const file = req.file;
    if (!file) return res.status(400).json({ error: 'no_file' });
    try {
      const dest = path.join(userBannerDir, `${username}.webp`);
      await sharp(file.path).resize(1200, 400, { fit: 'cover' }).webp({ quality: 82 }).toFile(dest);
      try { fs.unlinkSync(file.path); } catch { /* ignore */ }
      const bannerUrl = `/api/user/banner/${encodeURIComponent(username)}?v=${Date.now()}`;
      const row = await store.getUserRow(username);
      if (!row) return res.status(404).json({ error: 'not_found' });
      const profile = row.profile as any;
      profile.bannerUrl = bannerUrl;
      row.profile = profile;
      await store.saveUserRow(row);
      res.json({ success: true, bannerUrl });
    } catch (e) {
      console.error('[user/banner]', e);
      try { if (file?.path && fs.existsSync(file.path)) fs.unlinkSync(file.path); } catch {}
      res.status(500).json({ error: 'banner_upload_failed' });
    }
  });

  app.get('/api/user/photo/:username/:file', async (req, res) => {
    let username = String(req.params.username || '').trim();
    try {
      username = decodeURIComponent(username);
    } catch {
      /* keep raw */
    }
    const file = path.basename(String(req.params.file || '').trim());
    if (!username || !file || file.includes('..')) return res.status(400).end();

    const ph = await store.readProfilePhoto(username, file);
    // Profile photos are written to a FIXED path (profile.webp / profile_thumb.webp), so a
    // re-uploaded photo reuses the same URL. `immutable` + a 7-day max-age told the browser/CDN
    // never to revalidate, and ArvanCloud ignores the ?v= query when caching — so a changed
    // photo stayed stale on the app for a week. Revalidate instead (sendFile sets ETag/
    // Last-Modified, so unchanged photos still return a cheap 304). Matches /api/artist-photo.
    if (ph?.path) {
      res.setHeader('Cache-Control', 'public, max-age=60, must-revalidate');
      res.type('image/webp');
      res.sendFile(path.resolve(ph.path));
      return;
    }
    if (ph?.buffer) {
      res.setHeader('Cache-Control', 'public, max-age=60, must-revalidate');
      res.type('image/webp').send(ph.buffer);
      return;
    }
    res.status(404).end();
  });

  app.get('/api/user/playlists', authenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('CDN-Cache-Control', 'no-store');
    res.setHeader('Surrogate-Control', 'no-store');
    const username = req.session.user!.username;
    const row = await store.getUserRow(username);
    if (!row) return res.json({ playlists: [] });
    const profile = row.profile as Record<string, unknown>;
    const canSeeUploaded = canSeeUploadedMusicsPlaylist({
      role: String(profile?.role || ''),
      isArtist: profile?.isArtist === true,
    });
    const playlists = Array.isArray(row.playlists) ? [...(row.playlists as any[])] : [];
    const before = JSON.stringify(playlists);
    if (canSeeUploaded) {
      const uploadedPl = ensureUploadedMusicsPlaylist(playlists, username);
      if ((uploadedPl.tracks?.length ?? 0) === 0) {
        try {
          const log = await loadUploadLog();
          for (const u of log.uploads) {
            if (u.username !== username || !u.path) continue;
            appendTrackToUploadedPlaylist(playlists, username, {
              path: u.path,
              name: u.fileName,
              title: u.title,
              artist: u.artist,
              album: u.album,
              duration: u.duration,
              uploadedAt: u.uploadedAt,
            });
          }
        } catch (e) {
          console.warn('[user/playlists] upload log backfill skipped', e);
        }
      }
    }
    if (JSON.stringify(playlists) !== before) {
      row.playlists = playlists;
      await store.saveUserRow(row);
    }
    const visible = canSeeUploaded
      ? playlists
      : playlists.filter((p) => !isUploadedMusicsPlaylist(p));
    res.json({ playlists: visible });
  });

  app.post('/api/user/playlists', authenticate, async (req, res) => {
    const { name, isPublic } = req.body;
    const username = req.session.user!.username;
    const row = await store.getUserRow(username);
    if (!row) return res.status(404).json({ error: 'User not found' });
    const playlists = row.playlists as any[];

    const newPlaylist = {
      id: Date.now().toString(),
      name,
      cover: null,
      tracks: [],
      owner: username,
      isPublic: Boolean(isPublic),
    };
    playlists.push(newPlaylist);
    row.playlists = playlists;
    await store.saveUserRow(row);
    void bumpPlatformMetric(store, 'playlistsCreated', 1).catch(() => undefined);
    res.json({ success: true, playlist: newPlaylist });
  });

  app.post('/api/user/playlists/:id/add', authenticate, async (req, res) => {
    const { track } = req.body;
    const { id } = req.params;
    const row = await store.getUserRow(req.session.user!.username);
    if (!row) return res.status(404).json({ error: 'User not found' });
    const playlists = row.playlists as any[];

    const playlist = playlists.find((p: any) => p.id === id);
    if (playlist) {
      if (!playlist.tracks.some((t: any) => t.path === track.path)) {
        playlist.tracks.push(track);
        await store.saveUserRow(row);
      }
      res.json({ success: true });
    } else {
      res.status(404).json({ error: 'Playlist not found' });
    }
  });

  app.post('/api/user/playlists/:id/remove', authenticate, async (req, res) => {
    const { trackPath } = req.body;
    const { id } = req.params;
    const row = await store.getUserRow(req.session.user!.username);
    if (!row) return res.status(404).json({ error: 'User not found' });
    const playlists = row.playlists as any[];

    const playlist = playlists.find((p: any) => p.id === id);
    if (playlist) {
      playlist.tracks = playlist.tracks.filter((t: any) => t.path !== trackPath);
      await store.saveUserRow(row);
      res.json({ success: true });
    } else {
      res.status(404).json({ error: 'Playlist not found' });
    }
  });

  app.post('/api/user/playlists/:id/visibility', authenticate, async (req, res) => {
    const { isPublic } = req.body;
    const { id } = req.params;
    const row = await store.getUserRow(req.session.user!.username);
    if (!row) return res.status(404).json({ error: 'User not found' });
    const playlists = row.playlists as any[];

    const playlist = playlists.find((p: any) => p.id === id);
    if (playlist) {
      playlist.isPublic = Boolean(isPublic);
      await store.saveUserRow(row);
      res.json({ success: true, playlist });
    } else {
      res.status(404).json({ error: 'Playlist not found' });
    }
  });

  app.post('/api/user/playlists/:id/cover', authenticate, profileUpload.single('cover'), async (req, res) => {
    const { id } = req.params;
    const file = req.file;
    if (!file) return res.status(400).json({ error: 'no_file' });
    const username = req.session.user!.username;
    try {
      const row = await store.getUserRow(username);
      if (!row) return res.status(404).json({ error: 'User not found' });
      const playlists = row.playlists as any[];
      const playlist = playlists.find((p: any) => p.id === id);
      if (!playlist || isUploadedMusicsPlaylist(playlist)) {
        try { fs.unlinkSync(file.path); } catch { /* ignore */ }
        return res.status(404).json({ error: 'Playlist not found' });
      }
      const buf = await sharp(file.path).resize(512, 512, { fit: 'cover' }).jpeg({ quality: 85 }).toBuffer();
      try { fs.unlinkSync(file.path); } catch { /* ignore */ }
      const dataUrl = `data:image/jpeg;base64,${buf.toString('base64')}`;
      playlist.cover = dataUrl;
      row.playlists = playlists;
      await store.saveUserRow(row);
      res.json({ success: true, cover: dataUrl });
    } catch (err) {
      console.error('[user/playlists/cover]', err);
      try { if (file?.path) fs.unlinkSync(file.path); } catch { /* ignore */ }
      res.status(500).json({ error: 'upload_failed' });
    }
  });

  app.delete('/api/user/playlists/:id/cover', authenticate, async (req, res) => {
    const { id } = req.params;
    const username = req.session.user!.username;
    try {
      const row = await store.getUserRow(username);
      if (!row) return res.status(404).json({ error: 'User not found' });
      const playlists = row.playlists as any[];
      const playlist = playlists.find((p: any) => p.id === id);
      if (!playlist || isUploadedMusicsPlaylist(playlist)) {
        return res.status(404).json({ error: 'Playlist not found' });
      }
      playlist.cover = null;
      row.playlists = playlists;
      await store.saveUserRow(row);
      res.json({ success: true });
    } catch (err) {
      console.error('[user/playlists/cover/delete]', err);
      res.status(500).json({ error: 'delete_failed' });
    }
  });

  app.get('/api/user/favorites', authenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const username = req.session.user!.username;
    const row = await store.getUserRow(username);
    if (!row) return res.json({ favorites: [], favoritePlaylists: [] });
    const before = Array.isArray(row.favoritePlaylists) ? row.favoritePlaylists : [];
    const favoritePlaylists = await normalizeUserFavoritePlaylists(username, before);
    if (JSON.stringify(before) !== JSON.stringify(favoritePlaylists)) {
      row.favoritePlaylists = favoritePlaylists;
      await store.saveUserRow(row);
    }
    res.json({
      favorites: row.favorites,
      favoritePlaylists,
    });
  });

  app.get('/api/user/library-playlist', authenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const catalogRef = String(req.query.catalogRef || '').trim();
    if (!catalogRef) return res.status(400).json({ error: 'catalogRef required' });
    const username = req.session.user!.username;
    const resolved = await resolveLibraryPlaylistWithTracks(catalogRef, username);
    if (!resolved) return res.status(404).json({ error: 'Playlist not found' });
    res.json({ playlist: resolved });
  });

  app.post('/api/user/favorites/playlists/toggle', authenticate, async (req, res) => {
    const { playlist: raw } = req.body || {};
    if (!raw || typeof raw !== 'object') return res.status(400).json({ error: 'playlist required' });
    const username = req.session.user!.username;
    const row = await store.getUserRow(username);
    if (!row) return res.status(404).json({ error: 'User not found' });

    const incoming = preparePlaylistForLibrarySave(raw as Record<string, unknown>);
    let favorites = Array.isArray(row.favoritePlaylists) ? [...row.favoritePlaylists] : [];
    const index = favorites.findIndex((p: any) => sameLibraryPlaylist(p, incoming));

    if (index > -1) {
      favorites.splice(index, 1);
      row.favoritePlaylists = favorites;
      await store.saveUserRow(row);
      return res.json({ success: true, isFavorite: false });
    }

    if (!canSavePlaylistToLibrary(incoming, username)) {
      return res.status(400).json({ error: 'This playlist cannot be saved to your library' });
    }

    const ref = playlistLibraryRef(incoming);
    let toSave: Record<string, unknown> = incoming;
    if (ref?.startsWith(CURATED_DAILY_PREFIX)) {
      const curatorId = parseCuratorIdFromCatalogRef(ref);
      if (curatorId) {
        const snap = await buildCuratedDailySnapshotForLibrary(curatorId, username);
        if (snap) toSave = snap as Record<string, unknown>;
      }
    } else if (ref?.startsWith(PUBLIC_PLAYLIST_PREFIX)) {
      const folderPath = ref.slice(PUBLIC_PLAYLIST_PREFIX.length);
      const name = folderPath.replace(/^Playlists\//, '');
      toSave = snapshotFromPublicPlaylist({
        name: String(incoming.name || name),
        path: folderPath,
        cover: (incoming.cover as string | null | undefined) ?? null,
      }) as Record<string, unknown>;
    } else if (ref?.startsWith(PUBLIC_ALBUM_PREFIX)) {
      const folderPath = ref.slice(PUBLIC_ALBUM_PREFIX.length);
      const name = folderPath.replace(/^Albums\//, '');
      toSave = snapshotFromPublicAlbum({
        name: String(incoming.name || name),
        path: folderPath,
        cover: (incoming.cover as string | null | undefined) ?? null,
      }) as Record<string, unknown>;
    }

    favorites.push(toSave);
    row.favoritePlaylists = favorites;
    await store.saveUserRow(row);
    res.json({ success: true, isFavorite: true });
  });

  app.post('/api/user/favorites/toggle', authenticate, async (req, res) => {
    const { track } = req.body;
    const row = await store.getUserRow(req.session.user!.username);
    if (!row) return res.status(404).json({ error: 'User not found' });
    let favorites = Array.isArray(row.favorites) ? [...row.favorites] : [];

    const index = favorites.findIndex((t: any) => t.path === track.path);
    if (index > -1) {
      favorites.splice(index, 1);
    } else {
      favorites.push(track);
      const device = detectClientDevice(req, (req.body as { device?: unknown } | undefined)?.device);
      void bumpPlatformMetric(store, 'likesAdded', 1).catch(() => undefined);
      try {
        const { bumpCampaignMetric, touchCampaignUser } = await import('../services/campaignAnalytics');
        const username = req.session.user!.username;
        void bumpCampaignMetric(store, 'likesAdded', 1, { device, username }).catch(() => undefined);
        void touchCampaignUser(store, username, { device, kind: 'like' }).catch(() => undefined);
      } catch {
        /* optional */
      }
    }
    row.favorites = favorites;
    await store.saveUserRow(row);
    res.json({ success: true, isFavorite: index === -1 });
  });

  app.get('/api/user/recently-played', authenticate, async (req, res) => {
    const username = req.session.user!.username;
    const row = await store.getUserRow(username);
    if (!row) return res.json({ recentlyPlayed: [] });
    res.json({ recentlyPlayed: row.recentlyPlayed || [] });
  });

  app.post('/api/user/recently-played', authenticate, async (req, res) => {
    const { item } = req.body;
    if (!item || !item.id || !item.type) return res.status(400).json({ error: 'Invalid item' });
    const username = req.session.user!.username;
    const row = await store.getUserRow(username);
    if (!row) return res.status(404).json({ error: 'User not found' });

    let recent = Array.isArray(row.recentlyPlayed) ? [...row.recentlyPlayed] : [];
    recent = recent.filter((r: any) => !(r.id === item.id && r.type === item.type));
    recent.unshift({ ...item, addedAt: Date.now() });
    if (recent.length > 20) recent = recent.slice(0, 20);

    row.recentlyPlayed = recent;
    await store.saveUserRow(row);
    res.json({ success: true, recentlyPlayed: recent });
  });

  app.get('/api/users/list', async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const query = parseListQuery(req, { defaultLimit: 50, maxLimit: 100 });
      const names = (await store.listUsernames()).filter(Boolean);
      const users = await Promise.all(
        names.map(async (name) => {
          const row = await store.getUserRow(name);
          if (!row) return null;
          const profile = row.profile as Record<string, unknown>;
          const username = String(profile.username || name);
          const displayName = String(profile.displayName || name);
          const publicEnabled = isProfilePublic(profile, username);
          const viewer = req.session.user?.username || null;
          const viewerIsAdmin = Boolean(req.session.user && (req.session.user.username === 'admin' || !!req.session.adminRole));
          if (!publicEnabled && !viewerIsAdmin && viewer !== username) {
            return null;
          }
          if (query.q) {
            const low = query.q.toLowerCase();
            if (
              !username.toLowerCase().includes(low) &&
              !displayName.toLowerCase().includes(low)
            ) {
              return null;
            }
          }
          return {
            username,
            displayName,
            profilePic: profile.profilePic,
            publicProfileEnabled: publicEnabled,
            role: String(profile.role || 'user'),
            isArtist: isArtistUser(profile),
          };
        }),
      );
      const filtered = users.filter(Boolean) as Record<string, unknown>[];
      const page = paginateArray(filtered, { ...query, q: '' });
      res.json({
        users: page.items,
        total: page.total,
        page: page.page,
        limit: page.limit,
        offset: page.offset,
        hasMore: page.hasMore,
      });
    } catch (e) {
      console.error('users/list', e);
      res.json({ users: [], total: 0, page: 1, limit: 50, offset: 0, hasMore: false });
    }
  });

  app.get('/api/users/:username', async (req, res) => {
    const { username } = req.params;
    const row = await store.getUserRow(username);
    if (!row) return res.status(404).json({ error: 'User not found' });
    const profile = row.profile as any;
    const viewer = req.session.user?.username || null;
    const viewerIsAdmin = Boolean(req.session.user && (req.session.user.username === 'admin' || !!req.session.adminRole));
    const publicEnabled = isProfilePublic(profile, username);
    if (!publicEnabled && !viewerIsAdmin && viewer !== username) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json({
      user: {
        username: profile.username || username,
        displayName: profile.displayName || username,
        profilePic: profile.profilePic,
        bio: profile.bio || '',
        bannerUrl: profile.bannerUrl || null,
        publicProfileEnabled: publicEnabled,
      }
    });
  });

  app.get('/api/users/:username/playlists', async (req, res) => {
    const { username } = req.params;
    const row = await store.getUserRow(username);
    if (!row) return res.status(404).json({ error: 'User not found' });
    const profile = row.profile as any;
    const viewer = req.session.user?.username || null;
    const viewerIsAdmin = Boolean(req.session.user && (req.session.user.username === 'admin' || !!req.session.adminRole));
    const publicEnabled = isProfilePublic(profile, username);
    if (!publicEnabled && !viewerIsAdmin && viewer !== username) {
      return res.status(404).json({ error: 'User not found' });
    }
    const publicPlaylists = (row.playlists as Record<string, unknown>[]).filter((p) => p.isPublic);
    const query = parseListQuery(req, { defaultLimit: 50, maxLimit: 100 });
    const page = paginateArray(publicPlaylists, query);
    res.json({
      playlists: page.items,
      total: page.total,
      page: page.page,
      limit: page.limit,
      offset: page.offset,
      hasMore: page.hasMore,
    });
  });

  app.post('/api/playlists/playlists/cover', upload.single('cover'), (req, res) => {
    const { playlist } = req.body;
    if (!req.file || !playlist) return res.status(400).json({ error: 'Missing data' });

    const playlistPath = path.join(playlistsDir, playlist);
    const ext = path.extname(req.file.originalname);
    const dest = path.join(playlistPath, 'cover' + ext);

    ['.jpg', '.jpeg', '.png', '.webp'].forEach(e => {
      const old = path.join(playlistPath, 'cover' + e);
      if (fs.existsSync(old)) fs.unlinkSync(old);
    });

    safeRenameSync(req.file.path, dest);
    res.json({ success: true });
  });

  app.get('/api/playlists/playlists', async (_req, res) => {
    try {
      const cfg = await loadSuggestionsConfigShared(store);
      const items = fs.readdirSync(playlistsDir, { withFileTypes: true });
      const folderNames = new Set(items.filter((item) => item.isDirectory()).map((item) => item.name));

      const playlistsMap = new Map<string, any>();

      folderNames.forEach((name) => {
        if (name === 'Users-Musics') return;
        const id = `Playlists/${name}`;
        const configItem = cfg.customDailyPlaylists.find((c) => c.id === id);
        let cover = null;
        const playlistPath = path.join(playlistsDir, name);
        const exts = ['.jpg', '.jpeg', '.png', '.webp'];
        for (const ext of exts) {
          if (fs.existsSync(path.join(playlistPath, 'cover' + ext))) {
            cover = `/api/stream?file=Playlists/${name}/cover${ext}`;
            break;
          }
        }
        playlistsMap.set(id, {
          id,
          name: configItem?.name || name,
          path: `Playlists/${name}`,
          cover: configItem?.coverPath || cover,
          visible: configItem?.visible !== false,
          showOnHome: configItem?.showOnHome !== false,
        });
      });

      const latestConfig = cfg.customDailyPlaylists.find((c) => c.id === 'latest-new-uploads');
      const showLatest = latestConfig ? latestConfig.visible !== false : true;
      if (showLatest) {
        playlistsMap.set('latest-new-uploads', {
          id: 'latest-new-uploads',
          name: latestConfig?.name || '۵۰ نوای اخیراً منتشر شده',
          path: 'latest-new-uploads',
          cover: latestConfig?.coverPath || null,
          isNewReleasesSystem: true,
          isSystemPlaylist: true,
          owner: 'khime-system',
          visible: true,
          showOnHome: latestConfig?.showOnHome !== false,
        });
      }

      const orderedPlaylists: any[] = [];
      cfg.customDailyPlaylists.forEach((c) => {
        if (playlistsMap.has(c.id)) {
          const pl = playlistsMap.get(c.id);
          if (pl.visible) orderedPlaylists.push(pl);
          playlistsMap.delete(c.id);
        }
      });
      playlistsMap.forEach((pl) => {
        if (pl.visible) orderedPlaylists.push(pl);
      });

      res.json({ playlists: orderedPlaylists });
    } catch (err) {
      res.status(500).json({ error: 'Failed to read playlists' });
    }
  });

  app.get('/api/albums/albums', async (_req, res) => {
    try {
      const items = fs.readdirSync(albumsDir, { withFileTypes: true });
      const albums = await Promise.all(
        items
          .filter((item) => item.isDirectory())
          .map(async (item) => {
            const albumPath = path.join(albumsDir, item.name);
            const sorted = await sortedMusicFilesInAlbumFolder(albumPath);
            const first = sorted[0];
            const cover = first ? `/api/cover?file=${encodeURIComponent(`Albums/${item.name}/${first}`)}` : null;
            return { name: item.name, path: `Albums/${item.name}`, cover };
          }),
      );
      res.json({ albums });
    } catch (err) {
      res.status(500).json({ error: 'Failed to read albums' });
    }
  });

  app.get('/api/albums/tracks', async (req, res) => {
    const album = req.query.album as string;
    if (!album) return res.status(400).json({ error: 'Album name required' });

    const albumPath = path.join(albumsDir, album);
    if (!fs.existsSync(albumPath)) return res.status(404).json({ error: 'Album not found' });

    try {
      const files = fs.readdirSync(albumPath);
      const musicFiles = files.filter(file => ['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma'].includes(path.extname(file).toLowerCase()));

      const tracks = await Promise.all(
        musicFiles.map(async file => {
          const fullPath = path.join(albumPath, file);
          const stats = fs.statSync(fullPath);
          let metadata: any = {};
          try {
            const m = await parseFile(fullPath);
            metadata = {
              artist: m.common.artist || 'Unknown Artist',
              album: m.common.album || album,
              title: m.common.title || file,
              duration: m.format.duration,
              hasCover: !!m.common.picture?.[0],
              trackNo: m.common.track?.no ?? null,
              discNo: m.common.disk?.no ?? null,
            };
          } catch (e) {}

          return enrichTrackDuration({
            name: file,
            path: `Albums/${album}/${file}`,
            size: stats.size,
            modified: stats.mtime.getTime(),
            ...metadata
          });
        })
      );
      tracks.sort((a: any, b: any) => {
        const da = a.discNo != null ? Number(a.discNo) : 0;
        const db = b.discNo != null ? Number(b.discNo) : 0;
        if (da !== db) return da - db;
        const ta = a.trackNo != null ? Number(a.trackNo) : 9999;
        const tb = b.trackNo != null ? Number(b.trackNo) : 9999;
        if (ta !== tb) return ta - tb;
        return String(a.name || '').localeCompare(String(b.name || ''), undefined, { numeric: true, sensitivity: 'base' });
      });
      res.json({ tracks });
    } catch (err) {
      res.status(500).json({ error: 'Failed to read tracks' });
    }
  });

  app.get('/api/playlists/tracks', async (req, res) => {
    const playlist = String(req.query.playlist || '').trim();
    if (!playlist) return res.status(400).json({ error: 'Playlist name required' });

    const username = (req as any).session?.user?.username as string | undefined;
    let personalize: { username: string; preferredGenres: string[] } | undefined;
    if (username) {
      const row = await store.getUserRow(username);
      personalize = { username, preferredGenres: extractUserPreferredGenres(row) };
    }

    if (playlist.startsWith('daily:')) {
      await reloadMusicIndexFromCacheIfStale();
      const resolved = await resolveDailyPlaylistTracksShared(store, getMusicIndex, playlist, personalize);
      if (!resolved) return res.status(404).json({ error: 'Daily playlist not found', id: playlist });
      return res.json(resolved);
    }

    const playlistPath = path.join(playlistsDir, path.basename(playlist));
    if (!fs.existsSync(playlistPath)) {
      await reloadMusicIndexFromCacheIfStale();
      const resolved = await resolveDailyPlaylistTracksShared(store, getMusicIndex, playlist, personalize);
      if (resolved) return res.json(resolved);
      return res.status(404).json({ error: 'Playlist not found' });
    }

    try {
      const files = fs.readdirSync(playlistPath);
      const musicExtensions = ['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma'];
      const tracks = await Promise.all(
        files
          .filter(file => musicExtensions.includes(path.extname(file).toLowerCase()))
          .map(async file => {
            const filePath = path.join(playlistPath, file);
            const stats = fs.statSync(filePath);
            let metadata: any = {};
            try {
              const m = await parseFile(filePath);
              metadata = {
                artist: m.common.artist,
                album: m.common.album,
                title: m.common.title,
                duration: m.format.duration,
                hasCover: !!m.common.picture?.[0]
              };
            } catch (e) {
              console.error(`Metadata error for ${file}:`, e);
            }

            return enrichTrackDuration({
              name: file,
              path: `Playlists/${playlist}/${file}`,
              size: stats.size,
              modified: stats.mtime.getTime(),
              ...metadata
            });
          })
      );
      res.json({ tracks });
    } catch (err) {
      res.status(500).json({ error: 'Failed to read tracks' });
    }
  });

  app.get('/api/catalog/version', authenticate, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const { loadCatalogVersion } = await import('../services/musicMetadataOverrides');
    res.json({ version: await loadCatalogVersion(store) });
  });

  app.get('/api/uploads/quota', authenticate, async (req, res) => {
    try {
      const username = req.session.user!.username;
      const log = await loadUploadLog();
      const today = todayKey();
      const used = log.byDate?.[today]?.[username] || 0;
      res.json({
        used,
        limit: DAILY_UPLOAD_LIMIT,
        remaining: Math.max(0, DAILY_UPLOAD_LIMIT - used),
        resetsAt: new Date(`${today}T23:59:59Z`).toISOString(),
        maxBytes: MAX_UPLOAD_BYTES,
      });
    } catch (err: any) {
      console.error('[uploads/quota]', err);
      res.status(500).json({ error: 'Failed to read quota' });
    }
  });

  app.post('/api/uploads/track', authenticate, trackUpload.single('file'), async (req, res) => {
    const username = req.session.user!.username;
    const file = req.file;

    if (!file) return res.status(400).json({ error: 'no_file' });

    const uploadRow = await store.getUserRow(username);
    const uploadProfile = (uploadRow?.profile || {}) as Record<string, unknown>;
    if (!isArtistUser(uploadProfile) && !req.session.adminRole) {
      fs.existsSync(file.path) && fs.unlinkSync(file.path);
      return res.status(403).json({ error: 'artist_required' });
    }

    try {
      const ext = path.extname(file.originalname).toLowerCase();
      if (!allowedAudioExts.includes(ext)) {
        fs.existsSync(file.path) && fs.unlinkSync(file.path);
        return res.status(400).json({ error: 'invalid_format', allowed: allowedAudioExts });
      }

      const log = await loadUploadLog();
      const today = todayKey();
      const currentCount = log.byDate?.[today]?.[username] || 0;

      if (currentCount >= DAILY_UPLOAD_LIMIT) {
        fs.existsSync(file.path) && fs.unlinkSync(file.path);
        return res.status(429).json({
          error: 'daily_limit_reached',
          used: currentCount,
          limit: DAILY_UPLOAD_LIMIT,
        });
      }

      const baseName = sanitizeFileName(path.basename(file.originalname, ext)) || 'track';
      const stamp = Date.now().toString(36);
      const finalName = `${stamp}_${username}_${baseName}${ext}`;
      const destPath = path.join(usersMusicsDir, finalName);
      safeRenameSync(file.path, destPath);

      let title = baseName;
      let artist = 'Unknown Artist';
      let album = 'Users Musics';
      let duration = 0;
      let hasCover = false;
      try {
        const m = await parseFile(destPath);
        title = m.common.title || baseName;
        artist = m.common.artist || 'Unknown Artist';
        album = m.common.album || 'Users Musics';
        duration = m.format.duration || 0;
        hasCover = !!m.common.picture?.[0];
      } catch (e) {}

      const stats = fs.statSync(destPath);
      const relativePath = `Playlists/${USERS_MUSICS_DIR_NAME}/${finalName}`;

      const trackEntry: any = {
        name: finalName,
        path: relativePath,
        title,
        artist,
        album,
        duration,
        hasCover,
        genres: ['Users Musics'],
        category: 'User Upload',
        modified: stats.mtimeMs,
        size: stats.size,
        uploadedBy: username,
      };
      getMusicIndex().push(trackEntry);
      rebuildMusicIndexPathMap();

      log.byDate[today] = log.byDate[today] || {};
      log.byDate[today][username] = currentCount + 1;
      const displayName = (await store.getUserRow(username))?.profile?.displayName as string || username;
      log.uploads.unshift({
        username,
        displayName,
        fileName: finalName,
        originalName: file.originalname,
        title,
        artist,
        album,
        duration,
        sizeBytes: stats.size,
        path: relativePath,
        uploadedAt: Date.now(),
      });
      await saveUploadLog(log);

      const userRow = await store.getUserRow(username);
      if (userRow) {
        const playlists = userRow.playlists as any[];
        appendTrackToUploadedPlaylist(playlists, username, trackEntry);
        userRow.playlists = playlists;
        await store.saveUserRow(userRow);
      }

      await logActivity(req, 'upload_track', {
        fileName: finalName,
        originalName: file.originalname,
        title,
        artist,
        sizeBytes: stats.size,
      }, store);

      res.json({
        success: true,
        track: trackEntry,
        uploadedPlaylistId: UPLOADED_MUSICS_PLAYLIST_ID,
        used: currentCount + 1,
        remaining: Math.max(0, DAILY_UPLOAD_LIMIT - (currentCount + 1)),
        limit: DAILY_UPLOAD_LIMIT,
        maxBytes: MAX_UPLOAD_BYTES,
      });
    } catch (err: any) {
      try { file && fs.existsSync(file.path) && fs.unlinkSync(file.path); } catch {}
      console.error('[uploads/track]', err);
      res.status(500).json({ error: 'upload_failed', message: err.message });
    }
  });
}
