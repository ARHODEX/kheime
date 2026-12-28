/**
 * Unified product / campaign analytics (Admin + Manager + live presence).
 * Daily series + device breakdown + activity history + currently-playing.
 */

import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { loadTrackPlayStats, trackStatsKey } from './trackPlayStats';
import { summarizePlatformAnalytics, utcDayKey as platformUtcDay, type DailyPlatformRow } from './platformAnalytics';
import { loadNamayehCatalog } from './namayehStore';
import { getNamayehViewCounts, getNamayehSaveCounts } from './namayehEngagement';
import { getNamayehLikeCounts } from './namayehLikes';
import { loadArtistFollows } from './artistFollows';
import { signupSourceLabel } from './otpUserRegistration';
import { resolveUserRowByIdentifier, safePublicUsername } from './usernameService';
import {
  bumpDeviceCounter,
  emptyDeviceCounters,
  pickDeviceCount,
  sumDeviceCounters,
  type ClientDevice,
  type DeviceCounters,
  CLIENT_DEVICES,
} from './analyticsDevice';
import {
  AnalyticsResponseCache,
  loadAllUserRowsCached,
  type LoadedUserEntry,
} from './analyticsCache';

const overviewCache = new AnalyticsResponseCache<Record<string, unknown>>(64);
const OVERVIEW_CACHE_TTL_MS = 15_000;

function buildLabelMapFromUsers(
  userEntries: LoadedUserEntry[],
): Map<string, { displayName: string; publicUsername: string }> {
  const out = new Map<string, { displayName: string; publicUsername: string }>();
  for (const { username, row } of userEntries) {
    if (!row) continue;
    const profile = (row.profile || {}) as Record<string, unknown>;
    const publicUsername = safePublicUsername(profile, row.username || username);
    const display = String(profile.displayName || '').trim();
    const label = {
      displayName: display || publicUsername,
      publicUsername,
    };
    out.set(username, label);
    if (row.username) out.set(row.username, label);
    if (row.id) out.set(String(row.id), label);
    if (profile.publicHandle) out.set(String(profile.publicHandle), label);
    if (profile.email) out.set(String(profile.email).toLowerCase(), label);
    if (profile.phone) out.set(String(profile.phone), label);
  }
  return out;
}

const DOC_ID = 'campaign_analytics_v1';
const PRESENCE_ID = 'user_presence_v1';
const ACTIVITY_ID = 'analytics_activity_v1';
const MAX_DAYS = 450;
const MAX_DAU_KEYS = 12_000;
const ACTIVE_WINDOW_MS = 5 * 60 * 1000;
const MAX_ACTIVITY = 80_000;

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
  playsByDevice: DeviceCounters;
  likesByDevice: DeviceCounters;
  loginsByDevice: DeviceCounters;
  dauByDevice: DeviceCounters;
  dauKeysByDevice: Record<ClientDevice, string[]>;
};

export type CampaignAnalyticsDoc = {
  version: 1;
  days: Record<string, CampaignDailyRow>;
  updatedAt: number;
};

export type PresenceUser = {
  lastSeenAt: number;
  device: ClientDevice;
  isPlaying: boolean;
  trackPath?: string | null;
  trackTitle?: string | null;
  trackArtist?: string | null;
  progress?: number | null;
};

export type PresenceDoc = {
  version: 2;
  users: Record<string, PresenceUser>;
  updatedAt: number;
};

export type ActivityKind = 'heartbeat' | 'play' | 'like' | 'login' | 'listen' | 'namayeh' | 'follow';

export type ActivityEvent = {
  at: number;
  username: string;
  device: ClientDevice;
  kind: ActivityKind;
  trackPath?: string;
  trackTitle?: string;
  isPlaying?: boolean;
};

type ActivityDoc = { version: 1; events: ActivityEvent[] };

export type CampaignMetric = keyof Omit<
  CampaignDailyRow,
  | 'dau'
  | 'dauKeys'
  | 'playUsers'
  | 'playUserKeys'
  | 'playsByDevice'
  | 'likesByDevice'
  | 'loginsByDevice'
  | 'dauByDevice'
  | 'dauKeysByDevice'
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
    playsByDevice: emptyDeviceCounters(),
    likesByDevice: emptyDeviceCounters(),
    loginsByDevice: emptyDeviceCounters(),
    dauByDevice: emptyDeviceCounters(),
    dauKeysByDevice: { web: [], ios: [], android: [], unknown: [] },
  };
}

function normalizeDay(row: Partial<CampaignDailyRow> | undefined): CampaignDailyRow {
  const base = emptyDay();
  if (!row) return base;
  return {
    ...base,
    ...row,
    playsByDevice: { ...emptyDeviceCounters(), ...(row.playsByDevice || {}) },
    likesByDevice: { ...emptyDeviceCounters(), ...(row.likesByDevice || {}) },
    loginsByDevice: { ...emptyDeviceCounters(), ...(row.loginsByDevice || {}) },
    dauByDevice: { ...emptyDeviceCounters(), ...(row.dauByDevice || {}) },
    dauKeys: Array.isArray(row.dauKeys) ? row.dauKeys : [],
    playUserKeys: Array.isArray(row.playUserKeys) ? row.playUserKeys : [],
    dauKeysByDevice: {
      web: Array.isArray(row.dauKeysByDevice?.web) ? row.dauKeysByDevice!.web : [],
      ios: Array.isArray(row.dauKeysByDevice?.ios) ? row.dauKeysByDevice!.ios : [],
      android: Array.isArray(row.dauKeysByDevice?.android) ? row.dauKeysByDevice!.android : [],
      unknown: Array.isArray(row.dauKeysByDevice?.unknown) ? row.dauKeysByDevice!.unknown : [],
    },
  };
}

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
  doc.days[day] = normalizeDay(doc.days[day]);
  return doc.days[day];
}

async function appendActivity(store: MontiboxDataStore, ev: ActivityEvent): Promise<void> {
  const raw = await store.loadAppDocument<ActivityDoc>(ACTIVITY_ID);
  const prev = raw?.version === 1 && Array.isArray(raw.events) ? raw.events : [];
  const next = [...prev, ev].slice(-MAX_ACTIVITY);
  await store.saveAppDocument(ACTIVITY_ID, { version: 1, events: next } satisfies ActivityDoc);
}

function addDau(row: CampaignDailyRow, username: string, device: ClientDevice) {
  if (!username) return;
  if (!row.dauKeys.includes(username) && row.dauKeys.length < MAX_DAU_KEYS) {
    row.dauKeys.push(username);
    row.dau = row.dauKeys.length;
  }
  const list = row.dauKeysByDevice[device] || [];
  if (!list.includes(username) && list.length < MAX_DAU_KEYS) {
    list.push(username);
    row.dauKeysByDevice[device] = list;
    row.dauByDevice = bumpDeviceCounter(row.dauByDevice, device, 0);
    row.dauByDevice[device] = list.length;
  }
}

export async function bumpCampaignMetric(
  store: MontiboxDataStore,
  metric: CampaignMetric,
  amount = 1,
  opts?: { device?: ClientDevice; username?: string; day?: string },
): Promise<void> {
  const n = Number(amount);
  if (!Number.isFinite(n) || n === 0) return;
  const day = opts?.day || tehranDayKey();
  const device = opts?.device || 'unknown';
  const doc = await loadDoc(store);
  const row = ensureDay(doc, day);
  (row as any)[metric] = Number((row as any)[metric] || 0) + Math.floor(n);

  if (metric === 'plays') row.playsByDevice = bumpDeviceCounter(row.playsByDevice, device, n);
  if (metric === 'likesAdded') row.likesByDevice = bumpDeviceCounter(row.likesByDevice, device, n);
  if (metric === 'logins') row.loginsByDevice = bumpDeviceCounter(row.loginsByDevice, device, n);
  if (opts?.username) addDau(row, opts.username, device);

  await saveDoc(store, doc);
}

export async function touchCampaignUser(
  store: MontiboxDataStore,
  username: string,
  opts?: {
    device?: ClientDevice;
    isPlaying?: boolean;
    trackPath?: string | null;
    trackTitle?: string | null;
    trackArtist?: string | null;
    progress?: number | null;
    kind?: ActivityKind;
    countLogin?: boolean;
  },
): Promise<void> {
  const u = String(username || '').trim();
  if (!u) return;
  const device = opts?.device || 'unknown';
  const day = tehranDayKey();
  const doc = await loadDoc(store);
  const row = ensureDay(doc, day);
  addDau(row, u, device);
  if (opts?.countLogin) {
    row.logins += 1;
    row.loginsByDevice = bumpDeviceCounter(row.loginsByDevice, device, 1);
  }
  await saveDoc(store, doc);

  const presence = await loadPresence(store);
  const prev = presence.users[u];
  presence.users[u] = {
    lastSeenAt: Date.now(),
    device,
    isPlaying: opts?.isPlaying ?? prev?.isPlaying ?? false,
    trackPath: opts?.trackPath !== undefined ? opts.trackPath : prev?.trackPath ?? null,
    trackTitle: opts?.trackTitle !== undefined ? opts.trackTitle : prev?.trackTitle ?? null,
    trackArtist: opts?.trackArtist !== undefined ? opts.trackArtist : prev?.trackArtist ?? null,
    progress: opts?.progress !== undefined ? opts.progress : prev?.progress ?? null,
  };
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  for (const [k, v] of Object.entries(presence.users)) {
    if ((v?.lastSeenAt || 0) < cutoff) delete presence.users[k];
  }
  presence.updatedAt = Date.now();
  await store.saveAppDocument(PRESENCE_ID, presence);

  await appendActivity(store, {
    at: Date.now(),
    username: u,
    device,
    kind: opts?.kind || (opts?.isPlaying ? 'play' : 'heartbeat'),
    trackPath: opts?.trackPath || undefined,
    trackTitle: opts?.trackTitle || undefined,
    isPlaying: opts?.isPlaying,
  });
}

export async function recordCampaignPlay(
  store: MontiboxDataStore,
  username: string,
  counted: boolean,
  device: ClientDevice = 'unknown',
  meta?: { trackPath?: string; trackTitle?: string },
): Promise<void> {
  const u = String(username || '').trim();
  if (!counted) {
    void touchCampaignUser(store, u, {
      device,
      isPlaying: true,
      trackPath: meta?.trackPath,
      trackTitle: meta?.trackTitle,
      kind: 'play',
    }).catch(() => undefined);
    return;
  }
  const day = tehranDayKey();
  const doc = await loadDoc(store);
  const row = ensureDay(doc, day);
  row.plays += 1;
  row.playsByDevice = bumpDeviceCounter(row.playsByDevice, device, 1);
  if (u && !row.playUserKeys.includes(u) && row.playUserKeys.length < MAX_DAU_KEYS) {
    row.playUserKeys.push(u);
    row.playUsers = row.playUserKeys.length;
  }
  addDau(row, u, device);
  await saveDoc(store, doc);
  void touchCampaignUser(store, u, {
    device,
    isPlaying: true,
    trackPath: meta?.trackPath,
    trackTitle: meta?.trackTitle,
    kind: 'play',
  }).catch(() => undefined);
}

async function loadPresence(store: MontiboxDataStore): Promise<PresenceDoc> {
  const raw = await store.loadAppDocument<any>(PRESENCE_ID);
  if (raw?.version === 2 && raw.users && typeof raw.users === 'object') {
    return raw as PresenceDoc;
  }
  // migrate v1 { users: Record<string, number> }
  if (raw?.users && typeof raw.users === 'object') {
    const users: Record<string, PresenceUser> = {};
    for (const [k, v] of Object.entries(raw.users)) {
      if (typeof v === 'number') {
        users[k] = { lastSeenAt: v, device: 'unknown', isPlaying: false };
      } else if (v && typeof v === 'object') {
        users[k] = {
          lastSeenAt: Number((v as any).lastSeenAt || Date.now()),
          device: ((v as any).device as ClientDevice) || 'unknown',
          isPlaying: !!(v as any).isPlaying,
          trackPath: (v as any).trackPath ?? null,
          trackTitle: (v as any).trackTitle ?? null,
          trackArtist: (v as any).trackArtist ?? null,
          progress: (v as any).progress ?? null,
        };
      }
    }
    return { version: 2, users, updatedAt: Date.now() };
  }
  return { version: 2, users: {}, updatedAt: Date.now() };
}

export async function getActiveNow(
  store: MontiboxDataStore,
  opts?: {
    windowMs?: number;
    device?: ClientDevice | 'all';
    preloadedLabels?: Map<string, { displayName: string; publicUsername: string }>;
  },
) {
  const windowMs = opts?.windowMs ?? ACTIVE_WINDOW_MS;
  const deviceFilter = opts?.device || 'all';
  const presence = await loadPresence(store);
  const now = Date.now();
  let users = Object.entries(presence.users)
    .filter(([, u]) => now - (u.lastSeenAt || 0) <= windowMs)
    .map(([username, u]) => ({
      username,
      displayName: username,
      lastSeenAt: u.lastSeenAt,
      device: u.device || ('unknown' as ClientDevice),
      isPlaying: !!u.isPlaying,
      trackPath: u.trackPath || null,
      trackTitle: u.trackTitle || null,
      trackArtist: u.trackArtist || null,
      progress: u.progress ?? null,
    }))
    .sort((a, b) => b.lastSeenAt - a.lastSeenAt);

  if (deviceFilter !== 'all') {
    users = users.filter((u) => u.device === deviceFilter);
  }

  const missingUsernames = opts?.preloadedLabels
    ? users.map((u) => u.username).filter((u) => !opts.preloadedLabels!.has(u))
    : users.map((u) => u.username);
  const fetchedLabels =
    missingUsernames.length > 0
      ? await resolveUserLabels(store, missingUsernames)
      : new Map<string, { displayName: string; publicUsername: string }>();
  users = users.map((u) => {
    const meta = opts?.preloadedLabels?.get(u.username) || fetchedLabels.get(u.username);
    return {
      ...u,
      username: meta?.publicUsername || safePublicUsername({}, u.username),
      displayName: meta?.displayName || safePublicUsername({}, u.username),
    };
  });

  const playing = users.filter((u) => u.isPlaying);
  const byDevice = emptyDeviceCounters();
  for (const u of users) byDevice[u.device] = (byDevice[u.device] || 0) + 1;

  return {
    count: users.length,
    playingCount: playing.length,
    windowMs,
    byDevice,
    users: users.slice(0, 300),
    playing: playing.slice(0, 200),
  };
}

export async function getActivityUsers(
  store: MontiboxDataStore,
  opts: {
    sinceMs: number;
    device?: ClientDevice | 'all';
    limit?: number;
    preloadedEvents?: ActivityEvent[];
    preloadedLabels?: Map<string, { displayName: string; publicUsername: string }>;
  },
) {
  let events = opts.preloadedEvents;
  if (!events) {
    const raw = await store.loadAppDocument<ActivityDoc>(ACTIVITY_ID);
    events = raw?.version === 1 && Array.isArray(raw.events) ? raw.events : [];
  }
  const since = Date.now() - Math.max(0, opts.sinceMs);
  const deviceFilter = opts?.device || 'all';
  const filtered = events.filter((e) => {
    if (e.at < since) return false;
    if (deviceFilter !== 'all' && e.device !== deviceFilter) return false;
    return true;
  });

  const byUser = new Map<
    string,
    {
      username: string;
      displayName: string;
      device: ClientDevice;
      lastSeenAt: number;
      plays: number;
      likes: number;
      heartbeats: number;
      listens: number;
      lastTrackTitle?: string;
    }
  >();

  for (const e of filtered) {
    const cur = byUser.get(e.username) || {
      username: e.username,
      displayName: e.username,
      device: e.device,
      lastSeenAt: 0,
      plays: 0,
      likes: 0,
      heartbeats: 0,
      listens: 0,
    };
    cur.lastSeenAt = Math.max(cur.lastSeenAt, e.at);
    cur.device = e.device || cur.device;
    if (e.kind === 'play') cur.plays += 1;
    if (e.kind === 'like') cur.likes += 1;
    if (e.kind === 'heartbeat') cur.heartbeats += 1;
    if (e.kind === 'listen') cur.listens += 1;
    if (e.trackTitle) cur.lastTrackTitle = e.trackTitle;
    byUser.set(e.username, cur);
  }

  let users = [...byUser.values()].sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  const missingUsernames = opts.preloadedLabels
    ? users.map((u) => u.username).filter((u) => !opts.preloadedLabels!.has(u))
    : users.map((u) => u.username);
  const fetchedLabels =
    missingUsernames.length > 0
      ? await resolveUserLabels(store, missingUsernames)
      : new Map<string, { displayName: string; publicUsername: string }>();
  users = users.map((u) => {
    const meta = opts.preloadedLabels?.get(u.username) || fetchedLabels.get(u.username);
    return {
      ...u,
      username: meta?.publicUsername || safePublicUsername({}, u.username),
      displayName: meta?.displayName || safePublicUsername({}, u.username),
    };
  });

  const byKind = {
    play: 0,
    like: 0,
    heartbeat: 0,
    listen: 0,
    login: 0,
    namayeh: 0,
    follow: 0,
    other: 0,
  };
  for (const e of filtered) {
    const k = e.kind;
    if (k === 'play') byKind.play += 1;
    else if (k === 'like') byKind.like += 1;
    else if (k === 'heartbeat') byKind.heartbeat += 1;
    else if (k === 'listen') byKind.listen += 1;
    else if (k === 'login') byKind.login += 1;
    else if (k === 'namayeh') byKind.namayeh += 1;
    else if (k === 'follow') byKind.follow += 1;
    else byKind.other += 1;
  }

  const byDevice = emptyDeviceCounters();
  for (const u of users) byDevice[u.device] = (byDevice[u.device] || 0) + 1;

  return {
    sinceMs: opts.sinceMs,
    uniqueUsers: users.length,
    eventCount: filtered.length,
    byKind,
    byDevice,
    users: users.slice(0, opts.limit ?? 500),
  };
}

/** Resolve profile displayName & safe non-phone public handle for usernames. */
async function resolveUserLabels(
  store: MontiboxDataStore,
  usernames: string[],
): Promise<Map<string, { displayName: string; publicUsername: string }>> {
  const out = new Map<string, { displayName: string; publicUsername: string }>();
  const unique = [...new Set(usernames.map((u) => String(u || '').trim()).filter(Boolean))];
  await Promise.all(
    unique.map(async (username) => {
      try {
        const row = await resolveUserRowByIdentifier(store, username);
        const profile = (row?.profile || {}) as Record<string, unknown>;
        const publicUsername = safePublicUsername(profile, row?.username || username);
        const display = String(profile.displayName || '').trim();
        out.set(username, {
          displayName: display || publicUsername,
          publicUsername,
        });
      } catch {
        const fallback = safePublicUsername({}, username);
        out.set(username, { displayName: fallback, publicUsername: fallback });
      }
    }),
  );
  return out;
}

function publicRow(row: CampaignDailyRow, device: ClientDevice | 'all' = 'all') {
  const plays = device === 'all' ? row.plays : pickDeviceCount(row.playsByDevice, device);
  const likesAdded = device === 'all' ? row.likesAdded : pickDeviceCount(row.likesByDevice, device);
  const logins = device === 'all' ? row.logins : pickDeviceCount(row.loginsByDevice, device);
  const dau =
    device === 'all'
      ? row.dau || row.dauKeys.length
      : (row.dauKeysByDevice?.[device]?.length ?? pickDeviceCount(row.dauByDevice, device));
  return {
    registrations: row.registrations,
    logins,
    dau,
    plays,
    playUsers: row.playUsers || row.playUserKeys.length,
    listenSeconds: row.listenSeconds,
    likesAdded,
    playlistsCreated: row.playlistsCreated,
    namayehViews: row.namayehViews,
    namayehLikes: row.namayehLikes,
    namayehSaves: row.namayehSaves,
    follows: row.follows,
    pageViews: row.pageViews,
    playsByDevice: row.playsByDevice,
    likesByDevice: row.likesByDevice,
    loginsByDevice: row.loginsByDevice,
    dauByDevice: row.dauByDevice,
  };
}

function sumRowsFixed(
  rows: CampaignDailyRow[],
  device: ClientDevice | 'all' = 'all',
) {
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
    playsByDevice: emptyDeviceCounters(),
    likesByDevice: emptyDeviceCounters(),
    loginsByDevice: emptyDeviceCounters(),
    dauByDevice: emptyDeviceCounters(),
  };
  const dauUnion = new Set<string>();
  const playUnion = new Set<string>();
  for (const full of rows) {
    const r = normalizeDay(full);
    t.registrations += r.registrations;
    t.listenSeconds += r.listenSeconds;
    t.playlistsCreated += r.playlistsCreated;
    t.namayehViews += r.namayehViews;
    t.namayehLikes += r.namayehLikes;
    t.namayehSaves += r.namayehSaves;
    t.follows += r.follows;
    t.pageViews += r.pageViews;
    t.playsByDevice = sumDeviceCounters(t.playsByDevice, r.playsByDevice);
    t.likesByDevice = sumDeviceCounters(t.likesByDevice, r.likesByDevice);
    t.loginsByDevice = sumDeviceCounters(t.loginsByDevice, r.loginsByDevice);

    if (device === 'all') {
      t.logins += r.logins;
      t.plays += r.plays;
      t.likesAdded += r.likesAdded;
      r.dauKeys.forEach((k) => dauUnion.add(k));
      r.playUserKeys.forEach((k) => playUnion.add(k));
    } else {
      t.logins += pickDeviceCount(r.loginsByDevice, device);
      t.plays += pickDeviceCount(r.playsByDevice, device);
      t.likesAdded += pickDeviceCount(r.likesByDevice, device);
      (r.dauKeysByDevice[device] || []).forEach((k) => dauUnion.add(k));
    }
  }
  t.dau = dauUnion.size;
  t.playUsers = playUnion.size;
  for (const d of CLIENT_DEVICES) {
    // approximate dauByDevice sum of daily uniques (not perfect across days)
    t.dauByDevice[d] = rows.reduce(
      (s, r) => s + (normalizeDay(r).dauKeysByDevice[d]?.length || 0),
      0,
    );
  }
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
    '1h': 1,
    '7': 7,
    '15': 15,
    '30': 30,
    '90': 90,
    '365': 365,
    year: 365,
  };
  let days = presetDays[preset] || Math.max(1, Math.min(400, Number(query.days) || 30));
  if (preset === 'today' || preset === '1h') days = 1;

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

export type RangeSignup = {
  username: string;
  displayName: string;
  createdAt: number;
  day: string;
  role: string;
  signupSource: string;
  signupLabel: string;
};

/** Users whose account was created inside the Tehran-day range. Newest first. */
export async function listSignupsInRange(
  store: MontiboxDataStore,
  from: string,
  to: string,
): Promise<{ total: number; truncated: boolean; byDay: Array<{ date: string; count: number }>; users: RangeSignup[] }> {
  const fromTs = Date.parse(`${from}T00:00:00+03:30`);
  const toTs = Date.parse(`${to}T23:59:59.999+03:30`);
  const userEntries = await loadAllUserRowsCached(store);
  const users: RangeSignup[] = [];
  for (const { username, row } of userEntries) {
    if (!row) continue;
    const profile = (row.profile || {}) as Record<string, unknown>;
    const createdAt = Number(profile.createdAt || 0);
    if (!createdAt || createdAt < fromTs || createdAt > toTs) continue;
    const rawSource = String(profile.signupSource || 'app');
    const signupSource =
      rawSource === 'pre-registration' && profile.hasCompletedAppLogin === true ? 'app' : rawSource;
    const uname = safePublicUsername(profile, username);
    users.push({
      username: uname,
      displayName: String(profile.displayName || uname),
      createdAt,
      day: tehranDayKey(new Date(createdAt)),
      role: String(profile.role || 'user'),
      signupSource,
      signupLabel: signupSourceLabel(signupSource),
    });
  }
  users.sort((a, b) => b.createdAt - a.createdAt || a.username.localeCompare(b.username));
  const cap = 1000;
  const shown = users.slice(0, cap);
  const counts = new Map<string, number>();
  for (const user of shown) counts.set(user.day, (counts.get(user.day) || 0) + 1);
  const byDay = [...counts.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
    .map(([date, count]) => ({ date, count }));
  return {
    total: users.length,
    truncated: users.length > cap,
    byDay,
    users: shown,
  };
}

export function parseDeviceFilter(raw: unknown): ClientDevice | 'all' {
  const s = String(raw || 'all').trim().toLowerCase();
  if (s === 'all' || !s) return 'all';
  if (s === 'web' || s === 'ios' || s === 'android' || s === 'unknown') return s;
  return 'all';
}

/** Window presets for “online in last …” */
export function parseActivityWindow(raw: unknown): number {
  const s = String(raw || '').trim().toLowerCase();
  const map: Record<string, number> = {
    '1h': 3600_000,
    '6h': 6 * 3600_000,
    '24h': 24 * 3600_000,
    '7d': 7 * 86400_000,
    '15d': 15 * 86400_000,
    '30d': 30 * 86400_000,
    '90d': 90 * 86400_000,
    '365d': 365 * 86400_000,
    '1y': 365 * 86400_000,
  };
  if (map[s]) return map[s];
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return Math.min(n, 366 * 86400_000);
  return 24 * 3600_000;
}

export async function buildCampaignSeries(
  store: MontiboxDataStore,
  from: string,
  to: string,
  granularity: 'day' | 'week' | 'month' = 'day',
  device: ClientDevice | 'all' = 'all',
  preloaded?: {
    doc?: CampaignAnalyticsDoc;
    legacyByDate?: Map<string, DailyPlatformRow>;
  },
) {
  const doc = preloaded?.doc ?? (await loadDoc(store));
  let legacyByDate = preloaded?.legacyByDate;
  if (!legacyByDate) {
    const legacy = await summarizePlatformAnalytics(store, 400).catch(() => null);
    legacyByDate = new Map<string, DailyPlatformRow>(
      (legacy?.days || []).map((d) => [d.date, d.row]),
    );
  }

  const keys = dayKeysBetween(from, to);
  const days = keys.map((date) => {
    const row = normalizeDay(doc.days[date]);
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
    return { date, row, point: { date, ...publicRow(row, device) } };
  });

  if (granularity === 'day') {
    return {
      granularity,
      device,
      points: days.map((d) => d.point),
      totals: sumRowsFixed(
        days.map((d) => d.row),
        device,
      ),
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
    buckets.get(key)!.push(d.row);
  }

  const points = [...buckets.entries()].map(([date, rows]) => ({
    date,
    ...sumRowsFixed(rows, device),
  }));

  return {
    granularity,
    device,
    points,
    totals: sumRowsFixed(
      days.map((d) => d.row),
      device,
    ),
  };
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
    device?: ClientDevice | 'all';
    activityWindowMs?: number;
    bypassCache?: boolean;
  },
) {
  const device = opts.device || 'all';
  const activityWindowMs = opts.activityWindowMs ?? 24 * 3600_000;
  const cacheKey = `${opts.from}|${opts.to}|${device}|${activityWindowMs}`;

  return overviewCache.getOrCompute(
    cacheKey,
    OVERVIEW_CACHE_TTL_MS,
    async () => {
      // Load shared datasets once in parallel instead of repeated sequential scans
      const [
        campaignDoc,
        legacySummary,
        activityDoc,
        userEntries,
        playStats,
        namayehCatalog,
        followsDoc,
      ] = await Promise.all([
        loadDoc(store),
        summarizePlatformAnalytics(store, 400).catch(() => null),
        store.loadAppDocument<ActivityDoc>(ACTIVITY_ID).catch(() => null),
        loadAllUserRowsCached(store, { bypass: opts.bypassCache }),
        loadTrackPlayStats(store),
        loadNamayehCatalog(store),
        loadArtistFollows(store).catch(() => null),
      ]);

      const legacyByDate = new Map<string, DailyPlatformRow>(
        (legacySummary?.days || []).map((d) => [d.date, d.row]),
      );
      const activityEvents =
        activityDoc?.version === 1 && Array.isArray(activityDoc.events)
          ? activityDoc.events
          : [];
      const labelMap = buildLabelMapFromUsers(userEntries);

      const series = await buildCampaignSeries(store, opts.from, opts.to, 'day', device, {
        doc: campaignDoc,
        legacyByDate,
      });

      const namayehIds = namayehCatalog.items.map((i) => i.id);
      const [activeNow, activity, viewMap, likeMap, saveMap] = await Promise.all([
        getActiveNow(store, { device, preloadedLabels: labelMap }),
        getActivityUsers(store, {
          sinceMs: activityWindowMs,
          device,
          preloadedEvents: activityEvents,
          preloadedLabels: labelMap,
        }),
        getNamayehViewCounts(store, namayehIds).catch(() => ({}) as Record<string, number>),
        getNamayehLikeCounts(store, namayehIds).catch(() => ({}) as Record<string, number>),
        getNamayehSaveCounts(store, namayehIds).catch(() => ({}) as Record<string, number>),
      ]);

      let totalUsers = 0;
      let totalArtists = 0;
      let totalFavorites = 0;
      let totalPlaylists = 0;
      let newUsersInRange = 0;
      let totalListenSecondsLifetime = 0;
      let totalPersonalPlays = 0;
      const fromTs = Date.parse(`${opts.from}T00:00:00+03:30`);
      const toTs = Date.parse(`${opts.to}T23:59:59+03:30`);

      for (const { row } of userEntries) {
        if (!row) continue;
        const profile = (row.profile || {}) as Record<string, unknown>;
        if (profile.role === 'artist' || profile.isArtist === true) {
          totalArtists += 1;
          continue;
        }
        totalUsers += 1;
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

      const musicIndex = opts.getMusicIndex() || [];
      let catalogPlayCount = 0;
      const trackRows: {
        path: string;
        title: string;
        artist: string;
        playCount: number;
        playsByDevice: DeviceCounters;
      }[] = [];

      for (const t of musicIndex) {
        const p = String(t.path || '').replace(/\\/g, '/');
        if (!p) continue;
        const st = playStats.tracks[trackStatsKey(p)] ?? playStats.tracks[p];
        const byDevice = { ...emptyDeviceCounters(), ...(st?.playsByDevice || {}) };
        const count =
          device === 'all'
            ? st?.playCount ?? 0
            : pickDeviceCount(byDevice, device);
        if (device === 'all') catalogPlayCount += st?.playCount ?? 0;
        else catalogPlayCount += count;
        if (count > 0) {
          trackRows.push({
            path: p,
            title: String(t.title || t.name || p.split('/').pop() || p),
            artist: String(t.artist || ''),
            playCount: count,
            playsByDevice: byDevice,
          });
        }
      }
      trackRows.sort((a, b) => b.playCount - a.playCount);

      let namayehViewsLife = 0;
      let namayehLikesLife = 0;
      let namayehSavesLife = 0;
      const missingNamayehUsers = namayehCatalog.items
        .map((item) => item.artistUsername)
        .filter((u) => !labelMap.has(u));
      const extraNamayehLabels =
        missingNamayehUsers.length > 0
          ? await resolveUserLabels(store, missingNamayehUsers)
          : new Map<string, { displayName: string; publicUsername: string }>();
      const namayehTop = namayehCatalog.items.map((item) => {
        const views = viewMap[item.id] || 0;
        const likes = likeMap[item.id] || 0;
        const saves = saveMap[item.id] || 0;
        namayehViewsLife += views;
        namayehLikesLife += likes;
        namayehSavesLife += saves;
        const meta = labelMap.get(item.artistUsername) || extraNamayehLabels.get(item.artistUsername);
        return {
          id: item.id,
          title: item.title,
          artistUsername: meta?.publicUsername || safePublicUsername({}, item.artistUsername),
          artistDisplayName: meta?.displayName || safePublicUsername({}, item.artistUsername),
          views,
          likes,
          saves,
        };
      });
      namayehTop.sort((a, b) => b.views - a.views || b.likes - a.likes);

      let followerEdges = 0;
      if (followsDoc) {
        for (const arr of Object.values(followsDoc.byArtist || {})) {
          if (Array.isArray(arr)) followerEdges += arr.length;
        }
      }

      const period = series.totals;

      // Previous equal-length window for period-over-period comparisons (reuses loaded docs!)
      const spanDays = Math.max(1, series.points.length);
      const prevEndDt = new Date(`${opts.from}T12:00:00.000Z`);
      prevEndDt.setUTCDate(prevEndDt.getUTCDate() - 1);
      const prevStartDt = new Date(prevEndDt);
      prevStartDt.setUTCDate(prevStartDt.getUTCDate() - (spanDays - 1));
      const prevFrom = prevStartDt.toISOString().slice(0, 10);
      const prevTo = prevEndDt.toISOString().slice(0, 10);
      const prevSeries = await buildCampaignSeries(store, prevFrom, prevTo, 'day', device, {
        doc: campaignDoc,
        legacyByDate,
      }).catch(() => null);
      const prevTotals = prevSeries?.totals;

      const { buildUserListeningLeaderboard } = await import('./userListeningLeaderboard');
      const [leaderboardLifetime, leaderboardInRange] = await Promise.all([
        buildUserListeningLeaderboard(store, {
          limit: 15,
          includeZeros: false,
          preloadedUsers: userEntries,
        }),
        buildUserListeningLeaderboard(store, {
          limit: 15,
          includeZeros: false,
          from: opts.from,
          to: opts.to,
          preloadedUsers: userEntries,
          preloadedActivityEvents: activityEvents,
        }),
      ]);

      return {
        range: { from: opts.from, to: opts.to, days: series.points.length },
        device,
        generatedAt: Date.now(),
    leaderboard: {
      lifetime: {
        topByListenTime: leaderboardLifetime.topByListenTime,
        topByPlays: leaderboardLifetime.topByPlays,
        totals: leaderboardLifetime.totals,
      },
      inRange: {
        from: opts.from,
        to: opts.to,
        topByListenTime: leaderboardInRange.topByListenTime,
        topByPlays: leaderboardInRange.topByPlays,
        totals: leaderboardInRange.totals,
      },
    },
    live: {
      activeNow: activeNow.count,
      playingNow: activeNow.playingCount,
      activeWindowMinutes: Math.round(ACTIVE_WINDOW_MS / 60000),
      byDevice: activeNow.byDevice,
      activeUsers: activeNow.users.slice(0, 80),
      playingUsers: activeNow.playing.slice(0, 80),
    },
    activityWindow: {
      windowMs: activityWindowMs,
      uniqueUsers: activity.uniqueUsers,
      eventCount: activity.eventCount,
      byKind: activity.byKind,
      byDevice: activity.byDevice,
      users: activity.users.slice(0, 100),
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
      listenHoursLifetime: Math.round((totalListenSecondsLifetime / 3600) * 10) / 10,
    },
    period: {
      ...period,
      listenHours: Math.round((period.listenSeconds / 3600) * 10) / 10,
    },
    previousPeriod: prevTotals
      ? {
          from: prevFrom,
          to: prevTo,
          plays: prevTotals.plays,
          listenHours: Math.round((prevTotals.listenSeconds / 3600) * 10) / 10,
          dau: prevTotals.dau,
          registrations: prevTotals.registrations,
          likesAdded: prevTotals.likesAdded,
          namayehViews: prevTotals.namayehViews,
          namayehLikes: prevTotals.namayehLikes,
          logins: prevTotals.logins,
          follows: prevTotals.follows,
          playlistsCreated: prevTotals.playlistsCreated,
        }
      : undefined,
    series: series.points,
    topTracks: trackRows.slice(0, 40),
    topNamayehs: namayehTop.slice(0, 25),
    notes: [
      'تفکیک دستگاه از هدر X-Khime-Client (وب/ios/android) یا User-Agent است.',
      'سری زمانی پخش+دستگاه از زمان فعال‌شدن این نسخه دقیق است؛ قبل از آن تقریبی/بدون دستگاه.',
      'کاربران در حال پخش از heartbeat با isPlaying=true می‌آیند (heartbeat به‌عنوان پخش شمرده نمی‌شود).',
      '«ثبت شروع پخش» در پنجرهٔ فعالیت فقط از رویدادهای واقعی /api/music/play است.',
    ],
  };
    },
    { bypass: opts.bypassCache },
  );
}
