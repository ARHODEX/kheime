import { memo } from 'react';
import { usePlaybackClock } from '../../../../hooks/usePlaybackClock';

const formatTime = (time: number) => {
  if (!Number.isFinite(time) || time < 0) return '0:00';
  const mins = Math.floor(time / 60);
  const secs = Math.floor(time % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

type Props = {
  onSeek: (time: number) => void;
  variant: 'desktop' | 'mobile-expanded';
};

export const PlayerSeekBar = memo(function PlayerSeekBar({ onSeek, variant }: Props) {
  const { progress, duration } = usePlaybackClock();
  const pct = duration > 0 ? Math.min(100, (progress / duration) * 100) : 0;

  if (variant === 'desktop') {
    return (
      <div className="flex items-center gap-2 w-full player-controls-ltr">
        <span className="text-[10px] text-gray-400 min-w-[35px] text-right tabular-nums">{formatTime(progress)}</span>
        <div className="flex-1 relative group py-2">
          <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-1 bg-white/10 w-full rounded-full overflow-hidden pointer-events-none">
            <div
              className="h-full bg-teal-500 transition-[width] duration-100 ease-linear rounded-full shadow-[0_0_10px_rgba(20,184,166,0.3)]"
              style={{ width: `${pct}%` }}
            />
          </div>
          <input
            type="range"
            min={0}
            max={duration || 0}
            value={progress}
            onChange={(e) => onSeek(parseFloat(e.target.value))}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
            aria-label="پیشرفت جستجو"
          />
          <div
            className="absolute top-1/2 -translate-y-1/2 w-3 h-3 bg-white rounded-full opacity-0 group-hover:opacity-100 transition-opacity shadow-md pointer-events-none"
            style={{ left: `${pct}%`, marginLeft: '-6px' }}
          />
        </div>
        <span className="text-[10px] text-gray-400 min-w-[35px] tabular-nums">{formatTime(duration)}</span>
      </div>
    );
  }

  return (
    <div className="space-y-1.5 player-controls-ltr">
      <div className="relative h-6 flex items-center">
        <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-1.5 rounded-full bg-white/15 overflow-hidden pointer-events-none">
          <div
            className="absolute left-0 top-0 h-full bg-[#14b8a6] rounded-full transition-[width] duration-100 ease-linear"
            style={{ width: `${pct}%` }}
          />
        </div>
        <input
          type="range"
          min={0}
          max={duration || 0}
          value={progress}
          onChange={(e) => onSeek(parseFloat(e.target.value))}
          className="player-seek relative w-full h-6 appearance-none cursor-pointer bg-transparent z-10"
          aria-label="جستجو"
        />
      </div>
      <div className="flex items-center justify-between text-[11px] font-bold text-gray-300 tabular-nums">
        <span>{formatTime(progress)}</span>
        <span>{formatTime(duration)}</span>
      </div>
    </div>
  );
});
