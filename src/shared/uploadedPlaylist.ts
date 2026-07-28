/** System playlist in each user's library for their own uploads. */

export const UPLOADED_MUSICS_PLAYLIST_ID = 'uploaded-musics';
export const UPLOADED_MUSICS_PLAYLIST_NAME = 'موسیقی‌های بارگذاری شده';

/** Legacy SVG default — treat as “no cover” so UI uses /playlist.png. */
const LEGACY_UPLOAD_COVER_MARKERS = ['uploaded-musics-cover.svg'];

/** Uploaded-musics library uses the shared default playlist art, not a Lucide icon. */
export function uploadedMusicsUsesIconCover(_playlist: {
  id?: string;
  name?: string;
  isUploadedMusics?: boolean;
  cover?: string | null;
}): boolean {
  return false;
}

export function uploadedMusicsUsesDefaultCover(playlist: {
  id?: string;
  name?: string;
  isUploadedMusics?: boolean;
}): boolean {
  if (!isUploadedMusicsPlaylist(playlist)) return false;
  return true;
}

export type UserPlaylistDoc = {
  id?: string;
  name: string;
  cover?: string | null;
  tracks?: Array<Record<string, unknown> & { path?: string }>;
  owner?: string;
  isUploadedMusics?: boolean;
};

export function isUploadedMusicsPlaylist(p: {
  id?: string;
  name?: string;
  isUploadedMusics?: boolean;
}): boolean {
  return (
    p.isUploadedMusics === true ||
    p.id === UPLOADED_MUSICS_PLAYLIST_ID ||
    p.name === UPLOADED_MUSICS_PLAYLIST_NAME
  );
}

/** Uploaded-musics playlist is visible only to admin and artist accounts. */
export function canSeeUploadedMusicsPlaylist(profile: {
  role?: string;
  isArtist?: boolean;
} | null | undefined): boolean {
  if (!profile) return false;
  if (profile.role === 'admin') return true;
  if (profile.role === 'artist' || profile.isArtist === true) return true;
  return false;
}

export function createUploadedMusicsPlaylist(owner: string): UserPlaylistDoc {
  return {
    id: UPLOADED_MUSICS_PLAYLIST_ID,
    name: UPLOADED_MUSICS_PLAYLIST_NAME,
    cover: null,
    tracks: [],
    owner,
    isUploadedMusics: true,
  };
}

/** Ensures the playlist exists and stays pinned at the top of the library list. */
export function ensureUploadedMusicsPlaylist(
  playlists: UserPlaylistDoc[],
  owner: string,
): UserPlaylistDoc {
  const idx = playlists.findIndex(isUploadedMusicsPlaylist);
  let pl: UserPlaylistDoc;
  if (idx === -1) {
    pl = createUploadedMusicsPlaylist(owner);
    playlists.unshift(pl);
    return pl;
  }
  pl = playlists[idx]!;
  pl.isUploadedMusics = true;
  pl.id = UPLOADED_MUSICS_PLAYLIST_ID;
  pl.name = UPLOADED_MUSICS_PLAYLIST_NAME;
  pl.owner = owner;
  if (uploadedMusicsUsesIconCover(pl)) pl.cover = null;
  if (!Array.isArray(pl.tracks)) pl.tracks = [];
  if (idx > 0) {
    playlists.splice(idx, 1);
    playlists.unshift(pl);
  }
  return pl;
}

export function appendTrackToUploadedPlaylist(
  playlists: UserPlaylistDoc[],
  owner: string,
  track: Record<string, unknown>,
): boolean {
  const path = String(track.path || '').trim();
  if (!path) return false;
  const pl = ensureUploadedMusicsPlaylist(playlists, owner);
  const tracks = pl.tracks!;
  if (tracks.some((t) => String(t.path || '') === path)) return false;
  tracks.unshift({ ...track, path, addedAt: Date.now() });
  return true;
}

export function removeTrackFromUploadedPlaylist(
  playlists: UserPlaylistDoc[],
  trackPath: string,
): boolean {
  const pl = playlists.find(isUploadedMusicsPlaylist);
  if (!pl?.tracks?.length) return false;
  const before = pl.tracks.length;
  pl.tracks = pl.tracks.filter((t) => String(t.path || '') !== trackPath);
  return pl.tracks.length < before;
}
