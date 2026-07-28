import React, { useEffect, useRef, useState } from 'react';
import { X, Share, Download } from 'lucide-react';

const DISMISS_KEY = 'khime_pwa_dismiss';
const DISMISS_TTL = 7 * 24 * 60 * 60 * 1000; // 7 days
const SHOW_DELAY = 30_000; // 30 seconds

function isDismissed(): boolean {
  try {
    const raw = localStorage.getItem(DISMISS_KEY);
    if (!raw) return false;
    return Date.now() - Number(raw) < DISMISS_TTL;
  } catch {
    return false;
  }
}

function setDismissed() {
  try {
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
  } catch {}
}

function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    // @ts-ignore — iOS Safari
    !!window.navigator.standalone
  );
}

function isIOS(): boolean {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) && !isStandalone();
}

export function PwaInstallSheet() {
  const [visible, setVisible] = useState(false);
  const [ios] = useState(isIOS);
  const deferredPrompt = useRef<Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> } | null>(null);

  useEffect(() => {
    // Capture Chrome/Android install prompt
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      deferredPrompt.current = e as typeof deferredPrompt.current;
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  useEffect(() => {
    if (isStandalone() || isDismissed()) return;
    // Only show on iOS (always has no prompt event) or Android (when prompt was captured)
    const timer = window.setTimeout(() => {
      if (isIOS() || deferredPrompt.current) {
        setVisible(true);
      }
    }, SHOW_DELAY);
    return () => clearTimeout(timer);
  }, []);

  const dismiss = () => {
    setDismissed();
    setVisible(false);
  };

  const install = async () => {
    if (!deferredPrompt.current) return;
    await deferredPrompt.current.prompt();
    const { outcome } = await deferredPrompt.current.userChoice;
    if (outcome === 'accepted') deferredPrompt.current = null;
    dismiss();
  };

  if (!visible) return null;

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-[9998] bg-black/50 backdrop-blur-sm"
        onClick={dismiss}
        aria-hidden
      />

      {/* Sheet */}
      <div
        className="fixed bottom-0 left-0 right-0 z-[9999] rounded-t-3xl bg-[#0f1729] border-t border-white/10 p-6 pb-10 shadow-2xl animate-in slide-in-from-bottom duration-300"
        dir="rtl"
        role="dialog"
        aria-modal="true"
        aria-label="نصب برنامه خیمه"
      >
        {/* Close */}
        <button
          type="button"
          onClick={dismiss}
          className="absolute top-4 left-4 p-2 rounded-full text-slate-400 hover:text-white hover:bg-white/10"
          aria-label="بستن"
        >
          <X size={18} />
        </button>

        {/* Logo + title */}
        <div className="flex flex-col items-center text-center gap-3 mb-6">
          <img src="/khime.png" alt="خیمه" className="w-12 h-12 rounded-2xl" />
          <div>
            <h2 className="text-lg font-black text-white">خیمه رو نصب کن</h2>
            <p className="text-sm text-slate-400 mt-1">دسترسی سریع‌تر، بدون مرورگر</p>
          </div>
        </div>

        {ios ? (
          <div className="space-y-3 text-sm text-slate-300 bg-white/5 rounded-2xl p-4 border border-white/10">
            <p className="font-bold text-white mb-2">نحوه نصب روی iPhone:</p>
            <div className="flex items-center gap-3">
              <span className="shrink-0 w-6 h-6 rounded-full bg-teal-500/20 text-teal-300 text-xs font-black flex items-center justify-center">۱</span>
              <span>دکمه <Share size={14} className="inline mb-0.5" /> Share را در پایین مرورگر بزنید</span>
            </div>
            <div className="flex items-center gap-3">
              <span className="shrink-0 w-6 h-6 rounded-full bg-teal-500/20 text-teal-300 text-xs font-black flex items-center justify-center">۲</span>
              <span>گزینه <strong>«Add to Home Screen»</strong> را انتخاب کنید</span>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void install()}
            className="w-full py-3.5 rounded-2xl bg-gradient-to-l from-teal-600 to-cyan-600 text-white font-black text-base shadow-lg shadow-teal-600/25 flex items-center justify-center gap-2"
          >
            <Download size={20} />
            نصب برنامه
          </button>
        )}

        <button
          type="button"
          onClick={dismiss}
          className="w-full mt-3 py-2.5 rounded-2xl text-slate-400 text-sm font-bold hover:text-white"
        >
          بعداً
        </button>
      </div>
    </>
  );
}
