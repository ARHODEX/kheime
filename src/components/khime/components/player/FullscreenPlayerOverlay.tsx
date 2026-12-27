import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  CloudDownload,
  FileText,
  Heart,
  Loader2,
  Minimize2,
  Music,
  PanelRight,
  Pause,
  Play,
  PlusCircle,
  Repeat,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { Track } from '../../../../features/khime/types';
import {
  DEFAULT_COVER_PALETTE,
  extractCoverAccentColor,
  type CoverColorPalette,
} from '../../../../lib/extractCoverColor';
import { APP_LOGO_URL, BRAND_NAME } from '../../../../lib/brand';
import { fetchLyricsForPath, lyricsDisplayText, type LyricsPayload } from '../../../../lib/lyricsApi';
import { SyncedLyricsView } from '../lyrics/SyncedLyricsView';
import { LyricsBadge } from '../tracks/LyricsBadge';

export interface FullscreenPlayerOverlayProps {
  track: Track;
  artists: string[];
  audioRef?: React.RefObject<HTMLAudioElement | null> | null;
  contextLabel?: string;
  isPlaying: boolean;
  isBuffering: boolean;
  isShuffle: boolean;
  repeatMode: 'none' | 'all' | 'one';
  isFavorite: boolean;
  isSavedToPlaylist: boolean;
  isOfflineSaved: boolean;
  offlineBusy: boolean;
  isQueueOpen: boolean;
  showLyricsButton: boolean;
  volume: number;
  isMuted: boolean;
  seekBarSlot: React.ReactNode;
  onExit: () => void;
  onArtistClick: (artist: string) => void;
  onToggleFavorite: () => void;
  onAddToPlaylist: () => void;
  onToggleOffline: () => void;
  onToggleShuffle: () => void;
  onPrev: () => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onCycleRepeat: () => void;
  onOpenLyrics: () => void;
  onSeekLine?: (sec: number) => void;
  onToggleQueue: () => void;
  onToggleMute: () => void;
  onVolumeChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onCoverError?: (e: React.SyntheticEvent<HTMLImageElement>) => void;
}

/**
 * Spotify / Apple Music-style desktop Fullscreen Player view:
 * - Adaptive color backdrop sampled from the current track's cover art
 * - Optional side-by-side responsive live synced lyrics stage with auto-scroll & click-to-seek
 * - Preserves the full bottom track control bar inside fullscreen
 */
export const FullscreenPlayerOverlay: React.FC<FullscreenPlayerOverlayProps> = ({
  track,
  artists,
  audioRef,
  contextLabel,
  isPlaying,
  isBuffering,
  isShuffle,
  repeatMode,
  isFavorite,
  isSavedToPlaylist,
  isOfflineSaved,
  offlineBusy,
  isQueueOpen,
  showLyricsButton,
  volume,
  isMuted,
  seekBarSlot,
  onExit,
  onArtistClick,
  onToggleFavorite,
  onAddToPlaylist,
  onToggleOffline,
  onToggleShuffle,
  onPrev,
  onTogglePlay,
  onNext,
  onCycleRepeat,
  onOpenLyrics,
  onSeekLine,
  onToggleQueue,
  onToggleMute,
  onVolumeChange,
  onCoverError,
}) => {
  const [palette, setPalette] = useState<CoverColorPalette>(DEFAULT_COVER_PALETTE);
  const [showLyricsStage, setShowLyricsStage] = useState(true);
  const [lyrics, setLyrics] = useState<LyricsPayload | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const coverUrl = `/api/cover?file=${encodeURIComponent(track.path)}`;

  useEffect(() => {
    let active = true;
    void extractCoverAccentColor(coverUrl).then((res) => {
      if (active) setPalette(res);
    });
    return () => {
      active = false;
    };
  }, [coverUrl]);

  useEffect(() => {
    if (!showLyricsButton) return;
    const ac = new AbortController();
    setLyricsLoading(true);
    fetchLyricsForPath(track.path, ac.signal)
      .then((data) => {
        if (!ac.signal.aborted) setLyrics(data);
      })
      .finally(() => {
        if (!ac.signal.aborted) setLyricsLoading(false);
      });
    return () => ac.abort();
  }, [track.path, showLyricsButton]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onExit();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onExit]);

  const genres = Array.isArray(track.genres)
    ? track.genres.map((g) => String(g || '').trim()).filter(Boolean)
    : [];

  const lyricsText = lyrics ? lyricsDisplayText(lyrics) : '';
  const hasSynced = Boolean(lyrics?.kind === 'synced' && lyrics.syncedLines?.length);
  const hasLyrics = hasSynced || Boolean(lyricsText.trim());
  const stageActive = showLyricsButton && showLyricsStage && (lyricsLoading || hasLyrics);

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label="پخش تمام‌صفحه"
      className="fixed inset-0 z-[200] flex flex-col justify-between overflow-hidden bg-[#070a0a] text-white"
    >
      {/* Adaptive Ambient Cover Backdrop + Scrim for High Contrast */}
      <div
        className="pointer-events-none absolute inset-0 transition-all duration-700"
        style={{ background: palette.topGradient }}
        aria-hidden
      />
      <div
        className="pointer-events-none absolute inset-0 transition-all duration-700"
        style={{ background: palette.bottomGradient, opacity: 0.76 }}
        aria-hidden
      />

      {/* Top Chrome */}
      <header className="relative z-10 flex items-center justify-between gap-4 px-5 sm:px-10 pt-5 pb-3">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={APP_LOGO_URL}
            alt={BRAND_NAME}
            className="w-8 h-8 object-contain opacity-90 shrink-0"
          />
          {contextLabel ? (
            <div className="min-w-0">
              <p className="text-[11px] font-bold text-slate-300/80">در حال پخش از</p>
              <p className="text-xs font-black text-white truncate">{contextLabel}</p>
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {showLyricsButton && hasLyrics ? (
            <button
              type="button"
              onClick={() => setShowLyricsStage((v) => !v)}
              className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-bold backdrop-blur-md transition cursor-pointer whitespace-nowrap ${
                showLyricsStage
                  ? 'bg-teal-500/20 border-teal-400/45 text-teal-100'
                  : 'bg-black/40 hover:bg-white/15 border-white/15 text-white'
              }`}
            >
              <FileText size={14} />
              <span>متن نوا</span>
              <LyricsBadge kind={hasSynced ? 'synced' : 'plain'} />
            </button>
          ) : null}
          <button
            type="button"
            onClick={onExit}
            aria-label="خروج از حالت تمام‌صفحه"
            title="خروج از حالت تمام‌صفحه"
            className="inline-flex items-center gap-2 rounded-full bg-black/40 hover:bg-white/15 border border-white/15 px-3.5 py-2 text-xs font-bold text-white backdrop-blur-md transition cursor-pointer whitespace-nowrap"
          >
            <Minimize2 size={15} />
            <span className="hidden sm:inline">خروج از تمام‌صفحه</span>
          </button>
        </div>
      </header>

      {/* Center Stage: Cover Art + Optional Live Synced Lyrics Split */}
      <div
        className={`relative z-10 flex-1 min-h-0 px-5 sm:px-10 py-3 ${
          stageActive
            ? 'grid grid-cols-1 lg:grid-cols-[minmax(300px,420px)_1fr] items-center gap-6 lg:gap-12 max-w-[1440px] w-full mx-auto'
            : 'flex flex-col items-center justify-center text-center'
        }`}
      >
        <div
          className={`flex flex-col items-center justify-center text-center ${
            stageActive ? 'hidden lg:flex' : ''
          }`}
        >
          <div
            className={`rounded-2xl overflow-hidden bg-[#181e1e] shadow-[0_30px_90px_rgba(0,0,0,0.75)] ring-1 ring-white/15 relative flex items-center justify-center transition-all duration-500 ${
              stageActive
                ? 'w-[min(40vh,340px)] h-[min(40vh,340px)]'
                : 'w-[min(42vh,340px)] h-[min(42vh,340px)] sm:w-[min(46vh,390px)] sm:h-[min(46vh,390px)]'
            }`}
          >
            <Music size={64} className="text-slate-600" />
            <img
              key={track.path}
              src={coverUrl}
              alt={track.title || track.name}
              referrerPolicy="no-referrer"
              onError={onCoverError}
              className="w-full h-full object-cover absolute inset-0"
            />
          </div>

          <div className="mt-6 max-w-md px-2">
            <div className="flex items-center justify-center gap-2">
              <h2 className="text-2xl sm:text-3xl font-black text-white leading-tight drop-shadow">
                {track.title || track.name}
              </h2>
              {hasLyrics ? <LyricsBadge kind={hasSynced ? 'synced' : 'plain'} size="md" /> : null}
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-x-1.5 text-sm sm:text-base font-bold text-slate-200/90">
              {artists.length > 0 ? (
                artists.map((artist, idx) => (
                  <React.Fragment key={`${artist}-${idx}`}>
                    <button
                      type="button"
                      onClick={() => {
                        onExit();
                        onArtistClick(artist);
                      }}
                      className="hover:text-teal-300 hover:underline cursor-pointer"
                    >
                      {artist}
                    </button>
                    {idx < artists.length - 1 ? <span className="text-white/40">·</span> : null}
                  </React.Fragment>
                ))
              ) : (
                <span className="text-slate-400">هنرمند نامشخص</span>
              )}
            </div>
            {genres.length > 0 ? (
              <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 text-xs text-white/70">
                <span>{genres.join(' · ')}</span>
              </div>
            ) : null}
          </div>
        </div>

        {stageActive ? (
          <div className="h-full min-h-0 flex flex-col">
            {lyricsLoading ? (
              <div className="flex-1 flex flex-col items-center justify-center gap-3 text-white/60">
                <Loader2 size={26} className="animate-spin text-teal-400" />
                <span className="text-xs font-bold">در حال بارگذاری متن نوا…</span>
              </div>
            ) : lyrics ? (
              <SyncedLyricsView
                audioRef={audioRef}
                kind={lyrics.kind}
                text={lyricsText}
                syncedLines={lyrics.syncedLines ?? []}
                matchPlaying={true}
                variant="stage"
                onSeekLine={onSeekLine}
              />
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Bottom Track Control Bar Preserved Inside Fullscreen */}
      <footer className="relative z-10 w-full bg-black/55 backdrop-blur-xl border-t border-white/10 h-24 px-6 flex items-center justify-between gap-4">
        {/* Track Summary + Favorite + Offline + Add to Playlist (+) */}
        <div className="flex items-center gap-3 w-[30%] min-w-0">
          <div className="w-13 h-13 rounded-lg overflow-hidden bg-[#222] shrink-0 relative flex items-center justify-center">
            <Music size={20} className="text-slate-600" />
            <img
              key={`fs-thumb-${track.path}`}
              src={coverUrl}
              alt=""
              referrerPolicy="no-referrer"
              onError={onCoverError}
              className="w-full h-full object-cover absolute inset-0"
            />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-white truncate">{track.title || track.name}</p>
            <p className="text-xs text-slate-300 truncate">{artists.join(' · ') || 'هنرمند نامشخص'}</p>
          </div>
          <button
            type="button"
            onClick={onAddToPlaylist}
            aria-label="افزودن به پلی‌لیست"
            title="افزودن به پلی‌لیست"
            className={`w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 transition cursor-pointer shrink-0 ${
              isSavedToPlaylist ? 'text-teal-400' : 'text-slate-200 hover:text-white'
            }`}
          >
            {isSavedToPlaylist ? <CheckCircle2 size={19} /> : <PlusCircle size={19} />}
          </button>
          <button
            type="button"
            onClick={onToggleFavorite}
            aria-label="پسندیدن"
            className={`w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 transition cursor-pointer shrink-0 ${
              isFavorite ? 'text-teal-400' : 'text-slate-200 hover:text-white'
            }`}
          >
            <Heart size={18} fill={isFavorite ? 'currentColor' : 'none'} />
          </button>
          <button
            type="button"
            disabled={offlineBusy}
            onClick={onToggleOffline}
            aria-label={isOfflineSaved ? 'برداشتن از آفلاین' : 'ذخیره برای آفلاین'}
            className={`w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 transition cursor-pointer shrink-0 disabled:opacity-50 ${
              isOfflineSaved ? 'text-teal-300' : 'text-slate-200 hover:text-white'
            }`}
          >
            {offlineBusy ? <Loader2 size={16} className="animate-spin" /> : <CloudDownload size={18} />}
          </button>
        </div>

        {/* Center Playback Controls & Seekbar */}
        <div className="flex flex-col items-center gap-2 w-[40%] max-w-[600px]">
          <div className="flex items-center gap-1" dir="ltr">
            <button
              type="button"
              onClick={onToggleShuffle}
              aria-label="تصادفی"
              className={`w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 transition cursor-pointer ${
                isShuffle ? 'text-teal-400' : 'text-slate-200 hover:text-white'
              }`}
            >
              <Shuffle size={18} />
            </button>
            <button
              type="button"
              onClick={onPrev}
              aria-label="قبلی"
              className="w-9 h-9 rounded-full flex items-center justify-center text-slate-200 hover:text-white hover:bg-white/10 transition cursor-pointer"
            >
              <SkipBack size={20} fill="currentColor" />
            </button>
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'توقف' : 'پخش'}
              className="w-10 h-10 bg-white rounded-full flex items-center justify-center text-black hover:scale-105 active:scale-95 transition shadow-lg cursor-pointer"
            >
              {isBuffering ? (
                <Loader2 size={18} className="animate-spin text-black" />
              ) : isPlaying ? (
                <Pause fill="black" size={18} />
              ) : (
                <Play fill="black" size={18} className="ml-0.5" />
              )}
            </button>
            <button
              type="button"
              onClick={onNext}
              aria-label="بعدی"
              className="w-9 h-9 rounded-full flex items-center justify-center text-slate-200 hover:text-white hover:bg-white/10 transition cursor-pointer"
            >
              <SkipForward size={20} fill="currentColor" />
            </button>
            <button
              type="button"
              onClick={onCycleRepeat}
              aria-label="تکرار"
              className={`w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 transition cursor-pointer ${
                repeatMode !== 'none' ? 'text-teal-400' : 'text-slate-200 hover:text-white'
              }`}
            >
              <Repeat size={18} />
            </button>
          </div>
          {seekBarSlot}
        </div>

        {/* Left Action Cluster: Lyrics + Queue + Volume + Exit Fullscreen */}
        <div className="flex items-center justify-end gap-2.5 w-[30%]">
          {showLyricsButton ? (
            <button
              type="button"
              onClick={() => {
                onExit();
                onOpenLyrics();
              }}
              className="p-2 rounded-full text-slate-200 hover:text-white hover:bg-white/10 transition cursor-pointer"
              title="متن نوا"
              aria-label="متن نوا"
            >
              <FileText size={18} />
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              onExit();
              onToggleQueue();
            }}
            className={`p-2 rounded-full transition cursor-pointer hover:bg-white/10 ${
              isQueueOpen ? 'text-teal-400' : 'text-slate-200 hover:text-white'
            }`}
            title="صف پخش"
            aria-label="صف پخش"
          >
            <PanelRight size={19} />
          </button>

          <div className="flex items-center gap-2 group player-controls-ltr">
            <button type="button" onClick={onToggleMute} className="cursor-pointer" aria-label="بی‌صدا">
              {isMuted || volume === 0 ? (
                <VolumeX size={18} className="text-slate-300" />
              ) : (
                <Volume2 size={18} className="text-slate-300 group-hover:text-white" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={isMuted ? 0 : volume}
              onChange={onVolumeChange}
              className="w-24 h-1 bg-white/20 rounded-full appearance-none cursor-pointer accent-teal-400"
              aria-label="بلندی صدا"
            />
          </div>

          <button
            type="button"
            onClick={onExit}
            title="خروج از تمام‌صفحه"
            aria-label="خروج از تمام‌صفحه"
            className="p-2 rounded-full text-teal-300 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <Minimize2 size={18} />
          </button>
        </div>
      </footer>
    </div>
  );
};
