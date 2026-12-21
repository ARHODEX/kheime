import React, { memo } from 'react';
import { Heart, Play } from 'lucide-react';
import type { Track } from '../../../../features/khime/types';
import { UnifiedTrackRow } from '../tracks/UnifiedTrackRow';

type Props = {
  tracks: Track[];
  currentTrackPath?: string | null;
  isPlaying?: boolean;
  isBuffering?: boolean;
  onPlay: (track: Track, queue?: Track[]) => void;
  onOpenAll: () => void;
  onOpenArtist?: (name: string) => void;
  onToggleLike?: (track: Track) => void;
  onAddToQueue?: (track: Track) => void;
  className?: string;
};

export const HomeLikedSongsGrid = memo(function HomeLikedSongsGrid({
  tracks,
  currentTrackPath,
  isPlaying = false,
  isBuffering = false,
  onPlay,
  onOpenAll,
  onOpenArtist,
  onToggleLike,
  onAddToQueue,
  className = '',
}: Props) {
  if (tracks.length === 0) return null;
  const preview = tracks.slice(0, 6);

  return (
    <section dir="rtl" className={className}>
      <div className="flex items-baseline justify-between gap-3 mb-3 sm:mb-4">
        <h2 className="text-lg sm:text-2xl font-black tracking-tight text-white">نواهای پسندیده شده</h2>
        <button
          type="button"
          onClick={onOpenAll}
          className="text-xs font-bold text-teal-300 hover:text-white hover:underline underline-offset-4 shrink-0 cursor-pointer"
        >
          مشاهده همه ({tracks.length.toLocaleString('fa-IR')})
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-3 sm:gap-4 items-stretch">
        <button
          type="button"
          onClick={onOpenAll}
          className="group relative rounded-2xl bg-gradient-to-br from-teal-700/70 via-teal-900/60 to-[#111515] border border-teal-400/20 p-5 text-right flex flex-col justify-between min-h-[160px] hover:border-teal-400/40 transition-colors cursor-pointer"
        >
          <div className="w-11 h-11 rounded-xl bg-white/15 flex items-center justify-center">
            <Heart size={22} className="text-white fill-white" />
          </div>
          <div className="flex items-end justify-between gap-2 mt-4">
            <div className="min-w-0">
              <p className="text-base font-black text-white truncate">پسندیده‌های من</p>
              <p className="text-xs text-teal-100/80 tabular-nums mt-0.5">
                {tracks.length.toLocaleString('fa-IR')} نوا
              </p>
            </div>
            <span className="w-10 h-10 rounded-full bg-teal-400 text-black flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
              <Play size={16} fill="black" className="mr-0.5" />
            </span>
          </div>
        </button>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2 content-start">
          {preview.map((track, idx) => (
            <UnifiedTrackRow
              key={track.path}
              track={track}
              index={idx}
              variant="card"
              isCurrent={currentTrackPath === track.path}
              isPlaying={isPlaying}
              isBuffering={isBuffering}
              isLiked
              onPlay={() => onPlay(track, tracks)}
              onOpenArtist={onOpenArtist}
              onToggleLike={onToggleLike ? () => onToggleLike(track) : undefined}
              onAddToQueue={onAddToQueue ? () => onAddToQueue(track) : undefined}
            />
          ))}
        </div>
      </div>
    </section>
  );
});
