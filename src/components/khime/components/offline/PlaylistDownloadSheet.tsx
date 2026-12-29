import React from 'react';
import { HardDrive, X } from 'lucide-react';
import type { OfflineAudioQuality } from '../../../../lib/offlineLibraryClient';

export interface PlaylistDownloadSheetProps {
  open: boolean;
  playlistName: string;
  trackCount: number;
  downloading: boolean;
  progress: { done: number; total: number; succeeded: number; failed: number; currentTitle: string } | null;
  onClose: () => void;
  onStart: (quality: OfflineAudioQuality) => void;
  onCancel: () => void;
}

export const PlaylistDownloadSheet: React.FC<PlaylistDownloadSheetProps> = ({
  open,
  playlistName,
  trackCount,
  downloading,
  progress,
  onClose,
  onStart,
  onCancel,
}) => {
  if (!open) return null;

  const pct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.done / progress.total) * 100))
      : 0;

  return (
    <div
      className="fixed inset-0 z-[130] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      onClick={() => {
        if (!downloading) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="دانلود آفلاین پلی‌لیست"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-white/10 bg-[#121717] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-white shadow-2xl space-y-4"
      >
        <div className="mx-auto h-1 w-10 rounded-full bg-white/15 sm:hidden" aria-hidden />

        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-black text-white truncate">دانلود آفلاین پلی‌لیست</h2>
            <p className="text-xs text-slate-400 mt-0.5 truncate tabular-nums">
              {playlistName} · {trackCount.toLocaleString('fa-IR')} نوا
            </p>
          </div>
          {!downloading ? (
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] min-w-[40px] rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-slate-300 cursor-pointer shrink-0"
              aria-label="بستن"
            >
              <X size={18} />
            </button>
          ) : null}
        </div>

        {downloading && progress ? (
          <div className="space-y-3 py-2">
            <div className="flex items-center justify-between text-xs text-slate-300 tabular-nums">
              <span>
                در حال ذخیره {progress.done.toLocaleString('fa-IR')} از {progress.total.toLocaleString('fa-IR')}
              </span>
              <span className="font-bold text-teal-300">{pct.toLocaleString('fa-IR')}%</span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full rounded-full bg-teal-400 transition-all duration-200"
                style={{ width: `${Math.max(4, pct)}%` }}
              />
            </div>
            {progress.currentTitle ? (
              <p className="text-xs text-slate-400 truncate">{progress.currentTitle}</p>
            ) : null}
            <button
              type="button"
              onClick={onCancel}
              className="w-full min-h-[44px] rounded-xl border border-white/15 bg-white/[0.06] hover:bg-white/[0.12] text-xs font-bold text-white cursor-pointer"
            >
              توقف دانلود
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => onStart('low')}
              className="w-full min-h-[60px] rounded-2xl border border-teal-500/35 bg-teal-500/12 hover:bg-teal-500/20 px-4 py-3 text-right transition-colors cursor-pointer flex items-center justify-between gap-3"
            >
              <div>
                <p className="text-sm font-black text-white">کیفیت کم‌حجم (۶۴kbps)</p>
                <p className="text-[11px] text-teal-200/80 mt-0.5">پیشنهادی · مصرف اینترنت و حافظه بسیار کمتر</p>
              </div>
              <HardDrive size={18} className="text-teal-300 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => onStart('original')}
              className="w-full min-h-[60px] rounded-2xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.09] px-4 py-3 text-right transition-colors cursor-pointer flex items-center justify-between gap-3"
            >
              <div>
                <p className="text-sm font-black text-white">کیفیت اصلی</p>
                <p className="text-[11px] text-slate-400 mt-0.5">بالاترین وضوح صدا با حجم فایل اصلی</p>
              </div>
              <HardDrive size={18} className="text-slate-400 shrink-0" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
