import React from 'react';
import { Loader2, Smartphone } from 'lucide-react';

type Props = {
  open: boolean;
  mode: 'blocked' | 'revoked' | 'claiming';
  otherDeviceLabel?: string;
  onTakeOver?: () => void;
  onDismiss?: () => void;
};

export function PlaybackDeviceGateModal({
  open,
  mode,
  otherDeviceLabel = 'دستگاه دیگر',
  onTakeOver,
  onDismiss,
}: Props) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[190] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
      dir="rtl"
      onClick={mode === 'claiming' ? undefined : onDismiss}
    >
      <div
        className="w-full max-w-sm bg-[#1e1e1e] border border-white/10 rounded-2xl p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 mb-3">
          <div className="w-11 h-11 rounded-xl bg-teal-500/15 flex items-center justify-center">
            {mode === 'claiming' ? (
              <Loader2 size={22} className="text-teal-400 animate-spin" />
            ) : (
              <Smartphone size={22} className="text-teal-400" />
            )}
          </div>
          <div>
            <h3 className="text-base font-black text-white">
              {mode === 'revoked' ? 'پخش روی دستگاه دیگر' : mode === 'claiming' ? 'در حال انتقال پخش…' : 'پخش فعال است'}
            </h3>
            <p className="text-xs text-gray-400 mt-0.5 leading-relaxed">
              {mode === 'revoked'
                ? `هم‌اکنون روی «${otherDeviceLabel}» در حال پخش است. این دستگاه متوقف شد.`
                : mode === 'claiming'
                  ? 'لطفاً چند لحظه صبر کنید…'
                  : `روی «${otherDeviceLabel}» در حال پخش است. برای ادامه اینجا، پخش را به این دستگاه منتقل کنید.`}
            </p>
          </div>
        </div>
        {mode === 'blocked' && onTakeOver ? (
          <div className="flex gap-2 mt-4">
            <button
              type="button"
              onClick={onDismiss}
              className="flex-1 py-2.5 rounded-xl bg-white/5 text-gray-300 text-sm font-bold"
            >
              انصراف
            </button>
            <button
              type="button"
              onClick={onTakeOver}
              className="flex-1 py-2.5 rounded-xl bg-teal-600 text-white text-sm font-black"
            >
              پخش اینجا
            </button>
          </div>
        ) : mode === 'revoked' ? (
          <button
            type="button"
            onClick={onDismiss}
            className="w-full mt-4 py-2.5 rounded-xl bg-white/10 text-white text-sm font-bold"
          >
            متوجه شدم
          </button>
        ) : null}
      </div>
    </div>
  );
}
