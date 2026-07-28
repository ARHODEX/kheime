import type { Express } from 'express';
import { meili, LYRICS_INDEX } from '../services/meiliClient';

export function registerLyricsSearchRoutes(app: Express) {
  app.get('/api/search/lyrics', async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q || q.length < 2) return res.json({ hits: [], total: 0, query: q });

    const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 50);
    const offset = Math.max(Number(req.query.offset) || 0, 0);

    try {
      const index = meili.index(LYRICS_INDEX);
      const results = await index.search(q, {
        limit,
        offset,
        attributesToHighlight: ['lyrics'],
        highlightPreTag: '<mark>',
        highlightPostTag: '</mark>',
        attributesToCrop: ['lyrics'],
        cropLength: 30,
      });
      res.json({
        hits: results.hits,
        total: results.estimatedTotalHits ?? 0,
        query: q,
      });
    } catch (err) {
      console.error('[search/lyrics]', err);
      res.status(503).json({ error: 'search_unavailable', hits: [], total: 0, query: q });
    }
  });
}
