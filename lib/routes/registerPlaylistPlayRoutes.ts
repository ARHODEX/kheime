import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { getRequestUser } from '../utils/auth';
import { getPlaylistPlayCount, tryIncrementPlaylistPlayCount } from '../services/playlistPlayStats';
import { getTrackPlayCounts, trackStatsKey } from '../services/trackPlayStats';

export type PlaylistPlayRouteDeps = {
  store: MontiboxDataStore;
  authenticate: (req: Request, res: Response, next: () => void) => void;
};

export function registerPlaylistPlayRoutes(app: Express, deps: PlaylistPlayRouteDeps) {
  const { store, authenticate } = deps;

  app.get('/api/playlists/play-count', authenticate, async (req, res) => {
    const owner = String(req.query.owner || '').trim();
    const playlistId = String(req.query.id || req.query.playlistId || '').trim();
    if (!owner || !playlistId) return res.status(400).json({ error: 'owner_and_id_required' });
    try {
      const playCount = await getPlaylistPlayCount(store, owner, playlistId);
      res.json({ playCount, owner, playlistId });
    } catch (err) {
      console.error('[playlists/play-count GET]', err);
      res.status(500).json({ error: 'load_failed' });
    }
  });

  app.post('/api/playlists/play-count', authenticate, async (req, res) => {
    const owner = String(req.body?.owner || '').trim();
    const playlistId = String(req.body?.playlistId || req.body?.id || '').trim();
    const username = getRequestUser(req)?.username;
    if (!username) return res.status(401).json({ error: 'login_required' });
    if (!owner || !playlistId) return res.status(400).json({ error: 'owner_and_id_required' });
    try {
      const result = await tryIncrementPlaylistPlayCount(store, owner, playlistId, username);
      res.json({ ...result, owner, playlistId });
    } catch (err) {
      console.error('[playlists/play-count POST]', err);
      res.status(500).json({ error: 'increment_failed' });
    }
  });

  app.get('/api/tracks/play-counts', async (req, res) => {
    const raw = String(req.query.paths || '');
    const clientPaths = raw
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .slice(0, 100);
    if (!clientPaths.length) return res.status(400).json({ error: 'paths_required' });
    try {
      const normalized = clientPaths.map((p) => trackStatsKey(p)).filter(Boolean);
      const byKey = await getTrackPlayCounts(store, normalized);
      const counts: Record<string, number> = {};
      for (const p of clientPaths) {
        const key = trackStatsKey(p);
        counts[p] = key ? (byKey[key] ?? 0) : 0;
      }
      res.json({ counts, fetchedAt: Date.now(), ttlMs: 4 * 60 * 60 * 1000 });
    } catch (err) {
      console.error('[tracks/play-counts GET]', err);
      res.status(500).json({ error: 'load_failed' });
    }
  });
}