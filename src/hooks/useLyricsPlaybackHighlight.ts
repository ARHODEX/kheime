/**
 * Drives synced-lyrics active line, progress, and smooth auto-scroll across all player views.
 * Uses getBoundingClientRect() relative to the scroll container so nesting/positioning never breaks offsets.
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { findActiveSyncedLyricIndex, type TimedLyricLine } from '../lib/lyricsTiming';

/** Slight anticipation offset so the highlight locks naturally to the vocal onset. */
const DISPLAY_LAG_SEC = 0.12;
const MIN_LINE_HOLD_MS = 180;
const SCROLL_ANCHOR_RATIO = 0.38;

type Args = {
  audioRef?: React.RefObject<HTMLAudioElement | null> | null;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  programmaticRef: React.MutableRefObject<boolean>;
  lines: TimedLyricLine[];
  matchPlaying: boolean;
  autoFollow: boolean;
  anchorRatio?: number;
};

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export function useLyricsPlaybackHighlight({
  audioRef,
  scrollRef,
  programmaticRef,
  lines,
  matchPlaying,
  autoFollow,
  anchorRatio = SCROLL_ANCHOR_RATIO,
}: Args): number {
  const initialIdx = lines.length > 0 && lines[0].time > 0.5 ? -1 : 0;
  const [activeLine, setActiveLine] = useState(initialIdx);
  const rafId = useRef(0);
  const heldUntilRef = useRef(0);
  const prevLineRef = useRef(initialIdx);
  const clearProgrammaticTimerRef = useRef<number | null>(null);

  const lineSig = useMemo(() => {
    if (!lines.length) return '';
    const last = lines[lines.length - 1]!;
    return `${lines.length}:${lines[0].time}:${lines[0].endTime ?? ''}:${last.time}:${last.endTime ?? ''}:${last.isInstrumental ? 1 : 0}`;
  }, [lines]);

  useEffect(() => {
    const resetIdx = lines.length > 0 && lines[0].time > 0.5 ? -1 : 0;
    setActiveLine(resetIdx);
    prevLineRef.current = resetIdx;
    heldUntilRef.current = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineSig]);

  useEffect(() => {
    if (!matchPlaying || !lines.length || !audioRef) return;
    const a = audioRef.current;
    if (!a) return;

    const updateFromAudio = (force = false) => {
      const t = Math.max(0, (a.currentTime || 0) - DISPLAY_LAG_SEC);
      const idx = findActiveSyncedLyricIndex(lines, t);
      const now = performance.now();
      const prev = prevLineRef.current;
      if (idx === prev) return;
      if (!force) {
        const forwardOne = prev >= 0 && idx === prev + 1;
        if (forwardOne && now < heldUntilRef.current) return;
        if (idx < 0 || prev < 0 || Math.abs(idx - prev) > 1) heldUntilRef.current = 0;
      }
      heldUntilRef.current = idx >= 0 ? now + MIN_LINE_HOLD_MS : 0;
      prevLineRef.current = idx;
      setActiveLine(idx);
    };

    const tick = () => {
      updateFromAudio(false);
      if (!a.paused && !a.ended) {
        rafId.current = requestAnimationFrame(tick);
      } else {
        rafId.current = 0;
      }
    };

    const startTicker = () => {
      if (rafId.current) cancelAnimationFrame(rafId.current);
      updateFromAudio(false);
      if (!a.paused && !a.ended) {
        rafId.current = requestAnimationFrame(tick);
      }
    };

    const stopTicker = () => {
      if (rafId.current) {
        cancelAnimationFrame(rafId.current);
        rafId.current = 0;
      }
    };

    const onTime = () => updateFromAudio(false);
    const onSeeked = () => {
      heldUntilRef.current = 0;
      updateFromAudio(true);
    };

    startTicker();
    a.addEventListener('timeupdate', onTime);
    a.addEventListener('seeked', onSeeked);
    a.addEventListener('play', startTicker);
    a.addEventListener('playing', startTicker);
    a.addEventListener('pause', stopTicker);
    a.addEventListener('ended', stopTicker);

    return () => {
      stopTicker();
      a.removeEventListener('timeupdate', onTime);
      a.removeEventListener('seeked', onSeeked);
      a.removeEventListener('play', startTicker);
      a.removeEventListener('playing', startTicker);
      a.removeEventListener('pause', stopTicker);
      a.removeEventListener('ended', stopTicker);
    };
  }, [audioRef, lines, matchPlaying]);

  const scrollToLine = useCallback(
    (index: number, instant = false) => {
      if (index < 0) return;
      const root = scrollRef.current;
      if (!root) return;
      const el = root.querySelector(`[data-lyric-index="${index}"]`) as HTMLElement | null;
      if (!el) return;
      const rootRect = root.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      const elTopInScroll = elRect.top - rootRect.top + root.scrollTop;
      const targetTop = elTopInScroll - root.clientHeight * anchorRatio + elRect.height * 0.5;
      const nextTop = Math.max(0, targetTop);

      programmaticRef.current = true;
      if (clearProgrammaticTimerRef.current !== null) {
        window.clearTimeout(clearProgrammaticTimerRef.current);
      }
      const useInstant = instant || prefersReducedMotion();
      root.scrollTo({ top: nextTop, behavior: useInstant ? 'auto' : 'smooth' });
      clearProgrammaticTimerRef.current = window.setTimeout(() => {
        programmaticRef.current = false;
        clearProgrammaticTimerRef.current = null;
      }, useInstant ? 80 : 620);
    },
    [scrollRef, programmaticRef, anchorRatio],
  );

  useLayoutEffect(() => {
    if (!autoFollow || !matchPlaying || !lines.length || activeLine < 0) return;
    scrollToLine(activeLine, false);
  }, [activeLine, autoFollow, matchPlaying, lines.length, scrollToLine]);

  useEffect(() => {
    return () => {
      if (clearProgrammaticTimerRef.current !== null) {
        window.clearTimeout(clearProgrammaticTimerRef.current);
      }
    };
  }, []);

  return activeLine;
}
