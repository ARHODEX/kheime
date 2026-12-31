import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { atomicMutateAppDocument } from '../persistence/atomicDocHelper';

export type SyncedLyricsItem = {
  time: number;
  endTime?: number;
  text: string;
  isInstrumental?: boolean;
};

export type LyricsEntry = {
  text: string;
  kind?: 'plain' | 'synced';
  source?: 'lrclib' | 'lyrics.ovh' | 'manual' | 'import' | 'gemini_ai' | 'manager' | null;
  syncedLines?: SyncedLyricsItem[];
  rawLrc?: string | null;
  lrclibId?: number | null;
  updatedBy: string;
  updatedAt: number;
  history: { username: string; at: number }[];
};

export type LyricsDoc = { entries: Record<string, LyricsEntry> };

export type LyricsInvalidationListener = (doc: LyricsDoc | null) => void;

let lyricsDocCache: LyricsDoc | null = null;
let lyricsDocCacheAt = 0;
let lyricsDocExpireTimer: ReturnType<typeof setTimeout> | null = null;
const LYRICS_DOC_CACHE_MS = 2500;

const invalidationListeners = new Set<LyricsInvalidationListener>();

function notifyListeners(doc: LyricsDoc | null): void {
  for (const listener of invalidationListeners) {
    try {
      listener(doc);
    } catch {
      /* listener errors must not break store invalidation */
    }
  }
}

/**
 * Registers a listener invoked whenever the canonical `'lyrics'` document cache
 * is invalidated or updated (used by `server.ts` metadata maps).
 */
export function registerLyricsInvalidationListener(listener: LyricsInvalidationListener): () => void {
  invalidationListeners.add(listener);
  return () => invalidationListeners.delete(listener);
}

function scheduleLyricsDocExpire(): void {
  if (lyricsDocExpireTimer) clearTimeout(lyricsDocExpireTimer);
  lyricsDocExpireTimer = setTimeout(() => {
    lyricsDocCache = null;
    lyricsDocCacheAt = 0;
    lyricsDocExpireTimer = null;
  }, LYRICS_DOC_CACHE_MS + 250);
  lyricsDocExpireTimer.unref?.();
}

function normalizeLyricsDoc(raw: unknown): LyricsDoc {
  const entries =
    raw && typeof raw === 'object' && (raw as { entries?: unknown }).entries && typeof (raw as { entries?: unknown }).entries === 'object'
      ? { ...((raw as { entries: Record<string, LyricsEntry> }).entries) }
      : {};
  return { entries };
}

export async function loadLyricsDoc(
  store: MontiboxDataStore,
  opts?: { bypassCache?: boolean },
): Promise<LyricsDoc> {
  const now = Date.now();
  if (!opts?.bypassCache && lyricsDocCache && now - lyricsDocCacheAt < LYRICS_DOC_CACHE_MS) {
    return lyricsDocCache;
  }
  const raw = await store.loadAppDocument<LyricsDoc>('lyrics');
  const normalized = normalizeLyricsDoc(raw);
  lyricsDocCache = normalized;
  lyricsDocCacheAt = Date.now();
  notifyListeners(normalized);
  scheduleLyricsDocExpire();
  return normalized;
}

export async function saveLyricsDoc(store: MontiboxDataStore, doc: LyricsDoc): Promise<void> {
  const normalized = normalizeLyricsDoc(doc);
  try {
    await store.saveAppDocument('lyrics', normalized);
    lyricsDocCache = normalized;
    lyricsDocCacheAt = Date.now();
    scheduleLyricsDocExpire();
    notifyListeners(normalized);
  } catch (err) {
    invalidateLyricsDocCache();
    throw err;
  }
}

export function invalidateLyricsDocCache(): void {
  if (lyricsDocExpireTimer) {
    clearTimeout(lyricsDocExpireTimer);
    lyricsDocExpireTimer = null;
  }
  lyricsDocCache = null;
  lyricsDocCacheAt = 0;
  notifyListeners(null);
}

export type LyricsMutationVerifySpec = {
  key: string;
  expectedUpdatedAt: number | null;
};

/**
 * Canonical, cross-process atomic read-modify-write for `'lyrics'` document:
 * - Serialized across in-process callers and cross-process via Mongo CAS / OS file lock.
 * - Always clones entries from fresh persistent state inside retry loops (never mutates stale cache).
 * - Verifies persisted state via explicit readback when `verify` specs are provided.
 * - Synchronously refreshes/invalidates the unified cache & metadata listeners on success; clears cache on failure.
 */
export async function mutateLyricsDoc<T = LyricsDoc>(
  store: MontiboxDataStore,
  mutator: (doc: LyricsDoc) =>
    | Promise<{ doc: LyricsDoc; result: T; changed?: boolean; verify?: LyricsMutationVerifySpec[] }>
    | { doc: LyricsDoc; result: T; changed?: boolean; verify?: LyricsMutationVerifySpec[] },
): Promise<T> {
  let verifySpecs: LyricsMutationVerifySpec[] = [];
  let wrote = false;
  let persistedDoc: LyricsDoc | null = null;

  try {
    const out = await atomicMutateAppDocument<LyricsDoc, T>(store, 'lyrics', async (current) => {
      const fresh = normalizeLyricsDoc(current);
      // Reset per-attempt verification specs before running mutator (CAS retries re-run mutator)
      verifySpecs = [];
      const res = await mutator(fresh);
      const changed = res.changed !== false;
      wrote = changed;
      const nextDoc = normalizeLyricsDoc(res.doc);
      persistedDoc = nextDoc;
      if (Array.isArray(res.verify)) {
        verifySpecs = res.verify;
      }
      return {
        next: nextDoc,
        result: res.result,
        write: changed,
      };
    });

    if (wrote) {
      // Explicit readback verification from backing store (never trusted blindly)
      const readbackRaw = await store.loadAppDocument<LyricsDoc>('lyrics');
      const readbackDoc = normalizeLyricsDoc(readbackRaw);

      for (const spec of verifySpecs) {
        const entry = readbackDoc.entries[spec.key];
        if (spec.expectedUpdatedAt === null) {
          if (entry) {
            throw new Error(`تأیید حذف متن برای «${spec.key}» در پایگاه داده ناموفق بود.`);
          }
        } else {
          if (!entry || Number(entry.updatedAt) < spec.expectedUpdatedAt) {
            throw new Error(`تأیید نوشتن نهایی متن برای «${spec.key}» در پایگاه داده ناموفق بود.`);
          }
        }
      }

      const finalDoc = readbackDoc || persistedDoc || { entries: {} };
      lyricsDocCache = finalDoc;
      lyricsDocCacheAt = Date.now();
      scheduleLyricsDocExpire();
      notifyListeners(finalDoc);
    }

    return out;
  } catch (err) {
    invalidateLyricsDocCache();
    throw err;
  }
}
