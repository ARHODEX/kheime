import { memo } from 'react';
import { usePlaybackClock } from '../../../../hooks/usePlaybackClock';
import { PlaybackProgressFill } from './PlaybackProgressBar';

/** Ultra-thin progress line hugging the bottom edge of the Spotify-style mobile mini player — always fills left-to-right. */
export const MiniPlayerProgress = memo(function MiniPlayerProgress({ visible }: { visible: boolean }) {
  const { duration } = usePlaybackClock();
  if (!visible || duration <= 0) return null;
  return (
    <div className="mx-2.5 h-[2px] rounded-full overflow-hidden isolate" dir="ltr" style={{ direction: 'ltr' }}>
      <PlaybackProgressFill
        ltr
        trackClassName="h-full w-full bg-white/15 rounded-full overflow-hidden relative"
        fillClassName="h-full bg-white transition-[width] duration-250 ease-linear rounded-full"
      />
    </div>
  );
});
