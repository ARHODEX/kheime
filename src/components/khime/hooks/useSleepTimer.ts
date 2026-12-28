import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';

export type PlaybackSpeedOption = 0.85 | 1 | 1.25 | 1.5;
export type SleepTimerMode = 'off' | 'minutes' | 'track_end';

export const PLAYBACK_SPEED_OPTIONS: PlaybackSpeedOption[] = [0.85, 1, 1.25, 1.5];
export const SLEEP_MINUTE_PRESETS = [15, 30, 45, 60] as const;

const SPEED_STORAGE_KEY = 'khime_playback_rate';
const FADE_WINDOW_SEC = 15;

function readInitialSpeed(): PlaybackSpeedOption {
  try {
    const raw = Number(localStorage.getItem(SPEED_STORAGE_KEY));
    if (raw === 0.85 || raw === 1 || raw === 1.25 || raw === 1.5) return raw;
  } catch {
    /* ignore */
  }
  return 1;
}

export function formatCountdownFa(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (h > 0) return `${h}:${pad(m)}:${pad(s)}`;
  return `${m}:${pad(s)}`;
}

export type UseSleepTimerArgs = {
  audioRef: React.RefObject<HTMLAudioElement | null>;
  volume: number;
  isMuted: boolean;
  trackPath?: string | null;
  onSleepExpired: (reason: 'minutes' | 'track_end') => void;
};

export function useSleepTimer({
  audioRef,
  volume,
  isMuted,
  trackPath,
  onSleepExpired,
}: UseSleepTimerArgs) {
  const [playbackRate, setPlaybackRateState] = useState<PlaybackSpeedOption>(readInitialSpeed);
  const [sleepMode, setSleepMode] = useState<SleepTimerMode>('off');
  const [sleepEndAt, setSleepEndAt] = useState<number | null>(null);
  const [remainingSec, setRemainingSec] = useState<number | null>(null);

  const onExpireRef = useRef(onSleepExpired);
  onExpireRef.current = onSleepExpired;
  const baseVolumeRef = useRef(volume);
  baseVolumeRef.current = volume;
  const isMutedRef = useRef(isMuted);
  isMutedRef.current = isMuted;

  const restoreAudioVolume = useCallback(() => {
    const a = audioRef.current;
    if (!a) return;
    const target = isMutedRef.current ? 0 : Math.min(1, Math.max(0, baseVolumeRef.current / 100));
    try {
      a.volume = target;
    } catch {
      /* ignore */
    }
  }, [audioRef]);

  const setPlaybackRate = useCallback(
    (next: PlaybackSpeedOption) => {
      setPlaybackRateState(next);
      try {
        localStorage.setItem(SPEED_STORAGE_KEY, String(next));
      } catch {
        /* ignore */
      }
      if (audioRef.current) {
        try {
          audioRef.current.playbackRate = next;
        } catch {
          /* ignore */
        }
      }
    },
    [audioRef],
  );

  // Re-apply playback rate when track changes or audio mounts
  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    try {
      if (a.playbackRate !== playbackRate) {
        a.playbackRate = playbackRate;
      }
    } catch {
      /* ignore */
    }
  }, [audioRef, playbackRate, trackPath]);

  const startSleepMinutes = useCallback(
    (minutes: number) => {
      const cleanMin = Math.max(1, Math.min(240, Math.round(minutes)));
      const endAt = Date.now() + cleanMin * 60_000;
      restoreAudioVolume();
      setSleepMode('minutes');
      setSleepEndAt(endAt);
      setRemainingSec(cleanMin * 60);
    },
    [restoreAudioVolume],
  );

  const startSleepTrackEnd = useCallback(() => {
    restoreAudioVolume();
    setSleepMode('track_end');
    setSleepEndAt(null);
    setRemainingSec(null);
  }, [restoreAudioVolume]);

  const cancelSleepTimer = useCallback(() => {
    setSleepMode('off');
    setSleepEndAt(null);
    setRemainingSec(null);
    restoreAudioVolume();
  }, [restoreAudioVolume]);

  // Countdown + smooth 15-second fade-out for minute mode
  useEffect(() => {
    if (sleepMode !== 'minutes' || !sleepEndAt) {
      setRemainingSec(null);
      return;
    }

    const tick = () => {
      const diffMs = sleepEndAt - Date.now();
      if (diffMs <= 0) {
        const a = audioRef.current;
        if (a) {
          try {
            a.pause();
          } catch {
            /* ignore */
          }
        }
        setSleepMode('off');
        setSleepEndAt(null);
        setRemainingSec(null);
        restoreAudioVolume();
        onExpireRef.current('minutes');
        return;
      }

      const secLeft = diffMs / 1000;
      setRemainingSec(Math.ceil(secLeft));

      const a = audioRef.current;
      if (a && !isMutedRef.current) {
        const targetFull = Math.min(1, Math.max(0, baseVolumeRef.current / 100));
        if (secLeft <= FADE_WINDOW_SEC) {
          const factor = Math.max(0.03, Math.min(1, secLeft / FADE_WINDOW_SEC));
          try {
            a.volume = targetFull * factor;
          } catch {
            /* ignore */
          }
        }
      }
    };

    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [sleepMode, sleepEndAt, audioRef, restoreAudioVolume]);

  /**
   * Called from handleTrackEnded(). Returns `true` if sleep-at-end-of-track consumed the event
   * so caller should pause instead of advancing to the next track.
   */
  const consumeTrackEndSleep = useCallback((): boolean => {
    if (sleepMode !== 'track_end') return false;
    setSleepMode('off');
    setSleepEndAt(null);
    setRemainingSec(null);
    restoreAudioVolume();
    if (audioRef.current) {
      try {
        audioRef.current.pause();
      } catch {
        /* ignore */
      }
    }
    onExpireRef.current('track_end');
    return true;
  }, [sleepMode, audioRef, restoreAudioVolume]);

  return {
    playbackRate,
    setPlaybackRate,
    sleepMode,
    remainingSec,
    startSleepMinutes,
    startSleepTrackEnd,
    cancelSleepTimer,
    consumeTrackEndSleep,
  };
}
