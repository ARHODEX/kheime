import { isUploadedMusicsPlaylist } from './uploadedPlaylist';
import { isNewReleasesSystemPlaylist } from './newReleasesPlaylist';
import { UPLOADED_PLAYLIST_DISPLAY_NAME, khimePlaylistOwnerLabel } from './suggestionLabels';
import { NEW_RELEASES_PLAYLIST_DESCRIPTION } from './newReleasesPlaylist';

/** Subtitle under playlist name in library lists (Persian). */
export function playlistLibrarySubtitle(
  playlist: { id?: string; name?: string; owner?: string | null; isNewReleasesSystem?: boolean },
  opts?: { userDisplayName?: string | null },
): string {
  if (isNewReleasesSystemPlaylist(playlist)) {
    return `لیست سیستمی • ${NEW_RELEASES_PLAYLIST_DESCRIPTION}`;
  }
  if (isUploadedMusicsPlaylist(playlist)) {
    return `لیست پخش • ${UPLOADED_PLAYLIST_DISPLAY_NAME}`;
  }
  const owner = playlist.owner;
  if (owner && owner !== opts?.userDisplayName) {
    return `لیست پخش • ${khimePlaylistOwnerLabel(owner)}`;
  }
  return `لیست پخش • ${opts?.userDisplayName || 'من'}`;
}
