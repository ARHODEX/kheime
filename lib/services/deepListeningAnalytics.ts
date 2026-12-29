import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { loadAllUserRowsCached } from './analyticsCache';

export interface RetentionBuckets {
  b0: number;
  b25: number;
  b50: number;
  b75: number;
  b100: number;
}

export interface TrackDeepStat {
  songId: string;
  artist?: string;
  plays: number;
  completions: number;
  skips: number;
  totalSeconds: number;
  durationSec: number;
  retention: RetentionBuckets;
  hourlyPlays: number[];
  devices: { mobile: number; desktop: number; pwa: number };
  dataSaverPlays: number;
  daily: Record<string, { plays: number; seconds: number; completions: number }>;
  updatedAt: number;
}

interface DeepListeningDoc {
  version: 1;
  updatedAt: number;
  tracks: Record<string, TrackDeepStat>;
}

const DOC_ID = 'deep_listening_stats_v1';
const FLUSH_INTERVAL_MS = 20_000;
const MAX_DAILY_DAYS = 95;
const MAX_TRACKS = 4000;

let cachedDoc: DeepListeningDoc | null = null;
let loadedAt = 0;
let dirty = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let loadingPromise: Promise<DeepListeningDoc> | null = null;

function todayKey(ts = Date.now()): string {
  const d = new Date(ts);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function emptyTrackStat(songId: string, artist?: string): TrackDeepStat {
  return {
    songId,
    ...(artist ? { artist } : {}),
    plays: 0,
    completions: 0,
    skips: 0,
    totalSeconds: 0,
    durationSec: 0,
    retention: { b0: 0, b25: 0, b50: 0, b75: 0, b100: 0 },
    hourlyPlays: Array(24).fill(0),
    devices: { mobile: 0, desktop: 0, pwa: 0 },
    dataSaverPlays: 0,
    daily: {},
    updatedAt: Date.now(),
  };
}

async function ensureDocLoaded(store: MontiboxDataStore): Promise<DeepListeningDoc> {
  if (cachedDoc && Date.now() - loadedAt < 60_000) return cachedDoc;
  if (loadingPromise) return loadingPromise;
  loadingPromise = (async () => {
    const raw = await store.loadAppDocument<DeepListeningDoc | null>(DOC_ID).catch(() => null);
    if (raw && raw.version === 1 && raw.tracks && typeof raw.tracks === 'object') {
      cachedDoc = raw;
    } else {
      cachedDoc = { version: 1, updatedAt: Date.now(), tracks: {} };
    }
    loadedAt = Date.now();
    loadingPromise = null;
    return cachedDoc;
  })();
  return loadingPromise;
}

function scheduleFlush(store: MontiboxDataStore): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushDeepListeningStats(store);
  }, FLUSH_INTERVAL_MS);
  if (typeof flushTimer === 'object' && flushTimer && 'unref' in flushTimer) {
    flushTimer.unref();
  }
}

export async function flushDeepListeningStats(store: MontiboxDataStore): Promise<void> {
  if (!dirty || !cachedDoc) return;
  dirty = false;
  const cutoff = new Date(Date.now() - MAX_DAILY_DAYS * 86_400_000);
  const cutoffKey = todayKey(cutoff.getTime());

  const keys = Object.keys(cachedDoc.tracks);
  if (keys.length > MAX_TRACKS) {
    keys
      .sort((a, b) => (cachedDoc!.tracks[b]?.updatedAt || 0) - (cachedDoc!.tracks[a]?.updatedAt || 0))
      .slice(MAX_TRACKS)
      .forEach((k) => delete cachedDoc!.tracks[k]);
  }
  for (const stat of Object.values(cachedDoc.tracks)) {
    for (const day of Object.keys(stat.daily)) {
      if (day < cutoffKey) delete stat.daily[day];
    }
  }
  cachedDoc.updatedAt = Date.now();
  await store.saveAppDocument(DOC_ID, cachedDoc).catch(() => {
    dirty = true;
  });
}

export async function recordDeepListenEvent(
  store: MontiboxDataStore,
  event: {
    songId: string;
    artist?: string;
    eventType: 'play' | 'heartbeat' | 'complete' | 'skip';
    deltaSeconds?: number;
    positionSec?: number;
    durationSec?: number;
    device?: 'mobile' | 'desktop' | 'pwa';
    dataSaver?: boolean;
    timestamp?: number;
  },
): Promise<void> {
  const songId = String(event.songId || '').trim().slice(0, 260);
  if (!songId) return;
  const doc = await ensureDocLoaded(store);
  const stat = doc.tracks[songId] || emptyTrackStat(songId, event.artist);
  if (!doc.tracks[songId]) doc.tracks[songId] = stat;
  if (event.artist && !stat.artist) stat.artist = String(event.artist).trim().slice(0, 120);
  if (event.durationSec && Number.isFinite(event.durationSec) && event.durationSec > 0) {
    stat.durationSec = Math.round(event.durationSec);
  }

  const ts = event.timestamp || Date.now();
  const day = todayKey(ts);
  const dayBucket = stat.daily[day] || { plays: 0, seconds: 0, completions: 0 };
  stat.daily[day] = dayBucket;

  // Tehran local hour approximation (UTC+3:30)
  const tehranHour = new Date(ts + 3.5 * 3600 * 1000).getUTCHours();

  if (event.eventType === 'play') {
    stat.plays += 1;
    dayBucket.plays += 1;
    stat.retention.b0 += 1;
    stat.hourlyPlays[tehranHour] = (stat.hourlyPlays[tehranHour] || 0) + 1;
    const dev = event.device === 'pwa' ? 'pwa' : event.device === 'desktop' ? 'desktop' : 'mobile';
    stat.devices[dev] = (stat.devices[dev] || 0) + 1;
    if (event.dataSaver) stat.dataSaverPlays += 1;
  } else if (event.eventType === 'complete') {
    stat.completions += 1;
    dayBucket.completions += 1;
    stat.retention.b100 += 1;
    stat.retention.b75 = Math.max(stat.retention.b75, stat.retention.b100);
    stat.retention.b50 = Math.max(stat.retention.b50, stat.retention.b75);
    stat.retention.b25 = Math.max(stat.retention.b25, stat.retention.b50);
  } else if (event.eventType === 'skip') {
    stat.skips += 1;
  }

  const delta = Number(event.deltaSeconds);
  if (Number.isFinite(delta) && delta > 0 && delta <= 600) {
    stat.totalSeconds += Math.round(delta);
    dayBucket.seconds += Math.round(delta);
  }

  if (
    event.positionSec != null &&
    event.durationSec &&
    event.durationSec >= 15 &&
    Number.isFinite(event.positionSec)
  ) {
    const pct = Math.min(1, Math.max(0, event.positionSec / event.durationSec));
    if (pct >= 0.25 && event.eventType !== 'play') stat.retention.b25 = Math.max(stat.retention.b25, Math.min(stat.plays || 1, stat.retention.b25 + 1));
    if (pct >= 0.5 && event.eventType !== 'play') stat.retention.b50 = Math.max(stat.retention.b50, Math.min(stat.plays || 1, stat.retention.b50 + 1));
    if (pct >= 0.75 && event.eventType !== 'play') stat.retention.b75 = Math.max(stat.retention.b75, Math.min(stat.plays || 1, stat.retention.b75 + 1));
  }

  stat.updatedAt = ts;
  dirty = true;
  scheduleFlush(store);
}

export interface IndexTrackLike {
  path?: string;
  trackId?: string;
  title?: string;
  name?: string;
  artist?: string;
  artists?: string[];
  duration?: number;
  playCount?: number;
  hasCover?: boolean;
}

export interface DeepAnalyticsPayload {
  days: number;
  totals: {
    plays: number;
    completions: number;
    skips: number;
    listenMinutes: number;
    completionRate: number;
    avgListenSec: number;
  };
  retentionCurve: Array<{ bucket: string; pct: number; count: number }>;
  dailySeries: Array<{ day: string; label: string; plays: number; minutes: number; completions: number }>;
  hourlyPlays: Array<{ hour: string; plays: number }>;
  devices: { mobile: number; desktop: number; pwa: number; dataSaverPlays: number };
  topTracks: Array<{
    path: string;
    trackId?: string;
    title: string;
    artist: string;
    plays: number;
    completions: number;
    skips: number;
    listenMinutes: number;
    completionRate: number;
    hasCover: boolean;
  }>;
  dropoffAlerts: Array<{
    path: string;
    title: string;
    artist: string;
    plays: number;
    completionRate: number;
    skipRate: number;
  }>;
  artists?: Array<{
    artist: string;
    tracksCount: number;
    plays: number;
    listenMinutes: number;
    completionRate: number;
  }>;
}

function buildDailyLabels(days: number): Array<{ key: string; label: string }> {
  const out: Array<{ key: string; label: string }> = [];
  const now = Date.now();
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(now - i * 86_400_000);
    const key = todayKey(d.getTime());
    const label = `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
    out.push({ key, label });
  }
  return out;
}

function aggregateStats(
  days: number,
  targetTracks: IndexTrackLike[],
  doc: DeepListeningDoc,
  historyBoostByPath: Map<string, { plays: number; seconds: number; completions: number; skips: number }>,
  includeArtists: boolean,
): DeepAnalyticsPayload {
  const safeDays = Math.min(90, Math.max(7, Math.round(days) || 30));
  const dayKeys = buildDailyLabels(safeDays);
  const allowedDays = new Set(dayKeys.map((d) => d.key));

  const dailyTotals = new Map<string, { plays: number; seconds: number; completions: number }>();
  for (const d of dayKeys) dailyTotals.set(d.key, { plays: 0, seconds: 0, completions: 0 });

  const hourly = Array(24).fill(0) as number[];
  const devices = { mobile: 0, desktop: 0, pwa: 0, dataSaverPlays: 0 };
  const retentionRaw: RetentionBuckets = { b0: 0, b25: 0, b50: 0, b75: 0, b100: 0 };

  let totalPlays = 0;
  let totalCompletions = 0;
  let totalSkips = 0;
  let totalSeconds = 0;

  const trackRows: DeepAnalyticsPayload['topTracks'] = [];
  const dropoffAlerts: DeepAnalyticsPayload['dropoffAlerts'] = [];
  const artistMap = new Map<string, { tracksCount: number; plays: number; seconds: number; completions: number }>();

  for (const t of targetTracks) {
    const p = String(t.path || '').trim();
    if (!p) continue;
    const stat = doc.tracks[p] || (t.trackId ? doc.tracks[t.trackId] : undefined);
    const hist = historyBoostByPath.get(p);

    let tPlays = 0;
    let tComp = 0;
    let tSec = 0;
    if (stat) {
      for (const [dayKey, vals] of Object.entries(stat.daily)) {
        if (!allowedDays.has(dayKey)) continue;
        const agg = dailyTotals.get(dayKey);
        if (agg) {
          agg.plays += vals.plays;
          agg.seconds += vals.seconds;
          agg.completions += vals.completions;
        }
        tPlays += vals.plays;
        tComp += vals.completions;
        tSec += vals.seconds;
      }
      stat.hourlyPlays.forEach((v, i) => {
        hourly[i] = (hourly[i] || 0) + (v || 0);
      });
      devices.mobile += stat.devices.mobile || 0;
      devices.desktop += stat.devices.desktop || 0;
      devices.pwa += stat.devices.pwa || 0;
      devices.dataSaverPlays += stat.dataSaverPlays || 0;
      retentionRaw.b0 += stat.retention.b0 || 0;
      retentionRaw.b25 += stat.retention.b25 || 0;
      retentionRaw.b50 += stat.retention.b50 || 0;
      retentionRaw.b75 += stat.retention.b75 || 0;
      retentionRaw.b100 += stat.retention.b100 || 0;
    }

    const basePlays = Math.max(tPlays, Number(hist?.plays || 0), Number(t.playCount || 0));
    const baseComp = Math.max(tComp, Number(hist?.completions || 0));
    const baseSkips = Math.max(stat?.skips || 0, Number(hist?.skips || 0));
    const baseSec = Math.max(tSec, Number(hist?.seconds || 0));

    if (basePlays === 0 && baseSec === 0) continue;

    totalPlays += basePlays;
    totalCompletions += baseComp;
    totalSkips += baseSkips;
    totalSeconds += baseSec;

    const compRate = basePlays > 0 ? Math.min(100, Math.round((baseComp / basePlays) * 100)) : 0;
    const skipRate = basePlays > 0 ? Math.min(100, Math.round((baseSkips / basePlays) * 100)) : 0;
    const title = String(t.title || t.name || 'نوا').replace(/\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i, '');
    const artist = String(t.artist || stat?.artist || 'مداح نامشخص').trim();

    trackRows.push({
      path: p,
      ...(t.trackId ? { trackId: t.trackId } : {}),
      title,
      artist,
      plays: basePlays,
      completions: baseComp,
      skips: baseSkips,
      listenMinutes: Math.round(baseSec / 60),
      completionRate: compRate,
      hasCover: Boolean(t.hasCover),
    });

    if (basePlays >= 5 && (compRate < 30 || skipRate >= 50)) {
      dropoffAlerts.push({ path: p, title, artist, plays: basePlays, completionRate: compRate, skipRate });
    }

    if (includeArtists) {
      const aCur = artistMap.get(artist) || { tracksCount: 0, plays: 0, seconds: 0, completions: 0 };
      aCur.tracksCount += 1;
      aCur.plays += basePlays;
      aCur.seconds += baseSec;
      aCur.completions += baseComp;
      artistMap.set(artist, aCur);
    }
  }

  // Normalize retention curve cleanly against real base plays
  const denom = Math.max(retentionRaw.b0, totalPlays, 1);
  let r0 = 100;
  let r25 = retentionRaw.b0 > 0 ? Math.round((Math.min(retentionRaw.b0, retentionRaw.b25) / retentionRaw.b0) * 100) : Math.min(90, Math.round((totalPlays - totalSkips * 0.6) / denom * 100));
  let r50 = retentionRaw.b0 > 0 ? Math.round((Math.min(retentionRaw.b25, retentionRaw.b50) / retentionRaw.b0) * 100) : Math.min(r25, Math.round(((totalCompletions * 1.45) / denom) * 100));
  let r75 = retentionRaw.b0 > 0 ? Math.round((Math.min(retentionRaw.b50, retentionRaw.b75) / retentionRaw.b0) * 100) : Math.min(r50, Math.round(((totalCompletions * 1.2) / denom) * 100));
  let r100 = Math.min(r75, totalPlays > 0 ? Math.round((totalCompletions / totalPlays) * 100) : 0);
  if (totalPlays === 0) {
    r0 = 0; r25 = 0; r50 = 0; r75 = 0; r100 = 0;
  }

  const retentionCurve = [
    { bucket: 'شروع', pct: r0, count: retentionRaw.b0 || totalPlays },
    { bucket: '۲۵٪', pct: Math.max(0, Math.min(100, r25)), count: retentionRaw.b25 },
    { bucket: '۵۰٪', pct: Math.max(0, Math.min(100, r50)), count: retentionRaw.b50 },
    { bucket: '۷۵٪', pct: Math.max(0, Math.min(100, r75)), count: retentionRaw.b75 },
    { bucket: 'پایان', pct: Math.max(0, Math.min(100, r100)), count: totalCompletions },
  ];

  const completionRate = totalPlays > 0 ? Math.min(100, Math.round((totalCompletions / totalPlays) * 100)) : 0;
  const avgListenSec = totalPlays > 0 ? Math.round(totalSeconds / totalPlays) : 0;

  return {
    days: safeDays,
    totals: {
      plays: totalPlays,
      completions: totalCompletions,
      skips: totalSkips,
      listenMinutes: Math.round(totalSeconds / 60),
      completionRate,
      avgListenSec,
    },
    retentionCurve,
    dailySeries: dayKeys.map((d) => {
      const agg = dailyTotals.get(d.key) || { plays: 0, seconds: 0, completions: 0 };
      return {
        day: d.key,
        label: d.label,
        plays: agg.plays,
        minutes: Math.round(agg.seconds / 60),
        completions: agg.completions,
      };
    }),
    hourlyPlays: hourly.map((plays, h) => ({ hour: `${String(h).padStart(2, '0')}:00`, plays })),
    devices,
    topTracks: trackRows.sort((a, b) => b.plays - a.plays || b.listenMinutes - a.listenMinutes).slice(0, 20),
    dropoffAlerts: dropoffAlerts.sort((a, b) => b.plays - a.plays || a.completionRate - b.completionRate).slice(0, 12),
    ...(includeArtists
      ? {
          artists: [...artistMap.entries()]
            .map(([artist, a]) => ({
              artist,
              tracksCount: a.tracksCount,
              plays: a.plays,
              listenMinutes: Math.round(a.seconds / 60),
              completionRate: a.plays > 0 ? Math.min(100, Math.round((a.completions / a.plays) * 100)) : 0,
            }))
            .sort((a, b) => b.plays - a.plays)
            .slice(0, 20),
        }
      : {}),
  };
}

async function buildHistoryBoostMap(store: MontiboxDataStore, days: number) {
  const map = new Map<string, { plays: number; seconds: number; completions: number; skips: number }>();
  const cutoff = Date.now() - days * 86_400_000;
  const rows = await loadAllUserRowsCached(store).catch(() => []);
  for (const { row } of rows) {
    if (!row || !Array.isArray(row.history)) continue;
    for (const h of row.history) {
      if (!h || typeof h !== 'object') continue;
      const item = h as Record<string, unknown>;
      const songId = String(item.songId || item.path || '').trim();
      if (!songId) continue;
      const ts = Number(item.timestamp || item.lastPlayedAt || item.at || 0);
      if (ts && ts < cutoff) continue;
      const cur = map.get(songId) || { plays: 0, seconds: 0, completions: 0, skips: 0 };
      cur.plays += Math.max(1, Number(item.playCount) || 1);
      cur.seconds += Math.max(0, Number(item.duration) || Number(item.listenedSeconds) || 0);
      if (item.completed === true || item.eventType === 'complete') cur.completions += 1;
      if (item.skipped === true || item.eventType === 'skip') cur.skips += 1;
      map.set(songId, cur);
    }
  }
  return map;
}

export async function getArtistDeepAnalytics(
  store: MontiboxDataStore,
  artistTracks: IndexTrackLike[],
  days = 30,
): Promise<DeepAnalyticsPayload> {
  if (dirty) await flushDeepListeningStats(store);
  const [doc, hist] = await Promise.all([
    ensureDocLoaded(store),
    buildHistoryBoostMap(store, Math.min(90, Math.max(7, days))),
  ]);
  return aggregateStats(days, artistTracks, doc, hist, false);
}

export async function getAdminDeepListeningReport(
  store: MontiboxDataStore,
  musicIndex: IndexTrackLike[],
  days = 30,
): Promise<DeepAnalyticsPayload> {
  if (dirty) await flushDeepListeningStats(store);
  const [doc, hist] = await Promise.all([
    ensureDocLoaded(store),
    buildHistoryBoostMap(store, Math.min(90, Math.max(7, days))),
  ]);
  return aggregateStats(days, musicIndex, doc, hist, true);
}
