import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { getOrCreatePlaylistShortLink, resolvePlaylistShortLink } from '../services/playlistShortLinks';

type Deps = {
  store: MontiboxDataStore;
  authenticate: (req: Request, res: Response, next: () => void) => void;
};

const PUBLIC_PLAYLIST_OWNERS = new Set([
  'public',
  'montify',
  'khime-system',
  'public-album',
  'khime-daily',
  'montify-daily',
  'khime',
  'curated',
]);

function isPublicOrSystemPlaylist(owner: string, id: string): boolean {
  const cleanOwner = owner.trim().toLowerCase();
  const cleanId = id.trim();
  if (PUBLIC_PLAYLIST_OWNERS.has(cleanOwner)) return true;
  if (
    cleanId.startsWith('Playlists/') ||
    cleanId.startsWith('Albums/') ||
    cleanId.startsWith('daily:') ||
    cleanId.startsWith('cur_')
  ) {
    return true;
  }
  return false;
}

export function registerPlaylistShortLinkRoutes(app: Express, deps: Deps) {
  const { store, authenticate } = deps;

  const handleCreateShortLink = async (req: Request, res: Response, rawInput: Record<string, unknown>) => {
    const owner = String(rawInput?.owner || '').trim();
    const id = String(rawInput?.id || '').trim();
    if (!owner || !id) return res.status(400).json({ error: 'owner_and_id_required' });

    const runMint = async () => {
      try {
        const shortId = await getOrCreatePlaylistShortLink(store, owner, id);
        res.setHeader('Cache-Control', 'no-store');
        return res.json({ shortId });
      } catch (err) {
        console.error('[playlist/short-link]', err);
        return res.status(500).json({ error: 'short_link_failed' });
      }
    };

    if (isPublicOrSystemPlaylist(owner, id)) {
      return runMint();
    }

    return authenticate(req, res, () => {
      void runMint();
    });
  };

  // Mint (or fetch) a short code for a playlist. Public/curated/album playlists are open;
  // personal user playlists require authentication.
  app.post('/api/playlist/short-link', async (req, res) => {
    return handleCreateShortLink(req, res, (req.body || {}) as Record<string, unknown>);
  });

  app.get('/api/playlist/short-link', async (req, res) => {
    return handleCreateShortLink(req, res, (req.query || {}) as Record<string, unknown>);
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
