import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { toast } from 'sonner';
import { Clock, Heart, Image as ImageIcon, ListMusic, Loader2, MoreVertical, Music, PlusSquare, Share2, Trash2 } from 'lucide-react';
import type { Track, Playlist } from '../../types';
import { formatTime } from '../../utils/format';
import { SwipeableRow } from './SwipeableRow';
import { formatTrackPlayCount, resolveTrackPlayCounts } from '../../../../lib/trackPlayCounts';
import { trackArtistUsername } from '../../utils/trackArtist';
import { applyCoverImageFallback } from '../../../../lib/coverFallback';
import { UnifiedTrackRow } from '../../../../components/khime/components/tracks/UnifiedTrackRow';
import { LyricsBadge } from '../../../../components/khime/components/tracks/LyricsBadge';
import { endKhimeDrag, startKhimeDrag } from '../../../../lib/dragTrack';

function trackDurationLabel(track: Track): string {
  const d = track.duration;
  if (typeof d === 'number' && Number.isFinite(d) && d > 0) return formatTime(d);
  return '—';
}

function trackAllArtists(track: Track): string[] {
  if (Array.isArray(track.artists) && track.artists.length) {
    return track.artists.map((a) => String(a || '').trim()).filter(Boolean);
  }
  const raw = String(track.artist || '').trim();
  if (!raw) return [];
  return raw.split(/[،,\/|]/).map((a) => a.trim()).filter(Boolean);
}

export function TrackTable({
  tracks,
  onPlay,
  currentTrack,
  isPlaying,
  isBuffering = false,
  pendingPlayPath = null,
  favorites,
  userPlaylists,
  view,
  currentPlaylist,
  user,
  addToQueue,
  addToQueueEnd,
  toggleFavorite,
  addToPlaylist,
  removeFromPlaylist,
  shareTrack,
  onCreateStory,
  goToArtistIfKnown,
  hidden = false,
}: {
  tracks: Track[];
  onPlay: (t: Track) => void;
  currentTrack: Track | null;
  isPlaying: boolean;
  isBuffering?: boolean;
  /** Track path clicked but audio not ready yet — show spinner on that row. */
  pendingPlayPath?: string | null;
  favorites: Track[];
  userPlaylists: Playlist[];
  view: string;
  currentPlaylist: Playlist | null;
  user: any;
  addToQueue: (t: Track) => void;
  addToQueueEnd: (t: Track) => void;
  toggleFavorite: (t: Track) => void;
  addToPlaylist: (pid: string, t: Track) => void;
  removeFromPlaylist: (pid: string, path: string) => void;
  shareTrack?: (t: Track) => void;
  onCreateStory?: (t: Track) => void;
  goToArtistIfKnown: (artist?: string | null) => void;
  hidden?: boolean;
}) {
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; track: Track } | null>(null);
  const [playCounts, setPlayCounts] = useState<Record<string, number>>({});

  const pathsKey = useMemo(() => tracks.map((t) => t.path).join('\0'), [tracks]);

  useEffect(() => {
    let cancelled = false;
    const paths = tracks.map((t) => t.path).filter(Boolean);
    if (!paths.length) {
      setPlayCounts({});
      return;
    }
    void resolveTrackPlayCounts(paths).then((counts) => {
      if (!cancelled) setPlayCounts(counts);
    });
    return () => {
      cancelled = true;
    };
  }, [pathsKey, tracks]);

  const handleContextMenu = (e: React.MouseEvent, track: Track) => {
    e.preventDefault();
    e.stopPropagation();

    let x = e.clientX;
    let y = e.clientY;
    const menuWidth = 224;
    const menuHeight = 300;

    if (x + menuWidth > window.innerWidth) x -= menuWidth;
    if (y + menuHeight > window.innerHeight) y -= menuHeight;

    setContextMenu({ x, y, track });
  };

  useEffect(() => {
    const handleClick = () => setContextMenu(null);
    window.addEventListener('click', handleClick);
    return () => window.removeEventListener('click', handleClick);
  }, []);

  const makeRowDragHandlers = (onCommit: () => void) => {
    let startX: number | null = null;
    let startY: number | null = null;
    let committed = false;
    return {
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        if (e.button !== 0) return;
        startX = e.clientX;
        startY = e.clientY;
        committed = false;
      },
      onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
        if (startX == null || startY == null || committed) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (Math.abs(dy) > Math.abs(dx)) return;
        if (dx > 80) {
          committed = true;
          onCommit();
        }
      },
      onPointerUp: () => {
        startX = null;
        startY = null;
        committed = false;
      },
    };
  };

  const coverThumb = (track: Track, size: 'sm' | 'md', isCurrent: boolean, loading: boolean) => {
    const dim = size === 'sm' ? 'w-11 h-11 rounded-md' : 'w-10 h-10 rounded';
    const showLoading = loading;
    return (
      <div className={`${dim} bg-[#282828] overflow-hidden shrink-0 relative flex items-center justify-center`}>
        <Music size={size === 'sm' ? 14 : 16} className="text-gray-500 absolute z-0" />
        <img
          key={track.path}
          src={`/api/cover?file=${encodeURIComponent(track.path)}`}
          alt=""
          className="w-full h-full object-cover absolute inset-0 z-10"
          referrerPolicy="no-referrer"
          onError={applyCoverImageFallback}
        />
        {showLoading ? (
          <span className="absolute inset-0 z-20 bg-black/55 flex items-center justify-center">
            <Loader2 size={size === 'sm' ? 16 : 14} className="animate-spin text-teal-400" />
          </span>
        ) : isCurrent ? (
          <span
            className="absolute inset-0 z-20 bg-black/50 flex items-end justify-center gap-0.5 pb-1.5 eq-bars text-[#14b8a6]"
            data-playing={isPlaying ? 'true' : 'false'}
            style={{ opacity: isPlaying ? 1 : 0.5 }}
          >
            <span className="eq-bar h-2.5" style={{ animationDelay: '0s' }} />
            <span className="eq-bar h-1.5" style={{ animationDelay: '0.15s' }} />
            <span className="eq-bar h-3" style={{ animationDelay: '0.3s' }} />
          </span>
        ) : null}
      </div>
    );
  };

  if (hidden) return null;

  return (
    <div className="relative" dir="rtl">
      {/* Mobile — unified row with swipe-to-queue and overflow menu */}
      <ul className="md:hidden divide-y divide-white/5">
        {tracks.map((track, index) => {
          const isCurrent = currentTrack?.path === track.path;
          const rowLoading = (isCurrent && isBuffering) || pendingPlayPath === track.path;
          const isFav = favorites.some((f) => f.path === track.path);
          const playLabel = formatTrackPlayCount(playCounts[track.path]);
          const metaText = playLabel ? `${trackDurationLabel(track)} · ${playLabel}` : trackDurationLabel(track);
          const playRow = () => onPlay(track);
          return (
            <React.Fragment key={track.path}>
              <SwipeableRow
                onSwipeRight={() => {
                  addToQueueEnd(track);
                  toast.success(`«${track.title || track.name}» به صف اضافه شد`);
                }}
                onTap={playRow}
              >
                <li
                  onContextMenu={(e) => handleContextMenu(e, track)}
                  className="py-0.5 touch-manipulation"
                >
                  <UnifiedTrackRow
                    track={track}
                    index={index}
                    isCurrent={isCurrent}
                    isPlaying={isPlaying}
                    isBuffering={rowLoading}
                    isLiked={isFav}
                    metaText={metaText}
                    onPlay={playRow}
                    onOpenArtist={(name) => goToArtistIfKnown(name)}
                    onToggleLike={() => toggleFavorite(track)}
                    trailing={
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleContextMenu(e, track);
                        }}
                        className="min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center text-gray-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                        aria-label="بیشتر"
                      >
                        <MoreVertical size={18} />
                      </button>
                    }
                  />
                </li>
              </SwipeableRow>
            </React.Fragment>
          );
        })}
      </ul>

      {/* Desktop — RTL grid: # (right) … track | album | duration | plays (left) */}
      <div className="hidden md:block">
        <div
          className="grid items-center gap-x-3 px-3 py-2.5 text-[10px] font-bold uppercase tracking-widest text-gray-500 border-b border-white/10"
          style={{ gridTemplateColumns: '2.25rem minmax(0,1fr) minmax(5rem,9rem) 3.25rem 3.5rem 5.5rem' }}
        >
          <span className="text-center">#</span>
          <span>عنوان</span>
          <span className="truncate hidden lg:block">آلبوم</span>
          <span className="text-left">
            <Clock size={14} className="inline opacity-70" />
          </span>
          <span className="text-left">پخش</span>
          <span aria-hidden />
        </div>
        <div className="divide-y divide-white/[0.04]">
          {tracks.map((track, index) => {
            const isCurrent = currentTrack?.path === track.path;
            const rowLoading = (isCurrent && isBuffering) || pendingPlayPath === track.path;
            const playLabel = formatTrackPlayCount(playCounts[track.path]);
            const playRow = () => onPlay(track);
            const rowDrag = makeRowDragHandlers(() => {
              addToQueueEnd(track);
              toast.success(`«${track.title || track.name}» به صف اضافه شد`);
            });
            return (
              <div
                key={track.path}
                role="button"
                tabIndex={0}
                draggable
                onDragStart={(e) => startKhimeDrag(e, { type: 'track', track })}
                onDragEnd={endKhimeDrag}
                onClick={playRow}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    playRow();
                  }
                }}
                onContextMenu={(e) => handleContextMenu(e, track)}
                onPointerDown={rowDrag.onPointerDown}
                onPointerMove={rowDrag.onPointerMove}
                onPointerUp={rowDrag.onPointerUp}
                onPointerCancel={rowDrag.onPointerUp}
                className={`group grid items-center gap-x-3 gap-y-0 px-3 py-2 rounded-md cursor-pointer hover:bg-white/10 transition-colors touch-manipulation ${
                  isCurrent ? 'text-[#14b8a6]' : ''
                }`}
                style={{ gridTemplateColumns: '2.25rem minmax(0,1fr) minmax(5rem,9rem) 3.25rem 3.5rem 5.5rem' }}
              >
                <div className="flex items-center justify-center text-sm text-gray-400 group-hover:text-white tabular-nums">
                  {rowLoading ? (
                    <Loader2 size={14} className="animate-spin text-teal-400" />
                  ) : isCurrent ? (
                    <span className="eq-bars flex items-end gap-0.5 h-3 text-[#14b8a6]" data-playing={isPlaying ? 'true' : 'false'}>
                      <span className="eq-bar h-2" style={{ animationDelay: '0s' }} />
                      <span className="eq-bar h-1.5" style={{ animationDelay: '0.15s' }} />
                      <span className="eq-bar h-2.5" style={{ animationDelay: '0.3s' }} />
                    </span>
                  ) : (
                    index + 1
                  )}
                </div>

                <div className="flex items-center gap-2.5 min-w-0">
                  {coverThumb(track, 'md', isCurrent, rowLoading)}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <p className="font-bold text-sm truncate leading-tight">{track.title || track.name}</p>
                      {track.hasLyrics ? <LyricsBadge kind={track.lyricsKind} /> : null}
                    </div>
                    <span className="flex flex-wrap gap-x-1 items-center text-xs text-gray-400 group-hover:text-white truncate text-right max-w-full">
                      {trackAllArtists(track).length ? trackAllArtists(track).map((a, i, arr) => (
                        <React.Fragment key={`${a}-${i}`}>
                          <button type="button" className="hover:underline" onClick={(e) => { e.stopPropagation(); goToArtistIfKnown(a); }}>{a}</button>
                          {i < arr.length - 1 && <span className="text-gray-600">·</span>}
                        </React.Fragment>
                      )) : <span>هنرمند نامشخص</span>}
                    </span>
                  </div>
                </div>

                <p
                  className="text-sm text-gray-400 group-hover:text-white truncate hidden lg:block"
                  title={[track.album, track.albumEn].filter(Boolean).join(' | ') || undefined}
                >
                  {track.album || track.albumEn || '—'}
                </p>

                <span className="text-sm text-gray-400 group-hover:text-white tabular-nums text-left">{trackDurationLabel(track)}</span>

                <span
                  className="text-xs text-gray-500 group-hover:text-gray-300 tabular-nums text-left"
                  title={playLabel ? `${playCounts[track.path]?.toLocaleString('fa-IR')} پخش` : undefined}
                >
                  {playLabel || '—'}
                </span>

                <div
                  className={`flex items-center justify-end gap-0.5 transition-opacity ${
                    isCurrent ? 'opacity-100' : 'opacity-70 group-hover:opacity-100 focus-within:opacity-100'
                  }`}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      toggleFavorite(track);
                    }}
                    aria-label={
                      favorites.some((f) => f.path === track.path)
                        ? 'حذف از علاقه‌مندی‌ها'
                        : 'افزودن به علاقه‌مندی‌ها'
                    }
                    className={`min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center cursor-pointer transition-colors hover:bg-white/10 ${
                      favorites.some((f) => f.path === track.path)
                        ? 'text-[#14b8a6]'
                        : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    <Heart
                      size={16}
                      fill={favorites.some((f) => f.path === track.path) ? 'currentColor' : 'none'}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleContextMenu(e, track);
                    }}
                    aria-label="گزینه‌های بیشتر"
                    className="min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center hover:bg-white/10 hover:text-white text-gray-400 cursor-pointer"
                  >
                    <MoreVertical size={18} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <AnimatePresence>
        {contextMenu && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            style={{ top: contextMenu.y, left: contextMenu.x }}
            className="fixed z-[1000] w-56 bg-[#282828] rounded-xl shadow-2xl p-1.5 border border-white/10 text-right"
            onClick={(e) => e.stopPropagation()}
            dir="rtl"
          >
            <button
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                addToQueue(contextMenu.track);
                setContextMenu(null);
              }}
              className="w-full px-3 py-2.5 text-sm hover:bg-white/10 rounded-lg flex items-center gap-3"
            >
              <span className="flex-1 text-right">پخش بعدی</span>
              <ListMusic size={16} className="shrink-0 text-gray-400" />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                addToQueueEnd(contextMenu.track);
                setContextMenu(null);
              }}
              className="w-full px-3 py-2.5 text-sm hover:bg-white/10 rounded-lg flex items-center gap-3"
            >
              <span className="flex-1 text-right">افزودن به صف</span>
              <ListMusic size={16} className="shrink-0 text-gray-400" />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                toggleFavorite(contextMenu.track);
                setContextMenu(null);
              }}
              className="w-full px-3 py-2.5 text-sm hover:bg-white/10 rounded-lg flex items-center gap-3"
            >
              <span className="flex-1 text-right">
                {favorites.some((f) => f.path === contextMenu.track.path) ? 'حذف از علاقه‌مندی‌ها' : 'افزودن به علاقه‌مندی‌ها'}
              </span>
              <Heart
                size={16}
                fill={favorites.some((f) => f.path === contextMenu.track.path) ? 'currentColor' : 'none'}
                className={`shrink-0 ${favorites.some((f) => f.path === contextMenu.track.path) ? 'text-[#14b8a6]' : 'text-gray-400'}`}
              />
            </button>

            <div className="h-px bg-white/5 my-1" />

            <div className="px-3 py-2 text-[10px] font-bold text-gray-500 tracking-widest text-right">افزودن به لیست‌پخش</div>
            {userPlaylists.map((p) => (
              <button
                key={p.id}
                onClick={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  addToPlaylist(p.id!, contextMenu.track);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-2.5 text-sm hover:bg-white/10 rounded-lg flex items-center gap-3"
              >
                <span className="flex-1 text-right truncate">{p.name}</span>
                <PlusSquare size={16} className="shrink-0 text-gray-400" />
              </button>
            ))}

            {Boolean(user?.username && view === 'playlist' && currentPlaylist?.owner === user.username) && (
              <>
                <div className="h-px bg-white/5 my-1" />
                <button
                  onClick={() => {
                    removeFromPlaylist(currentPlaylist.id!, contextMenu.track.path);
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-2.5 text-sm hover:bg-red-500/20 text-red-400 rounded-lg flex items-center gap-3"
                >
                  <span className="flex-1 text-right">حذف از این لیست‌پخش</span>
                  <Trash2 size={16} className="shrink-0" />
                </button>
              </>
            )}

            {shareTrack ? (
              <button
                onClick={() => {
                  shareTrack(contextMenu.track);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-2.5 text-sm hover:bg-white/10 rounded-lg flex items-center gap-3"
              >
                <span className="flex-1 text-right">اشتراک‌گذاری</span>
                <Share2 size={16} className="shrink-0 text-gray-400" />
              </button>
            ) : null}
            {onCreateStory ? (
              <button
                onClick={() => {
                  onCreateStory(contextMenu.track);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-2.5 text-sm hover:bg-white/10 rounded-lg flex items-center gap-3 text-teal-300"
              >
                <span className="flex-1 text-right font-bold">ساخت استوری اینستاگرام</span>
                <ImageIcon size={16} className="shrink-0 text-teal-300" />
              </button>
            ) : null}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
