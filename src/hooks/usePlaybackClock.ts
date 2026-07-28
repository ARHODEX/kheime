import { useSyncExternalStore } from 'react';
import {
  getPlaybackClockSnapshot,
  subscribePlaybackClock,
  type PlaybackClockSnapshot,
} from '../shared/playbackClock';

/** Subscribe only in player chrome / progress UI — not in the main app shell. */
export function usePlaybackClock(): PlaybackClockSnapshot {
  return useSyncExternalStore(subscribePlaybackClock, getPlaybackClockSnapshot, getPlaybackClockSnapshot);
}
