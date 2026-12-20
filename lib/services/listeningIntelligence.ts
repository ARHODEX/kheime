import crypto from 'crypto';
import type { MontiboxDataStore, UserRow } from '../persistence/montiboxDataStore.ts';
import type { PushPlatform } from './pushProviders.ts';

export const PROFILE_CALCULATION_VERSION = 2;
export const MAX_SINGLE_LISTEN_INCREMENT_SEC = 600;
export const MAX_DEDUPE_EVENT_IDS = 200;
const DAY_MS = 24 * 60 * 60 * 1000;
const RECENCY_HALF_LIFE_DAYS = 21;
const RECENT_WINDOW_DAYS = 14;
const EMERGING_WINDOW_DAYS = 10;

export type TrackMeta = {
  path: string;
  title?: string;
  artist?: string;
  album?: string;
  genres?: string[];
  category?: string;
  duration?: number;
  hasCover?: boolean;
  addedAt?: number;
  mtimeMs?: number;
  playCount?: number;
  [key: string]: unknown;
};

export type EnhancedHistoryEntry = {
  songId: string;
  playCount: number;
  totalDuration: number;
  firstPlayedAt?: number;
  lastPlayedAt?: number;
  completedCount?: number;
  skipCount?: number;
  lastTrackDurationSec?: number;
  lastEventAt?: number;
  artist?: string;
};

export type InterestScoreItem = {
  key: string;
  label: string;
  score: number;
  normalizedScore: number; // 0..100
  evidenceCount: number;
  playCount: number;
  totalSeconds: number;
  completedCount: number;
  skipCount: number;
  recentScore: number;
  olderScore: number;
  trend: 'rising' | 'steady' | 'cooling';
  explanation: string;
};

/**
 * Backward-compatible extension of the existing `row.tasteProfile`.
 * Preserves `{ updatedAt, historyCount, genres, artists }`.
 */
export type InterestProfileV2 = {
  updatedAt: number;
  lastCalculatedAt: number;
  calculationVersion: number;
  historyCount: number;
  genres: Record<string, number>;
  artists: Record<string, number>;
  topStyles: InterestScoreItem[];
  topArtists: InterestScoreItem[];
  preferredCategories: InterestScoreItem[];
  preferredCollections: InterestScoreItem[];
  recentInterests: string[];
  emergingInterests: string[];
  confidence: number; // 0..1
  evidenceCount: number;
  totalListenSeconds: number;
  totalCompleted: number;
  totalSkips: number;
  repeatRatio: number;
  explanations: string[];
};

export type ListeningEventInput = {
  username: string;
  songId: string;
  eventType: 'heartbeat' | 'play' | 'complete' | 'skip';
  durationSec?: number;
  trackDurationSec?: number;
  eventId?: string;
  timestamp?: number;
  artist?: string;
};

export type AudienceSegmentCriteria = {
  includeStyles?: string[];
  excludeStyles?: string[];
  includeArtists?: string[];
  excludeArtists?: string[];
  includeCollections?: string[];
  minConfidence?: number;
  minHistoryCount?: number;
  minListenSeconds?: number;
  activeWithinDays?: number;
  platforms?: PushPlatform[];
  category?: 'announcement' | 'release' | 'recommendation' | 'marketing' | 'system' | 'telpat';
};

export type RecommendationEngagementEvent = {
  username: string;
  recommendationId?: string;
  section?: string;
  songId?: string;
  action: 'impression' | 'play' | 'complete' | 'skip' | 'dismiss';
  timestamp?: number;
};

type RecommendationMetricsDoc = {
  totals: Record<'impression' | 'play' | 'complete' | 'skip' | 'dismiss', number>;
  bySection: Record<string, Record<string, number>>;
  byDay: Record<string, Record<string, number>>;
  updatedAt: number;
};

const REC_METRICS_DOC_ID = 'recommendation_metrics';

export function normalizeCatalogKey(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
}

export function normalizeLabel(raw: string): string {
  return String(raw || '').trim().replace(/\s+/g, ' ');
}

export function normalizeDurationIncrement(rawDuration: unknown): number {
  const n = Number(rawDuration);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(MAX_SINGLE_LISTEN_INCREMENT_SEC, n);
}

/**
 * Compute completion ratio when track duration is known; otherwise estimate conservatively.
 */
export function inferCompletionAndSkip(entry: {
  durationAdded: number;
  trackDurationSec?: number;
  eventType: 'heartbeat' | 'play' | 'complete' | 'skip';
}): { completedDelta: number; skipDelta: number } {
  if (entry.eventType === 'complete') return { completedDelta: 1, skipDelta: 0 };
  if (entry.eventType === 'skip') {
    const dur = Number(entry.trackDurationSec || 0);
    if (dur >= 30 && entry.durationAdded / dur >= 0.8) {
      return { completedDelta: 1, skipDelta: 0 };
    }
    return { completedDelta: 0, skipDelta: 1 };
  }
  const dur = Number(entry.trackDurationSec || 0);
  if (dur >= 30 && entry.durationAdded / dur >= 0.82) {
    return { completedDelta: 1, skipDelta: 0 };
  }
  return { completedDelta: 0, skipDelta: 0 };
}

/**
 * Apply deduplicated, bounded listening event directly onto a UserRow in memory.
 */
export function applyListeningEventToRow(
  row: UserRow,
  input: ListeningEventInput,
  canonicalIdFn: (id: string) => string = normalizeCatalogKey,
): { applied: boolean; deduplicated: boolean; durationAdded: number; completedDelta: number; skipDelta: number } {
  const realNow = Date.now();
  const rawTs = Number.isFinite(input.timestamp) ? Number(input.timestamp) : realNow;
  // Prevent forged future or ancient timestamps from distorting recency decay / activeWithinDays
  const now = Math.max(realNow - 30 * DAY_MS, Math.min(realNow + 5 * 60_000, rawTs));
  const storedSongId = canonicalIdFn(input.songId);
  if (!storedSongId) {
    return { applied: false, deduplicated: false, durationAdded: 0, completedDelta: 0, skipDelta: 0 };
  }

  // Deduplication ring for explicit event IDs
  const extRow = row as UserRow & { recentListeningEventIds?: string[]; lastListeningEventAt?: number };
  const eventIds = Array.isArray(extRow.recentListeningEventIds) ? [...extRow.recentListeningEventIds] : [];
  if (input.eventId) {
    const eid = String(input.eventId).trim().slice(0, 128);
    if (eid && eventIds.includes(eid)) {
      return { applied: false, deduplicated: true, durationAdded: 0, completedDelta: 0, skipDelta: 0 };
    }
    if (eid) {
      eventIds.push(eid);
      if (eventIds.length > MAX_DEDUPE_EVENT_IDS) {
        eventIds.splice(0, eventIds.length - MAX_DEDUPE_EVENT_IDS);
      }
      extRow.recentListeningEventIds = eventIds;
    }
  }

  const history: EnhancedHistoryEntry[] = Array.isArray(row.listeningHistory)
    ? [...(row.listeningHistory as EnhancedHistoryEntry[])]
    : [];

  let song = history.find((s) => s && canonicalIdFn(s.songId) === storedSongId);
  if (!song) {
    song = {
      songId: storedSongId,
      playCount: 0,
      totalDuration: 0,
      firstPlayedAt: now,
      lastPlayedAt: now,
      completedCount: 0,
      skipCount: 0,
    };
    history.push(song);
  }

  // Prevent accidental duplicate identical heartbeat submissions within 2s without eventId
  if (
    !input.eventId &&
    input.eventType === 'heartbeat' &&
    song.lastEventAt &&
    Math.abs(now - song.lastEventAt) < 2000 &&
    Math.abs((input.durationSec || 0) - 0) < 1
  ) {
    return { applied: false, deduplicated: true, durationAdded: 0, completedDelta: 0, skipDelta: 0 };
  }

  const durationAdded = normalizeDurationIncrement(input.durationSec);
  if (input.eventType === 'play') {
    song.playCount = Math.max(0, Number(song.playCount || 0)) + 1;
  }
  if (durationAdded > 0) {
    song.totalDuration = Math.max(0, Number(song.totalDuration || 0)) + durationAdded;
  }
  if (input.trackDurationSec && Number.isFinite(input.trackDurationSec) && input.trackDurationSec > 0) {
    song.lastTrackDurationSec = Math.round(input.trackDurationSec);
  }
  if (input.artist && !song.artist) {
    song.artist = normalizeLabel(input.artist);
  }

  const { completedDelta, skipDelta } = inferCompletionAndSkip({
    durationAdded,
    trackDurationSec: input.trackDurationSec ?? song.lastTrackDurationSec,
    eventType: input.eventType,
  });
  if (completedDelta > 0) {
    song.completedCount = Math.max(0, Number(song.completedCount || 0)) + completedDelta;
  }
  if (skipDelta > 0) {
    song.skipCount = Math.max(0, Number(song.skipCount || 0)) + skipDelta;
  }

  song.firstPlayedAt = song.firstPlayedAt || now;
  song.lastPlayedAt = now;
  song.lastEventAt = now;
  extRow.lastListeningEventAt = now;
  row.listeningHistory = history;

  if (durationAdded > 0) {
    const today = new Date(now).toISOString().split('T')[0];
    const stats = row.listeningStats && typeof row.listeningStats === 'object'
      ? { ...row.listeningStats, daily: { ...(row.listeningStats.daily || {}) } }
      : { daily: {} as Record<string, number> };
    stats.daily![today] = Math.max(0, Number(stats.daily![today] || 0)) + durationAdded;
    row.listeningStats = stats;
  }

  return { applied: true, deduplicated: false, durationAdded, completedDelta, skipDelta };
}

type AccumulatorBucket = {
  label: string;
  score: number;
  evidenceCount: number;
  playCount: number;
  totalSeconds: number;
  completedCount: number;
  skipCount: number;
  recentScore: number;
  olderScore: number;
};

function getOrCreateBucket(map: Map<string, AccumulatorBucket>, label: string): AccumulatorBucket {
  const key = label.toLowerCase();
  let b = map.get(key);
  if (!b) {
    b = {
      label,
      score: 0,
      evidenceCount: 0,
      playCount: 0,
      totalSeconds: 0,
      completedCount: 0,
      skipCount: 0,
      recentScore: 0,
      olderScore: 0,
    };
    map.set(key, b);
  }
  return b;
}

function finalizeBuckets(map: Map<string, AccumulatorBucket>, maxItems: number, kindLabel: string): InterestScoreItem[] {
  const raw = [...map.entries()]
    .map(([key, b]) => ({ key, ...b }))
    .filter((b) => b.score > 0.05)
    .sort((a, b) => b.score - a.score);
  const topScore = raw[0]?.score || 1;
  return raw.slice(0, maxItems).map((b) => {
    const normalizedScore = Math.max(1, Math.min(100, Math.round((b.score / topScore) * 100)));
    let trend: 'rising' | 'steady' | 'cooling' = 'steady';
    if (b.recentScore > 0 && b.recentScore >= Math.max(1.2, b.olderScore * 0.55)) {
      trend = 'rising';
    } else if (b.olderScore > 2 && b.recentScore < b.olderScore * 0.15) {
      trend = 'cooling';
    }
    const parts: string[] = [`${b.playCount} پخش`];
    if (b.totalSeconds >= 60) parts.push(`${Math.round(b.totalSeconds / 60)} دقیقه شنیدن`);
    if (b.completedCount > 0) parts.push(`${b.completedCount} تکمیل`);
    if (b.skipCount > 0) parts.push(`${b.skipCount} ردکردن`);
    const explanation = `علاقه به ${kindLabel} «${b.label}» بر اساس ${b.evidenceCount} اثر (${parts.join('، ')})${trend === 'rising' ? ' — روند رو به رشد' : ''}.`;
    return {
      key: b.key,
      label: b.label,
      score: Math.round(b.score * 100) / 100,
      normalizedScore,
      evidenceCount: b.evidenceCount,
      playCount: b.playCount,
      totalSeconds: Math.round(b.totalSeconds),
      completedCount: b.completedCount,
      skipCount: b.skipCount,
      recentScore: Math.round(b.recentScore * 100) / 100,
      olderScore: Math.round(b.olderScore * 100) / 100,
      trend,
      explanation,
    };
  });
}

function buildTrackLookup(musicIndex: TrackMeta[]): Map<string, TrackMeta> {
  const map = new Map<string, TrackMeta>();
  for (const t of musicIndex) {
    if (!t?.path) continue;
    const key = normalizeCatalogKey(t.path);
    map.set(key, t);
    map.set(key.toLowerCase(), t);
  }
  return map;
}

function resolveTrack(lookup: Map<string, TrackMeta>, rawId: string): TrackMeta | undefined {
  const key = normalizeCatalogKey(rawId);
  return lookup.get(key) || lookup.get(key.toLowerCase());
}

/**
 * Pure, deterministic, explainable calculation of User InterestProfileV2.
 * Consumes existing listeningHistory, favorites, favoritePlaylists, playlists, and preferences.
 */
export function calculateInterestProfile(
  row: UserRow,
  musicIndex: TrackMeta[],
  options?: { now?: number; halfLifeDays?: number },
): InterestProfileV2 {
  const now = options?.now ?? Date.now();
  const halfLifeDays = options?.halfLifeDays ?? RECENCY_HALF_LIFE_DAYS;
  const trackLookup = buildTrackLookup(musicIndex);

  const styleMap = new Map<string, AccumulatorBucket>();
  const artistMap = new Map<string, AccumulatorBucket>();
  const categoryMap = new Map<string, AccumulatorBucket>();
  const collectionMap = new Map<string, AccumulatorBucket>();

  const history = (Array.isArray(row.listeningHistory) ? row.listeningHistory : [])
    .filter((e): e is EnhancedHistoryEntry => Boolean(e && typeof e === 'object' && (e as EnhancedHistoryEntry).songId));

  let totalListenSeconds = 0;
  let totalCompleted = 0;
  let totalSkips = 0;
  let repeatTracks = 0;
  let evidenceCount = 0;
  const span = Math.max(history.length - 1, 1);

  history.forEach((entry, idx) => {
    const playCount = Math.max(0, Number(entry.playCount || 0));
    const totalSec = Math.max(0, Number(entry.totalDuration || 0));
    const completed = Math.max(0, Number(entry.completedCount || 0));
    const skipped = Math.max(0, Number(entry.skipCount || 0));

    totalListenSeconds += totalSec;
    totalCompleted += completed;
    totalSkips += skipped;
    if (playCount >= 2) repeatTracks += 1;

    // Recency decay using real timestamps when available; fallback smoothly to array order
    let ageDays = 0;
    if (entry.lastPlayedAt && Number.isFinite(entry.lastPlayedAt) && entry.lastPlayedAt > 0) {
      ageDays = Math.max(0, (now - entry.lastPlayedAt) / DAY_MS);
    } else {
      const legacyProgress = idx / span; // 0 = oldest, 1 = newest
      ageDays = (1 - legacyProgress) * 45;
    }
    const recencyDecay = Math.exp((-Math.LN2 * ageDays) / halfLifeDays);

    // Weighted engagement score (not raw play count)
    const effectivePlays = Math.max(playCount, totalSec > 20 ? 1 : 0);
    const repeatBoost = effectivePlays >= 3 ? 1 + Math.min(0.6, Math.log2(effectivePlays) * 0.22) : 1;
    const durationSignal = Math.min(4.5, totalSec / 180); // 3 min = +1.0, capped
    const completionBonus = completed * 1.4;
    const skipPenalty = skipped * 0.9;
    const baseEngagement = Math.max(0.15, (effectivePlays * 1.0 + durationSignal + completionBonus - skipPenalty) * repeatBoost);
    const weightedScore = baseEngagement * recencyDecay;

    const isRecent = ageDays <= RECENT_WINDOW_DAYS;
    const track = resolveTrack(trackLookup, entry.songId);
    const styles = new Set<string>();
    if (Array.isArray(track?.genres)) {
      for (const g of track.genres) {
        const clean = normalizeLabel(String(g));
        if (clean) styles.add(clean);
      }
    }
    const category = track?.category ? normalizeLabel(String(track.category)) : '';
    const artist = normalizeLabel(String(track?.artist || entry.artist || ''));
    const collection = normalizeLabel(String(track?.album || ''));

    if (styles.size > 0 || category || artist || collection) {
      evidenceCount += 1;
    }

    const addTo = (map: Map<string, AccumulatorBucket>, label: string, mult = 1) => {
      if (!label) return;
      const b = getOrCreateBucket(map, label);
      const delta = weightedScore * mult;
      b.score += delta;
      b.evidenceCount += 1;
      b.playCount += effectivePlays;
      b.totalSeconds += totalSec;
      b.completedCount += completed;
      b.skipCount += skipped;
      if (isRecent) b.recentScore += delta;
      else b.olderScore += delta;
    };

    for (const st of styles) addTo(styleMap, st, 1.0);
    if (category) {
      addTo(categoryMap, category, 1.0);
      if (!styles.has(category)) addTo(styleMap, category, 0.85);
    }
    if (artist) addTo(artistMap, artist, 1.15);
    if (collection) addTo(collectionMap, collection, 0.9);
  });

  // Boost signals from favorites (explicit positive intent)
  const favorites = Array.isArray(row.favorites) ? row.favorites : [];
  for (const fav of favorites) {
    const rawId = typeof fav === 'string'
      ? fav
      : (fav as { songId?: string; path?: string })?.songId || (fav as { path?: string })?.path || '';
    if (!rawId) continue;
    const track = resolveTrack(trackLookup, rawId);
    if (!track) continue;
    evidenceCount += 1;
    const bump = (map: Map<string, AccumulatorBucket>, label: string) => {
      if (!label) return;
      const b = getOrCreateBucket(map, label);
      b.score += 1.6;
      b.evidenceCount += 1;
      b.recentScore += 0.6;
    };
    if (track.artist) bump(artistMap, normalizeLabel(track.artist));
    if (Array.isArray(track.genres)) {
      for (const g of track.genres) bump(styleMap, normalizeLabel(String(g)));
    }
    if (track.category) bump(categoryMap, normalizeLabel(track.category));
    if (track.album) bump(collectionMap, normalizeLabel(track.album));
  }

  // Boost signals from favoritePlaylists / user playlists
  const savedPlaylists = [
    ...(Array.isArray(row.favoritePlaylists) ? row.favoritePlaylists : []),
    ...(Array.isArray(row.playlists) ? row.playlists : []),
  ];
  for (const pl of savedPlaylists) {
    if (!pl || typeof pl !== 'object') continue;
    const obj = pl as { name?: string; title?: string; tracks?: unknown[] };
    const plName = normalizeLabel(String(obj.name || obj.title || ''));
    if (plName) {
      const b = getOrCreateBucket(collectionMap, plName);
      b.score += 1.2;
      b.evidenceCount += 1;
    }
  }

  // Gentle seed from explicit user genre preferences (cold-start bridge)
  const prefGenres = Array.isArray(row.preferences?.genres) ? row.preferences!.genres! : [];
  for (const g of prefGenres) {
    const clean = normalizeLabel(String(g));
    if (!clean) continue;
    const b = getOrCreateBucket(styleMap, clean);
    b.score += 0.9;
    if (b.evidenceCount === 0) b.evidenceCount = 1;
  }

  const topStyles = finalizeBuckets(styleMap, 12, 'سبک');
  const topArtists = finalizeBuckets(artistMap, 12, 'مداح/هنرمند');
  const preferredCategories = finalizeBuckets(categoryMap, 8, 'دسته');
  const preferredCollections = finalizeBuckets(collectionMap, 8, 'مجموعه');

  // Backward-compatible flat maps
  const genresFlat: Record<string, number> = {};
  for (const item of topStyles) genresFlat[item.label] = item.score;
  const artistsFlat: Record<string, number> = {};
  for (const item of topArtists) artistsFlat[item.label] = item.score;

  // Recent & emerging interests
  const recentInterests = [...topStyles, ...topArtists]
    .filter((x) => x.recentScore > 0)
    .sort((a, b) => b.recentScore - a.recentScore)
    .slice(0, 6)
    .map((x) => x.label);

  const emergingInterests = [...topStyles, ...topArtists]
    .filter((x) => x.trend === 'rising' && x.recentScore >= 1.2)
    .sort((a, b) => (b.recentScore - b.olderScore) - (a.recentScore - a.olderScore))
    .slice(0, 5)
    .map((x) => x.label);

  // Confidence: combines history count, total seconds, and explicit favorites
  const historySignal = Math.min(1, history.length / 20);
  const durationConfidence = Math.min(1, totalListenSeconds / 3600);
  const favSignal = Math.min(1, favorites.length / 10);
  const confidence = Math.round(Math.min(1, historySignal * 0.45 + durationConfidence * 0.4 + favSignal * 0.15) * 100) / 100;
  const repeatRatio = history.length > 0 ? Math.round((repeatTracks / history.length) * 100) / 100 : 0;

  const explanations: string[] = [];
  if (topStyles[0]) explanations.push(topStyles[0].explanation);
  if (topArtists[0]) explanations.push(topArtists[0].explanation);
  if (emergingInterests.length > 0) {
    explanations.push(`علایق نوظهور در ${EMERGING_WINDOW_DAYS} روز اخیر: ${emergingInterests.slice(0, 3).join('، ')}.`);
  }

  return {
    updatedAt: now,
    lastCalculatedAt: now,
    calculationVersion: PROFILE_CALCULATION_VERSION,
    historyCount: history.length,
    genres: genresFlat,
    artists: artistsFlat,
    topStyles,
    topArtists,
    preferredCategories,
    preferredCollections,
    recentInterests,
    emergingInterests,
    confidence,
    evidenceCount,
    totalListenSeconds: Math.round(totalListenSeconds),
    totalCompleted,
    totalSkips,
    repeatRatio,
    explanations,
  };
}

/** Single-flight & background recalculation queue (never blocks request handlers). */
const inflightProfileUsers = new Set<string>();
let bulkRecalcRunning = false;
let lastBulkRecalcAt: number | null = null;
let lastBulkRecalcSummary: { usersProcessed: number; durationMs: number; errors: number } | null = null;

export function getRecalcStatus() {
  return {
    bulkRecalcRunning,
    lastBulkRecalcAt,
    lastBulkRecalcSummary,
    pendingUsers: inflightProfileUsers.size,
  };
}

export function scheduleUserProfileRecalculation(
  store: MontiboxDataStore,
  username: string,
  getMusicIndex: () => TrackMeta[],
): void {
  const key = username.trim();
  if (!key || inflightProfileUsers.has(key)) return;
  inflightProfileUsers.add(key);
  setImmediate(async () => {
    try {
      const row = await store.getUserRow(key);
      if (!row) return;
      const profile = calculateInterestProfile(row, getMusicIndex());
      row.tasteProfile = profile;
      await store.saveUserRow(row);
    } catch (err) {
      console.error(`[Intelligence] Profile recalc failed for ${key}:`, err);
    } finally {
      inflightProfileUsers.delete(key);
    }
  });
}

export async function runBulkInterestRecalculation(
  store: MontiboxDataStore,
  getMusicIndex: () => TrackMeta[],
  targetUsername?: string,
): Promise<{ usersProcessed: number; durationMs: number; errors: number; skipped?: boolean }> {
  if (targetUsername) {
    const start = Date.now();
    const row = await store.getUserRow(targetUsername);
    if (!row) return { usersProcessed: 0, durationMs: Date.now() - start, errors: 0 };
    row.tasteProfile = calculateInterestProfile(row, getMusicIndex());
    await store.saveUserRow(row);
    return { usersProcessed: 1, durationMs: Date.now() - start, errors: 0 };
  }

  if (bulkRecalcRunning) {
    return { usersProcessed: 0, durationMs: 0, errors: 0, skipped: true };
  }
  bulkRecalcRunning = true;
  const start = Date.now();
  let usersProcessed = 0;
  let errors = 0;
  try {
    const usernames = await store.listUsernames();
    const index = getMusicIndex();
    for (let i = 0; i < usernames.length; i += 1) {
      try {
        const row = await store.getUserRow(usernames[i]);
        if (!row) continue;
        row.tasteProfile = calculateInterestProfile(row, index);
        await store.saveUserRow(row);
        usersProcessed += 1;
      } catch {
        errors += 1;
      }
      // Yield event loop every 10 users so API requests stay responsive
      if (i % 10 === 9) await new Promise<void>((r) => setImmediate(r));
    }
    const summary = { usersProcessed, durationMs: Date.now() - start, errors };
    lastBulkRecalcAt = Date.now();
    lastBulkRecalcSummary = summary;
    return summary;
  } finally {
    bulkRecalcRunning = false;
  }
}

export function getOrComputeProfile(row: UserRow, musicIndex: TrackMeta[]): InterestProfileV2 {
  const existing = row.tasteProfile as Partial<InterestProfileV2> | null | undefined;
  const currentHistoryCount = Array.isArray(row.listeningHistory)
    ? row.listeningHistory.filter((e) => Boolean(e && typeof e === 'object' && (e as EnhancedHistoryEntry).songId)).length
    : 0;
  if (
    existing &&
    existing.calculationVersion === PROFILE_CALCULATION_VERSION &&
    existing.historyCount === currentHistoryCount &&
    Array.isArray(existing.topStyles) &&
    Array.isArray(existing.topArtists)
  ) {
    return existing as InterestProfileV2;
  }
  return calculateInterestProfile(row, musicIndex);
}

/**
 * Evaluate whether a user matches an audience segment using ONLY behavioral music interests.
 * Never infers sensitive personal attributes.
 */
export function evaluateUserSegmentMatch(
  row: UserRow,
  criteria: AudienceSegmentCriteria,
  musicIndex: TrackMeta[],
  userPlatforms?: Set<PushPlatform>,
): { matched: boolean; reasons: string[]; excludedBy?: string } {
  const profile = getOrComputeProfile(row, musicIndex);
  const reasons: string[] = [];

  // Notification opt-out check for non-essential categories
  const prefs = (row as UserRow & { notificationPreferences?: Record<string, unknown> }).notificationPreferences;
  if (prefs && criteria.category && criteria.category !== 'system') {
    if (criteria.category === 'marketing' && prefs.marketingEnabled === false) {
      return { matched: false, reasons: [], excludedBy: 'marketing_opt_out' };
    }
    if (criteria.category === 'recommendation' && prefs.recommendationsEnabled === false) {
      return { matched: false, reasons: [], excludedBy: 'recommendations_opt_out' };
    }
    if (criteria.category === 'release' && prefs.releasesEnabled === false) {
      return { matched: false, reasons: [], excludedBy: 'releases_opt_out' };
    }
    if (criteria.category === 'telpat' && prefs.telpatEnabled === false) {
      return { matched: false, reasons: [], excludedBy: 'telpat_opt_out' };
    }
  }

  if (criteria.platforms && criteria.platforms.length > 0 && userPlatforms) {
    const hasPlatform = criteria.platforms.some((p) => userPlatforms.has(p));
    if (!hasPlatform) return { matched: false, reasons: [], excludedBy: 'platform_mismatch' };
    reasons.push(`پلتفرم مطابق (${criteria.platforms.join(', ')})`);
  }

  if (typeof criteria.minConfidence === 'number' && profile.confidence < criteria.minConfidence) {
    return { matched: false, reasons: [], excludedBy: 'low_confidence' };
  }
  if (typeof criteria.minHistoryCount === 'number' && profile.historyCount < criteria.minHistoryCount) {
    return { matched: false, reasons: [], excludedBy: 'insufficient_history' };
  }
  if (typeof criteria.minListenSeconds === 'number' && profile.totalListenSeconds < criteria.minListenSeconds) {
    return { matched: false, reasons: [], excludedBy: 'low_listen_time' };
  }
  if (typeof criteria.activeWithinDays === 'number' && criteria.activeWithinDays > 0) {
    const cutoff = Date.now() - criteria.activeWithinDays * DAY_MS;
    const ext = row as UserRow & { lastListeningEventAt?: number };
    let lastAt = ext.lastListeningEventAt || 0;
    if (!lastAt && Array.isArray(row.listeningHistory)) {
      for (const e of row.listeningHistory as EnhancedHistoryEntry[]) {
        if (e?.lastPlayedAt && e.lastPlayedAt > lastAt) lastAt = e.lastPlayedAt;
      }
    }
    if (lastAt < cutoff) return { matched: false, reasons: [], excludedBy: 'inactive' };
    reasons.push(`فعال در ${criteria.activeWithinDays} روز گذشته`);
  }

  const styleSet = new Set(profile.topStyles.map((s) => s.label.toLowerCase()));
  const artistSet = new Set(profile.topArtists.map((a) => a.label.toLowerCase()));
  const colSet = new Set(profile.preferredCollections.map((c) => c.label.toLowerCase()));

  if (criteria.excludeStyles?.some((s) => styleSet.has(s.trim().toLowerCase()))) {
    return { matched: false, reasons: [], excludedBy: 'excluded_style' };
  }
  if (criteria.excludeArtists?.some((a) => artistSet.has(a.trim().toLowerCase()))) {
    return { matched: false, reasons: [], excludedBy: 'excluded_artist' };
  }

  if (criteria.includeStyles && criteria.includeStyles.length > 0) {
    const hit = criteria.includeStyles.filter((s) => styleSet.has(s.trim().toLowerCase()));
    if (hit.length === 0) return { matched: false, reasons: [], excludedBy: 'style_not_matched' };
    reasons.push(`علاقه به سبک: ${hit.join('، ')}`);
  }
  if (criteria.includeArtists && criteria.includeArtists.length > 0) {
    const hit = criteria.includeArtists.filter((a) => artistSet.has(a.trim().toLowerCase()));
    if (hit.length === 0) return { matched: false, reasons: [], excludedBy: 'artist_not_matched' };
    reasons.push(`علاقه به مداح/هنرمند: ${hit.join('، ')}`);
  }
  if (criteria.includeCollections && criteria.includeCollections.length > 0) {
    const hit = criteria.includeCollections.filter((c) => colSet.has(c.trim().toLowerCase()));
    if (hit.length === 0) return { matched: false, reasons: [], excludedBy: 'collection_not_matched' };
    reasons.push(`علاقه به مجموعه: ${hit.join('، ')}`);
  }

  if (reasons.length === 0) reasons.push('همه کاربران واجد شرایط');
  return { matched: true, reasons };
}

export async function previewAudienceSegment(
  store: MontiboxDataStore,
  criteria: AudienceSegmentCriteria,
  musicIndex: TrackMeta[],
  options?: { sampleLimit?: number; devicePlatformsByUser?: Map<string, Set<PushPlatform>> },
): Promise<{
  estimatedCount: number;
  totalUsersScanned: number;
  excludedBreakdown: Record<string, number>;
  sampleUsers: Array<{ username: string; confidence: number; topStyles: string[]; reasons: string[] }>;
}> {
  const sampleLimit = Math.max(1, Math.min(50, options?.sampleLimit ?? 15));
  const usernames = await store.listUsernames();
  let estimatedCount = 0;
  const excludedBreakdown: Record<string, number> = {};
  const sampleUsers: Array<{ username: string; confidence: number; topStyles: string[]; reasons: string[] }> = [];

  for (const username of usernames) {
    const row = await store.getUserRow(username);
    if (!row) continue;
    const platforms = options?.devicePlatformsByUser?.get(username);
    const evalRes = evaluateUserSegmentMatch(row, criteria, musicIndex, platforms);
    if (evalRes.matched) {
      estimatedCount += 1;
      if (sampleUsers.length < sampleLimit) {
        const profile = getOrComputeProfile(row, musicIndex);
        sampleUsers.push({
          username,
          confidence: profile.confidence,
          topStyles: profile.topStyles.slice(0, 3).map((s) => s.label),
          reasons: evalRes.reasons,
        });
      }
    } else if (evalRes.excludedBy) {
      excludedBreakdown[evalRes.excludedBy] = (excludedBreakdown[evalRes.excludedBy] || 0) + 1;
    }
  }
  return {
    estimatedCount,
    totalUsersScanned: usernames.length,
    excludedBreakdown,
    sampleUsers,
  };
}

/** Deterministic PRNG for stable daily playlists. */
function seededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

function hashSeed(input: string): number {
  const h = crypto.createHash('sha256').update(input).digest();
  return h.readUInt32BE(0);
}

function shuffleWithRng<T>(arr: T[], rng: () => number): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Diversify candidate tracks so one artist does not dominate the playlist.
 */
export function applyArtistDiversityCap<T extends { artist?: string; path: string }>(
  items: T[],
  limit: number,
  maxPerArtist = 2,
): T[] {
  const result: T[] = [];
  const seenPaths = new Set<string>();
  const artistCounts = new Map<string, number>();
  const overflow: T[] = [];

  for (const item of items) {
    const pk = normalizeCatalogKey(item.path).toLowerCase();
    if (seenPaths.has(pk)) continue;
    const artistKey = normalizeLabel(item.artist || 'unknown').toLowerCase();
    const count = artistCounts.get(artistKey) || 0;
    if (count < maxPerArtist) {
      result.push(item);
      seenPaths.add(pk);
      artistCounts.set(artistKey, count + 1);
      if (result.length >= limit) return result;
    } else {
      overflow.push(item);
    }
  }

  // Gently backfill if catalog pool is too small to fill strictly under cap
  for (const item of overflow) {
    if (result.length >= limit) break;
    const pk = normalizeCatalogKey(item.path).toLowerCase();
    if (seenPaths.has(pk)) continue;
    result.push(item);
    seenPaths.add(pk);
  }
  return result;
}

export type PersonalizedRecommendationsResult = {
  profile: InterestProfileV2;
  dailyTracks: TrackMeta[];
  mode: 'history' | 'preferences' | 'cold_start';
  diversityApplied: boolean;
  maxPerArtist: number;
  explanations: string[];
  sections: {
    dailyNawa: Array<{ track: TrackMeta; reason: string; score: number }>;
    preferredArtists: Array<{ artist: string; score: number; explanation: string; tracks: TrackMeta[] }>;
    recommendedCollections: Array<{ name: string; score: number; trackCount: number; tracks: TrackMeta[] }>;
    similarContent: Array<{ track: TrackMeta; reason: string }>;
    newRelevantContent: Array<{ track: TrackMeta; reason: string }>;
  };
};

export function buildPersonalizedRecommendations(params: {
  row: UserRow;
  username: string;
  dayKey: string;
  musicIndex: TrackMeta[];
  preferredGenres: string[];
  targetSize?: number;
  maxPerArtist?: number;
}): PersonalizedRecommendationsResult {
  const { row, username, dayKey, musicIndex, preferredGenres } = params;
  const targetSize = params.targetSize ?? 20;
  const maxPerArtist = params.maxPerArtist ?? 2;
  const rng = seededRng(hashSeed(`foryou:v2:${dayKey}:${username}`));
  const availableTracks = musicIndex.filter((t) => t && t.path);
  const profile = getOrComputeProfile(row, availableTracks);

  const history = (Array.isArray(row.listeningHistory) ? row.listeningHistory : [])
    .filter((e): e is EnhancedHistoryEntry => Boolean(e && typeof e === 'object' && (e as EnhancedHistoryEntry).songId));
  const heardMap = new Map<string, EnhancedHistoryEntry>();
  for (const e of history) {
    heardMap.set(normalizeCatalogKey(e.songId).toLowerCase(), e);
  }

  const styleScoreMap = new Map<string, number>(
    profile.topStyles.map((s) => [s.label.toLowerCase(), s.score]),
  );
  const artistScoreMap = new Map<string, number>(
    profile.topArtists.map((a) => [a.label.toLowerCase(), a.score]),
  );
  const prefGenreSet = new Set(preferredGenres.map((g) => g.trim().toLowerCase()));

  const scoreTrack = (t: TrackMeta): { score: number; reason: string } => {
    let score = 0;
    const reasons: string[] = [];
    const artistKey = normalizeLabel(t.artist || '').toLowerCase();
    if (artistKey && artistScoreMap.has(artistKey)) {
      score += (artistScoreMap.get(artistKey) || 0) * 2.6;
      reasons.push(`از ${t.artist}`);
    }
    const genres = Array.isArray(t.genres) ? t.genres : [];
    for (const g of genres) {
      const gk = normalizeLabel(String(g)).toLowerCase();
      if (styleScoreMap.has(gk)) {
        score += (styleScoreMap.get(gk) || 0) * 2.0;
        if (reasons.length < 2) reasons.push(`سبک ${g}`);
      } else if (prefGenreSet.has(gk)) {
        score += 2.2;
        if (reasons.length < 2) reasons.push(`سبک انتخابی ${g}`);
      }
    }
    if (t.category) {
      const ck = normalizeLabel(String(t.category)).toLowerCase();
      if (styleScoreMap.has(ck)) score += (styleScoreMap.get(ck) || 0) * 1.4;
      else if (prefGenreSet.has(ck)) score += 1.5;
    }

    const heard = heardMap.get(normalizeCatalogKey(t.path).toLowerCase());
    if (heard) {
      // Allow repeat-loved tracks gently, penalize recently skipped tracks heavily
      if ((heard.skipCount || 0) > (heard.completedCount || 0) && (heard.skipCount || 0) >= 2) {
        score *= 0.25;
      } else if ((heard.playCount || 0) >= 2 && (heard.completedCount || 0) >= 1) {
        score *= 0.72; // gentle rediscovery
      } else {
        score *= 0.35; // prefer fresh unheard discovery
      }
    } else if (score > 0) {
      score *= 1.15; // freshness bonus
      reasons.push('پیشنهاد تازه');
    }

    // Slight deterministic daily jitter for lively rotation
    score *= 0.92 + rng() * 0.16;
    return {
      score: Math.round(score * 100) / 100,
      reason: reasons.length > 0 ? reasons.join(' · ') : 'کشف جدید از آرشیو خیمه',
    };
  };

  let mode: 'history' | 'preferences' | 'cold_start' = 'cold_start';
  if (history.length >= 1) mode = 'history';
  else if (preferredGenres.length > 0) mode = 'preferences';

  const scoredAll = availableTracks
    .map((track) => ({ track, ...scoreTrack(track) }))
    .sort((a, b) => b.score - a.score);

  let selectedPool: Array<{ track: TrackMeta; score: number; reason: string }>;
  if (mode === 'cold_start') {
    const popular = [...availableTracks]
      .sort((a, b) => Number(b.playCount || 0) - Number(a.playCount || 0));
    const mixed = shuffleWithRng(popular.slice(0, Math.max(targetSize * 3, 40)), rng);
    selectedPool = mixed.map((track) => ({
      track,
      score: Number(track.playCount || 0),
      reason: 'محبوب‌ترین آثار برای شروع',
    }));
  } else {
    const positive = scoredAll.filter((s) => s.score > 0.1);
    const base = positive.length > 0 ? positive.slice(0, targetSize * 4) : scoredAll.slice(0, targetSize * 3);
    selectedPool = base;
  }

  const diverseTracks = applyArtistDiversityCap(
    selectedPool.map((s) => s.track),
    targetSize,
    maxPerArtist,
  );
  const selectedScoreMap = new Map(selectedPool.map((s) => [normalizeCatalogKey(s.track.path).toLowerCase(), s]));
  const dailyNawa = diverseTracks.map((track) => {
    const hit = selectedScoreMap.get(normalizeCatalogKey(track.path).toLowerCase());
    return { track, score: hit?.score ?? 0, reason: hit?.reason ?? 'گلچین روزانه' };
  });

  // Preferred artists showcase
  const preferredArtists = profile.topArtists.slice(0, 4).map((artistItem) => {
    const key = artistItem.label.toLowerCase();
    const tracks = availableTracks
      .filter((t) => normalizeLabel(t.artist || '').toLowerCase() === key)
      .slice(0, 5);
    return {
      artist: artistItem.label,
      score: artistItem.normalizedScore,
      explanation: artistItem.explanation,
      tracks,
    };
  }).filter((a) => a.tracks.length > 0);

  // Recommended collections (grouped by album metadata)
  const albumGroups = new Map<string, TrackMeta[]>();
  for (const t of availableTracks) {
    const album = normalizeLabel(String(t.album || ''));
    if (!album) continue;
    const list = albumGroups.get(album) || [];
    list.push(t);
    albumGroups.set(album, list);
  }
  const preferredColScores = new Map(profile.preferredCollections.map((c) => [c.label.toLowerCase(), c.score]));
  const recommendedCollections = [...albumGroups.entries()]
    .filter(([, list]) => list.length >= 2)
    .map(([name, list]) => {
      const baseScore = preferredColScores.get(name.toLowerCase()) || 0;
      const trackBoost = list.reduce((sum, t) => sum + (artistScoreMap.get(normalizeLabel(t.artist || '').toLowerCase()) || 0) * 0.25, 0);
      return { name, score: Math.round((baseScore + trackBoost) * 100) / 100, trackCount: list.length, tracks: list.slice(0, 6) };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  // Similar content: unheard tracks matching top style
  const topStyleLower = profile.topStyles[0]?.label.toLowerCase();
  const similarContent = topStyleLower
    ? availableTracks
        .filter((t) => {
          const pk = normalizeCatalogKey(t.path).toLowerCase();
          if (heardMap.has(pk)) return false;
          const gs = (Array.isArray(t.genres) ? t.genres : []).map((g) => normalizeLabel(String(g)).toLowerCase());
          return gs.includes(topStyleLower) || normalizeLabel(String(t.category || '')).toLowerCase() === topStyleLower;
        })
        .slice(0, 6)
        .map((track) => ({ track, reason: `مشابه علاقه شما به سبک ${profile.topStyles[0].label}` }))
    : [];

  // New relevant content: newest mtime/addedAt tracks with positive affinity
  const newRelevantContent = [...scoredAll]
    .filter((s) => s.score > 0 || mode === 'cold_start')
    .sort((a, b) => Number(b.track.addedAt || b.track.mtimeMs || 0) - Number(a.track.addedAt || a.track.mtimeMs || 0))
    .slice(0, 6)
    .map((s) => ({ track: s.track, reason: 'اثر جدید متناسب با سلیقه شما' }));

  const explanations: string[] = [];
  if (mode === 'history') {
    if (profile.topArtists[0]) explanations.push(`محبوب‌ترین مداح شما: ${profile.topArtists[0].label}`);
    if (profile.topStyles[0]) explanations.push(`سبک غالب: ${profile.topStyles[0].label}`);
    explanations.push(`اعتماد مدل سلیقه: ${Math.round(profile.confidence * 100)}٪`);
  } else if (mode === 'preferences') {
    explanations.push(`بر اساس سبک‌های انتخابی شما: ${preferredGenres.join('، ')}`);
  } else {
    explanations.push('پیشنهادهای محبوب برای شروع (حالت شروع سرد)');
  }

  return {
    profile,
    dailyTracks: diverseTracks,
    mode,
    diversityApplied: true,
    maxPerArtist,
    explanations,
    sections: {
      dailyNawa,
      preferredArtists,
      recommendedCollections,
      similarContent,
      newRelevantContent,
    },
  };
}

let metricsChain: Promise<unknown> = Promise.resolve();
function serialMetrics<T>(fn: () => Promise<T>): Promise<T> {
  const run = metricsChain.then(fn, fn);
  metricsChain = run.then(() => undefined, () => undefined);
  return run;
}

export async function recordRecommendationEngagement(
  store: MontiboxDataStore,
  event: RecommendationEngagementEvent,
): Promise<void> {
  const validActions = new Set(['impression', 'play', 'complete', 'skip', 'dismiss']);
  if (!validActions.has(event.action)) return;
  const day = new Date(event.timestamp || Date.now()).toISOString().split('T')[0];
  const section = String(event.section || 'dailyNawa').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'dailyNawa';

  await serialMetrics(async () => {
    const existing = await store.loadAppDocument<RecommendationMetricsDoc>(REC_METRICS_DOC_ID);
    const doc: RecommendationMetricsDoc = existing && existing.totals
      ? existing
      : {
          totals: { impression: 0, play: 0, complete: 0, skip: 0, dismiss: 0 },
          bySection: {},
          byDay: {},
          updatedAt: Date.now(),
        };
    doc.totals[event.action] = (doc.totals[event.action] || 0) + 1;
    if (!doc.bySection[section]) doc.bySection[section] = {};
    doc.bySection[section][event.action] = (doc.bySection[section][event.action] || 0) + 1;
    if (!doc.byDay[day]) doc.byDay[day] = {};
    doc.byDay[day][event.action] = (doc.byDay[day][event.action] || 0) + 1;
    // Keep last 90 days
    const keys = Object.keys(doc.byDay).sort();
    while (keys.length > 90) {
      const oldest = keys.shift();
      if (oldest) delete doc.byDay[oldest];
    }
    doc.updatedAt = Date.now();
    await store.saveAppDocument(REC_METRICS_DOC_ID, doc);
  });
}

export async function getRecommendationMetricsSummary(store: MontiboxDataStore): Promise<{
  totals: RecommendationMetricsDoc['totals'];
  clickThroughRatePct: number;
  completionRatePct: number;
  skipRatePct: number;
  bySection: Record<string, Record<string, number>>;
  daily: Array<{ date: string; impression: number; play: number; complete: number; skip: number; dismiss: number }>;
  updatedAt: number | null;
}> {
  const existing = await store.loadAppDocument<RecommendationMetricsDoc>(REC_METRICS_DOC_ID);
  const totals = existing?.totals || { impression: 0, play: 0, complete: 0, skip: 0, dismiss: 0 };
  const clickThroughRatePct = totals.impression > 0 ? Math.round((totals.play / totals.impression) * 1000) / 10 : 0;
  const completionRatePct = totals.play > 0 ? Math.round((totals.complete / totals.play) * 1000) / 10 : 0;
  const skipRatePct = totals.play > 0 ? Math.round((totals.skip / totals.play) * 1000) / 10 : 0;
  const daily = Object.entries(existing?.byDay || {})
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-30)
    .map(([date, m]) => ({
      date,
      impression: m.impression || 0,
      play: m.play || 0,
      complete: m.complete || 0,
      skip: m.skip || 0,
      dismiss: m.dismiss || 0,
    }));
  return {
    totals,
    clickThroughRatePct,
    completionRatePct,
    skipRatePct,
    bySection: existing?.bySection || {},
    daily,
    updatedAt: existing?.updatedAt || null,
  };
}
