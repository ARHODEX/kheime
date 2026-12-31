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

export type TimedLyricLine = {
  time: number;
  endTime?: number;
  isInstrumental?: boolean;
};

/**
 * Returns the active lyric line index for playback time `tSec`, or `-1` when:
 * - there are no lines,
 * - playback is in leading intro silence before the first lyric starts (> 0.5s),
 * - the matched line is explicitly marked `isInstrumental`, or
 * - playback has passed the matched line's explicit `endTime` before the next line starts.
 */
export function findActiveSyncedLyricIndex(lines: TimedLyricLine[], tSec: number): number {
  if (!lines.length) return -1;
  const t = tSec + 0.05;
  if (lines[0].time > 0.5 && t < lines[0].time) {
    return -1;
  }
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
  const cur = lines[ans];
  if (cur.isInstrumental) return -1;
  if (typeof cur.endTime === 'number' && Number.isFinite(cur.endTime) && cur.endTime > cur.time) {
    if (t > cur.endTime + 0.15) {
      return -1;
    }
  }
  return ans;
}
