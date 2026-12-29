import type { Express } from 'express';
import { meili, LYRICS_INDEX, ARTISTS_INDEX } from '../services/meiliClient';
import { sanitizeHighlightHtml } from '../../src/shared/highlightHtml';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { recordProductEvent } from '../services/productAnalytics';
import { searchLyricsLocally } from '../services/lyricsSearchFallback';
import type { LyricsDoc } from '../services/lyricsStore';
import {
  highlightWholeTokensPersian,
  parseSmartQuery,
  scoreFieldAgainstQuery,
  scoreTrackAgainstQuery,
} from '../services/smartPersianSearch';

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

function stripMarks(s: string): string {
  return String(s || '').replace(/<\/?mark>/gi, '');
}

const searchCache = new Map<string, { data: unknown; ts: number }>();
const SEARCH_TTL = 30_000;

function getCached(key: string): unknown | null {
  const entry = searchCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > SEARCH_TTL) {
    searchCache.delete(key);
    return null;
  }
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

/**
 * Filters out Meilisearch typo/character-fragment noise (e.g. "ایران" -> "آی" / "ای آی")
 * and re-highlights whole matched words cleanly.
 */
function filterAndRankMeiliTracks(hits: unknown[], rawQuery: string): Array<Record<string, unknown> & { _smartScore: number }> {
  const parsed = parseSmartQuery(rawQuery);
  if (!parsed.norm) return [];
  const highlightTokens = Array.from(new Set([...parsed.rawTokens.filter((t) => t.length >= 2), ...parsed.coreTokens]));

  const out: Array<Record<string, unknown> & { _smartScore: number }> = [];
  for (const raw of hits) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;
    const formatted = (row._formatted && typeof row._formatted === 'object'
      ? (row._formatted as Record<string, unknown>)
      : {}) as Record<string, unknown>;
    const rawSnippet = stripMarks(String(formatted.lyrics || ''));
    const fullLyrics = String(row.lyrics || rawSnippet);

    const trackMatch = scoreTrackAgainstQuery(row, parsed);
    const lyricScore = scoreFieldAgainstQuery(fullLyrics, parsed, { allowTypo: false });

    const allSigInLyrics =
      parsed.significantTokens.length > 0 &&
      lyricScore.matchedSignificantCount >= parsed.significantTokens.length;
    const relevant = trackMatch.isStrong || lyricScore.exactPhrase || allSigInLyrics;
    if (!relevant) continue;

    const smartScore = Math.max(trackMatch.score, lyricScore.score);
    if (smartScore < 32) continue;

    const cleanSnippet = rawSnippet
      ? highlightWholeTokensPersian(rawSnippet, highlightTokens)
      : '';

    out.push({
      ...row,
      _formatted: {
        ...formatted,
        lyrics: cleanSnippet,
      },
      _smartScore: smartScore,
    });
  }
  out.sort((a, b) => b._smartScore - a._smartScore);
  return out;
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
  // Primary unified adaptive search endpoint
  app.get('/api/search/meili', async (req, res) => {
    const q = String(req.query.q || '').trim();
    const parsed = parseSmartQuery(q);
    if (!parsed.norm || parsed.norm.length < 2) {
      return res.json({ tracks: [], artists: [], total: 0, query: q });
    }

    const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 50);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const type = String(req.query.type || 'all');
    const cacheKey = `smart_v2:${q}:${limit}:${offset}:${type}`;

    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const searchPhrase = parsed.corePhrase || q;
    let meiliTracks: Array<Record<string, unknown> & { _smartScore: number }> = [];
    let meiliArtists: unknown[] = [];

    // 1. Run strict whole-word local lyrics search in parallel with Meili (when available)
    const localPromise =
      type !== 'artists' && store
        ? searchLyricsLocally({
            query: q,
            limit: Math.min(limit + offset + 20, 50),
            offset: 0,
            store,
            musicIndex: deps?.getMusicIndex ? deps.getMusicIndex() : [],
            loadLyricsDoc: deps?.loadLyricsDoc,
          }).catch(() => ({ hits: [], total: 0 }))
        : Promise.resolve({ hits: [], total: 0 });

    const meiliPromise = withTimeout(
      Promise.all([
        type === 'artists'
          ? Promise.resolve({ hits: [], estimatedTotalHits: 0 })
          : meili.index(LYRICS_INDEX).search(searchPhrase, {
              limit: Math.min(limit + 15, 50),
              offset: 0,
              attributesToSearchOn: ['title', 'artist', 'lyrics'],
              attributesToHighlight: ['lyrics', 'title'],
              highlightPreTag: '<mark>',
              highlightPostTag: '</mark>',
              attributesToCrop: ['lyrics'],
              cropLength: 24,
            }),
        type === 'tracks'
          ? Promise.resolve({ hits: [] })
          : meili.index(ARTISTS_INDEX).search(searchPhrase, { limit: 8 }),
      ]),
      750,
    ).catch(() => null);

    const [localRes, meiliRes] = await Promise.all([localPromise, meiliPromise]);

    if (meiliRes) {
      meiliTracks = filterAndRankMeiliTracks(meiliRes[0].hits || [], q);
      meiliArtists = (meiliRes[1].hits || []).filter((a) => {
        if (!a || typeof a !== 'object') return false;
        const row = a as Record<string, unknown>;
        const label = String(row.displayName || row.stageName || row.name || row.username || '');
        const sc = scoreFieldAgainstQuery(label, parsed);
        return sc.score >= 32;
      });
    }

    // 2. Merge local exact whole-word hits (preferred for synced verse snippets) + validated Meili hits
    const mergedByPath = new Map<string, Record<string, unknown>>();
    for (const hit of localRes.hits) {
      mergedByPath.set(hit.path, sanitizeSearchHit(hit) as Record<string, unknown>);
    }
    for (const hit of meiliTracks) {
      const p = String(hit.path || '');
      if (!p || mergedByPath.has(p)) continue;
      mergedByPath.set(p, sanitizeSearchHit(hit) as Record<string, unknown>);
    }

    const merged = Array.from(mergedByPath.values()).sort((a, b) => {
      const sa = Number(a.score ?? a._smartScore ?? 0);
      const sb = Number(b.score ?? b._smartScore ?? 0);
      return sb - sa;
    });

    const result = {
      tracks: merged.slice(offset, offset + limit),
      artists: meiliArtists.slice(0, 5),
      total: merged.length,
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

  // Backward-compat alias — tracks/lyrics only, with hits[] shape
  app.get('/api/search/lyrics', async (req, res) => {
    const q = String(req.query.q || '').trim();
    const parsed = parseSmartQuery(q);
    if (!parsed.norm || parsed.norm.length < 2) return res.json({ hits: [], total: 0, query: q });

    const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 50);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const cacheKey = `lyrics_v2:${q}:${limit}:${offset}`;

    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const searchPhrase = parsed.corePhrase || q;

    const [localRes, meiliRes] = await Promise.all([
      store
        ? searchLyricsLocally({
            query: q,
            limit: Math.min(limit + offset + 20, 50),
            offset: 0,
            store,
            musicIndex: deps?.getMusicIndex ? deps.getMusicIndex() : [],
            loadLyricsDoc: deps?.loadLyricsDoc,
          }).catch(() => ({ hits: [], total: 0 }))
        : Promise.resolve({ hits: [], total: 0 }),
      withTimeout(
        meili.index(LYRICS_INDEX).search(searchPhrase, {
          limit: Math.min(limit + 15, 50),
          offset: 0,
          attributesToSearchOn: ['title', 'artist', 'lyrics'],
          attributesToHighlight: ['lyrics'],
          highlightPreTag: '<mark>',
          highlightPostTag: '</mark>',
          attributesToCrop: ['lyrics'],
          cropLength: 30,
        }),
        750,
      ).catch(() => null),
    ]);

    const mergedByPath = new Map<string, Record<string, unknown>>();
    for (const hit of localRes.hits) {
      mergedByPath.set(hit.path, sanitizeSearchHit(hit) as Record<string, unknown>);
    }
    if (meiliRes) {
      const validatedMeili = filterAndRankMeiliTracks(meiliRes.hits || [], q);
      for (const hit of validatedMeili) {
        const p = String(hit.path || '');
        if (!p || mergedByPath.has(p)) continue;
        mergedByPath.set(p, sanitizeSearchHit(hit) as Record<string, unknown>);
      }
    }

    const merged = Array.from(mergedByPath.values()).sort((a, b) => {
      const sa = Number(a.score ?? a._smartScore ?? 0);
      const sb = Number(b.score ?? b._smartScore ?? 0);
      return sb - sa;
    });

    const result = {
      hits: merged.slice(offset, offset + limit),
      total: merged.length,
      query: q,
    };
    setCached(cacheKey, result);
    res.json(result);
  });
}
