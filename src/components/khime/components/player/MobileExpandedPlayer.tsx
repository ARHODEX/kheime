import React, { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  CheckCircle2,
  ChevronDown,
  CloudDownload,
  Flag,
  Gauge,
  Heart,
  Image as ImageIcon,
  ListMusic,
  Loader2,
  Moon,
  MoreHorizontal,
  Music,
  Pause,
  Play,
  PlusCircle,
  Repeat,
  Repeat1,
  Share2,
  Shuffle,
  SkipBack,
  SkipForward,
  User,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import type { Track } from '../../../../features/khime/types';
import type { DataSaverMode } from '../../../../lib/audioPreload';
import type { LyricsPayload } from '../../../../lib/lyricsApi';
import { useCoverAccentColor } from '../../../../hooks/useCoverAccentColor';
import {
  PLAYBACK_SPEED_OPTIONS,
  SLEEP_MINUTE_PRESETS,
  formatCountdownFa,
  type PlaybackSpeedOption,
  type SleepTimerMode,
} from '../../hooks/useSleepTimer';
import { SyncedLyricsView } from '../lyrics/SyncedLyricsView';
import { PlayerSeekBar } from './PlayerSeekBar';

export interface MobileExpandedPlayerProps {
  track: Track | null;
  artists: string[];
  contextLabel: string;
  isPlaying: boolean;
  isBuffering: boolean;
  isShuffle: boolean;
  repeatMode: 'none' | 'all' | 'one';
  isFavorite: boolean;
  isOfflineSaved: boolean;
  offlineBusy: boolean;
  queueCount: number;
  volume: number;
  isMuted: boolean;
  playbackRate: PlaybackSpeedOption;
  sleepMode: SleepTimerMode;
  sleepRemainingSec: number | null;
  dataSaverMode: DataSaverMode;
  dataSaverActive: boolean;
  reducedMotion: boolean;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  lyricsSectionRef: React.RefObject<HTMLDivElement | null>;
  titleMarqueeRef: React.RefObject<HTMLParagraphElement | null>;
  artistMarqueeRef: React.RefObject<HTMLDivElement | null>;
  lyricsStatus: 'idle' | 'loading' | 'ready' | 'empty' | 'error';
  lyricsText: string | null;
  lyricsPayload: LyricsPayload | null;
  onClose: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (time: number) => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleFavorite: () => void;
  onAddToPlaylist: () => void;
  onToggleOffline: () => void;
  onOpenQueue: () => void;
  onOpenLyricsFull: () => void;
  onArtistClick: (artist: string) => void;
  onShareTrack?: () => void;
  onCreateStory?: () => void;
  onReportTrack: () => void;
  onToggleMute: () => void;
  onVolumeChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onChangePlaybackRate: (rate: PlaybackSpeedOption) => void;
  onStartSleepMinutes: (minutes: number) => void;
  onStartSleepTrackEnd: () => void;
  onCancelSleepTimer: () => void;
  onChangeDataSaverMode: (mode: DataSaverMode) => void;
  onCoverReady: () => void;
  onCoverError: (e: React.SyntheticEvent<HTMLImageElement>) => void;
}

/**
 * Full-screen Spotify-grade mobile player:
 * - Dynamic ambient gradient sampled from the active artwork
 * - Drag-down header gesture to dismiss smoothly
 * - Tactile artwork scale response (playing vs paused)
 * - Clean transport controls, active dots, and bottom utility strip
 * - Rich color-tinted synced lyrics card directly below the fold
 * - Slide-up track options sheet to keep the hero canvas uncluttered
 */
export const MobileExpandedPlayer: React.FC<MobileExpandedPlayerProps> = ({
  track,
  artists,
  contextLabel,
  isPlaying,
  isBuffering,
  isShuffle,
  repeatMode,
  isFavorite,
  isOfflineSaved,
  offlineBusy,
  queueCount,
  volume,
  isMuted,
  playbackRate,
  sleepMode,
  sleepRemainingSec,
  dataSaverMode,
  dataSaverActive,
  reducedMotion,
  audioRef,
  scrollRef,
  lyricsSectionRef,
  titleMarqueeRef,
  artistMarqueeRef,
  lyricsStatus,
  lyricsText,
  lyricsPayload,
  onClose,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onToggleShuffle,
  onCycleRepeat,
  onToggleFavorite,
  onAddToPlaylist,
  onToggleOffline,
  onOpenQueue,
  onOpenLyricsFull,
  onArtistClick,
  onShareTrack,
  onCreateStory,
  onReportTrack,
  onToggleMute,
  onVolumeChange,
  onChangePlaybackRate,
  onStartSleepMinutes,
  onStartSleepTrackEnd,
  onCancelSleepTimer,
  onChangeDataSaverMode,
  onCoverReady,
  onCoverError,
}) => {
  const palette = useCoverAccentColor(track?.path);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const dragStartYRef = useRef<number | null>(null);
  const [dragY, setDragY] = useState(0);

  const handleHeaderTouchStart = (e: React.TouchEvent) => {
    dragStartYRef.current = e.touches[0].clientY;
  };

  const handleHeaderTouchMove = (e: React.TouchEvent) => {
    if (dragStartYRef.current == null) return;
    const dy = e.touches[0].clientY - dragStartYRef.current;
    if (dy > 0) setDragY(Math.min(260, dy));
  };

  const handleHeaderTouchEnd = () => {
    const finalDy = dragY;
    dragStartYRef.current = null;
    if (finalDy > 88) {
      setDragY(0);
      onClose();
      return;
    }
    setDragY(0);
  };

  return (
    <motion.div
      key="mobile-expanded-player"
      initial={reducedMotion ? false : { y: '100%' }}
      animate={{ y: dragY }}
      exit={reducedMotion ? undefined : { y: '100%' }}
      transition={
        dragY > 0
          ? { duration: 0 }
          : reducedMotion
            ? { duration: 0 }
            : { type: 'spring', damping: 32, stiffness: 320 }
      }
      style={{
        background: `linear-gradient(180deg, ${palette.top} 0%, ${palette.mid} 46%, #090909 86%, #060606 100%)`,
      }}
      className="md:hidden fixed inset-0 z-[80] flex flex-col overflow-hidden min-h-[100dvh] max-h-[100dvh] will-change-transform transition-[background] duration-700"
    >
      {/* Top Drag Handle & Header Chrome */}
      <div
        onTouchStart={handleHeaderTouchStart}
        onTouchMove={handleHeaderTouchMove}
        onTouchEnd={handleHeaderTouchEnd}
        onTouchCancel={() => {
          dragStartYRef.current = null;
          setDragY(0);
        }}
        className="shrink-0 pt-[max(0.6rem,env(safe-area-inset-top,0px))] px-3 pb-2"
      >
        <div className="mx-auto mb-1.5 h-1 w-9 rounded-full bg-white/25" aria-hidden />
        <div className="flex items-center justify-between gap-2" dir="rtl">
          <button
            type="button"
            onClick={onClose}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/90 hover:bg-white/10 active:scale-90 transition-transform"
            aria-label="بستن پخش‌کننده"
          >
            <ChevronDown size={28} strokeWidth={2.2} />
          </button>

          <div className="min-w-0 flex-1 text-center px-1">
            <p className="text-[10.5px] font-medium text-white/65 tracking-wide">
              در حال پخش از
            </p>
            <p className="truncate text-[13px] font-bold text-white leading-tight mt-0.5">
              {contextLabel || 'خیمه'}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setOptionsOpen(true)}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/90 hover:bg-white/10 active:scale-90 transition-transform"
            aria-label="گزینه‌های بیشتر"
          >
            <MoreHorizontal size={24} />
          </button>
        </div>
      </div>

      {/* Scrollable Body (Hero Stage + Below-the-fold Color Lyrics Card) */}
      <div
        ref={scrollRef}
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden smooth-scroll-y px-5 pb-[calc(1.75rem+env(safe-area-inset-bottom,0px))]"
      >
        {/* Hero Stage sized nicely to fit cleanly in one mobile viewport */}
        <div className="flex flex-col justify-between min-h-[calc(100dvh-5.5rem-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] pb-4">
          {/* Album Artwork */}
          <div className="flex flex-1 items-center justify-center py-4 sm:py-6">
            <div
              className="relative aspect-square w-[min(84vw,356px)] max-h-[42dvh] rounded-xl overflow-hidden bg-black/35 shadow-[0_24px_64px_rgba(0,0,0,0.6)] transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{
                transform: isPlaying ? 'scale(1)' : 'scale(0.93)',
              }}
            >
              <Music size={56} className="absolute inset-0 m-auto text-white/25" />
              {track ? (
                <img
                  key={track.path}
                  src={`/api/cover?file=${encodeURIComponent(track.path)}`}
                  alt={track.title || track.name || ''}
                  className="relative z-10 h-full w-full object-cover"
                  referrerPolicy="no-referrer"
                  onLoad={onCoverReady}
                  onError={(e) => {
                    onCoverError(e);
                    onCoverReady();
                  }}
                />
              ) : null}
            </div>
          </div>

          {/* Controls Stack */}
          <div className="flex flex-col gap-5 shrink-0">
            {/* Metadata + Quick Actions (Like & Add) */}
            <div className="flex items-center justify-between gap-3" dir="rtl">
              <div className="min-w-0 flex-1 text-right">
                <div className="overflow-hidden">
                  <p
                    ref={titleMarqueeRef}
                    className="inline-block whitespace-nowrap text-[22px] sm:text-2xl font-black leading-tight text-white tracking-tight"
                  >
                    {track ? (track.title || track.name) : 'چیزی پخش نمی‌شود'}
                  </p>
                </div>
                <div className="overflow-hidden mt-1">
                  <div
                    ref={artistMarqueeRef}
                    className="inline-flex items-center gap-1 whitespace-nowrap text-[14.5px] font-medium text-white/75"
                  >
                    {track ? (
                      artists.length > 0 ? (
                        artists.map((a, i, arr) => (
                          <React.Fragment key={`${a}-${i}`}>
                            <button
                              type="button"
                              onClick={() => onArtistClick(a)}
                              className="hover:text-white active:opacity-75 transition-opacity"
                            >
                              {a}
                            </button>
                            {i < arr.length - 1 ? <span className="text-white/40">·</span> : null}
                          </React.Fragment>
                        ))
                      ) : (
                        <span>هنرمند نامشخص</span>
                      )
                    ) : (
                      <span>یک نوحه انتخاب کنید</span>
                    )}
                  </div>
                </div>
              </div>

              {track ? (
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={onAddToPlaylist}
                    className="flex h-11 w-11 items-center justify-center rounded-full text-white/80 hover:text-white active:scale-90 transition-transform"
                    aria-label="افزودن به پلی‌لیست"
                  >
                    <PlusCircle size={24} strokeWidth={1.85} />
                  </button>
                  <button
                    type="button"
                    onClick={onToggleFavorite}
                    className={`flex h-11 w-11 items-center justify-center rounded-full active:scale-90 transition-transform ${
                      isFavorite ? 'text-[#14b8a6]' : 'text-white/85 hover:text-white'
                    }`}
                    aria-label={isFavorite ? 'حذف از موردعلاقه‌ها' : 'افزودن به موردعلاقه‌ها'}
                  >
                    <Heart
                      size={25}
                      fill={isFavorite ? 'currentColor' : 'none'}
                      strokeWidth={isFavorite ? 0 : 1.9}
                    />
                  </button>
                </div>
              ) : null}
            </div>

            {/* Seek Bar */}
            <PlayerSeekBar variant="mobile-expanded" onSeek={onSeek} />

            {/* Main Transport Row (Spotify-balanced LTR) */}
            <div className="flex items-center justify-between px-1" dir="ltr">
              <button
                type="button"
                onClick={onToggleShuffle}
                className={`relative flex h-11 w-11 items-center justify-center rounded-full active:scale-90 transition-colors ${
                  isShuffle ? 'text-[#14b8a6]' : 'text-white/75 hover:text-white'
                }`}
                aria-label="پخش تصادفی"
              >
                <Shuffle size={22} strokeWidth={2} />
                {isShuffle ? (
                  <span className="absolute bottom-1 h-1 w-1 rounded-full bg-[#14b8a6]" aria-hidden />
                ) : null}
              </button>

              <button
                type="button"
                onClick={onPrev}
                className="flex h-12 w-12 items-center justify-center rounded-full text-white active:scale-90 transition-transform"
                aria-label="قبلی"
              >
                <SkipBack size={32} fill="currentColor" strokeWidth={0} />
              </button>

              <button
                type="button"
                onClick={onTogglePlay}
                className="flex h-[68px] w-[68px] items-center justify-center rounded-full bg-white text-black shadow-[0_10px_28px_rgba(0,0,0,0.45)] active:scale-92 transition-transform"
                aria-label={isPlaying ? 'توقف پخش' : 'شروع پخش'}
              >
                {isBuffering ? (
                  <Loader2 size={28} className="animate-spin text-black" />
                ) : isPlaying ? (
                  <Pause size={30} fill="black" strokeWidth={0} />
                ) : (
                  <Play size={30} fill="black" strokeWidth={0} className="ml-1" />
                )}
              </button>

              <button
                type="button"
                onClick={onNext}
                className="flex h-12 w-12 items-center justify-center rounded-full text-white active:scale-90 transition-transform"
                aria-label="بعدی"
              >
                <SkipForward size={32} fill="currentColor" strokeWidth={0} />
              </button>

              <button
                type="button"
                onClick={onCycleRepeat}
                className={`relative flex h-11 w-11 items-center justify-center rounded-full active:scale-90 transition-colors ${
                  repeatMode !== 'none' ? 'text-[#14b8a6]' : 'text-white/75 hover:text-white'
                }`}
                aria-label={
                  repeatMode === 'one'
                    ? 'تکرار یک نوا'
                    : repeatMode === 'all'
                      ? 'تکرار لیست'
                      : 'تکرار خاموش'
                }
              >
                {repeatMode === 'one' ? <Repeat1 size={22} strokeWidth={2} /> : <Repeat size={22} strokeWidth={2} />}
                {repeatMode !== 'none' ? (
                  <span className="absolute bottom-1 h-1 w-1 rounded-full bg-[#14b8a6]" aria-hidden />
                ) : null}
              </button>
            </div>

            {/* Bottom Utility Row */}
            <div className="flex items-center justify-between px-2 pt-0.5" dir="rtl">
              <button
                type="button"
                disabled={offlineBusy || !track}
                onClick={onToggleOffline}
                className={`flex h-11 items-center gap-1.5 rounded-full px-2 text-xs font-semibold active:scale-95 transition-colors disabled:opacity-50 ${
                  isOfflineSaved ? 'text-[#14b8a6]' : 'text-white/75 hover:text-white'
                }`}
                aria-label={isOfflineSaved ? 'ذخیره‌شده برای آفلاین' : 'ذخیره برای آفلاین'}
              >
                {offlineBusy ? (
                  <Loader2 size={19} className="animate-spin" />
                ) : isOfflineSaved ? (
                  <CheckCircle2 size={19} />
                ) : (
                  <CloudDownload size={19} />
                )}
                <span className="text-[11.5px]">{isOfflineSaved ? 'آفلاین' : 'ذخیره'}</span>
              </button>

              {onShareTrack ? (
                <button
                  type="button"
                  onClick={onShareTrack}
                  className="flex h-11 w-11 items-center justify-center rounded-full text-white/75 hover:text-white active:scale-90 transition-transform"
                  aria-label="اشتراک‌گذاری"
                >
                  <Share2 size={20} />
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => setOptionsOpen(true)}
                className={`flex h-11 items-center gap-1.5 rounded-full px-2 active:scale-95 transition-colors ${
                  sleepMode !== 'off' || playbackRate !== 1
                    ? 'text-[#14b8a6]'
                    : 'text-white/75 hover:text-white'
                }`}
                aria-label="تایمر خواب و سرعت پخش"
              >
                <Moon size={19} />
                {sleepMode === 'minutes' && sleepRemainingSec !== null ? (
                  <span dir="ltr" className="text-[11px] font-bold font-mono tabular-nums">
                    {formatCountdownFa(sleepRemainingSec)}
                  </span>
                ) : sleepMode === 'track_end' ? (
                  <span className="text-[11px] font-bold">پایان نوا</span>
                ) : playbackRate !== 1 ? (
                  <span dir="ltr" className="text-[11px] font-bold font-mono tabular-nums">
                    {playbackRate}x
                  </span>
                ) : null}
              </button>

              <button
                type="button"
                onClick={onOpenQueue}
                className="flex h-11 items-center gap-1.5 rounded-full px-2 text-white/80 hover:text-white active:scale-95 transition-transform"
                aria-label="صف پخش"
              >
                <ListMusic size={21} />
                {queueCount > 0 ? (
                  <span className="text-[11.5px] font-bold tabular-nums text-white/70">
                    {queueCount.toLocaleString('fa-IR')}
                  </span>
                ) : null}
              </button>
            </div>
          </div>
        </div>

        {/* Spotify-Style Tinted Lyrics Card Below the Fold */}
        <section
          ref={lyricsSectionRef}
          style={{ backgroundColor: palette.lyricsCard }}
          className="mt-2 rounded-2xl overflow-hidden shadow-[0_12px_36px_rgba(0,0,0,0.4)] transition-[background-color] duration-700"
          dir="rtl"
        >
          <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-2">
            <div className="flex items-center gap-2 text-right">
              <h3 className="text-[15px] font-black text-white">متن نوا</h3>
              {lyricsStatus === 'ready' && lyricsPayload?.kind === 'synced' ? (
                <span className="text-[11px] font-medium text-white/75">· همگام‌شده</span>
              ) : null}
            </div>
            {track && lyricsStatus === 'ready' ? (
              <button
                type="button"
                onClick={onOpenLyricsFull}
                className="rounded-full bg-black/25 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-black/40 active:scale-95 transition-all"
              >
                تمام‌صفحه
              </button>
            ) : null}
          </div>

          <div className="min-h-[6rem] px-1 pb-4">
            {lyricsStatus === 'loading' ? (
              <div className="flex flex-col items-center justify-center gap-2.5 py-9">
                <Loader2 size={22} className="animate-spin text-white/80" />
                <p className="text-xs font-medium text-white/75">در حال دریافت متن نوا…</p>
              </div>
            ) : lyricsStatus === 'ready' && (lyricsText || lyricsPayload?.syncedLines?.length) ? (
              <SyncedLyricsView
                audioRef={audioRef}
                kind={lyricsPayload?.kind ?? 'plain'}
                text={lyricsText ?? ''}
                syncedLines={lyricsPayload?.syncedLines ?? []}
                matchPlaying={true}
                variant="compact"
                onSeekLine={onSeek}
              />
            ) : (
              <p className="py-8 text-center text-sm font-medium text-white/75">
                {lyricsStatus === 'error'
                  ? 'بارگذاری متن شعر ناموفق بود'
                  : lyricsStatus === 'empty'
                    ? 'متن شعر برای این نوا هنوز ثبت نشده است'
                    : 'با پخش نوا، متن شعر اینجا نمایش داده می‌شود'}
              </p>
            )}
          </div>
        </section>
      </div>

      {/* In-Player Slide-Up Track Options Sheet */}
      <AnimatePresence>
        {optionsOpen && track ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setOptionsOpen(false)}
            className="fixed inset-0 z-[92] flex items-end justify-center bg-black/65 backdrop-blur-xs"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 32, stiffness: 360 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-3xl bg-[#181818] border-t border-white/10 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-3 text-right"
              dir="rtl"
            >
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" aria-hidden />
              <div className="flex items-center gap-3 px-5 pb-3.5 border-b border-white/[0.07]">
                <img
                  src={`/api/cover?file=${encodeURIComponent(track.path)}`}
                  alt=""
                  className="h-12 w-12 rounded-lg object-cover bg-white/10 shrink-0"
                  onError={onCoverError}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-white">{track.title || track.name}</p>
                  <p className="truncate text-xs text-white/60 mt-0.5">{artists.join(' · ') || 'هنرمند نامشخص'}</p>
                </div>
              </div>

              {/* Volume Control */}
              <div className="flex items-center gap-3 px-5 py-3 border-b border-white/[0.06]" dir="ltr">
                <button
                  type="button"
                  onClick={onToggleMute}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/80 hover:bg-white/10"
                  aria-label={isMuted ? 'وصل صدا' : 'بی‌صدا'}
                >
                  {isMuted || volume === 0 ? <VolumeX size={20} /> : <Volume2 size={20} />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={isMuted ? 0 : volume}
                  onChange={onVolumeChange}
                  className="flex-1 h-1.5 accent-[#14b8a6]"
                  aria-label="بلندی صدا"
                />
                <span className="w-8 text-right text-[11px] font-bold tabular-nums text-white/65">
                  {isMuted ? 0 : volume}%
                </span>
              </div>

              {/* Playback Speed & Sleep Timer Controls */}
              <div className="px-5 py-3.5 border-b border-white/[0.06] space-y-3" dir="rtl">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-white/75">
                    <Gauge size={16} className="text-[#14b8a6]" />
                    سرعت پخش
                  </span>
                  <div className="flex items-center gap-1" dir="ltr">
                    {PLAYBACK_SPEED_OPTIONS.map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => onChangePlaybackRate(rate)}
                        className={`min-h-[36px] px-2.5 rounded-lg text-xs font-bold font-mono tabular-nums transition-colors ${
                          playbackRate === rate
                            ? 'bg-[#14b8a6] text-black'
                            : 'bg-white/[0.07] text-white/80 hover:bg-white/[0.14]'
                        }`}
                      >
                        {rate}x
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-white/75">
                      <Moon size={16} className="text-[#14b8a6]" />
                      تایمر خواب
                    </span>
                    {sleepMode === 'minutes' && sleepRemainingSec !== null ? (
                      <span dir="ltr" className="text-xs font-bold font-mono tabular-nums text-[#14b8a6]">
                        {formatCountdownFa(sleepRemainingSec)}
                      </span>
                    ) : sleepMode === 'track_end' ? (
                      <span className="text-xs font-bold text-[#14b8a6]">تا پایان نوا</span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                    <button
                      type="button"
                      onClick={() => onCancelSleepTimer()}
                      className={`min-h-[36px] shrink-0 px-3 rounded-lg text-xs font-bold transition-colors ${
                        sleepMode === 'off'
                          ? 'bg-white/20 text-white'
                          : 'bg-white/[0.06] text-white/70'
                      }`}
                    >
                      خاموش
                    </button>
                    {SLEEP_MINUTE_PRESETS.map((min) => (
                      <button
                        key={min}
                        type="button"
                        onClick={() => onStartSleepMinutes(min)}
                        className="min-h-[36px] shrink-0 px-3 rounded-lg text-xs font-bold tabular-nums bg-white/[0.06] text-white/85 hover:bg-white/[0.14] transition-colors"
                      >
                        {min.toLocaleString('fa-IR')} د
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => onStartSleepTrackEnd()}
                      className={`min-h-[36px] shrink-0 px-3 rounded-lg text-xs font-bold transition-colors ${
                        sleepMode === 'track_end'
                          ? 'bg-[#14b8a6] text-black'
                          : 'bg-white/[0.06] text-white/85'
                      }`}
                    >
                      پایان نوا
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-white/75">
                    <Wifi size={16} className={dataSaverActive ? 'text-[#14b8a6]' : 'text-white/60'} />
                    صرفه‌جویی اینترنت
                  </span>
                  <div className="flex items-center gap-1">
                    {([
                      { id: 'off', label: 'اصلی' },
                      { id: 'auto', label: 'خودکار' },
                      { id: 'on', label: '۶۴k' },
                    ] as const).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onChangeDataSaverMode(opt.id)}
                        className={`min-h-[36px] px-2.5 rounded-lg text-xs font-bold transition-colors ${
                          dataSaverMode === opt.id
                            ? 'bg-[#14b8a6] text-black'
                            : 'bg-white/[0.07] text-white/80 hover:bg-white/[0.14]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="py-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setOptionsOpen(false);
                    onAddToPlaylist();
                  }}
                  className="flex w-full items-center gap-3.5 px-5 py-3.5 text-sm font-medium text-white active:bg-white/5"
                >
                  <PlusCircle size={20} className="text-white/75" />
                  <span>افزودن به پلی‌لیست</span>
                </button>
                <button
                  type="button"
                  disabled={offlineBusy}
                  onClick={() => {
                    setOptionsOpen(false);
                    onToggleOffline();
                  }}
                  className="flex w-full items-center gap-3.5 px-5 py-3.5 text-sm font-medium text-white active:bg-white/5 disabled:opacity-50"
                >
                  <CloudDownload size={20} className={isOfflineSaved ? 'text-[#14b8a6]' : 'text-white/75'} />
                  <span>{isOfflineSaved ? 'حذف از حافظه آفلاین' : 'ذخیره برای پخش آفلاین'}</span>
                </button>
                {onShareTrack ? (
                  <button
                    type="button"
                    onClick={() => {
                      setOptionsOpen(false);
                      onShareTrack();
                    }}
                    className="flex w-full items-center gap-3.5 px-5 py-3.5 text-sm font-medium text-white active:bg-white/5"
                  >
                    <Share2 size={20} className="text-white/75" />
                    <span>اشتراک‌گذاری نوا</span>
                  </button>
                ) : null}
                {onCreateStory ? (
                  <button
                    type="button"
                    onClick={() => {
                      setOptionsOpen(false);
                      onCreateStory();
                    }}
                    className="flex w-full items-center gap-3.5 px-5 py-3.5 text-sm font-bold text-teal-300 active:bg-white/5"
                  >
                    <ImageIcon size={20} className="text-teal-300" />
                    <span>ساخت کارت استوری اینستاگرام</span>
                  </button>
                ) : null}
                {artists[0] ? (
                  <button
                    type="button"
                    onClick={() => {
                      setOptionsOpen(false);
                      onArtistClick(artists[0]);
                    }}
                    className="flex w-full items-center gap-3.5 px-5 py-3.5 text-sm font-medium text-white active:bg-white/5"
                  >
                    <User size={20} className="text-white/75" />
                    <span>مشاهده صفحه {artists[0]}</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    setOptionsOpen(false);
                    onReportTrack();
                  }}
                  className="flex w-full items-center gap-3.5 px-5 py-3.5 text-sm font-medium text-rose-300 active:bg-white/5"
                >
                  <Flag size={20} />
                  <span>گزارش مشکل این نوا</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </motion.div>
  );
};
