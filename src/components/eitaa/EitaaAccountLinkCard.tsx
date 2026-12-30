import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, BellOff, Check, Copy, ExternalLink, Link2, ShieldCheck, Sparkles } from 'lucide-react';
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
  onMerged?: () => void;
}

/**
 * Policy-safe Eitaa <-> OTP bridge card:
 * - Inside `/eitaa`: offers (1) 1-time link code for users who want to carry playlists/likes
 *   over to the standalone Khime app, (2) optional Eitaa bot notification opt-in/opt-out (Clause 10),
 *   and (3) replay intro trigger.
 * - Inside normal Khime app (OTP user): lets user redeem a link code to become "کاربر انتقالی از ایتا".
 */
export function EitaaAccountLinkCard({
  isAuthenticated,
  isOtpUser = false,
  initialWriteAccess = false,
  onMerged,
}: EitaaAccountLinkCardProps) {
  const navigate = useNavigate();
  const { isEitaaMode, isLiveWebApp, authStatus, config, replayIntro, retryAuth } = useEitaaMode();
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [codeExpiresAt, setCodeExpiresAt] = useState<number | null>(null);
  const [inputCode, setInputCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [writeAccess, setWriteAccess] = useState(initialWriteAccess);

  const handleGenerateCode = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/eitaa/link-code', authFetchInit({ method: 'POST' }));
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.code) {
        toast.error(String(data?.error || 'ساخت کد اتصال انجام نشد.'));
        eitaaHapticNotify('error');
        return;
      }
      setGeneratedCode(String(data.code));
      setCodeExpiresAt(Number(data.expiresAt) || null);
      eitaaHapticNotify('success');
    } catch {
      toast.error('خطا در ارتباط با سرور');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyCode = async () => {
    if (!generatedCode) return;
    try {
      await navigator.clipboard.writeText(generatedCode);
      setCopied(true);
      toast.success('کد اتصال کپی شد');
      eitaaHapticImpact('light');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.message(generatedCode);
    }
  };

  const magicTransferUrl =
    generatedCode && typeof window !== 'undefined'
      ? `${window.location.origin}/?linkEitaa=${encodeURIComponent(generatedCode)}`
      : null;

  const handleCopyMagicLink = async () => {
    if (!magicTransferUrl) return;
    try {
      await navigator.clipboard.writeText(magicTransferUrl);
      toast.success('لینک انتقال خودکار کپی شد — در مرورگر باز کنید.');
      eitaaHapticImpact('light');
    } catch {
      toast.message(magicTransferUrl);
    }
  };

  const handleOpenWebTransfer = () => {
    if (!magicTransferUrl) return;
    eitaaHapticImpact('medium');
    const wa = typeof window !== 'undefined' ? window.Eitaa?.WebApp : undefined;
    if (wa?.openLink) {
      try {
        wa.openLink(magicTransferUrl);
        return;
      } catch {
        /* fall through */
      }
    }
    const a = document.createElement('a');
    a.href = magicTransferUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.click();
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
        toast.error(String(data?.error || 'کد اتصال نامعتبر یا منقضی شده است.'));
        return;
      }
      toast.success(
        `حساب ایتا متصل شد (${data.mergedPlaylists || 0} پلی‌لیست و ${data.mergedFavorites || 0} پسند منتقل شد).`,
      );
      setInputCode('');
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
            <Link2 size={16} className="text-orange-400" />
            <span>تنظیمات برنامک ایتا</span>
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
              <p className="text-xs font-bold text-white">انتقال یک‌کلیکی و همگام‌سازی با نسخه وب</p>
              <p className="mt-0.5 text-[11px] leading-5 text-gray-400">
                لینک انتقال خودکار را در مرورگر باز کنید تا بلافاصله پس از ورود با شماره موبایل، پلی‌لیست‌ها و پسندیده‌های شما یکپارچه شوند.
              </p>
              {generatedCode ? (
                <div className="mt-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-orange-400/25 bg-orange-500/10 px-3.5 py-2.5">
                    <span className="font-mono text-sm font-black tracking-widest text-orange-200" dir="ltr">
                      {generatedCode}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyCode()}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-white/10 px-3 text-xs font-bold text-white hover:bg-white/15"
                    >
                      {copied ? <Check size={13} /> : <Copy size={13} />}
                      <span>{copied ? 'کپی شد' : 'کپی کد'}</span>
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleOpenWebTransfer}
                      className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-teal-500 px-3.5 text-xs font-black text-black transition-colors hover:bg-teal-400"
                    >
                      <ExternalLink size={14} />
                      <span>باز کردن در وب و انتقال خودکار</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyMagicLink()}
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-bold text-gray-200 transition-colors hover:bg-white/10"
                    >
                      <Copy size={13} />
                      <span>کپی لینک</span>
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleGenerateCode()}
                  className="mt-2.5 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-white/10 px-4 text-xs font-bold text-white transition-colors hover:bg-white/15 disabled:opacity-50"
                >
                  <Link2 size={14} />
                  <span>ساخت لینک و کد انتقال حساب</span>
                </button>
              )}
              {codeExpiresAt ? (
                <p className="mt-1.5 text-[11px] text-gray-400">اعتبار لینک و کد: ۱۵ دقیقه (یک‌بارمصرف)</p>
              ) : null}
            </div>
          </>
        ) : (
          <div className="space-y-2.5 border-t border-white/10 pt-3">
            <p className="text-xs leading-6 text-gray-400">
              {isLiveWebApp
                ? authStatus === 'suspended'
                  ? 'این حساب کاربری محدود شده است.'
                  : 'برای اتصال خودکار به حساب ایتا، دوباره تلاش کنید.'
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

  // Standalone Khime app — OTP user can link an existing Eitaa Mini-App account
  if (!isAuthenticated || !isOtpUser) return null;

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
        اگر قبلاً از خیمه داخل ایتا استفاده می‌کردید، کد اتصال (مثل KH-ABC123) را وارد کنید تا پلی‌لیست‌ها و پسندیده‌ها منتقل شوند.
      </p>
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={inputCode}
          onChange={(e) => setInputCode(e.target.value.toUpperCase())}
          placeholder="KH-XXXXXX"
          maxLength={9}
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
