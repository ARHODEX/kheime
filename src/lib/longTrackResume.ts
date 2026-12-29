import { authFetchInit } from './accessToken';

export interface LocalLongTrackProgress {
  key: string;
  path: string;
  trackId?: string;
  title?: string;
  artist?: string;
  positionSec: number;
  durationSec: number;
  updatedAt: number;
}

const STORAGE_KEY = 'khime:longTrackResume:v1';
export const LONG_TRACK_MIN_DURATION_SEC = 180;
export const LONG_TRACK_MIN_POSITION_SEC = 10;
export const LONG_TRACK_END_MARGIN_SEC = 15;
const MAX_ENTRIES = 50;
const TTL_MS = 45 * 24 * 60 * 60 * 1000;

let lastSyncSentAt = 0;
let lastSyncKey = '';

function progressKeyFor(track: { path?: string; trackId?: string }): string {
  return String(track.trackId || track.path || '').trim();
}

function readMap(): Record<string, LocalLongTrackProgress> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, LocalLongTrackProgress>;
    if (!parsed || typeof parsed !== 'object') return {};
    const cutoff = Date.now() - TTL_MS;
    const out: Record<string, LocalLongTrackProgress> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.path === 'string' && v.updatedAt >= cutoff) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeMap(map: Record<string, LocalLongTrackProgress>): void {
  if (typeof window === 'undefined') return;
  try {
    const pruned = Object.values(map)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_ENTRIES);
    const out: Record<string, LocalLongTrackProgress> = {};
    for (const item of pruned) out[item.key] = item;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(out));
  } catch {
    /* quota or private mode */
  }
}

export function formatResumeTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function getLongTrackProgress(track: { path?: string; trackId?: string } | null | undefined): LocalLongTrackProgress | null {
  if (!track) return null;
  const map = readMap();
  const primary = progressKeyFor(track);
  const entry = (primary && map[primary]) || (track.path ? map[track.path] : undefined) || null;
  if (!entry) return null;
  if (entry.durationSec < LONG_TRACK_MIN_DURATION_SEC) return null;
  if (entry.positionSec < LONG_TRACK_MIN_POSITION_SEC) return null;
  if (entry.durationSec - entry.positionSec < LONG_TRACK_END_MARGIN_SEC) return null;
  return entry;
}

export function saveLongTrackProgress(
  track: { path: string; trackId?: string; title?: string; name?: string; artist?: string },
  positionSec: number,
  durationSec: number,
  opts?: { authenticated?: boolean; forceSync?: boolean },
): void {
  if (!track?.path || !Number.isFinite(durationSec) || !Number.isFinite(positionSec)) return;
  if (durationSec < LONG_TRACK_MIN_DURATION_SEC) return;

  const key = progressKeyFor(track);
  if (!key) return;

  if (durationSec - positionSec < LONG_TRACK_END_MARGIN_SEC) {
    clearLongTrackProgress(track, { authenticated: opts?.authenticated });
    return;
  }
  if (positionSec < LONG_TRACK_MIN_POSITION_SEC) return;

  const entry: LocalLongTrackProgress = {
    key,
    path: track.path,
    ...(track.trackId ? { trackId: track.trackId } : {}),
    title: track.title || track.name,
    artist: track.artist,
    positionSec: Math.round(positionSec * 10) / 10,
    durationSec: Math.round(durationSec * 10) / 10,
    updatedAt: Date.now(),
  };

  const map = readMap();
  map[key] = entry;
  writeMap(map);

  if (!opts?.authenticated) return;
  const now = Date.now();
  if (!opts.forceSync && lastSyncKey === key && now - lastSyncSentAt < 10_000) {
    return;
  }
  lastSyncSentAt = now;
  lastSyncKey = key;
  void fetch('/api/user/playback-progress', authFetchInit({
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry),
  })).catch(() => undefined);
}

export function clearLongTrackProgress(
  track: { path?: string; trackId?: string } | null | undefined,
  opts?: { authenticated?: boolean },
): void {
  if (!track) return;
  const map = readMap();
  const keysToClear = [progressKeyFor(track), track.path || ''].filter(Boolean);
  let changed = false;
  for (const k of keysToClear) {
    if (map[k]) {
      delete map[k];
      changed = true;
    }
  }
  if (changed) writeMap(map);
  if (opts?.authenticated && keysToClear[0]) {
    void fetch(`/api/user/playback-progress/${encodeURIComponent(keysToClear[0])}`, authFetchInit({
      method: 'DELETE',
    })).catch(() => undefined);
  }
}

export async function hydrateLongTrackProgressFromServer(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    const res = await fetch('/api/user/playback-progress', authFetchInit());
    if (!res.ok) return;
    const data = (await res.json()) as { entries?: Record<string, LocalLongTrackProgress> };
    if (!data?.entries || typeof data.entries !== 'object') return;
    const merged = readMap();
    for (const [k, remote] of Object.entries(data.entries)) {
      if (!remote || typeof remote.path !== 'string') continue;
      const local = merged[k];
      if (!local || (remote.updatedAt || 0) > (local.updatedAt || 0)) {
        merged[k] = remote;
      }
    }
    writeMap(merged);
  } catch {
    /* ignore offline errors */
  }
}

export function getLatestResumableLongTrack(): LocalLongTrackProgress | null {
  const map = readMap();
  const list = Object.values(map)
    .filter(
      (e) =>
        e.durationSec >= LONG_TRACK_MIN_DURATION_SEC &&
        e.positionSec >= LONG_TRACK_MIN_POSITION_SEC &&
        e.durationSec - e.positionSec >= LONG_TRACK_END_MARGIN_SEC,
    )
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return list[0] || null;
}

const LAST_PLAYED_KEY = 'khime:lastPlayedTrack:v1';

export interface LastPlayedTrackSnapshot {
  path: string;
  name?: string;
  title?: string;
  artist?: string;
  artists?: string[];
  album?: string;
  duration?: number;
  hasCover?: boolean;
  trackId?: string;
  slug?: string;
  positionSec: number;
  updatedAt: number;
}

let lastSnapshotWriteAt = 0;
let lastSnapshotPath = '';

export function saveLastPlayedTrack(
  track: {
    path: string;
    name?: string;
    title?: string;
    artist?: string;
    artists?: string[];
    album?: string;
    duration?: number;
    hasCover?: boolean;
    trackId?: string;
    slug?: string;
  } | null | undefined,
  positionSec: number,
  durationSec?: number,
  force = false,
): void {
  if (typeof window === 'undefined' || !track?.path) return;
  const now = Date.now();
  if (!force && lastSnapshotPath === track.path && now - lastSnapshotWriteAt < 2500) {
    return;
  }
  lastSnapshotWriteAt = now;
  lastSnapshotPath = track.path;
  const dur =
    typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0
      ? Math.round(durationSec * 10) / 10
      : typeof track.duration === 'number' && Number.isFinite(track.duration) && track.duration > 0
        ? track.duration
        : undefined;
  const pos = Number.isFinite(positionSec) && positionSec > 0 ? Math.round(positionSec * 10) / 10 : 0;
  const snap: LastPlayedTrackSnapshot = {
    path: track.path,
    ...(track.name ? { name: track.name } : {}),
    ...(track.title ? { title: track.title } : {}),
    ...(track.artist ? { artist: track.artist } : {}),
    ...(Array.isArray(track.artists) && track.artists.length ? { artists: track.artists } : {}),
    ...(track.album ? { album: track.album } : {}),
    ...(dur != null ? { duration: dur } : {}),
    ...(track.hasCover != null ? { hasCover: Boolean(track.hasCover) } : {}),
    ...(track.trackId ? { trackId: track.trackId } : {}),
    ...(track.slug ? { slug: track.slug } : {}),
    positionSec: dur != null && dur - pos < 5 ? 0 : pos,
    updatedAt: now,
  };
  try {
    window.localStorage.setItem(LAST_PLAYED_KEY, JSON.stringify(snap));
  } catch {
    /* quota or private mode */
  }
}

export function loadLastPlayedTrack(): LastPlayedTrackSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LAST_PLAYED_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LastPlayedTrackSnapshot;
    if (!parsed || typeof parsed.path !== 'string' || !parsed.path.trim()) return null;
    if (typeof parsed.updatedAt === 'number' && Date.now() - parsed.updatedAt > TTL_MS) return null;
    return {
      ...parsed,
      positionSec: Number.isFinite(parsed.positionSec) && parsed.positionSec > 0 ? parsed.positionSec : 0,
    };
  } catch {
    return null;
  }
}

export function clearLastPlayedTrack(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(LAST_PLAYED_KEY);
  } catch {
    /* ignore */
  }
}

