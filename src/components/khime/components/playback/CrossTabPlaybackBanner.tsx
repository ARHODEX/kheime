import React from 'react';
import { ArrowRightLeft, Radio, X } from 'lucide-react';
import type { CrossTabPlaybackSnapshot } from '../../../../lib/tabPlaybackSync';

type Props = {
  snapshot: CrossTabPlaybackSnapshot;
  onTransfer: () => void;
  onDismiss: () => void;
};

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function CrossTabPlaybackBanner({ snapshot, onTransfer, onDismiss }: Props) {
  const title = (snapshot.track.title || snapshot.track.name || 'نوای در حال پخش').trim();
  const artist = (snapshot.track.artist || '').trim();

  return (
    <div
      dir="rtl"
      role="status"
      aria-live="polite"
      className="mx-auto w-full max-w-4xl px-2.5 sm:px-4 mb-2 animate-in fade-in slide-in-from-bottom-2 duration-200"
    >
      <div className="flex items-center justify-between gap-2.5 rounded-2xl border border-teal-500/35 bg-[#0f1c1b]/95 backdrop-blur-md px-3 py-2 shadow-lg shadow-black/40">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <span className="w-8 h-8 rounded-xl bg-teal-500/15 border border-teal-400/25 flex items-center justify-center text-teal-300 shrink-0">
            <Radio size={15} className="animate-pulse" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-bold text-teal-300 leading-tight truncate">
              در حال پخش در تب دیگر
            </p>
            <p className="text-xs font-semibold text-white truncate leading-snug">
              {title}
              {artist ? <span className="text-slate-400 font-normal"> · {artist}</span> : null}
              {snapshot.currentTime > 0 ? (
                <span className="text-slate-400 font-normal tabular-nums mr-1.5" dir="ltr">
                  ({formatClock(snapshot.currentTime)})
                </span>
              ) : null}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onTransfer}
            className="inline-flex items-center gap-1.5 h-10 px-3 sm:px-3.5 rounded-xl bg-teal-500 hover:bg-teal-400 active:scale-[0.98] text-[#041413] text-xs font-black transition cursor-pointer"
          >
            <ArrowRightLeft size={14} />
            <span className="hidden sm:inline">انتقال پخش به این تب</span>
            <span className="sm:hidden">انتقال</span>
          </button>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="بستن اعلان"
            className="w-10 h-10 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white flex items-center justify-center transition cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}
