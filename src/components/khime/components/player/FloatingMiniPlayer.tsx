import React, { useEffect, useRef, useState } from 'react';
import {
  GripHorizontal,
  Heart,
  Loader2,
  Maximize2,
  Music,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react';
import type { Track } from '../../../../features/khime/types';
import { usePlaybackClock } from '../../../../hooks/usePlaybackClock';

export interface FloatingMiniPlayerProps {
  track: Track;
  artistLabel: string;
  isPlaying: boolean;
  isBuffering: boolean;
  isFavorite: boolean;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onToggleFavorite: () => void;
  onExpandNowPlaying: () => void;
  onClose: () => void;
  onCoverError?: (e: React.SyntheticEvent<HTMLImageElement>) => void;
}

/**
 * Draggable compact desktop mini player overlay that stays above views while browsing.
 */
export const FloatingMiniPlayer: React.FC<FloatingMiniPlayerProps> = ({
  track,
  artistLabel,
  isPlaying,
  isBuffering,
  isFavorite,
  onTogglePlay,
  onNext,
  onPrev,
  onToggleFavorite,
  onExpandNowPlaying,
  onClose,
  onCoverError,
}) => {
  const { progress, duration } = usePlaybackClock();
  const pct = duration > 0 ? Math.min(100, (progress / duration) * 100) : 0;

  const [pos, setPos] = useState<{ x: number; y: number }>(() => {
    if (typeof window === 'undefined') return { x: 24, y: 120 };
    return {
      x: 24,
      y: Math.max(88, window.innerHeight - 280),
    };
  });

  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      const maxX = Math.max(12, window.innerWidth - 332);
      const maxY = Math.max(12, window.innerHeight - 170);
      setPos({
        x: Math.min(maxX, Math.max(12, d.origX + dx)),
        y: Math.min(maxY, Math.max(12, d.origY + dy)),
      });
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, []);

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-label="مینی‌پلیر شناور"
      style={{ left: `${pos.x}px`, top: `${pos.y}px` }}
      className="hidden md:flex fixed z-[160] w-[312px] flex-col rounded-2xl border border-white/15 bg-[#121616]/95 backdrop-blur-2xl shadow-[0_24px_60px_rgba(0,0,0,0.85)] overflow-hidden select-none"
    >
      {/* Drag Handle Bar */}
      <div
        onPointerDown={(e) => {
          dragRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            origX: pos.x,
            origY: pos.y,
          };
        }}
        className="flex items-center justify-between px-3 py-1.5 bg-white/[0.04] border-b border-white/[0.06] cursor-grab active:cursor-grabbing"
      >
        <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-400">
          <GripHorizontal size={14} />
          <span>پخش شناور</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onExpandNowPlaying}
            aria-label="گشودن پنل در حال پخش"
            title="گشودن پنل در حال پخش"
            className="p-1 rounded-full text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <Maximize2 size={13} />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن مینی‌پلیر"
            className="p-1 rounded-full text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="p-3 flex items-center gap-3">
        <div className="w-14 h-14 rounded-xl overflow-hidden bg-[#1e2525] shrink-0 relative flex items-center justify-center">
          <Music size={20} className="text-slate-600" />
          <img
            key={track.path}
            src={`/api/cover?file=${encodeURIComponent(track.path)}`}
            alt={track.title || track.name}
            referrerPolicy="no-referrer"
            onError={onCoverError}
            className="w-full h-full object-cover absolute inset-0"
          />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-black text-white truncate">{track.title || track.name}</p>
          <p className="text-xs text-slate-400 truncate mt-0.5">{artistLabel || 'هنرمند نامشخص'}</p>
        </div>
        <button
          type="button"
          onClick={onToggleFavorite}
          aria-label="پسندیدن"
          className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 hover:bg-white/10 cursor-pointer ${
            isFavorite ? 'text-teal-400' : 'text-slate-400 hover:text-white'
          }`}
        >
          <Heart size={15} fill={isFavorite ? 'currentColor' : 'none'} />
        </button>
      </div>

      {/* Playback Controls */}
      <div className="px-3 pb-2.5 flex items-center justify-center gap-3" dir="ltr">
        <button
          type="button"
          onClick={onPrev}
          aria-label="قبلی"
          className="w-8 h-8 rounded-full flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
        >
          <SkipBack size={16} fill="currentColor" />
        </button>
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? 'توقف' : 'پخش'}
          className="w-9 h-9 rounded-full bg-white text-black flex items-center justify-center hover:scale-105 transition shadow-md cursor-pointer"
        >
          {isBuffering ? (
            <Loader2 size={16} className="animate-spin text-black" />
          ) : isPlaying ? (
            <Pause size={16} fill="black" />
          ) : (
            <Play size={16} fill="black" className="ml-0.5" />
          )}
        </button>
        <button
          type="button"
          onClick={onNext}
          aria-label="بعدی"
          className="w-8 h-8 rounded-full flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
        >
          <SkipForward size={16} fill="currentColor" />
        </button>
      </div>

      {/* Progress Strip */}
      <div className="h-1 w-full bg-white/10" dir="ltr">
        <div
          className="h-full bg-teal-400 transition-[width] duration-150 ease-linear"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
};
