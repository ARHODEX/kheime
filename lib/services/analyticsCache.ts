/**
 * Lightweight bounded TTL cache + in-flight deduplication + batched user-row loader
 * used by Admin & Listening Intelligence analytics endpoints to eliminate repeated
 * full-collection sequential scans on dashboard load.
 */

import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

export type LoadedUserEntry = {
  username: string;
  row: Awaited<ReturnType<MontiboxDataStore['getUserRow']>>;
};

const DEFAULT_USER_CACHE_TTL_MS = 20_000;
const DEFAULT_CONCURRENCY = 16;

type CachedUsers = {
  expiresAt: number;
  entries: LoadedUserEntry[];
};

const userRowsCache = new WeakMap<object, CachedUsers>();
const userRowsInflight = new WeakMap<object, Promise<LoadedUserEntry[]>>();

/**
 * Loads all user rows in parallel with bounded concurrency.
 * Shares a single short-TTL snapshot across concurrent analytics endpoints
 * (overview, leaderboards, signups, intelligence) to prevent N+1 storms.
 */
export async function loadAllUserRowsCached(
  store: MontiboxDataStore,
  opts?: { ttlMs?: number; bypass?: boolean; concurrency?: number },
): Promise<LoadedUserEntry[]> {
  const ttlMs = opts?.ttlMs ?? DEFAULT_USER_CACHE_TTL_MS;
  const key = store as unknown as object;
  const now = Date.now();

  if (!opts?.bypass && ttlMs > 0) {
    const cached = userRowsCache.get(key);
    if (cached && cached.expiresAt > now) {
      return cached.entries;
    }
    const pending = userRowsInflight.get(key);
    if (pending) {
      return pending;
    }
  }

  const concurrency = Math.max(1, Math.min(32, opts?.concurrency ?? DEFAULT_CONCURRENCY));
  const job = (async (): Promise<LoadedUserEntry[]> => {
    const names = await store.listUsernames();
    const entries: LoadedUserEntry[] = [];
    for (let i = 0; i < names.length; i += concurrency) {
      const slice = names.slice(i, i + concurrency);
      const batch = await Promise.all(
        slice.map(async (username): Promise<LoadedUserEntry | null> => {
          const row = await store.getUserRow(username).catch(() => null);
          return row ? { username, row } : null;
        }),
      );
      for (const item of batch) {
        if (item) entries.push(item);
      }
    }
    if (ttlMs > 0) {
      userRowsCache.set(key, { expiresAt: Date.now() + ttlMs, entries });
    }
    return entries;
  })();

  userRowsInflight.set(key, job);
  try {
    return await job;
  } finally {
    if (userRowsInflight.get(key) === job) {
      userRowsInflight.delete(key);
    }
  }
}

export function invalidateAnalyticsUserCache(store: MontiboxDataStore): void {
  const key = store as unknown as object;
  userRowsCache.delete(key);
  userRowsInflight.delete(key);
}

/** Simple bounded TTL + in-flight deduplication cache for JSON analytics responses. */
export class AnalyticsResponseCache<T> {
  private entries = new Map<string, { expiresAt: number; value: T }>();
  private inflight = new Map<string, Promise<T>>();
  private readonly maxEntries: number;

  constructor(maxEntries = 64) {
    this.maxEntries = maxEntries;
  }

  async getOrCompute(
    key: string,
    ttlMs: number,
    compute: () => Promise<T>,
    opts?: { bypass?: boolean },
  ): Promise<T> {
    const now = Date.now();
    if (!opts?.bypass) {
      const hit = this.entries.get(key);
      if (hit && hit.expiresAt > now) {
        return hit.value;
      }
      const running = this.inflight.get(key);
      if (running) {
        return running;
      }
    }

    const promise = compute().then((value) => {
      if (this.entries.size >= this.maxEntries) {
        const oldestKey = this.entries.keys().next().value;
        if (oldestKey !== undefined) this.entries.delete(oldestKey);
      }
      this.entries.set(key, { expiresAt: Date.now() + ttlMs, value });
      return value;
    });

    this.inflight.set(key, promise);
    try {
      return await promise;
    } finally {
      if (this.inflight.get(key) === promise) {
        this.inflight.delete(key);
      }
    }
  }

  clear(): void {
    this.entries.clear();
    this.inflight.clear();
  }
}
