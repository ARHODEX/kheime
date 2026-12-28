import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  CloudDownload,
  Disc3,
  FileText,
  Gauge,
  Heart,
  Loader2,
  Maximize2,
  Moon,
  Music,
  PanelRight,
  Pause,
  PictureInPicture2,
  Play,
  PlusCircle,
  Repeat,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import type { Track } from '../../../../features/khime/types';
import type { DataSaverMode } from '../../../../lib/audioPreload';
import {
  PLAYBACK_SPEED_OPTIONS,
  SLEEP_MINUTE_PRESETS,
  formatCountdownFa,
  type PlaybackSpeedOption,
  type SleepTimerMode,
} from '../../hooks/useSleepTimer';

export interface DesktopPlayerBarProps {
  currentTrack: Track | null;
  artists: string[];
  isPlaying: boolean;
  isBuffering: boolean;
  isShuffle: boolean;
  repeatMode: 'none' | 'all' | 'one';
  isFavorite: boolean;
  isSavedToPlaylist: boolean;
  isOfflineSaved: boolean;
  offlineBusy: boolean;
  isNowPlayingOpen: boolean;
  isQueueOpen: boolean;
  isMiniPlayerOpen: boolean;
  isFullscreenOpen: boolean;
  showLyricsButton: boolean;
  hidden?: boolean;
  volume: number;
  isMuted: boolean;
  playbackRate: PlaybackSpeedOption;
  sleepMode: SleepTimerMode;
  sleepRemainingSec: number | null;
  dataSaverMode: DataSaverMode;
  dataSaverActive: boolean;
  seekBarSlot: React.ReactNode;
  onToggleNowPlaying: () => void;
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
  onToggleQueue: () => void;
  onToggleMute: () => void;
  onVolumeChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onChangePlaybackRate: (rate: PlaybackSpeedOption) => void;
  onStartSleepMinutes: (minutes: number) => void;
  onStartSleepTrackEnd: () => void;
  onCancelSleepTimer: () => void;
  onChangeDataSaverMode: (mode: DataSaverMode) => void;
  onToggleMiniPlayer: () => void;
  onOpenFullscreen: () => void;
  onCoverError?: (e: React.SyntheticEvent<HTMLImageElement>) => void;
}

/**
 * Spotify-style Desktop Bottom Player Bar (RTL layout):
 * - Right (start): Clickable cover & title (toggles NowPlayingPanel, zero route nav) + artists + '+' add to playlist + Heart + Offline
 * - Center: Shuffle, Prev, Play/Pause, Next, Repeat + SeekBar
 * - Left (end): Now Playing toggle, Lyrics, Queue, Volume (centered in icon row), Floating Mini Player, Fullscreen
 */
export const DesktopPlayerBar: React.FC<DesktopPlayerBarProps> = ({
  currentTrack,
  artists,
  isPlaying,
  isBuffering,
  isShuffle,
  repeatMode,
  isFavorite,
  isSavedToPlaylist,
  isOfflineSaved,
  offlineBusy,
  isNowPlayingOpen,
  isQueueOpen,
  isMiniPlayerOpen,
  isFullscreenOpen,
  showLyricsButton,
  hidden = false,
  volume,
  isMuted,
  playbackRate,
  sleepMode,
  sleepRemainingSec,
  dataSaverMode,
  dataSaverActive,
  seekBarSlot,
  onToggleNowPlaying,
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
  onToggleQueue,
  onToggleMute,
  onVolumeChange,
  onChangePlaybackRate,
  onStartSleepMinutes,
  onStartSleepTrackEnd,
  onCancelSleepTimer,
  onChangeDataSaverMode,
  onToggleMiniPlayer,
  onOpenFullscreen,
  onCoverError,
}) => {
  const [openMenu, setOpenMenu] = useState<'sleep' | 'speed' | 'quality' | null>(null);
  const menusRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menusRef.current && !menusRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [openMenu]);

  if (hidden) return null;

  return (
    <footer className="bg-black/95 backdrop-blur-xl border-t border-white/5 hidden md:flex fixed left-0 right-0 bottom-0 z-50 h-24 px-5 lg:px-6 items-center justify-between gap-4 shadow-[0_-8px_30px_rgba(0,0,0,0.5)]">
      {/* Right (RTL Start): Track Info */}
      <div className="flex items-center gap-3 w-[30%] min-w-0">
        {currentTrack ? (
          <>
            <button
              type="button"
              onClick={onToggleNowPlaying}
              title="نمایش در حال پخش"
              aria-label="نمایش در حال پخش"
              className="w-14 h-14 bg-[#282828] rounded-lg shadow-lg overflow-hidden flex items-center justify-center relative shrink-0 cursor-pointer hover:ring-2 hover:ring-teal-400/60 transition"
            >
              <Music size={22} className="text-gray-500 absolute z-0" />
              <img
                key={currentTrack.path}
                src={`/api/cover?file=${encodeURIComponent(currentTrack.path)}`}
                alt={currentTrack.title || currentTrack.name}
                className="w-full h-full object-cover absolute inset-0 z-10"
                referrerPolicy="no-referrer"
                onError={onCoverError}
              />
            </button>

            <div className="flex-1 min-w-0">
              <button
                type="button"
                onClick={onToggleNowPlaying}
                className="block max-w-full text-sm font-bold text-white truncate hover:underline hover:text-teal-300 cursor-pointer text-start"
                title="نمایش جزئیات در حال پخش"
              >
                {currentTrack.title || currentTrack.name}
              </button>
              <div className="text-xs text-gray-400 truncate max-w-full min-w-0">
                {artists.length ? (
                  artists.slice(0, 4).map((a, idx) => (
                    <React.Fragment key={`${a}-${idx}`}>
                      <button
                        type="button"
                        className="hover:text-white hover:underline cursor-pointer"
                        onClick={() => onArtistClick(a)}
                      >
                        {a}
                      </button>
                      {idx < artists.slice(0, 4).length - 1 ? (
                        <span className="text-gray-600 mx-1">·</span>
                      ) : null}
                    </React.Fragment>
                  ))
                ) : (
                  <span>هنرمند نامشخص</span>
                )}
              </div>
            </div>

            {/* '+' inside circle -> Add to Playlist */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onAddToPlaylist();
              }}
              className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors hover:bg-white/10 cursor-pointer shrink-0 ${
                isSavedToPlaylist ? 'text-[#14b8a6]' : 'text-gray-300 hover:text-white'
              }`}
              aria-label="افزودن به پلی‌لیست"
              title="افزودن به پلی‌لیست"
            >
              {isSavedToPlaylist ? <CheckCircle2 size={18} /> : <PlusCircle size={18} />}
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleFavorite();
              }}
              className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors hover:bg-white/10 cursor-pointer shrink-0 ${
                isFavorite ? 'text-[#14b8a6]' : 'text-gray-300 hover:text-white'
              }`}
              aria-label="پسندیدن"
              title="پسندیدن"
            >
              <Heart size={18} fill={isFavorite ? 'currentColor' : 'none'} />
            </button>

            <button
              type="button"
              disabled={offlineBusy}
              onClick={(e) => {
                e.stopPropagation();
                onToggleOffline();
              }}
              className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors hover:bg-white/10 disabled:opacity-50 cursor-pointer shrink-0 ${
                isOfflineSaved ? 'text-teal-300' : 'text-gray-300 hover:text-white'
              }`}
              aria-label={isOfflineSaved ? 'برداشتن از آفلاین' : 'ذخیره برای آفلاین'}
              title={isOfflineSaved ? 'برداشتن از آفلاین' : 'ذخیره برای آفلاین'}
            >
              {offlineBusy ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <CloudDownload size={18} />
              )}
            </button>
          </>
        ) : (
          <div className="flex items-center gap-4 opacity-50">
            <div className="w-14 h-14 bg-[#282828] rounded-lg" />
            <div className="space-y-2">
              <div className="w-24 h-3 bg-[#282828] rounded" />
              <div className="w-16 h-2 bg-[#282828] rounded" />
            </div>
          </div>
        )}
      </div>

      {/* Center: Transport Controls + Seekbar */}
      <div className="flex flex-col items-center gap-2 w-[40%] max-w-[600px]">
        <div className="flex items-center gap-1" dir="ltr">
          <button
            type="button"
            onClick={onToggleShuffle}
            className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors hover:bg-white/5 cursor-pointer ${
              isShuffle
                ? 'text-teal-400 drop-shadow-[0_0_8px_rgba(16,185,129,0.4)]'
                : 'text-gray-300 hover:text-white'
            }`}
            aria-label="تصادفی"
          >
            <Shuffle size={18} />
          </button>
          <button
            type="button"
            onClick={onPrev}
            className="w-9 h-9 rounded-full flex items-center justify-center text-gray-300 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
            aria-label="قبلی"
          >
            <SkipBack size={20} fill="currentColor" />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            className="w-10 h-10 bg-white rounded-full flex items-center justify-center text-black hover:scale-105 active:scale-95 transition-all shadow-lg cursor-pointer"
            aria-label={isPlaying ? 'توقف' : 'پخش'}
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
            className="w-9 h-9 rounded-full flex items-center justify-center text-gray-300 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
            aria-label="بعدی"
          >
            <SkipForward size={20} fill="currentColor" />
          </button>
          <button
            type="button"
            onClick={onCycleRepeat}
            className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors hover:bg-white/5 cursor-pointer ${
              repeatMode !== 'none'
                ? 'text-teal-400 drop-shadow-[0_0_8px_rgba(16,185,129,0.4)]'
                : 'text-gray-300 hover:text-white'
            }`}
            aria-label="تکرار"
          >
            <Repeat size={18} />
          </button>
        </div>
        {seekBarSlot}
      </div>

      {/* Left (RTL End): Action Row with Volume centered cleanly among options */}
      <div className="flex items-center justify-end gap-2 w-[30%]">
        <button
          type="button"
          disabled={!currentTrack}
          onClick={onToggleNowPlaying}
          title="پنل در حال پخش"
          aria-label="پنل در حال پخش"
          className={`p-2 rounded-full transition-colors cursor-pointer disabled:opacity-40 hover:bg-white/10 ${
            isNowPlayingOpen ? 'text-teal-400' : 'text-gray-400 hover:text-white'
          }`}
        >
          <Disc3 size={18} />
        </button>

        {showLyricsButton && currentTrack ? (
          <button
            type="button"
            onClick={onOpenLyrics}
            className="p-2 rounded-full text-gray-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            title="متن نوا"
            aria-label="متن نوا"
          >
            <FileText size={18} />
          </button>
        ) : null}

        <button
          type="button"
          onClick={onToggleQueue}
          className={`p-2 rounded-full transition-colors cursor-pointer hover:bg-white/10 ${
            isQueueOpen
              ? 'text-teal-400 drop-shadow-[0_0_8px_rgba(16,185,129,0.3)]'
              : 'text-gray-400 hover:text-white'
          }`}
          title="صف پخش"
          aria-label="صف پخش"
        >
          <PanelRight size={19} />
        </button>

        {/* Centered Volume Control */}
        <div className="flex items-center gap-1.5 group player-controls-ltr px-1">
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={isMuted || volume === 0 ? 'با صدا' : 'بی‌صدا'}
            className="p-1 text-gray-400 group-hover:text-white cursor-pointer"
          >
            {isMuted || volume === 0 ? (
              <VolumeX size={18} className="text-gray-400" />
            ) : (
              <Volume2 size={18} className="text-gray-400 group-hover:text-white" />
            )}
          </button>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={isMuted ? 0 : volume}
            onChange={onVolumeChange}
            className="w-20 lg:w-24 h-1 bg-white/10 rounded-full appearance-none cursor-pointer accent-teal-500 hover:accent-teal-400 transition-all"
            aria-label="بلندی صدا"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={isMuted ? 0 : volume}
          />
        </div>

        {/* Speed & Sleep Timer Popovers */}
        <div ref={menusRef} className="relative flex items-center gap-1">
          <button
            type="button"
            onClick={() => setOpenMenu((m) => (m === 'speed' ? null : 'speed'))}
            title="سرعت پخش"
            aria-label="سرعت پخش"
            aria-expanded={openMenu === 'speed'}
            className={`px-2 py-1.5 rounded-full text-xs font-bold tabular-nums transition-colors cursor-pointer hover:bg-white/10 inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
              playbackRate !== 1 ? 'text-teal-400' : 'text-gray-400 hover:text-white'
            }`}
          >
            <Gauge size={15} />
            <span dir="ltr">{playbackRate}x</span>
          </button>

          <button
            type="button"
            onClick={() => setOpenMenu((m) => (m === 'sleep' ? null : 'sleep'))}
            title="تایمر خواب"
            aria-label="تایمر خواب"
            aria-expanded={openMenu === 'sleep'}
            className={`px-2 py-1.5 rounded-full text-xs font-bold tabular-nums transition-colors cursor-pointer hover:bg-white/10 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              sleepMode !== 'off' ? 'text-teal-400 bg-teal-500/10' : 'text-gray-400 hover:text-white'
            }`}
          >
            <Moon size={16} />
            {sleepMode === 'minutes' && sleepRemainingSec !== null ? (
              <span dir="ltr" className="text-[11px] font-mono tabular-nums">
                {formatCountdownFa(sleepRemainingSec)}
              </span>
            ) : sleepMode === 'track_end' ? (
              <span className="text-[11px]">پایان نوا</span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={() => setOpenMenu((m) => (m === 'quality' ? null : 'quality'))}
            title={dataSaverActive ? 'صرفه‌جویی اینترنت فعال (۶۴kbps)' : 'کیفیت پخش و صرفه‌جویی اینترنت'}
            aria-label="حالت صرفه‌جویی اینترنت"
            aria-expanded={openMenu === 'quality'}
            className={`px-2 py-1.5 rounded-full text-xs font-bold tabular-nums transition-colors cursor-pointer hover:bg-white/10 inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
              dataSaverActive ? 'text-teal-400 bg-teal-500/10' : 'text-gray-400 hover:text-white'
            }`}
          >
            <Wifi size={15} />
            {dataSaverActive ? <span dir="ltr" className="text-[11px] font-mono">64k</span> : null}
          </button>

          {openMenu === 'speed' ? (
            <div
              dir="rtl"
              className="absolute bottom-12 left-0 w-44 rounded-2xl bg-[#18181b] border border-white/10 shadow-2xl p-2 z-[90] space-y-1"
            >
              <p className="px-2.5 py-1 text-[11px] font-bold text-gray-400">سرعت پخش</p>
              {PLAYBACK_SPEED_OPTIONS.map((rate) => (
                <button
                  key={rate}
                  type="button"
                  onClick={() => {
                    onChangePlaybackRate(rate);
                    setOpenMenu(null);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                    playbackRate === rate
                      ? 'bg-teal-500/15 text-teal-300'
                      : 'text-gray-200 hover:bg-white/10'
                  }`}
                >
                  <span>{rate === 1 ? 'عادی' : rate < 1 ? 'آهسته' : 'تند'}</span>
                  <span dir="ltr" className="font-mono tabular-nums">
                    {rate}x
                  </span>
                </button>
              ))}
            </div>
          ) : null}

          {openMenu === 'quality' ? (
            <div
              dir="rtl"
              className="absolute bottom-12 left-0 w-60 rounded-2xl bg-[#18181b] border border-white/10 shadow-2xl p-2 z-[90] space-y-1"
            >
              <p className="px-2.5 py-1 text-[11px] font-bold text-gray-400">مصرف اینترنت و کیفیت صدا</p>
              {([
                { id: 'auto', label: 'خودکار', desc: 'کم‌حجم در اینترنت ضعیف' },
                { id: 'on', label: 'صرفه‌جویی (۶۴kbps)', desc: 'کاهش تا ۸۰٪ مصرف حجم' },
                { id: 'off', label: 'کیفیت اصلی', desc: 'پخش فایل بدون فشرده‌سازی' },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    onChangeDataSaverMode(opt.id);
                    setOpenMenu(null);
                  }}
                  className={`w-full text-right px-3 py-2 rounded-xl transition-colors cursor-pointer ${
                    dataSaverMode === opt.id
                      ? 'bg-teal-500/15 text-teal-300'
                      : 'text-gray-200 hover:bg-white/10'
                  }`}
                >
                  <p className="text-xs font-bold">{opt.label}</p>
                  <p className="text-[10px] text-gray-400 mt-0.5">{opt.desc}</p>
                </button>
              ))}
            </div>
          ) : null}

          {openMenu === 'sleep' ? (
            <div
              dir="rtl"
              className="absolute bottom-12 left-0 w-52 rounded-2xl bg-[#18181b] border border-white/10 shadow-2xl p-2 z-[90] space-y-1"
            >
              <div className="flex items-center justify-between px-2.5 py-1">
                <p className="text-[11px] font-bold text-gray-400">تایمر خواب</p>
                {sleepMode === 'minutes' && sleepRemainingSec !== null ? (
                  <span dir="ltr" className="text-[11px] font-mono tabular-nums text-teal-300">
                    {formatCountdownFa(sleepRemainingSec)}
                  </span>
                ) : null}
              </div>
              {SLEEP_MINUTE_PRESETS.map((min) => (
                <button
                  key={min}
                  type="button"
                  onClick={() => {
                    onStartSleepMinutes(min);
                    setOpenMenu(null);
                  }}
                  className="w-full text-right px-3 py-2 rounded-xl text-xs font-bold text-gray-200 hover:bg-white/10 cursor-pointer transition-colors tabular-nums"
                >
                  {min.toLocaleString('fa-IR')} دقیقه دیگر
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  onStartSleepTrackEnd();
                  setOpenMenu(null);
                }}
                className={`w-full text-right px-3 py-2 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                  sleepMode === 'track_end'
                    ? 'bg-teal-500/15 text-teal-300'
                    : 'text-gray-200 hover:bg-white/10'
                }`}
              >
                تا پایان همین نوا
              </button>
              {sleepMode !== 'off' ? (
                <button
                  type="button"
                  onClick={() => {
                    onCancelSleepTimer();
                    setOpenMenu(null);
                  }}
                  className="w-full text-right px-3 py-2 rounded-xl text-xs font-bold text-rose-300 hover:bg-rose-500/10 cursor-pointer transition-colors border-t border-white/5 mt-1 pt-2"
                >
                  لغو تایمر خواب
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        <button
          type="button"
          disabled={!currentTrack}
          onClick={onToggleMiniPlayer}
          title="مینی‌پلیر شناور"
          aria-label="مینی‌پلیر شناور"
          className={`p-2 rounded-full transition-colors cursor-pointer disabled:opacity-40 hover:bg-white/10 ${
            isMiniPlayerOpen ? 'text-teal-400' : 'text-gray-400 hover:text-white'
          }`}
        >
          <PictureInPicture2 size={18} />
        </button>

        <button
          type="button"
          disabled={!currentTrack}
          onClick={onOpenFullscreen}
          title="تمام‌صفحه"
          aria-label="نمایش تمام‌صفحه"
          className={`p-2 rounded-full transition-colors cursor-pointer disabled:opacity-40 hover:bg-white/10 ${
            isFullscreenOpen ? 'text-teal-400' : 'text-gray-400 hover:text-white'
          }`}
        >
          <Maximize2 size={18} />
        </button>
      </div>
    </footer>
  );
};
