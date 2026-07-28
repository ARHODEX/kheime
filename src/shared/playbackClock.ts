/**
 * Lightweight playback clock for UI — avoids re-rendering the full Khime tree at audio timeupdate rate.
 */

export type PlaybackClockSnapshot = {
  progress: number;
  duration: number;
};

let snapshot: PlaybackClockSnapshot = { progress: 0, duration: 0 };
const listeners = new Set<() => void>();

export function getPlaybackClockSnapshot(): PlaybackClockSnapshot {
  return snapshot;
}

export function subscribePlaybackClock(onStoreChange: () => void): () => void {
  listeners.add(onStoreChange);
  return () => listeners.delete(onStoreChange);
}

export function publishPlaybackClock(progress: number, duration?: number): void {
  const nextDuration =
    duration !== undefined && Number.isFinite(duration) && duration > 0 ? duration : snapshot.duration;
  if (snapshot.progress === progress && snapshot.duration === nextDuration) return;
  snapshot = { progress, duration: nextDuration };
  for (const fn of listeners) fn();
}

export function resetPlaybackClock(): void {
  snapshot = { progress: 0, duration: 0 };
  for (const fn of listeners) fn();
}
