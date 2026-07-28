/**
 * Campaign / product analytics — daily time-series buckets + live presence.
 * Replaces ad-hoc platform_analytics reads for the Admin «آنالیز» dashboard.
 */

import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { loadTrackPlayStats, trackStatsKey } from './trackPlayStats';
import { summarizePlatformAnalytics, utcDayKey as platformUtcDay } from './platformAnalytics';
import { loadNamayehCatalog } from './namayehStore';
import { getNamayehViewCounts, getNamayehSaveCounts } from './namayehEngagement';
import { getNamayehLikeCounts } from './namayehLikes';
import { loadArtistFollows } from './artistFollows';

const DOC_ID = 'campaign_analytics_v1';
const PRESENCE_ID = 'user_presence_v1';
const MAX_DAYS = 450;
const MAX_DAU_KEYS = 12_000;
const ACTIVE_WINDOW_MS = 5 * 60 * 1000;

export type CampaignDailyRow = {
  registrations: number;
  logins: number;
  dau: number;
  dauKeys: string[];
  plays: number;
  playUsers: number;
  playUserKeys: string[];
  listenSeconds: number;
  likesAdded: number;
  playlistsCreated: number;
  namayehViews: number;
  namayehLikes: number;
  namayehSaves: number;
  follows: number;
  pageViews: number;
};

export type CampaignAnalyticsDoc = {
  version: 1;
  days: Record<string, CampaignDailyRow>;
  updatedAt: number;
};

export type PresenceDoc = {
  version: 1;
  /** username → lastSeenAt ms */
  users: Record<string, number>;
  updatedAt: number;
};

export type CampaignMetric = keyof Omit<
  CampaignDailyRow,
  'dau' | 'dauKeys' | 'playUsers' | 'playUserKeys'
>;

function emptyDay(): CampaignDailyRow {
  return {
    registrations: 0,
    logins: 0,
    dau: 0,
    dauKeys: [],
    plays: 0,
    playUsers: 0,
    playUserKeys: [],
    listenSeconds: 0,
    likesAdded: 0,
    playlistsCreated: 0,
    namayehViews: 0,
    namayehLikes: 0,
    namayehSaves: 0,
    follows: 0,
    pageViews: 0,
  };
}

/** Tehran calendar day YYYY-MM-DD (UTC+3:30) for product stats. */
export function tehranDayKey(d = new Date()): string {
  const local = new Date(d.getTime() + (3 * 60 + 30) * 60 * 1000);
  return `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, '0')}-${String(local.getUTCDate()).padStart(2, '0')}`;
}

function dayKeysBetween(fromKey: string, toKey: string): string[] {
  const out: string[] = [];
  const start = Date.parse(`${fromKey}T00:00:00.000Z`);
  const end = Date.parse(`${toKey}T00:00:00.000Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return out;
  for (let t = start; t <= end; t += 24 * 60 * 60 * 1000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

async function loadDoc(store: MontiboxDataStore): Promise<CampaignAnalyticsDoc> {
  const raw = await store.loadAppDocument<CampaignAnalyticsDoc>(DOC_ID);
  if (raw?.version === 1 && raw.days && typeof raw.days === 'object') return raw;
  return { version: 1, days: {}, updatedAt: Date.now() };
}

async function saveDoc(store: MontiboxDataStore, doc: CampaignAnalyticsDoc): Promise<void> {
  doc.updatedAt = Date.now();
  const keys = Object.keys(doc.days).sort();
  while (keys.length > MAX_DAYS) {
    const oldest = keys.shift();
    if (oldest) delete doc.days[oldest];
  }
  await store.saveAppDocument(DOC_ID, doc);
}

function ensureDay(doc: CampaignAnalyticsDoc, day: string): CampaignDailyRow {
  if (!doc.days[day]) doc.days[day] = emptyDay();
  return doc.days[day];
}

export async function bumpCampaignMetric(
  store: MontiboxDataStore,
  metric: CampaignMetric,
  amount = 1,
  day = tehranDayKey(),
): Promise<void> {
  const n = Number(amount);
  if (!Number.isFinite(n) || n === 0) return;
  const doc = await loadDoc(store);
  const row = ensureDay(doc, day);
  (row as any)[metric] = Number((row as any)[metric] || 0) + Math.floor(n);
  await saveDoc(store, doc);
}

/** Mark user active for DAU + live presence. */
export async function touchCampaignUser(
  store: MontiboxDataStore,
  username: string,
  opts?: { countLogin?: boolean },
): Promise<void> {
  const u = String(username || '').trim();
  if (!u) return;
  const day = tehranDayKey();
  const doc = await loadDoc(store);
  const row = ensureDay(doc, day);
  if (!row.dauKeys.includes(u) && row.dauKeys.length < MAX_DAU_KEYS) {
    row.dauKeys.push(u);
    row.dau = row.dauKeys.length;
  }
  if (opts?.countLogin) {
    row.logins += 1;
  }
  await saveDoc(store, doc);

  const presence = await loadPresence(store);
  presence.users[u] = Date.now();
  // prune stale (> 24h)
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  for (const [k, ts] of Object.entries(presence.users)) {
    if (ts < cutoff) delete presence.users[k];
  }
  presence.updatedAt = Date.now();
  await store.saveAppDocument(PRESENCE_ID, presence);
}

export async function recordCampaignPlay(
  store: MontiboxDataStore,
  username: string,
  counted: boolean,
): Promise<void> {
  if (!counted) {
    void touchCampaignUser(store, username).catch(() => undefined);
    return;
  }
  const u = String(username || '').trim();
  const day = tehranDayKey();
  const doc = await loadDoc(store);
  const row = ensureDay(doc, day);
  row.plays += 1;
  if (u && !row.playUserKeys.includes(u) && row.playUserKeys.length < MAX_DAU_KEYS) {
    row.playUserKeys.push(u);
    row.playUsers = row.playUserKeys.length;
  }
  if (u && !row.dauKeys.includes(u) && row.dauKeys.length < MAX_DAU_KEYS) {
    row.dauKeys.push(u);
    row.dau = row.dauKeys.length;
  }
  await saveDoc(store, doc);
  void touchCampaignUser(store, u).catch(() => undefined);
}

async function loadPresence(store: MontiboxDataStore): Promise<PresenceDoc> {
  const raw = await store.loadAppDocument<PresenceDoc>(PRESENCE_ID);
  if (raw?.version === 1 && raw.users && typeof raw.users === 'object') return raw;
  return { version: 1, users: {}, updatedAt: Date.now() };
}

export async function getActiveNow(store: MontiboxDataStore, windowMs = ACTIVE_WINDOW_MS) {
  const presence = await loadPresence(store);
  const now = Date.now();
  const active = Object.entries(presence.users)
    .filter(([, ts]) => now - ts <= windowMs)
    .map(([username, lastSeenAt]) => ({ username, lastSeenAt }))
    .sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  return {
    count: active.length,
    windowMs,
    users: active.slice(0, 200),
  };
}

function publicRow(row: CampaignDailyRow): Omit<CampaignDailyRow, 'dauKeys' | 'playUserKeys'> {
  const { dauKeys: _d, playUserKeys: _p, ...rest } = row;
  return { ...rest, dau: row.dau || row.dauKeys?.length || 0, playUsers: row.playUsers || row.playUserKeys?.length || 0 };
}

function sumRowsFixed(rows: Array<ReturnType<typeof publicRow> | CampaignDailyRow>) {
  const t = {
    registrations: 0,
    logins: 0,
    dau: 0,
    plays: 0,
    playUsers: 0,
    listenSeconds: 0,
    likesAdded: 0,
    playlistsCreated: 0,
    namayehViews: 0,
    namayehLikes: 0,
    namayehSaves: 0,
    follows: 0,
    pageViews: 0,
  };
  const dauUnion = new Set<string>();
  const playUnion = new Set<string>();
  for (const r of rows) {
    const full = r as CampaignDailyRow;
    t.registrations += Number(full.registrations || 0);
    t.logins += Number(full.logins || 0);
    t.plays += Number(full.plays || 0);
    t.listenSeconds += Number(full.listenSeconds || 0);
    t.likesAdded += Number(full.likesAdded || 0);
    t.playlistsCreated += Number(full.playlistsCreated || 0);
    t.namayehViews += Number(full.namayehViews || 0);
    t.namayehLikes += Number(full.namayehLikes || 0);
    t.namayehSaves += Number(full.namayehSaves || 0);
    t.follows += Number(full.follows || 0);
    t.pageViews += Number(full.pageViews || 0);
    if (Array.isArray(full.dauKeys)) full.dauKeys.forEach((k) => dauUnion.add(k));
    else t.dau += Number(full.dau || 0);
    if (Array.isArray(full.playUserKeys)) full.playUserKeys.forEach((k) => playUnion.add(k));
    else t.playUsers += Number(full.playUsers || 0);
  }
  if (dauUnion.size) t.dau = dauUnion.size;
  if (playUnion.size) t.playUsers = playUnion.size;
  return t;
}

export function parseRangeQuery(query: {
  from?: unknown;
  to?: unknown;
  days?: unknown;
  preset?: unknown;
}): { from: string; to: string; days: number; preset: string } {
  const preset = String(query.preset || '').trim();
  const presetDays: Record<string, number> = {
    today: 1,
    '7': 7,
    '15': 15,
    '30': 30,
    '90': 90,
  };
  let days = presetDays[preset] || Math.max(1, Math.min(400, Number(query.days) || 30));
  if (preset === 'today') days = 1;

  let to = String(query.to || '').trim() || tehranDayKey();
  let from = String(query.from || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(to)) to = tehranDayKey();
  if (!from || !/^\d{4}-\d{2}-\d{2}$/.test(from)) {
    const d = new Date(`${to}T12:00:00.000Z`);
    d.setUTCDate(d.getUTCDate() - (days - 1));
    from = d.toISOString().slice(0, 10);
  }
  const span = dayKeysBetween(from, to).length || days;
  return { from, to, days: span, preset: preset || `${span}` };
}

export async function buildCampaignSeries(
  store: MontiboxDataStore,
  from: string,
  to: string,
  granularity: 'day' | 'week' | 'month' = 'day',
) {
  const doc = await loadDoc(store);
  // Merge legacy platform analytics (UTC days) as fallback for listen/login/reg when campaign day empty
  const legacy = await summarizePlatformAnalytics(store, 400).catch(() => null);
  const legacyByDate = new Map((legacy?.days || []).map((d) => [d.date, d.row]));

  const keys = dayKeysBetween(from, to);
  const days = keys.map((date) => {
    const row = doc.days[date] ? { ...doc.days[date] } : emptyDay();
    const leg = legacyByDate.get(date) || legacyByDate.get(platformUtcDay(new Date(`${date}T12:00:00Z`)));
    if (leg) {
      if (!row.listenSeconds) row.listenSeconds = Number(leg.listenSeconds || 0);
      if (!row.logins) row.logins = Number(leg.logins || 0);
      if (!row.registrations) row.registrations = Number(leg.registrations || 0);
      if (!row.likesAdded) row.likesAdded = Number(leg.likesAdded || 0);
      if (!row.playlistsCreated) row.playlistsCreated = Number(leg.playlistsCreated || 0);
      if (!row.pageViews) row.pageViews = Number(leg.pageViews || 0);
      if (!row.dau) row.dau = Number(leg.uniqueVisitors || 0);
    }
    return { date, ...publicRow(row), _raw: row };
  });

  if (granularity === 'day') {
    return {
      granularity,
      points: days.map(({ _raw, ...p }) => p),
      totals: sumRowsFixed(days.map((d) => d._raw)),
    };
  }

  const buckets = new Map<string, CampaignDailyRow[]>();
  for (const d of days) {
    const dt = new Date(`${d.date}T12:00:00.000Z`);
    let key = d.date;
    if (granularity === 'week') {
      const day = dt.getUTCDay();
      const mondayOffset = day === 0 ? -6 : 1 - day;
      const monday = new Date(dt);
      monday.setUTCDate(dt.getUTCDate() + mondayOffset);
      key = monday.toISOString().slice(0, 10);
    } else {
      key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    }
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(d._raw);
  }

  const points = [...buckets.entries()].map(([date, rows]) => ({
    date,
    ...sumRowsFixed(rows),
  }));

  return { granularity, points, totals: sumRowsFixed(days.map((d) => d._raw)) };
}

export type MusicIndexTrack = {
  path?: string;
  title?: string;
  name?: string;
  artist?: string;
  artists?: unknown[];
  album?: string;
  hasCover?: boolean;
};

export async function buildCampaignOverview(
  store: MontiboxDataStore,
  opts: {
    from: string;
    to: string;
    getMusicIndex: () => MusicIndexTrack[];
  },
) {
  const { from, to, getMusicIndex } = opts;
  const series = await buildCampaignSeries(store, from, to, 'day');
  const activeNow = await getActiveNow(store);

  const names = await store.listUsernames();
  let totalUsers = 0;
  let totalArtists = 0;
  let totalFavorites = 0;
  let totalPlaylists = 0;
  let newUsersInRange = 0;
  let totalListenSecondsLifetime = 0;
  let totalPersonalPlays = 0;
  const fromTs = Date.parse(`${from}T00:00:00+03:30`);
  const toTs = Date.parse(`${to}T23:59:59+03:30`);

  for (const username of names) {
    const row = await store.getUserRow(username).catch(() => null);
    if (!row) continue;
    totalUsers += 1;
    const profile = (row.profile || {}) as Record<string, unknown>;
    if (profile.role === 'artist' || profile.isArtist === true) totalArtists += 1;
    totalFavorites += Array.isArray(row.favorites) ? row.favorites.length : 0;
    totalPlaylists += Array.isArray(row.playlists) ? row.playlists.length : 0;
    const createdAt = Number(profile.createdAt || 0);
    if (createdAt >= fromTs && createdAt <= toTs) newUsersInRange += 1;
    const history = Array.isArray(row.listeningHistory) ? row.listeningHistory : [];
    for (const h of history as Array<{ playCount?: number; totalDuration?: number }>) {
      totalPersonalPlays += Number(h.playCount || 0);
      totalListenSecondsLifetime += Number(h.totalDuration || 0);
    }
  }

  const musicIndex = getMusicIndex() || [];
  const playStats = await loadTrackPlayStats(store);
  let catalogPlayCount = 0;
  const trackRows: { path: string; title: string; artist: string; playCount: number }[] = [];
  for (const t of musicIndex) {
    const p = String(t.path || '').replace(/\\/g, '/');
    if (!p) continue;
    const count = playStats.tracks[trackStatsKey(p)]?.playCount ?? playStats.tracks[p]?.playCount ?? 0;
    catalogPlayCount += count;
    if (count > 0) {
      trackRows.push({
        path: p,
        title: String(t.title || t.name || p.split('/').pop() || p),
        artist: String(t.artist || ''),
        playCount: count,
      });
    }
  }
  trackRows.sort((a, b) => b.playCount - a.playCount);

  const namayehCatalog = await loadNamayehCatalog(store);
  const namayehIds = namayehCatalog.items.map((i) => i.id);
  const [viewMap, likeMap, saveMap] = await Promise.all([
    getNamayehViewCounts(store, namayehIds).catch(() => ({}) as Record<string, number>),
    getNamayehLikeCounts(store, namayehIds).catch(() => ({}) as Record<string, number>),
    getNamayehSaveCounts(store, namayehIds).catch(() => ({}) as Record<string, number>),
  ]);
  let namayehViewsLife = 0;
  let namayehLikesLife = 0;
  let namayehSavesLife = 0;
  const namayehTop = namayehCatalog.items.map((item) => {
    const views = viewMap[item.id] || 0;
    const likes = likeMap[item.id] || 0;
    const saves = saveMap[item.id] || 0;
    namayehViewsLife += views;
    namayehLikesLife += likes;
    namayehSavesLife += saves;
    return {
      id: item.id,
      title: item.title,
      artistUsername: item.artistUsername,
      views,
      likes,
      saves,
    };
  });
  namayehTop.sort((a, b) => b.views - a.views || b.likes - a.likes);

  let followerEdges = 0;
  try {
    const follows = await loadArtistFollows(store);
    for (const arr of Object.values(follows.byArtist || {})) {
      if (Array.isArray(arr)) followerEdges += arr.length;
    }
  } catch {
    /* ok */
  }

  const period = series.totals;
  const listenHoursPeriod = period.listenSeconds / 3600;
  const listenHoursLife = totalListenSecondsLifetime / 3600;

  return {
    range: { from, to, days: series.points.length },
    generatedAt: Date.now(),
    live: {
      activeNow: activeNow.count,
      activeWindowMinutes: Math.round(ACTIVE_WINDOW_MS / 60000),
      activeUsers: activeNow.users.slice(0, 50),
    },
    catalog: {
      totalTracks: musicIndex.length,
      totalTracksWithPlays: trackRows.length,
      totalCatalogPlays: catalogPlayCount,
      totalNamayehs: namayehCatalog.items.length,
      namayehViews: namayehViewsLife,
      namayehLikes: namayehLikesLife,
      namayehSaves: namayehSavesLife,
    },
    users: {
      totalUsers,
      totalArtists,
      totalFavorites,
      totalPlaylists,
      newInRange: newUsersInRange || period.registrations,
      followerEdges,
      personalPlayEvents: totalPersonalPlays,
      listenHoursLifetime: Math.round(listenHoursLife * 10) / 10,
    },
    period: {
      ...period,
      listenHours: Math.round(listenHoursPeriod * 10) / 10,
      avgPlaysPerActiveDay:
        series.points.filter((p) => p.plays > 0).length > 0
          ? Math.round((period.plays / series.points.filter((p) => p.plays > 0).length) * 10) / 10
          : 0,
    },
    series: series.points,
    topTracks: trackRows.slice(0, 25),
    topNamayehs: namayehTop.slice(0, 25),
    notes: [
      'سری زمانی پخش/DAU از زمان فعال‌شدن campaign_analytics_v1 دقیق است؛ قبل از آن از آمار قدیمی پر می‌شود (تقریبی).',
      'کاربران فعال لحظه‌ای = آخرین فعالیت در ۵ دقیقهٔ اخیر (heartbeat / پخش / ورود).',
      'uniqueVisitors قدیمی بر اساس IP بوده؛ DAU جدید بر اساس نام کاربری است.',
    ],
  };
}
