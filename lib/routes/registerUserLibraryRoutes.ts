import type { Express, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { getRequestUser } from '../utils/auth';
import { loadArtistFollows } from '../services/artistFollows';
import { loadHomeExploreCuration, resolveCatalogArtistDisplay, trackMatchesCatalogArtist } from '../services/homeExploreCuration';
import { publicStageName, isVerifiedArtist } from '../services/namayehStore';
import { resolveUserRowByIdentifier, safePublicUsername } from '../services/usernameService';

export type LibraryFolderTrack = {
  path: string;
  name?: string;
  title?: string;
  artist?: string;
  artists?: string[];
  album?: string;
  duration?: number;
  hasCover?: boolean;
  genres?: string[];
};

export type LibraryFolder = {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  playlistIds: string[];
  tracks: LibraryFolderTrack[];
};

const MAX_FOLDERS = 50;
const MAX_FOLDER_TRACKS = 250;
const MAX_FOLDER_PLAYLISTS = 100;

function sanitizeFolders(raw: unknown): LibraryFolder[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: LibraryFolder[] = [];
  const now = Date.now();

  for (let i = 0; i < Math.min(raw.length, MAX_FOLDERS); i += 1) {
    const rec = raw[i];
    if (!rec || typeof rec !== 'object') continue;
    const obj = rec as Record<string, unknown>;
    const rawId = String(obj.id || `folder-${now}-${i}`).trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    const id = rawId && !seen.has(rawId) ? rawId : `folder-${i}-${now}`.slice(0, 64);
    seen.add(id);

    const name = String(obj.name || '').trim().slice(0, 80) || 'پوشه جدید';
    const createdAt = Number(obj.createdAt) || now;
    const updatedAt = Number(obj.updatedAt) || now;

    const playlistIds = Array.isArray(obj.playlistIds)
      ? Array.from(
          new Set(
            obj.playlistIds
              .map((v) => String(v || '').trim())
              .filter(Boolean),
          ),
        ).slice(0, MAX_FOLDER_PLAYLISTS)
      : [];

    const seenTrackPaths = new Set<string>();
    const tracks: LibraryFolderTrack[] = [];
    if (Array.isArray(obj.tracks)) {
      for (const item of obj.tracks) {
        if (!item || typeof item !== 'object') continue;
        const t = item as Record<string, unknown>;
        const trackPath = String(t.path || '').trim();
        if (!trackPath || seenTrackPaths.has(trackPath)) continue;
        seenTrackPaths.add(trackPath);
        tracks.push({
          path: trackPath,
          name: t.name ? String(t.name) : undefined,
          title: t.title ? String(t.title) : undefined,
          artist: t.artist ? String(t.artist) : undefined,
          artists: Array.isArray(t.artists) ? t.artists.map(String).slice(0, 10) : undefined,
          album: t.album ? String(t.album) : undefined,
          duration: typeof t.duration === 'number' ? t.duration : undefined,
          hasCover: typeof t.hasCover === 'boolean' ? t.hasCover : undefined,
          genres: Array.isArray(t.genres) ? t.genres.map(String).slice(0, 8) : undefined,
        });
        if (tracks.length >= MAX_FOLDER_TRACKS) break;
      }
    }

    out.push({ id, name, createdAt, updatedAt, playlistIds, tracks });
  }
  return out;
}

type Deps = {
  store: MontiboxDataStore;
  authenticate: (req: Request, res: Response, next: () => void) => void;
  getMusicIndex: () => Array<{ path?: string; artist?: string; artists?: string[]; hasCover?: boolean }>;
};

export function registerUserLibraryRoutes(app: Express, deps: Deps) {
  const { store, authenticate, getMusicIndex } = deps;

  app.get('/api/user/library/folders', authenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const username = getRequestUser(req)?.username;
    if (!username) return res.status(401).json({ error: 'Unauthorized' });
    try {
      const row = await store.getUserRow(username);
      const folders = sanitizeFolders((row?.preferences as Record<string, unknown> | undefined)?.libraryFolders);
      res.json({ folders });
    } catch (err) {
      console.error('[user/library/folders GET]', err);
      res.status(500).json({ error: 'load_failed' });
    }
  });

  app.put('/api/user/library/folders', authenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const username = getRequestUser(req)?.username;
    if (!username) return res.status(401).json({ error: 'Unauthorized' });
    try {
      const row = await store.getUserRow(username);
      if (!row) return res.status(404).json({ error: 'User not found' });
      const folders = sanitizeFolders(req.body?.folders);
      row.preferences = { ...(row.preferences || {}), libraryFolders: folders };
      await store.saveUserRow(row);
      res.json({ ok: true, folders });
    } catch (err) {
      console.error('[user/library/folders PUT]', err);
      res.status(500).json({ error: 'save_failed' });
    }
  });

  app.get('/api/user/library/following-artists', authenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const username = getRequestUser(req)?.username;
    if (!username) return res.status(401).json({ error: 'Unauthorized' });
    try {
      const userRow = await store.getUserRow(username);
      const profile = (userRow?.profile || {}) as Record<string, unknown>;
      const viewerKeys = new Set<string>([username]);
      const safeViewer = safePublicUsername(profile, username);
      if (safeViewer) viewerKeys.add(safeViewer);
      if (Array.isArray(profile.legacyUsernames)) {
        for (const l of profile.legacyUsernames) {
          const s = String(l || '').trim();
          if (s) viewerKeys.add(s);
        }
      }

      const followsDoc = await loadArtistFollows(store);
      const keys: string[] = [];
      for (const [artistKey, followers] of Object.entries(followsDoc.byArtist || {})) {
        if (!Array.isArray(followers)) continue;
        if (followers.some((f) => viewerKeys.has(String(f)))) {
          keys.push(artistKey);
        }
      }

      const curation = await loadHomeExploreCuration(store);
      const aliases = curation.catalogArtistAliases || {};
      const musicIndex = getMusicIndex();

      const artists = await Promise.all(
        keys.map(async (key) => {
          const account = await resolveUserRowByIdentifier(store, key);
          if (account) {
            const p = account.profile as Record<string, unknown>;
            const safeU = safePublicUsername(p, account.username);
            return {
              key,
              username: safeU,
              name: String(p.displayName || safeU),
              displayName: publicStageName(p, account.username) || String(p.displayName || safeU),
              profilePic: (p.profilePic as string) || null,
              verified: isVerifiedArtist(p, account.username),
            };
          }

          const displayName = resolveCatalogArtistDisplay(key, aliases) || key;
          const matchTrack = musicIndex.find(
            (t) => t.hasCover && t.path && trackMatchesCatalogArtist(key, t, aliases),
          );
          return {
            key,
            username: null,
            name: key,
            displayName,
            profilePic: matchTrack?.path ? `/api/cover?file=${encodeURIComponent(matchTrack.path)}` : null,
            verified: false,
          };
        }),
      );

      res.json({ artists });
    } catch (err) {
      console.error('[user/library/following-artists GET]', err);
      res.status(500).json({ error: 'load_failed' });
    }
  });
}
