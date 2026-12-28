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
    const onInstalled = () => {
      deferredPrompt.current = null;
      setDismissed();
      setVisible(false);
    };
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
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

  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible]);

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
        className="fixed inset-0 z-[var(--kh-z-modal)] bg-black/60 backdrop-blur-sm"
        onClick={dismiss}
        aria-hidden
      />

      {/* Sheet */}
      <div
        className="fixed bottom-0 left-0 right-0 z-[calc(var(--kh-z-modal)+1)] mx-auto max-w-lg rounded-t-3xl bg-[var(--kh-bg-elevated)] border-t border-x border-[var(--kh-border-default)] p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl"
        dir="rtl"
        role="dialog"
        aria-modal="true"
        aria-label="نصب خیمه"
      >
        {/* Close */}
        <button
          type="button"
          onClick={dismiss}
          className="absolute top-3 left-3 flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-[var(--kh-text-secondary)] hover:text-[var(--kh-text-primary)] hover:bg-[var(--kh-bg-hover)] transition-colors"
          aria-label="بستن"
        >
          <X size={18} />
        </button>

        {/* Logo + title */}
        <div className="flex flex-col items-center text-center gap-3 mb-6 pt-2">
          <img src="/pwa-192.png" alt="خیمه" width={48} height={48} decoding="async" className="w-12 h-12 rounded-2xl ring-1 ring-[var(--kh-border-default)]" />
          <div>
            <h2 className="text-lg font-black text-[var(--kh-text-primary)]">نصب خیمه</h2>
            <p className="text-sm text-[var(--kh-text-secondary)] mt-1">دسترسی سریع‌تر و پخش روان‌تر بدون مرورگر</p>
          </div>
        </div>

        {ios ? (
          <div className="space-y-3 text-sm text-[var(--kh-text-secondary)] bg-[var(--kh-bg-surface)] rounded-2xl p-4 border border-[var(--kh-border-subtle)]">
            <p className="font-bold text-[var(--kh-text-primary)] mb-2">نحوه نصب روی آیفون و آیپد:</p>
            <div className="flex items-center gap-3">
              <span className="shrink-0 w-6 h-6 rounded-full bg-[var(--kh-accent-soft)] text-[var(--kh-accent)] text-xs font-black flex items-center justify-center kh-num">۱</span>
              <span>دکمه <Share size={14} className="inline mb-0.5" aria-hidden /> Share را در پایین مرورگر بزنید</span>
            </div>
            <div className="flex items-center gap-3">
              <span className="shrink-0 w-6 h-6 rounded-full bg-[var(--kh-accent-soft)] text-[var(--kh-accent)] text-xs font-black flex items-center justify-center kh-num">۲</span>
              <span>گزینه <strong className="text-[var(--kh-text-primary)]">«Add to Home Screen»</strong> را انتخاب کنید</span>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void install()}
            className="w-full min-h-[48px] py-3 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] font-black text-base transition-colors flex items-center justify-center gap-2"
          >
            <Download size={20} aria-hidden />
            نصب خیمه
          </button>
        )}

        <button
          type="button"
          onClick={dismiss}
          className="w-full min-h-[44px] mt-3 py-2.5 rounded-xl text-[var(--kh-text-secondary)] text-sm font-bold hover:text-[var(--kh-text-primary)] hover:bg-[var(--kh-bg-surface)] transition-colors"
        >
          بعداً
        </button>
      </div>
    </>
  );
}
