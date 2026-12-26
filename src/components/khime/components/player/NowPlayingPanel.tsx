import React from 'react';
import {
  CheckCircle2,
  Heart,
  Maximize2,
  Music,
  PictureInPicture2,
  PlusCircle,
  X,
} from 'lucide-react';
import type { Track } from '../../../../features/khime/types';

export interface NowPlayingPanelProps {
  track: Track;
  artists: string[];
  isFavorite: boolean;
  isSavedToAnyPlaylist: boolean;
  onClose: () => void;
  onArtistClick: (artist: string) => void;
  onToggleFavorite: () => void;
  onAddToPlaylist: () => void;
  onOpenMiniPlayer: () => void;
  onOpenFullscreen: () => void;
  onCoverError?: (e: React.SyntheticEvent<HTMLImageElement>) => void;
}

/**
 * In-app Spotify-style "در حال پخش" panel opened by clicking the track cover or title
 * in the bottom bar (never navigates to another page).
 * Only renders genre/style tags when track.genres has actual non-empty values.
 */
export const NowPlayingPanel: React.FC<NowPlayingPanelProps> = ({
  track,
  artists,
  isFavorite,
  isSavedToAnyPlaylist,
  onClose,
  onArtistClick,
  onToggleFavorite,
  onAddToPlaylist,
  onOpenMiniPlayer,
  onOpenFullscreen,
  onCoverError,
}) => {
  const genres = Array.isArray(track.genres)
    ? track.genres.map((g) => String(g || '').trim()).filter(Boolean)
    : [];

  return (
    <aside
      dir="rtl"
      aria-label="در حال پخش"
      className="hidden md:flex fixed left-4 bottom-[6.75rem] z-[75] w-[320px] max-h-[calc(100dvh-8.5rem)] flex-col rounded-2xl border border-white/[0.1] bg-[#121616]/96 backdrop-blur-2xl shadow-[0_24px_70px_rgba(0,0,0,0.75)] overflow-hidden animate-in fade-in slide-in-from-bottom-2 duration-200"
    >
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-white/[0.07]">
        <span className="text-xs font-black text-white">در حال پخش</span>
        <div className="flex items-center gap-1">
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
            <h3 className="text-base font-black text-white leading-snug break-words">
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

        {/* Genre / Style — strictly shown ONLY when available on the track */}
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
    </aside>
  );
};
