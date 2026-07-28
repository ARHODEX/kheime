/**
 * Stable keys for playlists saved in a user's library (favoritePlaylists).
 * Fixes duplicate matching when path/id are missing (undefined === undefined).
 */

import { isUploadedMusicsPlaylist } from './uploadedPlaylist';

export const CURATED_DAILY_PREFIX = 'montify-curated-daily:';
export const PUBLIC_PLAYLIST_PREFIX = 'montify-public:';
export const PUBLIC_ALBUM_PREFIX = 'montify-public-album:';
export const USER_PLAYLIST_PREFIX = 'montify-user:';
export const FORYOU_TASTE_REF = 'montify-foryou:taste';
export const FORYOU_PREFS_REF = 'montify-foryou:preferences';

export type LibraryPlaylistSource = 'curated-daily' | 'public' | 'public-album' | 'user' | 'foryou';

export type SavedLibraryPlaylist = {
  catalogRef: string;
  source: LibraryPlaylistSource;
  name: string;
  owner?: string;
  path?: string;
  id?: string;
  cover?: string | null;
  coverMosaic?: string[] | null;
  /** Admin customDailyPlaylists[].id — stable across days */
  curatorId?: string;
  kind?: string;
  genre?: string;
  description?: string;
  trackCount?: number;
};

const SYSTEM_OWNERS = new Set([
  'montify-daily',
  'montify-taste',
  'montify-prefs',
  'khime-daily',
  'khime-taste',
  'khime-prefs',
  'system',
  '__system__',
]);

function normalizeSyntheticOwner(owner: string): string {
  if (owner === 'khime-daily') return 'montify-daily';
  if (owner === 'khime-taste') return 'montify-taste';
  if (owner === 'khime-prefs') return 'montify-prefs';
  return owner;
}

export function curatedDailyRef(curatorId: string): string {
  return `${CURATED_DAILY_PREFIX}${String(curatorId || '').trim()}`;
}

export function publicPlaylistRef(pathOrName: string): string {
  const raw = String(pathOrName || '').trim();
  const path = raw.startsWith('Playlists/') ? raw : `Playlists/${raw}`;
  return `${PUBLIC_PLAYLIST_PREFIX}${path}`;
}

export function publicAlbumRef(albumPath: string): string {
  const raw = String(albumPath || '').trim();
  const path = raw.startsWith('Albums/') ? raw : `Albums/${raw}`;
  return `${PUBLIC_ALBUM_PREFIX}${path}`;
}

/** Parse `daily:YYYY-MM-DD:curatorId` from daily suggestion payload. */
export function curatorIdFromDailyPayloadId(dailyId: string | undefined): string | null {
  const id = String(dailyId || '').trim();
  const m = /^daily:[^:]+:(.+)$/.exec(id);
  return m?.[1] ? m[1] : null;
}

export function isSystemSyntheticOwner(owner: string | undefined): boolean {
  return SYSTEM_OWNERS.has(String(owner || ''));
}

/** For You mixes rotate daily but may be pinned in the user's library. */
export function isEphemeralSuggestionPlaylist(playlist: Record<string, unknown> | null | undefined): boolean {
  if (!playlist || typeof playlist !== 'object') return false;
  const owner = normalizeSyntheticOwner(String(playlist.owner || ''));
  const kind = String(playlist.kind || '');
  if (owner === 'montify-taste' || owner === 'montify-prefs') return true;
  if (kind === 'taste' || kind === 'preferences') return true;
  return false;
}

export function playlistLibraryRef(playlist: Record<string, unknown> | null | undefined): string | null {
  if (!playlist || typeof playlist !== 'object') return null;
  const explicit = String((playlist as { catalogRef?: string }).catalogRef || '').trim();
  if (explicit) return explicit;

  const kind = String((playlist as { kind?: string }).kind || '');
  const owner = normalizeSyntheticOwner(String((playlist as { owner?: string }).owner || ''));
  const curatorId = String((playlist as { curatorId?: string }).curatorId || '').trim();
  const id = String((playlist as { id?: string }).id || '').trim();
  const path = String((playlist as { path?: string }).path || '').trim();
  const name = String((playlist as { name?: string }).name || '').trim();

  if (kind === 'taste' || owner === 'montify-taste') return FORYOU_TASTE_REF;
  if (kind === 'preferences' || owner === 'montify-prefs') return FORYOU_PREFS_REF;

  if (kind === 'daily' || owner === 'montify-daily') {
    const cid = curatorId || curatorIdFromDailyPayloadId(id);
    if (cid) return curatedDailyRef(cid);
  }

  if (owner === 'public' && (path || name)) return publicPlaylistRef(path || name);
  if (owner === 'public-album' && (path || name)) return publicAlbumRef(path || name);

  if (owner && id && !isSystemSyntheticOwner(owner) && owner !== 'public' && owner !== 'public-album') {
    return `${USER_PLAYLIST_PREFIX}${owner}:${id}`;
  }

  if (path) return `montify-path:${path}`;
  if (id) return `montify-id:${id}`;
  return null;
}

function legacyFallbackKey(playlist: Record<string, unknown>): string | null {
  const path = String(playlist.path || '').trim();
  const owner = String(playlist.owner || '').trim();
  const id = String(playlist.id || '').trim();
  if (path) return `montify-path:${path}`;
  if (owner && id) return `${USER_PLAYLIST_PREFIX}${owner}:${id}`;
  if (id) return `montify-id:${id}`;
  return null;
}

export function sameLibraryPlaylist(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const ka = playlistLibraryRef(a) || legacyFallbackKey(a);
  const kb = playlistLibraryRef(b) || legacyFallbackKey(b);
  if (!ka || !kb) return false;
  return ka === kb;
}

export function parseCuratorIdFromCatalogRef(ref: string): string | null {
  if (!ref.startsWith(CURATED_DAILY_PREFIX)) return null;
  const id = ref.slice(CURATED_DAILY_PREFIX.length).trim();
  return id || null;
}

export function snapshotFromDailyBuilt(
  built: Record<string, unknown>,
  curatorId: string,
): SavedLibraryPlaylist {
  return {
    catalogRef: curatedDailyRef(curatorId),
    source: 'curated-daily',
    curatorId,
    kind: 'daily',
    name: String(built.name || 'Playlist'),
    owner: 'montify-daily',
    id: String(built.id || ''),
    cover: built.coverPath ? `/api/cover?file=${encodeURIComponent(String(built.coverPath))}` : null,
    coverMosaic: Array.isArray(built.coverMosaic) ? (built.coverMosaic as string[]) : null,
    genre: built.genre != null ? String(built.genre) : undefined,
    description: built.description != null ? String(built.description) : undefined,
    trackCount: typeof built.trackCount === 'number' ? built.trackCount : undefined,
  };
}

export function snapshotFromPublicPlaylist(p: { name: string; path: string; cover?: string | null }): SavedLibraryPlaylist {
  return {
    catalogRef: publicPlaylistRef(p.path || p.name),
    source: 'public',
    name: p.name,
    owner: 'public',
    path: p.path,
    id: p.name,
    cover: p.cover ?? `/api/playlist/cover/public/${encodeURIComponent(p.name)}`,
  };
}

export function snapshotFromPublicAlbum(p: { name: string; path: string; cover?: string | null }): SavedLibraryPlaylist {
  const folderPath = p.path.startsWith('Albums/') ? p.path : `Albums/${p.name}`;
  return {
    catalogRef: publicAlbumRef(folderPath),
    source: 'public-album',
    name: p.name,
    owner: 'public-album',
    path: folderPath,
    id: p.name,
    cover: p.cover ?? `/api/playlist/cover/public-album/${encodeURIComponent(p.name)}`,
  };
}

function isCuratedDailyLibraryRow(playlist: Record<string, unknown>, ref: string | null): boolean {
  if (ref?.startsWith(CURATED_DAILY_PREFIX)) return true;
  if (playlist.source === 'curated-daily') return true;
  if (String(playlist.kind || '') === 'daily' && curatorIdFromPlaylist(playlist)) return true;
  if (String(playlist.owner || '') === 'montify-daily') return true;
  return Boolean(curatorIdFromPlaylist(playlist));
}

/** Ensure saved library rows always have owner, path, id, and catalogRef for track loading. */
export function enrichSavedLibraryPlaylist(playlist: Record<string, unknown>): SavedLibraryPlaylist {
  const name = String(playlist.name || playlist.id || '').trim();
  const owner = String(playlist.owner || '').trim();
  const kind = String(playlist.kind || '').trim();

  if (isEphemeralSuggestionPlaylist(playlist)) {
    const ref = playlistLibraryRef(playlist);
    const kind = String(playlist.kind || '');
    const owner =
      ref === FORYOU_TASTE_REF || kind === 'taste'
        ? 'khime-taste'
        : ref === FORYOU_PREFS_REF || kind === 'preferences'
          ? 'khime-prefs'
          : kind === 'taste'
            ? 'khime-taste'
            : 'khime-prefs';
    return {
      ...(playlist as SavedLibraryPlaylist),
      ...(ref ? { catalogRef: ref, source: 'foryou' as const } : {}),
      owner,
      kind: kind === 'taste' ? 'taste' : kind === 'preferences' ? 'preferences' : kind || 'preferences',
      name: name || 'Playlist',
      id: String(playlist.id || ''),
    };
  }

  const ref = playlistLibraryRef(playlist);

  if (isCuratedDailyLibraryRow(playlist, ref)) {
    const curatorId =
      curatorIdFromPlaylist(playlist) ||
      (ref?.startsWith(CURATED_DAILY_PREFIX) ? parseCuratorIdFromCatalogRef(ref) : null);
    const catalogRef = ref?.startsWith(CURATED_DAILY_PREFIX)
      ? ref
      : curatorId
        ? curatedDailyRef(curatorId)
        : ref || undefined;
    return {
      ...(playlist as SavedLibraryPlaylist),
      ...(catalogRef ? { catalogRef } : {}),
      source: 'curated-daily',
      curatorId: curatorId || undefined,
      kind: String(playlist.kind || 'daily'),
      owner: 'montify-daily',
      name: name || 'Playlist',
      id: String(playlist.id || (curatorId ? `daily:${curatorId}` : '')),
    };
  }

  if (ref?.startsWith(PUBLIC_ALBUM_PREFIX)) {
    const folderPath = ref.slice(PUBLIC_ALBUM_PREFIX.length);
    const albumName = folderPath.replace(/^Albums\//, '');
    return {
      ...(playlist as SavedLibraryPlaylist),
      catalogRef: ref,
      source: 'public-album',
      owner: 'public-album',
      path: folderPath,
      id: albumName,
      name: name || albumName,
    };
  }

  if (ref?.startsWith(PUBLIC_PLAYLIST_PREFIX)) {
    const folderPath = ref.slice(PUBLIC_PLAYLIST_PREFIX.length);
    const plName = folderPath.replace(/^Playlists\//, '');
    return {
      ...(playlist as SavedLibraryPlaylist),
      catalogRef: ref,
      source: 'public',
      owner: 'public',
      path: folderPath,
      id: plName,
      name: name || plName,
    };
  }

  const path = String(playlist.path || '').trim();
  if (path.startsWith('Albums/')) {
    const albumName = path.replace(/^Albums\//, '');
    return {
      ...(playlist as SavedLibraryPlaylist),
      catalogRef: publicAlbumRef(path),
      source: 'public-album',
      owner: 'public-album',
      path,
      id: albumName,
      name: name || albumName,
    };
  }
  if (path.startsWith('Playlists/')) {
    const plName = path.replace(/^Playlists\//, '');
    return {
      ...(playlist as SavedLibraryPlaylist),
      catalogRef: publicPlaylistRef(path),
      source: 'public',
      owner: 'public',
      path,
      id: plName,
      name: name || plName,
    };
  }

  if (owner === 'public-album' && name) {
    const folderPath = `Albums/${name}`;
    return {
      ...(playlist as SavedLibraryPlaylist),
      catalogRef: publicAlbumRef(folderPath),
      source: 'public-album',
      owner: 'public-album',
      path: folderPath,
      id: name,
      name,
    };
  }
  if ((owner === 'public' || owner === 'montify') && name && !isCuratedDailyLibraryRow(playlist, ref)) {
    const folderPath = `Playlists/${name}`;
    return {
      ...(playlist as SavedLibraryPlaylist),
      catalogRef: publicPlaylistRef(folderPath),
      source: 'public',
      owner: 'public',
      path: folderPath,
      id: name,
      name,
    };
  }

  return {
    ...(playlist as SavedLibraryPlaylist),
    ...(ref ? { catalogRef: ref } : {}),
  };
}

/** Strip entries whose curated id was removed from admin config; refresh metadata for survivors. */
function isCuratedDailyLibraryEntry(rec: Record<string, unknown>): boolean {
  const ref = String(rec.catalogRef || '');
  return (
    rec.source === 'curated-daily' ||
    ref.startsWith(CURATED_DAILY_PREFIX) ||
    (String(rec.kind || '') === 'daily' && Boolean(String(rec.curatorId || '').trim() || parseCuratorIdFromCatalogRef(ref)))
  );
}

export function curatorIdFromPlaylist(playlist: Record<string, unknown>): string | null {
  const explicit = String(playlist.curatorId || '').trim();
  if (explicit) return explicit;
  const ref = String(playlist.catalogRef || '');
  const fromRef = parseCuratorIdFromCatalogRef(ref);
  if (fromRef) return fromRef;
  return curatorIdFromDailyPayloadId(String(playlist.id || ''));
}

/** Playlists users may add to library (admin picks, public catalog). Not own playlists or uploads. */
export function canSavePlaylistToLibrary(
  playlist: Record<string, unknown> | null | undefined,
  username: string | undefined,
): boolean {
  if (!playlist) return false;
  if (isUploadedMusicsPlaylist(playlist as { id?: string; name?: string; isUploadedMusics?: boolean })) {
    return false;
  }
  const owner = normalizeSyntheticOwner(String(playlist.owner || ''));
  if (username && owner === username) return false;

  const ref = playlistLibraryRef(playlist);
  if (ref?.startsWith(CURATED_DAILY_PREFIX)) return true;
  if (ref === FORYOU_TASTE_REF || ref === FORYOU_PREFS_REF) return true;
  if (ref?.startsWith(PUBLIC_PLAYLIST_PREFIX)) return true;
  if (ref?.startsWith(PUBLIC_ALBUM_PREFIX)) return true;

  if (owner === 'montify-daily' || owner === 'montify-taste' || owner === 'montify-prefs') {
    return Boolean(playlistLibraryRef(playlist));
  }
  if (owner === 'public' || owner === 'public-album' || owner === 'montify') return true;
  return false;
}

export function isPlaylistInLibrary(
  playlist: Record<string, unknown>,
  favorites: Record<string, unknown>[],
): boolean {
  return favorites.some((p) => sameLibraryPlaylist(p, playlist));
}

export function preparePlaylistForLibrarySave(playlist: Record<string, unknown>): Record<string, unknown> {
  const ref = playlistLibraryRef(playlist);
  if (!ref) return { ...playlist };

  if (ref.startsWith(CURATED_DAILY_PREFIX)) {
    const curatorId = curatorIdFromPlaylist(playlist) || parseCuratorIdFromCatalogRef(ref);
    return {
      ...playlist,
      catalogRef: ref,
      source: 'curated-daily' as const,
      curatorId: curatorId || undefined,
      kind: 'daily',
      owner: 'montify-daily',
    };
  }

  if (ref === FORYOU_TASTE_REF) {
    return {
      ...playlist,
      catalogRef: ref,
      source: 'foryou' as const,
      kind: 'taste',
      owner: 'khime-taste',
    };
  }

  if (ref === FORYOU_PREFS_REF) {
    return {
      ...playlist,
      catalogRef: ref,
      source: 'foryou' as const,
      kind: 'preferences',
      owner: 'khime-prefs',
    };
  }

  if (ref.startsWith(PUBLIC_PLAYLIST_PREFIX)) {
    const folderPath = ref.slice(PUBLIC_PLAYLIST_PREFIX.length);
    const name = folderPath.replace(/^Playlists\//, '');
    return {
      ...snapshotFromPublicPlaylist({
        name: String(playlist.name || name),
        path: folderPath,
        cover: (playlist.cover as string | null | undefined) ?? null,
      }),
      ...playlist,
      catalogRef: ref,
    };
  }

  if (ref.startsWith(PUBLIC_ALBUM_PREFIX)) {
    const folderPath = ref.slice(PUBLIC_ALBUM_PREFIX.length);
    const name = folderPath.replace(/^Albums\//, '');
    return {
      ...snapshotFromPublicAlbum({
        name: String(playlist.name || name),
        path: folderPath,
        cover: (playlist.cover as string | null | undefined) ?? null,
      }),
      ...playlist,
      catalogRef: ref,
    };
  }

  return { ...playlist, catalogRef: ref };
}

export function syncCuratedDailyFavorites(
  favorites: unknown[],
  activeCuratorIds: Set<string>,
  buildSnapshot: (curatorId: string) => SavedLibraryPlaylist | null,
): unknown[] {
  const out: unknown[] = [];
  for (const item of favorites) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (!isCuratedDailyLibraryEntry(rec)) {
      out.push(item);
      continue;
    }
    const curatorId = curatorIdFromPlaylist(rec) || '';
    if (!curatorId || !activeCuratorIds.has(curatorId)) continue;
    const fresh = buildSnapshot(curatorId);
    out.push(fresh || { ...rec, curatorId, catalogRef: curatedDailyRef(curatorId) });
  }
  return out;
}

export async function syncCuratedDailyFavoritesAsync(
  favorites: unknown[],
  activeCuratorIds: Set<string>,
  buildSnapshot: (curatorId: string) => Promise<SavedLibraryPlaylist | null>,
): Promise<unknown[]> {
  const out: unknown[] = [];
  for (const item of favorites) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (!isCuratedDailyLibraryEntry(rec)) {
      out.push(item);
      continue;
    }
    const curatorId = curatorIdFromPlaylist(rec) || '';
    if (!curatorId || !activeCuratorIds.has(curatorId)) continue;
    const fresh = await buildSnapshot(curatorId);
    out.push(fresh || { ...rec, curatorId, catalogRef: curatedDailyRef(curatorId) });
  }
  return out;
}
