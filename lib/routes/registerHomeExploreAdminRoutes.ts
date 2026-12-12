import fs from 'fs';
import path from 'path';
import multer from 'multer';
import sharp from 'sharp';
import type { Express, Request, Response } from 'express';
import { invalidateCatalogArtistsCache } from '../services/catalogArtistsCache';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { buildGenreRowsFromRegistry, loadCatalogGenreRegistry } from '../services/catalogGenreRegistry';
import {
  emptyHomeExploreCuration,
  loadHomeExploreCuration,
  normalizeCatalogArtistKey,
  resolveCatalogArtistDisplay,
  saveHomeExploreCuration,
  type FeaturedArtistRef,
  type HomeExploreCurationDoc,
  type NewReleaseRef,
} from '../services/homeExploreCuration';
import { loadArtistIndex, rebuildArtistIndex, resolveArtistUsername } from '../services/artistIndex';
import { parseListQuery, paginateArray } from '../utils/apiPagination';
import { containInsideStorage } from '../utils/storagePath';
import { loadSuggestionsConfig } from '../services/suggestionsHelper';
import { buildNewReleasesExplorePreview } from '../../src/shared/newReleasesPlaylist';
import {
  getArtistVerification,
  isArtistUser,
  isVerifiedArtist,
  publicStageName,
} from '../services/namayehStore';
import { resolveUserRowByIdentifier, safePublicUsername } from '../services/usernameService';

export type ExploreFeaturedArtist = {
  name: string;
  displayName: string;
  count: number;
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
  const aliases = curation.catalogArtistAliases || {};
  const out: ExploreFeaturedArtist[] = [];
  const seen = new Set<string>();

  // Pre-load artist index so catalog-type entries can resolve a username → profilePic
  let artistIndex = await loadArtistIndex(store);
  if (!Object.keys(artistIndex.byName).length) artistIndex = await rebuildArtistIndex(store);

  // Admin-uploaded photos for unverified/catalog artists live here (same source the main
  // artists list reads). Featured artists must honour it too — otherwise a freshly-set photo
  // shows everywhere EXCEPT the popular section, which kept an old/non-existent profilePic.
  const coverOverrides = (await store.loadAppDocument<Record<string, string>>('catalog_artist_covers')) ?? {};
  const coverFor = (name: string): string | null => coverOverrides[normalizeCatalogArtistKey(name)] ?? null;

  // Helper: look up profile photo for any artist name via the index
  const resolveProfilePic = async (artistName: string): Promise<{ pic: string | null; username: string | null; canonical: string | null; verified: boolean }> => {
    const key = normalizeCatalogArtistKey(artistName);
    const rawUsername = artistIndex.byName[key] ?? null;
    if (!rawUsername) return { pic: null, username: null, canonical: null, verified: false };
    const row = await resolveUserRowByIdentifier(store, rawUsername).catch(() => null);
    if (!row) return { pic: null, username: null, canonical: null, verified: false };
    const profile = (row.profile || {}) as Record<string, unknown>;
    const pic = String(profile.profilePic || '').trim() || null;
    const verified = isVerifiedArtist(profile, row.username);
    return {
      pic,
      username: safePublicUsername(profile, row.username),
      canonical: row.username,
      verified,
    };
  };

  for (const ref of curation.featuredArtists) {
    if (ref.kind === 'username') {
      const rawRef = String(ref.username || '').trim();
      if (!rawRef) continue;
      // Resolve aliases, phone legacy handles, or stage names to the canonical user record.
      let row = await resolveUserRowByIdentifier(store, rawRef);
      if (!row) {
        const artistMatch = await resolveArtistUsername(store, rawRef);
        if (artistMatch) {
          row = await resolveUserRowByIdentifier(store, artistMatch);
        }
      }
      if (!row) continue;
      const username = row.username;
      if (seen.has(`u:${username}`)) continue;
      seen.add(`u:${username}`);
      const profile = (row.profile || {}) as Record<string, unknown>;
      if (!isArtistUser(profile)) continue;
      const verified = isVerifiedArtist(profile, username);
      const stage = publicStageName(profile, username);
      const safeUname = safePublicUsername(profile, username);
      const pic = String(profile.profilePic || '').trim();
      const count =
        catalogMap[stage]?.count ||
        Object.entries(catalogMap).find(([n]) => normalizeCatalogArtistKey(n) === normalizeCatalogArtistKey(stage))
          ?.[1]?.count ||
        0;
      out.push({
        name: stage,
        displayName: stage,
        count,
        // Priority (matches the main artists list): account profilePic → admin cover override
        // → default avatar. Never a random track cover.
        image: pic || coverFor(stage) || coverFor(rawRef) || null,
        username: safeUname,
        verified,
      });
      continue;
    }

    const catalogName = String(ref.name || '').trim();
    if (!catalogName || seen.has(`c:${normalizeCatalogArtistKey(catalogName)}`)) continue;
    seen.add(`c:${normalizeCatalogArtistKey(catalogName)}`);
    const data = catalogMap[catalogName] || { count: 0, image: null };
    const displayName = resolveCatalogArtistDisplay(catalogName, aliases);

    // Try to find a verified user account for this catalog artist
    const { pic, username, verified } = await resolveProfilePic(catalogName);
    if (!username) continue;

    out.push({
      name: catalogName,
      displayName,
      count: data.count,
      // Priority (matches the main artists list): account profilePic → admin cover override
      // → track-derived image. The cover override is the photo admins set for unverified
      // artists; without it the popular section kept showing an old/non-existent profilePic.
      image: pic || coverFor(catalogName) || coverFor(displayName) || data.image || null,
      username,
      verified,
    });
  }

  return out.filter((artist) => Boolean(artist.username));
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

  // Ensure EVERY verified artist appears in the public list — even those with no
  // catalog tracks, or whose track artist-name doesn't normalize to their profile.
  // Manually-verified users must be discoverable in the app's هنرمندان section.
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
      const safeUname = safePublicUsername(profile, canonical);
      const displayName = publicStageName(profile, canonical);
      const image = String(profile.profilePic || '').trim() || null;
      const existing =
        byKey.get(`u:${safeUname}`) ||
        byKey.get(`u:${canonical}`) ||
        byKey.get(normalizeCatalogArtistKey(displayName));
      if (existing) {
        existing.verified = true;
        existing.username = safeUname;
        existing.displayName = displayName;
        if (image) existing.image = image;
      } else {
        artists.push({ name: displayName, displayName, count: 0, image, username: safeUname, verified: true });
      }
    }
  } catch { /* non-critical — fall back to catalog-derived list */ }

  artists = artists.filter((a) => Boolean(a.username));

  if (opts?.verifiedOnly) {
    artists = artists.filter((a) => a.verified);
  }

  artists.sort((a, b) => b.count - a.count);

  // Apply verifiedOnly filter before search/pagination so total counts are accurate
  if (opts?.verifiedOnly) {
    artists = artists.filter((a) => a.verified === true);
  }

  const q = String(opts?.q || '')
    .trim()
    .toLowerCase();
  if (q) {
    artists = artists.filter((a) => {
      const hay = [a.name, a.displayName, a.username || ''].join(' ').toLowerCase();
      return hay.includes(q);
    });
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
        const files = fs.readdirSync(full).filter((f) => /\.(mp3|flac|m4a|wav|ogg)$/i.test(f));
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
        const files = fs.readdirSync(full).filter((f) => /\.(mp3|flac|m4a|wav|ogg)$/i.test(f));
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
  const genres = buildGenreRowsFromRegistry(registry, genreCounts);
  const featuredArtists = await buildFeaturedArtistsList(store, musicIndex, curation);
  const latestUploads = buildNewReleasesExplorePreview(musicIndex);

  void storageDir;
  void playlistsDir;
  void albumsDir;

  return {
    genres,
    featuredArtists,
    latestUploads,
    /** @deprecated manual curation removed � use latestUploads */
    newReleases: [],
    curationUpdatedAt: curation.updatedAt,
  };
}

export function registerHomeExploreAdminRoutes(app: Express, deps: Deps) {
  const { store, adminAuthenticate, getMusicIndex, storageDir, playlistsDir, albumsDir } = deps;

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

    const saved = await saveHomeExploreCuration(store, {
      ...emptyHomeExploreCuration(),
      featuredArtists,
      newReleases,
      catalogArtistAliases,
    });
    res.json({ success: true, curation: saved });
  });

  app.get('/api/admin/home-explore/search-artists', adminAuthenticate, async (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const musicIndex = getMusicIndex();
    const catalogMap = buildCatalogArtistMap(musicIndex);
    const curation = await loadHomeExploreCuration(store);
    const aliases = curation.catalogArtistAliases || {};

    const verified: Array<{
      kind: 'username';
      username: string;
      displayName: string;
      trackCount: number;
      image: string | null;
      verified: boolean;
    }> = [];

    try {
      const index = await loadArtistIndex(store);
      const seen = new Set<string>();
      for (const rawUsername of new Set(Object.values(index.byName))) {
        if (!rawUsername) continue;
        const row = await resolveUserRowByIdentifier(store, rawUsername);
        if (!row) continue;
        const canonical = row.username;
        if (seen.has(canonical)) continue;
        seen.add(canonical);
        const profile = (row.profile || {}) as Record<string, unknown>;
        if (!isArtistUser(profile)) continue;
        const stage = publicStageName(profile, canonical);
        const safeUname = safePublicUsername(profile, canonical);
        const low = `${stage} ${safeUname}`.toLowerCase();
        if (q && !low.includes(q)) continue;
        const count =
          catalogMap[stage]?.count ||
          Object.entries(catalogMap).find(
            ([n]) => normalizeCatalogArtistKey(n) === normalizeCatalogArtistKey(stage),
          )?.[1]?.count ||
          0;
        verified.push({
          kind: 'username',
          username: safeUname,
          displayName: stage,
          trackCount: count,
          image: String(profile.profilePic || '').trim() || catalogMap[stage]?.image || null,
          verified: isVerifiedArtist(profile, canonical),
        });
      }
    } catch {
      /* ignore */
    }

    const catalog = Object.entries(catalogMap)
      .map(([name, data]) => ({
        kind: 'catalog' as const,
        name,
        displayName: resolveCatalogArtistDisplay(name, aliases),
        trackCount: data.count,
        image: data.image,
        verified: false,
      }))
      .filter((a) => {
        if (!q) return true;
        const low = `${a.name} ${a.displayName}`.toLowerCase();
        return low.includes(q);
      })
      .slice(0, 40);

    res.json({
      verified: verified.slice(0, 30),
      catalog: catalog.slice(0, 40),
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
      await sharp(file.buffer).resize(400, 400, { fit: 'cover' }).webp({ quality: 85 }).toFile(coverPath);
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