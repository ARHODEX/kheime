import React, { useEffect, useState } from 'react';
import {
  Download,
  ExternalLink,
  PlusSquare,
  Share,
  Smartphone,
  Store,
  X,
} from 'lucide-react';

export interface AppDownloadLinksPublic {
  androidDirectUrl: string | null;
  cafeBazaarUrl: string | null;
  myketUrl: string | null;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function detectClientOs(): 'android' | 'ios' | 'other' {
  if (typeof navigator === 'undefined') return 'other';
  const ua = navigator.userAgent || '';
  if (/android/i.test(ua)) return 'android';
  if (
    /iphone|ipad|ipod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  ) {
    return 'ios';
  }
  return 'other';
}

export function usePwaInstallPrompt() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);

  useEffect(() => {
    const checkStandalone = () => {
      const standalone =
        window.matchMedia?.('(display-mode: standalone)').matches ||
        (navigator as unknown as { standalone?: boolean }).standalone === true;
      setIsInstalled(Boolean(standalone));
    };
    checkStandalone();

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const triggerInstall = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') setIsInstalled(true);
    setDeferredPrompt(null);
    return outcome === 'accepted';
  };

  return { canPromptInstall: Boolean(deferredPrompt), isInstalled, triggerInstall };
}

export interface OpenAppSheetProps {
  open: boolean;
  onClose: () => void;
  appDownloads: AppDownloadLinksPublic;
  canPromptInstall: boolean;
  onTriggerPwaInstall: () => Promise<boolean>;
}

export const OpenAppSheet: React.FC<OpenAppSheetProps> = ({
  open,
  onClose,
  appDownloads,
  canPromptInstall,
  onTriggerPwaInstall,
}) => {
  const [os, setOs] = useState<'android' | 'ios' | 'other'>('other');

  useEffect(() => {
    if (open) setOs(detectClientOs());
  }, [open]);

  if (!open) return null;

  const androidOptions = [
    {
      id: 'direct',
      label: 'دانلود مستقیم (APK)',
      sub: 'دریافت مستقیم نسخه اندروید از خیمه',
      url: appDownloads.androidDirectUrl,
      icon: Download,
      accent: 'border-teal-400/35 bg-teal-500/15 text-teal-200 hover:bg-teal-500/25',
    },
    {
      id: 'bazaar',
      label: 'دریافت از کافه‌بازار',
      sub: 'نصب و به‌روزرسانی خودکار از بازار',
      url: appDownloads.cafeBazaarUrl,
      icon: Store,
      accent: 'border-emerald-400/25 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20',
    },
    {
      id: 'myket',
      label: 'دریافت از مایکت',
      sub: 'نصب و به‌روزرسانی خودکار از مایکت',
      url: appDownloads.myketUrl,
      icon: Smartphone,
      accent: 'border-sky-400/25 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20',
    },
  ];

  const hasAnyAndroidLink = androidOptions.some((o) => Boolean(o.url));

  return (
    <div
      className="fixed inset-0 z-[130] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="open-app-sheet-title"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-white/10 bg-[#121717] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-white shadow-2xl"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src="/logo.png"
              alt="خیمه"
              className="h-10 w-10 rounded-xl border border-white/10 object-cover"
            />
            <div>
              <h2 id="open-app-sheet-title" className="text-base font-black text-white">
                {os === 'ios' ? 'افزودن خیمه به صفحه اصلی' : 'دریافت اپلیکیشن خیمه'}
              </h2>
              <p className="text-xs text-slate-400">
                {os === 'ios'
                  ? 'تجربه سریع و تمام‌صفحه روی آیفون و آیپد'
                  : 'نسخه اندروید با پخش پس‌زمینه و سرعت بیشتر'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {os === 'ios' ? (
          <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4">
            <p className="text-xs font-bold text-teal-300">
              مراحل نصب وب‌اپلیکیشن (PWA) در سافاری:
            </p>
            <ol className="space-y-2.5 text-sm text-slate-200 leading-relaxed">
              <li className="flex items-center gap-2.5">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal-500/20 text-xs font-black text-teal-300 tabular-nums">
                  ۱
                </span>
                <span>
                  روی دکمه <strong className="text-white">Share</strong>{' '}
                  <Share size={14} className="inline-block text-teal-300 align-text-bottom" /> در
                  نوار پایین سافاری بزنید.
                </span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal-500/20 text-xs font-black text-teal-300 tabular-nums">
                  ۲
                </span>
                <span>
                  گزینه <strong className="text-white">Add to Home Screen</strong>{' '}
                  <PlusSquare size={14} className="inline-block text-teal-300 align-text-bottom" />{' '}
                  را انتخاب کنید.
                </span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal-500/20 text-xs font-black text-teal-300 tabular-nums">
                  ۳
                </span>
                <span>
                  در گوشه بالا روی <strong className="text-white">Add</strong> بزنید تا خیمه به
                  صفحه اصلی اضافه شود.
                </span>
              </li>
            </ol>
          </div>
        ) : (
          <div className="space-y-2.5">
            {androidOptions.map((opt) => {
              const Icon = opt.icon;
              if (!opt.url) return null;
              return (
                <a
                  key={opt.id}
                  href={opt.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`flex min-h-[56px] w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3 transition-colors ${opt.accent}`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Icon size={20} className="shrink-0" aria-hidden />
                    <div className="min-w-0">
                      <div className="text-sm font-black text-white truncate">{opt.label}</div>
                      <div className="text-[11px] text-white/70 truncate">{opt.sub}</div>
                    </div>
                  </div>
                  <ExternalLink size={16} className="shrink-0 opacity-75" aria-hidden />
                </a>
              );
            })}

            {!hasAnyAndroidLink && !canPromptInstall ? (
              <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4 text-sm text-slate-300 leading-relaxed">
                لینک‌های دانلود اپلیکیشن هنوز از پنل مدیریت ثبت نشده‌اند. می‌توانید از منوی مرورگر
                گزینه <strong className="text-white">Add to Home Screen</strong> را انتخاب کنید.
              </div>
            ) : null}

            {canPromptInstall ? (
              <button
                type="button"
                onClick={async () => {
                  const ok = await onTriggerPwaInstall();
                  if (ok) onClose();
                }}
                className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-bold text-slate-100 transition-colors hover:bg-white/10 cursor-pointer"
              >
                <PlusSquare size={18} className="text-teal-300" aria-hidden />
                <span>نصب وب‌اپلیکیشن (Add to Home Screen)</span>
              </button>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
};
