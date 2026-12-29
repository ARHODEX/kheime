import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

export type LyricsEntry = {
  text: string;
  kind?: 'plain' | 'synced';
  source?: 'lrclib' | 'lyrics.ovh' | 'manual' | 'import' | null;
  syncedLines?: { time: number; text: string }[];
  rawLrc?: string | null;
  lrclibId?: number | null;
  updatedBy: string;
  updatedAt: number;
  history: { username: string; at: number }[];
};

export type LyricsDoc = { entries: Record<string, LyricsEntry> };

let lyricsDocCache: LyricsDoc | null = null;
let lyricsDocCacheAt = 0;
let lyricsDocExpireTimer: ReturnType<typeof setTimeout> | null = null;
const LYRICS_DOC_CACHE_MS = 5000;

function scheduleLyricsDocExpire(): void {
  if (lyricsDocExpireTimer) clearTimeout(lyricsDocExpireTimer);
  lyricsDocExpireTimer = setTimeout(() => {
    lyricsDocCache = null;
    lyricsDocCacheAt = 0;
    lyricsDocExpireTimer = null;
  }, LYRICS_DOC_CACHE_MS + 250);
  lyricsDocExpireTimer.unref?.();
}

export async function loadLyricsDoc(store: MontiboxDataStore): Promise<LyricsDoc> {
  const now = Date.now();
  if (lyricsDocCache && now - lyricsDocCacheAt < LYRICS_DOC_CACHE_MS) {
    return lyricsDocCache;
  }
  const doc = await store.loadAppDocument<LyricsDoc>('lyrics');
  const normalized = doc && doc.entries ? doc : { entries: {} };
  lyricsDocCache = normalized;
  lyricsDocCacheAt = now;
  scheduleLyricsDocExpire();
  return normalized;
}

export async function saveLyricsDoc(store: MontiboxDataStore, doc: LyricsDoc): Promise<void> {
  await store.saveAppDocument('lyrics', doc);
  lyricsDocCache = doc;
  lyricsDocCacheAt = Date.now();
  scheduleLyricsDocExpire();
}

export function invalidateLyricsDocCache(): void {
  if (lyricsDocExpireTimer) {
    clearTimeout(lyricsDocExpireTimer);
    lyricsDocExpireTimer = null;
  }
  lyricsDocCache = null;
  lyricsDocCacheAt = 0;
}
