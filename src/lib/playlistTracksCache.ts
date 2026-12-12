/** In-memory playlist track list cache — dedupes concurrent fetches. */

type CacheEntry = { tracks: unknown[]; fetchedAt: number };

const CACHE = new Map<string, CacheEntry>();
const INFLIGHT = new Map<string, Promise<unknown[]>>();

const TTL_MS = 12 * 60 * 1000;

export function buildPlaylistTracksCacheKey(pl: {
  id?: string;
  name?: string;
  owner?: string;
  catalogRef?: string;
  path?: string;
}): string {
  const parts = [
    pl.owner || '',
    pl.id || pl.name || '',
    pl.catalogRef || '',
    pl.path || '',
  ];
  return parts.join('|');
}

export function getCachedPlaylistTracks(key: string): unknown[] | null {
  const hit = CACHE.get(key);
  if (!hit) return null;
  if (Date.now() - hit.fetchedAt > TTL_MS) {
    CACHE.delete(key);
    return null;
  }
  return hit.tracks;
}

export function setCachedPlaylistTracks(key: string, tracks: unknown[]): void {
  CACHE.set(key, { tracks, fetchedAt: Date.now() });
}

export function invalidatePlaylistTracksCache(prefix?: string): void {
  if (!prefix) {
    CACHE.clear();
    return;
  }
  for (const key of CACHE.keys()) {
    if (key.startsWith(prefix)) CACHE.delete(key);
  }
}

/** Returns cached tracks immediately; dedupes parallel network loads for the same key. */
export async function fetchPlaylistTracksCached<T = unknown[]>(
  key: string,
  loader: () => Promise<T>,
): Promise<T> {
  const cached = getCachedPlaylistTracks(key);
  if (cached) return cached as T;

  const pending = INFLIGHT.get(key);
  if (pending) return pending as Promise<T>;

  const promise = loader()
    .then((tracks) => {
      setCachedPlaylistTracks(key, tracks as unknown[]);
      INFLIGHT.delete(key);
      return tracks;
    })
    .catch((err) => {
      INFLIGHT.delete(key);
      throw err;
    });

  INFLIGHT.set(key, promise as Promise<unknown[]>);
  return promise;
}
