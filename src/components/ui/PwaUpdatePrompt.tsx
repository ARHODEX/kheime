import React, { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';

const RELOAD_GUARD_KEY = 'khime.pwa.reloadGuard';
const CHECK_INTERVAL_MS = 30 * 60 * 1000; // 30 min

function isAudioCurrentlyPlaying(): boolean {
  if (typeof document === 'undefined') return false;
  const media = document.querySelectorAll('audio, video');
  for (let i = 0; i < media.length; i += 1) {
    const el = media[i] as HTMLMediaElement;
    if (!el.paused && !el.ended && el.currentTime > 0) return true;
  }
  return false;
}

export function PwaUpdatePrompt() {
  const [audioActive, setAudioActive] = useState(false);
  const [updating, setUpdating] = useState(false);

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      let lastCheck = Date.now();
      const onVisibility = () => {
        if (document.visibilityState !== 'visible') return;
        const now = Date.now();
        if (now - lastCheck < CHECK_INTERVAL_MS) return;
        lastCheck = now;
        void registration.update().catch(() => undefined);
      };
      document.addEventListener('visibilitychange', onVisibility);
    },
    onRegisterError(err) {
      if (import.meta.env.DEV) {
        console.warn('[PWA] Service Worker registration failed', err);
      }
    },
  });

  useEffect(() => {
    if (!needRefresh) return;
    setAudioActive(isAudioCurrentlyPlaying());
    const id = window.setInterval(() => {
      setAudioActive(isAudioCurrentlyPlaying());
    }, 2500);
    return () => window.clearInterval(id);
  }, [needRefresh]);

  useEffect(() => {
    if (!needRefresh) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNeedRefresh(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [needRefresh, setNeedRefresh]);

  const handleApplyUpdate = async () => {
    // Prevent reload loops if a browser repeatedly reports the same waiting worker
    try {
      const last = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) || 0);
      if (Date.now() - last < 15_000) {
        setNeedRefresh(false);
        return;
      }
      sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
    } catch {
      /* ignore restricted sessionStorage */
    }
    setUpdating(true);
    try {
      await updateServiceWorker(true);
    } catch {
      setUpdating(false);
    }
  };

  if (!needRefresh) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      dir="rtl"
      className="fixed bottom-[max(5rem,calc(env(safe-area-inset-bottom)+4.5rem))] md:bottom-6 left-4 right-4 md:left-auto md:right-6 z-[var(--kh-z-toast)] mx-auto md:mx-0 max-w-sm rounded-2xl border border-[var(--kh-border-accent)] bg-[var(--kh-bg-elevated)]/95 p-4 shadow-2xl backdrop-blur-md"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--kh-accent-soft)] text-[var(--kh-accent)]">
          <RefreshCw size={18} className={updating ? 'animate-spin' : ''} aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-[var(--kh-text-primary)]">
            نسخه جدید خیمه آماده است
          </p>
          <p className="mt-1 text-xs leading-5 text-[var(--kh-text-secondary)]">
            {audioActive
              ? 'پخش فعلی قطع نمی‌شود. هر زمان مایل بودید برای اعمال تغییرات به‌روزرسانی کنید.'
              : 'برای دریافت بهبودهای سرعت، پایداری و قابلیت‌های جدید بارگذاری مجدد کنید.'}
          </p>
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleApplyUpdate()}
              disabled={updating}
              className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-[var(--kh-accent)] px-4 py-1.5 text-xs font-black text-[var(--kh-accent-ink)] transition-colors hover:bg-[var(--kh-accent-hover)] disabled:opacity-60"
            >
              <span>{updating ? 'در حال به‌روزرسانی...' : 'به‌روزرسانی'}</span>
            </button>
            <button
              type="button"
              onClick={() => setNeedRefresh(false)}
              className="inline-flex min-h-[38px] items-center justify-center rounded-xl border border-[var(--kh-border-default)] px-3.5 py-1.5 text-xs font-bold text-[var(--kh-text-secondary)] transition-colors hover:bg-[var(--kh-bg-hover)] hover:text-[var(--kh-text-primary)]"
            >
              بعداً
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setNeedRefresh(false)}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--kh-text-muted)] transition-colors hover:bg-[var(--kh-bg-hover)] hover:text-[var(--kh-text-primary)]"
          aria-label="بستن اعلان به‌روزرسانی"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
