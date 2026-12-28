import type { Express } from 'express';
import { meili, LYRICS_INDEX, ARTISTS_INDEX } from '../services/meiliClient';
import { sanitizeHighlightHtml } from '../../src/shared/highlightHtml';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { recordProductEvent } from '../services/productAnalytics';
import { searchLyricsLocally } from '../services/lyricsSearchFallback';
import type { LyricsDoc } from '../services/lyricsStore';

function sanitizeSearchHit(hit: unknown): unknown {
  if (!hit || typeof hit !== 'object') return hit;
  const row = hit as Record<string, unknown>;
  const formatted = row._formatted;
  if (!formatted || typeof formatted !== 'object') return hit;
  const next: Record<string, unknown> = { ...(formatted as Record<string, unknown>) };
  for (const key of ['lyrics', 'title', 'artist']) {
    if (typeof next[key] === 'string') next[key] = sanitizeHighlightHtml(next[key]);
  }
  return { ...row, _formatted: next };
}

const searchCache = new Map<string, { data: unknown; ts: number }>();
const SEARCH_TTL = 30_000;

function getCached(key: string): unknown | null {
  const entry = searchCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > SEARCH_TTL) { searchCache.delete(key); return null; }
  return entry.data;
}

function setCached(key: string, data: unknown) {
  if (searchCache.size >= 200) searchCache.clear();
  searchCache.set(key, { data, ts: Date.now() });
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('meili_timeout')), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

export type UnifiedMeiliSearchDeps = {
  getMusicIndex?: () => Record<string, unknown>[];
  loadLyricsDoc?: () => Promise<LyricsDoc>;
};

export function registerUnifiedMeiliSearchRoutes(
  app: Express,
  store?: MontiboxDataStore,
  deps?: UnifiedMeiliSearchDeps,
) {
  // Primary unified endpoint
  app.get('/api/search/meili', async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q || q.length < 2) {
      return res.json({ tracks: [], artists: [], total: 0, query: q });
    }

    const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 50);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const type = String(req.query.type || 'all');
    const cacheKey = `${q}:${limit}:${offset}:${type}`;

    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    let meiliTracks: unknown[] = [];
    let meiliArtists: unknown[] = [];
    let meiliTotal = 0;
    let meiliOk = false;

    try {
      const [trackResults, artistResults] = await withTimeout(
        Promise.all([
          type === 'artists'
            ? Promise.resolve({ hits: [], estimatedTotalHits: 0 })
            : meili.index(LYRICS_INDEX).search(q, {
                limit,
                offset,
                attributesToSearchOn: ['title', 'artist', 'lyrics'],
                attributesToHighlight: ['lyrics', 'title'],
                highlightPreTag: '<mark>',
                highlightPostTag: '</mark>',
                attributesToCrop: ['lyrics'],
                cropLength: 20,
              }),
          type === 'tracks'
            ? Promise.resolve({ hits: [] })
            : meili.index(ARTISTS_INDEX).search(q, { limit: 5 }),
        ]),
        750,
      );
      meiliTracks = (trackResults.hits || []).map(sanitizeSearchHit);
      meiliArtists = artistResults.hits || [];
      meiliTotal = (trackResults as { estimatedTotalHits?: number }).estimatedTotalHits ?? meiliTracks.length;
      meiliOk = true;
    } catch {
      meiliOk = false;
    }

    let finalTracks = meiliTracks;
    let finalTotal = meiliTotal;

    // Seamless Persian-normalized local lyrics fallback whenever Meili is offline or returns no snippet hits
    if (type !== 'artists' && store && (!meiliOk || meiliTracks.length === 0)) {
      const local = await searchLyricsLocally({
        query: q,
        limit,
        offset,
        store,
        musicIndex: deps?.getMusicIndex ? deps.getMusicIndex() : [],
        loadLyricsDoc: deps?.loadLyricsDoc,
      }).catch(() => ({ hits: [], total: 0 }));

      if (local.hits.length > 0) {
        finalTracks = local.hits.map(sanitizeSearchHit);
        finalTotal = local.total;
      }
    }

    const result = {
      tracks: finalTracks,
      artists: meiliArtists,
      total: finalTotal,
      query: q,
    };
    setCached(cacheKey, result);
    if (store) {
      const hitCount =
        (Array.isArray(result.tracks) ? result.tracks.length : 0) +
        (Array.isArray(result.artists) ? result.artists.length : 0);
      void recordProductEvent(store, {
        event: 'search_performed',
        req,
        username: req.session?.user?.username || null,
        query: q,
        resultCount: hitCount,
        path: '/search',
      }).catch(() => undefined);
    }
    res.json(result);
  });

  // Backward-compat alias — tracks only, with hits[] shape
  app.get('/api/search/lyrics', async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q || q.length < 2) return res.json({ hits: [], total: 0, query: q });

    const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 50);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const cacheKey = `lyrics:${q}:${limit}:${offset}`;

    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    let hits: unknown[] = [];
    let total = 0;

    try {
      const results = await withTimeout(
        meili.index(LYRICS_INDEX).search(q, {
          limit,
          offset,
          attributesToSearchOn: ['title', 'artist', 'lyrics'],
          attributesToHighlight: ['lyrics'],
          highlightPreTag: '<mark>',
          highlightPostTag: '</mark>',
          attributesToCrop: ['lyrics'],
          cropLength: 30,
        }),
        750,
      );
      hits = (results.hits || []).map(sanitizeSearchHit);
      total = results.estimatedTotalHits ?? hits.length;
    } catch {
      hits = [];
    }

    if (hits.length === 0 && store) {
      const local = await searchLyricsLocally({
        query: q,
        limit,
        offset,
        store,
        musicIndex: deps?.getMusicIndex ? deps.getMusicIndex() : [],
        loadLyricsDoc: deps?.loadLyricsDoc,
      }).catch(() => ({ hits: [], total: 0 }));
      hits = local.hits.map(sanitizeSearchHit);
      total = local.total;
    }

    const result = { hits, total, query: q };
    setCached(cacheKey, result);
    res.json(result);
  });
}
