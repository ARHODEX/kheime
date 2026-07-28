/**
 * LRC-style synced lyric timing helpers (client-side only).
 * Used by the Khime lyrics panel to pick the active line for a playback time.
 */

/**
 * Returns the index of the last lyric line whose `time` is <= current playback time.
 * Assumes `lines` are sorted ascending by `time` (standard LRC order).
 */
export function findSyncedLyricLineIndex(lines: { time: number }[], tSec: number): number {
  if (!lines.length) return 0;
  const t = tSec + 0.05;
  let lo = 0;
  let hi = lines.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= t) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}
