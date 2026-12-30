import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  BellOff,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { authFetchInit } from '../../lib/accessToken';
import { useEitaaMode } from '../../lib/eitaaContext';
import {
  eitaaHapticImpact,
  eitaaHapticNotify,
  openEitaaLink,
  requestEitaaWriteAccess,
} from '../../lib/eitaaSdk';

/**
 * Policy-compliant user-facing Eitaa authentication & first-time registration UI:
 * 1) Verified first-time Eitaa user onboarding sheet (edit displayName / optional username + optional notifications).
 * 2) Clear retry/support notice when Eitaa HMAC auth fails, expires, is suspended, or isn't configured yet.
 * 3) Gentle non-blocking guidance when `/eitaa` is opened in a regular browser outside Eitaa.
 */
export function EitaaAuthOverlay() {
  const {
    isLiveWebApp,
    authStatus,
    authError,
    eitaaUser,
    needsOnboarding,
    config,
    retryAuth,
    completeOnboarding,
    dismissOnboarding,
  } = useEitaaMode();

  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [writeAccess, setWriteAccess] = useState(false);
  const [usernameState, setUsernameState] = useState<{
    checking: boolean;
    available: boolean | null;
    message: string;
  }>({ checking: false, available: null, message: '' });
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [dismissedNotice, setDismissedNotice] = useState(false);

  // Sync defaults once the verified Eitaa user arrives.
  useEffect(() => {
    if (!eitaaUser) return;
    setDisplayName(eitaaUser.displayName || '');
    setUsername(eitaaUser.username || '');
    setWriteAccess(Boolean(eitaaUser.writeAccess));
  }, [eitaaUser]);

  // Reset notice dismissal when auth status changes to a new error.
  useEffect(() => {
    setDismissedNotice(false);
  }, [authStatus, authError]);

  // Debounced username availability check when the user customizes their handle.
  useEffect(() => {
    if (!needsOnboarding || !eitaaUser) return;
    const clean = username.trim().toLowerCase();
    if (!clean || clean === eitaaUser.username.toLowerCase()) {
      setUsernameState({ checking: false, available: null, message: '' });
      return;
    }

    let cancelled = false;
    setUsernameState({ checking: true, available: null, message: 'در حال بررسی آزاد بودن نام کاربری…' });
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/eitaa/check-username?username=${encodeURIComponent(clean)}`,
          authFetchInit({ method: 'GET' }),
        );
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        setUsernameState({
          checking: false,
          available: Boolean(data?.available),
          message: String(data?.message || ''),
        });
      } catch {
        if (cancelled) return;
        setUsernameState({ checking: false, available: null, message: '' });
      }
    }, 400);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [needsOnboarding, eitaaUser, username]);

  const handleToggleWriteAccess = async () => {
    const next = !writeAccess;
    if (next && isLiveWebApp) {
      const granted = await requestEitaaWriteAccess();
      if (!granted) {
        eitaaHapticNotify('warning');
        setFormError('اجازه دریافت اعلان در ایتا صادر نشد.');
        return;
      }
    }
    setFormError(null);
    setWriteAccess(next);
    eitaaHapticImpact('light');
    try {
      await fetch(
        '/api/eitaa/write-access',
        authFetchInit({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ granted: next }),
        }),
      );
    } catch {
      /* preference can still be changed later from settings */
    }
  };

  const handleSaveOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = displayName.trim();
    if (cleanName.length < 2) {
      setFormError('نام نمایشی باید حداقل ۲ کاراکتر باشد.');
      return;
    }
    if (usernameState.available === false) {
      setFormError(usernameState.message || 'این نام کاربری قابل انتخاب نیست.');
      return;
    }
    setSubmitting(true);
    setFormError(null);
    const res = await completeOnboarding({
      displayName: cleanName,
      username: username.trim() || undefined,
    });
    setSubmitting(false);
    if (!res.ok) {
      eitaaHapticNotify('error');
      setFormError(res.error || 'ذخیره اطلاعات پروفایل انجام نشد.');
      return;
    }
    eitaaHapticNotify('success');
  };

  const handleSkipOnboarding = async () => {
    setSubmitting(true);
    await completeOnboarding({ skip: true });
    setSubmitting(false);
    dismissOnboarding();
  };

  const handleOpenExternalEitaa = (url: string | null) => {
    if (!url) return;
    if (openEitaaLink(url)) return;
    try {
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.click();
    } catch {
      /* ignore */
    }
  };

  const showOnboardingSheet = authStatus === 'authenticated' && needsOnboarding && Boolean(eitaaUser);
  const showErrorBanner =
    !dismissedNotice &&
    isLiveWebApp &&
    (authStatus === 'error' || authStatus === 'unconfigured' || authStatus === 'suspended');
  const showOutsideEitaaBanner =
    !dismissedNotice && !isLiveWebApp && authStatus === 'guest' && Boolean(config.appUrl);

  const initials = (eitaaUser?.displayName || 'خ').trim().slice(0, 1);

  return (
    <AnimatePresence>
      {showOnboardingSheet && eitaaUser ? (
        <motion.div
          key="eitaa-onboarding-sheet"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[520] flex items-end justify-center bg-black/80 p-3 backdrop-blur-md sm:items-center sm:p-5"
          dir="rtl"
        >
          <motion.form
            onSubmit={(e) => void handleSaveOnboarding(e)}
            initial={{ y: 28, opacity: 0, scale: 0.98 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 20, opacity: 0, scale: 0.98 }}
            transition={{ duration: 0.24, ease: 'easeOut' }}
            className="w-full max-w-md rounded-3xl border border-white/10 bg-[#101616] p-5 text-right shadow-2xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                {eitaaUser.profilePic ? (
                  <img
                    src={eitaaUser.profilePic}
                    alt={eitaaUser.displayName}
                    className="h-12 w-12 rounded-2xl border border-teal-400/30 object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-teal-400/30 bg-teal-500/15 text-lg font-black text-teal-200">
                    {initials}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-teal-300">
                    <ShieldCheck size={13} />
                    <span>ورود تأییدشده با ایتا</span>
                  </div>
                  <h2 className="mt-0.5 truncate text-base font-black text-white">
                    خوش آمدید به خیمه
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleSkipOnboarding()}
                disabled={submitting}
                aria-label="بستن"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-gray-400 transition hover:bg-white/5 hover:text-white"
              >
                <X size={18} />
              </button>
            </div>

            <p className="mt-3 text-xs leading-6 text-gray-300">
              حساب کاربری شما بدون نیاز به پیامک با ایتا ساخته شد. می‌توانید نام نمایشی و شناسه خود را همین‌جا تنظیم کنید.
            </p>

            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1.5 block text-xs font-bold text-gray-200" htmlFor="eitaa-display-name">
                  نام نمایشی
                </label>
                <input
                  id="eitaa-display-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  maxLength={60}
                  placeholder="نام شما در خیمه"
                  className="min-h-[46px] w-full rounded-xl border border-white/15 bg-black/40 px-3.5 text-sm font-medium text-white outline-none transition placeholder:text-gray-500 focus:border-teal-400/70"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-bold text-gray-200" htmlFor="eitaa-username">
                  نام کاربری (اختیاری)
                </label>
                <input
                  id="eitaa-username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value.replace(/\s+/g, ''))}
                  maxLength={32}
                  dir="ltr"
                  placeholder="my_username"
                  className="min-h-[46px] w-full rounded-xl border border-white/15 bg-black/40 px-3.5 text-left font-mono text-sm text-white outline-none transition placeholder:text-gray-500 focus:border-teal-400/70"
                />
                {usernameState.message ? (
                  <p
                    className={`mt-1.5 flex items-center gap-1.5 text-[11px] font-medium ${
                      usernameState.checking
                        ? 'text-gray-400'
                        : usernameState.available
                          ? 'text-teal-300'
                          : 'text-rose-300'
                    }`}
                  >
                    {usernameState.checking ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : usernameState.available ? (
                      <CheckCircle2 size={12} />
                    ) : (
                      <AlertCircle size={12} />
                    )}
                    <span>{usernameState.message}</span>
                  </p>
                ) : null}
              </div>

              <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white">اعلان نواهای جدید در ایتا</p>
                  <p className="mt-0.5 text-[11px] text-gray-400">کاملاً اختیاری و قابل تغییر در تنظیمات</p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleToggleWriteAccess()}
                  className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-bold transition ${
                    writeAccess
                      ? 'border border-teal-400/35 bg-teal-500/15 text-teal-200'
                      : 'border border-white/10 bg-white/5 text-gray-200 hover:bg-white/10'
                  }`}
                >
                  {writeAccess ? <Bell size={14} /> : <BellOff size={14} />}
                  <span>{writeAccess ? 'فعال' : 'غیرفعال'}</span>
                </button>
              </div>
            </div>

            {formError ? (
              <div className="mt-3 flex items-center gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                <AlertCircle size={15} className="shrink-0" />
                <span>{formError}</span>
              </div>
            ) : null}

            <div className="mt-5 flex items-center gap-2.5">
              <button
                type="submit"
                disabled={submitting || usernameState.checking}
                className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl bg-teal-500 px-4 text-sm font-black text-black transition hover:bg-teal-400 disabled:opacity-60"
              >
                {submitting ? <Loader2 size={16} className="animate-spin" /> : <UserCheck size={16} />}
                <span>شروع استفاده از خیمه</span>
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSkipOnboarding()}
                className="inline-flex min-h-[46px] shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 px-4 text-xs font-bold text-gray-200 transition hover:bg-white/10 disabled:opacity-50"
              >
                فعلاً رد شود
              </button>
            </div>
          </motion.form>
        </motion.div>
      ) : null}

      {showErrorBanner ? (
        <motion.div
          key="eitaa-auth-error-banner"
          initial={{ y: 24, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 24, opacity: 0 }}
          className="fixed inset-x-3 bottom-[max(1rem,var(--eitaa-safe-bottom,0px))] z-[510] mx-auto max-w-md rounded-2xl border border-amber-400/25 bg-[#161511]/95 p-4 text-right shadow-2xl backdrop-blur-md"
          dir="rtl"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertCircle size={18} className="mt-0.5 shrink-0 text-amber-300" />
              <div>
                <p className="text-xs font-black text-white">
                  {authStatus === 'suspended'
                    ? 'دسترسی به حساب محدود شده است'
                    : authStatus === 'unconfigured'
                      ? 'ورود خودکار ایتا هنوز فعال نشده است'
                      : 'تأیید ورود ایتا انجام نشد'}
                </p>
                <p className="mt-1 text-[11px] leading-5 text-gray-300">
                  {authError || 'لطفاً اتصال اینترنت را بررسی کرده و دوباره تلاش کنید.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDismissedNotice(true)}
              aria-label="بستن پیام"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-gray-400 hover:bg-white/5 hover:text-white"
            >
              <X size={16} />
            </button>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {authStatus !== 'suspended' && authStatus !== 'unconfigured' ? (
              <button
                type="button"
                onClick={retryAuth}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 text-xs font-black text-black transition hover:bg-amber-300"
              >
                <RefreshCw size={14} />
                <span>تلاش مجدد</span>
              </button>
            ) : null}
            {config.supportUrl ? (
              <button
                type="button"
                onClick={() => handleOpenExternalEitaa(config.supportUrl)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3.5 text-xs font-bold text-gray-200 transition hover:bg-white/10"
              >
                <ExternalLink size={14} />
                <span>پشتیبانی در ایتا</span>
              </button>
            ) : null}
          </div>
        </motion.div>
      ) : null}

      {showOutsideEitaaBanner ? (
        <motion.div
          key="eitaa-open-app-banner"
          initial={{ y: 24, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 24, opacity: 0 }}
          className="fixed inset-x-3 bottom-[max(1rem,var(--eitaa-safe-bottom,0px))] z-[510] mx-auto max-w-md rounded-2xl border border-orange-400/25 bg-[#161311]/95 p-4 text-right shadow-2xl backdrop-blur-md"
          dir="rtl"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-black text-white">ورود خودکار داخل پیام‌رسان ایتا</p>
              <p className="mt-1 text-[11px] leading-5 text-gray-300">
                برای ورود فوری و ذخیره پلی‌لیست‌ها با حساب ایتا، برنامک خیمه را از داخل ایتا باز کنید.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDismissedNotice(true)}
              aria-label="بستن پیام"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-gray-400 hover:bg-white/5 hover:text-white"
            >
              <X size={16} />
            </button>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleOpenExternalEitaa(config.appUrl)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-orange-500 px-3.5 text-xs font-black text-white transition hover:bg-orange-400"
            >
              <ExternalLink size={14} />
              <span>باز کردن در ایتا</span>
            </button>
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
