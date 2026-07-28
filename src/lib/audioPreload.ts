/** Warm stream URLs for adjacent tracks so skip/next starts with less delay. */

const warmed = new Map<string, HTMLAudioElement>();
const MAX_CACHE = 6;
const prefetchQueue: string[] = [];
const queued = new Set<string>();
let prefetchActive = 0;
const MAX_PREFETCH_CONCURRENT = 1;
const PREFETCH_GAP_MS = 500;

export function trackStreamUrl(path: string): string {
  return `/api/stream?file=${encodeURIComponent(path)}`;
}

function pruneCache(keepPaths: Set<string>) {
  if (warmed.size <= MAX_CACHE) return;
  for (const [path, el] of warmed) {
    if (keepPaths.has(path)) continue;
    el.pause();
    el.removeAttribute('src');
    el.load();
    warmed.delete(path);
  }
}

function drainPrefetchQueue() {
  if (typeof window === 'undefined') return;
  while (prefetchActive < MAX_PREFETCH_CONCURRENT && prefetchQueue.length > 0) {
    const p = prefetchQueue.shift()!;
    queued.delete(p);
    if (warmed.has(p)) continue;
    prefetchActive += 1;
    window.setTimeout(() => {
      try {
        const streamUrl = trackStreamUrl(p);
        
        // 1. Force network fetch for mobile browsers that ignore <audio preload="auto">
        fetch(streamUrl, {
          headers: { Range: 'bytes=0-600000' } // fetch first ~600KB
        }).catch(() => {});

        // 2. Standard audio object warm-up for desktop browsers
        const audio = new Audio();
        audio.preload = 'auto';
        audio.muted = true;
        audio.src = streamUrl;
        audio.load();
        
        warmed.set(p, audio);
        pruneCache(new Set(warmed.keys()));
      } finally {
        prefetchActive -= 1;
        drainPrefetchQueue();
      }
    }, PREFETCH_GAP_MS);
  }
}

function schedulePrefetch(path: string | undefined | null): void {
  const p = String(path || '').trim();
  if (!p || warmed.has(p) || queued.has(p)) return;
  queued.add(p);
  prefetchQueue.push(p);
  drainPrefetchQueue();
}

export function preloadTrackStream(path: string | undefined | null): void {
  schedulePrefetch(path);
}

/** Stagger warm-up for the first tracks in a playlist (weak-network friendly). */
export function preloadPlaylistTracks(paths: string[], limit = 3): void {
  if (typeof window === 'undefined') return;
  paths.slice(0, limit).forEach((path, i) => {
    window.setTimeout(() => schedulePrefetch(path), i * 700);
  });
}

export function preloadAdjacentTracks(paths: {
  current?: string | null;
  next?: string | null;
  prev?: string | null;
}): void {
  const keep = new Set<string>();
  if (paths.current) keep.add(paths.current);
  if (paths.next) schedulePrefetch(paths.next);
  if (paths.prev) schedulePrefetch(paths.prev);
  if (paths.next) keep.add(paths.next);
  if (paths.prev) keep.add(paths.prev);
  pruneCache(keep);
}
