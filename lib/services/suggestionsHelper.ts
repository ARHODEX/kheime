import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { CURATED_DAILY_PREFIX, curatorIdFromDailyPayloadId, snapshotFromDailyBuilt, syncCuratedDailyFavoritesAsync, type SavedLibraryPlaylist } from '../../src/shared/playlistLibraryRefs';
import { catalogPathFromLyricsClientInput } from '../../src/shared/lyricsPath';
import fs from 'fs';
import path from 'path';
import { buildNewReleasesPlaylistPayload } from '../../src/shared/newReleasesPlaylist';

export const SUGGEST_TRACKS_MIN = 8;
export const SUGGEST_TRACKS_MAX = 24;
export const SUGGEST_MIN_GENRE_TRACKS = 5;
export const SUGGEST_PLAYLIST_COUNT = 6;

export const PLAYLIST_FLAIR = [
  'Daily Mix', 'Heat', 'Pulse', 'Refuge', 'Late Night', 'Sunrise',
  'Throwback', 'Fresh Cuts', 'On Repeat', 'Mood Board', 'Slow Burn', 'Heavy Rotation',
];

export const todayKey = () => {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
};

export const seededRng = (seed: number) => {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export const hashString = (input: string) => {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h = Math.imul(h ^ input.charCodeAt(i), 16777619);
  }
  return h >>> 0;
};

export const shuffleInPlace = <T,>(arr: T[], rng: () => number) => {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
};

export const projectTrack = (track: any) => ({
  name: track.name,
  path: track.path,
  title: track.title,
  ...(track.titleEn ? { titleEn: track.titleEn } : {}),
  artist: track.artist,
  ...(track.artistEn ? { artistEn: track.artistEn } : {}),
  album: track.album,
  ...(track.albumEn ? { albumEn: track.albumEn } : {}),
  duration: track.duration,
  hasCover: track.hasCover,
  genres: track.genres,
  ...(track.created_date ? { created_date: track.created_date } : {}),
  ...(track.createdAt || track.createdDate ? { createdAt: track.createdAt || track.createdDate } : {}),
});

export const pickMosaic = (tracks: any[], count = 4) => {
  const result: string[] = [];
  const seenAlbums = new Set<string>();
  const seenPaths = new Set<string>();

  const albumKey = (t: any) => {
    const key = (t?.album || '').trim().toLowerCase();
    return key || `__no-album-${(t?.path || '').toLowerCase()}`;
  };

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

  for (const t of tracks) {
    if (!t?.path || seenPaths.has(t.path)) continue;
    if (!t.hasCover) continue;
    seenPaths.add(t.path);
    result.push(t.path);
    if (result.length >= count) return result;
  }

  for (const t of tracks) {
    if (!t?.path || seenPaths.has(t.path)) continue;
    seenPaths.add(t.path);
    result.push(t.path);
    if (result.length >= count) return result;
  }

  return result;
};

export const buildGenrePlaylist = (
  genre: string,
  dayKey: string,
  getMusicIndex: () => any[],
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

export const slugify = (input: string) =>
  input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

export const resolveTrackByCatalogPath = (rawPath: string, getMusicIndex: () => any[]) => {
  const key = catalogPathFromLyricsClientInput(rawPath);
  for (const t of getMusicIndex()) {
    if (!t?.path) continue;
    if (t.path === rawPath || catalogPathFromLyricsClientInput(t.path) === key) return t;
  }
  return null;
};

export type CustomDailyPlaylistConfig = {
  id: string;
  name: string;
  nameEn?: string;
  genres: string[];
  trackCount?: number;
  trackMin?: number;
  trackMax?: number;
  paths?: string[];
  showOnHome?: boolean;
  visible?: boolean;
  sortMode?: 'manual' | 'newest' | 'oldest' | 'title';
  /** Manual cover — track path or CuratedCovers/{id}.jpg */
  coverPath?: string | null;
};

export type ResolvedSuggestionsConfig = {
  cacheBustNonce: number;
  dailyRefreshMinutes: number;
  dailyPlaylistCount: number;
  dailyTracksMin: number;
  dailyTracksMax: number;
  dailyMinGenreTracks: number;
  customDailyPlaylists: CustomDailyPlaylistConfig[];
};

export async function loadSuggestionsConfig(store: MontiboxDataStore): Promise<ResolvedSuggestionsConfig> {
  const raw = (await store.loadAppDocument<any>('suggestions_config')) || {};
  const custom = Array.isArray(raw.customDailyPlaylists)
    ? raw.customDailyPlaylists.filter((x: any) => x && String(x.id || '').trim())
    : [];

  const storageDir = process.env.STORAGE_DIR || path.join(process.cwd(), 'users');
  const playlistsDir = path.join(storageDir, 'Playlists');
  const albumsDir = path.join(storageDir, 'Albums');

  const allAvailable = new Map<string, { id: string; name: string; genres: string[]; showOnHome: boolean; visible: boolean; coverPath?: string | null }>();

  // 1. Add latest-new-uploads system playlist
  allAvailable.set('latest-new-uploads', {
    id: 'latest-new-uploads',
    name: '۵۰ نوای اخیراً منتشر شده',
    genres: [],
    showOnHome: true,
    visible: true,
  });

  // 2. Scan Playlists directory
  try {
    if (fs.existsSync(playlistsDir)) {
      const items = fs.readdirSync(playlistsDir, { withFileTypes: true });
      for (const item of items) {
        if (item.isDirectory() && item.name !== 'Users-Musics') {
          const id = `Playlists/${item.name}`;
          allAvailable.set(id, {
            id,
            name: item.name,
            genres: [],
            showOnHome: false,
            visible: true,
          });
        }
      }
    }
  } catch (err) {
    console.error('[loadSuggestionsConfig] Failed to scan playlists dir:', err);
  }

  // 3. Scan Albums directory
  try {
    if (fs.existsSync(albumsDir)) {
      const items = fs.readdirSync(albumsDir, { withFileTypes: true });
      for (const item of items) {
        if (item.isDirectory()) {
          const id = `Albums/${item.name}`;
          allAvailable.set(id, {
            id,
            name: item.name,
            genres: [],
            showOnHome: false,
            visible: true,
          });
        }
      }
    }
  } catch (err) {
    console.error('[loadSuggestionsConfig] Failed to scan albums dir:', err);
  }

  // Merge database configuration with scanned filesystem playlists/albums
  const mergedPlaylists: any[] = [];
  const processedIds = new Set<string>();

  for (const c of custom) {
    const id = String(c.id || '').trim();
    if (!id) continue;

    const isDiskItem = id.startsWith('Playlists/') || id.startsWith('Albums/');
    const isSystemItem = id === 'latest-new-uploads';

    if (isSystemItem || !isDiskItem || allAvailable.has(id)) {
      const diskDefault = allAvailable.get(id);
      const name = String(c.name || diskDefault?.name || id || 'Playlist').trim();
      const nameEn = c.nameEn ? String(c.nameEn).trim() : undefined;
      const genres = Array.isArray(c.genres) ? c.genres.map((g: any) => String(g).trim()).filter(Boolean) : (diskDefault?.genres || []);
      const paths = Array.isArray(c.paths) ? c.paths.map((p: any) => String(p).trim()).filter(Boolean) : undefined;
      
      let trackCount: number | undefined;
      if (c.trackCount !== undefined && c.trackCount !== null && Number.isFinite(Number(c.trackCount))) {
        trackCount = Math.max(1, Math.min(200, Math.floor(Number(c.trackCount))));
      } else if (
        c.trackMin !== undefined &&
        c.trackMax !== undefined &&
        Number(c.trackMin) === Number(c.trackMax) &&
        Number.isFinite(Number(c.trackMin))
      ) {
        trackCount = Math.max(1, Math.min(200, Math.floor(Number(c.trackMin))));
      }
      
      const trackMin = c.trackMin !== undefined ? Number(c.trackMin) : undefined;
      const trackMax = c.trackMax !== undefined ? Number(c.trackMax) : undefined;
      const showOnHome = c.showOnHome !== false;
      const visible = c.visible !== false;
      const coverPath = c.coverPath || diskDefault?.coverPath || null;
      const sortMode: CustomDailyPlaylistConfig['sortMode'] =
        c.sortMode === 'newest' || c.sortMode === 'oldest' || c.sortMode === 'title' ? c.sortMode : 'manual';

      mergedPlaylists.push({ id, name, ...(nameEn ? { nameEn } : {}), genres, paths, trackCount, trackMin, trackMax, sortMode, showOnHome, visible, coverPath });
      processedIds.add(id);
    }
  }

  // Append any newly discovered available playlists that were not in DB
  for (const [id, value] of allAvailable.entries()) {
    if (!processedIds.has(id)) {
      mergedPlaylists.push(value);
    }
  }

  const dailyTracksMin = Math.max(1, Math.min(200, Number(raw.dailyTracksMin) || SUGGEST_TRACKS_MIN));
  let dailyTracksMax = Math.max(1, Math.min(200, Number(raw.dailyTracksMax) || SUGGEST_TRACKS_MAX));
  if (dailyTracksMax < dailyTracksMin) dailyTracksMax = dailyTracksMin;
  return {
    cacheBustNonce: Number.isFinite(raw.cacheBustNonce) ? Number(raw.cacheBustNonce) : 0,
    dailyRefreshMinutes: Math.max(5, Math.min(7 * 24 * 60, Number(raw.dailyRefreshMinutes) || 60)),
    dailyPlaylistCount: Math.max(1, Math.min(50, Number(raw.dailyPlaylistCount) || SUGGEST_PLAYLIST_COUNT)),
    dailyTracksMin,
    dailyTracksMax,
    dailyMinGenreTracks: Math.max(1, Math.min(500, Number(raw.dailyMinGenreTracks) || SUGGEST_MIN_GENRE_TRACKS)),
    customDailyPlaylists: mergedPlaylists,
  };
}

/** Release date (newest first). Falls back to unified createdAt/createdDate, then file mtime. */
const byReleaseDateDesc = (a: any, b: any): number => {
  const ta = a?.created_date ? Date.parse(String(a.created_date)) : Number(a?.createdAt || a?.createdDate || a?.modified || 0);
  const tb = b?.created_date ? Date.parse(String(b.created_date)) : Number(b?.createdAt || b?.createdDate || b?.modified || 0);
  return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
};

export const buildCustomDailyPlaylist = (
  pl: CustomDailyPlaylistConfig,
  dayKey: string,
  period: number,
  cfg: ResolvedSuggestionsConfig,
  getMusicIndex: () => any[],
  userSalt = '',
): any | null => {
  let fixedCount: number | null = null;
  if (pl.trackCount !== undefined && pl.trackCount !== null && Number.isFinite(Number(pl.trackCount))) {
    fixedCount = Math.max(1, Math.min(200, Math.floor(Number(pl.trackCount))));
  } else if (
    pl.trackMin !== undefined &&
    pl.trackMax !== undefined &&
    Number(pl.trackMin) === Number(pl.trackMax) &&
    Number.isFinite(Number(pl.trackMin))
  ) {
    fixedCount = Math.max(1, Math.min(200, Math.floor(Number(pl.trackMin))));
  }
  const tMin = fixedCount ?? Math.max(1, pl.trackMin ?? cfg.dailyTracksMin);
  let tMax = fixedCount ?? Math.max(tMin, pl.trackMax ?? cfg.dailyTracksMax);
  tMax = Math.min(200, tMax);
  const seedExtra = `${cfg.cacheBustNonce}:${period}:${pl.id}${userSalt ? `:${userSalt}` : ''}`;
  const rng = seededRng(hashString(seedExtra));
  // Cache-bust token for cover URLs — bumped on every cover upload so a replaced
  // cover (written to the same path) is re-fetched instead of served stale.
  const coverBust = Number(cfg.cacheBustNonce) || 0;

  // Special handle for 50 Recently Uploaded system playlist
  if (pl.id === 'latest-new-uploads') {
    const { tracks, playlist } = buildNewReleasesPlaylistPayload(getMusicIndex());
    const coverTrack = tracks.find((t: any) => t.hasCover) || tracks[0];
    const rawForMosaic = tracks.map((t: any) => getMusicIndex().find((x) => x.path === t.path)).filter(Boolean);
    const coverMosaic = pickMosaic(rawForMosaic, 4);
    const coverPath = pl.coverPath || playlist.cover || null;
    return {
      id: pl.id,
      curatorId: pl.id,
      kind: 'daily',
      name: pl.name || playlist.name,
      nameEn: pl.nameEn || '50 New Releases',
      genre: 'منتخب جدید',
      description: playlist.description,
      coverPath,
      coverBust,
      coverMosaic,
      trackCount: tracks.length,
      tracks: tracks.slice(0, tMax),
    };
  }

  // Special handle for filesystem Playlists/Albums
  if (pl.id.startsWith('Playlists/') || pl.id.startsWith('Albums/')) {
    const prefix = pl.id + '/';
    const pool = getMusicIndex().filter((t) => t.path && (t.path === pl.id || t.path.startsWith(prefix)));
    if (pl.sortMode === 'oldest') {
      pool.sort((a, b) => -byReleaseDateDesc(a, b));
    } else if (pl.sortMode === 'title') {
      pool.sort((a, b) => String(a?.title || a?.name || '').localeCompare(String(b?.title || b?.name || ''), 'fa'));
    } else {
      pool.sort(byReleaseDateDesc); // newest first
    }
    const tracks = pool.map(projectTrack);
    const coverTrack = tracks.find((t: any) => t.hasCover) || tracks[0];
    const rawForMosaic = tracks.map((t: any) => getMusicIndex().find((x) => x.path === t.path)).filter(Boolean);
    const coverMosaic = pickMosaic(rawForMosaic, 4);
    const coverPath = pl.coverPath || (coverTrack?.hasCover ? coverTrack.path : null);
    
    return {
      id: pl.id,
      curatorId: pl.id,
      kind: 'daily',
      name: pl.name,
      genre: pl.genres[0] || (pl.id.startsWith('Albums/') ? 'Album' : 'Playlist'),
      description: pl.genres.length > 0 ? `گلچین — ${pl.genres.join('، ')}.` : (pl.id.startsWith('Albums/') ? 'آلبوم موسیقی' : 'لیست پخش خیمه'),
      coverPath,
      coverBust,
      coverMosaic,
      trackCount: tracks.length,
      tracks: tracks.slice(0, tMax),
    };
  }

  if (pl.paths && pl.paths.length > 0) {
    const resolved = pl.paths.map((p) => resolveTrackByCatalogPath(p, getMusicIndex)).filter(Boolean);
    if (pl.sortMode === 'oldest') {
      resolved.sort((a, b) => -byReleaseDateDesc(a, b));
    } else if (pl.sortMode === 'newest') {
      resolved.sort(byReleaseDateDesc);
    } else if (pl.sortMode === 'title') {
      resolved.sort((a, b) => String(a?.title || a?.name || '').localeCompare(String(b?.title || b?.name || ''), 'fa'));
    }
    const tracks = resolved.map(projectTrack);
    if (!tracks.length) return null;
    const cap = fixedCount ?? tMax;
    const trimmed = tracks.slice(0, Math.min(tracks.length, cap));
    const coverTrack = trimmed.find((t: any) => t.hasCover) || trimmed[0];
    const rawForMosaic = trimmed.map((t: any) => getMusicIndex().find((x) => x.path === t.path)).filter(Boolean);
    const coverMosaic = pickMosaic(rawForMosaic, 4);
    const coverPath = pl.coverPath || (coverTrack?.hasCover ? coverTrack.path : null);
    return {
      id: `daily:${dayKey}:${slugify(pl.id)}`,
      curatorId: pl.id,
      kind: 'daily',
      name: pl.name,
      ...(pl.nameEn ? { nameEn: pl.nameEn } : {}),
      genre: pl.genres[0] || 'منتخب',
      description:
        pl.genres.length > 0
          ? `گلچین دستی — ${pl.genres.join('، ')}.`
          : 'گلچین دستی از کتابخانه خیمه.',
      coverPath,
      coverBust,
      coverMosaic,
      trackCount: trimmed.length,
      tracks: trimmed,
    };
  }

  const genreSet = new Set(pl.genres);
  if (!genreSet.size) return null;
  const pool = getMusicIndex().filter((t) => Array.isArray(t.genres) && t.genres.some((g) => genreSet.has(g)));
  if (!pool.length) return null;

  const local = pool.slice();
  shuffleInPlace(local, rng); // random selection for daily variety…
  const target =
    fixedCount != null
      ? Math.min(fixedCount, local.length)
      : Math.min(tMax, Math.max(tMin, Math.floor(tMin + rng() * (tMax - tMin + 1))));
  const selected = local.slice(0, Math.min(target, local.length));
  selected.sort(byReleaseDateDesc); // …but display newest-first like the manual playlists
  const tracks = selected.map(projectTrack);
  if (!tracks.length) return null;

  const coverTrack = tracks.find((t: any) => t.hasCover) || tracks[0];
  const rawForMosaic = tracks.map((t: any) => getMusicIndex().find((x) => x.path === t.path)).filter(Boolean);
  const coverMosaic = pickMosaic(rawForMosaic, 4);
  const coverPath = pl.coverPath || (coverTrack?.hasCover ? coverTrack.path : null);

  return {
    id: `daily:${dayKey}:${slugify(pl.id)}`,
    curatorId: pl.id,
    kind: 'daily',
    name: pl.name,
    ...(pl.nameEn ? { nameEn: pl.nameEn } : {}),
    genre: pl.genres.length === 1 ? pl.genres[0] : pl.genres.join(' + '),
    description: `گلچین روزانه از ${pl.genres.join('، ')}.`,
    coverPath,
    coverMosaic,
    trackCount: tracks.length,
    tracks,
  };
};

export async function buildDailySuggestionsPayload(
  store: MontiboxDataStore,
  getMusicIndex: () => any[],
  cfg?: ResolvedSuggestionsConfig,
  personalize?: { username: string; preferredGenres: string[] },
  opts?: { homeOnly?: boolean },
): Promise<{ date: string; playlists: any[] }> {
  const resolved = cfg ?? (await loadSuggestionsConfig(store));
  const dayKey = todayKey();
  const refreshMs = resolved.dailyRefreshMinutes * 60 * 1000;
  const period = Math.floor(Date.now() / refreshMs);
  let playlists: any[];
  const userSalt = personalize?.username || '';

  if (resolved.customDailyPlaylists.length > 0) {
    const visible = resolved.customDailyPlaylists.filter((pl) => pl.visible !== false);
    const source = opts?.homeOnly
      ? visible.filter((pl) => pl.showOnHome !== false)
      : visible;
    playlists = source
      .map((pl) => buildCustomDailyPlaylist(pl, dayKey, period, resolved, getMusicIndex, userSalt))
      .filter(Boolean);
  } else {
    const genreCounts: Record<string, number> = {};
    for (const t of getMusicIndex()) {
      if (Array.isArray(t.genres)) {
        for (const g of t.genres) genreCounts[g] = (genreCounts[g] || 0) + 1;
      }
    }

    const popularGenres = Object.entries(genreCounts)
      .filter(([_, count]) => count >= resolved.dailyMinGenreTracks)
      .sort((a, b) => b[1] - a[1]);

    let selectedGenres: [string, number][];
    if (personalize?.username) {
      const rngPick = seededRng(
        hashString(
          `dailyGenres:${dayKey}:${period}:${resolved.cacheBustNonce}:${personalize.username}`,
        ),
      );
      const pool = popularGenres.slice();
      shuffleInPlace(pool, rngPick);
      const pref = new Set((personalize.preferredGenres || []).filter(Boolean));
      if (pref.size > 0) {
        const preferred = pool.filter(([g]) => pref.has(g));
        const rest = pool.filter(([g]) => !pref.has(g));
        selectedGenres = [...preferred, ...rest].slice(0, resolved.dailyPlaylistCount);
      } else {
        selectedGenres = pool.slice(0, resolved.dailyPlaylistCount);
      }
    } else {
      selectedGenres = popularGenres.slice(0, resolved.dailyPlaylistCount);
    }

    playlists = selectedGenres
      .map(([genre]) =>
        buildGenrePlaylist(genre, dayKey, getMusicIndex, {
          tracksMin: resolved.dailyTracksMin,
          tracksMax: resolved.dailyTracksMax,
          minGenreTracks: resolved.dailyMinGenreTracks,
          seedExtra: `${resolved.cacheBustNonce}:${period}${userSalt ? `:${userSalt}` : ''}`,
        }),
      )
      .filter(Boolean);
  }

  return { date: dayKey, playlists };
}

export const buildCuratedDailySnapshotForLibrary = async (
  store: MontiboxDataStore,
  getMusicIndex: () => any[],
  curatorId: string,
  username?: string,
): Promise<SavedLibraryPlaylist | null> => {
  const cfg = await loadSuggestionsConfig(store);
  const pl = cfg.customDailyPlaylists.find((c) => c.id === curatorId);
  if (!pl) return null;
  const dayKey = todayKey();
  const refreshMs = cfg.dailyRefreshMinutes * 60 * 1000;
  const period = Math.floor(Date.now() / refreshMs);
  const built = buildCustomDailyPlaylist(pl, dayKey, period, cfg, getMusicIndex, username || '');
  if (!built) return null;
  return snapshotFromDailyBuilt(built as Record<string, unknown>, curatorId);
};

/** Resolve tracks for admin daily / suggestion playlist by payload id or curatorId. */
export async function resolveDailyPlaylistTracks(
  store: MontiboxDataStore,
  getMusicIndex: () => any[],
  ref: string,
  personalize?: { username: string; preferredGenres: string[] },
): Promise<{ playlist: Record<string, unknown>; tracks: any[] } | null> {
  const trimmed = String(ref || '').trim();
  if (!trimmed) return null;

  const cfg = await loadSuggestionsConfig(store);
  const slug = curatorIdFromDailyPayloadId(trimmed) || trimmed;
  const plConfig = cfg.customDailyPlaylists.find(
    (c) => c.id === slug || c.id === trimmed || slugify(c.id) === slug,
  );

  const dayKey = todayKey();
  const refreshMs = cfg.dailyRefreshMinutes * 60 * 1000;
  const period = Math.floor(Date.now() / refreshMs);
  const userSalt = personalize?.username || '';

  if (plConfig) {
    const built = buildCustomDailyPlaylist(plConfig, dayKey, period, cfg, getMusicIndex, userSalt);
    if (built) {
      const { tracks, ...playlist } = built;
      return { playlist, tracks: Array.isArray(tracks) ? tracks : [] };
    }
  }

  const payload = await buildDailySuggestionsPayload(store, getMusicIndex, cfg, personalize, {
    homeOnly: false,
  });
  const found = payload.playlists.find((p: any) => {
    if (p.id === trimmed) return true;
    if (trimmed.startsWith('daily:') && p.id === trimmed) return true;
    const cid = String(p.curatorId || '');
    return cid === slug || slugify(cid) === slug;
  });
  if (!found) return null;
  const { tracks, ...playlist } = found;
  return { playlist, tracks: Array.isArray(tracks) ? tracks : [] };
};

export const syncAllUsersCuratedLibraryPlaylists = async (
  store: MontiboxDataStore,
  getMusicIndex: () => any[],
) => {
  const cfg = await loadSuggestionsConfig(store);
  const activeIds = new Set(cfg.customDailyPlaylists.map((c) => c.id));
  const users = await store.listUsernames();
  for (const username of users) {
    const row = await store.getUserRow(username);
    if (!row) continue;
    const before = Array.isArray(row.favoritePlaylists) ? row.favoritePlaylists : [];
    const after = await syncCuratedDailyFavoritesAsync(before, activeIds, (curatorId) =>
      buildCuratedDailySnapshotForLibrary(store, getMusicIndex, curatorId, username),
    );
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      row.favoritePlaylists = after;
      await store.saveUserRow(row);
    }
  }
};
