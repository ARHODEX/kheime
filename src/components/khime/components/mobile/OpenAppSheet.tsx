import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Laptop,
  Monitor,
  PlusSquare,
  Share,
  Smartphone,
  Store,
  Terminal,
  X,
} from 'lucide-react';

export interface AppDownloadLinksPublic {
  androidDirectUrl: string | null;
  cafeBazaarUrl: string | null;
  myketUrl: string | null;
}

export type DetectedClientOs = 'android' | 'ios' | 'macos' | 'windows' | 'linux' | 'other';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function detectClientOs(): DetectedClientOs {
  if (typeof navigator === 'undefined') return 'other';
  const ua = navigator.userAgent || '';
  const platform = (navigator as unknown as { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || '';
  if (/android/i.test(ua)) return 'android';
  if (
    /iphone|ipad|ipod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  ) {
    return 'ios';
  }
  if (/mac/i.test(platform) || /macintosh|mac os x/i.test(ua)) return 'macos';
  if (/win/i.test(platform) || /windows/i.test(ua)) return 'windows';
  if (/linux/i.test(platform) || /linux/i.test(ua)) return 'linux';
  return 'other';
}

const OS_META: Record<
  DetectedClientOs,
  { label: string; subtitle: string; hintTitle: string; hintSteps: string[]; icon: React.ComponentType<{ size?: number; className?: string }> }
> = {
  android: {
    label: 'اندروید',
    subtitle: 'نصب نسخه رسمی اندروید یا وب‌اپلیکیشن سریع خیمه',
    hintTitle: 'نصب سریع وب‌اپ در اندروید',
    hintSteps: [
      'در کروم، منوی سه‌نقطه بالا را باز کنید.',
      'گزینه Install app یا Add to Home screen را بزنید.',
      'روی Install تأیید کنید تا آیکون خیمه اضافه شود.',
    ],
    icon: Smartphone,
  },
  ios: {
    label: 'آیفون و آیپد (iOS)',
    subtitle: 'افزودن خیمه به صفحه اصلی برای تجربه تمام‌صفحه',
    hintTitle: 'مراحل نصب وب‌اپلیکیشن در سافاری',
    hintSteps: [
      'روی دکمه Share در نوار پایین سافاری بزنید.',
      'گزینه Add to Home Screen را انتخاب کنید.',
      'در گوشه بالا روی Add بزنید تا خیمه نصب شود.',
    ],
    icon: Smartphone,
  },
  macos: {
    label: 'مک (macOS)',
    subtitle: 'اجرای خیمه مثل یک اپلیکیشن دسکتاپ روی مک',
    hintTitle: 'نصب روی macOS (Safari / Chrome)',
    hintSteps: [
      'در Safari از منوی File گزینه Add to Dock را انتخاب کنید.',
      'در Chrome یا Edge روی آیکون نصب در نوار آدرس کلیک کنید.',
      'خیمه بدون نوار مرورگر و با کلیدهای رسانه اجرا می‌شود.',
    ],
    icon: Laptop,
  },
  windows: {
    label: 'ویندوز (Windows)',
    subtitle: 'دسترسی مستقیم از منوی استارت و تسک‌بار ویندوز',
    hintTitle: 'نصب روی Windows (Chrome / Edge)',
    hintSteps: [
      'روی آیکون Install Khime در سمت راست نوار آدرس کلیک کنید.',
      'دکمه Install را بزنید تا پنجره مستقل خیمه ساخته شود.',
      'می‌توانید آیکون خیمه را به Taskbar سنجاق کنید.',
    ],
    icon: Monitor,
  },
  linux: {
    label: 'لینوکس (Linux)',
    subtitle: 'نصب سبک به‌عنوان وب‌اپلیکیشن دسکتاپ روی لینوکس',
    hintTitle: 'نصب روی Linux (Chrome / Chromium / Brave)',
    hintSteps: [
      'منوی مرورگر را باز کرده و Save and share → Install page as app را بزنید.',
      'تأیید کنید تا میانبر خیمه به لانچر دسکتاپ اضافه شود.',
      'پشتیبانی کامل از کنترل صوتی سیستم‌عامل فعال است.',
    ],
    icon: Terminal,
  },
  other: {
    label: 'دستگاه شما',
    subtitle: 'دسترسی سریع‌تر و تجربه تمام‌صفحه با نصب خیمه',
    hintTitle: 'نحوه نصب وب‌اپلیکیشن',
    hintSteps: [
      'منوی مرورگر خود را باز کنید.',
      'گزینه Install app یا Add to Home Screen را انتخاب کنید.',
      'آیکون خیمه برای دسترسی مستقیم روی دستگاه اضافه می‌شود.',
    ],
    icon: Monitor,
  },
};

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
  const [os, setOs] = useState<DetectedClientOs>('other');

  useEffect(() => {
    if (open) setOs(detectClientOs());
  }, [open]);

  if (!open) return null;

  const meta = OS_META[os];
  const OsIcon = meta.icon;

  const androidOptions = [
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
    {
      id: 'direct',
      label: 'دانلود مستقیم (APK)',
      sub: 'دریافت مستقیم نسخه اندروید از خیمه',
      url: appDownloads.androidDirectUrl,
      icon: Download,
      accent: 'border-teal-400/35 bg-teal-500/15 text-teal-200 hover:bg-teal-500/25',
    },
  ].filter((opt) => Boolean(opt.url));

  const showAndroidSection = os === 'android' || (androidOptions.length > 0 && os !== 'ios');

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
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-white/10 bg-[#121717] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-white shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/logo.png"
              alt="خیمه"
              className="h-11 w-11 rounded-2xl border border-white/10 object-cover shrink-0"
            />
            <div className="min-w-0">
              <h2 id="open-app-sheet-title" className="text-base font-black text-white flex items-center gap-2">
                <span>نصب خیمه</span>
                <span className="inline-flex items-center gap-1 rounded-md bg-teal-500/15 border border-teal-400/25 px-1.5 py-0.5 text-[10px] font-bold text-teal-300 whitespace-nowrap">
                  <OsIcon size={11} />
                  {meta.label}
                </span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5 leading-snug">{meta.subtitle}</p>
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

        {/* Direct one-click PWA install button when supported */}
        {canPromptInstall && os !== 'ios' ? (
          <button
            type="button"
            onClick={async () => {
              const ok = await onTriggerPwaInstall();
              if (ok) onClose();
            }}
            className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-teal-500 hover:bg-teal-400 px-4 py-3 text-sm font-black text-[#041311] transition-colors cursor-pointer"
          >
            <Download size={18} aria-hidden />
            <span>نصب فوری خیمه روی {meta.label}</span>
          </button>
        ) : null}

        {/* iOS step-by-step Safari guide */}
        {os === 'ios' ? (
          <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4">
            <p className="text-xs font-bold text-teal-300">{meta.hintTitle}:</p>
            <ol className="space-y-2.5 text-sm text-slate-200 leading-relaxed">
              <li className="flex items-center gap-2.5">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal-500/20 text-xs font-black text-teal-300 tabular-nums">
                  ۱
                </span>
                <span>
                  روی دکمه <strong className="text-white">Share</strong>{' '}
                  <Share size={14} className="inline-block text-teal-300 align-text-bottom" /> در نوار پایین سافاری بزنید.
                </span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal-500/20 text-xs font-black text-teal-300 tabular-nums">
                  ۲
                </span>
                <span>
                  گزینه <strong className="text-white">Add to Home Screen</strong>{' '}
                  <PlusSquare size={14} className="inline-block text-teal-300 align-text-bottom" /> را انتخاب کنید.
                </span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal-500/20 text-xs font-black text-teal-300 tabular-nums">
                  ۳
                </span>
                <span>
                  در گوشه بالا روی <strong className="text-white">Add</strong> بزنید تا خیمه به صفحه اصلی اضافه شود.
                </span>
              </li>
            </ol>
          </div>
        ) : (
          <>
            {/* OS-specific desktop/mobile guidance */}
            {(!canPromptInstall || os === 'macos' || os === 'windows' || os === 'linux') ? (
              <div className="space-y-2.5 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4">
                <p className="text-xs font-bold text-teal-300 flex items-center gap-1.5">
                  <OsIcon size={14} />
                  <span>{meta.hintTitle}</span>
                </p>
                <ol className="space-y-2 text-xs text-slate-300 leading-relaxed">
                  {meta.hintSteps.map((step, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-teal-500/15 text-[10px] font-black text-teal-300 tabular-nums">
                        {(i + 1).toLocaleString('fa-IR')}
                      </span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}

            {/* Real configured Android links (CafeBazaar / Myket / Direct APK) */}
            {showAndroidSection && androidOptions.length > 0 ? (
              <div className="space-y-2">
                {os !== 'android' ? (
                  <p className="text-[11px] font-bold text-slate-400 px-1">نسخه اندروید خیمه</p>
                ) : null}
                {androidOptions.map((opt) => {
                  const Icon = opt.icon;
                  return (
                    <a
                      key={opt.id}
                      href={opt.url || '#'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`flex min-h-[54px] w-full items-center justify-between gap-3 rounded-2xl border px-4 py-2.5 transition-colors ${opt.accent}`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Icon size={19} className="shrink-0" aria-hidden />
                        <div className="min-w-0">
                          <div className="text-sm font-black text-white truncate">{opt.label}</div>
                          <div className="text-[11px] text-white/70 truncate">{opt.sub}</div>
                        </div>
                      </div>
                      <ExternalLink size={15} className="shrink-0 opacity-75" aria-hidden />
                    </a>
                  );
                })}
              </div>
            ) : null}
          </>
        )}

        <div className="flex items-center gap-2 text-[11px] text-slate-500 pt-1">
          <CheckCircle2 size={13} className="text-teal-400/70 shrink-0" />
          <span>پخش پس‌زمینه، کنترل لاک‌اسکرین و مصرف بهینه حافظه</span>
        </div>
      </div>
    </div>
  );
};
