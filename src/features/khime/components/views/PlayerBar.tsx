import React, { memo } from 'react';
import { 
  Play, 
  Pause, 
  SkipBack, 
  SkipForward, 
  Volume2, 
  VolumeX, 
  Shuffle, 
  Repeat, 
  Repeat1, 
  Heart, 
  PanelRight, 
  FileText, 
  Music, 
  ChevronDown, 
  PlusSquare, 
  Share2, 
  Loader2 
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import type { Track, Playlist } from '../../types';
import { PlayerSeekBar } from '../../../../components/khime/components/player/PlayerSeekBar';
import { MiniPlayerProgress } from '../../../../components/khime/components/player/MiniPlayerProgress';
import { applyCoverImageFallback } from '../../../../lib/coverFallback';

type PlayerBarProps = {
  currentTrack: Track | null;
  currentPlaylist: Playlist | null;
  isPlaying: boolean;
  isBuffering: boolean;
  volume: number;
  isMuted: boolean;
  isShuffle: boolean;
  repeatMode: 'none' | 'one' | 'all';
  favorites: Track[];
  isRightSidebarVisible: boolean;
  isPlayerExpanded: boolean;
  mobilePlayerCoverReady: boolean;
  immersiveNamayeh: boolean;
  lyricsUiEnabled: boolean;
  playerShellReducedMotion: boolean;
  userPlaylists: Playlist[];
  username?: string;
  
  togglePlay: () => void;
  prevTrack: () => void;
  nextTrack: () => void;
  setIsShuffle: (s: boolean) => void;
  setRepeatMode: (m: 'none' | 'one' | 'all') => void;
  toggleFavorite: (t: Track) => void;
  seekToTime: (t: number) => void;
  openLyricsView: (t: Track) => void;
  setIsRightSidebarVisible: (v: boolean) => void;
  handleVolumeChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  setIsMuted: (m: boolean) => void;
  setIsPlayerExpanded: (e: boolean) => void;
  closeExpandedPlayer: () => void;
  goToArtistFromMobileExpandedPlayer: (artist?: string) => void;
  shareTrack: (t: Track) => void;
  setMobileAddToPlaylistOpen: (o: boolean) => void;
  setMobilePlayerCoverReady: (r: boolean) => void;
};

export const PlayerBar = memo(function PlayerBar({
  currentTrack,
  currentPlaylist,
  isPlaying,
  isBuffering,
  volume,
  isMuted,
  isShuffle,
  repeatMode,
  favorites,
  isRightSidebarVisible,
  isPlayerExpanded,
  mobilePlayerCoverReady,
  immersiveNamayeh,
  lyricsUiEnabled,
  playerShellReducedMotion,
  togglePlay,
  prevTrack,
  nextTrack,
  setIsShuffle,
  setRepeatMode,
  toggleFavorite,
  seekToTime,
  openLyricsView,
  setIsRightSidebarVisible,
  handleVolumeChange,
  setIsMuted,
  setIsPlayerExpanded,
  closeExpandedPlayer,
  goToArtistFromMobileExpandedPlayer,
  shareTrack,
  setMobileAddToPlaylistOpen,
  setMobilePlayerCoverReady,
}: PlayerBarProps) {
  const DEFAULT_EMPTY_PLAYLIST_COVER_URL = '/playlist.png';

  return (
    <>
      {/* Desktop Player Bar */}
      <footer 
        className={`hidden md:flex fixed bottom-0 inset-x-0 h-24 bg-[#181818] border-t border-white/10 px-6 items-center justify-between z-40 select-none ${currentTrack ? '' : 'opacity-60'}`}
        dir="rtl"
      >
        {/* Track Info */}
        <div className="flex items-center gap-4 w-[30%] min-w-[180px]">
          {currentTrack ? (
            <>
              <div className="w-14 h-14 bg-[#282828] rounded-lg overflow-hidden flex items-center justify-center relative shadow-lg">
                <Music size={24} className="text-gray-500 absolute z-0" />
                <img
                  key={currentTrack.path}
                  src={`/api/cover?file=${encodeURIComponent(currentTrack.path)}`}
                  alt=""
                  className="w-full h-full object-cover absolute inset-0 z-10"
                  referrerPolicy="no-referrer"
                  onError={applyCoverImageFallback}
                />
              </div>
              <div className="min-w-0 text-right">
                <p className="font-bold text-sm text-white truncate leading-tight">
                  {currentTrack.title || currentTrack.name}
                </p>
                <button
                  type="button"
                  className="text-xs text-gray-400 truncate mt-1 hover:text-white hover:underline text-right w-full"
                  onClick={() => goToArtistFromMobileExpandedPlayer(currentTrack.artist)}
                >
                  {currentTrack.artist || 'Unknown Artist'}
                </button>
              </div>
              {!isPlayerExpanded && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); e.preventDefault(); toggleFavorite(currentTrack); }}
                  className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors hover:bg-white/5 ${favorites.some(f => f.path === currentTrack.path) ? 'text-[#14b8a6]' : 'text-gray-300 hover:text-white'}`}
                  aria-label="پسندیدن"
                >
                  <Heart size={18} fill={favorites.some(f => f.path === currentTrack.path) ? 'currentColor' : 'none'} />
                </button>
              )}
            </>
          ) : (
            <div className="flex items-center gap-4 opacity-50">
              <div className="w-14 h-14 bg-[#282828] rounded" />
              <div className="space-y-2">
                <div className="w-24 h-3 bg-[#282828] rounded" />
                <div className="w-16 h-2 bg-[#282828] rounded" />
              </div>
            </div>
          )}
          {isPlayerExpanded && (
            <button type="button" onClick={closeExpandedPlayer} className="absolute top-8 left-8 p-2 hover:bg-white/10 rounded-full">
              <ChevronDown size={32} />
            </button>
          )}
        </div>

        {/* Controls */}
        <div className={`flex flex-col items-center gap-2 ${isPlayerExpanded ? 'w-full' : 'flex w-[40%] max-w-[600px]'}`}>
          <div className={`flex items-center ${isPlayerExpanded ? 'gap-6 mb-8 mt-2' : 'gap-1'}`}>
            <button
              type="button"
              onClick={() => setIsShuffle(!isShuffle)}
              className={`${isPlayerExpanded ? 'w-12 h-12' : 'w-9 h-9'} rounded-full flex items-center justify-center transition-colors hover:bg-white/5 ${isShuffle ? 'text-teal-400 drop-shadow-[0_0_8px_rgba(16,185,129,0.4)]' : 'text-gray-300 hover:text-white'}`}
              aria-label="تصادفی"
            >
              <Shuffle size={isPlayerExpanded ? 22 : 18} />
            </button>
            <button 
              type="button"
              onClick={prevTrack}
              className={`${isPlayerExpanded ? 'w-12 h-12' : 'w-9 h-9'} rounded-full flex items-center justify-center text-gray-300 hover:text-white hover:bg-white/5 transition-colors`}
              aria-label="قبلی"
            >
              <SkipBack size={isPlayerExpanded ? 26 : 20} fill="currentColor" />
            </button>
            <button
              type="button"
              onClick={togglePlay}
              className={`${isPlayerExpanded ? 'w-16 h-16' : 'w-10 h-10'} bg-white rounded-full flex items-center justify-center text-black active:scale-95 transition-transform shadow-lg`}
              aria-label={isPlaying ? 'Pause' : 'Play'}
            >
              {isBuffering ? (
                <Loader2 size={isPlayerExpanded ? 28 : 18} className="animate-spin text-black" />
              ) : isPlaying ? (
                <Pause fill="black" size={isPlayerExpanded ? 28 : 18} />
              ) : (
                <Play fill="black" size={isPlayerExpanded ? 28 : 18} className="ml-0.5" />
              )}
            </button>
            <button
              type="button"
              onClick={nextTrack}
              className={`${isPlayerExpanded ? 'w-12 h-12' : 'w-9 h-9'} rounded-full flex items-center justify-center text-gray-300 hover:text-white hover:bg-white/5 transition-colors`}
              aria-label="بعدی"
            >
              <SkipForward size={isPlayerExpanded ? 26 : 20} fill="currentColor" />
            </button>
            <button
              type="button"
              onClick={() => setRepeatMode(repeatMode === 'none' ? 'all' : repeatMode === 'all' ? 'one' : 'none')}
              className={`${isPlayerExpanded ? 'w-12 h-12' : 'w-9 h-9'} rounded-full flex items-center justify-center transition-colors hover:bg-white/5 ${repeatMode !== 'none' ? 'text-teal-400 drop-shadow-[0_0_8px_rgba(16,185,129,0.4)]' : 'text-gray-300 hover:text-white'}`}
              aria-label="تکرار"
            >
              <Repeat size={isPlayerExpanded ? 22 : 18} />
            </button>
          </div>
          <PlayerSeekBar variant="desktop" onSeek={seekToTime} />
        </div>

        {/* Volume & Extra */}
        <div className={`flex items-center justify-end gap-3 ${isPlayerExpanded ? 'w-full mt-8' : 'flex w-[30%]'}`}>
          {lyricsUiEnabled && currentTrack ? (
            <button
              onClick={() => openLyricsView(currentTrack)}
              className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-black uppercase tracking-wider text-teal-200 hover:text-white bg-teal-500/10 hover:bg-teal-500/20 border border-teal-400/20 shadow-lg shadow-teal-500/5"
              title="Lyrics"
            >
              <FileText size={12} /> Lyrics
            </button>
          ) : null}
          <button 
            onClick={() => setIsRightSidebarVisible(!isRightSidebarVisible)}
            className={`p-2 transition-colors ${isRightSidebarVisible ? 'text-teal-400 drop-shadow-[0_0_8px_rgba(16,185,129,0.3)]' : 'text-gray-400 hover:text-white'}`}
            title="صف پخش"
          >
            <PanelRight size={20} />
          </button>
          <div className="flex items-center gap-2 group player-controls-ltr">
            <button onClick={() => setIsMuted(!isMuted)}>
              {isMuted || volume === 0 ? <VolumeX size={18} className="text-gray-400" /> : <Volume2 size={18} className="text-gray-400 group-hover:text-white" />}
            </button>
            <input 
              type="range" 
              min={0}
              max={100}
              step={1}
              value={isMuted ? 0 : volume}
              onChange={handleVolumeChange}
              className="w-24 h-1 bg-white/10 rounded-full appearance-none cursor-pointer accent-teal-500 hover:accent-teal-400 transition-all"
              aria-label="بلندی صدا"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={isMuted ? 0 : volume}
            />
          </div>
        </div>
      </footer>

      {/* Mobile Mini Player */}
      {!isPlayerExpanded && !immersiveNamayeh && (
        <div
          className="md:hidden fixed left-2 right-2 bottom-[calc(4.25rem+env(safe-area-inset-bottom,0px))] z-50"
          onTouchStart={(e) => {
            (e.currentTarget as any)._touchStartY = e.touches[0].clientY;
            (e.currentTarget as any)._touchStartX = e.touches[0].clientX;
          }}
          onTouchEnd={(e) => {
            const el = e.currentTarget as any;
            const startY = el._touchStartY;
            const startX = el._touchStartX;
            const endY = e.changedTouches[0].clientY;
            const endX = e.changedTouches[0].clientX;
            const dy = endY - (startY ?? endY);
            const dx = endX - (startX ?? endX);
            if (dy < -55 && Math.abs(dx) < 60 && currentTrack) {
              setIsRightSidebarVisible(true);
            }
          }}
        >
          <div
            role="button"
            tabIndex={0}
            onClick={() => currentTrack && setIsPlayerExpanded(true)}
            onKeyDown={(e) => {
              if (!currentTrack) return;
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setIsPlayerExpanded(true);
              }
            }}
            className={`w-full bg-gradient-to-r from-[#1f1f1f] to-[#181818] border border-white/10 rounded-2xl shadow-2xl px-2.5 py-2 flex items-center gap-3 active:scale-[0.99] transition-transform cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60 ${currentTrack ? '' : 'opacity-60'}`}
            dir="rtl"
          >
            <div className="w-11 h-11 bg-[#282828] rounded-lg overflow-hidden flex items-center justify-center relative shrink-0">
              {currentTrack ? (
                <>
                  <Music size={20} className="text-gray-500 absolute z-0" />
                  <img
                    key={currentTrack.path}
                    src={`/api/cover?file=${encodeURIComponent(currentTrack.path)}`}
                    alt=""
                    className="w-full h-full object-cover absolute inset-0 z-10"
                    referrerPolicy="no-referrer"
                    onError={(e) => { e.currentTarget.style.display = 'none'; }}
                  />
                </>
              ) : (
                <Music size={20} className="text-gray-600" />
              )}
            </div>
            <div className="flex-1 min-w-0 text-right">
              <p className="text-[13px] font-bold truncate leading-tight">
                {currentTrack ? (currentTrack.title || currentTrack.name) : 'چیزی پخش نمی‌شود'}
              </p>
              <p className="text-[11px] text-gray-400 truncate leading-tight mt-0.5 pointer-events-none select-none">
                {currentTrack ? (currentTrack.artist || 'هنرمند نامشخص') : 'یک نوحه انتخاب کنید'}
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {currentTrack && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); e.preventDefault(); toggleFavorite(currentTrack); }}
                  className="w-10 h-10 rounded-full flex items-center justify-center text-gray-300 hover:bg-white/10 hover:text-white active:scale-95 transition-transform"
                  aria-label="مورد علاقه"
                >
                  <Heart
                    size={20}
                    className={favorites.some(f => f.path === currentTrack.path) ? 'text-[#14b8a6]' : 'text-gray-400'}
                    fill={favorites.some(f => f.path === currentTrack.path) ? 'currentColor' : 'none'}
                  />
                </button>
              )}
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); togglePlay(); }}
                className="w-10 h-10 rounded-full bg-white text-black flex items-center justify-center shadow-lg active:scale-95 transition-transform"
                aria-label={isPlaying ? 'Pause' : 'Play'}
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
                onClick={(e) => { e.stopPropagation(); nextTrack(); }}
                className="w-9 h-9 rounded-full text-white/80 flex items-center justify-center active:scale-95 transition-transform"
                aria-label="بعدی"
              >
                <SkipForward size={20} />
              </button>
            </div>
          </div>
          <MiniPlayerProgress visible={!!currentTrack} />
        </div>
      )}

      {/* Mobile Expanded Player */}
      <AnimatePresence>
        {isPlayerExpanded && (
          <motion.div
            key="mobile-expanded-player"
            initial={playerShellReducedMotion ? false : { y: '100%' }}
            animate={{ y: 0 }}
            exit={playerShellReducedMotion ? undefined : { y: '100%' }}
            transition={playerShellReducedMotion ? { duration: 0 } : { type: 'tween', duration: 0.32, ease: [0.32, 0.72, 0, 1] }}
            className="md:hidden mobile-expanded-player-shell fixed inset-0 z-[80] bg-gradient-to-b from-[#1f1f1f] via-[#141414] to-black flex flex-col will-change-transform"
          >
            <div className="flex items-center justify-between px-4 pt-[max(0.75rem,env(safe-area-inset-top,0px)+0.25rem)] pb-2">
              <button
                type="button"
                onClick={closeExpandedPlayer}
                className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/10 active:scale-95 transition-transform"
                aria-label="بستن پخش‌کننده"
              >
                <ChevronDown size={26} />
              </button>
              <div className="text-center min-w-0 px-2">
                <p className="text-[10px] uppercase tracking-[0.25em] text-gray-400 font-bold">در حال پخش</p>
                <p className="text-xs text-white font-bold truncate">{currentPlaylist?.name || 'کتابخانه'}</p>
              </div>
              <button
                type="button"
                onClick={() => setIsRightSidebarVisible(true)}
                className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/10 active:scale-95 transition-transform"
                aria-label="باز کردن صف"
              >
                <PanelRight size={20} />
              </button>
            </div>

            <div className="flex-none flex flex-col px-5 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] mobile-expanded-player-controls overflow-y-auto custom-scrollbar">
              <div className="flex-none flex items-center justify-center py-4">
                <div className="mobile-expanded-player-art w-[min(85vw,18rem)] h-[min(85vw,18rem)] shrink-0 bg-[#282828] rounded-2xl overflow-hidden shadow-2xl relative">
                  <Music size={64} className="text-gray-600 absolute inset-0 m-auto z-0" />
                  {currentTrack ? (
                    <img
                      key={currentTrack.path}
                      src={`/api/cover?file=${encodeURIComponent(currentTrack.path)}`}
                      alt=""
                      className="w-full h-full object-cover absolute inset-0 z-10"
                      referrerPolicy="no-referrer"
                      onLoad={() => setMobilePlayerCoverReady(true)}
                      onError={(e) => {
                        applyCoverImageFallback(e);
                        setMobilePlayerCoverReady(true);
                      }}
                    />
                  ) : null}
                </div>
              </div>

              <div className="space-y-5 shrink-0 pt-2" dir="rtl">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 text-right">
                    <p className="text-2xl font-black truncate leading-tight">
                      {currentTrack ? (currentTrack.title || currentTrack.name) : 'چیزی پخش نمی‌شود'}
                    </p>
                    <button
                      type="button"
                      className="text-sm text-gray-400 truncate mt-1 text-right w-full hover:text-white hover:underline"
                      onClick={() => currentTrack && goToArtistFromMobileExpandedPlayer(currentTrack.artist)}
                    >
                      {currentTrack ? (currentTrack.artist || 'هنرمند نامشخص') : 'یک نوحه انتخاب کنید'}
                    </button>
                  </div>
                  {currentTrack ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setMobileAddToPlaylistOpen(true)}
                        className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/10 active:scale-95 transition-transform text-gray-300"
                        aria-label="افزودن به لیست‌پخش"
                      >
                        <PlusSquare size={22} />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleFavorite(currentTrack)}
                        className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/10 active:scale-95 transition-transform"
                        aria-label="مورد علاقه"
                      >
                        <Heart
                          size={22}
                          className={favorites.some((f) => f.path === currentTrack.path) ? 'text-[#14b8a6]' : 'text-gray-300'}
                          fill={favorites.some((f) => f.path === currentTrack.path) ? 'currentColor' : 'none'}
                        />
                      </button>
                    </div>
                  ) : null}
                </div>

                <PlayerSeekBar variant="mobile-expanded" onSeek={seekToTime} />

                <div className="flex items-center justify-between gap-1 px-1" dir="ltr">
                  <button
                    type="button"
                    onClick={() => setIsShuffle(!isShuffle)}
                    className={`w-10 h-10 rounded-full flex items-center justify-center ${isShuffle ? 'text-[#14b8a6]' : 'text-gray-300'}`}
                    aria-label="تصادفی"
                  >
                    <Shuffle size={20} />
                  </button>
                  <button
                    type="button"
                    onClick={prevTrack}
                    className="w-11 h-11 rounded-full flex items-center justify-center text-white active:scale-95 transition-transform"
                    aria-label="قبلی"
                  >
                    <SkipBack size={28} fill="currentColor" />
                  </button>
                  <button
                    type="button"
                    onClick={togglePlay}
                    className="w-16 h-16 rounded-full bg-white text-black flex items-center justify-center shadow-xl active:scale-95 transition-transform"
                    aria-label={isPlaying ? 'Pause' : 'Play'}
                  >
                    {isBuffering ? (
                      <Loader2 size={28} className="animate-spin text-black" />
                    ) : isPlaying ? (
                      <Pause fill="black" size={28} />
                    ) : (
                      <Play fill="black" size={28} className="ml-1" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={nextTrack}
                    className="w-11 h-11 rounded-full flex items-center justify-center text-white active:scale-95 transition-transform"
                    aria-label="بعدی"
                  >
                    <SkipForward size={28} fill="currentColor" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setRepeatMode(repeatMode === 'none' ? 'all' : repeatMode === 'all' ? 'one' : 'none')}
                    className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors ${
                      repeatMode !== 'none'
                        ? 'text-teal-200 bg-teal-500/25 ring-2 ring-teal-400/60 shadow-[0_0_12px_rgba(20,184,166,0.35)]'
                        : 'text-gray-400'
                    }`}
                    aria-label={repeatMode === 'one' ? 'تکرار یک نوا' : repeatMode === 'all' ? 'تکرار لیست' : 'تکرار خاموش'}
                  >
                    {repeatMode === 'one' ? <Repeat1 size={20} /> : <Repeat size={20} />}
                  </button>
                  {currentTrack ? (
                    <button
                      type="button"
                      onClick={() => currentTrack && shareTrack(currentTrack)}
                      className="w-10 h-10 rounded-full flex items-center justify-center text-gray-300 hover:text-white hover:bg-white/10 active:scale-95 transition-transform"
                      aria-label="اشتراک"
                    >
                      <Share2 size={20} />
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
});
