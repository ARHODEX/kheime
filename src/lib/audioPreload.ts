/**
 * Smart, network-aware audio & cover preloader for seamless next-track transitions
 * on weak or mobile networks without wasting bandwidth on rapid skips.
 */

type NetworkInfoLike = {
  saveData?: boolean;
  effectiveType?: 'slow-2g' | '2g' | '3g' | '4g' | string;
};

export type DataSaverMode = 'off' | 'auto' | 'on';

const DATA_SAVER_STORAGE_KEY = 'khime_data_saver';
const dataSaverListeners = new Set<() => void>();

export function getDataSaverMode(): DataSaverMode {
  if (typeof window === 'undefined') return 'auto';
  try {
    const raw = window.localStorage.getItem(DATA_SAVER_STORAGE_KEY);
    if (raw === 'on' || raw === 'off' || raw === 'auto') return raw;
  } catch {
    /* ignore */
  }
  return 'auto';
}

export function isDataSaverActive(): boolean {
  const mode = getDataSaverMode();
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  if (typeof navigator === 'undefined') return false;
  const conn = (navigator as unknown as { connection?: NetworkInfoLike }).connection;
  if (conn?.saveData) return true;
  const eff = String(conn?.effectiveType || '').toLowerCase();
  return eff === 'slow-2g' || eff === '2g' || eff === '3g';
}

export function setDataSaverMode(mode: DataSaverMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DATA_SAVER_STORAGE_KEY, mode);
  } catch {
    /* ignore */
  }
  warmed.clear();
  warmedRanges.clear();
  clearPreloadQueue();
  for (const cb of dataSaverListeners) {
    try { cb(); } catch { /* ignore */ }
  }
}

export function subscribeDataSaver(cb: () => void): () => void {
  dataSaverListeners.add(cb);
  return () => {
    dataSaverListeners.delete(cb);
  };
}

const warmed = new Map<string, HTMLAudioElement>();
const warmedRanges = new Set<string>();
const warmedCovers = new Set<string>();
const warmedLyrics = new Set<string>();
const MAX_CACHE = 4;
const prefetchQueue: string[] = [];
const queued = new Set<string>();
let prefetchActive = 0;
const MAX_PREFETCH_CONCURRENT = 1;
const PREFETCH_GAP_MS = 350;

export function trackStreamUrl(path: string, opts?: { quality?: 'low' | 'original' }): string {
  const useLow = opts?.quality === 'low' || (!opts?.quality && isDataSaverActive());
  return `/api/stream?file=${encodeURIComponent(path)}${useLow ? '&quality=low' : ''}`;
}

function getNetworkProfile(): { allowPrefetch: boolean; rangeBytesEnd: number; preloadAudioTag: boolean } {
  if (typeof navigator === 'undefined') {
    return { allowPrefetch: true, rangeBytesEnd: 524287, preloadAudioTag: true };
  }
  if (navigator.onLine === false) {
    return { allowPrefetch: false, rangeBytesEnd: 0, preloadAudioTag: false };
  }
  if (isDataSaverActive()) {
    // Under Data Saver: skip full <audio> element preloads and only warm a tiny 64KB header when online
    return { allowPrefetch: getDataSaverMode() !== 'on', rangeBytesEnd: 65535, preloadAudioTag: false };
  }
  const conn = (navigator as unknown as { connection?: NetworkInfoLike }).connection;
  if (conn?.saveData) {
    return { allowPrefetch: false, rangeBytesEnd: 0, preloadAudioTag: false };
  }
  const eff = String(conn?.effectiveType || '').toLowerCase();
  if (eff === 'slow-2g' || eff === '2g') {
    // Warm header + ~256 KB so weak links start immediately without choking current playback
    return { allowPrefetch: true, rangeBytesEnd: 262143, preloadAudioTag: false };
  }
  if (eff === '3g') {
    return { allowPrefetch: true, rangeBytesEnd: 524287, preloadAudioTag: true };
  }
  return { allowPrefetch: true, rangeBytesEnd: 786431, preloadAudioTag: true };
}

function pruneCache(keepPaths: Set<string>) {
  if (warmed.size <= MAX_CACHE) return;
  for (const [path, el] of warmed) {
    if (keepPaths.has(path)) continue;
    try {
      el.pause();
      el.removeAttribute('src');
      el.load();
    } catch {
      /* ignore */
    }
    warmed.delete(path);
    if (warmed.size <= MAX_CACHE) break;
  }
  if (warmedRanges.size > 24) {
    const excess = warmedRanges.size - 16;
    let i = 0;
    for (const key of warmedRanges) {
      warmedRanges.delete(key);
      i += 1;
      if (i >= excess) break;
    }
  }
  if (warmedCovers.size > 40) {
    warmedCovers.clear();
  }
  if (warmedLyrics.size > 40) {
    warmedLyrics.clear();
  }
}

export function preloadCoverArt(path: string | undefined | null): void {
  if (typeof window === 'undefined') return;
  const p = String(path || '').trim();
  if (!p || warmedCovers.has(p)) return;
  const profile = getNetworkProfile();
  if (!profile.allowPrefetch) return;
  warmedCovers.add(p);

  try {
    const coverImg = new Image();
    coverImg.decoding = 'async';
    coverImg.referrerPolicy = 'no-referrer';
    coverImg.src = `/api/cover?file=${encodeURIComponent(p)}`;
  } catch {
    /* ignore */
  }
}

export function preloadTrackLyrics(path: string | undefined | null): void {
  if (typeof window === 'undefined') return;
  const p = String(path || '').trim();
  if (!p || warmedLyrics.has(p)) return;
  const profile = getNetworkProfile();
  if (!profile.allowPrefetch || !profile.preloadAudioTag) return;
  warmedLyrics.add(p);

  try {
    void fetch(`/api/lyrics?path=${encodeURIComponent(p)}`, {
      credentials: 'include',
    }).catch(() => {
      warmedLyrics.delete(p);
    });
  } catch {
    /* ignore */
  }
}

function drainPrefetchQueue() {
  if (typeof window === 'undefined') return;
  while (prefetchActive < MAX_PREFETCH_CONCURRENT && prefetchQueue.length > 0) {
    const p = prefetchQueue.shift()!;
    queued.delete(p);
    if (warmed.has(p) && warmedRanges.has(p)) continue;

    const profile = getNetworkProfile();
    if (!profile.allowPrefetch) continue;

    prefetchActive += 1;
    window.setTimeout(() => {
      try {
        const streamUrl = trackStreamUrl(p);

        if (!warmedRanges.has(p)) {
          warmedRanges.add(p);
          void fetch(streamUrl, {
            headers: { Range: `bytes=0-${profile.rangeBytesEnd}` },
          }).catch(() => {
            warmedRanges.delete(p);
          });
        }

        if (profile.preloadAudioTag && !warmed.has(p)) {
          const audio = new Audio();
          audio.preload = 'auto';
          audio.muted = true;
          audio.src = streamUrl;
          audio.load();
          warmed.set(p, audio);
        }

        preloadCoverArt(p);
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
  if (!p || queued.has(p)) return;
  if (warmed.has(p) && warmedRanges.has(p)) return;
  queued.add(p);
  prefetchQueue.push(p);
  drainPrefetchQueue();
}

export function clearPreloadQueue(): void {
  prefetchQueue.length = 0;
  queued.clear();
}

export function preloadTrackStream(path: string | undefined | null): void {
  schedulePrefetch(path);
}

/** Stagger warm-up for the first tracks in a playlist (weak-network friendly). */
export function preloadPlaylistTracks(paths: string[], limit = 2): void {
  if (typeof window === 'undefined') return;
  const profile = getNetworkProfile();
  if (!profile.allowPrefetch) return;
  paths.slice(0, limit).forEach((path, i) => {
    window.setTimeout(() => schedulePrefetch(path), i * 800);
  });
}

export function preloadNextTrackBundle(opts: {
  current?: string | null;
  next?: string | null;
}): void {
  const keep = new Set<string>();
  if (opts.current) keep.add(opts.current);
  if (opts.next) {
    keep.add(opts.next);
    schedulePrefetch(opts.next);
    preloadCoverArt(opts.next);
    preloadTrackLyrics(opts.next);
  }
  pruneCache(keep);
}

export function preloadAdjacentTracks(paths: {
  current?: string | null;
  next?: string | null;
  prev?: string | null;
}): void {
  const keep = new Set<string>();
  if (paths.current) keep.add(paths.current);
  if (paths.next) {
    keep.add(paths.next);
    schedulePrefetch(paths.next);
  }
  if (paths.prev) keep.add(paths.prev);
  pruneCache(keep);
}
