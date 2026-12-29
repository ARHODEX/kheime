import React from 'react';
import { HardDrive, Heart, Music, Pause, Play, Radio, Search } from 'lucide-react';
import type { Track } from '../../../../features/khime/types';

export interface HomeQuickResumeSectionProps {
  resumeTrack: Track | null;
  isCurrentPlaying: boolean;
  offlineCount: number;
  favoritesCount: number;
  isAuthenticated: boolean;
  onResumePlay: () => void;
  onOpenFavorites: () => void;
  onOpenOffline: () => void;
  onOpenVerseSearch: () => void;
  onStartQuickRadio: () => void;
}

export const HomeQuickResumeSection: React.FC<HomeQuickResumeSectionProps> = ({
  resumeTrack,
  isCurrentPlaying,
  offlineCount,
  favoritesCount,
  isAuthenticated,
  onResumePlay,
  onOpenFavorites,
  onOpenOffline,
  onOpenVerseSearch,
  onStartQuickRadio,
}) => {
  const coverSrc =
    resumeTrack?.hasCover && resumeTrack?.path
      ? `/api/thumbnail?file=${encodeURIComponent(resumeTrack.path)}&size=160`
      : null;

  return (
    <section
      aria-label="ادامه پخش و دسترسی سریع"
      className="max-w-[1200px] mx-auto w-full mb-5 sm:mb-7 space-y-3"
      dir="rtl"
    >
      {/* Compact 1-tap resume bar when a track is loaded or remembered */}
      {resumeTrack ? (
        <button
          type="button"
          onClick={onResumePlay}
          className="w-full min-h-[60px] rounded-2xl border border-teal-500/25 bg-[#0f1818] hover:bg-[#132020] px-3 py-2 flex items-center gap-3 text-right transition-colors cursor-pointer active:scale-[0.99]"
        >
          <div className="w-11 h-11 rounded-xl bg-[#1b2424] overflow-hidden shrink-0 flex items-center justify-center">
            {coverSrc ? (
              <img
                src={coverSrc}
                alt={resumeTrack.title || resumeTrack.name || ''}
                className="w-full h-full object-cover"
                loading="eager"
                referrerPolicy="no-referrer"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
            ) : (
              <Music size={18} className="text-slate-400" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-bold text-teal-300">
              {isCurrentPlaying ? 'در حال پخش' : 'ادامه شنیدن'}
            </p>
            <p className="text-xs sm:text-sm font-black text-white truncate">
              {resumeTrack.title || resumeTrack.name || 'نوا'}
              <span className="text-slate-400 font-medium">
                {' · '}
                {resumeTrack.artist || 'مداح نامشخص'}
              </span>
            </p>
          </div>
          <span
            className="w-10 h-10 rounded-full bg-teal-400 text-[#051212] flex items-center justify-center shrink-0"
            aria-hidden
          >
            {isCurrentPlaying ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" className="ms-0.5" />}
          </span>
        </button>
      ) : null}

      {/* Compact thumb-friendly 2x2 mobile / 4-col desktop shortcut grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 sm:gap-3">
        <button
          type="button"
          onClick={onStartQuickRadio}
          className="min-h-[48px] rounded-xl border border-white/[0.08] bg-[#131919] hover:bg-[#1a2222] px-3 py-2 flex items-center gap-2.5 text-right transition-colors cursor-pointer active:scale-[0.98]"
        >
          <Radio size={17} className="text-teal-400 shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-bold text-white truncate whitespace-nowrap">رادیو مشابه</p>
            <p className="text-[10px] text-slate-400 truncate">پخش بی‌پایان</p>
          </div>
        </button>

        <button
          type="button"
          onClick={onOpenOffline}
          className="min-h-[48px] rounded-xl border border-white/[0.08] bg-[#131919] hover:bg-[#1a2222] px-3 py-2 flex items-center gap-2.5 text-right transition-colors cursor-pointer active:scale-[0.98]"
        >
          <HardDrive size={17} className="text-cyan-400 shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-bold text-white truncate whitespace-nowrap">کتابخانه آفلاین</p>
            <p className="text-[10px] text-slate-400 truncate tabular-nums">
              {offlineCount > 0 ? `${offlineCount.toLocaleString('fa-IR')} نوا ذخیره` : 'پخش بدون نت'}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={onOpenVerseSearch}
          className="min-h-[48px] rounded-xl border border-white/[0.08] bg-[#131919] hover:bg-[#1a2222] px-3 py-2 flex items-center gap-2.5 text-right transition-colors cursor-pointer active:scale-[0.98]"
        >
          <Search size={17} className="text-amber-300 shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-bold text-white truncate whitespace-nowrap">جستجوی مصرع</p>
            <p className="text-[10px] text-slate-400 truncate">یافتن با شعر</p>
          </div>
        </button>

        <button
          type="button"
          onClick={onOpenFavorites}
          className="min-h-[48px] rounded-xl border border-white/[0.08] bg-[#131919] hover:bg-[#1a2222] px-3 py-2 flex items-center gap-2.5 text-right transition-colors cursor-pointer active:scale-[0.98]"
        >
          <Heart size={17} className="text-rose-400 shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-bold text-white truncate whitespace-nowrap">پسندیده‌ها</p>
            <p className="text-[10px] text-slate-400 truncate tabular-nums">
              {isAuthenticated && favoritesCount > 0
                ? `${favoritesCount.toLocaleString('fa-IR')} نوا`
                : 'گلچین شخصی'}
            </p>
          </div>
        </button>
      </div>
    </section>
  );
};
