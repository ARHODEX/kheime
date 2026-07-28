import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

type Props = {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  active: boolean;
  fallbackDurationSec?: number | null;
  className?: string;
  seekable?: boolean;
};

/** Thin progress strip above the linked-track bar (supports drag/seek). */
export function NamayehProgressBar({
  videoRef,
  active,
  fallbackDurationSec,
  className = '',
  seekable = true,
}: Props) {
  const [pct, setPct] = useState(0);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const duration = useMemo(() => {
    const v = videoRef.current;
    const d =
      v && Number.isFinite(v.duration) && v.duration > 0
        ? v.duration
        : fallbackDurationSec && fallbackDurationSec > 0
          ? fallbackDurationSec
          : 0;
    return d > 0 ? d : 0;
  }, [videoRef, fallbackDurationSec]);

  const sync = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (duration <= 0) {
      setPct(0);
      return;
    }
    setPct(Math.min(100, ((v.currentTime || 0) / duration) * 100));
  }, [videoRef, duration]);

  const seekFromClientX = useCallback(
    (clientX: number) => {
      const v = videoRef.current;
      const wrap = wrapRef.current;
      if (!v || !wrap) return;
      if (!seekable || duration <= 0) return;
      const r = wrap.getBoundingClientRect();
      const x = Math.max(0, Math.min(r.width, clientX - r.left));
      const nextTime = (x / Math.max(1, r.width)) * duration;
      try {
        v.currentTime = Math.max(0, Math.min(duration - 0.05, nextTime));
      } catch {
        /* ignore */
      }
      sync();
    },
    [videoRef, seekable, duration, sync],
  );

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!seekable) return;
      draggingRef.current = true;
      try {
        (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      e.preventDefault();
      e.stopPropagation();
      seekFromClientX(e.clientX);
    },
    [seekable, seekFromClientX],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      seekFromClientX(e.clientX);
    },
    [seekFromClientX],
  );

  const onPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = false;
    try {
      (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (!active) {
      setPct(0);
      return;
    }
    sync();
    const v = videoRef.current;
    if (!v) return;
    const onTick = () => sync();
    v.addEventListener('timeupdate', onTick);
    v.addEventListener('loadedmetadata', onTick);
    v.addEventListener('durationchange', onTick);
    v.addEventListener('seeked', onTick);
    return () => {
      v.removeEventListener('timeupdate', onTick);
      v.removeEventListener('loadedmetadata', onTick);
      v.removeEventListener('durationchange', onTick);
      v.removeEventListener('seeked', onTick);
    };
  }, [active, videoRef, sync]);

  if (!active) return null;

  return (
    <div
      className={`${seekable ? 'pointer-events-auto' : 'pointer-events-none'} ${className}`}
      dir="ltr"
      aria-label="Namayeh progress"
    >
      <div
        ref={wrapRef}
        className={`h-[6px] w-full rounded-full bg-white/20 overflow-hidden relative ${seekable ? 'cursor-ew-resize touch-none' : ''}`}
        dir="ltr"
        role={seekable ? 'slider' : undefined}
        aria-valuemin={0}
        aria-valuemax={duration > 0 ? Math.ceil(duration) : 0}
        aria-valuenow={duration > 0 ? Math.round((pct / 100) * duration) : 0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div
          className="absolute left-0 top-0 bottom-0 bg-teal-400 transition-[width] duration-100 ease-linear rounded-full"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
