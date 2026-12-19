import type { Express } from 'express';
import { meili, LYRICS_INDEX, ARTISTS_INDEX } from '../services/meiliClient';
import { sanitizeHighlightHtml } from '../../src/shared/highlightHtml';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { recordProductEvent } from '../services/productAnalytics';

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

export function registerUnifiedMeiliSearchRoutes(app: Express, store?: MontiboxDataStore) {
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

    try {
      const [trackResults, artistResults] = await Promise.all([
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
      ]);

      const result = {
        tracks: (trackResults.hits || []).map(sanitizeSearchHit),
        artists: artistResults.hits,
        total: (trackResults as { estimatedTotalHits?: number }).estimatedTotalHits ?? 0,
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
    } catch (err) {
      console.error('[search/meili]', err);
      res.status(503).json({ error: 'search_unavailable', tracks: [], artists: [], total: 0, query: q });
    }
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

    try {
      const results = await meili.index(LYRICS_INDEX).search(q, {
        limit,
        offset,
        attributesToSearchOn: ['title', 'artist', 'lyrics'],
        attributesToHighlight: ['lyrics'],
        highlightPreTag: '<mark>',
        highlightPostTag: '</mark>',
        attributesToCrop: ['lyrics'],
        cropLength: 30,
      });
      const result = {
        hits: (results.hits || []).map(sanitizeSearchHit),
        total: results.estimatedTotalHits ?? 0,
        query: q,
      };
      setCached(cacheKey, result);
      res.json(result);
    } catch (err) {
      console.error('[search/lyrics]', err);
      res.status(503).json({ error: 'search_unavailable', hits: [], total: 0, query: q });
    }
  });
}
