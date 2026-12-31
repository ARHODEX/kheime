import React from 'react';
import { Play, Shuffle, UserPlus } from 'lucide-react';
import type { Track } from '../../../../features/khime/types';

type Props = {
  featuredTracks: Track[];
  onPlayInstant: () => void;
  onPlayShuffle: () => void;
  onOpenAuth: () => void;
};

export const GuestInstantListenHero: React.FC<Props> = ({
  featuredTracks,
  onPlayInstant,
  onPlayShuffle,
  onOpenAuth,
}) => {
  if (!featuredTracks.length) return null;

  const first = featuredTracks[0];
  const coverUrl = first?.path
    ? `/api/thumbnail?file=${encodeURIComponent(first.path)}&size=480`
    : null;
  const firstTitle = (first?.title || first?.name || 'برترین نواهای خیمه').trim();
  const firstArtist = (first?.artist || 'گلچین منتخب خیمه').trim();

  return (
    <section
      aria-label="شروع سریع پخش"
      dir="rtl"
      className="max-w-[1200px] mx-auto w-full mb-7 rounded-2xl border border-teal-400/20 bg-gradient-to-l from-[#102020] via-[#101616] to-[#121616] p-4 sm:p-6 shadow-[0_18px_48px_rgba(0,0,0,0.42)]"
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 sm:gap-6">
        <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
          <button
            type="button"
            onClick={onPlayInstant}
            aria-label={`پخش فوری ${firstTitle}`}
            className="group relative w-16 h-16 sm:w-20 sm:h-20 rounded-xl overflow-hidden bg-[#1a2222] border border-white/10 shrink-0 cursor-pointer shadow-lg"
          >
            {coverUrl ? (
              <img
                src={coverUrl}
                alt={firstTitle}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : null}
            <span className="absolute inset-0 bg-black/40 group-hover:bg-black/25 transition-colors flex items-center justify-center">
              <span className="w-9 h-9 rounded-full bg-teal-400 text-[#051412] flex items-center justify-center shadow-md group-hover:scale-105 transition-transform">
                <Play size={17} fill="currentColor" className="mr-0.5" />
              </span>
            </span>
          </button>

          <div className="min-w-0 space-y-1">
            <div className="text-[11px] font-bold text-teal-300 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>پخش آنلاین فوری</span>
              <span aria-hidden="true" className="text-white/25">·</span>
              <span className="text-slate-300 font-medium">بدون نیاز به ثبت‌نام</span>
            </div>
            <h2 className="text-base sm:text-xl font-black text-white leading-snug truncate [text-wrap:balance]">
              همین الان گوش دادن را شروع کنید
            </h2>
            <p className="text-xs sm:text-[13px] text-slate-300 truncate">
              شروع با «{firstTitle}» <span aria-hidden="true" className="text-white/30 mx-1">·</span> {firstArtist}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onPlayInstant}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-teal-400 hover:bg-teal-300 active:scale-[0.98] text-[#051412] text-xs sm:text-sm font-black transition-all cursor-pointer whitespace-nowrap shadow-lg shadow-teal-950/40"
          >
            <Play size={16} fill="currentColor" />
            <span>پخش فوری</span>
          </button>

          <button
            type="button"
            onClick={onPlayShuffle}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl border border-white/15 bg-white/[0.06] hover:bg-white/[0.12] text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
          >
            <Shuffle size={15} className="text-teal-300" />
            <span>پخش تصادفی</span>
          </button>

          <button
            type="button"
            onClick={onOpenAuth}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 text-xs font-bold text-slate-300 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <UserPlus size={15} />
            <span>ورود یا عضویت</span>
          </button>
        </div>
      </div>
    </section>
  );
};
