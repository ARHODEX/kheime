/**
 * Drives synced-lyrics active line + auto-scroll with minimal React churn.
 */

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { findSyncedLyricLineIndex } from '../lib/lyricsTiming';

/** Slight lag so the highlight trails the audio smoothly (not jumpy). */
const DISPLAY_LAG_SEC = 0.2;
const MIN_LINE_HOLD_MS = 280;
const MIN_SCROLL_INTERVAL_MS = 400;

type Args = {
  audioRef: React.RefObject<HTMLAudioElement | null>;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  programmaticRef: React.MutableRefObject<boolean>;
  lines: { time: number }[];
  matchPlaying: boolean;
  autoFollow: boolean;
};

export function useLyricsPlaybackHighlight({
  audioRef,
  scrollRef,
  programmaticRef,
  lines,
  matchPlaying,
  autoFollow,
}: Args): number {
  const [activeLine, setActiveLine] = useState(0);
  const rafId = useRef(0);
  const pendingIdx = useRef(0);
  const lastScrollAt = useRef(0);
  const heldUntilRef = useRef(0);

  const lineSig = useMemo(() => {
    if (!lines.length) return '';
    return `${lines.length}:${lines[0].time}:${lines[lines.length - 1]!.time}`;
  }, [lines.length, lines[0]?.time, lines[lines.length - 1]?.time]);

  useEffect(() => {
    setActiveLine(0);
    pendingIdx.current = 0;
    heldUntilRef.current = 0;
  }, [lineSig]);

  useEffect(() => {
    if (!matchPlaying || !lines.length) return;
    const a = audioRef.current;
    if (!a) return;

    const flush = () => {
      rafId.current = 0;
      const idx = pendingIdx.current;
      const now = performance.now();
      setActiveLine((prev) => {
        if (idx === prev) return prev;
        const forwardOne = idx === prev + 1;
        if (forwardOne && now < heldUntilRef.current) return prev;
        if (Math.abs(idx - prev) > 1) heldUntilRef.current = 0;
        heldUntilRef.current = now + MIN_LINE_HOLD_MS;
        return idx;
      });
    };

    const onTime = () => {
      const t = Math.max(0, (a.currentTime || 0) - DISPLAY_LAG_SEC);
      pendingIdx.current = findSyncedLyricLineIndex(lines, t);
      if (rafId.current) return;
      rafId.current = requestAnimationFrame(flush);
    };

    const onSeeked = () => {
      heldUntilRef.current = 0;
      onTime();
      flush();
    };

    onTime();
    a.addEventListener('timeupdate', onTime);
    a.addEventListener('seeked', onSeeked);
    return () => {
      a.removeEventListener('timeupdate', onTime);
      a.removeEventListener('seeked', onSeeked);
      if (rafId.current) cancelAnimationFrame(rafId.current);
      rafId.current = 0;
    };
  }, [audioRef, lines, matchPlaying]);

  useLayoutEffect(() => {
    if (!autoFollow || !matchPlaying || !lines.length) return;
    const now = performance.now();
    if (now - lastScrollAt.current < MIN_SCROLL_INTERVAL_MS) return;
    const root = scrollRef.current;
    if (!root) return;
    const el = root.querySelector(`#lyrics-line-${activeLine}`) as HTMLElement | null;
    if (!el) return;
    programmaticRef.current = true;
    lastScrollAt.current = now;
    const targetTop = el.offsetTop - root.clientHeight * 0.32;
    root.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
    const t = window.setTimeout(() => {
      programmaticRef.current = false;
    }, 520);
    return () => window.clearTimeout(t);
  }, [activeLine, autoFollow, matchPlaying, lines.length, scrollRef, programmaticRef]);

  return activeLine;
}
