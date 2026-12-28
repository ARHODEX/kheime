import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { HeartHandshake, X } from 'lucide-react';

type Props = {
  visible: boolean;
  hasActivePlayer: boolean;
  onJoin: () => void;
  onDismiss: () => void;
};

/**
 * Non-blocking, dismissible conversion prompt shown only after a guest
 * actively listens (never on page load, never interrupts playback).
 */
export const GuestSignupNudgeBanner: React.FC<Props> = ({
  visible,
  hasActivePlayer,
  onJoin,
  onDismiss,
}) => {
  return (
    <AnimatePresence>
      {visible ? (
        <motion.aside
          key="guest-signup-nudge"
          dir="rtl"
          role="region"
          aria-label="دعوت به عضویت"
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 16 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          className={`fixed inset-x-3 md:inset-x-auto md:left-6 md:max-w-md z-[62] rounded-2xl border border-teal-400/30 bg-[#101818]/96 backdrop-blur-xl px-4 py-3 shadow-[0_18px_50px_rgba(0,0,0,0.62)] ${
            hasActivePlayer
              ? 'bottom-[calc(8.6rem+env(safe-area-inset-bottom,0px))] md:bottom-[6.75rem]'
              : 'bottom-[calc(4.9rem+env(safe-area-inset-bottom,0px))] md:bottom-6'
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-9 h-9 rounded-xl bg-teal-500/15 border border-teal-400/25 text-teal-300 flex items-center justify-center shrink-0">
                <HeartHandshake size={18} />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-black text-white leading-snug">
                  علاقه‌مندی‌ها و ادامه پخش را ذخیره کنید
                </p>
                <p className="text-[11px] text-slate-300 truncate mt-0.5">
                  با عضویت رایگان، لیست پخش بسازید و روی موبایل ادامه دهید
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onJoin}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-teal-400 hover:bg-teal-300 active:scale-[0.98] text-[#051412] text-xs font-black transition-all cursor-pointer whitespace-nowrap"
              >
                عضویت سریع
              </button>
              <button
                type="button"
                onClick={onDismiss}
                aria-label="بستن پیشنهاد عضویت"
                className="min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
          </div>
        </motion.aside>
      ) : null}
    </AnimatePresence>
  );
};
