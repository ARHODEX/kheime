/**
 * User listening leaderboards — most plays + most listen time.
 * Shared by Admin users tab, campaign analytics overview, and dedicated API.
 */

import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { safePublicUsername } from './usernameService';
import { loadAllUserRowsCached, type LoadedUserEntry } from './analyticsCache';
import { isArtistUser } from './namayehStore';

function signupSourceLabel(source?: string | null): string {
  if (source === 'pre-registration') return 'پیش ثبت‌نام';
  return 'کاربر';
}

export type ListeningLeaderboardEntry = {
  username: string;
  displayName: string;
  profilePic: unknown;
  signupSource: string;
  signupLabel: string;
  totalDurationSec: number;
  totalPlays: number;
  listenHours: number;
  /** When scope=range: seconds listened inside the selected day window (from listeningStats.daily). */
  rangeDurationSec?: number;
  rangeListenHours?: number;
  /** When scope=range: plays attributed from campaign activity log (kind=play). */
  rangePlays?: number;
};

export type ListeningLeaderboardResult = {
  scope: 'lifetime' | 'range';
  from?: string;
  to?: string;
  generatedAt: number;
  topByListenTime: ListeningLeaderboardEntry[];
  topByPlays: ListeningLeaderboardEntry[];
  totals: {
    usersScored: number;
    totalPlays: number;
    totalDurationSec: number;
    listenHours: number;
  };
};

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

export function summarizeListeningHistory(history: unknown[]): {
  totalDurationSec: number;
  totalPlays: number;
} {
  let totalDurationSec = 0;
  let totalPlays = 0;
  for (const raw of history) {
    const h = raw as { totalDuration?: number; playCount?: number };
    totalDurationSec += Number(h.totalDuration) || 0;
    totalPlays += Number(h.playCount) || 0;
  }
  return { totalDurationSec, totalPlays };
}

function sumDailyInRange(
  daily: Record<string, number> | undefined,
  from?: string,
  to?: string,
): number {
  if (!daily || typeof daily !== 'object') return 0;
  if (!from || !to) {
    return Object.values(daily).reduce((s, v) => s + (Number(v) || 0), 0);
  }
  const keys = new Set(dayKeysBetween(from, to));
  let sum = 0;
  for (const [day, sec] of Object.entries(daily)) {
    if (keys.has(day)) sum += Number(sec) || 0;
  }
  return sum;
}

async function loadRangePlayCounts(
  store: MontiboxDataStore,
  from: string,
  to: string,
  preloadedEvents?: Array<{ at: number; username?: string; kind?: string }>,
): Promise<Map<string, number>> {
  let events = preloadedEvents;
  if (!events) {
    const raw = await store.loadAppDocument<{ version?: number; events?: Array<{ at: number; username?: string; kind?: string }> }>(
      'analytics_activity_v1',
    );
    events = raw?.version === 1 && Array.isArray(raw.events) ? raw.events : [];
  }
  const fromTs = Date.parse(`${from}T00:00:00+03:30`);
  const toTs = Date.parse(`${to}T23:59:59+03:30`);
  const map = new Map<string, number>();
  if (!Number.isFinite(fromTs) || !Number.isFinite(toTs)) return map;
  for (const e of events) {
    if (e.kind !== 'play') continue;
    const at = Number(e.at) || 0;
    if (at < fromTs || at > toTs) continue;
    const u = String(e.username || '').trim();
    if (!u) continue;
    map.set(u, (map.get(u) || 0) + 1);
  }
  return map;
}

export async function buildUserListeningLeaderboard(
  store: MontiboxDataStore,
  opts?: {
    limit?: number;
    /** Include users with zero activity (default false). */
    includeZeros?: boolean;
    from?: string;
    to?: string;
    preloadedUsers?: LoadedUserEntry[];
    preloadedActivityEvents?: Array<{ at: number; username?: string; kind?: string }>;
  },
): Promise<ListeningLeaderboardResult> {
  const limit = Math.min(50, Math.max(1, Number(opts?.limit) || 10));
  const includeZeros = opts?.includeZeros === true;
  const from = opts?.from && /^\d{4}-\d{2}-\d{2}$/.test(opts.from) ? opts.from : undefined;
  const to = opts?.to && /^\d{4}-\d{2}-\d{2}$/.test(opts.to) ? opts.to : undefined;
  const scope: 'lifetime' | 'range' = from && to ? 'range' : 'lifetime';

  const [rangePlays, userEntries] = await Promise.all([
    scope === 'range'
      ? loadRangePlayCounts(store, from!, to!, opts?.preloadedActivityEvents)
      : Promise.resolve(null),
    opts?.preloadedUsers
      ? Promise.resolve(opts.preloadedUsers)
      : loadAllUserRowsCached(store),
  ]);

  const scored: ListeningLeaderboardEntry[] = [];
  let totalPlays = 0;
  let totalDurationSec = 0;

  for (const { username, row } of userEntries) {
    if (!row) continue;
    const profile = (row.profile || {}) as Record<string, unknown>;
    if (isArtistUser(profile)) continue;
    const history = Array.isArray(row.listeningHistory) ? row.listeningHistory : [];
    const { totalDurationSec: lifeDur, totalPlays: lifePlays } = summarizeListeningHistory(history);
    const daily = (row.listeningStats as { daily?: Record<string, number> } | undefined)?.daily;
    const rangeDurationSec = scope === 'range' ? sumDailyInRange(daily, from, to) : undefined;
    const rangePlayCount = scope === 'range' ? rangePlays?.get(username) || 0 : undefined;

    const sortDur = scope === 'range' ? rangeDurationSec || 0 : lifeDur;
    const sortPlays = scope === 'range' ? rangePlayCount || 0 : lifePlays;

    if (!includeZeros && sortDur <= 0 && sortPlays <= 0 && lifeDur <= 0 && lifePlays <= 0) {
      continue;
    }

    totalPlays += lifePlays;
    totalDurationSec += lifeDur;

    const signupSource = String(profile.signupSource || 'app');
    const publicHandle = safePublicUsername(profile, username);
    scored.push({
      username: publicHandle,
      displayName: String(profile.displayName || publicHandle),
      profilePic: profile.profilePic ?? null,
      signupSource,
      signupLabel: signupSourceLabel(signupSource),
      totalDurationSec: lifeDur,
      totalPlays: lifePlays,
      listenHours: Math.round((lifeDur / 3600) * 10) / 10,
      ...(scope === 'range'
        ? {
            rangeDurationSec: rangeDurationSec || 0,
            rangeListenHours: Math.round(((rangeDurationSec || 0) / 3600) * 10) / 10,
            rangePlays: rangePlayCount || 0,
          }
        : {}),
    });

    // keep sort helpers on object via temporary fields — sort below using scope fields
    (scored[scored.length - 1] as ListeningLeaderboardEntry & { _sortDur: number; _sortPlays: number })._sortDur =
      sortDur;
    (scored[scored.length - 1] as ListeningLeaderboardEntry & { _sortDur: number; _sortPlays: number })._sortPlays =
      sortPlays;
  }

  type Scored = ListeningLeaderboardEntry & { _sortDur?: number; _sortPlays?: number };
  const withSort = scored as Scored[];

  const byListen = [...withSort]
    .filter((u) => includeZeros || (u._sortDur || 0) > 0 || u.totalDurationSec > 0)
    .sort((a, b) => (b._sortDur || 0) - (a._sortDur || 0) || (b._sortPlays || 0) - (a._sortPlays || 0))
    .slice(0, limit)
    .map(({ _sortDur: _d, _sortPlays: _p, ...rest }) => rest);

  const byPlays = [...withSort]
    .filter((u) => includeZeros || (u._sortPlays || 0) > 0 || u.totalPlays > 0)
    .sort((a, b) => (b._sortPlays || 0) - (a._sortPlays || 0) || (b._sortDur || 0) - (a._sortDur || 0))
    .slice(0, limit)
    .map(({ _sortDur: _d, _sortPlays: _p, ...rest }) => rest);

  return {
    scope,
    ...(from && to ? { from, to } : {}),
    generatedAt: Date.now(),
    topByListenTime: byListen,
    topByPlays: byPlays,
    totals: {
      usersScored: withSort.length,
      totalPlays,
      totalDurationSec,
      listenHours: Math.round((totalDurationSec / 3600) * 10) / 10,
    },
  };
}
