import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  FileText,
  Heart,
  Loader2,
  Maximize2,
  Music,
  PictureInPicture2,
  PlusCircle,
  X,
} from 'lucide-react';
import type { Track } from '../../../../features/khime/types';
import { fetchLyricsForPath, lyricsDisplayText, type LyricsPayload } from '../../../../lib/lyricsApi';
import { SyncedLyricsView } from '../lyrics/SyncedLyricsView';
import { LyricsBadge } from '../tracks/LyricsBadge';

export interface NowPlayingPanelProps {
  track: Track;
  artists: string[];
  audioRef?: React.RefObject<HTMLAudioElement | null> | null;
  isFavorite: boolean;
  isSavedToAnyPlaylist: boolean;
  onClose: () => void;
  onArtistClick: (artist: string) => void;
  onToggleFavorite: () => void;
  onAddToPlaylist: () => void;
  onOpenMiniPlayer: () => void;
  onOpenFullscreen: () => void;
  onSeekLine?: (sec: number) => void;
  onCoverError?: (e: React.SyntheticEvent<HTMLImageElement>) => void;
}

/**
 * In-app Spotify-style "در حال پخش" panel opened by clicking the track cover or title
 * in the bottom bar. Includes a live synced lyrics tab with auto-scroll & click-to-seek.
 */
export const NowPlayingPanel: React.FC<NowPlayingPanelProps> = ({
  track,
  artists,
  audioRef,
  isFavorite,
  isSavedToAnyPlaylist,
  onClose,
  onArtistClick,
  onToggleFavorite,
  onAddToPlaylist,
  onOpenMiniPlayer,
  onOpenFullscreen,
  onSeekLine,
  onCoverError,
}) => {
  const [tab, setTab] = useState<'info' | 'lyrics'>('info');
  const [lyrics, setLyrics] = useState<LyricsPayload | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);

  const genres = Array.isArray(track.genres)
    ? track.genres.map((g) => String(g || '').trim()).filter(Boolean)
    : [];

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

  return (
    <aside
      dir="rtl"
      aria-label="در حال پخش"
      className="hidden md:flex fixed left-4 bottom-[6.75rem] z-[75] w-[340px] max-h-[calc(100dvh-8.5rem)] flex-col rounded-2xl border border-white/[0.1] bg-[#121616]/96 backdrop-blur-2xl shadow-[0_24px_70px_rgba(0,0,0,0.75)] overflow-hidden animate-in fade-in slide-in-from-bottom-2 duration-200"
    >
      <div className="shrink-0 flex items-center justify-between gap-2 px-4 py-3 border-b border-white/[0.07]">
        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-white/[0.06]">
          <button
            type="button"
            onClick={() => setTab('info')}
            className={`px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'info' ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            در حال پخش
          </button>
          <button
            type="button"
            onClick={() => setTab('lyrics')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'lyrics' ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <span>متن نوا</span>
            {hasLyrics ? <LyricsBadge kind={hasSynced ? 'synced' : 'plain'} /> : null}
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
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

      {tab === 'lyrics' ? (
        <div className="flex-1 min-h-[340px] max-h-[460px] flex flex-col">
          {lyricsLoading ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-2 py-16 text-slate-400">
              <Loader2 size={22} className="animate-spin text-teal-400" />
              <span className="text-xs font-bold">در حال بارگذاری متن…</span>
            </div>
          ) : hasLyrics && lyrics ? (
            <SyncedLyricsView
              audioRef={audioRef}
              kind={lyrics.kind}
              text={lyricsText}
              syncedLines={lyrics.syncedLines ?? []}
              matchPlaying={true}
              variant="panel"
              onSeekLine={onSeekLine}
            />
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center gap-2 py-16 px-6 text-center">
              <FileText size={26} className="text-slate-600" />
              <p className="text-xs font-bold text-slate-400">متن شعری برای این نوا ثبت نشده است.</p>
            </div>
          )}
        </div>
      ) : (
        <div className="p-4 overflow-y-auto custom-scrollbar space-y-4">
          <div className="aspect-square w-full rounded-xl overflow-hidden bg-[#1e2424] shadow-xl relative flex items-center justify-center">
            <Music size={44} className="text-slate-600" />
            <img
              key={track.path}
              src={`/api/cover?file=${encodeURIComponent(track.path)}`}
              alt={track.title || track.name}
              referrerPolicy="no-referrer"
              onError={onCoverError}
              className="w-full h-full object-cover absolute inset-0"
            />
          </div>

          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <h3 className="text-base font-black text-white leading-snug break-words truncate">
                  {track.title || track.name}
                </h3>
                {hasLyrics ? <LyricsBadge kind={hasSynced ? 'synced' : 'plain'} /> : null}
              </div>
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
                className={`w-9 h-9 rounded-full flex items-center justify-center transition cursor-pointer hover:bg-white/10 ${
                  isSavedToAnyPlaylist ? 'text-teal-400' : 'text-slate-300 hover:text-white'
                }`}
              >
                {isSavedToAnyPlaylist ? <CheckCircle2 size={20} /> : <PlusCircle size={20} />}
              </button>
              <button
                type="button"
                onClick={onToggleFavorite}
                aria-label={isFavorite ? 'حذف از پسندیده‌ها' : 'پسندیدن'}
                title={isFavorite ? 'حذف از پسندیده‌ها' : 'پسندیدن'}
                className={`w-9 h-9 rounded-full flex items-center justify-center transition cursor-pointer hover:bg-white/10 ${
                  isFavorite ? 'text-teal-400' : 'text-slate-300 hover:text-white'
                }`}
              >
                <Heart size={18} fill={isFavorite ? 'currentColor' : 'none'} />
              </button>
            </div>
          </div>

          {genres.length > 0 ? (
            <div className="pt-2 border-t border-white/[0.07]">
              <p className="text-[11px] font-bold text-slate-400 mb-2">سبک</p>
              <div className="flex flex-wrap gap-1.5">
                {genres.map((g) => (
                  <span
                    key={g}
                    className="inline-flex items-center rounded-md bg-white/[0.07] border border-white/[0.08] px-2.5 py-1 text-[11px] font-bold text-slate-200"
                  >
                    {g}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}
    </aside>
  );
};
