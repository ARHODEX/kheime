/**
 * Resolve thumbnail URL for a playlist row in library UI.
 * Curated Khime picks store `cover` on the saved snapshot; do not use
 * `/api/playlist/cover/montify/daily:...` (invalid folder id).
 */

import { uploadedMusicsUsesDefaultCover, uploadedMusicsUsesIconCover } from './uploadedPlaylist';

/** Default cover for empty user-created playlists. */
export const DEFAULT_EMPTY_PLAYLIST_COVER_URL = '/playlist.png';

/** Cover for the «موسیقی‌های بارگذاری شده» system playlist (assets/playlist.png). */
export const UPLOADED_MUSICS_PLAYLIST_COVER_URL = '/playlist.png';

export type PlaylistCoverInput = {
  id?: string;
  name?: string;
  isUploadedMusics?: boolean;
  cover?: string | null;
  coverMosaic?: string[] | null;
  coverPath?: string | null;
  owner?: string;
  path?: string;
  catalogRef?: string;
  curatorId?: string;
  /** Cache-bust token — appended to /api/cover URLs so a re-uploaded cover (written to
      the same path) is re-fetched instead of served stale from the browser cache. */
  coverBust?: number | string | null;
  trackCount?: number;
};

export function playlistIsEmpty(playlist: PlaylistCoverInput): boolean {
  const tracks = (playlist as { tracks?: unknown[] }).tracks;
  if (Array.isArray(tracks)) return tracks.length === 0;
  const count = (playlist as { trackCount?: number }).trackCount;
  if (typeof count === 'number') return count < 1;
  return false;
}

/** Empty user playlists — show default art instead of a broken cover URL. */
export function playlistUsesEmptyDefaultArt(playlist: PlaylistCoverInput): boolean {
  if (uploadedMusicsUsesDefaultCover(playlist)) return true;
  if (uploadedMusicsUsesIconCover(playlist)) return false;
  if (playlist.cover || playlist.coverPath) return false;
  if (Array.isArray(playlist.coverMosaic) && playlist.coverMosaic.length > 0) return false;
  return playlistIsEmpty(playlist);
}

export function playlistCoverUsesIconArt(playlist: PlaylistCoverInput): boolean {
  return uploadedMusicsUsesIconCover(playlist);
}

export function resolvePlaylistCoverUrl(playlist: PlaylistCoverInput): string {
  if (uploadedMusicsUsesDefaultCover(playlist)) return UPLOADED_MUSICS_PLAYLIST_COVER_URL;
  if (uploadedMusicsUsesIconCover(playlist)) return '';
  if (playlistUsesEmptyDefaultArt(playlist)) return DEFAULT_EMPTY_PLAYLIST_COVER_URL;
  const bust = playlist.coverBust != null && String(playlist.coverBust) !== '' ? `&v=${encodeURIComponent(String(playlist.coverBust))}` : '';
  if (playlist.cover) {
    if (playlist.cover.startsWith('CuratedCovers/')) {
      return `/api/cover?file=${encodeURIComponent(playlist.cover)}${bust}`;
    }
    return playlist.cover;
  }
  if (playlist.coverPath) {
    return `/api/cover?file=${encodeURIComponent(playlist.coverPath)}${bust}`;
  }
  if (Array.isArray(playlist.coverMosaic) && playlist.coverMosaic[0]) {
    return `/api/cover?file=${encodeURIComponent(playlist.coverMosaic[0])}`;
  }

  const owner = String(playlist.owner || 'public');
  const id = String(playlist.id || playlist.name || '').trim();

  if (owner === 'montify' || owner === 'montify-daily') {
    const curatorId = String(playlist.curatorId || '').trim();
    if (curatorId) {
      return `/api/playlist/cover/curated/${encodeURIComponent(curatorId)}`;
    }
    return 'https://picsum.photos/seed/montify-pick/200/200';
  }

  if (owner === 'public-album') {
    return `/api/playlist/cover/public-album/${encodeURIComponent(id)}`;
  }

  if (owner === 'public') {
    return `/api/playlist/cover/public/${encodeURIComponent(id)}`;
  }

  if (owner && id) {
    return `/api/playlist/cover/${encodeURIComponent(owner)}/${encodeURIComponent(id)}`;
  }

  return 'https://picsum.photos/seed/music/200/200';
}
