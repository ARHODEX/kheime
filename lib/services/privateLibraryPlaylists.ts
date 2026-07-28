import { isNewReleasesSystemPlaylist, NEW_RELEASES_PLAYLIST_NAME } from '../../src/shared/newReleasesPlaylist';
import { canSeeUploadedMusicsPlaylist, isUploadedMusicsPlaylist } from '../../src/shared/uploadedPlaylist';

const LEGACY_NEW_RELEASES_NAMES = [
  '۵۰ نوا جدید آپلود شده',
  '50 نوا جدید آپلود شده',
  NEW_RELEASES_PLAYLIST_NAME,
];

export type LibraryViewer = {
  role?: string;
  isArtist?: boolean;
};

/** System / internal playlists hidden from the user's private library UI. */
export function isExcludedFromPrivateLibrary(
  p: {
    id?: string;
    name?: string;
    owner?: string;
    path?: string;
    isSystemPlaylist?: boolean;
    isNewReleasesSystem?: boolean;
    isUploadedMusics?: boolean;
  },
  viewer?: LibraryViewer,
): boolean {
  if (isUploadedMusicsPlaylist(p)) {
    return !canSeeUploadedMusicsPlaylist(viewer);
  }
  if (isNewReleasesSystemPlaylist(p)) return true;
  if (p.isSystemPlaylist === true) return true;
  if (p.owner === 'khime-system') return true;

  const id = String(p.id || '').toLowerCase();
  const name = String(p.name || '').trim();
  const path = String(p.path || '').toLowerCase();

  if (id.includes('users-music') || id.includes('uploaded-music') || id === 'latest-new-uploads') {
    return true;
  }
  if (path.includes('users-music')) {
    return true;
  }
  if (LEGACY_NEW_RELEASES_NAMES.some((label) => name === label || name.includes('نوا جدید'))) {
    return true;
  }

  return false;
}

/** User library playlists — uploaded-musics only for admin/artist. */
export function filterPrivateLibraryPlaylists<T extends { id?: string; name?: string; owner?: string; path?: string }>(
  playlists: T[],
  viewer?: LibraryViewer,
): T[] {
  return playlists.filter((p) => !isExcludedFromPrivateLibrary(p, viewer));
}
