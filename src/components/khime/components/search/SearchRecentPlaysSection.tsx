import React, { memo } from 'react';
import { Play } from 'lucide-react';
import type { SearchPlayedTrack } from '../../../../lib/searchHistory';
import type { Track } from '../../../../features/khime/types';
import { CoverImage } from '../../../../features/khime/components/tracks/CoverImage';

type Props = {
  tracks: SearchPlayedTrack[];
  currentTrackPath?: string | null;
  onPlay: (track: Track, queue?: Track[]) => void;
  title?: string;
  className?: string;
};

export const SearchRecentPlaysSection = memo(function SearchRecentPlaysSection({
  tracks,
  currentTrackPath,
  onPlay,
  className = '',
  title = 'پخش‌شده از جستجو',
}: Props) {
  if (tracks.length === 0) return null;

  return (
    <section dir="rtl" className={className}>
      <h3 className="text-[11px] uppercase tracking-[0.2em] font-black text-gray-400 mb-3">
        {title}
      </h3>
      <div className="flex flex-row gap-3 sm:gap-4 overflow-x-auto snap-x snap-mandatory no-scrollbar bleed-x-mobile pb-1">
        {tracks.map((track, idx) => {
          const asTrack = track as unknown as Track;
          const queue = tracks.slice(idx + 1).map((t) => t as unknown as Track);
          const isCurrent = currentTrackPath === track.path;
          return (
            <button
              key={track.path}
              type="button"
              onClick={() => onPlay(asTrack, queue)}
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
