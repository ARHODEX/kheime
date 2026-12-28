import React from 'react';
import { CalendarHeart, Music, Play, RotateCcw } from 'lucide-react';
import type { Track } from '../../../../features/khime/types';
import { OCCASION_DEFS, type OccasionId } from '../../../../shared/occasions';

export type HomeOccasionFilterBarProps = {
  selectedOccasion: OccasionId;
  onSelectOccasion: (id: OccasionId) => void;
  matchingTracks: Track[];
  currentTrackPath?: string | null;
  isPlaying: boolean;
  onPlayTrack: (track: Track, list: Track[]) => void;
  onPlayAllOccasion: (list: Track[]) => void;
};

export const HomeOccasionFilterBar: React.FC<HomeOccasionFilterBarProps> = ({
  selectedOccasion,
  onSelectOccasion,
  matchingTracks,
  currentTrackPath,
  isPlaying,
  onPlayTrack,
  onPlayAllOccasion,
}) => {
  const activeDef = OCCASION_DEFS.find((d) => d.id === selectedOccasion) || OCCASION_DEFS[0];

  return (
    <section className="max-w-[1200px] mx-auto w-full mb-6 sm:mb-8 space-y-4" dir="rtl">
      {/* Scrollable single-line occasion filter controls */}
      <div
        role="tablist"
        aria-label="فیلتر سریع مناسبت‌های مذهبی"
        className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar"
      >
        {OCCASION_DEFS.map((occ) => {
          const active = selectedOccasion === occ.id;
          return (
            <button
              key={occ.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onSelectOccasion(occ.id)}
              className={`min-h-[44px] shrink-0 whitespace-nowrap px-4 rounded-xl text-xs sm:text-[13px] font-bold border transition-colors cursor-pointer ${
                active
                  ? 'bg-[#14b8a6] text-[#051212] border-[#14b8a6] shadow-sm'
                  : 'bg-[#121619] text-slate-300 border-white/10 hover:bg-white/[0.08] hover:text-white'
              }`}
            >
              {occ.label}
            </button>
          );
        })}
      </div>

      {/* Focused Filtered Occasion Shelf when an occasion is selected */}
      {selectedOccasion !== 'all' ? (
        <div className="rounded-2xl border border-teal-500/25 bg-[#0e1517] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 text-xs font-bold text-teal-300">
                <CalendarHeart size={16} />
                <span>حال‌وهوای {activeDef.label}</span>
                <span aria-hidden="true" className="text-white/25">·</span>
                <span className="text-slate-300 tabular-nums">
                  {matchingTracks.length.toLocaleString('fa-IR')} نوا
                </span>
              </div>
              <p className="text-xs text-slate-400">
                {matchingTracks.length > 0
                  ? 'نواها و گلچین‌های متناسب با این مناسبت در یک ردیف آماده پخش هستند.'
                  : 'در میان نواهای فعلی موردی با این مناسبت پیدا نشد.'}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {matchingTracks.length > 0 ? (
                <button
                  type="button"
                  onClick={() => onPlayAllOccasion(matchingTracks)}
                  className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl bg-[#14b8a6] hover:bg-teal-400 text-[#051212] text-xs font-black transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Play size={15} fill="currentColor" />
                  <span>پخش یکجای مناسبت</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => onSelectOccasion('all')}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-bold text-slate-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCcw size={14} />
                <span>نمایش همه</span>
              </button>
            </div>
          </div>

          {matchingTracks.length > 0 ? (
            <div className="flex items-stretch gap-3 overflow-x-auto pb-1 no-scrollbar">
              {matchingTracks.slice(0, 18).map((track, idx) => {
                const isCurrent = Boolean(currentTrackPath && track.path === currentTrackPath);
                const coverSrc = track.hasCover && track.path
                  ? `/api/thumbnail?file=${encodeURIComponent(track.path)}&size=320`
                  : null;
                return (
                  <button
                    key={`${track.path}-${idx}`}
                    type="button"
                    onClick={() => onPlayTrack(track, matchingTracks)}
                    className={`group shrink-0 w-[152px] sm:w-[172px] rounded-xl p-2.5 text-right border transition-colors cursor-pointer ${
                      isCurrent
                        ? 'bg-teal-500/15 border-teal-400/50'
                        : 'bg-white/[0.03] border-white/[0.07] hover:bg-white/[0.08]'
                    }`}
                  >
                    <div className="relative aspect-square w-full rounded-lg overflow-hidden bg-[#172022] mb-2.5">
                      {coverSrc ? (
                        <img
                          src={coverSrc}
                          alt={track.title || track.name || ''}
                          className="w-full h-full object-cover"
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                          }}
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-slate-500">
                          <Music size={24} />
                        </div>
                      )}
                    </div>
                    <p className="text-xs sm:text-[13px] font-bold text-white truncate">
                      {track.title || track.name || 'بدون عنوان'}
                    </p>
                    <p className="text-[11px] text-slate-400 truncate mt-0.5">
                      {track.artist || 'مداح نامشخص'}
                    </p>
                    {isCurrent && isPlaying ? (
                      <p className="text-[10.5px] font-bold text-teal-300 mt-1">در حال پخش</p>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
};
