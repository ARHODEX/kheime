import fs from 'fs';
import path from 'path';
import multer from 'multer';
import sharp from 'sharp';
import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { profilePhotoApiPath, PROFILE_PHOTO_FULL_NAME, PROFILE_PHOTO_THUMB_NAME } from '../services/profilePhotoProcess';
import { parseListQuery, paginateArray } from '../utils/apiPagination';
import {
  artistCandidateKeys,
  cleanupEmptyArtistsFromIndex,
  normalizeArtistExactKey,
  rebuildArtistIndex,
  splitArtistCredits,
  upsertArtistIndexEntry,
} from '../services/artistIndex';
import { syncArtistsForSingleTrack, syncArtistsFromCatalogTracks } from '../services/artistAutoSync';
import {
  computeArtistDetailedAnalytics,
  summarizeAllArtistsStats,
  trackBelongsToArtist as sharedTrackBelongsToArtist,
} from '../services/artistAnalytics';
import { normalizePhone, profilePhoneCandidates } from '../../src/shared/phoneNormalize';
import {
  findUserRowByPhone,
  renameUserAccount,
  resolveUserRowByIdentifier,
  safePublicUsername,
} from '../services/usernameService';
import {
  getArtistProfile,
  getArtistVerification,
  isArtistUser,
  isVerifiedArtist,
  loadNamayehCatalog,
  loadUsernameAliases,
  publicStageName,
  saveNamayehCatalog,
  type ArtistVerificationDoc,
} from '../services/namayehStore';
import { loadArtistFollows, saveArtistFollows } from '../services/artistFollows';
import { invalidateCatalogArtistsCache } from '../services/catalogArtistsCache';
import {
  loadHomeExploreCuration,
  normalizeCatalogArtistKey,
  saveHomeExploreCuration,
} from '../services/homeExploreCuration';
import { parseDeviceFilter } from '../services/campaignAnalytics';
import { containInsideStorage } from '../utils/storagePath';
import {
  applyOverrideToTrack,
  bumpCatalogVersion,
  loadMetadataOverrides,
  removeTrackOverride,
  setManyTrackOverrides,
  setTrackOverride,
  stripFileFieldsFromTrackOverride,
  type TrackMetadataOverride,
} from '../services/musicMetadataOverrides';
import {
  canEmbedMetadataInFile,
  embedTrackCoverInFile,
  embedTrackMetadataInFile,
  type EmbedTrackMetadataInput,
} from '../media/embedTrackMetadata';
import { syncManyTracksInAllUserLibraries, syncTrackFieldsInAllUserLibraries } from '../services/syncTrackFieldsInUserLibraries';
import { loadTrackPlayStats, trackStatsKey } from '../services/trackPlayStats';
import { parseTrackPosition, sortGroupSlotsInPlace } from '../services/smartAudioMetadata';

type MusicIndexCacheFile = {
  version: 1;
  updatedAt: number;
  tracks: Record<string, { size: number; modified: number; track: Record<string, unknown> }>;
};

export type AdminArtistRouteDeps = {
  store: MontiboxDataStore;
  adminAuthenticate: (req: Request, res: Response, next: () => void) => void;
  adminUsername: (req: Request) => string;
  /** Platform admin account ids — excluded from artist phone lookup. */
  platformAdminUsernames?: () => Promise<string[]>;
  storageDir: string;
  usersMusicsDirName: string;
  allowedAudioExts: string[];
  sanitizeFileName: (raw: string) => string;
  getMusicIndex: () => Record<string, unknown>[];
  setMusicIndex: (tracks: Record<string, unknown>[]) => void;
  rebuildMusicIndexPathMap: () => void;
  loadMusicIndexCache: () => Promise<MusicIndexCacheFile>;
  saveMusicIndexCache: (cache: MusicIndexCacheFile) => void;
  indexSingleTrackFromFile: (fullPath: string, relativePath: string) => Promise<Record<string, unknown>>;
  scheduleMusicIndexSoon: () => void;
  loadLyricsDoc?: () => Promise<{ entries: Record<string, unknown> }>;
};

async function verifyArtistAccount(
  store: MontiboxDataStore,
  adminUsername: (req: Request) => string,
  req: Request,
  res: Response,
  opts: { contactPhone: string; note: string; stageName: string },
) {
  const rawUsername = String(req.params.username || '').trim();
  if (!rawUsername) return res.status(400).json({ error: 'account_required' });

  const row = await resolveUserRowByIdentifier(store, rawUsername);
  if (!row) return res.status(404).json({ error: 'user_not_found' });
  const username = row.username;

  const profile = row.profile as Record<string, unknown>;
  const { contactPhone, note, stageName } = opts;

  profile.role = 'artist';
  profile.isArtist = true;
  profile.publicProfileEnabled = true;
  delete (profile as Record<string, unknown>).adminRole;
  delete (profile as Record<string, unknown>).autoCreated;
  if (contactPhone) profile.phone = contactPhone;

  const verification: ArtistVerificationDoc = {
    verifiedAt: Date.now(),
    verifiedBy: adminUsername(req),
    ...(contactPhone ? { contactPhone } : {}),
    ...(note ? { note } : {}),
  };
  profile.artistVerification = verification;

  const ap = getArtistProfile(profile);
  if (stageName) {
    profile.artistProfile = { ...ap, stageName };
  } else if (!ap.stageName) {
    profile.artistProfile = { ...ap, stageName: String(profile.displayName || username) };
  }

  row.profile = profile;
  await store.saveUserRow(row);
  await upsertArtistIndexEntry(store, username, profile);
  invalidateCatalogArtistsCache();

  res.json({
    success: true,
    accountId: safePublicUsername(profile, username),
    displayName: profile.displayName,
    stageName: publicStageName(profile, username),
    artistVerification: verification,
  });
}

export function registerAdminArtistRoutes(app: Express, deps: AdminArtistRouteDeps) {
  const {
    store,
    adminAuthenticate,
    adminUsername,
    platformAdminUsernames,
    storageDir,
    usersMusicsDirName,
    allowedAudioExts,
    sanitizeFileName,
    getMusicIndex,
    setMusicIndex,
    rebuildMusicIndexPathMap,
    loadMusicIndexCache,
    saveMusicIndexCache,
    indexSingleTrackFromFile,
    scheduleMusicIndexSoon,
    loadLyricsDoc,
  } = deps;

  const uploadTempDir = path.join(storageDir, '..', 'uploads', 'admin-artist-temp');
  fs.mkdirSync(uploadTempDir, { recursive: true });
  const artistMediaUpload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, uploadTempDir),
      filename: (_req, file, cb) =>
        cb(null, `${Date.now().toString(36)}-${sanitizeFileName(file.originalname)}`),
    }),
    limits: { fileSize: Number(process.env.UPLOAD_MAX_BYTES || 80 * 1024 * 1024) },
  });

  app.get('/api/admin/artists/find', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const phone = normalizePhone(String(req.query.phone || ''));
    if (phone.length < 10) {
      return res.status(400).json({ error: 'phone_required', message: 'شماره تماس معتبر وارد کنید' });
    }

    const adminIds = new Set(await (platformAdminUsernames?.() ?? Promise.resolve([])));
    const row = await findUserRowByPhone(store, phone, { excludeUsernames: adminIds });
    if (row) {
      const profile = (row.profile || {}) as Record<string, unknown>;
      const displayName = String(profile.displayName || '').trim();
      if (displayName.toLowerCase() !== 'administrator') {
        const ap = getArtistProfile(profile);
        const isArtist = isArtistUser(profile);
        return res.json({
          found: true,
          user: {
            accountId: safePublicUsername(profile, row.username),
            displayName: displayName || 'کاربر',
            phone,
            role: profile.role || 'user',
            isArtist,
            stageName: isArtist ? publicStageName(profile, row.username) : ap.stageName || null,
            profilePic: profile.profilePic || null,
          },
        });
      }
    }

    res.json({ found: false });
  });

  app.get('/api/admin/artists', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const query = parseListQuery(req, { defaultLimit: 40, maxLimit: 500 });
      const filter = String(req.query.filter || 'all');

      const names = (await store.listUsernames()).filter(Boolean);
      const userRows: Array<{ username: string; profile: Record<string, unknown> }> = [];
      for (const username of names) {
        const row = await store.getUserRow(username);
        if (!row) continue;
        userRows.push({ username, profile: (row.profile || {}) as Record<string, unknown> });
      }

      const statsMap = await summarizeAllArtistsStats(store, getMusicIndex(), userRows);

      const rows: Record<string, unknown>[] = [];
      let verifiedCount = 0;
      let autoCount = 0;
      let totalArtistsCount = 0;

      for (const { username, profile } of userRows) {
        const isArtist = isArtistUser(profile);
        const verification = getArtistVerification(profile);
        const autoCreated = Boolean(profile.autoCreated) || (isArtist && !verification);

        if (isArtist) {
          totalArtistsCount += 1;
          if (verification) verifiedCount += 1;
          else autoCount += 1;
        }

        if (filter === 'verified' && !isArtist) continue;
        if (filter === 'official' && !(isArtist && verification)) continue;
        if (filter === 'auto' && !(isArtist && !verification)) continue;
        if (filter === 'pending' && isArtist) continue;

        const displayName = String(profile.displayName || username);
        const phone = String((profile.phone as string) || verification?.contactPhone || '');
        const ap = getArtistProfile(profile);
        const apAny = ap as Record<string, unknown>;
        const aliases = Array.isArray(apAny.aliases) ? (apAny.aliases as unknown[]).map(String) : [];

        if (query.q) {
          const low = query.q.toLowerCase();
          const hay = [
            displayName,
            username,
            phone,
            verification?.contactPhone || '',
            verification?.note || '',
            isArtist ? publicStageName(profile, username) : '',
            ...aliases,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(low)) continue;
        }

        const quickStats = statsMap.get(username) || {
          trackCount: 0,
          totalPlays: 0,
          followerCount: 0,
          namayehCount: 0,
        };

        rows.push({
          accountId: safePublicUsername(profile, username),
          displayName,
          profilePic: profile.profilePic || null,
          role: profile.role || 'user',
          isArtist,
          autoCreated,
          stageName: isArtist ? publicStageName(profile, username) : null,
          artistVerification: verification,
          contactPhone: verification?.contactPhone || phone || null,
          followerCount: quickStats.followerCount,
          trackCount: quickStats.trackCount,
          totalPlays: quickStats.totalPlays,
          namayehCount: quickStats.namayehCount,
          aliases,
        });
      }

      rows.sort((a, b) => {
        const aArtist = a.isArtist ? 1 : 0;
        const bArtist = b.isArtist ? 1 : 0;
        if (aArtist !== bArtist) return bArtist - aArtist;
        const trackDiff = Number(b.trackCount || 0) - Number(a.trackCount || 0);
        if (trackDiff !== 0) return trackDiff;
        const playDiff = Number(b.totalPlays || 0) - Number(a.totalPlays || 0);
        if (playDiff !== 0) return playDiff;
        return String(a.stageName || a.displayName || '').localeCompare(
          String(b.stageName || b.displayName || ''),
          'fa',
        );
      });

      const page = paginateArray(rows, { ...query, q: '' });
      res.json({
        artists: page.items,
        total: page.total,
        page: page.page,
        limit: page.limit,
        offset: page.offset,
        hasMore: page.hasMore,
        counts: {
          totalArtists: totalArtistsCount,
          officialVerified: verifiedCount,
          autoCreated: autoCount,
        },
      });
    } catch (err) {
      console.error('[admin/artists]', err);
      res.status(500).json({ error: 'artists_list_failed' });
    }
  });

  /** Smartly scan all catalog tracks, normalize variants (حاج/کربلایی/...) into canonical stage names, and remove phantom catalog artists. */
  app.post('/api/admin/artists/sync-catalog', adminAuthenticate, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const tracks = typeof getMusicIndex === 'function' ? (getMusicIndex() || []) : [];
      const result = await syncArtistsFromCatalogTracks(store, tracks);

      const overrideUpdates = new Map<string, TrackMetadataOverride>();
      const libUpdates = new Map<string, Record<string, unknown>>();
      for (const item of result.normalizedTracks) {
        overrideUpdates.set(item.path, {
          artist: item.artist,
          artists: item.artists,
        });
        libUpdates.set(item.path, {
          artist: item.artist,
          artists: item.artists,
        });
      }

      if (overrideUpdates.size > 0) {
        await setManyTrackOverrides(store, overrideUpdates);
      }

      if (result.linkedTracks > 0 || result.createdArtists > 0 || result.normalizedCount > 0) {
        try {
          const cache = await loadMusicIndexCache();
          let cacheChanged = false;
          for (const track of tracks) {
            if (!track || typeof track !== 'object') continue;
            const p = String(track.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
            if (p && cache.tracks && cache.tracks[p]?.track) {
              const cachedTr = cache.tracks[p].track;
              if (
                cachedTr.artistUsername !== track.artistUsername ||
                cachedTr.artist !== track.artist ||
                JSON.stringify(cachedTr.artists || []) !== JSON.stringify(track.artists || [])
              ) {
                cachedTr.artistUsername = track.artistUsername ? String(track.artistUsername) : undefined;
                cachedTr.artist = track.artist;
                cachedTr.artists = track.artists;
                cacheChanged = true;
              }
            }
          }
          if (cacheChanged) {
            cache.updatedAt = Date.now();
            saveMusicIndexCache(cache);
          }
        } catch (cacheErr) {
          console.warn('[admin/artists/sync-catalog] Failed to persist music index cache:', cacheErr);
        }

        setMusicIndex(tracks);
        rebuildMusicIndexPathMap();
        if (libUpdates.size > 0) {
          await syncManyTracksInAllUserLibraries(store, libUpdates);
        }
        await cleanupEmptyArtistsFromIndex(store, tracks);
        await bumpCatalogVersion(store);
        invalidateCatalogArtistsCache();
        scheduleMusicIndexSoon();
      }

      res.json({ success: true, ...result });
    } catch (err) {
      console.error('[admin/artists/sync-catalog]', err);
      const message = err instanceof Error ? err.message : 'خطا در همگام‌سازی خودکار کاتالوگ با آرتیست‌ها';
      res.status(500).json({ error: 'sync_failed', message });
    }
  });

  /** Full artist details, real analytics, tracks, albums, and namayehs for the owner panel. */
  app.get('/api/admin/artists/:username/details', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const rawUsername = String(req.params.username || '').trim();
    if (!rawUsername) return res.status(400).json({ error: 'username_required' });
    const resolvedRow = await resolveUserRowByIdentifier(store, rawUsername);
    if (!resolvedRow) return res.status(404).json({ error: 'artist_not_found' });
    const username = resolvedRow.username;
    const rawRange = Number(req.query.range) || 30;
    const range: 7 | 30 | 90 = rawRange === 7 || rawRange === 90 ? rawRange : 30;
    const device = parseDeviceFilter(req.query.device);
    try {
      const details = await computeArtistDetailedAnalytics(store, {
        artistUsername: username,
        musicIndex: getMusicIndex(),
        range,
        device,
        loadLyricsDoc,
      });
      if (!details) return res.status(404).json({ error: 'artist_not_found' });
      res.json(details);
    } catch (err) {
      console.error('[admin/artists/details]', err);
      res.status(500).json({ error: 'details_failed' });
    }
  });

  /** List actual followers of an artist with profile summaries. */
  app.get('/api/admin/artists/:username/followers', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const rawUsername = String(req.params.username || '').trim();
    if (!rawUsername) return res.status(400).json({ error: 'username_required' });
    try {
      const resolvedRow = await resolveUserRowByIdentifier(store, rawUsername);
      const artistKey = resolvedRow ? resolvedRow.username : rawUsername;
      const doc = await loadArtistFollows(store);
      const candidateKeys = new Set<string>([artistKey, rawUsername]);
      if (resolvedRow?.profile) {
        const pub = safePublicUsername(resolvedRow.profile as Record<string, unknown>, artistKey);
        if (pub) candidateKeys.add(pub);
      }
      const followerUsernames = new Set<string>();
      for (const k of candidateKeys) {
        for (const u of doc.byArtist[k] || []) {
          if (u) followerUsernames.add(u);
        }
      }
      const q = String(req.query.q || '').trim().toLowerCase();
      const followers = (
        await Promise.all(
          [...followerUsernames].map(async (uname) => {
            const row = await store.getUserRow(uname).catch(() => null);
            const p = (row?.profile || {}) as Record<string, unknown>;
            const publicUname = row ? safePublicUsername(p, row.username) : uname;
            const displayName = String(p.displayName || p.stageName || publicUname);
            const isEitaa =
              p.signupSource === 'eitaa' ||
              p.originSource === 'eitaa' ||
              Boolean(p.eitaaUserId || p.eitaaId || p.eitaa_id || p.eitaaUsername);
            const totalPlays = Array.isArray(row?.listeningHistory)
              ? (row!.listeningHistory as Array<Record<string, unknown>>).reduce(
                  (acc, h) => acc + (Number(h?.playCount) || 0),
                  0,
                )
              : 0;
            return {
              username: publicUname,
              displayName,
              profilePic: p.profilePic ? String(p.profilePic) : null,
              isArtist: Boolean(p.isArtist || p.role === 'artist'),
              isEitaa,
              transitionalFromEitaa: Boolean(p.transitionalFromEitaa),
              lastSeenAt: Number(p.lastSeenAt || 0) || null,
              createdAt: Number(p.createdAt || 0) || null,
              playlistsCount: row?.playlists?.length || 0,
              favoritesCount: row?.favorites?.length || 0,
              totalPlays,
            };
          }),
        )
      )
        .filter((f) => {
          if (!q) return true;
          return f.displayName.toLowerCase().includes(q) || f.username.toLowerCase().includes(q);
        })
        .sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0) || b.totalPlays - a.totalPlays);

      res.json({
        count: followerUsernames.size,
        followers,
      });
    } catch (err) {
      console.error('[admin/artists/followers]', err);
      res.status(500).json({ error: 'followers_failed' });
    }
  });

  /** Search catalog tracks so owner can assign an existing track to an artist. */
  app.get('/api/admin/artists/:username/catalog-search', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const q = String(req.query.q || '').trim().toLowerCase();
    const limit = Math.min(80, Math.max(1, Number(req.query.limit) || 30));
    const statsDoc = await loadTrackPlayStats(store);
    let list = getMusicIndex();
    if (q) {
      list = list.filter((t) => {
        const hay = [t.title, t.name, t.artist, t.album, t.path]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      });
    }
    const items = list.slice(0, limit).map((t) => {
      const p = String(t.path || '').replace(/\\/g, '/');
      return {
        path: p,
        title: String(t.title || t.name || ''),
        artist: String(t.artist || 'Unknown Artist'),
        album: String(t.album || ''),
        albumEn: String(t.albumEn || ''),
        hasCover: Boolean(t.hasCover),
        playCount: statsDoc.tracks[trackStatsKey(p)]?.playCount ?? 0,
      };
    });
    res.json({ tracks: items });
  });

  /** Assign an existing catalog track to this artist. */
  app.post('/api/admin/artists/:username/tracks/assign', adminAuthenticate, async (req, res) => {
    const rawUsername = String(req.params.username || '').trim();
    const rel = String(req.body?.path || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rawUsername || !rel) return res.status(400).json({ error: 'username_and_path_required' });
    const row = await resolveUserRowByIdentifier(store, rawUsername);
    if (!row) return res.status(404).json({ error: 'artist_not_found' });
    const username = row.username;
    const fullPath = containInsideStorage(storageDir, rel);
    if (!fullPath || !fs.existsSync(fullPath)) return res.status(404).json({ error: 'track_not_found' });

    const profile = (row.profile || {}) as Record<string, unknown>;
    const stageName = publicStageName(profile, username);

    try {
      if (canEmbedMetadataInFile(fullPath)) {
        try {
          await embedTrackMetadataInFile(fullPath, { artist: stageName, artists: [stageName] });
        } catch { /* fallback to override below */ }
      }
      await setTrackOverride(store, rel, { artist: stageName, artists: [stageName] });

      const cache = await loadMusicIndexCache();
      const oldCreatedDate = Number(cache.tracks[rel]?.track?.createdDate) || 0;
      let track = await indexSingleTrackFromFile(fullPath, rel);
      if (oldCreatedDate) track.createdDate = oldCreatedDate;
      track.artistUsername = username;

      const st = fs.statSync(fullPath);
      cache.tracks[rel] = { size: st.size, modified: st.mtimeMs, track };
      cache.updatedAt = Date.now();
      saveMusicIndexCache(cache);

      const idx = getMusicIndex();
      const i = idx.findIndex((t) => String(t.path || '').replace(/\\/g, '/') === rel);
      if (i >= 0) idx[i] = track;
      else idx.push(track);
      setMusicIndex(idx);
      rebuildMusicIndexPathMap();

      await syncTrackFieldsInAllUserLibraries(store, rel, {
        artist: track.artist,
        artists: track.artists,
      });
      await bumpCatalogVersion(store);
      scheduleMusicIndexSoon();
      res.json({ success: true, track });
    } catch (err) {
      console.error('[admin/artists/tracks/assign]', err);
      res.status(500).json({ error: 'assign_failed' });
    }
  });

  /** Upload a new audio track directly under this artist from the Admin Artists tab. */
  app.post(
    '/api/admin/artists/:username/tracks/upload',
    adminAuthenticate,
    artistMediaUpload.single('file'),
    async (req, res) => {
      const rawUsername = String(req.params.username || '').trim();
      const file = req.file;
      if (!file) return res.status(400).json({ error: 'no_file' });

      const cleanup = () => {
        try {
          if (file?.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
        } catch { /* ignore */ }
      };

      const row = await resolveUserRowByIdentifier(store, rawUsername);
      if (!row) {
        cleanup();
        return res.status(404).json({ error: 'artist_not_found' });
      }
      const username = row.username;

      try {
        const ext = path.extname(file.originalname).toLowerCase();
        if (!allowedAudioExts.includes(ext)) {
          cleanup();
          return res.status(400).json({ error: 'invalid_format' });
        }

        const profile = (row.profile || {}) as Record<string, unknown>;
        const stageName = publicStageName(profile, username);
        const title = String(req.body?.title || '').trim();
        const album = String(req.body?.album || '').trim();
        const albumEn = String(req.body?.albumEn || '').trim();
        const category = String(req.body?.category || '').trim();
        const genresRaw = String(req.body?.genres || '').trim();
        const genres = genresRaw
          ? genresRaw.split(/[،,]/).map((g) => g.trim()).filter(Boolean)
          : category
            ? [category]
            : [];

        const folderAlbumName = album || albumEn;
        const destDirRel = folderAlbumName
          ? `Artists/${username}/${sanitizeFileName(folderAlbumName)}`
          : `Artists/${username}`;
        const destDirFull = containInsideStorage(storageDir, destDirRel)
          || path.join(storageDir, 'Playlists', usersMusicsDirName);
        fs.mkdirSync(destDirFull, { recursive: true });

        const base = sanitizeFileName(path.basename(file.originalname, ext)) || 'track';
        const finalName = `${Date.now().toString(36)}_${base}${ext}`;
        const destPath = path.join(destDirFull, finalName);
        try {
          fs.renameSync(file.path, destPath);
        } catch {
          fs.copyFileSync(file.path, destPath);
          fs.unlinkSync(file.path);
        }

        const relativePath = path.relative(storageDir, destPath).replace(/\\/g, '/');

        if (canEmbedMetadataInFile(destPath)) {
          try {
            await embedTrackMetadataInFile(destPath, {
              ...(title ? { title } : {}),
              artist: stageName,
              artists: [stageName],
              ...(folderAlbumName ? { album: folderAlbumName } : {}),
            });
          } catch { /* fallback to override */ }
        }

        const overridePatch: TrackMetadataOverride = {
          artist: stageName,
          artists: [stageName],
          ...(title ? { title } : {}),
          ...(album ? { album } : {}),
          ...(albumEn ? { albumEn } : {}),
          ...(category ? { category } : {}),
          ...(genres.length ? { genres } : {}),
        };
        await setTrackOverride(store, relativePath, overridePatch);

        let track = await indexSingleTrackFromFile(destPath, relativePath);
        track = applyOverrideToTrack(track, overridePatch);
        track.artistUsername = username;

        const cache = await loadMusicIndexCache();
        const st = fs.statSync(destPath);
        cache.tracks[relativePath] = { size: st.size, modified: st.mtimeMs, track };
        cache.updatedAt = Date.now();
        saveMusicIndexCache(cache);

        const idx = [...getMusicIndex(), track];
        setMusicIndex(idx);
        rebuildMusicIndexPathMap();
        await syncArtistsForSingleTrack(store, track);

        const version = await bumpCatalogVersion(store);
        scheduleMusicIndexSoon();
        res.json({ success: true, version, track });
      } catch (err) {
        cleanup();
        console.error('[admin/artists/tracks/upload]', err);
        res.status(500).json({ error: 'upload_failed' });
      }
    },
  );

  /** Update a track's metadata from an artist's detail panel. */
  app.patch('/api/admin/artists/:username/tracks', adminAuthenticate, async (req, res) => {
    const rel = String(req.body?.path || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel) return res.status(400).json({ error: 'path_required' });
    const fullPath = containInsideStorage(storageDir, rel);
    if (!fullPath || !fs.existsSync(fullPath)) return res.status(404).json({ error: 'track_not_found' });

    const patch: TrackMetadataOverride = {};
    if (typeof req.body?.title === 'string') patch.title = req.body.title.trim();
    if (typeof req.body?.artist === 'string') {
      const a = req.body.artist.trim();
      patch.artist = a;
      patch.artists = a ? [a] : [];
    }
    if (typeof req.body?.album === 'string') patch.album = req.body.album.trim();
    if (typeof req.body?.albumEn === 'string') patch.albumEn = req.body.albumEn.trim();
    if (typeof req.body?.category === 'string') patch.category = req.body.category.trim();
    if (Array.isArray(req.body?.genres)) {
      patch.genres = req.body.genres.map((g: unknown) => String(g || '').trim()).filter(Boolean);
    } else if (typeof req.body?.genres === 'string') {
      patch.genres = req.body.genres.split(/[،,]/).map((g: string) => g.trim()).filter(Boolean);
    }

    try {
      const filePatch: EmbedTrackMetadataInput = {};
      if (patch.title !== undefined) filePatch.title = patch.title;
      if (patch.artist !== undefined) {
        filePatch.artist = patch.artist;
        filePatch.artists = patch.artists;
      }
      if (patch.album !== undefined || patch.albumEn !== undefined) {
        filePatch.album = patch.album || patch.albumEn || '';
      }

      if (Object.keys(filePatch).length && canEmbedMetadataInFile(fullPath)) {
        try {
          await embedTrackMetadataInFile(fullPath, filePatch);
        } catch (embedErr) {
          console.warn('[admin/artists/tracks PATCH] non-fatal embed failed, using override:', embedErr);
        }
      }

      if (Object.keys(patch).length) {
        await setTrackOverride(store, rel, patch);
      }

      const cache = await loadMusicIndexCache();
      const oldCreatedDate = Number(cache.tracks[rel]?.track?.createdDate) || 0;
      let track = await indexSingleTrackFromFile(fullPath, rel);
      if (oldCreatedDate) track.createdDate = oldCreatedDate;
      const freshOverrides = await loadMetadataOverrides(store);
      track = applyOverrideToTrack(track, freshOverrides.byPath[rel]);

      await syncArtistsForSingleTrack(store, track);

      const st = fs.statSync(fullPath);
      cache.tracks[rel] = { size: st.size, modified: st.mtimeMs, track };
      cache.updatedAt = Date.now();
      saveMusicIndexCache(cache);

      const idx = getMusicIndex();
      const i = idx.findIndex((t) => String(t.path || '').replace(/\\/g, '/') === rel);
      if (i >= 0) idx[i] = track;
      else idx.push(track);
      setMusicIndex(idx);
      rebuildMusicIndexPathMap();

      await syncTrackFieldsInAllUserLibraries(store, rel, {
        title: track.title,
        artist: track.artist,
        artists: track.artists,
        album: track.album,
        ...(track.albumEn !== undefined ? { albumEn: track.albumEn } : {}),
        duration: track.duration,
        hasCover: track.hasCover,
      });

      const version = await bumpCatalogVersion(store);
      scheduleMusicIndexSoon();
      res.json({ success: true, version, track });
    } catch (err) {
      console.error('[admin/artists/tracks PATCH]', err);
      res.status(500).json({ error: 'patch_failed' });
    }
  });

  /** Edit an artist's album Persian & English names across all matching tracks belonging to this artist. */
  app.patch('/api/admin/artists/:username/albums', adminAuthenticate, async (req, res) => {
    const rawUsername = String(req.params.username || '').trim();
    if (!rawUsername) return res.status(400).json({ error: 'username_required' });
    const row = await resolveUserRowByIdentifier(store, rawUsername);
    if (!row) return res.status(404).json({ error: 'artist_not_found' });
    const username = row.username;
    const profile = (row.profile || {}) as Record<string, unknown>;
    const stageName = publicStageName(profile, username);
    const ap = getArtistProfile(profile) as Record<string, unknown>;
    const aliases = Array.isArray(ap.aliases) ? (ap.aliases as unknown[]).map(String) : [];

    const currentAlbum = String(req.body?.currentAlbum ?? '').trim();
    const currentAlbumEn = String(req.body?.currentAlbumEn ?? '').trim();
    const nextAlbum = String(req.body?.album ?? '').trim();
    const nextAlbumEn = String(req.body?.albumEn ?? '').trim();
    const explicitPaths = Array.isArray(req.body?.paths)
      ? new Set(
          (req.body.paths as unknown[])
            .map((p) => String(p || '').trim().replace(/\\/g, '/').replace(/^\/+/, ''))
            .filter(Boolean),
        )
      : null;

    if (!currentAlbum && !currentAlbumEn && (!explicitPaths || explicitPaths.size === 0)) {
      return res.status(400).json({ error: 'album_identifier_required' });
    }

    // Build artist key set to match all tracks of this artist cleanly
    const artistExactKeys = new Set<string>();
    const artistBaseKeys = new Set<string>();
    for (const name of [stageName, String(profile.displayName || ''), ...aliases]) {
      const clean = String(name || '').trim();
      if (!clean) continue;
      const { exactKey, baseKey } = artistCandidateKeys(clean);
      if (exactKey) artistExactKeys.add(exactKey);
      if (baseKey) artistBaseKeys.add(baseKey);
    }

    const trackBelongsToArtist = (t: Record<string, unknown>): boolean => {
      const u = String(t.artistUsername || '').trim();
      if (u && (u === username || u === rawUsername)) return true;
      const rawList = Array.isArray(t.artists) && t.artists.length
        ? (t.artists as unknown[]).map((x) => String(x || '').trim()).filter(Boolean)
        : splitArtistCredits(String(t.artist || ''));
      for (const n of rawList) {
        const { exactKey, baseKey } = artistCandidateKeys(n);
        if ((exactKey && artistExactKeys.has(exactKey)) || (baseKey && artistBaseKeys.has(baseKey))) {
          return true;
        }
      }
      return false;
    };

    try {
      const idx = getMusicIndex();
      const cache = await loadMusicIndexCache();
      const overrideUpdates = new Map<string, TrackMetadataOverride>();
      const libUpdates = new Map<string, Record<string, unknown>>();
      const embedTargets: string[] = [];
      let updatedTracks = 0;

      for (const track of idx) {
        if (!track || typeof track !== 'object') continue;
        const rel = String(track.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
        if (!rel) continue;

        let matched = false;
        if (explicitPaths && explicitPaths.size > 0) {
          matched = explicitPaths.has(rel) && trackBelongsToArtist(track);
        } else {
          if (!trackBelongsToArtist(track)) continue;
          const tAlb = String(track.album || '').trim().toLowerCase();
          const tAlbEn = String(track.albumEn || '').trim().toLowerCase();
          if (currentAlbum && tAlb === currentAlbum.toLowerCase()) matched = true;
          if (currentAlbumEn && tAlbEn === currentAlbumEn.toLowerCase()) matched = true;
        }
        if (!matched) continue;

        track.album = nextAlbum;
        if (nextAlbumEn) track.albumEn = nextAlbumEn;
        else delete track.albumEn;

        overrideUpdates.set(rel, { album: nextAlbum, albumEn: nextAlbumEn });
        libUpdates.set(rel, { album: nextAlbum, albumEn: nextAlbumEn || '' });
        if (cache.tracks[rel]?.track) {
          const nextCached: Record<string, unknown> = { ...cache.tracks[rel].track, album: nextAlbum };
          if (nextAlbumEn) nextCached.albumEn = nextAlbumEn;
          else delete nextCached.albumEn;
          cache.tracks[rel].track = nextCached;
        }
        const fullPath = containInsideStorage(storageDir, rel);
        if (fullPath && fs.existsSync(fullPath) && canEmbedMetadataInFile(fullPath)) {
          embedTargets.push(fullPath);
        }
        updatedTracks += 1;
      }

      if (updatedTracks === 0) {
        return res.status(404).json({ error: 'album_tracks_not_found' });
      }

      // Best-effort embed of preferred Persian (or fallback English) album name into audio files
      const embeddedAlbumLabel = nextAlbum || nextAlbumEn;
      for (const fp of embedTargets) {
        try {
          await embedTrackMetadataInFile(fp, { album: embeddedAlbumLabel });
        } catch {
          /* override remains authoritative */
        }
      }

      await setManyTrackOverrides(store, overrideUpdates);
      cache.updatedAt = Date.now();
      saveMusicIndexCache(cache);
      setMusicIndex(idx);
      rebuildMusicIndexPathMap();
      await syncManyTracksInAllUserLibraries(store, libUpdates);

      // Migrate manager_album_meta cover key if primary album display key changed
      const oldMetaKey = currentAlbum || currentAlbumEn;
      const newMetaKey = nextAlbum || nextAlbumEn;
      if (oldMetaKey && newMetaKey && oldMetaKey !== newMetaKey) {
        try {
          const metaDocId = `manager_album_meta_${username}`;
          const meta = (await store.loadAppDocument<Record<string, unknown>>(metaDocId)) || {};
          if (meta[oldMetaKey] && !meta[newMetaKey]) {
            meta[newMetaKey] = meta[oldMetaKey];
            delete meta[oldMetaKey];
            await store.saveAppDocument(metaDocId, meta);
          }
        } catch { /* ignore */ }
      }

      const version = await bumpCatalogVersion(store);
      scheduleMusicIndexSoon();
      res.json({
        success: true,
        version,
        updatedTracks,
        album: nextAlbum,
        albumEn: nextAlbumEn,
        name: nextAlbum || nextAlbumEn,
      });
    } catch (err) {
      console.error('[admin/artists/albums PATCH]', err);
      res.status(500).json({ error: 'album_update_failed' });
    }
  });

  /** Delete an artist's album cleanly: clears both Persian `album` and English `albumEn` across all matching tracks, embedded tags, cache, user libraries, cover meta, and savedAlbums. */
  app.delete('/api/admin/artists/:username/albums', adminAuthenticate, async (req, res) => {
    const rawUsername = String(req.params.username || '').trim();
    if (!rawUsername) return res.status(400).json({ error: 'username_required' });
    const row = await resolveUserRowByIdentifier(store, rawUsername);
    if (!row) return res.status(404).json({ error: 'artist_not_found' });
    const username = row.username;
    const profile = (row.profile || {}) as Record<string, unknown>;
    const stageName = publicStageName(profile, username);

    const targetAlbum = String(req.body?.album ?? req.query?.album ?? '').trim();
    const targetAlbumEn = String(req.body?.albumEn ?? req.query?.albumEn ?? '').trim();
    const explicitPaths = Array.isArray(req.body?.paths)
      ? new Set(
          (req.body.paths as unknown[])
            .map((p) => String(p || '').trim().replace(/\\/g, '/').replace(/^\/+/, ''))
            .filter(Boolean),
        )
      : null;

    if (!targetAlbum && !targetAlbumEn && (!explicitPaths || explicitPaths.size === 0)) {
      return res.status(400).json({ error: 'album_identifier_required' });
    }

    const legacyAliases = new Set<string>(
      Array.isArray(profile.legacyUsernames)
        ? (profile.legacyUsernames as unknown[]).map((u) => String(u || '').trim()).filter(Boolean)
        : [],
    );
    try {
      const rawAliases = await loadUsernameAliases(store);
      for (const [oldName, target] of Object.entries(rawAliases)) {
        if (target === username && oldName.trim()) legacyAliases.add(oldName.trim());
      }
    } catch { /* non-critical */ }

    const targetNamesLow = new Set<string>(
      [targetAlbum, targetAlbumEn].map((s) => s.trim().toLowerCase()).filter(Boolean),
    );

    try {
      const idx = getMusicIndex();
      const cache = await loadMusicIndexCache();
      const overrideUpdates = new Map<string, TrackMetadataOverride>();
      const libUpdates = new Map<string, Record<string, unknown>>();
      const deletedKeysLow = new Set<string>(targetNamesLow);
      let clearedTracks = 0;

      for (const track of idx) {
        if (!track || typeof track !== 'object') continue;
        const rel = String(track.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
        if (!rel) continue;
        if (!sharedTrackBelongsToArtist(track, username, profile, legacyAliases)) continue;

        let matched = false;
        if (explicitPaths && explicitPaths.size > 0 && explicitPaths.has(rel)) {
          matched = true;
        } else {
          const tAlb = String(track.album || '').trim().toLowerCase();
          const tAlbEn = String(track.albumEn || '').trim().toLowerCase();
          if ((tAlb && targetNamesLow.has(tAlb)) || (tAlbEn && targetNamesLow.has(tAlbEn))) {
            matched = true;
          }
        }
        if (!matched) continue;

        const oldFa = String(track.album || '').trim().toLowerCase();
        const oldEn = String(track.albumEn || '').trim().toLowerCase();
        if (oldFa) deletedKeysLow.add(oldFa);
        if (oldEn) deletedKeysLow.add(oldEn);

        track.album = '';
        delete track.albumEn;
        overrideUpdates.set(rel, { album: '', albumEn: '' });
        libUpdates.set(rel, { album: '', albumEn: '' });
        if (cache.tracks[rel]?.track) {
          const nextCached: Record<string, unknown> = { ...cache.tracks[rel].track, album: '' };
          delete nextCached.albumEn;
          cache.tracks[rel].track = nextCached;
        }
        const fullPath = containInsideStorage(storageDir, rel);
        if (fullPath && fs.existsSync(fullPath) && canEmbedMetadataInFile(fullPath)) {
          await embedTrackMetadataInFile(fullPath, { album: '' }).catch(() => undefined);
        }
        clearedTracks += 1;
      }

      // Check and remove empty on-disk album folder if present under Artists/{username}/
      let removedDir = false;
      const artistDir = path.join(storageDir, 'Artists', username);
      if (fs.existsSync(artistDir)) {
        for (const e of fs.readdirSync(artistDir, { withFileTypes: true })) {
          if (!e.isDirectory()) continue;
          if (!deletedKeysLow.has(e.name.trim().toLowerCase())) continue;
          const dirPath = path.join(artistDir, e.name);
          const audioFiles = fs
            .readdirSync(dirPath)
            .filter((f) => allowedAudioExts.includes(path.extname(f).toLowerCase()));
          if (audioFiles.length === 0) {
            fs.rmSync(dirPath, { recursive: true, force: true });
            removedDir = true;
          }
        }
      }

      if (clearedTracks === 0 && !removedDir) {
        return res.status(404).json({ error: 'album_tracks_not_found' });
      }

      if (overrideUpdates.size > 0) {
        await setManyTrackOverrides(store, overrideUpdates);
      }
      if (clearedTracks > 0) {
        cache.updatedAt = Date.now();
        saveMusicIndexCache(cache);
        setMusicIndex(idx);
        rebuildMusicIndexPathMap();
        await syncManyTracksInAllUserLibraries(store, libUpdates).catch(() => undefined);
      }

      // Drop saved cover metadata entries across Persian/English keys
      try {
        const metaDocId = `manager_album_meta_${username}`;
        const meta = await store.loadAppDocument<Record<string, unknown>>(metaDocId);
        if (meta) {
          let metaChanged = false;
          for (const k of Object.keys(meta)) {
            if (deletedKeysLow.has(k.trim().toLowerCase())) {
              delete meta[k];
              metaChanged = true;
            }
          }
          if (metaChanged) await store.saveAppDocument(metaDocId, meta);
        }
      } catch { /* non-critical */ }

      // Cleanup stale savedAlbums references across users
      try {
        const artistKeysLow = new Set<string>(
          [username, rawUsername, stageName, String(profile.displayName || ''), ...legacyAliases]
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

      const version = await bumpCatalogVersion(store);
      scheduleMusicIndexSoon();
      res.json({ success: true, version, clearedTracks, removedDir });
    } catch (err) {
      console.error('[admin/artists/albums DELETE]', err);
      res.status(500).json({ error: 'album_delete_failed' });
    }
  });

  /** Reorder an artist's album tracks, auto-assigning Track i/N to unnumbered tracks and writing metadata overrides + embedded tags. */
  app.post('/api/admin/artists/:username/albums/reorder', adminAuthenticate, async (req, res) => {
    const rawUsername = String(req.params.username || '').trim();
    if (!rawUsername) return res.status(400).json({ error: 'username_required' });
    const row = await resolveUserRowByIdentifier(store, rawUsername);
    if (!row) return res.status(404).json({ error: 'artist_not_found' });
    const username = row.username;
    const profile = (row.profile || {}) as Record<string, unknown>;
    const stageName = publicStageName(profile, username);
    const ap = getArtistProfile(profile) as Record<string, unknown>;
    const aliases = Array.isArray(ap.aliases) ? (ap.aliases as unknown[]).map(String) : [];

    const rawPaths = Array.isArray(req.body?.orderedPaths) ? (req.body.orderedPaths as unknown[]) : [];
    const seen = new Set<string>();
    const orderedPaths: string[] = [];
    for (const p of rawPaths) {
      const clean = String(p || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        orderedPaths.push(clean);
      }
    }
    if (orderedPaths.length === 0) {
      return res.status(400).json({ error: 'ordered_paths_required', message: 'فهرست ترک‌ها خالی است.' });
    }

    const artistExactKeys = new Set<string>();
    const artistBaseKeys = new Set<string>();
    for (const name of [stageName, String(profile.displayName || ''), ...aliases]) {
      const clean = String(name || '').trim();
      if (!clean) continue;
      const { exactKey, baseKey } = artistCandidateKeys(clean);
      if (exactKey) artistExactKeys.add(exactKey);
      if (baseKey) artistBaseKeys.add(baseKey);
    }

    const trackBelongsToArtist = (t: Record<string, unknown>): boolean => {
      const u = String(t.artistUsername || '').trim();
      if (u && (u === username || u === rawUsername)) return true;
      const rawList = Array.isArray(t.artists) && t.artists.length
        ? (t.artists as unknown[]).map((x) => String(x || '').trim()).filter(Boolean)
        : splitArtistCredits(String(t.artist || ''));
      for (const n of rawList) {
        const { exactKey, baseKey } = artistCandidateKeys(n);
        if ((exactKey && artistExactKeys.has(exactKey)) || (baseKey && artistBaseKeys.has(baseKey))) {
          return true;
        }
      }
      return false;
    };

    try {
      const idx = getMusicIndex();
      const trackByPath = new Map<string, Record<string, unknown>>();
      for (const t of idx) {
        if (!t || typeof t !== 'object') continue;
        const rel = String(t.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
        if (rel) trackByPath.set(rel, t);
      }

      const validPaths = orderedPaths.filter((rel) => {
        const t = trackByPath.get(rel);
        return Boolean(t && trackBelongsToArtist(t));
      });
      if (validPaths.length === 0) {
        return res.status(404).json({ error: 'album_tracks_not_found', message: 'هیچ ترکی متعلق به این هنرمند یافت نشد.' });
      }

      const total = validPaths.length;
      const orderRank = new Map<string, number>();
      const cache = await loadMusicIndexCache();
      const overrideUpdates = new Map<string, TrackMetadataOverride>();
      const libUpdates = new Map<string, Record<string, unknown>>();
      let autoAssignedCount = 0;
      let embeddedCount = 0;
      let embedFailedCount = 0;
      const updatedTracks: Array<{ path: string; trackNo: number; trackTotal: number; trackLabel: string; autoAssigned: boolean }> = [];

      for (let i = 0; i < total; i += 1) {
        const rel = validPaths[i];
        const track = trackByPath.get(rel)!;
        const prevPos = parseTrackPosition({
          trackNo: track.trackNo as number | null | undefined,
          trackTotal: track.trackTotal as number | null | undefined,
          trackLabel: track.trackLabel as string | null | undefined,
          discNo: track.discNo as number | null | undefined,
        });
        const autoAssigned = prevPos.trackNo == null;
        if (autoAssigned) autoAssignedCount += 1;

        const nextTrackNo = i + 1;
        const nextTrackTotal = total;
        const nextTrackLabel = `${nextTrackNo}/${nextTrackTotal}`;
        orderRank.set(rel, i);

        track.trackNo = nextTrackNo;
        track.trackTotal = nextTrackTotal;
        track.trackLabel = nextTrackLabel;

        overrideUpdates.set(rel, {
          trackNo: nextTrackNo,
          trackTotal: nextTrackTotal,
          trackLabel: nextTrackLabel,
        });
        libUpdates.set(rel, {
          trackNo: nextTrackNo,
          trackTotal: nextTrackTotal,
          trackLabel: nextTrackLabel,
        });

        const fullPath = containInsideStorage(storageDir, rel);
        let nextModified = Number(track.modified || 0);
        let nextSize = Number(track.size || 0);
        if (fullPath && fs.existsSync(fullPath) && canEmbedMetadataInFile(fullPath)) {
          try {
            await embedTrackMetadataInFile(fullPath, {
              trackNo: nextTrackNo,
              trackTotal: nextTrackTotal,
              trackLabel: nextTrackLabel,
              ...(prevPos.discNo != null ? { discNo: prevPos.discNo } : {}),
            });
            const st = fs.statSync(fullPath);
            nextModified = st.mtimeMs;
            nextSize = st.size;
            track.modified = nextModified;
            track.size = nextSize;
            embeddedCount += 1;
          } catch (embedErr) {
            embedFailedCount += 1;
            console.warn('[admin/artists/albums/reorder] non-fatal embed failed:', rel, embedErr);
          }
        }

        if (cache.tracks[rel]?.track) {
          cache.tracks[rel] = {
            size: nextSize || cache.tracks[rel].size,
            modified: nextModified || cache.tracks[rel].modified,
            track: {
              ...cache.tracks[rel].track,
              trackNo: nextTrackNo,
              trackTotal: nextTrackTotal,
              trackLabel: nextTrackLabel,
              ...(nextModified ? { modified: nextModified } : {}),
              ...(nextSize ? { size: nextSize } : {}),
            },
          };
        }

        updatedTracks.push({
          path: rel,
          trackNo: nextTrackNo,
          trackTotal: nextTrackTotal,
          trackLabel: nextTrackLabel,
          autoAssigned,
        });
      }

      // Re-order matching slots inside musicIndex immediately
      sortGroupSlotsInPlace(
        idx,
        (t) => {
          const rel = String(t?.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
          return orderRank.has(rel);
        },
        (a, b) => {
          const ra = orderRank.get(String(a?.path || '').replace(/\\/g, '/').replace(/^\/+/, '')) ?? 9999;
          const rb = orderRank.get(String(b?.path || '').replace(/\\/g, '/').replace(/^\/+/, '')) ?? 9999;
          return ra - rb;
        },
      );

      // Re-order matching slots inside any curated playlists in suggestions_config
      try {
        const rawCfg = (await store.loadAppDocument<Record<string, unknown>>('suggestions_config')) || {};
        if (Array.isArray(rawCfg.customDailyPlaylists)) {
          let plChanged = false;
          const nextList = rawCfg.customDailyPlaylists.map((pl) => {
            const rec = { ...(pl as Record<string, unknown>) };
            if (!Array.isArray(rec.paths)) return rec;
            const curPaths = [...(rec.paths as string[])];
            const reordered = sortGroupSlotsInPlace(
              curPaths,
              (p) => orderRank.has(String(p || '').replace(/\\/g, '/').replace(/^\/+/, '')),
              (pa, pb) => {
                const ra = orderRank.get(String(pa || '').replace(/\\/g, '/').replace(/^\/+/, '')) ?? 9999;
                const rb = orderRank.get(String(pb || '').replace(/\\/g, '/').replace(/^\/+/, '')) ?? 9999;
                return ra - rb;
              },
            );
            if (reordered) {
              rec.paths = curPaths;
              plChanged = true;
            }
            return rec;
          });
          if (plChanged) {
            await store.saveAppDocument('suggestions_config', {
              ...rawCfg,
              cacheBustNonce: Number(rawCfg.cacheBustNonce || 0) + 1,
              customDailyPlaylists: nextList,
            });
          }
        }
      } catch { /* best effort playlist sync */ }

      await setManyTrackOverrides(store, overrideUpdates);
      cache.updatedAt = Date.now();
      saveMusicIndexCache(cache);
      setMusicIndex(idx);
      rebuildMusicIndexPathMap();
      await syncManyTracksInAllUserLibraries(store, libUpdates);

      const version = await bumpCatalogVersion(store);
      scheduleMusicIndexSoon();
      res.json({
        success: true,
        version,
        updatedTracks: total,
        autoAssignedCount,
        embeddedCount,
        embedFailedCount,
        tracks: updatedTracks,
      });
    } catch (err) {
      console.error('[admin/artists/albums/reorder POST]', err);
      res.status(500).json({ error: 'album_reorder_failed', message: 'ذخیره ترتیب ترک‌ها ناموفق بود.' });
    }
  });

  /** Upload/replace track cover from the artist detail page. */
  app.post(
    '/api/admin/artists/:username/tracks/cover',
    adminAuthenticate,
    artistMediaUpload.single('file'),
    async (req, res) => {
      const file = req.file;
      const rel = String(req.body?.path || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
      const cleanup = () => {
        try {
          if (file?.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
        } catch { /* ignore */ }
      };

      if (!file || !rel) {
        cleanup();
        return res.status(400).json({ error: 'file_and_path_required' });
      }
      const ext = path.extname(file.originalname).toLowerCase();
      if (!['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext)) {
        cleanup();
        return res.status(400).json({ error: 'invalid_image' });
      }

      const audioFull = containInsideStorage(storageDir, rel);
      if (!audioFull || !fs.existsSync(audioFull)) {
        cleanup();
        return res.status(404).json({ error: 'audio_file_not_found' });
      }

      try {
        const dirFull = path.dirname(audioFull);
        const audioBase = path.basename(audioFull, path.extname(audioFull));
        const sidecarPath = path.join(dirFull, `${audioBase}.cover.webp`);
        const sharpInput = sharp(file.path).rotate();
        const [coverBuf, jpgBuf] = await Promise.all([
          sharpInput.clone().resize(600, 600, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 88 }).toBuffer(),
          sharpInput.clone().resize(600, 600, { fit: 'inside', withoutEnlargement: true }).flatten({ background: { r: 16, g: 16, b: 16 } }).jpeg({ quality: 90 }).toBuffer(),
        ]);
        cleanup();
        fs.writeFileSync(sidecarPath, coverBuf);

        if (canEmbedMetadataInFile(audioFull)) {
          try {
            await embedTrackCoverInFile(audioFull, jpgBuf, '.jpg');
          } catch (embedErr) {
            console.warn('[admin/artists/tracks/cover] non-fatal embed failed:', embedErr);
          }
        }

        const coverBust = Date.now();
        await setTrackOverride(store, rel, { hasCover: true, coverBust });

        const cache = await loadMusicIndexCache();
        const oldCreatedDate = Number(cache.tracks[rel]?.track?.createdDate) || 0;
        let track = await indexSingleTrackFromFile(audioFull, rel);
        if (oldCreatedDate) track.createdDate = oldCreatedDate;
        track.hasCover = true;
        track.coverBust = coverBust;

        const freshOverrides = await loadMetadataOverrides(store);
        track = applyOverrideToTrack(track, freshOverrides.byPath[rel]);

        const st = fs.statSync(audioFull);
        cache.tracks[rel] = { size: st.size, modified: st.mtimeMs, track };
        cache.updatedAt = Date.now();
        saveMusicIndexCache(cache);

        const idx = getMusicIndex();
        const i = idx.findIndex((t) => String(t.path || '').replace(/\\/g, '/') === rel);
        if (i >= 0) idx[i] = track;
        else idx.push(track);
        setMusicIndex(idx);
        rebuildMusicIndexPathMap();

        await syncTrackFieldsInAllUserLibraries(store, rel, { hasCover: true });
        const version = await bumpCatalogVersion(store);
        scheduleMusicIndexSoon();
        res.json({ success: true, version, track, hasCover: true, coverBust });
      } catch (err) {
        cleanup();
        console.error('[admin/artists/tracks/cover]', err);
        res.status(500).json({ error: 'cover_failed', message: err instanceof Error ? err.message : 'آپلود کاور ناموفق بود' });
      }
    },
  );

  /** Detach a track from this artist or delete the track from catalog completely. */
  app.delete('/api/admin/artists/:username/tracks', adminAuthenticate, async (req, res) => {
    const rel = String(req.body?.path || req.query?.path || '')
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\/+/, '');
    const mode = String(req.body?.mode || req.query?.mode || 'detach');
    if (!rel) return res.status(400).json({ error: 'path_required' });
    const fullPath = containInsideStorage(storageDir, rel);
    if (!fullPath) return res.status(400).json({ error: 'invalid_path' });

    try {
      if (mode === 'delete') {
        if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
        await removeTrackOverride(store, rel);
        const cache = await loadMusicIndexCache();
        delete cache.tracks[rel];
        saveMusicIndexCache(cache);
        setMusicIndex(getMusicIndex().filter((t) => String(t.path || '').replace(/\\/g, '/') !== rel));
        rebuildMusicIndexPathMap();
        const version = await bumpCatalogVersion(store);
        return res.json({ success: true, mode: 'delete', version });
      }

      // Detach: mark artist as Unknown Artist so it leaves this artist's profile
      if (fs.existsSync(fullPath) && canEmbedMetadataInFile(fullPath)) {
        try {
          await embedTrackMetadataInFile(fullPath, { artist: 'Unknown Artist', artists: ['Unknown Artist'] });
        } catch { /* ignore */ }
      }
      await setTrackOverride(store, rel, { artist: 'Unknown Artist', artists: ['Unknown Artist'] });

      const cache = await loadMusicIndexCache();
      if (cache.tracks[rel]?.track) {
        cache.tracks[rel].track = {
          ...cache.tracks[rel].track,
          artist: 'Unknown Artist',
          artists: ['Unknown Artist'],
          artistUsername: undefined,
        };
        cache.updatedAt = Date.now();
        saveMusicIndexCache(cache);
      }

      const idx = getMusicIndex();
      const i = idx.findIndex((t) => String(t.path || '').replace(/\\/g, '/') === rel);
      if (i >= 0) {
        idx[i] = { ...idx[i], artist: 'Unknown Artist', artists: ['Unknown Artist'], artistUsername: undefined };
        setMusicIndex(idx);
        rebuildMusicIndexPathMap();
      }
      const version = await bumpCatalogVersion(store);
      res.json({ success: true, mode: 'detach', version });
    } catch (err) {
      console.error('[admin/artists/tracks DELETE]', err);
      res.status(500).json({ error: 'track_action_failed' });
    }
  });

  /** Merge two artist profiles (sourceUsername -> targetUsername) and permanently normalize track metadata. */
  app.post('/api/admin/artists/merge', adminAuthenticate, async (req, res) => {
    try {
      const rawSource = String(req.body?.sourceUsername || '').trim();
      const rawTarget = String(req.body?.targetUsername || '').trim();
      if (!rawSource || !rawTarget) {
        return res.status(400).json({ error: 'invalid_merge_targets' });
      }
      const [srcRow, tgtRow] = await Promise.all([
        resolveUserRowByIdentifier(store, rawSource),
        resolveUserRowByIdentifier(store, rawTarget),
      ]);
      if (!srcRow || !tgtRow) return res.status(404).json({ error: 'artist_not_found' });
      const sourceUsername = srcRow.username;
      const targetUsername = tgtRow.username;
      if (sourceUsername === targetUsername) {
        return res.status(400).json({ error: 'invalid_merge_targets' });
      }

      const srcProfile = (srcRow.profile || {}) as Record<string, unknown>;
      const tgtProfile = (tgtRow.profile || {}) as Record<string, unknown>;
      const srcStage = publicStageName(srcProfile, sourceUsername);
      const tgtStage = publicStageName(tgtProfile, targetUsername);

      const tgtAp = getArtistProfile(tgtProfile) as Record<string, unknown>;
      const srcAp = getArtistProfile(srcProfile) as Record<string, unknown>;
      const mergedAliases = new Set<string>([
        ...(Array.isArray(tgtAp.aliases) ? (tgtAp.aliases as unknown[]).map(String) : []),
        ...(Array.isArray(srcAp.aliases) ? (srcAp.aliases as unknown[]).map(String) : []),
        srcStage,
        String(srcProfile.displayName || ''),
      ].filter((s) => Boolean(s && s.trim() && s.trim() !== tgtStage)));

      tgtProfile.artistProfile = { ...tgtAp, stageName: tgtStage, aliases: [...mergedAliases] };
      tgtRow.profile = tgtProfile;
      await store.saveUserRow(tgtRow);

      // Build source match keys to rewrite every track belonging to the merged source artist
      const srcExactKeys = new Set<string>();
      const srcBaseKeys = new Set<string>();
      for (const candidate of [
        srcStage,
        String(srcProfile.displayName || ''),
        ...(Array.isArray(srcAp.aliases) ? (srcAp.aliases as unknown[]).map(String) : []),
      ]) {
        const clean = String(candidate || '').trim();
        if (!clean) continue;
        const { exactKey, baseKey } = artistCandidateKeys(clean);
        if (exactKey) srcExactKeys.add(exactKey);
        if (baseKey) srcBaseKeys.add(baseKey);
      }

      const idx = getMusicIndex();
      const cache = await loadMusicIndexCache();
      const overrideUpdates = new Map<string, TrackMetadataOverride>();
      const libUpdates = new Map<string, Record<string, unknown>>();
      let updatedTracks = 0;

      for (const track of idx) {
        if (!track || typeof track !== 'object') continue;
        const rel = String(track.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
        const currentUser = String(track.artistUsername || '').trim();
        const rawList = Array.isArray(track.artists) && track.artists.length
          ? (track.artists as unknown[]).map((x) => String(x || '').trim()).filter(Boolean)
          : splitArtistCredits(String(track.artist || ''));

        let matchesSource = currentUser === sourceUsername || currentUser === rawSource;
        const rewrittenList: string[] = [];
        for (const name of rawList) {
          const { exactKey, baseKey } = artistCandidateKeys(name);
          if ((exactKey && srcExactKeys.has(exactKey)) || (baseKey && srcBaseKeys.has(baseKey))) {
            matchesSource = true;
            if (!rewrittenList.includes(tgtStage)) rewrittenList.push(tgtStage);
          } else if (normalizeArtistExactKey(name) === normalizeArtistExactKey(tgtStage)) {
            if (!rewrittenList.includes(tgtStage)) rewrittenList.push(tgtStage);
          } else {
            if (!rewrittenList.includes(name)) rewrittenList.push(name);
          }
        }

        if (!matchesSource) continue;
        if (!rewrittenList.length) rewrittenList.push(tgtStage);
        const primaryArtist = rewrittenList[0] || tgtStage;

        track.artist = primaryArtist;
        track.artists = rewrittenList;
        track.artistUsername = targetUsername;
        updatedTracks += 1;

        if (rel) {
          overrideUpdates.set(rel, { artist: primaryArtist, artists: rewrittenList });
          libUpdates.set(rel, { artist: primaryArtist, artists: rewrittenList });
          if (cache.tracks[rel]?.track) {
            cache.tracks[rel].track = {
              ...cache.tracks[rel].track,
              artist: primaryArtist,
              artists: rewrittenList,
              artistUsername: targetUsername,
            };
          }
        }
      }

      if (overrideUpdates.size > 0) {
        await setManyTrackOverrides(store, overrideUpdates);
      }
      if (updatedTracks > 0) {
        cache.updatedAt = Date.now();
        saveMusicIndexCache(cache);
        setMusicIndex(idx);
        rebuildMusicIndexPathMap();
        await syncManyTracksInAllUserLibraries(store, libUpdates);
      }

      // Move follows
      const follows = await loadArtistFollows(store);
      const srcFollowers = follows.byArtist[sourceUsername] || [];
      if (srcFollowers.length) {
        const mergedFollowers = new Set([...(follows.byArtist[targetUsername] || []), ...srcFollowers]);
        follows.byArtist[targetUsername] = [...mergedFollowers];
        delete follows.byArtist[sourceUsername];
        await saveArtistFollows(store, follows);
      }

      // Move Namayeh items
      const namayehDoc = await loadNamayehCatalog(store);
      let namayehChanged = false;
      for (const item of namayehDoc.items) {
        if (item.artistUsername === sourceUsername) {
          item.artistUsername = targetUsername;
          item.artistDisplayName = tgtStage;
          if (tgtRow.id) item.artistId = tgtRow.id;
          namayehChanged = true;
        }
      }
      if (namayehChanged) await saveNamayehCatalog(store, namayehDoc);

      // Update curation aliases & remap featuredArtists refs from source -> target (deduped)
      const curation = await loadHomeExploreCuration(store);
      const nextAliases = { ...(curation.catalogArtistAliases || {}) };
      for (const alias of mergedAliases) {
        const k = normalizeCatalogArtistKey(alias);
        if (k) nextAliases[k] = tgtStage;
      }
      const remappedFeatured: typeof curation.featuredArtists = [];
      const seenFeat = new Set<string>();
      for (const ref of curation.featuredArtists || []) {
        if (ref.kind === 'username') {
          const uname = ref.username === sourceUsername || ref.username === rawSource ? targetUsername : ref.username;
          const k = `u:${uname}`;
          if (seenFeat.has(k)) continue;
          seenFeat.add(k);
          remappedFeatured.push({ kind: 'username', username: uname });
        } else {
          const ck = normalizeCatalogArtistKey(ref.name);
          if (ck && (srcExactKeys.has(ck) || srcBaseKeys.has(ck))) {
            const k = `u:${targetUsername}`;
            if (seenFeat.has(k)) continue;
            seenFeat.add(k);
            remappedFeatured.push({ kind: 'username', username: targetUsername });
          } else if (!seenFeat.has(`c:${ck}`)) {
            seenFeat.add(`c:${ck}`);
            remappedFeatured.push(ref);
          }
        }
      }
      await saveHomeExploreCuration(store, {
        ...curation,
        catalogArtistAliases: nextAliases,
        featuredArtists: remappedFeatured,
      });

      // Prune source keys from catalog_artist_covers
      try {
        const covers = (await store.loadAppDocument<Record<string, string>>('catalog_artist_covers')) || {};
        let coversDirty = false;
        for (const key of Object.keys(covers)) {
          if (srcExactKeys.has(key) || srcBaseKeys.has(key)) {
            delete covers[key];
            coversDirty = true;
          }
        }
        if (coversDirty) await store.saveAppDocument('catalog_artist_covers', covers);
      } catch { /* ignore */ }

      // Revoke artist flags on source so it doesn't show separately
      srcProfile.role = 'user';
      delete srcProfile.isArtist;
      delete srcProfile.artistVerification;
      delete srcProfile.autoCreated;
      srcRow.profile = srcProfile;
      await store.saveUserRow(srcRow);

      await rebuildArtistIndex(store);
      await syncArtistsFromCatalogTracks(store, idx);
      await cleanupEmptyArtistsFromIndex(store, idx);
      await bumpCatalogVersion(store);
      invalidateCatalogArtistsCache();
      scheduleMusicIndexSoon();

      res.json({
        success: true,
        targetUsername,
        targetStageName: tgtStage,
        updatedTracks,
        mergedAliases: [...mergedAliases],
      });
    } catch (err) {
      console.error('[admin/artists/merge]', err);
      res.status(500).json({ error: 'merge_failed', message: err instanceof Error ? err.message : 'ادغام ناموفق بود' });
    }
  });

  app.post('/api/admin/artists/verify', adminAuthenticate, async (req, res) => {
    const phone = normalizePhone(String(req.body?.phone || req.body?.contactPhone || ''));
    if (phone.length < 10) return res.status(400).json({ error: 'phone_required' });

    const adminIds = new Set(await (platformAdminUsernames?.() ?? Promise.resolve([])));
    const foundRow = await findUserRowByPhone(store, phone, { excludeUsernames: adminIds });
    if (!foundRow) return res.status(404).json({ error: 'user_not_found' });

    req.params.username = foundRow.username;
    return verifyArtistAccount(store, adminUsername, req, res, {
      contactPhone: phone,
      note: String(req.body?.note || '').trim().slice(0, 500),
      stageName: String(req.body?.stageName || '').trim(),
    });
  });

  app.post('/api/admin/artists/:username/verify', adminAuthenticate, async (req, res) => {
    return verifyArtistAccount(store, adminUsername, req, res, {
      contactPhone: normalizePhone(String(req.body?.contactPhone || req.body?.phone || '')),
      note: String(req.body?.note || '').trim().slice(0, 500),
      stageName: String(req.body?.stageName || '').trim(),
    });
  });

  app.patch('/api/admin/artists/:username', adminAuthenticate, async (req, res) => {
    const rawUsername = String(req.params.username || '').trim();
    if (!rawUsername) return res.status(400).json({ error: 'account_required' });

    let row = await resolveUserRowByIdentifier(store, rawUsername);
    if (!row) return res.status(404).json({ error: 'user_not_found' });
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
      }
    }

    const profile = row.profile as Record<string, unknown>;
    const displayName = req.body?.displayName;
    const stageName = req.body?.stageName;
    const headline = req.body?.headline;
    const bio = req.body?.bio;
    const note = req.body?.note;
    const aliases = req.body?.aliases;

    if (displayName != null && String(displayName).trim()) {
      profile.displayName = String(displayName).trim();
    }

    const ap = getArtistProfile(profile) as Record<string, unknown>;
    const nextAp: Record<string, unknown> = { ...ap };
    if (stageName != null) nextAp.stageName = String(stageName).trim();
    if (headline != null) nextAp.headline = String(headline).trim().slice(0, 140);
    if (bio != null) {
      const b = String(bio).trim().slice(0, 1200);
      nextAp.bio = b;
      profile.bio = b;
    }
    if (Array.isArray(aliases)) {
      nextAp.aliases = aliases.map((x) => String(x || '').trim()).filter(Boolean);
    } else if (typeof aliases === 'string') {
      nextAp.aliases = aliases.split(/[،,]/).map((x) => x.trim()).filter(Boolean);
    }
    profile.artistProfile = nextAp;

    if (note != null && getArtistVerification(profile)) {
      const verification = { ...getArtistVerification(profile)! };
      verification.note = String(note).trim().slice(0, 500);
      profile.artistVerification = verification;
    }

    row.profile = profile;
    await store.saveUserRow(row);
    await upsertArtistIndexEntry(store, username, profile);
    invalidateCatalogArtistsCache();

    res.json({
      success: true,
      accountId: safePublicUsername(profile, username),
      displayName: profile.displayName,
      stageName: isArtistUser(profile) ? publicStageName(profile, username) : null,
      isArtist: isArtistUser(profile),
      verified: isVerifiedArtist(profile, username),
    });
  });

  app.post('/api/admin/artists/:username/revoke', adminAuthenticate, async (req, res) => {
    const rawUsername = String(req.params.username || '').trim();
    const row = await resolveUserRowByIdentifier(store, rawUsername);
    if (!row) return res.status(404).json({ error: 'user_not_found' });
    const username = row.username;

    const profile = row.profile as Record<string, unknown>;
    profile.role = 'user';
    delete profile.isArtist;
    delete profile.artistVerification;
    delete profile.autoCreated;
    row.profile = profile;
    await store.saveUserRow(row);
    await upsertArtistIndexEntry(store, username, profile);
    invalidateCatalogArtistsCache();

    res.json({ success: true, displayName: profile.displayName, role: 'user' });
  });

  const photoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });

  app.post('/api/admin/artists/:username/photo', adminAuthenticate, photoUpload.single('photo'), async (req, res) => {
    const rawUsername = String(req.params.username || '').trim();
    if (!rawUsername) return res.status(400).json({ error: 'username_required' });
    const file = req.file;
    if (!file?.buffer?.length) return res.status(400).json({ error: 'photo_required' });
    const row = await resolveUserRowByIdentifier(store, rawUsername);
    if (!row) return res.status(404).json({ error: 'not_found' });
    const username = row.username;
    try {
      const input = sharp(file.buffer).rotate();
      const [full, thumb] = await Promise.all([
        input.clone().resize(720, 720, { fit: 'cover', position: 'centre' }).webp({ quality: 88 }).toBuffer(),
        input.clone().resize(144, 144, { fit: 'cover', position: 'centre' }).webp({ quality: 80 }).toBuffer(),
      ]);
      await store.writeProfilePhotoVariants(username, full, thumb);
      const v = Date.now();
      const photoKey = row.id || username;
      const profile = row.profile as Record<string, unknown>;
      profile.profilePic = profilePhotoApiPath(photoKey, PROFILE_PHOTO_FULL_NAME, v);
      profile.profilePhotoUrl = profilePhotoApiPath(photoKey, PROFILE_PHOTO_FULL_NAME, v);
      row.profile = profile;
      await store.saveUserRow(row);
      await upsertArtistIndexEntry(store, username, profile);
      invalidateCatalogArtistsCache();
      res.json({ success: true, profilePic: profile.profilePic });
    } catch (err) {
      console.error('[admin/artist/photo]', err);
      res.status(500).json({ error: 'photo_process_failed' });
    }
  });
}