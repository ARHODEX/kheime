import React from 'react';
import { Music2, Pause, Play } from 'lucide-react';
import type { Track } from '../../../../features/khime/types';
import { endKhimeDrag, startKhimeDrag } from '../../../../lib/dragTrack';
import { LyricsBadge } from '../tracks/LyricsBadge';

export interface TopTrackCardProps {
  title: string;
  artist: string;
  coverUrl: string | null;
  track?: Track;
  isCurrent?: boolean;
  isPlaying?: boolean;
  onClick: () => void;
  className?: string;
}

/**
 * Clean track card for "برترین نواها" row:
 * cover art -> track title -> artist name, with hover play button at bottom-end corner.
 * Supports HTML5 drag into library folders or playlists.
 */
export const TopTrackCard: React.FC<TopTrackCardProps> = ({
  title,
  artist,
  coverUrl,
  track,
  isCurrent = false,
  isPlaying = false,
  onClick,
  className = '',
}) => {
  const isSyncedLyrics = track?.lyricsKind === 'synced';

  return (
    <button
      type="button"
      role="listitem"
      draggable={Boolean(track)}
      onDragStart={(e) => {
        if (track) startKhimeDrag(e, { type: 'track', track });
      }}
      onDragEnd={endKhimeDrag}
      onClick={onClick}
      className={[
        'group snap-start shrink-0 w-[142px] sm:w-[164px] md:w-[176px] text-start rounded-2xl p-2 sm:p-2.5 transition-colors duration-200 hover:bg-white/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400/60 cursor-pointer flex flex-col',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-[#161c1c] shadow-md mb-2.5">
        {coverUrl ? (
          <img
            src={coverUrl}
            alt={`${title} - ${artist}`}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).style.display = 'none';
            }}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-teal-900/40 to-[#0f1414] text-teal-400/60">
            <Music2 size={32} aria-hidden />
          </div>
        )}

        <span
          className={[
            'absolute bottom-2.5 end-2.5 flex h-10 w-10 items-center justify-center rounded-full bg-teal-400 text-black shadow-xl transition-all duration-200',
            isCurrent && isPlaying
              ? 'opacity-100 translate-y-0'
              : 'opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0 group-focus-visible:opacity-100 group-focus-visible:translate-y-0',
          ].join(' ')}
          aria-hidden
        >
          {isCurrent && isPlaying ? (
            <Pause fill="black" size={16} />
          ) : (
            <Play fill="black" size={16} className="ms-0.5" />
          )}
        </span>
      </div>

      <span
        className={[
          'text-[13px] sm:text-sm font-bold leading-snug truncate w-full',
          isCurrent ? 'text-teal-300' : 'text-white',
        ].join(' ')}
      >
        {title}
      </span>
      <span className="mt-0.5 flex items-center justify-between gap-1.5 w-full">
        <span className="text-xs text-slate-400 truncate">
          {artist || 'نامشخص'}
        </span>
        {isSyncedLyrics ? <LyricsBadge kind="synced" size="sm" /> : null}
      </span>
    </button>
  );
};
