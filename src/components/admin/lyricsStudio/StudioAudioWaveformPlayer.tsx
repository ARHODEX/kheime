import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  AlertTriangle,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
  SkipForward,
} from 'lucide-react';
import type { AcousticAnalysisSummary, StudioLyricSegment } from '../../../shared/aiLyricsTypes';
import { AdminButton } from '../ui/AdminPrimitives';

export function formatMsToTimestamp(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const mins = Math.floor(safe / 60000);
  const secs = ((safe % 60000) / 1000).toFixed(2).padStart(5, '0');
  return `${String(mins).padStart(2, '0')}:${secs}`;
}

export interface StudioAudioWaveformPlayerProps {
  streamUrl: string;
  trackTitle: string;
  trackArtist: string;
  durationMs: number;
  acousticSummary?: AcousticAnalysisSummary | null;
  segments: StudioLyricSegment[];
  activeSegmentId: string | null;
  currentTimeMs: number;
  isPlaying: boolean;
  playbackRate: number;
  loopActiveSegment: boolean;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  onTimeUpdateMs: (ms: number) => void;
  onPlayingChange: (playing: boolean) => void;
  onDurationResolvedMs: (ms: number) => void;
  onPlaybackRateChange: (rate: number) => void;
  onLoopToggle: () => void;
  onSeekMs: (ms: number) => void;
  onJumpNextUncertain: () => void;
  uncertainCount: number;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5];

export function StudioAudioWaveformPlayer({
  streamUrl,
  trackTitle,
  trackArtist,
  durationMs,
  acousticSummary,
  segments,
  activeSegmentId,
  currentTimeMs,
  isPlaying,
  playbackRate,
  loopActiveSegment,
  audioRef,
  onTimeUpdateMs,
  onPlayingChange,
  onDurationResolvedMs,
  onPlaybackRateChange,
  onLoopToggle,
  onSeekMs,
  onJumpNextUncertain,
  uncertainCount,
}: StudioAudioWaveformPlayerProps) {
  const waveBoxRef = useRef<HTMLDivElement>(null);

  const effectiveDurationMs = Math.max(1000, durationMs || acousticSummary?.durationMs || 1000);

  const activeSegment = useMemo(
    () => segments.find((s) => s.id === activeSegmentId) || null,
    [segments, activeSegmentId],
  );

  // Segment loop playback controller
  useEffect(() => {
    if (!loopActiveSegment || !activeSegment || !isPlaying) return;
    const loopEnd = Math.min(effectiveDurationMs, activeSegment.endMs + 700);
    const loopStart = Math.max(0, activeSegment.startMs - 500);
    if (currentTimeMs >= loopEnd || currentTimeMs < loopStart - 1500) {
      onSeekMs(loopStart);
    }
  }, [loopActiveSegment, activeSegment, isPlaying, currentTimeMs, effectiveDurationMs, onSeekMs]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, audioRef]);

  const togglePlay = useCallback(async () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      try {
        await el.play();
      } catch {
        /* ignore browser autoplay error */
      }
    } else {
      el.pause();
    }
  }, [audioRef]);

  const handleWaveformClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = waveBoxRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    // Waveform timeline runs left-to-right (LTR) intentionally for audio scrubbing precision
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeekMs(Math.round(ratio * effectiveDurationMs));
  };

  const peaks = useMemo(() => {
    if (acousticSummary?.waveformPeaks?.length) return acousticSummary.waveformPeaks;
    // Fallback neutral guide bars before acoustic analysis completes
    return Array.from({ length: 120 }, (_, i) => 0.18 + 0.12 * Math.abs(Math.sin(i * 0.45)));
  }, [acousticSummary]);

  const playheadPct = Math.max(0, Math.min(100, (currentTimeMs / effectiveDurationMs) * 100));

  return (
    <div className="rounded-[var(--kh-radius-lg)] border border-[var(--kh-border-default)] bg-[var(--adm-bg-surface)] p-3.5 sm:p-4 space-y-3">
      <audio
        ref={audioRef}
        src={streamUrl}
        preload="metadata"
        onPlay={() => onPlayingChange(true)}
        onPause={() => onPlayingChange(false)}
        onEnded={() => onPlayingChange(false)}
        onTimeUpdate={(e) => onTimeUpdateMs(Math.round(e.currentTarget.currentTime * 1000))}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) {
            onDurationResolvedMs(Math.round(d * 1000));
          }
        }}
      />

      {/* Top Info + Speed + Uncertain Quick Jump */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0 flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void togglePlay()}
            aria-label={isPlaying ? 'توقف پخش' : 'پخش صوت'}
            className="w-10 h-10 rounded-full bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] hover:bg-[var(--kh-accent-hover)] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            {isPlaying ? <Pause size={17} /> : <Play size={17} className="translate-x-[1px]" />}
          </button>

          <div className="min-w-0">
            <div className="text-sm font-bold text-[var(--kh-text-primary)] truncate">{trackTitle}</div>
            <div className="text-xs text-[var(--kh-text-muted)] truncate">{trackArtist}</div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="px-2.5 py-1 rounded-md bg-[var(--adm-bg-canvas)] border border-[var(--kh-border-subtle)] text-xs font-mono text-[var(--kh-accent-hover)] kh-ltr tabular-nums">
            {formatMsToTimestamp(currentTimeMs)} / {formatMsToTimestamp(effectiveDurationMs)}
          </span>

          <div className="flex items-center rounded-md border border-[var(--kh-border-default)] bg-[var(--adm-bg-canvas)] p-0.5">
            {SPEED_OPTIONS.map((sp) => (
              <button
                key={sp}
                type="button"
                onClick={() => onPlaybackRateChange(sp)}
                className={`px-2 py-1 rounded text-[11px] font-mono kh-ltr cursor-pointer transition-colors ${
                  playbackRate === sp
                    ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] font-bold'
                    : 'text-[var(--kh-text-secondary)] hover:text-[var(--kh-text-primary)]'
                }`}
              >
                {sp}x
              </button>
            ))}
          </div>

          <AdminButton
            size="sm"
            variant="secondary"
            onClick={() => onSeekMs(Math.max(0, currentTimeMs - 3000))}
            title="عقب ۳ ثانیه"
          >
            <RotateCcw size={13} />
            <span className="kh-ltr">-3s</span>
          </AdminButton>

          <AdminButton
            size="sm"
            variant="secondary"
            onClick={() => onSeekMs(Math.min(effectiveDurationMs, currentTimeMs + 3000))}
            title="جلو ۳ ثانیه"
          >
            <span className="kh-ltr">+3s</span>
            <RotateCw size={13} />
          </AdminButton>

          <AdminButton
            size="sm"
            variant={loopActiveSegment ? 'primary' : 'secondary'}
            disabled={!activeSegment}
            onClick={onLoopToggle}
            title="تکرار خودکار بازه خط انتخاب‌شده (±0.7s)"
          >
            <Repeat size={13} />
            تکرار خط
          </AdminButton>

          {uncertainCount > 0 ? (
            <AdminButton size="sm" variant="secondary" onClick={onJumpNextUncertain}>
              <AlertTriangle size={13} className="text-amber-300" />
              <span>نامطمئن بعدی ({uncertainCount.toLocaleString('fa-IR')})</span>
              <SkipForward size={12} />
            </AdminButton>
          ) : null}
        </div>
      </div>

      {/* Interactive Acoustic Waveform & Segment Overlay (LTR timeline) */}
      <div
        ref={waveBoxRef}
        onClick={handleWaveformClick}
        dir="ltr"
        title="کلیک برای پرش به زمان دلخواه روی موج صوتی"
        className="relative h-16 w-full rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-canvas)] overflow-hidden cursor-pointer select-none"
      >
        {/* Detected Vocal Regions highlight */}
        {acousticSummary?.regions?.map((reg) => {
          const left = (reg.startMs / effectiveDurationMs) * 100;
          const width = Math.max(0.4, ((reg.endMs - reg.startMs) / effectiveDurationMs) * 100);
          return (
            <div
              key={reg.id}
              style={{ left: `${left}%`, width: `${width}%` }}
              className={`absolute inset-y-0 pointer-events-none ${
                reg.kind === 'vocal' ? 'bg-teal-500/[0.08]' : 'bg-teal-500/[0.03]'
              }`}
            />
          );
        })}

        {/* Uncertain & Active Segments Strip at top */}
        {segments.map((seg) => {
          const left = (seg.startMs / effectiveDurationMs) * 100;
          const width = Math.max(0.4, ((seg.endMs - seg.startMs) / effectiveDurationMs) * 100);
          const isAct = seg.id === activeSegmentId;
          const isUnc = seg.status === 'uncertain' || seg.reviewCategory === 'uncertain';
          if (!isAct && !isUnc && seg.reviewCategory !== 'invalid') return null;
          return (
            <div
              key={seg.id}
              style={{ left: `${left}%`, width: `${width}%` }}
              className={`absolute top-0 h-1.5 pointer-events-none ${
                seg.reviewCategory === 'invalid'
                  ? 'bg-red-400'
                  : isAct
                    ? 'bg-[var(--kh-accent)]'
                    : 'bg-amber-400/80'
              }`}
            />
          );
        })}

        {/* Normalized Waveform Peak Bars */}
        <div className="absolute inset-x-1 inset-y-2 flex items-center gap-[1.5px] pointer-events-none">
          {peaks.map((amp, i) => {
            const pct = (i / Math.max(1, peaks.length - 1)) * 100;
            const passed = pct <= playheadPct;
            const hPct = Math.max(10, Math.min(100, Math.round(amp * 100)));
            return (
              <div
                key={i}
                style={{ height: `${hPct}%` }}
                className={`flex-1 rounded-full transition-colors ${
                  passed ? 'bg-[var(--kh-accent)]' : 'bg-white/20'
                }`}
              />
            );
          })}
        </div>

        {/* Playhead Needle */}
        <div
          style={{ left: `${playheadPct}%` }}
          className="absolute inset-y-0 w-[2px] bg-white shadow-[0_0_8px_rgba(255,255,255,0.75)] pointer-events-none"
        />
      </div>
    </div>
  );
}
