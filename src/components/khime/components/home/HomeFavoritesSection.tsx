import React, { memo } from 'react';
import { Heart, Play } from 'lucide-react';
import type { Track } from '../../../../features/khime/types';
import { CoverImage } from '../../../../features/khime/components/tracks/CoverImage';
import { formatNoheCountMicro } from '../../../../lib/suggestionLabels';

type Props = {
  tracks: Track[];
  currentTrackPath?: string | null;
  onPlay: (track: Track, queue?: Track[]) => void;
  onOpenPlaylist: () => void;
  className?: string;
};

export const HomeFavoritesSection = memo(function HomeFavoritesSection({
  tracks,
  currentTrackPath,
  onPlay,
  onOpenPlaylist,
  className = '',
}: Props) {
  if (tracks.length === 0) return null;

  return (
    <section dir="rtl" className={className}>
      <button
        type="button"
        onClick={onOpenPlaylist}
        className="flex flex-row items-center gap-2.5 mb-3 sm:mb-4 w-full text-right rounded-lg hover:bg-white/[0.04] transition-colors px-0.5 py-1 -mx-0.5 group"
      >
        <div className="w-10 h-10 sm:w-11 sm:h-11 bg-gradient-to-br from-purple-700 to-blue-500 rounded-lg flex items-center justify-center shadow-lg shrink-0">
          <Heart size={18} fill="white" className="text-white" />
        </div>
        <div className="flex-1 min-w-0 text-right">
          <h2 className="font-bold text-sm sm:text-base truncate text-white group-hover:text-white">
            نواهای پسندیده شده
          </h2>
          <p className="text-[11px] sm:text-xs text-gray-500">
            لیست پخش • {formatNoheCountMicro(tracks.length)}{' '}
            <span className="text-[9px] sm:text-[10px] text-gray-600">نوحه / نوا</span>
          </p>
        </div>
      </button>

      <div className="flex flex-row gap-3 sm:gap-4 overflow-x-auto snap-x snap-mandatory no-scrollbar bleed-x-mobile pb-1">
        {tracks.map((track, idx) => {
          const queue = tracks.slice(idx + 1);
          const isCurrent = currentTrackPath === track.path;
          return (
            <button
              key={track.path}
              type="button"
              onClick={() => onPlay(track, queue)}
              className="group shrink-0 snap-start w-[132px] sm:w-[140px] text-right bg-[#181818]/60 rounded-2xl hover:bg-[#282828] transition active:scale-95 border border-white/5 p-2.5 sm:p-3"
            >
              <div className="relative w-full aspect-square bg-[#222] rounded-xl overflow-hidden border border-white/5 mb-2">
                <CoverImage path={track.path} />
                <span className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                  <Play fill="white" size={18} className="text-white ml-0.5" />
                </span>
              </div>
              <p
                className={`font-black truncate text-[11px] sm:text-xs leading-snug ${
                  isCurrent ? 'text-teal-400' : 'text-white'
                }`}
              >
                {track.title || track.name || 'بدون عنوان'}
              </p>
              <p className="text-[10px] text-gray-500 truncate mt-0.5">{track.artist || 'نامشخص'}</p>
            </button>
          );
        })}
      </div>
    </section>
  );
});
