import {
  DEFAULT_EMPTY_PLAYLIST_COVER_URL,
  UPLOADED_MUSICS_PLAYLIST_COVER_URL,
  playlistUsesEmptyDefaultArt,
  resolvePlaylistCoverUrl,
  type PlaylistCoverInput,
} from '@/src/shared/playlistCover';
import { uploadedMusicsUsesDefaultCover } from '@/src/shared/uploadedPlaylist';
import { newReleasesUsesIconCover } from '@/src/shared/newReleasesPlaylist';
import { Sparkles } from 'lucide-react';

type Props = {
  playlist: PlaylistCoverInput;
  className?: string;
  iconSize?: number;
};

/** Playlist square cover — uploaded-musics uses /playlist.png; new-releases uses sparkle tile. */
export function PlaylistCoverThumb({ playlist, className = 'w-full h-full object-cover', iconSize = 44 }: Props) {
  if (newReleasesUsesIconCover(playlist)) {
    return (
      <div
        className={`${className} bg-gradient-to-br from-teal-500/40 via-cyan-600/30 to-emerald-900/50 flex items-center justify-center`}
      >
        <Sparkles size={iconSize} className="text-teal-100 drop-shadow" aria-hidden />
      </div>
    );
  }

  if (playlistUsesEmptyDefaultArt(playlist)) {
    const src = uploadedMusicsUsesDefaultCover(playlist)
      ? UPLOADED_MUSICS_PLAYLIST_COVER_URL
      : DEFAULT_EMPTY_PLAYLIST_COVER_URL;
    return (
      <img
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        className={className}
        referrerPolicy="no-referrer"
      />
    );
  }

  const src = resolvePlaylistCoverUrl(playlist);
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      className={className}
      referrerPolicy="no-referrer"
      onError={(e) => {
        e.currentTarget.src = uploadedMusicsUsesDefaultCover(playlist)
          ? UPLOADED_MUSICS_PLAYLIST_COVER_URL
          : DEFAULT_EMPTY_PLAYLIST_COVER_URL;
      }}
    />
  );
}
