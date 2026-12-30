import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Track } from '../../../features/khime/types';
import { isDataSaverActive, preloadNextTrackBundle } from '../../../lib/audioPreload';

export interface NextTrackPreloaderParams {
  audioRef: RefObject<HTMLAudioElement | null>;
  currentTrack: Track | null;
  isPlaying: boolean;
  queue: Track[];
  contextTracks: Track[];
  anchorPath: string | null;
  isShuffle: boolean;
  repeatMode: 'none' | 'all' | 'one';
  fallbackFirstTrack?: Track | null;
}

export function useNextTrackPreloader({
  audioRef,
  currentTrack,
  isPlaying,
  queue,
  contextTracks,
  anchorPath,
  isShuffle,
  repeatMode,
  fallbackFirstTrack = null,
}: NextTrackPreloaderParams) {
  const [preloadedPath, setPreloadedPath] = useState<string | null>(null);
  const triggeredKeyRef = useRef<string>('');
  const shuffleCandidateRef = useRef<{
    anchorPath: string;
    poolSize: number;
    track: Track;
  } | null>(null);

  const upcomingTrack = useMemo<Track | null>(() => {
    if (!currentTrack?.path) return null;
    if (repeatMode === 'one') return null;
    if (queue.length > 0 && queue[0]?.path) return queue[0];

    const pool = contextTracks;
    if (pool.length === 0) return fallbackFirstTrack || null;

    const effectiveAnchor = anchorPath || currentTrack.path;
    const anchorIndex = pool.findIndex((t) => t.path === effectiveAnchor);

    if (isShuffle) {
      if (pool.length === 1) {
        return repeatMode === 'all' ? pool[0] : (fallbackFirstTrack || null);
      }
      const cached = shuffleCandidateRef.current;
      if (
        cached &&
        cached.anchorPath === effectiveAnchor &&
        cached.poolSize === pool.length &&
        pool.some((t) => t.path === cached.track.path)
      ) {
        return cached.track;
      }
      let nextIdx = Math.floor(Math.random() * pool.length);
      if (nextIdx === anchorIndex) {
        nextIdx = (nextIdx + 1) % pool.length;
      }
      const picked = pool[nextIdx] || null;
      if (picked) {
        shuffleCandidateRef.current = {
          anchorPath: effectiveAnchor,
          poolSize: pool.length,
          track: picked,
        };
      }
      return picked;
    }

    if (anchorIndex >= 0) {
      const nextIdx = (anchorIndex + 1) % pool.length;
      if (nextIdx === 0 && repeatMode === 'none') {
        return fallbackFirstTrack || null;
      }
      return pool[nextIdx] || null;
    }

    return pool[0] || fallbackFirstTrack || null;
  }, [currentTrack?.path, repeatMode, queue, contextTracks, anchorPath, isShuffle, fallbackFirstTrack]);

  // Clear stale shuffle candidate when shuffle is disabled or anchor changes
  useEffect(() => {
    if (!isShuffle) {
      shuffleCandidateRef.current = null;
    }
  }, [isShuffle]);

  useEffect(() => {
    if (!currentTrack?.path || !upcomingTrack?.path || !isPlaying) return;
    const audio = audioRef.current;
    if (!audio) return;

    const pairKey = `${currentTrack.path}->${upcomingTrack.path}`;
    if (triggeredKeyRef.current === pairKey) return;

    const maybePreload = () => {
      if (triggeredKeyRef.current === pairKey) return;
      const cur = audio.currentTime || 0;
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (currentTrack.duration || 0);
      const ratio = dur > 0 ? cur / dur : 0;
      const remaining = dur > 0 ? dur - cur : Infinity;

      // Warm upcoming track earlier (5s) on normal networks, or conservatively (8s) on Data Saver
      const minSeconds = isDataSaverActive() ? 8 : 5;
      if (cur >= minSeconds || ratio >= 0.35 || remaining <= 25) {
        triggeredKeyRef.current = pairKey;
        preloadNextTrackBundle({
          current: currentTrack.path,
          next: upcomingTrack.path,
        });
        setPreloadedPath(upcomingTrack.path);
      }
    };

    maybePreload();
    audio.addEventListener('timeupdate', maybePreload);
    return () => {
      audio.removeEventListener('timeupdate', maybePreload);
    };
  }, [audioRef, currentTrack?.path, currentTrack?.duration, upcomingTrack?.path, isPlaying]);

  const consumePreselectedShuffleNext = useCallback(
    (effectiveAnchor: string, pool: Track[]): Track | null => {
      if (!isShuffle || pool.length <= 1) return null;
      const cached = shuffleCandidateRef.current;
      if (
        cached &&
        cached.anchorPath === effectiveAnchor &&
        cached.poolSize === pool.length &&
        pool.some((t) => t.path === cached.track.path)
      ) {
        shuffleCandidateRef.current = null;
        return cached.track;
      }
      return null;
    },
    [isShuffle],
  );

  return {
    upcomingTrack,
    preloadedPath,
    consumePreselectedShuffleNext,
  };
}
