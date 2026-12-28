import React, { useRef, useState } from 'react';
import { Heart, Loader2, Music, Pause, Play } from 'lucide-react';
import type { Track } from '../../../../features/khime/types';
import { useCoverAccentColor } from '../../../../hooks/useCoverAccentColor';
import { MiniPlayerProgress } from './MiniPlayerProgress';

export interface MobileMiniPlayerProps {
  track: Track | null;
  artists: string[];
  isPlaying: boolean;
  isBuffering: boolean;
  isFavorite: boolean;
  onExpand: () => void;
  onTogglePlay: () => void;
  onToggleFavorite: () => void;
  onPrev: () => void;
  onNext: () => void;
  onOpenQueue: () => void;
}

/**
 * Spotify-grade floating mobile mini player sitting cleanly above the mobile bottom navigation bar.
 * Supports tap to expand, swipe left/right to skip tracks, and swipe up to open the queue.
 */
export const MobileMiniPlayer: React.FC<MobileMiniPlayerProps> = ({
  track,
  artists,
  isPlaying,
  isBuffering,
  isFavorite,
  onExpand,
  onTogglePlay,
  onToggleFavorite,
  onPrev,
  onNext,
  onOpenQueue,
}) => {
  const palette = useCoverAccentColor(track?.path);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const [dragX, setDragX] = useState(0);

  if (!track) return null;

  const artistText = artists.join(' · ') || 'هنرمند نامشخص';

  return (
    <div
      className="md:hidden fixed left-2.5 right-2.5 bottom-[calc(4.2rem+env(safe-area-inset-bottom,0px))] z-50 select-none"
      onTouchStart={(e) => {
        const t = e.touches[0];
        startRef.current = { x: t.clientX, y: t.clientY };
      }}
      onTouchMove={(e) => {
        if (!startRef.current) return;
        const t = e.touches[0];
        const dx = t.clientX - startRef.current.x;
        const dy = t.clientY - startRef.current.y;
        if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 10) {
          setDragX(Math.max(-44, Math.min(44, dx * 0.45)));
        }
      }}
      onTouchEnd={(e) => {
        const start = startRef.current;
        startRef.current = null;
        setDragX(0);
        if (!start) return;
        const t = e.changedTouches[0];
        const dx = t.clientX - start.x;
        const dy = t.clientY - start.y;
        if (dy < -52 && Math.abs(dx) < 55) {
          onOpenQueue();
          return;
        }
        if (dx > 64 && Math.abs(dy) < 50) {
          onPrev();
          return;
        }
        if (dx < -64 && Math.abs(dy) < 50) {
          onNext();
        }
      }}
      onTouchCancel={() => {
        startRef.current = null;
        setDragX(0);
      }}
    >
      <div
        role="button"
        tabIndex={0}
        onClick={onExpand}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onExpand();
          }
        }}
        style={{
          backgroundColor: palette.miniSurface,
          transform: dragX !== 0 ? `translate3d(${dragX}px, 0, 0)` : undefined,
          transition: dragX === 0 ? 'transform 220ms cubic-bezier(0.22,1,0.36,1), background-color 480ms ease' : 'background-color 480ms ease',
        }}
        className="relative w-full overflow-hidden rounded-[14px] border border-white/[0.12] shadow-[0_12px_32px_rgba(0,0,0,0.6)] active:scale-[0.99] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-teal-400/70"
        dir="rtl"
      >
        <div className="flex items-center gap-3 px-2.5 py-2">
          {/* Cover Thumbnail */}
          <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-black/40 shadow-md">
            <Music size={18} className="absolute inset-0 m-auto text-white/35" />
            <img
              key={track.path}
              src={`/api/cover?file=${encodeURIComponent(track.path)}`}
              alt=""
              className="absolute inset-0 h-full w-full object-cover"
              referrerPolicy="no-referrer"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
            />
            {isBuffering ? (
              <span className="absolute inset-0 flex items-center justify-center bg-black/55">
                <Loader2 size={16} className="animate-spin text-teal-300" />
              </span>
            ) : null}
          </div>

          {/* Title & Artist */}
          <div className="min-w-0 flex-1 text-right">
            <p className="truncate text-[13.5px] font-bold leading-snug text-white">
              {track.title || track.name}
            </p>
            <p className="truncate text-[11.5px] leading-snug text-white/65 mt-0.5">
              {artistText}
            </p>
          </div>

          {/* Streamlined Spotify Controls: Heart + Play/Pause */}
          <div className="flex items-center gap-0.5 shrink-0" dir="ltr">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleFavorite();
              }}
              className={`flex h-10 w-10 items-center justify-center rounded-full active:scale-90 transition-transform ${
                isFavorite ? 'text-[#14b8a6]' : 'text-white/75 hover:text-white'
              }`}
              aria-label={isFavorite ? 'حذف از موردعلاقه‌ها' : 'افزودن به موردعلاقه‌ها'}
            >
              <Heart size={20} fill={isFavorite ? 'currentColor' : 'none'} strokeWidth={isFavorite ? 0 : 2} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onTogglePlay();
              }}
              className="flex h-10 w-10 items-center justify-center rounded-full text-white active:scale-90 transition-transform"
              aria-label={isPlaying ? 'توقف پخش' : 'شروع پخش'}
            >
              {isBuffering ? (
                <Loader2 size={22} className="animate-spin text-white" />
              ) : isPlaying ? (
                <Pause size={24} fill="currentColor" strokeWidth={0} />
              ) : (
                <Play size={24} fill="currentColor" strokeWidth={0} className="ml-0.5" />
              )}
            </button>
          </div>
        </div>

        {/* Hairline progress hugging the bottom edge */}
        <MiniPlayerProgress visible />
      </div>
    </div>
  );
};
