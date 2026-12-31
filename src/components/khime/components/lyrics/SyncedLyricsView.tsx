import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownToLine } from 'lucide-react';
import { useLyricsPlaybackHighlight } from '../../../../hooks/useLyricsPlaybackHighlight';
import type { LyricsKind } from '../../../../lib/lyricsApi';
import { formatTime } from '../../../../features/khime/utils/format';

export type SyncedLyricsVariant = 'fullscreen' | 'stage' | 'panel' | 'compact' | 'inline';

export type SyncedLyricsViewProps = {
  audioRef?: React.RefObject<HTMLAudioElement | null> | null;
  kind: LyricsKind;
  text: string;
  syncedLines: { time: number; endTime?: number; text: string; isInstrumental?: boolean }[];
  matchPlaying: boolean;
  variant?: SyncedLyricsVariant;
  autoFollow?: boolean;
  onAutoFollowChange?: (next: boolean) => void;
  onSeekLine?: (sec: number) => void;
  scrollRefExternal?: React.RefObject<HTMLDivElement | null>;
  programmaticScrollRefExternal?: React.MutableRefObject<boolean>;
  /** For plain non-synced lyrics in inline view (e.g. shared track page) */
  maxPlainLinesCollapsed?: number;
  className?: string;
};

const PERSIAN_OR_ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

function detectLineDir(text: string): 'rtl' | 'ltr' {
  return PERSIAN_OR_ARABIC_RE.test(text) ? 'rtl' : 'ltr';
}

function getVariantStyles(variant: SyncedLyricsVariant) {
  switch (variant) {
    case 'fullscreen':
      return {
        scroller: 'h-full overflow-y-auto overflow-x-hidden custom-scrollbar px-5 sm:px-10 md:px-16 lg:px-20',
        inner: 'mx-auto w-full max-w-4xl py-[22vh] sm:py-[24vh] space-y-2 sm:space-y-3',
        active: 'text-[1.45rem] sm:text-[1.85rem] md:text-[2.25rem] lg:text-[2.55rem] font-black text-white opacity-100 scale-[1.02] leading-[1.45]',
        near: 'text-[1.125rem] sm:text-[1.4rem] md:text-[1.65rem] lg:text-[1.85rem] font-bold text-white/62 opacity-100 leading-[1.5]',
        far: 'text-[1.05rem] sm:text-[1.3rem] md:text-[1.5rem] lg:text-[1.7rem] font-semibold text-white/30 opacity-85 leading-[1.5]',
        idle: 'text-[1.1rem] sm:text-[1.35rem] md:text-[1.55rem] lg:text-[1.75rem] font-semibold text-white/75 leading-[1.55]',
        plain: 'text-[1.1rem] sm:text-[1.35rem] md:text-[1.55rem] font-medium text-white/85 leading-[1.9]',
        linePad: 'px-4 py-2.5 sm:px-5 sm:py-3 rounded-2xl',
        align: 'center' as const,
        anchorRatio: 0.38,
        mask: true,
      };
    case 'stage':
      return {
        scroller: 'h-full overflow-y-auto overflow-x-hidden custom-scrollbar px-4 sm:px-8 lg:px-10',
        inner: 'mx-auto w-full max-w-2xl py-[18vh] space-y-1.5 sm:space-y-2.5',
        active: 'text-[1.3rem] sm:text-[1.65rem] lg:text-[2rem] font-black text-white opacity-100 scale-[1.015] leading-[1.45]',
        near: 'text-[1.05rem] sm:text-[1.25rem] lg:text-[1.45rem] font-bold text-white/58 opacity-100 leading-[1.5]',
        far: 'text-[1rem] sm:text-[1.15rem] lg:text-[1.3rem] font-semibold text-white/28 opacity-85 leading-[1.5]',
        idle: 'text-[1.05rem] sm:text-[1.2rem] lg:text-[1.4rem] font-semibold text-white/75 leading-[1.55]',
        plain: 'text-[1rem] sm:text-[1.2rem] lg:text-[1.35rem] font-medium text-white/85 leading-[1.85]',
        linePad: 'px-3.5 py-2 rounded-2xl',
        align: 'start' as const,
        anchorRatio: 0.36,
        mask: true,
      };
    case 'panel':
      return {
        scroller: 'h-full overflow-y-auto overflow-x-hidden custom-scrollbar px-3',
        inner: 'w-full py-[14vh] space-y-1',
        active: 'text-[1.05rem] font-black text-white opacity-100 scale-[1.015] leading-[1.5]',
        near: 'text-[0.9rem] font-bold text-white/55 opacity-100 leading-[1.55]',
        far: 'text-[0.875rem] font-medium text-white/28 opacity-85 leading-[1.55]',
        idle: 'text-[0.9rem] font-medium text-white/72 leading-[1.6]',
        plain: 'text-[0.875rem] font-normal text-white/82 leading-[1.85]',
        linePad: 'px-2.5 py-1.5 rounded-xl',
        align: 'start' as const,
        anchorRatio: 0.35,
        mask: true,
      };
    case 'compact':
      return {
        scroller: 'max-h-[340px] sm:max-h-[380px] overflow-y-auto overflow-x-hidden custom-scrollbar px-3',
        inner: 'w-full py-12 space-y-1',
        active: 'text-[1.15rem] sm:text-[1.25rem] font-black text-white opacity-100 scale-[1.02] leading-[1.5]',
        near: 'text-[0.95rem] sm:text-[1rem] font-semibold text-white/55 opacity-100 leading-[1.55]',
        far: 'text-[0.9rem] sm:text-[0.95rem] font-medium text-white/30 opacity-85 leading-[1.55]',
        idle: 'text-[0.95rem] font-medium text-white/75 leading-[1.65]',
        plain: 'text-[0.95rem] font-medium text-white/85 leading-[1.85]',
        linePad: 'px-3 py-1.5 rounded-xl',
        align: 'center' as const,
        anchorRatio: 0.38,
        mask: true,
      };
    case 'inline':
    default:
      return {
        scroller: 'max-h-[420px] sm:max-h-[480px] overflow-y-auto overflow-x-hidden custom-scrollbar px-3 sm:px-6',
        inner: 'mx-auto w-full max-w-3xl py-10 space-y-1.5',
        active: 'text-[1.2rem] sm:text-[1.45rem] font-black text-white opacity-100 scale-[1.015] leading-[1.5]',
        near: 'text-[1rem] sm:text-[1.125rem] font-semibold text-white/60 opacity-100 leading-[1.55]',
        far: 'text-[0.95rem] sm:text-[1.05rem] font-medium text-white/34 opacity-90 leading-[1.55]',
        idle: 'text-[1rem] sm:text-[1.125rem] font-medium text-white/80 leading-[1.7]',
        plain: 'text-[0.975rem] sm:text-[1.075rem] font-normal text-white/85 leading-[1.9]',
        linePad: 'px-3.5 py-2 rounded-xl',
        align: 'start' as const,
        anchorRatio: 0.36,
        mask: true,
      };
  }
}

type LineProps = {
  index: number;
  line: { time: number; endTime?: number; text: string; isInstrumental?: boolean };
  distance: number;
  highlightEnabled: boolean;
  canSeek: boolean;
  styles: ReturnType<typeof getVariantStyles>;
  showTimestamp: boolean;
  onSeek: (sec: number) => void;
};

const LyricLineRow = memo(function LyricLineRow({
  index,
  line,
  distance,
  highlightEnabled,
  canSeek,
  styles,
  showTimestamp,
  onSeek,
}: LineProps) {
  const dir = detectLineDir(line.text);
  const isActive = highlightEnabled && distance === 0;
  const isNear = highlightEnabled && distance === 1;
  const handleClick = useCallback(() => {
    if (canSeek) onSeek(line.time);
  }, [canSeek, line.time, onSeek]);

  const textToneClass = !highlightEnabled || distance < 0
    ? styles.idle
    : isActive
      ? styles.active
      : isNear
        ? styles.near
        : styles.far;

  const alignClass =
    styles.align === 'center'
      ? 'text-center justify-center'
      : dir === 'rtl'
        ? 'text-right justify-start'
        : 'text-left justify-start';

  const originClass =
    styles.align === 'center'
      ? 'origin-center'
      : dir === 'rtl'
        ? 'origin-right'
        : 'origin-left';

  return (
    <button
      type="button"
      data-lyric-index={index}
      dir={dir}
      onClick={handleClick}
      disabled={!canSeek}
      className={`group relative flex items-center gap-3 w-full ${styles.linePad} ${alignClass} ${originClass} border transition-[opacity,transform,background-color,color,border-color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[transform,opacity] focus-visible:outline-2 focus-visible:outline-teal-400 ${
        canSeek ? 'cursor-pointer hover:bg-white/[0.06] hover:text-white' : 'cursor-default'
      } ${
        isActive
          ? 'bg-white/[0.09] border-white/[0.12] shadow-[0_8px_32px_rgba(20,184,166,0.12)]'
          : 'border-transparent'
      }`}
    >
      <span className={`block break-words transition-colors duration-300 ${textToneClass}`}>
        {line.text || '\u00a0'}
      </span>
      {showTimestamp ? (
        <span
          dir="ltr"
          className={`shrink-0 text-[11px] font-mono tabular-nums transition-opacity duration-150 ${
            isActive
              ? 'text-teal-300/90 opacity-90'
              : 'text-white/40 opacity-0 group-hover:opacity-100'
          }`}
        >
          {formatTime(line.time)}
        </span>
      ) : null}
    </button>
  );
});

export const SyncedLyricsView = memo(function SyncedLyricsView({
  audioRef,
  kind,
  text,
  syncedLines,
  matchPlaying,
  variant = 'fullscreen',
  autoFollow: autoFollowProp,
  onAutoFollowChange,
  onSeekLine,
  scrollRefExternal,
  programmaticScrollRefExternal,
  className = '',
}: SyncedLyricsViewProps) {
  const internalScrollRef = useRef<HTMLDivElement | null>(null);
  const internalProgrammaticRef = useRef(false);
  const scrollRef = scrollRefExternal ?? internalScrollRef;
  const programmaticRef = programmaticScrollRefExternal ?? internalProgrammaticRef;

  const [internalAutoFollow, setInternalAutoFollow] = useState(true);
  const isControlled = typeof autoFollowProp === 'boolean' && typeof onAutoFollowChange === 'function';
  const autoFollow = isControlled ? autoFollowProp : internalAutoFollow;
  const setAutoFollow = useCallback(
    (next: boolean) => {
      if (isControlled) onAutoFollowChange!(next);
      else setInternalAutoFollow(next);
    },
    [isControlled, onAutoFollowChange],
  );

  const syncedMode = kind === 'synced' && syncedLines.length > 0;
  const highlightEnabled = matchPlaying && syncedMode;
  const styles = getVariantStyles(variant);
  const canSeek = Boolean(onSeekLine) && syncedMode;
  const showTimestamp = variant === 'fullscreen' || variant === 'stage' || variant === 'inline';

  const activeLine = useLyricsPlaybackHighlight({
    audioRef,
    scrollRef,
    programmaticRef,
    lines: syncedLines,
    matchPlaying: highlightEnabled,
    autoFollow: autoFollow && highlightEnabled,
    anchorRatio: styles.anchorRatio,
  });

  // Reset auto-follow when switching tracks / lyrics length
  const prevLenRef = useRef(syncedLines.length);
  useEffect(() => {
    if (prevLenRef.current !== syncedLines.length) {
      prevLenRef.current = syncedLines.length;
      if (!isControlled) setInternalAutoFollow(true);
    }
  }, [syncedLines.length, isControlled]);

  const handleUserScrollIntent = useCallback(() => {
    if (!highlightEnabled || programmaticRef.current) return;
    if (autoFollow) setAutoFollow(false);
  }, [highlightEnabled, programmaticRef, autoFollow, setAutoFollow]);

  const handleSeek = useCallback(
    (sec: number) => {
      if (!onSeekLine) return;
      setAutoFollow(true);
      onSeekLine(sec);
    },
    [onSeekLine, setAutoFollow],
  );

  const handleRecenter = useCallback(() => {
    setAutoFollow(true);
    const root = scrollRef.current;
    if (!root) return;
    const targetIdx = activeLine >= 0 ? activeLine : 0;
    const el = root.querySelector(`[data-lyric-index="${targetIdx}"]`) as HTMLElement | null;
    if (!el) return;
    const rootRect = root.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const targetTop = elRect.top - rootRect.top + root.scrollTop - root.clientHeight * styles.anchorRatio + elRect.height * 0.5;
    programmaticRef.current = true;
    root.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
    window.setTimeout(() => {
      programmaticRef.current = false;
    }, 560);
  }, [setAutoFollow, scrollRef, activeLine, styles.anchorRatio, programmaticRef]);

  const maskStyle: React.CSSProperties | undefined = styles.mask
    ? {
        WebkitMaskImage:
          'linear-gradient(to bottom, transparent 0%, black 11%, black 89%, transparent 100%)',
        maskImage:
          'linear-gradient(to bottom, transparent 0%, black 11%, black 89%, transparent 100%)',
      }
    : undefined;

  if (syncedMode) {
    return (
      <div className={`relative flex-1 min-h-0 flex flex-col ${className}`}>
        <div
          ref={scrollRef}
          onWheel={handleUserScrollIntent}
          onTouchMove={handleUserScrollIntent}
          className={styles.scroller}
          style={maskStyle}
        >
          <div className={styles.inner}>
            {!matchPlaying ? (
              <p className="text-center text-xs font-medium text-amber-200/85 pb-4 px-2">
                این نوا را پخش کنید تا هایلایت زنده و اسکرول خودکار فعال شود.
              </p>
            ) : null}
            {syncedLines.map((line, i) => (
              <LyricLineRow
                key={`${line.time}-${i}`}
                index={i}
                line={line}
                distance={activeLine >= 0 ? Math.abs(i - activeLine) : -1}
                highlightEnabled={highlightEnabled}
                canSeek={canSeek}
                styles={styles}
                showTimestamp={showTimestamp}
                onSeek={handleSeek}
              />
            ))}
          </div>
        </div>

        {highlightEnabled && !autoFollow ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 sm:bottom-5 flex justify-center z-10 px-3">
            <button
              type="button"
              onClick={handleRecenter}
              className="pointer-events-auto inline-flex items-center gap-2 rounded-full bg-teal-500 hover:bg-teal-400 text-[#051412] px-4 py-2 text-xs font-black shadow-[0_10px_28px_rgba(0,0,0,0.45)] transition-transform active:scale-95 cursor-pointer whitespace-nowrap"
            >
              <ArrowDownToLine size={14} />
              <span>بازگشت به خط در حال پخش</span>
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  // Plain non-synced lyrics
  const plainLines = String(text || '').split(/\r?\n/);
  return (
    <div className={`relative flex-1 min-h-0 flex flex-col ${className}`}>
      <div
        ref={scrollRef}
        className={styles.scroller}
        style={maskStyle}
      >
        <div className={variant === 'fullscreen' ? 'mx-auto w-full max-w-3xl py-12 sm:py-16 space-y-2' : 'mx-auto w-full max-w-3xl py-8 space-y-1.5'}>
          {plainLines.map((line, i) => {
            const trimmed = line.trim();
            if (!trimmed) return <div key={`gap-${i}`} className="h-3" aria-hidden="true" />;
            const dir = detectLineDir(trimmed);
            const alignClass =
              styles.align === 'center' ? 'text-center' : dir === 'rtl' ? 'text-right' : 'text-left';
            return (
              <p
                key={`plain-${i}`}
                dir={dir}
                className={`${styles.plain} ${alignClass} break-words px-2`}
              >
                {trimmed}
              </p>
            );
          })}
        </div>
      </div>
    </div>
  );
});
