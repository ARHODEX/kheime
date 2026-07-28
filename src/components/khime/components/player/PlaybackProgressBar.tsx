import { memo } from 'react';
import { usePlaybackClock } from '../../../../hooks/usePlaybackClock';

type FillProps = {
  trackClassName?: string;
  fillClassName?: string;
  /** When true, fill grows left-to-right even inside RTL layouts. */
  ltr?: boolean;
};

/** Progress fill — re-renders only when the shared playback clock updates (~4 Hz). */
export const PlaybackProgressFill = memo(function PlaybackProgressFill({
  trackClassName = 'h-full w-full bg-white/10 rounded-full overflow-hidden',
  fillClassName = 'h-full bg-[#14b8a6] rounded-full transition-[width] duration-300 ease-out',
  ltr = false,
}: FillProps) {
  const { progress, duration } = usePlaybackClock();
  const pct = duration > 0 ? Math.min(100, (progress / duration) * 100) : 0;
  if (ltr) {
    return (
      <div className={`${trackClassName} relative`} dir="ltr">
        <div
          className={`${fillClassName} absolute left-0 top-0 bottom-0`}
          style={{ width: `${pct}%` }}
        />
      </div>
    );
  }
  return (
    <div className={trackClassName}>
      <div className={fillClassName} style={{ width: `${pct}%` }} />
    </div>
  );
});
