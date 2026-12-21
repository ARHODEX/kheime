import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Wifi, WifiOff } from 'lucide-react';

export function OfflineIndicator() {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [justReconnected, setJustReconnected] = useState(false);
  const [checking, setChecking] = useState(false);
  const [serverUnreachable, setServerUnreachable] = useState(false);

  const checkConnection = useCallback(async () => {
    setChecking(true);
    try {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 4000);
      const res = await fetch('/api/system/loading', {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      window.clearTimeout(timeout);
      if (res.ok) {
        setServerUnreachable(false);
        setIsOnline(true);
        setJustReconnected(true);
        window.setTimeout(() => setJustReconnected(false), 2600);
      } else {
        setServerUnreachable(true);
      }
    } catch {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOnline(false);
        setServerUnreachable(false);
      } else {
        setServerUnreachable(true);
      }
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    let timer: number | null = null;
    const onOnline = () => {
      setIsOnline(true);
      setServerUnreachable(false);
      setJustReconnected(true);
      timer = window.setTimeout(() => setJustReconnected(false), 2600);
    };
    const onOffline = () => {
      if (timer) window.clearTimeout(timer);
      setJustReconnected(false);
      setServerUnreachable(false);
      setIsOnline(false);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      if (timer) window.clearTimeout(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  if (isOnline && !justReconnected && !serverUnreachable) return null;

  const showReconnected = isOnline && !serverUnreachable && justReconnected;

  return (
    <div
      role="status"
      aria-live="polite"
      dir="rtl"
      className={`fixed top-[max(0.75rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-[150] flex max-w-[calc(100vw-1.5rem)] items-center gap-2.5 rounded-xl border px-3.5 py-2 text-xs font-semibold shadow-xl backdrop-blur-md transition-opacity ${
        showReconnected
          ? 'border-teal-500/40 bg-[#0d1f1d]/95 text-teal-100'
          : 'border-amber-500/40 bg-[#1d170b]/95 text-amber-100'
      }`}
    >
      {showReconnected ? (
        <Wifi size={14} className="shrink-0 text-teal-300" aria-hidden="true" />
      ) : (
        <WifiOff size={14} className="shrink-0 text-amber-300" aria-hidden="true" />
      )}
      <span className="truncate">
        {showReconnected
          ? 'اتصال اینترنت برقرار شد'
          : serverUnreachable
            ? 'ارتباط با سرور موقتاً برقرار نشد'
            : 'حالت آفلاین — محتوای ذخیره‌شده در دسترس است'}
      </span>
      {!showReconnected && (
        <button
          type="button"
          onClick={() => void checkConnection()}
          disabled={checking}
          className="inline-flex min-h-[28px] shrink-0 items-center gap-1 rounded-lg border border-amber-400/35 bg-amber-400/10 px-2.5 py-1 text-[11px] font-bold text-amber-100 transition-colors hover:bg-amber-400/20 disabled:opacity-60"
          aria-label="تلاش مجدد برای اتصال"
        >
          <RefreshCw size={12} className={checking ? 'animate-spin' : ''} aria-hidden="true" />
          <span>تلاش مجدد</span>
        </button>
      )}
    </div>
  );
}
