import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell,
  BellOff,
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Link2,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import { authFetchInit } from '../../lib/accessToken';
import { useEitaaMode } from '../../lib/eitaaContext';
import { eitaaHapticImpact, eitaaHapticNotify, openEitaaLink, requestEitaaWriteAccess } from '../../lib/eitaaSdk';

interface EitaaAccountLinkCardProps {
  /** True when user is signed in inside the app/Eitaa. */
  isAuthenticated: boolean;
  /** True when user is signed in with OTP/phone (not Eitaa-only). */
  isOtpUser?: boolean;
  /** Current write-access state for Eitaa bot alerts. */
  initialWriteAccess?: boolean;
  /** Authenticated owner's unique permanent Khime code. */
  initialKhimeCode?: string | null;
  /** True once the Eitaa account has been synced/linked into an OTP Khime account. */
  initialClaimed?: boolean;
  onMerged?: () => void;
}

/**
 * Policy-safe Eitaa <-> OTP Khime Code card:
 * - Inside `/eitaa`: displays the user's unique, permanent, immutable «کد خیمه» (created once,
 *   never cancelled or rotated), optional Eitaa bot notifications opt-in/opt-out (Clause 10),
 *   replay intro, Trust page, and internal Eitaa support.
 * - Inside normal Khime app (OTP user): lets user enter their permanent «کد خیمه» once to
 *   merge playlists/likes cleanly, and keeps showing their permanent Khime code afterward.
 */
export function EitaaAccountLinkCard({
  isAuthenticated,
  isOtpUser = false,
  initialWriteAccess = false,
  initialKhimeCode = null,
  initialClaimed = false,
  onMerged,
}: EitaaAccountLinkCardProps) {
  const navigate = useNavigate();
  const { isEitaaMode, isLiveWebApp, authStatus, config, replayIntro, retryAuth } = useEitaaMode();
  const [khimeCode, setKhimeCode] = useState<string | null>(initialKhimeCode);
  const [isClaimed, setIsClaimed] = useState<boolean>(initialClaimed);
  const [loadingCode, setLoadingCode] = useState<boolean>(false);
  const [inputCode, setInputCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [writeAccess, setWriteAccess] = useState(initialWriteAccess);

  useEffect(() => {
    setKhimeCode(initialKhimeCode ?? null);
  }, [initialKhimeCode]);

  useEffect(() => {
    setIsClaimed(Boolean(initialClaimed));
  }, [initialClaimed]);

  useEffect(() => {
    setWriteAccess(Boolean(initialWriteAccess));
  }, [initialWriteAccess]);

  // Fetch owner's permanent Khime code if not yet hydrated from auth payload.
  useEffect(() => {
    if (!isEitaaMode || !isAuthenticated || khimeCode) return;
    let active = true;
    setLoadingCode(true);
    fetch('/api/eitaa/khime-code', authFetchInit({ method: 'GET', cache: 'no-store' }))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        if (data.claimed) {
          setIsClaimed(true);
        }
        if (typeof data.code === 'string' && data.code) {
          setKhimeCode(data.code);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoadingCode(false);
      });
    return () => {
      active = false;
    };
  }, [isAuthenticated, isEitaaMode, khimeCode]);

  const handleCopyCode = async () => {
    if (!khimeCode) return;
    try {
      await navigator.clipboard.writeText(khimeCode);
      setCopied(true);
      toast.success('کد خیمه کپی شد');
      eitaaHapticImpact('light');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.message(khimeCode);
    }
  };

  const handleRedeemCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = inputCode.trim().toUpperCase();
    if (!clean) return;
    setBusy(true);
    try {
      const res = await fetch(
        '/api/eitaa/link-account',
        authFetchInit({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: clean }),
        }),
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(String(data?.error || 'کد خیمه نامعتبر یا قبلاً به حساب دیگری متصل شده است.'));
        return;
      }
      toast.success(
        `اطلاعات حساب ایتا منتقل شد (${data.mergedPlaylists || 0} پلی‌لیست و ${data.mergedFavorites || 0} پسند یکپارچه شد).`,
      );
      if (typeof data.khimeCode === 'string' && data.khimeCode) {
        setKhimeCode(data.khimeCode);
      }
      setInputCode('');
      setIsClaimed(true);
      onMerged?.();
    } catch {
      toast.error('خطا در ارتباط با سرور');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleWriteAccess = async () => {
    setBusy(true);
    try {
      const next = !writeAccess;
      if (next && isLiveWebApp) {
        const granted = await requestEitaaWriteAccess();
        if (!granted) {
          toast.message('اجازه ارسال پیام در ایتا داده نشد.');
          setBusy(false);
          return;
        }
      }
      const res = await fetch(
        '/api/eitaa/write-access',
        authFetchInit({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ granted: next }),
        }),
      );
      if (res.ok) {
        setWriteAccess(next);
        eitaaHapticNotify('success');
        toast.success(next ? 'اعلان‌های ایتا فعال شد.' : 'اعلان‌های ایتا خاموش شد.');
      } else {
        toast.error('تغییر وضعیت اعلان انجام نشد.');
      }
    } catch {
      toast.error('خطا در ارتباط با سرور');
    } finally {
      setBusy(false);
    }
  };

  if (isEitaaMode) {
    return (
      <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-right" dir="rtl">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <KeyRound size={16} className="text-orange-400" />
            <span>تنظیمات و کد خیمه</span>
          </div>
          <button
            type="button"
            onClick={replayIntro}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-teal-300 transition-colors hover:bg-white/5"
          >
            <Sparkles size={13} />
            <span>پخش دوباره معرفی</span>
          </button>
        </div>

        {isAuthenticated ? (
          <>
            <div className="flex items-center justify-between gap-3 border-t border-white/10 pt-3">
              <div className="min-w-0">
                <p className="text-xs font-bold text-white">اطلاع‌رسانی نواهای جدید در ایتا</p>
                <p className="mt-0.5 text-[11px] text-gray-400">
                  کاملاً اختیاری؛ هر زمان می‌توانید آن را قطع کنید.
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleToggleWriteAccess()}
                className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold transition-colors ${
                  writeAccess
                    ? 'bg-teal-500/15 text-teal-300 border border-teal-400/30'
                    : 'bg-white/5 text-gray-200 border border-white/10 hover:bg-white/10'
                }`}
              >
                {writeAccess ? <Bell size={14} /> : <BellOff size={14} />}
                <span>{writeAccess ? 'فعال' : 'غیرفعال'}</span>
              </button>
            </div>

            <div className="border-t border-white/10 pt-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-white">کد خیمه اختصاصی شما</p>
                {isClaimed ? (
                  <span className="inline-flex items-center gap-1 rounded-lg border border-teal-400/25 bg-teal-500/10 px-2 py-0.5 text-[10px] font-bold text-teal-300">
                    <Check size={11} />
                    <span>یکپارچه و ثابت</span>
                  </span>
                ) : (
                  <span className="text-[10px] font-bold text-orange-300/90">یکتا و همیشگی</span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] leading-5 text-gray-400">
                شناسه یکتا و ثابت حساب شما در خیمه است و فقط یک‌بار ساخته می‌شود؛ برای امنیت حساب آن را در اختیار دیگران قرار ندهید.
              </p>
              {loadingCode ? (
                <div className="mt-2.5 h-[44px] rounded-xl border border-white/10 bg-white/[0.04] animate-pulse" />
              ) : khimeCode ? (
                <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-orange-400/25 bg-orange-500/10 px-3.5 py-2.5">
                  <span className="font-mono text-xs sm:text-sm font-black tracking-widest text-orange-200" dir="ltr">
                    {khimeCode}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyCode()}
                    className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg bg-white/10 px-3 text-xs font-bold text-white hover:bg-white/15"
                  >
                    {copied ? <Check size={13} /> : <Copy size={13} />}
                    <span>{copied ? 'کپی شد' : 'کپی کد خیمه'}</span>
                  </button>
                </div>
              ) : null}
            </div>
          </>
        ) : (
          <div className="space-y-2.5 border-t border-white/10 pt-3">
            <p className="text-xs leading-6 text-gray-400">
              {isLiveWebApp
                ? authStatus === 'suspended'
                  ? 'این حساب کاربری محدود شده است.'
                  : 'برای ورود به حساب ایتا دوباره تلاش کنید.'
                : 'برای فعال شدن ذخیره ابری پلی‌لیست‌ها و اعلان‌های ایتا، برنامک خیمه را از داخل پیام‌رسان ایتا باز کنید.'}
            </p>
            {isLiveWebApp && authStatus !== 'suspended' ? (
              <button
                type="button"
                onClick={retryAuth}
                className="inline-flex min-h-[40px] items-center justify-center rounded-xl bg-teal-500 px-4 text-xs font-black text-black transition-colors hover:bg-teal-400"
              >
                ورود با حساب ایتا
              </button>
            ) : null}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 border-t border-white/10 pt-3 text-[11px] text-gray-300">
          <button
            type="button"
            onClick={() => navigate('/eitaa/trust')}
            className="inline-flex min-h-[34px] items-center gap-1.5 font-semibold text-gray-300 transition-colors hover:text-white"
          >
            <ShieldCheck size={13} className="text-teal-400" />
            <span>قوانین و حریم خصوصی</span>
          </button>
          {config.supportUrl ? (
            <button
              type="button"
              onClick={() => {
                if (!openEitaaLink(config.supportUrl!)) {
                  const a = document.createElement('a');
                  a.href = config.supportUrl!;
                  a.target = '_blank';
                  a.rel = 'noopener noreferrer';
                  a.click();
                }
              }}
              className="inline-flex min-h-[34px] items-center gap-1.5 font-semibold text-gray-300 transition-colors hover:text-white"
            >
              <ExternalLink size={13} className="text-orange-400" />
              <span>پشتیبانی در ایتا</span>
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  // Standalone Khime app — OTP user can link an existing Eitaa Mini-App account once using their permanent Khime code
  if (!isAuthenticated || !isOtpUser) return null;

  if (isClaimed) {
    return (
      <div className="space-y-2.5 rounded-2xl border border-teal-400/25 bg-teal-500/10 p-4 text-right" dir="rtl">
        <div className="flex items-center gap-2 text-xs font-bold text-teal-200">
          <Check size={16} className="shrink-0 text-teal-300" />
          <span>حساب ایتای شما با موفقیت متصل شده است و پلی‌لیست‌ها همگام‌سازی شده‌اند.</span>
        </div>
        {khimeCode ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-teal-400/20 bg-black/25 px-3 py-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[11px] font-bold text-teal-300 shrink-0">کد خیمه ثابت شما:</span>
              <span className="font-mono text-xs font-black tracking-wider text-white truncate" dir="ltr">
                {khimeCode}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyCode()}
              className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-lg bg-white/10 px-2.5 text-[11px] font-bold text-white hover:bg-white/15"
            >
              {copied ? <Check size={12} /> : <Copy size={12} />}
              <span>{copied ? 'کپی شد' : 'کپی'}</span>
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => void handleRedeemCode(e)}
      className="space-y-2.5 rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-right"
      dir="rtl"
    >
      <div className="flex items-center gap-2 text-sm font-bold text-white">
        <Link2 size={16} className="text-orange-400" />
        <span>انتقال اطلاعات از برنامک ایتا</span>
      </div>
      <p className="text-[11px] leading-5 text-gray-400">
        اگر قبلاً از خیمه داخل ایتا استفاده می‌کردید، «کد خیمه» ثابت موجود در پروفایل خود داخل ایتا را وارد کنید تا پلی‌لیست‌ها و پسندیده‌ها متصل شوند.
      </p>
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={inputCode}
          onChange={(e) => setInputCode(e.target.value.toUpperCase())}
          placeholder="KH-XXXX-XXXX-XXXX"
          maxLength={22}
          dir="ltr"
          className="min-h-[42px] flex-1 rounded-xl border border-white/15 bg-black/30 px-3 text-center font-mono text-xs font-bold tracking-wider text-white placeholder:text-gray-500 outline-none focus:border-orange-400/60"
        />
        <button
          type="submit"
          disabled={busy || !inputCode.trim()}
          className="inline-flex min-h-[42px] shrink-0 items-center justify-center rounded-xl bg-orange-500 px-4 text-xs font-bold text-white transition-colors hover:bg-orange-400 disabled:opacity-50"
        >
          اتصال
        </button>
      </div>
    </form>
  );
}
