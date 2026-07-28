import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { getOrCreatePlaylistShortLink, resolvePlaylistShortLink } from '../services/playlistShortLinks';

type Deps = {
  store: MontiboxDataStore;
  authenticate: (req: Request, res: Response, next: () => void) => void;
};

export function registerPlaylistShortLinkRoutes(app: Express, deps: Deps) {
  const { store, authenticate } = deps;

  // Mint (or fetch) a short code for a playlist. Auth'd so random visitors can't spam it.
  app.post('/api/playlist/short-link', authenticate, async (req, res) => {
    try {
      const owner = String(req.body?.owner || '').trim();
      const id = String(req.body?.id || '').trim();
      if (!owner || !id) return res.status(400).json({ error: 'owner_and_id_required' });
      const shortId = await getOrCreatePlaylistShortLink(store, owner, id);
      res.json({ shortId });
    } catch (err) {
      console.error('[playlist/short-link POST]', err);
      res.status(500).json({ error: 'short_link_failed' });
    }
  });

  // Public — resolve a short code back to { owner, id }. Anyone with the link may open it.
  app.get('/api/playlist/resolve/:shortId', async (req, res) => {
    try {
      const target = await resolvePlaylistShortLink(store, String(req.params.shortId || ''));
      if (!target) return res.status(404).json({ error: 'not_found' });
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json({ owner: target.owner, id: target.id });
    } catch (err) {
      console.error('[playlist/resolve GET]', err);
      res.status(500).json({ error: 'resolve_failed' });
    }
  });
}
