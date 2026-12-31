import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import multer from 'multer';
import type { Express, Request, Response } from 'express';
import { parseFile } from 'music-metadata';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { containInsideStorage } from '../utils/storagePath';
import {
  applyOverrideToTrack,
  bumpCatalogVersion,
  loadCatalogVersion,
  loadMetadataOverrides,
  removeTrackOverride,
  setManyTrackOverrides,
  setTrackOverride,
  stripFileFieldsFromTrackOverride,
  type TrackMetadataOverride,
} from '../services/musicMetadataOverrides';
import {
  loadBrowseCategoryPages,
  saveBrowseCategoryPages,
  slugifyCategoryId,
  type BrowseCategoryPage,
} from '../services/browseCategoryPages';
import {
  loadHomeExploreCuration,
  normalizeCatalogArtistKey,
  saveHomeExploreCuration,
} from '../services/homeExploreCuration';
import {
  loadArtistIndex,
  cleanupEmptyArtistsFromIndex,
  splitArtistCredits,
  artistCandidateKeys,
} from '../services/artistIndex';
import {
  getArtistVerification,
  isArtistUser,
  isVerifiedArtist,
  loadUsernameAliases,
  publicStageName,
} from '../services/namayehStore';
import { trackBelongsToArtist } from '../services/artistAnalytics';
import { resolveUserRowByIdentifier } from '../services/usernameService';
import {
  canEmbedMetadataInFile,
  embedTrackCoverInFile,
  embedTrackMetadataInFile,
  type EmbedTrackMetadataInput,
} from '../media/embedTrackMetadata';
import { syncManyTracksInAllUserLibraries, syncTrackFieldsInAllUserLibraries } from '../services/syncTrackFieldsInUserLibraries';
import { loadTrackPlayStats, trackStatsKey } from '../services/trackPlayStats';
import { catalogPathFromLyricsClientInput } from '../../src/shared/lyricsPath';
import { syncArtistsForSingleTrack, syncArtistsFromCatalogTracks } from '../services/artistAutoSync';
import type { EitaaBotConfigService } from '../services/eitaaBotConfig';
import type { TrackMeta } from '../services/listeningIntelligence';
import type { OrchestrationContext } from '../services/notificationPlatform';
import { notifyCatalogReleaseAllChannels, type ReleaseNotifyOptions } from '../services/releaseNotifier';

type MusicIndexCacheFile = {
  version: 1;
  updatedAt: number;
  tracks: Record<string, { size: number; modified: number; track: Record<string, unknown> }>;
};

export type CatalogAdminRouteDeps = {
  store: MontiboxDataStore;
  storageDir: string;
  playlistsDir: string;
  albumsDir: string;
  usersMusicsDirName: string;
  allowedAudioExts: string[];
  sanitizeFileName: (raw: string) => string;
  adminAuthenticate: (req: Request, res: Response, next: () => void) => void;
  getMusicIndex: () => Record<string, unknown>[];
  setMusicIndex: (tracks: Record<string, unknown>[]) => void;
  rebuildMusicIndexPathMap: () => void;
  loadMusicIndexCache: () => Promise<MusicIndexCacheFile>;
  saveMusicIndexCache: (cache: MusicIndexCacheFile) => void;
  lookupTrackByPath: (relativePath: string) => Record<string, unknown> | null;
  scheduleMusicIndexSoon: () => void;
  indexSingleTrackFromFile: (fullPath: string, relativePath: string) => Promise<Record<string, unknown>>;
  getEitaaBot?: () => EitaaBotConfigService | undefined;
  onCatalogPublished?: () => void;
  emitSync?: OrchestrationContext['emitSync'];
  adapters?: OrchestrationContext['adapters'];
};

function safeStoragePath(storageDir: string, relativeDir: string): string | null {
  if (!String(relativeDir || '').trim()) return path.resolve(storageDir);
  return containInsideStorage(storageDir, relativeDir);
}

function mergeOverridesOnIndex(tracks: Record<string, unknown>[], byPath: Record<string, TrackMetadataOverride>) {
  return tracks.map((t) => {
    const p = String(t.path || '');
    return applyOverrideToTrack(t, byPath[p]);
  });
}

export function registerCatalogAdminRoutes(app: Express, deps: CatalogAdminRouteDeps) {
  const {
    store,
    storageDir,
    playlistsDir,
    albumsDir,
    usersMusicsDirName,
    allowedAudioExts,
    sanitizeFileName,
    adminAuthenticate,
    getMusicIndex,
    setMusicIndex,
    rebuildMusicIndexPathMap,
    loadMusicIndexCache,
    saveMusicIndexCache,
    lookupTrackByPath,
    scheduleMusicIndexSoon,
    indexSingleTrackFromFile,
  } = deps;

  async function notifyCatalogUpdated(targetStore: MontiboxDataStore) {
    const version = await bumpCatalogVersion(targetStore);
    deps.onCatalogPublished?.();
    return version;
  }

  const uploadTemp = path.join(storageDir, '..', 'uploads', 'catalog-admin-temp');
  fs.mkdirSync(uploadTemp, { recursive: true });
  const catalogUpload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, uploadTemp),
      filename: (_req, file, cb) =>
        cb(null, `${Date.now().toString(36)}-${sanitizeFileName(file.originalname)}`),
    }),
    limits: { fileSize: Number(process.env.UPLOAD_MAX_BYTES || 50 * 1024 * 1024) },
  });

  app.get('/api/admin/catalog/version', adminAuthenticate, async (_req, res) => {
    res.json({ version: await loadCatalogVersion(store) });
  });

  app.get('/api/admin/catalog/summary', adminAuthenticate, async (_req, res) => {
    const tracks = getMusicIndex();
    const overrides = await loadMetadataOverrides(store);
    const playlistFolders: string[] = [];
    const albumFolders: string[] = [];
    try {
      if (fs.existsSync(playlistsDir)) {
        playlistFolders.push(
          ...fs.readdirSync(playlistsDir).filter((n) => {
            const p = path.join(playlistsDir, n);
            return fs.statSync(p).isDirectory() && !n.startsWith('.');
          }),
        );
      }
      if (fs.existsSync(albumsDir)) {
        albumFolders.push(
          ...fs.readdirSync(albumsDir).filter((n) => {
            const p = path.join(albumsDir, n);
            return fs.statSync(p).isDirectory() && !n.startsWith('.');
          }),
        );
      }
    } catch {
      /* ignore */
    }
    const lyricsDoc = await store.loadAppDocument<{ entries?: Record<string, { text?: string }> }>('lyrics').catch(() => null);
    const lyricsPathsWithText = new Set<string>();
    for (const [k, v] of Object.entries(lyricsDoc?.entries ?? {})) {
      if (String((v as { text?: string } | null | undefined)?.text || '').trim()) {
        lyricsPathsWithText.add(catalogPathFromLyricsClientInput(k));
      }
    }
    let lyricsWithCount = 0;
    for (const t of tracks) {
      if (lyricsPathsWithText.has(catalogPathFromLyricsClientInput(String(t.path || '')))) lyricsWithCount++;
    }
    res.json({
      version: await loadCatalogVersion(store),
      trackCount: tracks.length,
      overrideCount: Object.keys(overrides.byPath).length,
      playlists: playlistFolders.sort((a, b) => a.localeCompare(b, 'fa')),
      albums: albumFolders.sort((a, b) => a.localeCompare(b, 'fa')),
      lyricsWithCount,
      lyricsWithoutCount: Math.max(0, tracks.length - lyricsWithCount),
    });
  });

  const buildTrackArtistMatcher = async (artistName: string) => {
    const clean = artistName.trim();
    const cleanLow = clean.toLowerCase();
    const { exactKey, baseKey, stemKey } = artistCandidateKeys(clean);
    const resolvedRow = await resolveUserRowByIdentifier(store, clean).catch(() => null);
    const canonicalUsername = resolvedRow?.username || '';
    const profile = (resolvedRow?.profile || {}) as Record<string, unknown>;
    const legacyAliases = new Set<string>();
    if (canonicalUsername) {
      const legacyArr = Array.isArray(profile.legacyUsernames)
        ? (profile.legacyUsernames as unknown[]).map((u) => String(u || '').trim()).filter(Boolean)
        : [];
      for (const u of legacyArr) legacyAliases.add(u);
      try {
        const rawAliases = await loadUsernameAliases(store);
        for (const [oldName, target] of Object.entries(rawAliases)) {
          if (target === canonicalUsername && oldName.trim()) legacyAliases.add(oldName.trim());
        }
      } catch { /* non-critical */ }
    }
    const matches = (t: Record<string, unknown>): boolean => {
      if (resolvedRow && trackBelongsToArtist(t, canonicalUsername, profile, legacyAliases)) {
        return true;
      }
      const names: string[] = [];
      const ta = String(t.artist || '').trim();
      if (ta) names.push(...splitArtistCredits(ta), ta);
      if (Array.isArray(t.artists)) {
        for (const a of t.artists) {
          const s = String(a || '').trim();
          if (s) names.push(...splitArtistCredits(s), s);
        }
      }
      for (const n of names) {
        if (n.toLowerCase() === cleanLow) return true;
        const c = artistCandidateKeys(n);
        if ((exactKey && c.exactKey === exactKey) || (baseKey && c.baseKey === baseKey) || (stemKey && c.stemKey === stemKey)) {
          return true;
        }
      }
      return false;
    };
    return { matches, resolvedRow, canonicalUsername, profile, legacyAliases };
  };

  app.get('/api/admin/catalog/artist-albums', adminAuthenticate, async (req, res) => {
    const artistName = String(req.query.artist || '').trim();
    if (!artistName) return res.json({ albums: [] });
    const { matches } = await buildTrackArtistMatcher(artistName);
    const allTracks = getMusicIndex();
    const seenLow = new Set<string>();
    const albums: string[] = [];
    for (const t of allTracks) {
      if (!matches(t)) continue;
      const albFa = String(t.album || '').trim();
      const albEn = String(t.albumEn || '').trim();
      const display = albFa || albEn;
      if (!display) continue;
      const key = display.toLowerCase();
      if (seenLow.has(key)) continue;
      seenLow.add(key);
      albums.push(display);
    }
    return res.json({ albums: albums.sort((a, b) => a.localeCompare(b, 'fa')) });
  });

  // Delete an album entirely: clear BOTH Persian `album` and English `albumEn` from every
  // matching track of the artist (override + embedded file tag + memory + cache + user libs).
  app.post('/api/admin/catalog/album-delete', adminAuthenticate, async (req, res) => {
    const artistName = String(req.body?.artist || '').trim();
    const album = String(req.body?.album || '').trim();
    const albumEn = String(req.body?.albumEn || '').trim();
    if (!artistName || (!album && !albumEn)) {
      return res.status(400).json({ error: 'artist_and_album_required' });
    }
    const targetLow = new Set<string>(
      [album, albumEn].map((s) => s.trim().toLowerCase()).filter(Boolean),
    );
    try {
      const { matches, canonicalUsername, profile, legacyAliases } = await buildTrackArtistMatcher(artistName);
      const idx = getMusicIndex();
      const matching = idx.filter((t) => {
        if (!matches(t)) return false;
        const albFa = String(t.album || '').trim().toLowerCase();
        const albEn = String(t.albumEn || '').trim().toLowerCase();
        return (albFa && targetLow.has(albFa)) || (albEn && targetLow.has(albEn));
      });

      const deletedKeysLow = new Set<string>(targetLow);
      const overrideUpdates = new Map<string, TrackMetadataOverride>();
      const libUpdates = new Map<string, Record<string, unknown>>();
      const cache = await loadMusicIndexCache();
      let cacheChanged = false;

      for (const t of matching) {
        const rel = String(t.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
        if (!rel) continue;
        const oldFa = String(t.album || '').trim().toLowerCase();
        const oldEn = String(t.albumEn || '').trim().toLowerCase();
        if (oldFa) deletedKeysLow.add(oldFa);
        if (oldEn) deletedKeysLow.add(oldEn);

        overrideUpdates.set(rel, { album: '', albumEn: '' });
        libUpdates.set(rel, { album: '', albumEn: '' });
        t.album = '';
        delete t.albumEn;
        if (cache.tracks[rel]?.track) {
          const nextCached: Record<string, unknown> = { ...cache.tracks[rel].track, album: '' };
          delete nextCached.albumEn;
          cache.tracks[rel].track = nextCached;
          cacheChanged = true;
        }
        const fullPath = safeStoragePath(storageDir, rel);
        if (fullPath && fs.existsSync(fullPath) && canEmbedMetadataInFile(fullPath)) {
          await embedTrackMetadataInFile(fullPath, { album: '' }).catch(() => undefined);
        }
      }

      if (overrideUpdates.size > 0) {
        await setManyTrackOverrides(store, overrideUpdates);
      }
      if (cacheChanged) {
        cache.updatedAt = Date.now();
        saveMusicIndexCache(cache);
      }
      if (matching.length > 0) {
        setMusicIndex(idx);
        rebuildMusicIndexPathMap();
        await syncManyTracksInAllUserLibraries(store, libUpdates).catch(() => undefined);
      }

      // Drop stale manager_album_meta cover entries for this artist if resolved
      if (canonicalUsername) {
        try {
          const metaDocId = `manager_album_meta_${canonicalUsername}`;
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
      }

      // Cleanup stale savedAlbums references across users
      try {
        const artistKeysLow = new Set<string>(
          [
            artistName,
            canonicalUsername,
            String(profile.displayName || ''),
            canonicalUsername ? publicStageName(profile, canonicalUsername) : '',
            ...legacyAliases,
          ]
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean),
        );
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

      const version = await notifyCatalogUpdated(store);
      scheduleMusicIndexSoon();
      res.json({ success: true, version, cleared: matching.length });
    } catch (err) {
      console.error('[admin/catalog/album-delete]', err);
      res.status(500).json({ error: 'album_delete_failed' });
    }
  });

  app.get('/api/admin/catalog/browse', adminAuthenticate, async (req, res) => {
    const dir = String(req.query.dir || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const full = safeStoragePath(storageDir, dir);
    if (!full || !fs.existsSync(full)) {
      return res.status(404).json({ error: 'not_found', dir, items: [] });
    }
    const stat = fs.statSync(full);
    if (!stat.isDirectory()) return res.status(400).json({ error: 'not_a_directory' });

    const entries = fs.readdirSync(full).filter((n) => !n.startsWith('.'));
    const items = entries.map((name) => {
      const fp = path.join(full, name);
      const st = fs.statSync(fp);
      const rel = dir ? `${dir}/${name}` : name;
      const ext = path.extname(name).toLowerCase();
      const isAudio = st.isFile() && allowedAudioExts.includes(ext);
      let track: Record<string, unknown> | null = null;
      if (isAudio) track = lookupTrackByPath(rel.replace(/\\/g, '/'));
      return {
        name,
        path: rel.replace(/\\/g, '/'),
        type: st.isDirectory() ? 'folder' : 'file',
        isAudio,
        size: st.isFile() ? st.size : null,
        modified: st.mtimeMs,
        track,
      };
    });
    items.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name, 'fa');
    });
    res.json({ dir, parent: dir.includes('/') ? dir.split('/').slice(0, -1).join('/') : '', items });
  });

  app.get('/api/admin/catalog/tracks', adminAuthenticate, async (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const genre = String(req.query.genre || '').trim();
    const category = String(req.query.category || '').trim();
    const artistFilter = String(req.query.artist || '').trim();
    const health = String(req.query.health || '').trim() as '' | 'missing_cover' | 'missing_genre' | 'missing_lyrics' | 'missing_artist';
    const sortBy = String(req.query.sortBy || 'modified').trim() as 'modified' | 'created_date' | 'title' | 'artist' | 'playCount';
    const sortOrder = String(req.query.sortOrder || 'desc').trim() as 'asc' | 'desc';
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    let tracks = getMusicIndex();
    if (category) {
      tracks = tracks.filter((t) => String(t.category || '').trim() === category);
    }
    if (artistFilter) {
      tracks = tracks.filter((t) => {
        const main = String(t.artist || '').trim();
        const list = Array.isArray(t.artists) ? (t.artists as unknown[]).map((a) => String(a || '').trim()) : [];
        return main === artistFilter || list.includes(artistFilter);
      });
    }
    if (genre) {
      tracks = tracks.filter(
        (t) => Array.isArray(t.genres) && (t.genres as string[]).includes(genre),
      );
    }
    if (q) {
      tracks = tracks.filter((t) => {
        const hay = [
          t.title,
          t.titleEn,
          t.name,
          t.artist,
          ...(Array.isArray(t.artists) ? t.artists : []),
          t.album,
          t.albumEn,
          t.path,
          t.category,
          ...(Array.isArray(t.genres) ? t.genres : []),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      });
    }
    // Join play counts + hasLyrics + lyricsKind flag
    const [playStatsDoc, lyricsDoc] = await Promise.all([
      loadTrackPlayStats(store),
      store.loadAppDocument('lyrics').catch(() => null),
    ]);
    const lyricsEntries = ((lyricsDoc as {
      entries?: Record<string, { text?: string; kind?: string; syncedLines?: unknown[] }>;
    } | null)?.entries ?? {}) as Record<
      string,
      { text?: string; kind?: string; syncedLines?: unknown[] }
    >;
    const lyricsMetaByPath = new Map<string, { hasLyrics: boolean; lyricsKind: 'synced' | 'plain' }>();
    for (const [k, v] of Object.entries(lyricsEntries)) {
      const text = String(v?.text || '').trim();
      const hasSynced = Array.isArray(v?.syncedLines) && v.syncedLines.length > 0;
      if (text || hasSynced) {
        lyricsMetaByPath.set(catalogPathFromLyricsClientInput(k), {
          hasLyrics: true,
          lyricsKind: v?.kind === 'synced' || hasSynced ? 'synced' : 'plain',
        });
      }
    }
    tracks = tracks.map((t) => {
      const lm = lyricsMetaByPath.get(catalogPathFromLyricsClientInput(String(t.path)));
      return {
        ...t,
        playCount: playStatsDoc.tracks[trackStatsKey(String(t.path))]?.playCount ?? 0,
        hasLyrics: Boolean(lm?.hasLyrics),
        lyricsKind: lm?.lyricsKind ?? null,
      };
    });

    if (health === 'missing_cover') {
      tracks = tracks.filter((t) => !t.hasCover);
    } else if (health === 'missing_genre') {
      tracks = tracks.filter((t) => !Array.isArray(t.genres) || t.genres.length === 0);
    } else if (health === 'missing_lyrics') {
      tracks = tracks.filter((t) => !t.hasLyrics);
    } else if (health === 'missing_artist') {
      tracks = tracks.filter((t) => {
        const main = String(t.artist || '').trim();
        const list = Array.isArray(t.artists) ? t.artists.map((a) => String(a || '').trim()).filter(Boolean) : [];
        return !main && list.length === 0;
      });
    }

    // Sort tracks
    tracks = [...tracks].sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'playCount') {
        cmp = Number(a.playCount || 0) - Number(b.playCount || 0);
      } else if (sortBy === 'created_date') {
        const toTs = (t: Record<string, unknown>) => {
          if (t.created_date) { const d = Date.parse(String(t.created_date)); if (Number.isFinite(d)) return d; }
          return Number(t.createdAt || t.createdDate || t.modified || 0);
        };
        cmp = toTs(a) - toTs(b);
      } else if (sortBy === 'title') {
        cmp = String(a.title || a.name || '').localeCompare(String(b.title || b.name || ''), 'fa');
      } else if (sortBy === 'artist') {
        cmp = String(a.artist || '').localeCompare(String(b.artist || ''), 'fa');
      } else {
        // modified (default)
        cmp = Number(a.modified || 0) - Number(b.modified || 0);
      }
      return sortOrder === 'asc' ? cmp : -cmp;
    });
    const slice = tracks.slice(offset, offset + limit);
    res.json({ total: tracks.length, offset, limit, tracks: slice });
  });

  app.get('/api/admin/catalog/track', adminAuthenticate, async (req, res) => {
    const rel = String(req.query.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const track = lookupTrackByPath(rel);
    if (!track) return res.status(404).json({ error: 'not_found' });
    const overrides = await loadMetadataOverrides(store);
    res.json({ track: applyOverrideToTrack(track, overrides.byPath[rel]), override: overrides.byPath[rel] || null });
  });

  app.patch('/api/admin/catalog/track', adminAuthenticate, async (req, res) => {
    const rel = String(req.body?.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel) return res.status(400).json({ error: 'path_required' });
    const patch = req.body?.metadata as TrackMetadataOverride | undefined;
    if (!patch || typeof patch !== 'object') return res.status(400).json({ error: 'metadata_required' });

    const fullPath = safeStoragePath(storageDir, rel);
    if (!fullPath) return res.status(400).json({ error: 'invalid_path' });
    if (!fs.existsSync(fullPath)) return res.status(404).json({ error: 'not_found' });

    const filePatch: EmbedTrackMetadataInput = {};
    const overridePatch: TrackMetadataOverride = {};
    if (patch.title !== undefined) {
      const val = String(patch.title ?? '').trim();
      if (val) {
        filePatch.title = val;
        overridePatch.title = val;
      }
    }
    if (patch.titleEn !== undefined) {
      overridePatch.titleEn = String(patch.titleEn ?? '').trim();
    }
    const explicitArtists = Array.isArray(patch.artists)
      ? patch.artists.flatMap((a) => splitArtistCredits(String(a ?? ''))).filter(Boolean)
      : [];
    const rawSingleArtist = patch.artist !== undefined ? String(patch.artist ?? '').trim() : '';
    const splitSingle = rawSingleArtist ? splitArtistCredits(rawSingleArtist) : [];
    const normalizedArtists = [
      ...new Set(explicitArtists.length > 0 ? explicitArtists : splitSingle),
    ];

    if (normalizedArtists.length > 0) {
      filePatch.artists = normalizedArtists;
      filePatch.artist = normalizedArtists[0];
      overridePatch.artists = normalizedArtists;
      overridePatch.artist = normalizedArtists[0];
    } else if (patch.artist !== undefined) {
      filePatch.artist = rawSingleArtist;
      overridePatch.artist = rawSingleArtist;
      overridePatch.artists = rawSingleArtist ? [rawSingleArtist] : [];
    }
    if (patch.album !== undefined) {
      const val = String(patch.album ?? '').trim();
      filePatch.album = val;
      overridePatch.album = val;
    }
    if (patch.albumEn !== undefined) {
      overridePatch.albumEn = String(patch.albumEn ?? '').trim();
    }

    if (Array.isArray(patch.genres)) overridePatch.genres = patch.genres;
    if (patch.category != null) overridePatch.category = patch.category;
    if (patch.year !== undefined) overridePatch.year = patch.year;
    if (patch.trackNo !== undefined) overridePatch.trackNo = patch.trackNo;
      const rawPatchDate =
        patch.created_date !== undefined
          ? patch.created_date
          : (patch as Record<string, unknown>).releaseDate !== undefined
            ? (patch as Record<string, unknown>).releaseDate
            : (patch as Record<string, unknown>).publishedAt !== undefined
              ? (patch as Record<string, unknown>).publishedAt
              : (patch as Record<string, unknown>).createdDate !== undefined
                ? (patch as Record<string, unknown>).createdDate
                : undefined;
      if (rawPatchDate !== undefined) {
        const rawStr = rawPatchDate ? String(rawPatchDate).trim() : '';
        const iso = rawStr
          ? /^\d{10,}$/.test(rawStr)
            ? new Date(Number(rawStr)).toISOString().slice(0, 10)
            : rawStr.slice(0, 10)
          : null;
        overridePatch.created_date = iso || null;
        if (iso) {
          const parsedTs = Date.parse(iso);
          if (Number.isFinite(parsedTs) && parsedTs > 0) {
            overridePatch.createdDate = parsedTs;
            overridePatch.createdAt = parsedTs;
          }
        } else {
          overridePatch.createdDate = null;
          overridePatch.createdAt = null;
        }
      }
      if ((patch as TrackMetadataOverride).lyricsSlug !== undefined) {
        overridePatch.lyricsSlug = String((patch as TrackMetadataOverride).lyricsSlug || '').trim();
      }
      if ((patch as TrackMetadataOverride).seoDescription !== undefined) {
        overridePatch.seoDescription = String((patch as TrackMetadataOverride).seoDescription || '').trim();
      }

      const hasFileFields =
        filePatch.title !== undefined ||
        filePatch.artist !== undefined ||
        filePatch.artists !== undefined ||
        filePatch.album !== undefined;

      try {
        let embeddedInFile = false;
        if (hasFileFields && canEmbedMetadataInFile(fullPath)) {
          try {
            await embedTrackMetadataInFile(fullPath, filePatch);
            embeddedInFile = true;
          } catch (embedErr) {
            console.warn('[admin/catalog/track] ffmpeg embed failed, persisting via override:', embedErr);
          }
        }

        if (Object.keys(overridePatch).length) {
          await setTrackOverride(store, rel, overridePatch);
        }
        void embeddedInFile;

        // Capture existing createdDate/createdAt/created_date before re-indexing — will be restored if not explicitly changed
        const cache = await loadMusicIndexCache();
        const oldCachedTrack = cache.tracks[rel]?.track as Record<string, unknown> | undefined;
        const oldCreatedDate = Number(oldCachedTrack?.createdAt || oldCachedTrack?.createdDate || 0);
        const oldCreatedDateIso = typeof oldCachedTrack?.created_date === 'string' ? oldCachedTrack.created_date : null;
        const createdDateExplicitlyChanged =
          'created_date' in patch || 'createdDate' in overridePatch || 'createdAt' in overridePatch;

        const track = await indexSingleTrackFromFile(fullPath, rel);

        // createdDate/createdAt must never be overwritten by a metadata edit unless the admin
        // explicitly sent a new created_date in this patch request.
        if (createdDateExplicitlyChanged) {
          const trackRec = track as Record<string, unknown>;
          if ('created_date' in overridePatch) {
            trackRec.created_date = overridePatch.created_date ?? null;
          }
          if (overridePatch.createdDate) {
            trackRec.createdDate = overridePatch.createdDate;
            trackRec.createdAt = overridePatch.createdAt || overridePatch.createdDate;
          } else if (overridePatch.created_date === null) {
            trackRec.createdDate = null;
            trackRec.createdAt = null;
          }
        } else {
          if (oldCreatedDateIso && !track.created_date) (track as Record<string, unknown>).created_date = oldCreatedDateIso;
          if (oldCreatedDate) {
            (track as Record<string, unknown>).createdDate = oldCreatedDate;
            (track as Record<string, unknown>).createdAt = oldCreatedDate;
          }
        }

      const st = fs.statSync(fullPath);
      cache.tracks[rel] = { size: st.size, modified: st.mtimeMs, track };
      cache.updatedAt = Date.now();
      saveMusicIndexCache(cache);

      // Apply current overrides so the in-memory index stays consistent immediately
      // (before the next full reindex). Without this, server-only fields like
      // created_date disappear from the live index until scheduleMusicIndexSoon fires.
      const freshOverrides = await loadMetadataOverrides(store);
      const trackWithOverrides = applyOverrideToTrack(track, freshOverrides.byPath[rel]);
      const idx = getMusicIndex();
      const i = idx.findIndex((t) => String(t.path) === rel);
      if (i >= 0) idx[i] = trackWithOverrides;
      else idx.push(trackWithOverrides);
      setMusicIndex(idx);
      rebuildMusicIndexPathMap();

      const syncFields: Record<string, unknown> = {
        title: trackWithOverrides.title,
        artist: trackWithOverrides.artist,
        artists: trackWithOverrides.artists,
        album: trackWithOverrides.album,
        duration: trackWithOverrides.duration,
        hasCover: trackWithOverrides.hasCover,
      };
      await syncArtistsForSingleTrack(store, trackWithOverrides);
      const lib = await syncTrackFieldsInAllUserLibraries(store, rel, syncFields);

      const version = await notifyCatalogUpdated(store);
      scheduleMusicIndexSoon();
      res.json({ success: true, version, track: trackWithOverrides, librarySync: lib });
    } catch (err) {
      console.error('[admin/catalog/track]', err);
      res.status(500).json({ error: 'patch_failed' });
    }
  });

  app.post('/api/admin/catalog/publish', adminAuthenticate, async (req, res) => {
    try {
      const rawPaths = Array.isArray(req.body?.paths) ? req.body.paths : null;
      const cache = await loadMusicIndexCache();
      const relPaths = rawPaths?.length
        ? rawPaths.map((p: unknown) => String(p || '').replace(/\\/g, '/').replace(/^\/+/, '')).filter(Boolean)
        : Object.keys(cache.tracks);

      const tracksByPath = new Map<string, Record<string, unknown>>();
      for (const rel of relPaths) {
        const fullPath = safeStoragePath(storageDir, rel);
        if (!fullPath || !fs.existsSync(fullPath)) continue;
        const oldCached = cache.tracks[rel]?.track as Record<string, unknown> | undefined;
        const oldCreatedDate = Number(oldCached?.createdAt || oldCached?.createdDate || 0);
        const track = await indexSingleTrackFromFile(fullPath, rel);
        // Preserve createdDate/createdAt across publish re-indexes
        if (oldCreatedDate) {
          (track as Record<string, unknown>).createdDate = oldCreatedDate;
          (track as Record<string, unknown>).createdAt = oldCreatedDate;
        }
        const st = fs.statSync(fullPath);
        cache.tracks[rel] = { size: st.size, modified: st.mtimeMs, track };
        tracksByPath.set(rel, {
          title: track.title,
          artist: track.artist,
          artists: track.artists,
          album: track.album,
          duration: track.duration,
          hasCover: track.hasCover,
        });
      }
      cache.updatedAt = Date.now();
      saveMusicIndexCache(cache);

      const idx = getMusicIndex();
      const publishedTracks: Record<string, unknown>[] = [];
      for (const rel of tracksByPath.keys()) {
        const track = cache.tracks[rel]?.track;
        if (!track) continue;
        publishedTracks.push(track);
        const i = idx.findIndex((t) => String(t.path) === rel);
        if (i >= 0) idx[i] = track;
        else idx.push(track);
      }
      await syncArtistsFromCatalogTracks(store, publishedTracks);
      setMusicIndex(idx);
      rebuildMusicIndexPathMap();

      const lib = await syncManyTracksInAllUserLibraries(store, tracksByPath);
      const version = await notifyCatalogUpdated(store);
      deps.onCatalogPublished?.();
      scheduleMusicIndexSoon();

      const rawNotify = req.body?.notify && typeof req.body.notify === 'object'
        ? (req.body.notify as ReleaseNotifyOptions)
        : null;
      const shouldNotify = Boolean(
        rawNotify && (rawNotify.push === true || rawNotify.eitaaChannel === true || rawNotify.eitaaUsers === true),
      );
      const actor = String(
        (req.session as { adminUsername?: string; user?: { username?: string } } | undefined)?.adminUsername ||
          req.session?.user?.username ||
          'admin',
      ).slice(0, 64);

      const releaseNotification = shouldNotify && publishedTracks.length > 0
        ? await notifyCatalogReleaseAllChannels({
            store,
            getMusicIndex: () => getMusicIndex() as unknown as TrackMeta[],
            eitaaBot: deps.getEitaaBot?.(),
            tracks: publishedTracks,
            options: rawNotify!,
            actor,
            emitSync: deps.emitSync,
            adapters: deps.adapters,
          })
        : null;

      res.json({
        success: true,
        version,
        tracks: tracksByPath.size,
        librarySync: lib,
        releaseNotification,
      });
    } catch (err) {
      console.error('[admin/catalog/publish]', err);
      res.status(500).json({ error: 'publish_failed' });
    }
  });

  app.post('/api/admin/catalog/notify-release', adminAuthenticate, async (req, res) => {
    try {
      const rawPaths = Array.isArray(req.body?.paths)
        ? req.body.paths.map((p: unknown) => String(p || '').replace(/\\/g, '/').replace(/^\/+/, '')).filter(Boolean)
        : [];
      const notifyOpts: ReleaseNotifyOptions = {
        push: req.body?.push === true,
        eitaaChannel: req.body?.eitaaChannel === true,
        eitaaUsers: req.body?.eitaaUsers === true,
        customTitle: typeof req.body?.customTitle === 'string' ? req.body.customTitle : undefined,
        customMessage: typeof req.body?.customMessage === 'string' ? req.body.customMessage : undefined,
      };
      if (!notifyOpts.push && !notifyOpts.eitaaChannel && !notifyOpts.eitaaUsers) {
        return res.status(400).json({ error: 'حداقل یک کانال اطلاع‌رسانی را انتخاب کنید.' });
      }
      const allTracks = getMusicIndex();
      let selected = rawPaths.length
        ? rawPaths
            .map((p) => lookupTrackByPath(p) || allTracks.find((t) => String(t.path || '') === p))
            .filter((t): t is Record<string, unknown> => Boolean(t))
        : [];
      if (selected.length === 0) {
        selected = [...allTracks]
          .sort((a, b) => Number(b.createdDate || b.createdAt || b.modified || 0) - Number(a.createdDate || a.createdAt || a.modified || 0))
          .slice(0, 1);
      }
      if (selected.length === 0) {
        return res.status(404).json({ error: 'هیچ نوایی برای اطلاع‌رسانی یافت نشد.' });
      }
      const actor = String(
        (req.session as { adminUsername?: string; user?: { username?: string } } | undefined)?.adminUsername ||
          req.session?.user?.username ||
          'admin',
      ).slice(0, 64);
      const releaseNotification = await notifyCatalogReleaseAllChannels({
        store,
        getMusicIndex: () => getMusicIndex() as unknown as TrackMeta[],
        eitaaBot: deps.getEitaaBot?.(),
        tracks: selected,
        options: notifyOpts,
        actor,
        emitSync: deps.emitSync,
        adapters: deps.adapters,
      });
      res.json({ ok: true, releaseNotification });
    } catch (err) {
      console.error('[admin/catalog/notify-release]', err);
      res.status(500).json({ error: 'اطلاع‌رسانی انتشار با خطا مواجه شد.' });
    }
  });

  app.post('/api/admin/catalog/folder', adminAuthenticate, async (req, res) => {
    const kind = String(req.body?.kind || '');
    const name = sanitizeFileName(String(req.body?.name || ''));
    if (!name) return res.status(400).json({ error: 'name_required' });
    let relDir = '';
    if (kind === 'playlist') relDir = `Playlists/${name}`;
    else if (kind === 'album') relDir = `Albums/${name}`;
    else return res.status(400).json({ error: 'invalid_kind' });

    const full = safeStoragePath(storageDir, relDir);
    if (!full) return res.status(403).json({ error: 'forbidden' });
    fs.mkdirSync(full, { recursive: true });
    const version = await notifyCatalogUpdated(store);
    res.json({ success: true, path: relDir, version });
  });

  app.post(
    '/api/admin/catalog/upload',
    adminAuthenticate,
    catalogUpload.single('file'),
    async (req, res) => {
      const file = req.file;
      if (!file) return res.status(400).json({ error: 'no_file' });

      try {
        const ext = path.extname(file.originalname).toLowerCase();
        if (!allowedAudioExts.includes(ext)) {
          fs.existsSync(file.path) && fs.unlinkSync(file.path);
          return res.status(400).json({ error: 'invalid_format' });
        }

        const destKind = String(req.body?.destKind || 'playlist');
        const destName = sanitizeFileName(String(req.body?.destName || ''));
        const title = String(req.body?.title || '').trim();
        const titleEn = String(req.body?.titleEn || '').trim();
        const artist = String(req.body?.artist || '').trim();
        const album = String(req.body?.album || '').trim();
        const createdDateRaw = String(req.body?.created_date || '').trim();
        const genresRaw = String(req.body?.genres || '').trim();
        const uploadGenres = genresRaw
          ? genresRaw
              .split(/[,?]/)
              .map((g) => g.trim())
              .filter(Boolean)
          : [];

        let relDir = '';
        if (destKind === 'users-musics') {
          relDir = `Playlists/${usersMusicsDirName}`;
        } else if (destKind === 'album' && destName) {
          relDir = `Albums/${destName}`;
        } else if (destKind === 'playlist' && destName) {
          relDir = `Playlists/${destName}`;
        } else {
          return res.status(400).json({ error: 'dest_required' });
        }

        const destFull = safeStoragePath(storageDir, relDir);
        if (!destFull) return res.status(403).json({ error: 'forbidden' });
        fs.mkdirSync(destFull, { recursive: true });

        const base = sanitizeFileName(path.basename(file.originalname, ext)) || 'track';
        const finalName = `${Date.now().toString(36)}_${base}${ext}`;
        const destPath = path.join(destFull, finalName);
        fs.renameSync(file.path, destPath);

        const relativePath = `${relDir}/${finalName}`.replace(/\\/g, '/');
        let track = await indexSingleTrackFromFile(destPath, relativePath);

        const metaPatch: TrackMetadataOverride = {};
        if (title) metaPatch.title = title;
        if (titleEn) metaPatch.titleEn = titleEn;
        if (artist) metaPatch.artist = artist;
        if (album) metaPatch.album = album;
        if (uploadGenres.length > 0) metaPatch.genres = uploadGenres;
        if (createdDateRaw) {
          metaPatch.created_date = createdDateRaw;
          const ts = Date.parse(createdDateRaw);
          if (Number.isFinite(ts) && ts > 0) {
            metaPatch.createdDate = ts;
            metaPatch.createdAt = ts;
          }
        }
        if (Object.keys(metaPatch).length > 0) {
          await setTrackOverride(store, relativePath, metaPatch);
          track = applyOverrideToTrack(track, metaPatch);
        }

        await syncArtistsForSingleTrack(store, track);

        const cache = await loadMusicIndexCache();
        const st = fs.statSync(destPath);
        cache.tracks[relativePath] = { size: st.size, modified: st.mtimeMs, track };
        cache.updatedAt = Date.now();
        saveMusicIndexCache(cache);

        const list = [...getMusicIndex(), track];
        setMusicIndex(list);
        rebuildMusicIndexPathMap();

        const version = await notifyCatalogUpdated(store);
        scheduleMusicIndexSoon();
        res.json({ success: true, version, track });
      } catch (err: unknown) {
        console.error('[admin/catalog/upload]', err);
        res.status(500).json({ error: 'upload_failed' });
      }
    },
  );

  app.post(
    '/api/admin/catalog/cover',
    adminAuthenticate,
    catalogUpload.single('file'),
    async (req, res) => {
      const file = req.file;
      const rel = String(req.body?.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
      const cleanupTemp = () => {
        try {
          if (file?.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
        } catch { /* ignore */ }
      };
      if (!file || !rel) {
        cleanupTemp();
        return res.status(400).json({ error: 'file_and_path_required', message: 'فایل تصویر یا مسیر نوحه مشخص نیست' });
      }
      try {
        const ext = path.extname(file.originalname).toLowerCase();
        const imageExts = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
        if (!imageExts.includes(ext)) {
          cleanupTemp();
          return res.status(400).json({ error: 'invalid_image', message: 'فرمت تصویر پشتیبانی نمی‌شود (JPG, PNG, WEBP)' });
        }

        const parts = rel.split('/');
        const fileName = parts.pop();
        const dirRel = parts.join('/');
        const dirFull = safeStoragePath(storageDir, dirRel);
        if (!dirFull || !fileName) {
          cleanupTemp();
          return res.status(400).json({ error: 'invalid_path', message: 'مسیر فایل نامعتبر است' });
        }

        const audioFull = path.join(dirFull, fileName);
        if (!fs.existsSync(audioFull)) {
          cleanupTemp();
          return res.status(404).json({ error: 'audio_file_not_found', message: 'فایل صوتی یافت نشد' });
        }

        // Convert to normalized WebP sidecar AND clean JPEG buffer for optional ID3/MP4 embed
        const sharpInput = sharp(file.path).rotate();
        const [coverBuf, jpgBuf] = await Promise.all([
          sharpInput.clone().resize(600, 600, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 88 }).toBuffer(),
          sharpInput.clone().resize(600, 600, { fit: 'inside', withoutEnlargement: true }).flatten({ background: { r: 16, g: 16, b: 16 } }).jpeg({ quality: 90 }).toBuffer(),
        ]);
        cleanupTemp();

        const audioBase = path.basename(fileName, path.extname(fileName));
        const sidecarPath = path.join(dirFull, `${audioBase}.cover.webp`);
        fs.writeFileSync(sidecarPath, coverBuf);

        // Best-effort embedded cover write (never blocks sidecar success)
        if (canEmbedMetadataInFile(audioFull)) {
          try {
            await embedTrackCoverInFile(audioFull, jpgBuf, '.jpg');
          } catch (embedErr) {
            console.warn('[catalog/cover] non-fatal embed cover failed, sidecar active:', embedErr);
          }
        }

        const coverBust = Date.now();
        await setTrackOverride(store, rel, { hasCover: true, coverBust });

        const cache = await loadMusicIndexCache();
        const oldCreatedDate = Number(cache.tracks[rel]?.track?.createdDate) || 0;

        const track = await indexSingleTrackFromFile(audioFull, rel);
        if (oldCreatedDate) (track as Record<string, unknown>).createdDate = oldCreatedDate;
        (track as Record<string, unknown>).hasCover = true;
        (track as Record<string, unknown>).coverBust = coverBust;

        const freshOverrides = await loadMetadataOverrides(store);
        const trackWithOverrides = applyOverrideToTrack(track, freshOverrides.byPath[rel]);

        const st = fs.statSync(audioFull);
        cache.tracks[rel] = { size: st.size, modified: st.mtimeMs, track: trackWithOverrides };
        cache.updatedAt = Date.now();
        saveMusicIndexCache(cache);

        const idx = getMusicIndex();
        const i = idx.findIndex((t) => String(t.path) === rel);
        if (i >= 0) idx[i] = trackWithOverrides;
        else idx.push(trackWithOverrides);
        setMusicIndex(idx);
        rebuildMusicIndexPathMap();

        await syncTrackFieldsInAllUserLibraries(store, rel, { hasCover: true });

        const version = await notifyCatalogUpdated(store);
        scheduleMusicIndexSoon();
        res.json({ success: true, version, track: trackWithOverrides, hasCover: true, coverBust });
      } catch (err) {
        cleanupTemp();
        console.error('[admin/catalog/cover]', err);
        res.status(500).json({ error: 'cover_failed', message: err instanceof Error ? err.message : 'ذخیره کاور ناموفق بود' });
      }
    },
  );

  const countTracksByCategory = () => {
    const counts: Record<string, number> = {};
    for (const t of getMusicIndex()) {
      const c = String(t.category || '').trim() || '???? ????';
      counts[c] = (counts[c] || 0) + 1;
    }
    return counts;
  };

  const countGenres = () => {
    const counts: Record<string, number> = {};
    for (const t of getMusicIndex()) {
      const gs = Array.isArray(t.genres) ? (t.genres as string[]) : [];
      for (const g of gs) {
        const key = String(g || '').trim();
        if (!key) continue;
        counts[key] = (counts[key] || 0) + 1;
      }
    }
    return counts;
  };

  const readTrackGenres = (rel: string, overridesByPath: Record<string, TrackMetadataOverride>) => {
    const key = rel.replace(/\\/g, '/').replace(/^\/+/, '');
    const ov = overridesByPath[key];
    if (Array.isArray(ov?.genres)) return ov.genres.map((g) => String(g).trim()).filter(Boolean);
    const track = lookupTrackByPath(key);
    if (Array.isArray(track?.genres)) {
      return (track.genres as string[]).map((g) => String(g).trim()).filter(Boolean);
    }
    return [];
  };

  const applyGenresToTrack = async (
    rel: string,
    genres: string[],
    mode: 'add' | 'replace' | 'remove',
    overridesByPath: Record<string, TrackMetadataOverride>,
  ) => {
    const key = rel.replace(/\\/g, '/').replace(/^\/+/, '');
    const incoming = genres.map((g) => String(g).trim()).filter(Boolean);
    const existing = readTrackGenres(key, overridesByPath);
    const merged =
      mode === 'replace'
        ? incoming
        : mode === 'remove'
          ? existing.filter((g) => !incoming.includes(g))
          : [...new Set([...existing, ...incoming])];
    await setTrackOverride(store, key, { genres: merged });
    overridesByPath[key] = { ...(overridesByPath[key] || {}), genres: merged };

    const cache = await loadMusicIndexCache();
    const entry = cache.tracks[key];
    if (entry?.track) {
      entry.track = applyOverrideToTrack(entry.track, { genres: merged });
      cache.updatedAt = Date.now();
      saveMusicIndexCache(cache);
    }

    const idx = getMusicIndex();
    const i = idx.findIndex((t) => String(t.path) === key);
    if (i >= 0) {
      idx[i] = applyOverrideToTrack(idx[i], { genres: merged });
      setMusicIndex(idx);
      rebuildMusicIndexPathMap();
    }
  };

  const applyCategoryToTrack = async (rel: string, category: string) => {
    const key = rel.replace(/\\/g, '/').replace(/^\/+/, '');
    await setTrackOverride(store, key, { category });

    const cache = await loadMusicIndexCache();
    const entry = cache.tracks[key];
    if (entry?.track) {
      entry.track = applyOverrideToTrack(entry.track, { category });
      cache.updatedAt = Date.now();
      saveMusicIndexCache(cache);
    }

    const idx = getMusicIndex();
    const i = idx.findIndex((t) => String(t.path) === key);
    if (i >= 0) {
      idx[i] = applyOverrideToTrack(idx[i], { category });
      setMusicIndex(idx);
      rebuildMusicIndexPathMap();
    }
  };

  const GENRE_REGISTRY_ID = 'catalog_genre_registry';

  const loadGenreRegistry = async (): Promise<string[]> => {
    const raw = await store.loadAppDocument<{ version?: number; names?: string[] } | null>(GENRE_REGISTRY_ID);
    if (!raw || !Array.isArray(raw.names)) return [];
    return raw.names.map((n) => String(n).trim()).filter(Boolean);
  };

  const saveGenreRegistry = async (names: string[]) => {
    const unique = [...new Set(names.map((n) => String(n).trim()).filter(Boolean))];
    await store.saveAppDocument(GENRE_REGISTRY_ID, { version: 1, names: unique });
    return unique;
  };

  const buildGenreList = async () => {
    const counts = countGenres();
    const registry = await loadGenreRegistry();
    for (const name of registry) {
      if (!(name in counts)) counts[name] = 0;
    }
    return Object.entries(counts)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'fa'));
  };

  const renameGenreOnAllTracks = async (from: string, to: string) => {
    const overridesDoc = await loadMetadataOverrides(store);
    let updated = 0;
    for (const t of getMusicIndex()) {
      const rel = String(t.path || '');
      if (!rel) continue;
      const current = readTrackGenres(rel, overridesDoc.byPath);
      if (!current.includes(from)) continue;
      const next = [...new Set(current.map((g) => (g === from ? to : g)))];
      await applyGenresToTrack(rel, next, 'replace', overridesDoc.byPath);
      updated += 1;
    }
    return updated;
  };

  const removeGenreFromAllTracks = async (name: string) => {
    const overridesDoc = await loadMetadataOverrides(store);
    let updated = 0;
    for (const t of getMusicIndex()) {
      const rel = String(t.path || '');
      if (!rel) continue;
      const current = readTrackGenres(rel, overridesDoc.byPath);
      if (!current.includes(name)) continue;
      const next = current.filter((g) => g !== name);
      await applyGenresToTrack(rel, next, 'replace', overridesDoc.byPath);
      updated += 1;
    }
    return updated;
  };

  app.get('/api/admin/catalog/genres', adminAuthenticate, async (_req, res) => {
    const genres = await buildGenreList();
    res.json({ genres, total: genres.length });
  });

  app.post('/api/admin/catalog/genre', adminAuthenticate, async (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'name_required' });
    const registry = await loadGenreRegistry();
    if (!registry.includes(name)) {
      await saveGenreRegistry([...registry, name]);
    }
    res.json({ success: true, name });
  });

  app.patch('/api/admin/catalog/genre', adminAuthenticate, async (req, res) => {
    const from = String(req.body?.from || '').trim();
    const to = String(req.body?.to || '').trim();
    if (!from || !to) return res.status(400).json({ error: 'from_to_required' });
    if (from === to) return res.json({ success: true, updated: 0 });

    const registry = await loadGenreRegistry();
    await saveGenreRegistry(registry.map((n) => (n === from ? to : n)));

    const updated = await renameGenreOnAllTracks(from, to);
    const version = await notifyCatalogUpdated(store);
    scheduleMusicIndexSoon();
    res.json({ success: true, version, updated });
  });

  app.delete('/api/admin/catalog/genre', adminAuthenticate, async (req, res) => {
    const name = String(req.body?.name || req.query?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'name_required' });

    const registry = await loadGenreRegistry();
    await saveGenreRegistry(registry.filter((n) => n !== name));

    const updated = await removeGenreFromAllTracks(name);
    const version = await notifyCatalogUpdated(store);
    scheduleMusicIndexSoon();
    res.json({ success: true, version, updated });
  });

  app.post('/api/admin/catalog/batch-genres', adminAuthenticate, async (req, res) => {
    const paths = Array.isArray(req.body?.paths)
      ? req.body.paths.map((p: unknown) => String(p).trim()).filter(Boolean)
      : [];
    const genres = Array.isArray(req.body?.genres)
      ? req.body.genres.map((g: unknown) => String(g).trim()).filter(Boolean)
      : String(req.body?.genres || '')
          .split(/[,?]/)
          .map((g) => g.trim())
          .filter(Boolean);
    const modeRaw = String(req.body?.mode || 'add');
    const mode: 'add' | 'replace' | 'remove' =
      modeRaw === 'replace' ? 'replace' : modeRaw === 'remove' ? 'remove' : 'add';
    if (!paths.length) return res.status(400).json({ error: 'paths_required' });
    if (!genres.length) return res.status(400).json({ error: 'genres_required' });

    const overridesDoc = await loadMetadataOverrides(store);
    for (const rel of paths) {
      await applyGenresToTrack(rel, genres, mode, overridesDoc.byPath);
    }
    const version = await notifyCatalogUpdated(store);
    scheduleMusicIndexSoon();
    res.json({ success: true, version, count: paths.length, mode });
  });

  app.get('/api/admin/catalog/categories', adminAuthenticate, async (_req, res) => {
    const doc = await loadBrowseCategoryPages(store);
    const counts = countTracksByCategory();
    const byLabel = new Map<string, BrowseCategoryPage>();
    for (const p of doc.pages) {
      byLabel.set(p.label, p);
    }
    for (const label of Object.keys(counts)) {
      if (!byLabel.has(label)) {
        byLabel.set(label, { id: slugifyCategoryId(label), label });
      }
    }
    const pages = Array.from(byLabel.values())
      .map((p) => ({ ...p, trackCount: counts[p.label] || 0 }))
      .sort((a, b) => b.trackCount - a.trackCount || a.label.localeCompare(b.label, 'fa'));
    res.json({ pages });
  });

  app.post('/api/admin/catalog/category', adminAuthenticate, async (req, res) => {
    const label = String(req.body?.label || '').trim();
    if (!label) return res.status(400).json({ error: 'label_required' });
    const doc = await loadBrowseCategoryPages(store);
    if (doc.pages.some((p) => p.label === label)) {
      return res.status(409).json({ error: 'exists' });
    }
    doc.pages.push({ id: slugifyCategoryId(label), label });
    await saveBrowseCategoryPages(store, doc);
    res.json({ success: true, page: doc.pages[doc.pages.length - 1] });
  });

  app.patch('/api/admin/catalog/category', adminAuthenticate, async (req, res) => {
    const from = String(req.body?.from || '').trim();
    const to = String(req.body?.to || '').trim();
    if (!from || !to) return res.status(400).json({ error: 'from_to_required' });
    if (from === to) return res.json({ success: true, updated: 0 });

    const doc = await loadBrowseCategoryPages(store);
    doc.pages = doc.pages.map((p) => (p.label === from ? { ...p, label: to, id: slugifyCategoryId(to) } : p));
    if (!doc.pages.some((p) => p.label === to)) {
      doc.pages.push({ id: slugifyCategoryId(to), label: to });
    }
    await saveBrowseCategoryPages(store, doc);

    let updated = 0;
    for (const t of getMusicIndex()) {
      if (String(t.category || '').trim() !== from) continue;
      await applyCategoryToTrack(String(t.path), to);
      updated += 1;
    }
    const version = await notifyCatalogUpdated(store);
    res.json({ success: true, version, updated });
  });

  app.delete('/api/admin/catalog/category', adminAuthenticate, async (req, res) => {
    const label = String(req.body?.label || req.query?.label || '').trim();
    if (!label) return res.status(400).json({ error: 'label_required' });
    const reassign = String(req.body?.reassignTo || req.query?.reassignTo || 'بدون دسته').trim() || 'بدون دسته';

    const doc = await loadBrowseCategoryPages(store);
    doc.pages = doc.pages.filter((p) => p.label !== label);
    await saveBrowseCategoryPages(store, doc);

    let updated = 0;
    for (const t of getMusicIndex()) {
      if (String(t.category || '').trim() !== label) continue;
      await applyCategoryToTrack(String(t.path), reassign);
      updated += 1;
    }
    const version = await notifyCatalogUpdated(store);
    res.json({ success: true, version, updated });
  });

  app.post('/api/admin/catalog/batch-category', adminAuthenticate, async (req, res) => {
    const category = String(req.body?.category || '').trim();
    const paths = Array.isArray(req.body?.paths)
      ? req.body.paths.map((p: unknown) => String(p).trim()).filter(Boolean)
      : [];
    if (!category) return res.status(400).json({ error: 'category_required' });
    if (!paths.length) return res.status(400).json({ error: 'paths_required' });

    const doc = await loadBrowseCategoryPages(store);
    if (!doc.pages.some((p) => p.label === category)) {
      doc.pages.push({ id: slugifyCategoryId(category), label: category });
      await saveBrowseCategoryPages(store, doc);
    }

    for (const rel of paths) {
      await applyCategoryToTrack(rel, category);
    }
    const version = await notifyCatalogUpdated(store);
    scheduleMusicIndexSoon();
    res.json({ success: true, version, count: paths.length });
  });

  app.post('/api/admin/catalog/batch-metadata', adminAuthenticate, async (req, res) => {
    const paths = Array.isArray(req.body?.paths)
      ? req.body.paths.map((p: unknown) => String(p).trim()).filter(Boolean)
      : [];
    if (!paths.length) return res.status(400).json({ error: 'paths_required' });

    const patch: TrackMetadataOverride = {};
    if (req.body?.title !== undefined && String(req.body.title).trim()) {
      patch.title = String(req.body.title).trim();
    }
    if (req.body?.artist !== undefined && String(req.body.artist).trim()) {
      const split = splitArtistCredits(String(req.body.artist).trim());
      if (split.length > 0) {
        patch.artists = [...new Set(split)];
        patch.artist = patch.artists[0];
      } else {
        patch.artist = String(req.body.artist).trim();
        patch.artists = [patch.artist];
      }
    }
    if (req.body?.album !== undefined && String(req.body.album).trim()) {
      patch.album = String(req.body.album).trim();
    }
    if (req.body?.albumEn !== undefined && String(req.body.albumEn).trim()) {
      patch.albumEn = String(req.body.albumEn).trim();
    }
    if (req.body?.created_date !== undefined) {
      const d = String(req.body.created_date || '').trim();
      patch.created_date = d || null;
      if (d) {
        const ts = Date.parse(d);
        if (Number.isFinite(ts) && ts > 0) {
          patch.createdDate = ts;
          patch.createdAt = ts;
        }
      }
    }
    if (!Object.keys(patch).length) {
      return res.status(400).json({ error: 'metadata_required' });
    }

    const overridesDoc = await loadMetadataOverrides(store);
    for (const rel of paths) {
      await setTrackOverride(store, rel, patch);
      const key = rel.replace(/\\/g, '/').replace(/^\/+/, '');
      overridesDoc.byPath[key] = { ...(overridesDoc.byPath[key] || {}), ...patch };

      const cache = await loadMusicIndexCache();
      const entry = cache.tracks[key];
      if (entry?.track) {
        entry.track = applyOverrideToTrack(entry.track, patch);
        cache.updatedAt = Date.now();
        saveMusicIndexCache(cache);
      }

      const idx = getMusicIndex();
      const i = idx.findIndex((t) => String(t.path) === key);
      if (i >= 0) {
        idx[i] = applyOverrideToTrack(idx[i], patch);
        setMusicIndex(idx);
        rebuildMusicIndexPathMap();
      }
    }

    if (patch.artist) {
      const updatedBatch = getMusicIndex().filter((t) =>
        paths.includes(String(t.path || '').replace(/\\/g, '/').replace(/^\/+/, '')),
      );
      await syncArtistsFromCatalogTracks(store, updatedBatch);
    }

    const version = await notifyCatalogUpdated(store);
    scheduleMusicIndexSoon();
    res.json({ success: true, version, count: paths.length });
  });

  async function verifiedStageKeys(): Promise<Set<string>> {
    const keys = new Set<string>();
    try {
      const index = await loadArtistIndex(store);
      for (const username of new Set(Object.values(index.byName))) {
        if (!username) continue;
        const row = await store.getUserRow(username);
        const profile = (row?.profile || {}) as Record<string, unknown>;
        if (!isVerifiedArtist(profile, username)) continue;
        keys.add(normalizeCatalogArtistKey(publicStageName(profile, username)));
      }
    } catch {
      /* ignore */
    }
    return keys;
  }

  function collectTrackPathsForArtistKeys(...keys: string[]): string[] {
    const keySet = new Set(keys.map((k) => normalizeCatalogArtistKey(k)).filter(Boolean));
    const paths: string[] = [];
    for (const t of getMusicIndex()) {
      const rel = String(t.path || '').trim();
      if (!rel) continue;
      const artist = String(t.artist || '').trim();
      const artists = Array.isArray(t.artists) ? t.artists.map((a) => String(a || '').trim()) : [];
      const hit =
        (artist && keySet.has(normalizeCatalogArtistKey(artist))) ||
        artists.some((a) => a && keySet.has(normalizeCatalogArtistKey(a)));
      if (hit) paths.push(rel);
    }
    return paths;
  }

  async function applyArtistPatchToPaths(paths: string[], artistName: string) {
    const patch: TrackMetadataOverride = {
      artist: artistName,
      artists: [artistName],
    };
    const overridesDoc = await loadMetadataOverrides(store);
    for (const rel of paths) {
      await setTrackOverride(store, rel, patch);
      const key = rel.replace(/\\/g, '/').replace(/^\/+/, '');
      overridesDoc.byPath[key] = { ...(overridesDoc.byPath[key] || {}), ...patch };

      const cache = await loadMusicIndexCache();
      const entry = cache.tracks[key];
      if (entry?.track) {
        entry.track = applyOverrideToTrack(entry.track, patch);
        cache.updatedAt = Date.now();
        saveMusicIndexCache(cache);
      }

      const idx = getMusicIndex();
      const i = idx.findIndex((t) => String(t.path) === key);
      if (i >= 0) {
        idx[i] = applyOverrideToTrack(idx[i], patch);
        setMusicIndex(idx);
        rebuildMusicIndexPathMap();
      }
    }
  }

  app.post('/api/admin/catalog-artists/rename', adminAuthenticate, async (req, res) => {
    const from = String(req.body?.from || req.body?.name || '').trim();
    const to = String(req.body?.to || req.body?.newName || '').trim();
    if (!from || !to) return res.status(400).json({ error: 'names_required' });

    const verified = await verifiedStageKeys();
    const fromKey = normalizeCatalogArtistKey(from);
    const toKey = normalizeCatalogArtistKey(to);
    if (verified.has(fromKey) || verified.has(toKey)) {
      return res.status(403).json({ error: 'verified_artist_locked' });
    }

    const mergeKeys = new Set<string>([fromKey, toKey]);
    const catalogNames = new Set<string>();
    for (const t of getMusicIndex()) {
      const artist = String(t.artist || '').trim();
      if (artist && mergeKeys.has(normalizeCatalogArtistKey(artist))) catalogNames.add(artist);
      for (const a of Array.isArray(t.artists) ? t.artists : []) {
        const s = String(a || '').trim();
        if (s && mergeKeys.has(normalizeCatalogArtistKey(s))) catalogNames.add(s);
      }
    }

    const paths = collectTrackPathsForArtistKeys(...catalogNames);
    if (!paths.length) return res.status(404).json({ error: 'artist_not_found' });

    await applyArtistPatchToPaths(paths, to);

    const curation = await loadHomeExploreCuration(store);
    const aliases = { ...(curation.catalogArtistAliases || {}) };
    for (const [k, v] of Object.entries(aliases)) {
      if (mergeKeys.has(k) || mergeKeys.has(normalizeCatalogArtistKey(String(v)))) {
        delete aliases[k];
      }
    }
    aliases[normalizeCatalogArtistKey(to)] = to;
    await saveHomeExploreCuration(store, { ...curation, catalogArtistAliases: aliases });

    const version = await notifyCatalogUpdated(store);
    scheduleMusicIndexSoon();
    res.json({
      success: true,
      version,
      mergedNames: [...catalogNames],
      trackCount: paths.length,
      displayName: to,
    });
  });

  app.post('/api/admin/catalog-artists/delete', adminAuthenticate, async (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'name_required' });

    const key = normalizeCatalogArtistKey(name);
    const verified = await verifiedStageKeys();
    if (verified.has(key)) {
      return res.status(403).json({ error: 'verified_artist_locked' });
    }

    const paths = collectTrackPathsForArtistKeys(name);
    if (!paths.length) return res.status(404).json({ error: 'artist_not_found' });

    await applyArtistPatchToPaths(paths, '??????');

    const curation = await loadHomeExploreCuration(store);
    const aliases = { ...(curation.catalogArtistAliases || {}) };
    delete aliases[key];
    for (const [k, v] of Object.entries(aliases)) {
      if (normalizeCatalogArtistKey(String(v)) === key) delete aliases[k];
    }
    await saveHomeExploreCuration(store, { ...curation, catalogArtistAliases: aliases });

    const version = await notifyCatalogUpdated(store);
    scheduleMusicIndexSoon();
    res.json({ success: true, version, trackCount: paths.length });
  });

  /** Remove artist-index entries whose names no longer appear in any catalog track. */
  app.post('/api/admin/catalog/cleanup-artists', adminAuthenticate, async (req, res) => {
    try {
      const tracks = getMusicIndex();
      const removed = await cleanupEmptyArtistsFromIndex(store, tracks);
      res.json({ success: true, removed });
    } catch (err) {
      console.error('[catalog] cleanup-artists failed', err);
      res.status(500).json({ error: 'cleanup_failed' });
    }
  });

  app.delete('/api/admin/catalog/track', adminAuthenticate, async (req, res) => {
    const rel = String(req.body?.path || req.query?.path || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel) return res.status(400).json({ error: 'path_required' });
    const fullPath = safeStoragePath(storageDir, rel);
    if (!fullPath) return res.status(400).json({ error: 'invalid_path' });
    if (!fs.existsSync(fullPath)) return res.status(404).json({ error: 'not_found' });
    try {
      fs.unlinkSync(fullPath);
      // Clean up sidecar cover files
      try {
        const dir = path.dirname(fullPath);
        const base = path.basename(fullPath, path.extname(fullPath));
        for (const ext of ['.cover.webp', '.cover.jpg', '.cover.jpeg', '.cover.png']) {
          const sp = path.join(dir, `${base}${ext}`);
          if (fs.existsSync(sp)) fs.unlinkSync(sp);
        }
      } catch { /* non-critical */ }
      await removeTrackOverride(store, rel);
      const cache = await loadMusicIndexCache();
      for (const k of Object.keys(cache.tracks || {})) {
        if (k.replace(/\\/g, '/').replace(/^\/+/, '') === rel) delete cache.tracks[k];
      }
      cache.updatedAt = Date.now();
      saveMusicIndexCache(cache);
      const idx = getMusicIndex();
      setMusicIndex(idx.filter((t) => String(t.path || '').replace(/\\/g, '/').replace(/^\/+/, '') !== rel));
      rebuildMusicIndexPathMap();
      const version = await notifyCatalogUpdated(store);
      scheduleMusicIndexSoon();
      res.json({ success: true, version });
    } catch (err) {
      console.error('[catalog] delete track failed', err);
      res.status(500).json({ error: 'delete_failed' });
    }
  });
}

export async function applyAllOverridesToMusicIndex(
  store: MontiboxDataStore,
  tracks: Record<string, unknown>[],
): Promise<Record<string, unknown>[]> {
  const doc = await loadMetadataOverrides(store);
  return mergeOverridesOnIndex(tracks, doc.byPath);
}