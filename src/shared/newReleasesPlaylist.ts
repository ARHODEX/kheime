/** System playlist — auto-built from the newest catalog uploads. */

import {
  LATEST_UPLOADS_PLAYLIST_LIMIT,
  LATEST_UPLOADS_PREVIEW_DESKTOP_LIMIT,
  getLatestUploadedTracks,
  serializeLatestUploadTrack,
  type MusicIndexTrack,
} from '../../lib/services/latestUploads';

export const NEW_RELEASES_PLAYLIST_ID = 'latest-new-uploads';
export const NEW_RELEASES_PLAYLIST_NAME = '۵۰ نوای اخیراً منتشر شده';
export const NEW_RELEASES_PLAYLIST_OWNER = 'khime-system';
export const NEW_RELEASES_PLAYLIST_DESCRIPTION =
  'تازه‌ترین نواهای اضافه‌شده به خیمه — به‌روزرسانی خودکار از کاتالوگ';

export type NewReleasesPlaylistDoc = {
  id: string;
  name: string;
  owner: string;
  description: string;
  isNewReleasesSystem: true;
  isSystemPlaylist: true;
  sortable: true;
  deletable: false;
  trackCount: number;
  cover: null;
  tracks?: ReturnType<typeof serializeLatestUploadTrack>[];
};

export function isNewReleasesSystemPlaylist(p: {
  id?: string;
  name?: string;
  owner?: string;
  isNewReleasesSystem?: boolean;
}): boolean {
  return (
    p.isNewReleasesSystem === true ||
    p.id === NEW_RELEASES_PLAYLIST_ID ||
    (p.owner === NEW_RELEASES_PLAYLIST_OWNER && p.id === NEW_RELEASES_PLAYLIST_ID) ||
    p.name === NEW_RELEASES_PLAYLIST_NAME
  );
}

export function newReleasesUsesIconCover(_playlist: {
  id?: string;
  isNewReleasesSystem?: boolean;
}): boolean {
  return isNewReleasesSystemPlaylist(_playlist);
}

export function buildNewReleasesPlaylistPayload(musicIndex: MusicIndexTrack[]) {
  const tracks = getLatestUploadedTracks(musicIndex, LATEST_UPLOADS_PLAYLIST_LIMIT).map(
    serializeLatestUploadTrack,
  );
  return {
    tracks,
    playlist: {
      id: NEW_RELEASES_PLAYLIST_ID,
      name: NEW_RELEASES_PLAYLIST_NAME,
      owner: NEW_RELEASES_PLAYLIST_OWNER,
      description: NEW_RELEASES_PLAYLIST_DESCRIPTION,
      isNewReleasesSystem: true as const,
      isSystemPlaylist: true as const,
      sortable: true as const,
      deletable: false as const,
      trackCount: tracks.length,
      cover: null,
    } satisfies NewReleasesPlaylistDoc,
  };
}

export function buildNewReleasesExplorePreview(musicIndex: MusicIndexTrack[]) {
  const { tracks, playlist } = buildNewReleasesPlaylistPayload(musicIndex);
  return {
    preview: tracks.slice(0, LATEST_UPLOADS_PREVIEW_DESKTOP_LIMIT),
    playlist,
  };
}
