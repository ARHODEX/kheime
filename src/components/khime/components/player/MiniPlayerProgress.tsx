import { memo } from 'react';
import { usePlaybackClock } from '../../../../hooks/usePlaybackClock';
import { PlaybackProgressFill } from './PlaybackProgressBar';

/** Thin progress line under the mobile mini player — always fills left-to-right. */
export const MiniPlayerProgress = memo(function MiniPlayerProgress({ visible }: { visible: boolean }) {
  const { duration } = usePlaybackClock();
  if (!visible || duration <= 0) return null;
  return (
    <div className="mx-3 mt-1 h-[2px] rounded-full overflow-hidden isolate" dir="ltr" style={{ direction: 'ltr' }}>
      <PlaybackProgressFill
        ltr
        trackClassName="h-full w-full bg-white/10 rounded-full overflow-hidden relative"
        fillClassName="h-full bg-[#14b8a6] transition-[width] duration-300 ease-out rounded-full"
      />
    </div>
  );
});
