import React, { memo } from 'react';
import { Play } from 'lucide-react';
import type { Track } from '../../../../features/khime/types';
import { CoverImage } from '../../../../features/khime/components/tracks/CoverImage';

type Props = {
  tracks: Track[];
  currentTrackPath?: string | null;
  onPlay: (track: Track, queue?: Track[]) => void;
  onOpenAll: () => void;
  className?: string;
};

export const HomeLikedSongsGrid = memo(function HomeLikedSongsGrid({
  tracks,
  onOpenAll,
  className = '',
}: Props) {
  if (tracks.length === 0) return null;

  return (
    <section dir="rtl" className={className}>
      <h2 className="text-lg sm:text-2xl font-black tracking-tight text-white mb-3 sm:mb-4">
        نواهای پسندیده شده
      </h2>
      <button
        type="button"
        onClick={onOpenAll}
        className="group text-right active:scale-[0.98] transition-transform w-[140px]"
      >
        <div className="relative w-full aspect-square bg-gradient-to-br from-purple-700 to-blue-500 rounded-xl overflow-hidden border border-white/5 mb-1.5 sm:mb-2 shadow-md flex flex-col items-center justify-center">
          <svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 24 24" fill="white" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>
        </div>
        <p className="font-bold truncate text-[10px] sm:text-xs text-white leading-snug">
          نواهای پسندیده شده
        </p>
        <p className="text-[10px] text-gray-400 mt-0.5">
          {tracks.length} نوا
        </p>
      </button>
    </section>
  );
});
