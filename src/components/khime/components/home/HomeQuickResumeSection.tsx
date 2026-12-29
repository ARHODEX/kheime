import React from 'react';
import { HardDrive, Heart, Music, Pause, Play, Radio, Search } from 'lucide-react';
import type { Track } from '../../../../features/khime/types';

export interface HomeQuickResumeSectionProps {
  resumeTrack: Track | null;
  isCurrentPlaying: boolean;
  resumeProgressSec?: number | null;
  resumeDurationSec?: number | null;
  offlineCount: number;
  favoritesCount: number;
  isAuthenticated: boolean;
  onResumePlay: () => void;
  onRestartResumeTrack?: () => void;
  onOpenFavorites: () => void;
  onOpenOffline: () => void;
  onOpenVerseSearch: () => void;
  onStartQuickRadio: () => void;
}

function fmtResumeLabel(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

export const HomeQuickResumeSection: React.FC<HomeQuickResumeSectionProps> = ({
  resumeTrack,
  isCurrentPlaying,
  resumeProgressSec,
  resumeDurationSec,
  offlineCount,
  favoritesCount,
  isAuthenticated,
  onResumePlay,
  onRestartResumeTrack,
  onOpenFavorites,
  onOpenOffline,
  onOpenVerseSearch,
  onStartQuickRadio,
}) => {
  const coverSrc =
    resumeTrack?.hasCover && resumeTrack?.path
      ? `/api/thumbnail?file=${encodeURIComponent(resumeTrack.path)}&size=160`
      : null;

  const hasSavedPos =
    typeof resumeProgressSec === 'number' &&
    typeof resumeDurationSec === 'number' &&
    resumeDurationSec >= 15 &&
    resumeProgressSec >= 2 &&
    resumeDurationSec - resumeProgressSec >= 8;
  const pct = hasSavedPos
    ? Math.min(99, Math.max(2, Math.round((resumeProgressSec! / resumeDurationSec!) * 100)))
    : 0;
  const remMin = hasSavedPos ? Math.max(1, Math.round((resumeDurationSec! - resumeProgressSec!) / 60)) : 0;

  return (
    <section
      aria-label="ادامه پخش و دسترسی سریع"
      className="max-w-[1200px] mx-auto w-full mb-5 sm:mb-7 space-y-3"
      dir="rtl"
    >
      {/* Compact 1-tap resume bar when a track is loaded or remembered */}
      {resumeTrack ? (
        <div className="w-full rounded-2xl border border-teal-500/25 bg-[#0f1818] hover:bg-[#132020] overflow-hidden transition-colors">
          <button
            type="button"
            onClick={onResumePlay}
            className="w-full min-h-[60px] px-3 py-2 flex items-center gap-3 text-right cursor-pointer active:scale-[0.99]"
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
              <div className="flex items-center gap-2">
                <p className="text-[11px] font-bold text-teal-300 truncate">
                  {isCurrentPlaying
                    ? 'در حال پخش'
                    : hasSavedPos
                      ? `ادامه از ${fmtResumeLabel(resumeProgressSec!)} · ${remMin.toLocaleString('fa-IR')} دقیقه مانده`
                      : 'ادامه شنیدن'}
                </p>
              </div>
              <p className="text-xs sm:text-sm font-black text-white truncate">
                {resumeTrack.title || resumeTrack.name || 'نوا'}
                <span className="text-slate-400 font-medium">
                  {' · '}
                  {resumeTrack.artist || 'مداح نامشخص'}
                </span>
              </p>
            </div>
            {hasSavedPos && onRestartResumeTrack && !isCurrentPlaying ? (
              <span
                role="button"
                tabIndex={0}
                onClick={(e) => {
                  e.stopPropagation();
                  onRestartResumeTrack();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.stopPropagation();
                    onRestartResumeTrack();
                  }
                }}
                className="text-[10.5px] font-bold text-slate-300 hover:text-white bg-white/[0.07] hover:bg-white/[0.12] px-2.5 py-1.5 rounded-lg shrink-0"
              >
                از ابتدا
              </span>
            ) : null}
            <span
              className="w-10 h-10 rounded-full bg-teal-400 text-[#051212] flex items-center justify-center shrink-0"
              aria-hidden
            >
              {isCurrentPlaying ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" className="ms-0.5" />}
            </span>
          </button>
          {hasSavedPos ? (
            <div dir="ltr" className="h-[3px] w-full bg-white/[0.07] overflow-hidden">
              <div className="h-full bg-teal-400 transition-all duration-300" style={{ width: `${pct}%` }} />
            </div>
          ) : null}
        </div>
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
