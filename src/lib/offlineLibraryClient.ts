import { trackStreamUrl } from './audioPreload';
import { authFetchInit } from './accessToken';

const CACHE_NAME = 'khime-offline-audio-v1';
const LOCAL_META_KEY = 'khime_offline_meta_v1';

export type OfflineAudioQuality = 'original' | 'low';

export type OfflineTrackMeta = {
  trackId: string;
  title: string;
  artist: string;
  album: string;
  durationSeconds: number;
  hasCover: boolean;
  quality: OfflineAudioQuality;
  sizeBytes: number;
  savedAt: number;
};

export type OfflineLibraryChange = {
  trackId: string;
  title: string;
  artist: string;
  album: string;
  catalogSize: number;
  durationSeconds: number;
  hasCover: boolean;
  addedAt: number;
  updatedAt: number;
  removed: boolean;
};

type OfflineLibraryPage = {
  items?: OfflineLibraryChange[];
  nextCursor?: string | null;
};

function readLocalMetaMap(): Record<string, OfflineTrackMeta> {
  try {
    const raw = window.localStorage.getItem(LOCAL_META_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed as Record<string, OfflineTrackMeta>;
    return {};
  } catch {
    return {};
  }
}

function writeLocalMetaMap(map: Record<string, OfflineTrackMeta>): void {
  try {
    window.localStorage.setItem(LOCAL_META_KEY, JSON.stringify(map));
  } catch {
    /* ignore quota errors */
  }
}

export function listLocalOfflineTracks(): OfflineTrackMeta[] {
  const map = readLocalMetaMap();
  return Object.values(map).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
}

export function getLocalOfflineTrackMeta(path: string): OfflineTrackMeta | null {
  if (!path) return null;
  const map = readLocalMetaMap();
  return map[path] || null;
}

export function upsertLocalOfflineMeta(meta: OfflineTrackMeta): void {
  if (!meta?.trackId) return;
  const map = readLocalMetaMap();
  map[meta.trackId] = meta;
  writeLocalMetaMap(map);
}

export function removeLocalOfflineMeta(path: string): void {
  if (!path) return;
  const map = readLocalMetaMap();
  if (path in map) {
    delete map[path];
    writeLocalMetaMap(map);
  }
}

export function clearLocalOfflineMeta(): void {
  writeLocalMetaMap({});
}

export function getOfflineCachedBytesSum(): number {
  const list = listLocalOfflineTracks();
  return list.reduce((sum, item) => sum + (Number(item.sizeBytes) || 0), 0);
}

export async function estimateStorageQuota(): Promise<{ usage: number; quota: number } | null> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      return {
        usage: Number(est.usage) || 0,
        quota: Number(est.quota) || 0,
      };
    }
  } catch {
    /* ignore */
  }
  return null;
}

export async function fetchOfflineTrackIds(): Promise<string[]> {
  const ids: string[] = [];
  let cursor = '';
  for (let page = 0; page < 25; page += 1) {
    const params = new URLSearchParams({ limit: '200' });
    if (cursor) params.set('cursor', cursor);
    const res = await fetch(`/api/user/offline-library?${params}`, authFetchInit());
    if (!res.ok) return ids;
    const data = (await res.json()) as OfflineLibraryPage;
    for (const item of data.items || []) {
      if (item?.trackId && !item.removed) ids.push(item.trackId);
    }
    cursor = data.nextCursor || '';
    if (!cursor) break;
  }
  return ids;
}

export async function syncOfflineChange(change: OfflineLibraryChange): Promise<boolean> {
  try {
    const res = await fetch('/api/user/offline-library/sync', {
      method: 'POST',
      ...authFetchInit({
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ changes: [change] }),
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function cacheTrackAudio(
  path: string,
  quality: OfflineAudioQuality = 'original',
): Promise<{ ok: boolean; sizeBytes: number; quality: OfflineAudioQuality }> {
  if (typeof caches === 'undefined') return { ok: false, sizeBytes: 0, quality };
  const url = trackStreamUrl(path, { quality });
  const res = await fetch(url, authFetchInit());
  if (!res.ok) return { ok: false, sizeBytes: 0, quality };
  const blob = await res.clone().blob();
  const sizeBytes = blob.size || Number(res.headers.get('content-length')) || 0;
  const cache = await caches.open(CACHE_NAME);
  // Drop opposite quality variant to avoid double disk usage
  const oppositeQuality: OfflineAudioQuality = quality === 'low' ? 'original' : 'low';
  await cache.delete(trackStreamUrl(path, { quality: oppositeQuality }));
  await cache.put(url, res);
  return { ok: true, sizeBytes, quality };
}

export async function dropCachedTrack(path: string): Promise<void> {
  removeLocalOfflineMeta(path);
  if (typeof caches === 'undefined') return;
  const cache = await caches.open(CACHE_NAME);
  await Promise.all([
    cache.delete(trackStreamUrl(path, { quality: 'original' })),
    cache.delete(trackStreamUrl(path, { quality: 'low' })),
  ]);
}

export async function clearAllOfflineAudio(): Promise<void> {
  clearLocalOfflineMeta();
  if (typeof caches === 'undefined') return;
  await caches.delete(CACHE_NAME);
}

/** Object URL for a previously cached track. Caller revokes it. */
export async function offlineObjectUrl(path: string): Promise<string | null> {
  if (typeof caches === 'undefined') return null;
  const cache = await caches.open(CACHE_NAME);
  const hit =
    (await cache.match(trackStreamUrl(path, { quality: 'original' }))) ||
    (await cache.match(trackStreamUrl(path, { quality: 'low' })));
  if (!hit) return null;
  const blob = await hit.blob();
  if (!blob.size) return null;
  return URL.createObjectURL(blob);
}

export async function batchCacheTracks(
  tracks: Array<{
    path: string;
    title?: string;
    name?: string;
    artist?: string;
    album?: string;
    duration?: number;
    size?: number;
    hasCover?: boolean;
  }>,
  quality: OfflineAudioQuality,
  options?: {
    signal?: AbortSignal;
    onProgress?: (info: { done: number; total: number; succeeded: number; failed: number; currentTitle: string }) => void;
    onTrackSaved?: (meta: OfflineTrackMeta) => void;
  },
): Promise<{ succeeded: number; failed: number; cancelled: boolean }> {
  const valid = tracks.filter((t) => t?.path);
  const total = valid.length;
  let done = 0;
  let succeeded = 0;
  let failed = 0;

  for (const tr of valid) {
    if (options?.signal?.aborted) {
      return { succeeded, failed, cancelled: true };
    }
    const label = String(tr.title || tr.name || tr.path).trim();
    options?.onProgress?.({ done, total, succeeded, failed, currentTitle: label });
    try {
      const res = await cacheTrackAudio(tr.path, quality);
      if (res.ok) {
        const meta: OfflineTrackMeta = {
          trackId: tr.path,
          title: tr.title || tr.name || '',
          artist: tr.artist || '',
          album: tr.album || '',
          durationSeconds: Number(tr.duration) || 0,
          hasCover: Boolean(tr.hasCover),
          quality: res.quality,
          sizeBytes: res.sizeBytes || Number(tr.size) || 0,
          savedAt: Date.now(),
        };
        upsertLocalOfflineMeta(meta);
        options?.onTrackSaved?.(meta);
        succeeded += 1;
        // Fire-and-forget server library sync if online
        void syncOfflineChange({
          trackId: tr.path,
          title: meta.title,
          artist: meta.artist,
          album: meta.album,
          catalogSize: meta.sizeBytes,
          durationSeconds: meta.durationSeconds,
          hasCover: meta.hasCover,
          addedAt: meta.savedAt,
          updatedAt: meta.savedAt,
          removed: false,
        });
      } else {
        failed += 1;
      }
    } catch {
      failed += 1;
    }
    done += 1;
    options?.onProgress?.({ done, total, succeeded, failed, currentTitle: label });
  }

  return { succeeded, failed, cancelled: false };
}
