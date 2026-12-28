import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Disc3,
  FileText,
  Heart,
  Image as ImageIcon,
  ListMusic,
  Loader2,
  Maximize2,
  Music,
  PictureInPicture2,
  PlusCircle,
  Share2,
  X,
} from 'lucide-react';
import type { Track } from '../../../../features/khime/types';
import { fetchLyricsForPath, lyricsDisplayText, type LyricsPayload } from '../../../../lib/lyricsApi';
import { SyncedLyricsView } from '../lyrics/SyncedLyricsView';
import { LyricsBadge } from '../tracks/LyricsBadge';

export interface NowPlayingPanelProps {
  track: Track;
  artists: string[];
  album?: string | null;
  queueTracks?: Track[];
  audioRef?: React.RefObject<HTMLAudioElement | null> | null;
  isFavorite: boolean;
  isSavedToAnyPlaylist: boolean;
  onClose: () => void;
  onArtistClick: (artist: string) => void;
  onToggleFavorite: () => void;
  onAddToPlaylist: () => void;
  onOpenMiniPlayer: () => void;
  onOpenFullscreen: () => void;
  onShareTrack?: (track: Track) => void;
  onCreateStory?: (track: Track) => void;
  onPlayQueueTrack?: (track: Track) => void;
  onSeekLine?: (sec: number) => void;
  onCoverError?: (e: React.SyntheticEvent<HTMLImageElement>) => void;
}

/**
 * Docked left-side Spotify-style "در حال پخش" panel showing:
 * larger cover, title, artist(s), album, genre, share action,
 * lyrics directly above clickable upcoming queue.
 */
export const NowPlayingPanel: React.FC<NowPlayingPanelProps> = ({
  track,
  artists,
  album,
  queueTracks = [],
  audioRef,
  isFavorite,
  isSavedToAnyPlaylist,
  onClose,
  onArtistClick,
  onToggleFavorite,
  onAddToPlaylist,
  onOpenMiniPlayer,
  onOpenFullscreen,
  onShareTrack,
  onCreateStory,
  onPlayQueueTrack,
  onSeekLine,
  onCoverError,
}) => {
  const [lyrics, setLyrics] = useState<LyricsPayload | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);

  const albumLabel = String(album ?? track.album ?? '').trim();
  const genres = Array.isArray(track.genres)
    ? track.genres.map((g) => String(g || '').trim()).filter(Boolean)
    : [];

  // Exclude the currently playing track from upcoming preview list
  const upcomingTracks = queueTracks
    .filter((t) => t && t.path && t.path !== track.path)
    .slice(0, 14);

  useEffect(() => {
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
  }, [track.path]);

  const lyricsText = lyrics ? lyricsDisplayText(lyrics) : '';
  const hasSynced = Boolean(lyrics?.kind === 'synced' && lyrics.syncedLines?.length);
  const hasLyrics = hasSynced || Boolean(lyricsText.trim());

  const handleShare = () => {
    if (onShareTrack) {
      onShareTrack(track);
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 1800);
      return;
    }
    try {
      const shareUrl = `${window.location.origin}/?track=${encodeURIComponent(track.path)}`;
      void navigator.clipboard?.writeText(shareUrl).then(() => {
        setCopiedShare(true);
        window.setTimeout(() => setCopiedShare(false), 1800);
      });
    } catch {
      /* ignore */
    }
  };

  return (
    <aside
      dir="rtl"
      aria-label="در حال پخش"
      className="hidden md:flex fixed left-3 top-[4.75rem] bottom-[6.25rem] z-[75] w-[356px] max-w-[32vw] flex-col rounded-2xl border border-white/[0.1] bg-[#101515]/96 backdrop-blur-2xl shadow-[0_24px_70px_rgba(0,0,0,0.72)] overflow-hidden"
    >
      {/* Header */}
      <div className="shrink-0 flex items-center justify-between gap-2 px-4 py-3 border-b border-white/[0.07]">
        <div className="flex items-center gap-2 min-w-0">
          <Disc3 size={16} className="text-teal-400 shrink-0" />
          <span className="text-xs font-black text-white truncate">در حال پخش</span>
          {hasLyrics ? <LyricsBadge kind={hasSynced ? 'synced' : 'plain'} /> : null}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleShare}
            title="اشتراک‌گذاری نوا"
            aria-label="اشتراک‌گذاری نوا"
            className={`w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer ${
              copiedShare
                ? 'bg-teal-500/20 text-teal-300'
                : 'text-slate-300 hover:text-white hover:bg-white/10'
            }`}
          >
            {copiedShare ? <CheckCircle2 size={15} /> : <Share2 size={15} />}
          </button>
          {onCreateStory ? (
            <button
              type="button"
              onClick={() => onCreateStory(track)}
              title="ساخت استوری اینستاگرام"
              aria-label="ساخت استوری اینستاگرام"
              className="w-8 h-8 rounded-full flex items-center justify-center text-teal-300 hover:bg-teal-500/15 transition cursor-pointer"
            >
              <ImageIcon size={15} />
            </button>
          ) : null}
          <button
            type="button"
            onClick={onOpenMiniPlayer}
            title="پلیر شناور"
            aria-label="باز کردن پلیر شناور"
            className="w-8 h-8 rounded-full flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <PictureInPicture2 size={15} />
          </button>
          <button
            type="button"
            onClick={onOpenFullscreen}
            title="نمایش تمام‌صفحه"
            aria-label="نمایش تمام‌صفحه"
            className="w-8 h-8 rounded-full flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <Maximize2 size={15} />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن پنل در حال پخش"
            className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Scrollable Body: Artwork + Info -> Lyrics -> Upcoming Queue */}
      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-4 space-y-5">
        {/* Larger Cover Artwork */}
        <div className="aspect-square w-full rounded-2xl overflow-hidden bg-[#1a2121] border border-white/[0.06] shadow-2xl relative flex items-center justify-center">
          <Music size={48} className="text-slate-600" />
          <img
            key={track.path}
            src={`/api/cover?file=${encodeURIComponent(track.path)}`}
            alt={track.title || track.name}
            referrerPolicy="no-referrer"
            onError={onCoverError}
            className="w-full h-full object-cover absolute inset-0"
          />
        </div>

        {/* Title / Artists / Actions */}
        <div className="space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <h3 className="text-lg font-black text-white leading-snug break-words">
                {track.title || track.name}
              </h3>
              <div className="mt-1 flex flex-wrap items-center gap-x-1 text-xs text-slate-300">
                {artists.length > 0 ? (
                  artists.map((artist, idx) => (
                    <React.Fragment key={`${artist}-${idx}`}>
                      <button
                        type="button"
                        onClick={() => onArtistClick(artist)}
                        className="hover:text-teal-300 hover:underline cursor-pointer text-start"
                      >
                        {artist}
                      </button>
                      {idx < artists.length - 1 ? <span className="text-slate-600">·</span> : null}
                    </React.Fragment>
                  ))
                ) : (
                  <span className="text-slate-400">هنرمند نامشخص</span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0 pt-0.5">
              <button
                type="button"
                onClick={onAddToPlaylist}
                aria-label="افزودن به پلی‌لیست"
                title="افزودن به پلی‌لیست"
                className={`w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer hover:bg-white/10 ${
                  isSavedToAnyPlaylist ? 'text-teal-400' : 'text-slate-300 hover:text-white'
                }`}
              >
                {isSavedToAnyPlaylist ? <CheckCircle2 size={19} /> : <PlusCircle size={19} />}
              </button>
              <button
                type="button"
                onClick={onToggleFavorite}
                aria-label={isFavorite ? 'حذف از پسندیده‌ها' : 'پسندیدن'}
                title={isFavorite ? 'حذف از پسندیده‌ها' : 'پسندیدن'}
                className={`w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer hover:bg-white/10 ${
                  isFavorite ? 'text-teal-400' : 'text-slate-300 hover:text-white'
                }`}
              >
                <Heart size={18} fill={isFavorite ? 'currentColor' : 'none'} />
              </button>
            </div>
          </div>

          {/* Album & Genres metadata */}
          {(albumLabel || genres.length > 0) ? (
            <div className="rounded-xl border border-white/[0.06] bg-white/[0.03] px-3 py-2.5 space-y-2 text-xs">
              {albumLabel ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 shrink-0">آلبوم</span>
                  <span className="font-bold text-slate-200 truncate">{albumLabel}</span>
                </div>
              ) : null}
              {genres.length > 0 ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 shrink-0">سبک</span>
                  <span className="font-bold text-slate-200 truncate">{genres.join(' · ')}</span>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Lyrics Section (directly above upcoming queue) */}
        <section className="rounded-2xl border border-white/[0.07] bg-white/[0.025] overflow-hidden">
          <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-white/[0.06]">
            <h4 className="text-xs font-black text-white flex items-center gap-1.5">
              <FileText size={14} className="text-teal-400" />
              <span>متن نوا</span>
            </h4>
            {hasSynced ? (
              <span className="text-[10px] font-bold text-teal-300">همگام</span>
            ) : null}
          </div>

          {lyricsLoading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-slate-400">
              <Loader2 size={18} className="animate-spin text-teal-400" />
              <span className="text-xs font-bold">در حال بارگذاری متن…</span>
            </div>
          ) : hasLyrics && lyrics ? (
            <div className="max-h-[280px] overflow-y-auto custom-scrollbar">
              <SyncedLyricsView
                audioRef={audioRef}
                kind={lyrics.kind}
                text={lyricsText}
                syncedLines={lyrics.syncedLines ?? []}
                matchPlaying={true}
                variant="panel"
                onSeekLine={onSeekLine}
              />
            </div>
          ) : (
            <div className="py-8 px-4 text-center space-y-1.5">
              <FileText size={20} className="mx-auto text-slate-600" />
              <p className="text-xs text-slate-400">متن شعری برای این نوا ثبت نشده است.</p>
            </div>
          )}
        </section>

        {/* Upcoming Queue Section (clickable items) */}
        <section className="rounded-2xl border border-white/[0.07] bg-white/[0.025] overflow-hidden">
          <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-white/[0.06]">
            <h4 className="text-xs font-black text-white flex items-center gap-1.5">
              <ListMusic size={14} className="text-teal-400" />
              <span>در صف پخش</span>
            </h4>
            <span className="text-[11px] font-bold text-slate-500 tabular-nums">
              {upcomingTracks.length.toLocaleString('fa-IR')}
            </span>
          </div>

          {upcomingTracks.length === 0 ? (
            <div className="py-6 px-4 text-center text-xs text-slate-500">
              قطعه‌ای در ادامه صف پخش نیست.
            </div>
          ) : (
            <div className="divide-y divide-white/[0.04] max-h-[260px] overflow-y-auto custom-scrollbar">
              {upcomingTracks.map((qt, idx) => (
                <button
                  key={`${qt.path}-${idx}`}
                  type="button"
                  onClick={() => onPlayQueueTrack?.(qt)}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-start hover:bg-white/[0.06] transition-colors cursor-pointer group"
                >
                  <div className="w-9 h-9 rounded-lg overflow-hidden bg-[#1e2424] shrink-0 flex items-center justify-center">
                    {qt.hasCover ? (
                      <img
                        src={`/api/thumbnail?file=${encodeURIComponent(qt.path)}&size=100`}
                        alt=""
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Music size={14} className="text-slate-500" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-white group-hover:text-teal-300 transition-colors truncate">
                      {qt.title || qt.name}
                    </p>
                    <p className="text-[11px] text-slate-400 truncate">
                      {qt.artist || 'هنرمند نامشخص'}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
};
