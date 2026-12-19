import React, { useEffect, useState } from 'react';
import { Wifi, WifiOff } from 'lucide-react';

export function OfflineIndicator() {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [justReconnected, setJustReconnected] = useState(false);

  useEffect(() => {
    let timer: number | null = null;
    const onOnline = () => {
      setIsOnline(true);
      setJustReconnected(true);
      timer = window.setTimeout(() => setJustReconnected(false), 2600);
    };
    const onOffline = () => {
      if (timer) window.clearTimeout(timer);
      setJustReconnected(false);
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

  if (isOnline && !justReconnected) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      dir="rtl"
      className={`fixed top-[max(0.75rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-[150] inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-semibold shadow-lg transition-opacity ${
        isOnline
          ? 'border-teal-500/35 bg-[#0f1f1d] text-teal-200'
          : 'border-amber-500/35 bg-[#1f190d] text-amber-200'
      }`}
    >
      {isOnline ? <Wifi size={14} aria-hidden="true" /> : <WifiOff size={14} aria-hidden="true" />}
      <span>{isOnline ? 'اتصال اینترنت برقرار شد' : 'حالت آفلاین — برخی محتواها از حافظه نمایش داده می‌شوند'}</span>
    </div>
  );
}
