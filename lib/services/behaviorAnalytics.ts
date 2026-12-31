import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

const DOC_ID = 'behavior_analytics_v1';

export type BehaviorPlatform = 'web' | 'pwa' | 'eitaa' | 'android' | 'ios' | 'unknown';
export type BehaviorEventType = 'play' | 'progress' | 'complete' | 'playlist' | 'search' | 'like' | 'follow' | 'visit';

export type TrackStatEntry = {
  path: string;
  title: string;
  artist: string;
  plays: number;
  listenSec: number;
  lastAt: number;
};

export type PlaylistStatEntry = {
  id: string;
  name: string;
  plays: number;
  lastAt: number;
};

export type SearchStatEntry = {
  query: string;
  count: number;
  lastAt: number;
};

export type BehaviorProfile = {
  id: string;
  isGuest: boolean;
  linkedUsername: string | null;
  platform: BehaviorPlatform;
  platformsSeen: string[];
  firstSeenAt: number;
  lastSeenAt: number;
  sessionCount: number;
  lastSessionAt: number;
  totalPlays: number;
  totalListenSec: number;
  totalLikes: number;
  totalFollows: number;
  genres: Record<string, number>;
  artists: Record<string, number>;
  playlists: Record<string, PlaylistStatEntry>;
  tracks: Record<string, TrackStatEntry>;
  searches: SearchStatEntry[];
  userAgentSample?: string;
};

export type BehaviorAnalyticsDoc = {
  version: 1;
  updatedAt: number;
  guests: Record<string, BehaviorProfile>;
  users: Record<string, BehaviorProfile>;
};

export type BehaviorEventInput = {
  eventType: BehaviorEventType;
  guestId?: string | null;
  username?: string | null;
  platform?: BehaviorPlatform;
  trackPath?: string;
  title?: string;
  artist?: string;
  genres?: string[];
  playlistId?: string;
  playlistName?: string;
  query?: string;
  listenSec?: number;
  userAgent?: string;
};

const MAX_GUESTS = 8000;
const MAX_TRACKS_PER_PROFILE = 80;
const MAX_PLAYLISTS_PER_PROFILE = 40;
const MAX_SEARCHES_PER_PROFILE = 40;
const SESSION_GAP_MS = 30 * 60 * 1000;

let cachedDoc: BehaviorAnalyticsDoc | null = null;
let loadPromise: Promise<BehaviorAnalyticsDoc> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function now(): number {
  return Date.now();
}

function cleanStr(v: unknown, maxLen = 140): string {
  return String(v ?? '').trim().slice(0, maxLen);
}

export function normalizePlatform(raw: unknown): BehaviorPlatform {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'android' || s === 'ios' || s === 'eitaa' || s === 'pwa' || s === 'web') return s;
  return 'unknown';
}

export function sanitizeGuestId(raw: unknown): string | null {
  const s = String(raw || '').trim();
  if (!s || s.length < 6 || s.length > 80) return null;
  if (!/^[a-zA-Z0-9_-]+$/.test(s)) return null;
  return s;
}

function createEmptyProfile(id: string, isGuest: boolean, platform: BehaviorPlatform): BehaviorProfile {
  const t = now();
  return {
    id,
    isGuest,
    linkedUsername: null,
    platform,
    platformsSeen: platform !== 'unknown' ? [platform] : [],
    firstSeenAt: t,
    lastSeenAt: t,
    sessionCount: 1,
    lastSessionAt: t,
    totalPlays: 0,
    totalListenSec: 0,
    totalLikes: 0,
    totalFollows: 0,
    genres: {},
    artists: {},
    playlists: {},
    tracks: {},
    searches: [],
  };
}

export async function loadBehaviorDoc(store: MontiboxDataStore): Promise<BehaviorAnalyticsDoc> {
  if (cachedDoc) return cachedDoc;
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const raw = await store.loadAppDocument(DOC_ID);
    if (raw && typeof raw === 'object' && (raw as BehaviorAnalyticsDoc).guests && (raw as BehaviorAnalyticsDoc).users) {
      cachedDoc = raw as BehaviorAnalyticsDoc;
    } else {
      cachedDoc = { version: 1, updatedAt: now(), guests: {}, users: {} };
    }
    loadPromise = null;
    return cachedDoc;
  })();
  return loadPromise;
}

function scheduleSave(store: MontiboxDataStore): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (!cachedDoc) return;
    cachedDoc.updatedAt = now();
    // Cap guests map to most recently active entries
    const guestKeys = Object.keys(cachedDoc.guests);
    if (guestKeys.length > MAX_GUESTS) {
      guestKeys
        .sort((a, b) => (cachedDoc!.guests[a]?.lastSeenAt || 0) - (cachedDoc!.guests[b]?.lastSeenAt || 0))
        .slice(0, guestKeys.length - MAX_GUESTS)
        .forEach((k) => delete cachedDoc!.guests[k]);
    }
    void store.saveAppDocument(DOC_ID, cachedDoc).catch((err) => {
      console.error('[behaviorAnalytics] save failed:', err);
    });
  }, 1500);
}

function bumpMapScore(map: Record<string, number>, key: string, delta: number): void {
  const clean = key.trim();
  if (!clean) return;
  map[clean] = Math.round(((map[clean] || 0) + delta) * 100) / 100;
  const keys = Object.keys(map);
  if (keys.length > 60) {
    keys.sort((a, b) => (map[a] || 0) - (map[b] || 0)).slice(0, keys.length - 60).forEach((k) => delete map[k]);
  }
}

function applyEventToProfile(profile: BehaviorProfile, ev: BehaviorEventInput): void {
  const t = now();
  if (t - (profile.lastSessionAt || 0) > SESSION_GAP_MS) {
    profile.sessionCount = (profile.sessionCount || 0) + 1;
  }
  profile.lastSessionAt = t;
  profile.lastSeenAt = t;

  if (ev.platform && ev.platform !== 'unknown') {
    profile.platform = ev.platform;
    if (!profile.platformsSeen.includes(ev.platform)) {
      profile.platformsSeen.push(ev.platform);
    }
  }
  if (ev.userAgent && !profile.userAgentSample) {
    profile.userAgentSample = ev.userAgent.slice(0, 140);
  }

  const listenSec = Math.max(0, Math.min(7200, Math.round(Number(ev.listenSec) || 0)));
  const artist = cleanStr(ev.artist, 100);
  const title = cleanStr(ev.title, 140);
  const trackPath = cleanStr(ev.trackPath, 260);
  const genres = Array.isArray(ev.genres) ? ev.genres.map((g) => cleanStr(g, 60)).filter(Boolean) : [];

  if (ev.eventType === 'play' || ev.eventType === 'complete') {
    if (ev.eventType === 'play') profile.totalPlays += 1;
    if (listenSec > 0) profile.totalListenSec += listenSec;
    const weight = ev.eventType === 'complete' ? 2.5 : 1.5;
    if (artist) bumpMapScore(profile.artists, artist, weight);
    for (const g of genres) bumpMapScore(profile.genres, g, weight);
    if (trackPath || title) {
      const key = trackPath || `${artist}::${title}`;
      const existing = profile.tracks[key];
      profile.tracks[key] = {
        path: trackPath || key,
        title: title || existing?.title || key,
        artist: artist || existing?.artist || '',
        plays: (existing?.plays || 0) + (ev.eventType === 'play' ? 1 : 0),
        listenSec: (existing?.listenSec || 0) + listenSec,
        lastAt: t,
      };
      const tKeys = Object.keys(profile.tracks);
      if (tKeys.length > MAX_TRACKS_PER_PROFILE) {
        tKeys
          .sort((a, b) => (profile.tracks[a]?.lastAt || 0) - (profile.tracks[b]?.lastAt || 0))
          .slice(0, tKeys.length - MAX_TRACKS_PER_PROFILE)
          .forEach((k) => delete profile.tracks[k]);
      }
    }
  } else if (ev.eventType === 'progress') {
    if (listenSec > 0) {
      profile.totalListenSec += listenSec;
      const weight = Math.min(2, listenSec / 60);
      if (artist) bumpMapScore(profile.artists, artist, weight);
      for (const g of genres) bumpMapScore(profile.genres, g, weight);
      if (trackPath && profile.tracks[trackPath]) {
        profile.tracks[trackPath].listenSec += listenSec;
        profile.tracks[trackPath].lastAt = t;
      }
    }
  } else if (ev.eventType === 'like') {
    profile.totalLikes += 1;
    if (artist) bumpMapScore(profile.artists, artist, 3);
    for (const g of genres) bumpMapScore(profile.genres, g, 3);
  } else if (ev.eventType === 'follow') {
    profile.totalFollows += 1;
    if (artist) bumpMapScore(profile.artists, artist, 4);
  } else if (ev.eventType === 'playlist') {
    const pid = cleanStr(ev.playlistId, 100);
    const pname = cleanStr(ev.playlistName, 140) || pid;
    if (pid) {
      const existing = profile.playlists[pid];
      profile.playlists[pid] = {
        id: pid,
        name: pname,
        plays: (existing?.plays || 0) + 1,
        lastAt: t,
      };
      const pKeys = Object.keys(profile.playlists);
      if (pKeys.length > MAX_PLAYLISTS_PER_PROFILE) {
        pKeys
          .sort((a, b) => (profile.playlists[a]?.lastAt || 0) - (profile.playlists[b]?.lastAt || 0))
          .slice(0, pKeys.length - MAX_PLAYLISTS_PER_PROFILE)
          .forEach((k) => delete profile.playlists[k]);
      }
    }
  } else if (ev.eventType === 'search') {
    const q = cleanStr(ev.query, 100);
    if (q.length >= 2) {
      const low = q.toLowerCase();
      const idx = profile.searches.findIndex((s) => s.query.toLowerCase() === low);
      if (idx >= 0) {
        profile.searches[idx].count += 1;
        profile.searches[idx].lastAt = t;
      } else {
        profile.searches.unshift({ query: q, count: 1, lastAt: t });
      }
      profile.searches.sort((a, b) => b.lastAt - a.lastAt);
      if (profile.searches.length > MAX_SEARCHES_PER_PROFILE) {
        profile.searches.length = MAX_SEARCHES_PER_PROFILE;
      }
    }
  }
}

export async function recordBehaviorEvent(store: MontiboxDataStore, ev: BehaviorEventInput): Promise<void> {
  const doc = await loadBehaviorDoc(store);
  const username = ev.username ? cleanStr(ev.username, 80) : '';
  const guestId = sanitizeGuestId(ev.guestId);
  const platform = normalizePlatform(ev.platform);

  if (username) {
    if (!doc.users[username]) {
      doc.users[username] = createEmptyProfile(username, false, platform);
    }
    applyEventToProfile(doc.users[username], { ...ev, platform });
    if (guestId && doc.guests[guestId]) {
      doc.guests[guestId].linkedUsername = username;
      doc.guests[guestId].lastSeenAt = now();
    }
    scheduleSave(store);
    return;
  }

  if (guestId) {
    if (!doc.guests[guestId]) {
      doc.guests[guestId] = createEmptyProfile(guestId, true, platform);
    }
    applyEventToProfile(doc.guests[guestId], { ...ev, platform });
    scheduleSave(store);
  }
}

export function buildBehaviorSummary(profile: BehaviorProfile) {
  const topGenres = Object.entries(profile.genres || {})
    .map(([name, score]) => ({ name, score: Math.round(score * 10) / 10 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);

  const topArtists = Object.entries(profile.artists || {})
    .map(([name, score]) => ({ name, score: Math.round(score * 10) / 10 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);

  const topPlaylists = Object.values(profile.playlists || {})
    .sort((a, b) => b.plays - a.plays || b.lastAt - a.lastAt)
    .slice(0, 10);

  const topTracks = Object.values(profile.tracks || {})
    .sort((a, b) => b.plays - a.plays || b.listenSec - a.listenSec)
    .slice(0, 12);

  const recentSearches = [...(profile.searches || [])]
    .sort((a, b) => b.lastAt - a.lastAt)
    .slice(0, 15);

  const segments: string[] = [];
  if (profile.totalListenSec >= 3600) segments.push('شنونده وفادار');
  else if (profile.totalPlays >= 5) segments.push('شنونده فعال');
  else segments.push('تازه‌وارد / کشف');
  if (topGenres[0]) segments.push(`علاقه‌مند به ${topGenres[0].name}`);
  if (topArtists[0]) segments.push(`هوادار ${topArtists[0].name}`);
  if (profile.isGuest) segments.push(profile.linkedUsername ? 'مهمان تبدیل‌شده' : 'مهمان ناشناس');
  if (profile.platform === 'eitaa' || profile.platformsSeen.includes('eitaa')) segments.push('مخاطب ایتا');
  if (profile.platform === 'android' || profile.platform === 'ios') segments.push('کاربر اپلیکیشن');

  return {
    id: profile.id,
    isGuest: profile.isGuest,
    linkedUsername: profile.linkedUsername,
    platform: profile.platform,
    platformsSeen: profile.platformsSeen || [],
    firstSeenAt: profile.firstSeenAt,
    lastSeenAt: profile.lastSeenAt,
    sessionCount: profile.sessionCount || 1,
    totalPlays: profile.totalPlays || 0,
    totalListenSec: profile.totalListenSec || 0,
    totalLikes: profile.totalLikes || 0,
    totalFollows: profile.totalFollows || 0,
    topGenres,
    topArtists,
    topPlaylists,
    topTracks,
    recentSearches,
    segments,
    userAgentSample: profile.userAgentSample || null,
  };
}

export function computePersonalizedRecommendations(
  profile: BehaviorProfile | null,
  musicIndex: Array<Record<string, unknown>>,
  limit = 16,
) {
  const genreWeights = profile?.genres || {};
  const artistWeights = profile?.artists || {};
  const searchTerms = (profile?.searches || []).slice(0, 6).map((s) => s.query.toLowerCase());
  const alreadyHeard = new Set(Object.keys(profile?.tracks || {}));

  const scored: Array<{
    path: string;
    title: string;
    artist: string;
    album: string;
    genres: string[];
    score: number;
    reason: string;
    hasCover: boolean;
  }> = [];

  for (const t of musicIndex) {
    const p = String(t.path || '').trim();
    if (!p) continue;
    const title = String(t.title || t.name || '').trim();
    const artist = String(t.artist || '').trim();
    const album = String(t.album || '').trim();
    const genres = Array.isArray(t.genres) ? (t.genres as unknown[]).map((g) => String(g).trim()).filter(Boolean) : [];
    const plays = Number(t.playCount || 0);

    let score = Math.log10(Math.max(1, plays + 1)) * 2;
    let reason = 'محبوب در خیمه';

    if (artist && artistWeights[artist]) {
      score += artistWeights[artist] * 3;
      reason = `بر اساس علاقه به ${artist}`;
    }
    let bestGenre = '';
    let bestGenreScore = 0;
    for (const g of genres) {
      const w = genreWeights[g] || 0;
      if (w > bestGenreScore) {
        bestGenreScore = w;
        bestGenre = g;
      }
      score += w * 2;
    }
    if (bestGenre && score < 50 && (!artist || !artistWeights[artist])) {
      reason = `بر اساس سبک محبوب: ${bestGenre}`;
    }
    const hay = `${title} ${artist} ${album}`.toLowerCase();
    for (const term of searchTerms) {
      if (term.length >= 2 && hay.includes(term)) {
        score += 4;
        reason = `مرتبط با جستجوی «${term}»`;
        break;
      }
    }
    // Gently boost fresh tracks the user hasn't overplayed yet
    if (!alreadyHeard.has(p) && profile && profile.totalPlays > 2) {
      score += 1.5;
    }

    scored.push({
      path: p,
      title: title || p,
      artist,
      album,
      genres,
      score: Math.round(score * 10) / 10,
      reason,
      hasCover: Boolean(t.hasCover),
    });
  }

  scored.sort((a, b) => b.score - a.score);
  const topTracks = scored.slice(0, limit);

  const recommendedArtists = [...new Set(topTracks.map((t) => t.artist).filter(Boolean))].slice(0, 6);
  const recommendedGenres = [...new Set(topTracks.flatMap((t) => t.genres))].slice(0, 6);

  return {
    tracks: topTracks,
    artists: recommendedArtists,
    genres: recommendedGenres,
    basedOn: profile ? buildBehaviorSummary(profile).segments : ['پیشنهاد عمومی'],
  };
}
