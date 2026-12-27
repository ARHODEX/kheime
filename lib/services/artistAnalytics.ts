import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { emptyDeviceCounters, pickDeviceCount, type ClientDevice } from './analyticsDevice';
import { loadArtistFollows } from './artistFollows';
import {
  artistCandidateKeys,
  isIgnoredArtistName,
  normalizeArtistExactKey,
  splitArtistCredits,
} from './artistIndex';
import { getNamayehViewCounts, getNamayehSaveCounts } from './namayehEngagement';
import { getNamayehLikeCounts } from './namayehLikes';
import {
  getArtistProfile,
  getArtistVerification,
  isArtistUser,
  isVerifiedArtist,
  loadNamayehCatalog,
  loadUsernameAliases,
  publicStageName,
} from './namayehStore';
import { safePublicUsername } from './usernameService';
import { loadTrackPlayStats, trackStatsKey } from './trackPlayStats';
import { loadAllUserRowsCached } from './analyticsCache';

export type TrackRecord = Record<string, unknown>;

function buildArtistMatchSets(username: string, profile: Record<string, unknown>) {
  const exactSet = new Set<string>();
  const baseSet = new Set<string>();
  const stemSet = new Set<string>();

  const ap = getArtistProfile(profile);
  const apAny = ap as Record<string, unknown>;
  const aliases = Array.isArray(apAny.aliases) ? (apAny.aliases as unknown[]).map(String) : [];

  const add = (raw: string) => {
    const s = String(raw || '').trim();
    if (!s || isIgnoredArtistName(s)) return;
    const { exactKey, baseKey, stemKey } = artistCandidateKeys(s);
    if (exactKey) exactSet.add(exactKey);
    if (baseKey) baseSet.add(baseKey);
    if (stemKey) stemSet.add(stemKey);
  };

  add(publicStageName(profile, username));
  if (profile.displayName) add(String(profile.displayName));
  for (const alias of aliases) add(alias);

  const usernameLower = normalizeArtistExactKey(username);
  if (usernameLower) exactSet.add(usernameLower);

  return { usernameLower, exactSet, baseSet, stemSet };
}

export function trackBelongsToArtist(
  track: TrackRecord,
  username: string,
  profile: Record<string, unknown>,
  legacyAliases?: ReadonlySet<string>,
): boolean {
  if (!track) return false;
  const trackArtistUser = String(track.artistUsername || '').trim();
  const trackUploadedBy = String(track.uploadedBy || '').trim();
  if (trackArtistUser === username || trackUploadedBy === username) return true;
  if (legacyAliases && (legacyAliases.has(trackArtistUser) || legacyAliases.has(trackUploadedBy))) return true;

  const p = String(track.path || '').replace(/\\/g, '/').toLowerCase();
  const userLower = username.trim().toLowerCase();
  if (p.startsWith(`artists/${userLower}/`) || p.split('/')[0] === userLower) return true;
  if (legacyAliases) {
    for (const old of legacyAliases) {
      const oldLower = old.trim().toLowerCase();
      if (!oldLower) continue;
      if (p.startsWith(`artists/${oldLower}/`) || p.split('/')[0] === oldLower) return true;
    }
  }

  const { exactSet, baseSet, stemSet } = buildArtistMatchSets(username, profile);
  const candidateNames: string[] = [];
  const push = (val: unknown) => {
    const raw = String(val || '').trim();
    if (!raw || isIgnoredArtistName(raw)) return;
    for (const part of splitArtistCredits(raw)) candidateNames.push(part);
  };
  push(track.artist);
  push(track.artistName);
  if (Array.isArray(track.artists)) {
    for (const a of track.artists) {
      if (a && typeof a === 'object' && 'name' in a) push((a as { name?: unknown }).name);
      else push(a);
    }
  }

  for (const name of candidateNames) {
    const { exactKey, baseKey, stemKey } = artistCandidateKeys(name);
    if (exactKey && exactSet.has(exactKey)) return true;
    if (baseKey && baseSet.has(baseKey)) return true;
    if (stemKey && stemSet.has(stemKey)) return true;
  }

  return false;
}

/**
 * Counts unique followers across both `artist_follows.byArtist[username]`
 * and legacy displayName/stageName keys written by `/api/browse/artist/:name/follow`.
 */
export function collectArtistFollowerCount(
  followsDoc: Awaited<ReturnType<typeof loadArtistFollows>>,
  username: string,
  profile: Record<string, unknown>,
): number {
  const uniqueFollowers = new Set<string>();
  const keys = new Set<string>([
    username,
    publicStageName(profile, username),
    String(profile.displayName || '').trim(),
  ]);
  const apAny = getArtistProfile(profile) as Record<string, unknown>;
  if (Array.isArray(apAny.aliases)) {
    for (const a of apAny.aliases) keys.add(String(a || '').trim());
  }

  for (const k of keys) {
    if (!k) continue;
    const list = followsDoc.byArtist[k];
    if (Array.isArray(list)) {
      for (const f of list) if (f) uniqueFollowers.add(f);
    }
  }
  return uniqueFollowers.size;
}

export type ArtistQuickSummary = {
  trackCount: number;
  totalPlays: number;
  followerCount: number;
  namayehCount: number;
};

/** Fast single-pass summary map for the Admin Artists list. */
export async function summarizeAllArtistsStats(
  store: MontiboxDataStore,
  musicIndex: TrackRecord[],
  artistRows: Array<{ username: string; profile: Record<string, unknown> }>,
): Promise<Map<string, ArtistQuickSummary>> {
  const [statsDoc, followsDoc, namayehDoc, rawAliases] = await Promise.all([
    loadTrackPlayStats(store),
    loadArtistFollows(store),
    loadNamayehCatalog(store),
    loadUsernameAliases(store).catch(() => ({} as Record<string, string>)),
  ]);

  const reverseAliases = new Map<string, Set<string>>();
  for (const [oldName, target] of Object.entries(rawAliases)) {
    const cleanTarget = String(target || '').trim();
    const cleanOld = String(oldName || '').trim();
    if (!cleanTarget || !cleanOld) continue;
    let set = reverseAliases.get(cleanTarget);
    if (!set) {
      set = new Set<string>();
      reverseAliases.set(cleanTarget, set);
    }
    set.add(cleanOld);
  }

  const namayehCountByUser = new Map<string, number>();
  for (const item of namayehDoc.items) {
    const key = String(item.artistUsername || '').trim();
    if (!key) continue;
    namayehCountByUser.set(key, (namayehCountByUser.get(key) || 0) + 1);
  }

  const out = new Map<string, ArtistQuickSummary>();
  for (const { username, profile } of artistRows) {
    if (!isArtistUser(profile)) {
      out.set(username, { trackCount: 0, totalPlays: 0, followerCount: 0, namayehCount: 0 });
      continue;
    }

    const legacySet = reverseAliases.get(username);
    let trackCount = 0;
    let totalPlays = 0;
    for (const track of musicIndex) {
      if (!trackBelongsToArtist(track, username, profile, legacySet)) continue;
      trackCount += 1;
      const p = String(track.path || '').replace(/\\/g, '/');
      const stat = statsDoc.tracks[trackStatsKey(p)] ?? statsDoc.tracks[p];
      totalPlays += stat?.playCount ?? 0;
    }

    out.set(username, {
      trackCount,
      totalPlays,
      followerCount: collectArtistFollowerCount(followsDoc, username, profile),
      namayehCount: namayehCountByUser.get(username) || 0,
    });
  }

  return out;
}

export async function computeArtistDetailedAnalytics(
  store: MontiboxDataStore,
  opts: {
    artistUsername: string;
    musicIndex: TrackRecord[];
    range?: 7 | 30 | 90;
    device?: 'all' | 'web' | 'ios' | 'android' | 'unknown';
    loadLyricsDoc?: () => Promise<{ entries: Record<string, unknown> }>;
  },
) {
  const { artistUsername, musicIndex, loadLyricsDoc } = opts;
  const rangeNorm: 7 | 30 | 90 = opts.range === 7 || opts.range === 90 ? opts.range : 30;
  const device = opts.device || 'all';

  const row = await store.getUserRow(artistUsername);
  if (!row) return null;

  const profile = (row.profile || {}) as Record<string, unknown>;
  const ap = getArtistProfile(profile);
  const apAny = ap as Record<string, unknown>;
  const verification = getArtistVerification(profile);
  const stageName = publicStageName(profile, artistUsername);

  const rawAliases = await loadUsernameAliases(store).catch(() => ({} as Record<string, string>));
  const legacySet = new Set<string>();
  for (const [oldName, target] of Object.entries(rawAliases)) {
    if (target === artistUsername && oldName.trim()) {
      legacySet.add(oldName.trim());
    }
  }

  // Merge catalog tracks + user uploaded playlist tracks
  const matchedCatalog = musicIndex.filter((t) => trackBelongsToArtist(t, artistUsername, profile, legacySet));
  const userPlaylists = Array.isArray(row.playlists) ? (row.playlists as TrackRecord[]) : [];
  const playlistTracks: TrackRecord[] = [];
  for (const pl of userPlaylists) {
    if (Array.isArray(pl.tracks)) {
      for (const tr of pl.tracks as TrackRecord[]) playlistTracks.push(tr);
    }
  }

  const indexByPath = new Map(musicIndex.map((t) => [String(t.path || '').replace(/\\/g, '/'), t]));
  const byPath = new Map<string, TrackRecord>();
  for (const t of [...matchedCatalog, ...playlistTracks]) {
    const p = String(t.path || '').replace(/\\/g, '/');
    if (!p) continue;
    const indexed = indexByPath.get(p);
    byPath.set(p, indexed ? { ...t, ...indexed } : t);
  }
  const artistTracks = Array.from(byPath.values());

  // Collect observed artist name variants from tracks + saved aliases
  const aliasSet = new Set<string>(
    Array.isArray(apAny.aliases) ? (apAny.aliases as unknown[]).map((x) => String(x || '').trim()).filter(Boolean) : [],
  );
  for (const t of artistTracks) {
    const a = String(t.artist || '').trim();
    if (a && !isIgnoredArtistName(a) && normalizeArtistExactKey(a) !== normalizeArtistExactKey(stageName)) {
      aliasSet.add(a);
    }
  }

  const artistPathSet = new Set<string>();
  for (const t of artistTracks) {
    const raw = String(t.path || '').replace(/\\/g, '/');
    if (!raw) continue;
    artistPathSet.add(raw);
    artistPathSet.add(trackStatsKey(raw));
  }

  const [statsDoc, followsDoc, namayehCatalog, userEntries] = await Promise.all([
    loadTrackPlayStats(store),
    loadArtistFollows(store),
    loadNamayehCatalog(store),
    loadAllUserRowsCached(store),
  ]);

  let lyricsKeys = new Set<string>();
  try {
    const doc = loadLyricsDoc
      ? await loadLyricsDoc()
      : await store.loadAppDocument<{ entries: Record<string, { text?: string }> }>('lyrics');
    if (doc?.entries) {
      lyricsKeys = new Set(
        Object.entries(doc.entries as Record<string, { text?: string }>)
          .filter(([, e]) => typeof e?.text === 'string' && e.text.trim().length > 0)
          .map(([k]) => k.replace(/^\/+/, '').replace(/\\/g, '/')),
      );
    }
  } catch { /* ignore */ }

  // Scan user favorites & find assigned manager
  const likeMap: Record<string, number> = {};
  let assignedManager: {
    username: string;
    displayName: string;
    assignedAt: number;
    permissions: Record<string, boolean>;
  } | null = null;

  for (const { username: un, row: urow } of userEntries) {
    if (!urow) continue;
    const favs = Array.isArray(urow.favorites) ? (urow.favorites as TrackRecord[]) : [];
    for (const fav of favs) {
      const favPath = String(fav?.path || '').replace(/\\/g, '/');
      if (favPath && artistPathSet.has(favPath)) {
        likeMap[favPath] = (likeMap[favPath] ?? 0) + 1;
      }
    }
    const mp = (urow.profile as Record<string, unknown> | undefined)?.managerProfile as
      | { artistUsername?: string; assignedAt?: number; permissions?: Record<string, boolean> }
      | undefined;
    if (mp?.artistUsername === artistUsername && !assignedManager) {
      assignedManager = {
        username: un,
        displayName: String((urow.profile as Record<string, unknown>)?.displayName || un),
        assignedAt: Number(mp.assignedAt || 0),
        permissions: mp.permissions || {},
      };
    }
  }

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
    const hasLyrics = lyricsKeys.has(p.replace(/^\/+/, ''));
    const likeCount = likeMap[p] ?? 0;
    const coverBust = Number(t.coverBust || 0);
    const coverUrl = t.hasCover
      ? `/api/cover?file=${encodeURIComponent(p)}${coverBust ? `&t=${coverBust}` : ''}`
      : null;

    return {
      path: p,
      name: String(t.name || ''),
      title: String(t.title || t.name || ''),
      artist: String(t.artist || stageName),
      artists: Array.isArray(t.artists) ? t.artists : [String(t.artist || stageName)],
      album: String(t.album || ''),
      albumEn: String(t.albumEn || ''),
      trackNo: typeof t.trackNo === 'number' && Number.isFinite(t.trackNo) ? t.trackNo : null,
      trackTotal: typeof t.trackTotal === 'number' && Number.isFinite(t.trackTotal) ? t.trackTotal : null,
      trackLabel: typeof t.trackLabel === 'string' && t.trackLabel.trim() ? t.trackLabel.trim() : null,
      discNo: typeof t.discNo === 'number' && Number.isFinite(t.discNo) ? t.discNo : null,
      genres: Array.isArray(t.genres) ? t.genres : [],
      category: String(t.category || ''),
      duration: typeof t.duration === 'number' ? t.duration : null,
      size: typeof t.size === 'number' ? t.size : null,
      modified: Number(t.modified || 0),
      createdDate: (t.createdDate ?? null) as number | null,
      created_date: (t.created_date ?? null) as string | null,
      hasCover: Boolean(t.hasCover),
      hasLyrics,
      coverUrl,
      playCount,
      playsByDevice,
      uniqueListeners,
      likeCount,
      uploadedBy: (t.uploadedBy as string) || null,
    };
  });

  const totalPlays = tracksWithStats.reduce((s, t) => s + t.playCount, 0);
  const totalLikes = tracksWithStats.reduce((s, t) => s + t.likeCount, 0);
  const totalUniqueListeners = totalListenerSet.size;
  const followerCount = collectArtistFollowerCount(followsDoc, artistUsername, profile);
  const tracksWithCovers = tracksWithStats.filter((t) => t.hasCover).length;
  const tracksWithLyrics = tracksWithStats.filter((t) => t.hasLyrics).length;

  // Time trends
  const now = Date.now();
  const DAY_MS = 24 * 60 * 60 * 1000;
  const TEHRAN_OFFSET_MS = (3 * 60 + 30) * 60 * 1000;
  const cutoff = now - rangeNorm * DAY_MS;

  const pathToTitle = new Map(tracksWithStats.map((t) => [t.path, t.title]));
  const trendMap: Record<string, number> = {};
  const trendTracksMap: Record<string, Set<string>> = {};
  for (let i = rangeNorm - 1; i >= 0; i--) {
    const d = new Date(now - i * DAY_MS).toISOString().slice(0, 10);
    trendMap[d] = 0;
    trendTracksMap[d] = new Set();
  }
  const weeklyBuckets = new Array(12).fill(0) as number[];
  const cutoffWeekly = now - 12 * 7 * DAY_MS;
  const hourlyBuckets = new Array(24).fill(0) as number[];
  const dowBuckets = new Array(7).fill(0) as number[];

  for (const [key, trackStat] of Object.entries(statsDoc.tracks)) {
    if (!artistPathSet.has(key)) continue;
    const trackTitle = pathToTitle.get(key) || '';
    for (const ts of Object.values(trackStat.userLastCountedAt)) {
      if (ts >= cutoff) {
        const dateStr = new Date(ts).toISOString().slice(0, 10);
        if (trendMap[dateStr] !== undefined) {
          trendMap[dateStr]++;
          if (trackTitle) trendTracksMap[dateStr].add(trackTitle);
        }
        const localTs = ts + TEHRAN_OFFSET_MS;
        const hour = Math.floor((localTs % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
        hourlyBuckets[Math.min(23, Math.max(0, hour))]++;
        const dow = new Date(localTs).getUTCDay();
        dowBuckets[dow]++;
      }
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

  // Albums (bilingual: default display prefers Persian `album`, fallback to `albumEn`)
  const albumMap = new Map<
    string,
    {
      album: string;
      albumEn: string;
      trackCount: number;
      totalPlays: number;
      totalLikes: number;
      coverUrl: string | null;
      paths: string[];
    }
  >();
  for (const t of tracksWithStats) {
    const albumFa = String(t.album || '').trim();
    const albumEn = String(t.albumEn || '').trim();
    const groupKey = albumFa
      ? `fa:${albumFa.toLowerCase()}`
      : albumEn
        ? `en:${albumEn.toLowerCase()}`
        : '__singles__';
    const existing = albumMap.get(groupKey) ?? {
      album: albumFa,
      albumEn,
      trackCount: 0,
      totalPlays: 0,
      totalLikes: 0,
      coverUrl: null,
      paths: [],
    };
    if (!existing.album && albumFa) existing.album = albumFa;
    if (!existing.albumEn && albumEn) existing.albumEn = albumEn;
    existing.trackCount++;
    existing.totalPlays += t.playCount;
    existing.totalLikes += t.likeCount;
    if (!existing.coverUrl && t.coverUrl) existing.coverUrl = t.coverUrl;
    if (t.path) existing.paths.push(t.path);
    albumMap.set(groupKey, existing);
  }
  const albums = [...albumMap.entries()]
    .map(([key, s]) => ({
      name: s.album || s.albumEn || 'تک‌آهنگ‌ها',
      album: s.album,
      albumEn: s.albumEn,
      isSingles: key === '__singles__',
      trackCount: s.trackCount,
      totalPlays: s.totalPlays,
      totalLikes: s.totalLikes,
      coverUrl: s.coverUrl,
      paths: s.paths,
    }))
    .sort((a, b) => b.totalPlays - a.totalPlays);

  // Namayehs
  const artistNamayehs = namayehCatalog.items.filter(
    (item) => (row.id && item.artistId === row.id) || item.artistUsername === artistUsername,
  );
  const namayehIds = artistNamayehs.map((i) => i.id);
  let viewMap: Record<string, number> = {};
  let namayehLikeMap: Record<string, number> = {};
  let saveMap: Record<string, number> = {};
  if (namayehIds.length > 0) {
    try {
      [viewMap, namayehLikeMap, saveMap] = await Promise.all([
        getNamayehViewCounts(store, namayehIds),
        getNamayehLikeCounts(store, namayehIds),
        getNamayehSaveCounts(store, namayehIds),
      ]);
    } catch { /* ignore */ }
  }
  const namayehs = artistNamayehs.map((item) => ({
    id: item.id,
    title: item.title,
    linkedTrackPath: item.linkedTrackPath,
    linkedTrackTitle: item.linkedTrackTitle,
    durationSec: item.durationSec,
    createdAt: item.createdAt,
    videoUrl: `/api/namayeh/media/${encodeURIComponent(item.id)}`,
    viewCount: viewMap[item.id] || 0,
    likeCount: namayehLikeMap[item.id] || 0,
    saveCount: saveMap[item.id] || 0,
  }));
  const totalNamayehViews = namayehs.reduce((s, n) => s + n.viewCount, 0);
  const totalNamayehLikes = namayehs.reduce((s, n) => s + n.likeCount, 0);
  const totalNamayehSaves = namayehs.reduce((s, n) => s + n.saveCount, 0);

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

  tracksWithStats.sort((a, b) => b.playCount - a.playCount || b.modified - a.modified);
  const topTracks = tracksWithStats.slice(0, 10);

  return {
    artist: {
      accountId: safePublicUsername(profile, artistUsername),
      displayName: String(profile.displayName || stageName),
      stageName,
      headline: ap.headline || '',
      bio: ap.bio || String(profile.bio || ''),
      bannerUrl: ap.bannerUrl || null,
      profilePic: (profile.profilePic as string) || null,
      role: String(profile.role || 'user'),
      isArtist: isArtistUser(profile),
      verified: isVerifiedArtist(profile, artistUsername),
      autoCreated: Boolean(profile.autoCreated),
      contactPhone: verification?.contactPhone || (profile.phone as string) || null,
      artistVerification: verification,
      aliases: [...aliasSet],
      createdAt: Number(profile.createdAt || 0) || null,
      manager: assignedManager,
    },
    range: rangeNorm,
    device,
    summary: {
      totalTracks: tracksWithStats.length,
      totalPlays,
      totalLikes,
      totalNamayehs: namayehs.length,
      totalNamayehViews,
      totalNamayehLikes,
      totalNamayehSaves,
      uniqueListeners: totalUniqueListeners,
      followerCount,
      tracksWithCovers,
      tracksWithLyrics,
      playsByDevice: playsByDeviceTotal,
    },
    tracks: tracksWithStats,
    topTracks,
    playTrend,
    weeklyTrend,
    hourlyDist,
    dayOfWeekDist,
    peakDay,
    albums,
    namayehs,
  };
}
