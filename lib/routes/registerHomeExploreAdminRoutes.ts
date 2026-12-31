import fs from 'fs';
import path from 'path';
import multer from 'multer';
import type { Express, Request, Response } from 'express';
import { optimizeCollectionCover } from '../utils/imageOptimizer';
import { invalidateCatalogArtistsCache } from '../services/catalogArtistsCache';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  buildGenreRowsFromRegistry,
  enrichGenreRowsWithCoverMosaic,
  loadCatalogGenreRegistry,
} from '../services/catalogGenreRegistry';
import {
  emptyHomeExploreCuration,
  loadHomeExploreCuration,
  normalizeCatalogArtistKey,
  normalizeHomeSections,
  normalizeNavVisibility,
  resolveCatalogArtistDisplay,
  saveHomeExploreCuration,
  type FeaturedArtistRef,
  type HomeExploreCurationDoc,
  type NewReleaseRef,
} from '../services/homeExploreCuration';
import { loadArtistIndex, rebuildArtistIndex, resolveArtistUsername } from '../services/artistIndex';
import { parseSmartQuery, scoreFieldAgainstQuery } from '../services/smartPersianSearch';
import { parseListQuery, paginateArray } from '../utils/apiPagination';
import { containInsideStorage } from '../utils/storagePath';
import { loadSuggestionsConfig, pickMosaic } from '../services/suggestionsHelper';
import {
  serializeLatestUploadTrack,
  trackReleaseTimestamp,
  type MusicIndexTrack,
} from '../services/latestUploads';
import { buildNewReleasesExplorePreview } from '../../src/shared/newReleasesPlaylist';
import {
  getArtistVerification,
  isArtistUser,
  isVerifiedArtist,
  publicStageName,
} from '../services/namayehStore';
import { resolveUserRowByIdentifier, safePublicUsername } from '../services/usernameService';
import { loadTrackPlayStats, trackStatsKey } from '../services/trackPlayStats';

export type ExploreFeaturedArtist = {
  name: string;
  displayName: string;
  count: number;
  playCount?: number;
  image: string | null;
  username: string | null;
  verified: boolean;
};

export type ExploreNewRelease = {
  name: string;
  path: string;
  cover: string | null;
  owner: string;
  id: string;
};

type TrackRow = {
  path?: string;
  artist?: string;
  artists?: string[];
  genres?: string[];
  category?: string;
  hasCover?: boolean;
};

type Deps = {
  store: MontiboxDataStore;
  adminAuthenticate: (req: Request, res: Response, next: () => void) => void;
  getMusicIndex: () => TrackRow[];
  storageDir: string;
  playlistsDir: string;
  albumsDir: string;
};

function countGenresFromIndex(musicIndex: TrackRow[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const t of musicIndex) {
    const gs = Array.isArray(t.genres) ? t.genres : [];
    for (const g of gs) {
      const key = String(g || '').trim();
      if (!key) continue;
      counts[key] = (counts[key] || 0) + 1;
    }
  }
  return counts;
}

function buildCatalogArtistMap(musicIndex: TrackRow[]) {
  const map: Record<string, { count: number; image: string | null }> = {};
  for (const t of musicIndex) {
    const names = new Set<string>();
    const primary = String(t.artist || '').trim();
    if (primary && primary !== 'Unknown Artist') names.add(primary);
    for (const raw of Array.isArray(t.artists) ? t.artists : []) {
      const name = String(raw || '').trim();
      if (name && name !== 'Unknown Artist') names.add(name);
    }
    if (!names.size) continue;
    for (const name of names) {
      if (!map[name]) map[name] = { count: 0, image: null };
      map[name].count += 1;
      if (!map[name].image && t.hasCover && t.path) {
        map[name].image = `/api/cover?file=${encodeURIComponent(t.path)}`;
      }
    }
  }
  return map;
}

export async function buildFeaturedArtistsList(
  store: MontiboxDataStore,
  musicIndex: TrackRow[],
  curation: HomeExploreCurationDoc,
): Promise<ExploreFeaturedArtist[]> {
  const catalogMap = buildCatalogArtistMap(musicIndex);
  const playStats = await loadTrackPlayStats(store).catch(() => ({ version: 1 as const, tracks: {} }));

  // Aggregate real play counts & track counts per normalized artist key.
  const aggByKey = new Map<
    string,
    { displayName: string; trackCount: number; playCount: number; image: string | null }
  >();
  for (const t of musicIndex) {
    const tKey = t.path ? trackStatsKey(t.path) : '';
    const plays = tKey ? Math.max(0, Number(playStats.tracks[tKey]?.playCount || 0)) : 0;
    const names = new Set<string>();
    const primary = String(t.artist || '').trim();
    if (primary && primary !== 'Unknown Artist') names.add(primary);
    for (const raw of Array.isArray(t.artists) ? t.artists : []) {
      const name = String(raw || '').trim();
      if (name && name !== 'Unknown Artist') names.add(name);
    }
    for (const rawName of names) {
      const aliasTarget =
        resolveCatalogArtistDisplay(rawName, curation.catalogArtistAliases || {}) || rawName;
      const key = normalizeCatalogArtistKey(aliasTarget);
      if (!key) continue;
      const existing = aggByKey.get(key) || {
        displayName: aliasTarget,
        trackCount: 0,
        playCount: 0,
        image: null,
      };
      existing.trackCount += 1;
      existing.playCount += plays;
      if (!existing.image && t.hasCover && t.path) {
        existing.image = `/api/cover?file=${encodeURIComponent(t.path)}`;
      }
      aggByKey.set(key, existing);
    }
  }

  const out: ExploreFeaturedArtist[] = [];
  const seenUsernames = new Set<string>();
  const seenStageKeys = new Set<string>();

  const countForStage = (stage: string): { count: number; playCount: number; image: string | null } => {
    const sk = normalizeCatalogArtistKey(stage);
    const agg = aggByKey.get(sk);
    if (agg) {
      return { count: agg.trackCount, playCount: agg.playCount, image: agg.image };
    }
    if (catalogMap[stage]?.count) {
      return { count: catalogMap[stage].count, playCount: 0, image: catalogMap[stage].image };
    }
    return { count: 0, playCount: 0, image: null };
  };

  // Collect all verified artists and score them strictly by total play count.
  const usernames = await store.listUsernames().catch(() => [] as string[]);
  for (const uname of usernames) {
    const row = await resolveUserRowByIdentifier(store, uname).catch(() => null);
    if (!row) continue;
    const canonical = row.username;
    const profile = (row.profile || {}) as Record<string, unknown>;
    if (!isArtistUser(profile) || !isVerifiedArtist(profile, canonical)) continue;

    const stage = publicStageName(profile, canonical);
    const stageKey = normalizeCatalogArtistKey(stage);
    if (seenUsernames.has(canonical) || (stageKey && seenStageKeys.has(stageKey))) continue;
    seenUsernames.add(canonical);
    if (stageKey) seenStageKeys.add(stageKey);

    const safeUname = safePublicUsername(profile, canonical);
    const stats = countForStage(stage);
    const pic = String(profile.profilePic || '').trim() || stats.image || null;

    out.push({
      name: stage,
      displayName: stage,
      count: stats.count,
      playCount: stats.playCount,
      image: pic,
      username: safeUname,
      verified: true,
    });
  }

  // Fallback to catalog artists only if there are zero verified artist accounts yet.
  if (out.length === 0) {
    for (const [key, agg] of aggByKey.entries()) {
      if (seenStageKeys.has(key)) continue;
      seenStageKeys.add(key);
      out.push({
        name: agg.displayName,
        displayName: agg.displayName,
        count: agg.trackCount,
        playCount: agg.playCount,
        image: agg.image,
        username: null,
        verified: false,
      });
    }
  }

  // Strict ranking: total playCount DESC -> track count DESC -> displayName ASC
  out.sort((a, b) => {
    const bp = Number(b.playCount || 0);
    const ap = Number(a.playCount || 0);
    if (bp !== ap) return bp - ap;
    if (b.count !== a.count) return b.count - a.count;
    return a.displayName.localeCompare(b.displayName, 'fa');
  });

  return out;
}

/** Public payload for GET /api/browse/featured-artists (???????? ???? / ????????). */
export async function fetchBrowseFeaturedArtists(
  store: MontiboxDataStore,
  musicIndex: TrackRow[],
  limit?: number,
) {
  const curation = await loadHomeExploreCuration(store);
  let artists = await buildFeaturedArtistsList(store, musicIndex, curation);
  if (typeof limit === 'number' && Number.isFinite(limit) && limit > 0) {
    artists = artists.slice(0, Math.min(100, Math.floor(limit)));
  }
  return { artists, updatedAt: curation.updatedAt };
}

/** All distinct catalog artists (from track metadata), sorted by track count. */
export async function fetchCatalogArtistsBrowse(
  store: MontiboxDataStore,
  musicIndex: TrackRow[],
  opts?: { q?: string; offset?: number; limit?: number; verifiedOnly?: boolean },
) {
  const curation = await loadHomeExploreCuration(store);
  const aliases = curation.catalogArtistAliases || {};
  const catalogMap = buildCatalogArtistMap(musicIndex);
  let index = await loadArtistIndex(store);
  if (!Object.keys(index.byName).length) index = await rebuildArtistIndex(store);

  const usernameByKey = new Map<string, string>();
  for (const [key, username] of Object.entries(index.byName)) {
    if (!usernameByKey.has(key)) usernameByKey.set(key, username);
  }

  // Include admin-uploaded cover overrides for catalog (unverified) artists
  const coverOverrides = await store.loadAppDocument<Record<string, string>>('catalog_artist_covers') ?? {};

  let artists: ExploreFeaturedArtist[] = Object.entries(catalogMap).map(([name, data]) => {
    const displayName = resolveCatalogArtistDisplay(name, aliases);
    const key = normalizeCatalogArtistKey(displayName);
    const username = usernameByKey.get(key) || usernameByKey.get(normalizeCatalogArtistKey(name)) || null;
    const coverOverride = coverOverrides[normalizeCatalogArtistKey(name)] ?? coverOverrides[key] ?? null;
    return {
      name,
      displayName,
      count: data.count,
      image: coverOverride || data.image,
      username,
      verified: false,
    };
  });

  const profileByUsername = new Map<
    string,
    { canonical: string; safeUsername: string; verified: boolean; image: string | null; displayName: string }
  >();
  for (const rawUsername of new Set(Object.values(index.byName))) {
    if (!rawUsername) continue;
    const row = await resolveUserRowByIdentifier(store, rawUsername);
    if (!row) continue;
    const canonical = row.username;
    const profile = row.profile as Record<string, unknown>;
    const info = {
      canonical,
      safeUsername: safePublicUsername(profile, canonical),
      verified: isVerifiedArtist(profile, canonical),
      image: String(profile.profilePic || '').trim() || null,
      displayName: publicStageName(profile, canonical),
    };
    profileByUsername.set(rawUsername, info);
    profileByUsername.set(canonical, info);
  }

  if (profileByUsername.size) {
    artists = artists.map((a) => {
      if (!a.username) return a;
      const prof = profileByUsername.get(a.username);
      if (!prof) return a;
      return {
        ...a,
        username: prof.safeUsername,
        verified: prof.verified,
        image: prof.image || a.image,
        displayName: prof.verified ? prof.displayName : a.displayName,
      };
    });
  }

  // Ensure EVERY artist account appears accurately, strictly deduped by username & normalized displayName,
  // with genuine verified status (`isVerifiedArtist` — never hardcoded true for auto-created stubs).
  try {
    const byKey = new Map<string, ExploreFeaturedArtist>();
    for (const a of artists) {
      byKey.set(normalizeCatalogArtistKey(a.displayName), a);
      byKey.set(normalizeCatalogArtistKey(a.name), a);
      if (a.username) byKey.set(`u:${a.username}`, a);
    }
    const allUsernames = await store.listUsernames();
    for (const username of allUsernames) {
      if (!username) continue;
      const row = await store.getUserRow(username);
      if (!row) continue;
      const profile = row.profile as Record<string, unknown>;
      if (!isArtistUser(profile)) continue;
      const canonical = row.username;
      const officialVerified = isVerifiedArtist(profile, canonical);
      const safeUname = safePublicUsername(profile, canonical);
      const displayName = publicStageName(profile, canonical);
      const image = String(profile.profilePic || '').trim() || null;
      const existing =
        byKey.get(`u:${safeUname}`) ||
        byKey.get(`u:${canonical}`) ||
        byKey.get(normalizeCatalogArtistKey(displayName));
      if (existing) {
        existing.verified = Boolean(existing.verified || officialVerified);
        existing.username = safeUname;
        existing.displayName = displayName;
        if (image) existing.image = image;
        byKey.set(`u:${safeUname}`, existing);
        byKey.set(`u:${canonical}`, existing);
        byKey.set(normalizeCatalogArtistKey(displayName), existing);
      } else {
        const entry: ExploreFeaturedArtist = {
          name: displayName,
          displayName,
          count: 0,
          image,
          username: safeUname,
          verified: officialVerified,
        };
        artists.push(entry);
        byKey.set(`u:${safeUname}`, entry);
        byKey.set(`u:${canonical}`, entry);
        byKey.set(normalizeCatalogArtistKey(displayName), entry);
      }
    }
  } catch { /* non-critical — fall back to catalog-derived list */ }

  artists = artists.filter((a) => Boolean(a.username));

  if (opts?.verifiedOnly) {
    artists = artists.filter((a) => a.verified === true);
  }

  // Strict deduplication by username and normalized displayName (merge counts & prefer verified/photo)
  const dedupedByUser = new Map<string, ExploreFeaturedArtist>();
  const dedupedByName = new Map<string, ExploreFeaturedArtist>();
  const deduped: ExploreFeaturedArtist[] = [];
  for (const a of artists) {
    const uname = String(a.username || '').trim();
    const nkey = normalizeCatalogArtistKey(a.displayName || a.name);
    const prev = (uname && dedupedByUser.get(uname)) || (nkey && dedupedByName.get(nkey)) || null;
    if (prev) {
      prev.count = Math.max(prev.count, a.count);
      prev.verified = prev.verified || a.verified;
      if (!prev.image && a.image) prev.image = a.image;
      continue;
    }
    const copy = { ...a };
    deduped.push(copy);
    if (uname) dedupedByUser.set(uname, copy);
    if (nkey) dedupedByName.set(nkey, copy);
  }
  artists = deduped;

  artists.sort((a, b) => b.count - a.count);

  const q = String(opts?.q || '').trim();
  if (q) {
    const parsedQ = parseSmartQuery(q);
    if (parsedQ.norm) {
      const scored = artists
        .map((a) => {
          const s = Math.max(
            scoreFieldAgainstQuery(a.displayName, parsedQ).score,
            scoreFieldAgainstQuery(a.name, parsedQ).score,
            scoreFieldAgainstQuery(a.username || '', parsedQ).score,
          );
          return { a, s };
        })
        .filter((x) => x.s >= 32)
        .sort((x, y) => y.s - x.s || y.a.count - x.a.count);
      artists = scored.map((x) => x.a);
    }
  }

  const offset = Math.max(0, Number(opts?.offset) || 0);
  const limit = Math.min(200, Math.max(1, Number(opts?.limit) || 80));
  const slice = artists.slice(offset, offset + limit);
  return {
    artists: slice,
    total: artists.length,
    offset,
    limit,
    hasMore: offset + limit < artists.length,
    updatedAt: curation.updatedAt,
  };
}

function resolveNewReleaseItem(
  ref: NewReleaseRef,
  storageDir: string,
  playlistsDir: string,
  albumsDir: string,
): ExploreNewRelease | null {
  if (ref.kind === 'catalog-playlist') {
    const rel = String(ref.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const folderName = rel.split('/').pop() || rel;
    const title = String(ref.title || folderName).trim() || folderName;
    let cover: string | null = null;
    try {
      const full = containInsideStorage(storageDir, rel);
      if (full && fs.existsSync(full)) {
        const files = fs.readdirSync(full).filter((f) => !f.startsWith('.') && /\.(mp3|flac|m4a|wav|ogg)$/i.test(f));
        if (files[0]) cover = `/api/cover?file=${encodeURIComponent(`${rel}/${files[0]}`)}`;
      }
    } catch {
      /* ignore */
    }
    return {
      name: title,
      path: rel,
      cover,
      owner: 'public',
      id: folderName,
    };
  }

  if (ref.kind === 'album') {
    const rel = String(ref.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const folderName = rel.split('/').pop() || rel;
    const title = String(ref.title || folderName).trim() || folderName;
    let cover: string | null = null;
    try {
      const full = containInsideStorage(storageDir, rel);
      if (full && fs.existsSync(full)) {
        const files = fs.readdirSync(full).filter((f) => !f.startsWith('.') && /\.(mp3|flac|m4a|wav|ogg)$/i.test(f));
        if (files[0]) cover = `/api/cover?file=${encodeURIComponent(`${rel}/${files[0]}`)}`;
      }
    } catch {
      /* ignore */
    }
    return {
      name: title,
      path: rel,
      cover,
      owner: 'public-album',
      id: folderName,
    };
  }

  if (ref.kind === 'curated-daily') {
    const curatorId = String(ref.path || '').trim();
    const title = String(ref.title || curatorId).trim() || curatorId;
    if (!curatorId) return null;
    return {
      name: title,
      path: `curated:${curatorId}`,
      cover: `/api/playlist/cover/curated/${encodeURIComponent(curatorId)}`,
      owner: 'montify',
      id: curatorId,
    };
  }

  void playlistsDir;
  void albumsDir;
  return null;
}

export async function buildBrowseInitExploreExtras(
  store: MontiboxDataStore,
  musicIndex: TrackRow[],
  storageDir: string,
  playlistsDir: string,
  albumsDir: string,
) {
  const curation = await loadHomeExploreCuration(store);
  const registry = await loadCatalogGenreRegistry(store);
  const genreCounts = countGenresFromIndex(musicIndex);
  const baseGenres = buildGenreRowsFromRegistry(registry, genreCounts);
  const genres = enrichGenreRowsWithCoverMosaic(baseGenres, musicIndex, pickMosaic).map((g) => ({
    ...g,
    latestCoverPath: g.coverMosaic[0] || null,
  }));
  const featuredArtists = await buildFeaturedArtistsList(store, musicIndex, curation);
  const latestUploads = buildNewReleasesExplorePreview(musicIndex);

  const playStats = await loadTrackPlayStats(store).catch(() => ({
    version: 1 as const,
    updatedAt: 0,
    tracks: {} as Record<string, { playCount: number }>,
  }));
  const topTracks = [...musicIndex]
    .filter((t) => String(t.path || '').trim())
    .map((track) => {
      const key = trackStatsKey(String(track.path || ''));
      const playCount = Number(playStats.tracks?.[key]?.playCount || 0);
      return {
        track,
        playCount,
        ts: trackReleaseTimestamp(track as MusicIndexTrack),
      };
    })
    .sort((a, b) => b.playCount - a.playCount || b.ts - a.ts)
    .slice(0, 20)
    .map(({ track, playCount }) => ({
      ...serializeLatestUploadTrack(track as MusicIndexTrack),
      playCount,
    }));

  const artistAlbumsMap = new Map<string, {
    key: string;
    album: string;
    albumEn: string;
    artist: string;
    trackCount: number;
    samplePath: string;
    coverUrl: string | null;
    latestTs: number;
  }>();
  for (const rawTrack of musicIndex as Array<Record<string, unknown>>) {
    const alb = String(rawTrack?.album || '').trim();
    const albEn = String(rawTrack?.albumEn || '').trim();
    if (!alb && !albEn) continue;
    const artist = String(rawTrack?.artist || '').trim() || 'مداح';
    const key = `${artist.toLowerCase()}::${(alb || albEn).toLowerCase()}`;
    const p = String(rawTrack?.path || '').trim();
    const ts = trackReleaseTimestamp(rawTrack as MusicIndexTrack);
    const prev = artistAlbumsMap.get(key);
    if (prev) {
      prev.trackCount += 1;
      if (!prev.coverUrl && rawTrack?.hasCover && p) {
        prev.coverUrl = `/api/cover?file=${encodeURIComponent(p)}`;
      }
      if (ts > prev.latestTs) prev.latestTs = ts;
    } else {
      artistAlbumsMap.set(key, {
        key,
        album: alb || albEn,
        albumEn: albEn,
        artist,
        trackCount: 1,
        samplePath: p,
        coverUrl: rawTrack?.hasCover && p ? `/api/cover?file=${encodeURIComponent(p)}` : null,
        latestTs: ts,
      });
    }
  }
  const artistAlbums = Array.from(artistAlbumsMap.values())
    .sort((a, b) => b.latestTs - a.latestTs || b.trackCount - a.trackCount)
    .slice(0, 24);

  void storageDir;
  void playlistsDir;
  void albumsDir;

  return {
    genres,
    featuredArtists,
    latestUploads,
    topTracks,
    artistAlbums,
    homeSections: curation.homeSections,
    navVisibility: curation.navVisibility,
    /** @deprecated manual curation removed � use latestUploads */
    newReleases: [],
    curationUpdatedAt: curation.updatedAt,
  };
}

export function registerHomeExploreAdminRoutes(app: Express, deps: Deps) {
  const { store, adminAuthenticate, getMusicIndex, storageDir, playlistsDir, albumsDir } = deps;

  app.get('/api/public/layout-config', async (_req, res) => {
    try {
      const doc = await loadHomeExploreCuration(store);
      res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
      res.json({
        homeSections: doc.homeSections,
        navVisibility: doc.navVisibility,
        updatedAt: doc.updatedAt,
      });
    } catch {
      const def = emptyHomeExploreCuration();
      res.json({
        homeSections: def.homeSections,
        navVisibility: def.navVisibility,
        updatedAt: 0,
      });
    }
  });

  app.get('/api/admin/home-explore/curation', adminAuthenticate, async (_req, res) => {
    const doc = await loadHomeExploreCuration(store);
    res.json({ curation: doc });
  });

  app.put('/api/admin/home-explore/curation', adminAuthenticate, async (req, res) => {
    const body = req.body || {};
    const current = await loadHomeExploreCuration(store);
    const featuredArtists = Array.isArray(body.featuredArtists)
      ? (body.featuredArtists as FeaturedArtistRef[])
      : current.featuredArtists;
    const newReleases = Array.isArray(body.newReleases)
      ? (body.newReleases as NewReleaseRef[])
      : current.newReleases;
    const catalogArtistAliases =
      body.catalogArtistAliases && typeof body.catalogArtistAliases === 'object'
        ? (body.catalogArtistAliases as Record<string, string>)
        : current.catalogArtistAliases;
    const homeSections = Array.isArray(body.homeSections)
      ? normalizeHomeSections(body.homeSections)
      : current.homeSections;
    const navVisibility =
      body.navVisibility && typeof body.navVisibility === 'object'
        ? normalizeNavVisibility(body.navVisibility)
        : current.navVisibility;

    const saved = await saveHomeExploreCuration(store, {
      ...emptyHomeExploreCuration(),
      featuredArtists,
      newReleases,
      catalogArtistAliases,
      homeSections,
      navVisibility,
    });
    res.json({ success: true, curation: saved });
  });

  app.get('/api/admin/home-explore/search-artists', adminAuthenticate, async (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const musicIndex = getMusicIndex();
    const catalogMap = buildCatalogArtistMap(musicIndex);

    const verified: Array<{
      kind: 'username';
      username: string;
      displayName: string;
      trackCount: number;
      image: string | null;
      verified: boolean;
    }> = [];

    try {
      const seenUsernames = new Set<string>();
      const seenStageKeys = new Set<string>();
      const allUsernames = await store.listUsernames();
      for (const rawUsername of allUsernames) {
        if (!rawUsername) continue;
        const row = await store.getUserRow(rawUsername).catch(() => null);
        if (!row) continue;
        const canonical = row.username;
        const profile = (row.profile || {}) as Record<string, unknown>;
        if (!isArtistUser(profile) || !isVerifiedArtist(profile, canonical)) continue;

        const stage = publicStageName(profile, canonical);
        const stageKey = normalizeCatalogArtistKey(stage);
        if (seenUsernames.has(canonical) || (stageKey && seenStageKeys.has(stageKey))) continue;
        seenUsernames.add(canonical);
        if (stageKey) seenStageKeys.add(stageKey);

        const safeUname = safePublicUsername(profile, canonical);
        const low = `${stage} ${safeUname}`.toLowerCase();
        if (q && !low.includes(q)) continue;
        const count =
          catalogMap[stage]?.count ||
          Object.entries(catalogMap).find(
            ([n]) => normalizeCatalogArtistKey(n) === stageKey,
          )?.[1]?.count ||
          0;
        verified.push({
          kind: 'username',
          username: safeUname,
          displayName: stage,
          trackCount: count,
          image: String(profile.profilePic || '').trim() || catalogMap[stage]?.image || null,
          verified: true,
        });
      }
      verified.sort((a, b) => b.trackCount - a.trackCount || a.displayName.localeCompare(b.displayName, 'fa'));
    } catch {
      /* ignore */
    }

    res.json({
      verified: verified.slice(0, 50),
      catalog: [],
    });
  });

  app.get('/api/admin/home-explore/pickables', adminAuthenticate, async (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const playlists: Array<{ kind: 'catalog-playlist'; path: string; title: string }> = [];
    const albums: Array<{ kind: 'album'; path: string; title: string }> = [];
    const curated: Array<{ kind: 'curated-daily'; path: string; title: string }> = [];

    try {
      const cfg = await loadSuggestionsConfig(store);
      for (const pl of cfg.customDailyPlaylists) {
        const title = String(pl.name || pl.id || '').trim();
        if (!title) continue;
        if (q && !title.toLowerCase().includes(q) && !String(pl.id).toLowerCase().includes(q)) continue;
        curated.push({ kind: 'curated-daily', path: pl.id, title });
      }
      if (fs.existsSync(playlistsDir)) {
        for (const name of fs.readdirSync(playlistsDir)) {
          const full = path.join(playlistsDir, name);
          if (!fs.statSync(full).isDirectory()) continue;
          const title = name;
          if (q && !title.toLowerCase().includes(q)) continue;
          playlists.push({ kind: 'catalog-playlist', path: `Playlists/${name}`, title });
        }
      }
      if (fs.existsSync(albumsDir)) {
        for (const name of fs.readdirSync(albumsDir)) {
          const full = path.join(albumsDir, name);
          if (!fs.statSync(full).isDirectory()) continue;
          const title = name;
          if (q && !title.toLowerCase().includes(q)) continue;
          albums.push({ kind: 'album', path: `Albums/${name}`, title });
        }
      }
    } catch {
      /* ignore */
    }

    res.json({ playlists: playlists.slice(0, 40), albums: albums.slice(0, 40), curated: curated.slice(0, 40) });
  });

  app.get('/api/admin/home-explore/catalog-artists', adminAuthenticate, async (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const curation = await loadHomeExploreCuration(store);
    const aliases = curation.catalogArtistAliases || {};
    const catalogMap = buildCatalogArtistMap(getMusicIndex());

    const verifiedStageKeys = new Set<string>();
    try {
      const index = await loadArtistIndex(store);
      for (const rawUsername of new Set(Object.values(index.byName))) {
        if (!rawUsername) continue;
        const row = await resolveUserRowByIdentifier(store, rawUsername);
        if (!row) continue;
        const profile = (row.profile || {}) as Record<string, unknown>;
        if (!isVerifiedArtist(profile, row.username)) continue;
        verifiedStageKeys.add(normalizeCatalogArtistKey(publicStageName(profile, row.username)));
      }
    } catch {
      /* ignore */
    }

    // Load admin-uploaded cover overrides for catalog (unverified) artists
    const coverOverrides = await store.loadAppDocument<Record<string, string>>('catalog_artist_covers') ?? {};

    const items = Object.entries(catalogMap)
      .filter(([name]) => !verifiedStageKeys.has(normalizeCatalogArtistKey(name)))
      .map(([name, data]) => ({
        name,
        displayName: resolveCatalogArtistDisplay(name, aliases),
        trackCount: data.count,
        aliasKey: normalizeCatalogArtistKey(name),
        image: data.image,
        coverUrl: coverOverrides[normalizeCatalogArtistKey(name)] ?? null,
      }))
      .filter((a) => {
        if (!q) return true;
        return `${a.name} ${a.displayName}`.toLowerCase().includes(q);
      })
      .sort((a, b) => b.trackCount - a.trackCount || a.name.localeCompare(b.name, 'fa'))
      .slice(0, 80);

    res.json({ artists: items, aliases });
  });

  // Upload cover image for a catalog (unverified) artist
  const catalogCoverUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 8 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (!file.mimetype?.startsWith('image/')) { cb(new Error('invalid_image')); return; }
      cb(null, true);
    },
  });

  app.post('/api/admin/catalog-artist-cover', adminAuthenticate, catalogCoverUpload.single('cover'), async (req, res) => {
    const file = req.file;
    const artistName = String(req.body?.artistName || '').trim();
    if (!artistName || !file?.buffer?.length) {
      return res.status(400).json({ error: 'artistName and cover file required' });
    }
    try {
      const slug = normalizeCatalogArtistKey(artistName).replace(/[^a-z0-9؀-ۿ]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
      const bannersDir = path.join(storageDir, 'ArtistBanners');
      fs.mkdirSync(bannersDir, { recursive: true });
      const coverPath = path.join(bannersDir, `catalog_${slug}.webp`);
      const opt = await optimizeCollectionCover(file.buffer, { maxSize: 900, fit: 'cover' });
      await fs.promises.writeFile(coverPath, opt.buffer);
      const coverUrl = `/api/artist-banner/catalog_${slug}`;
      const overrides = await store.loadAppDocument<Record<string, string>>('catalog_artist_covers') ?? {};
      overrides[normalizeCatalogArtistKey(artistName)] = coverUrl;
      await store.saveAppDocument('catalog_artist_covers', overrides);
      invalidateCatalogArtistsCache();
      res.json({ success: true, coverUrl: `${coverUrl}?t=${Date.now()}` });
    } catch (err) {
      console.error('[admin/catalog-artist-cover]', err);
      res.status(500).json({ error: 'cover_upload_failed' });
    }
  });
}