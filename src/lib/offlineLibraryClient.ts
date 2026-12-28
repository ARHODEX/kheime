import { trackStreamUrl } from './audioPreload';
import { authFetchInit } from './accessToken';

const CACHE_NAME = 'khime-offline-audio-v1';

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
  const res = await fetch('/api/user/offline-library/sync', {
    method: 'POST',
    ...authFetchInit({
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ changes: [change] }),
    }),
  });
  return res.ok;
}

export async function cacheTrackAudio(path: string): Promise<boolean> {
  if (typeof caches === 'undefined') return false;
  const url = trackStreamUrl(path);
  const res = await fetch(url, authFetchInit());
  if (!res.ok) return false;
  const cache = await caches.open(CACHE_NAME);
  await cache.put(url, res);
  return true;
}

export async function dropCachedTrack(path: string): Promise<void> {
  if (typeof caches === 'undefined') return;
  const cache = await caches.open(CACHE_NAME);
  await Promise.all([
    cache.delete(trackStreamUrl(path, { quality: 'original' })),
    cache.delete(trackStreamUrl(path, { quality: 'low' })),
  ]);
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
