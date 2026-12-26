import React, { useState, useEffect, useRef, useCallback } from 'react';
import { AlertCircle, Loader2, Phone, Key, User, X, CheckCircle2 } from 'lucide-react';
import { APP_LOGO_URL, BRAND, BRAND_NAME } from '../lib/brand';
import { BrandWordmark } from './BrandWordmark';
import { isValidIranMobile, normalizePhone, toAsciiDigits, formatIranMobileInternational } from '../shared/phoneNormalize';
import { transliterateDisplayNameToSlug, validateCustomUsername } from '../shared/usernameValidation';
import { setStoredAccessToken } from '../lib/accessToken';
import { toast } from 'sonner';

type Props = {
  authMode: 'login' | 'register';
  authSubmitting: boolean;
  authFormError: string | null;
  showForgotPassword: boolean;
  onToggleForgotPassword: () => void;
  onSwitchMode: () => void;
  onLogin: (e: React.FormEvent<HTMLFormElement>) => void;
  onRegister: (e: React.FormEvent<HTMLFormElement>) => void;
  onTrustClick: () => void;
  onAuthSuccess?: () => void;
  onCloseModal?: () => void;
};

const OTP_SESSION_KEY = 'khime_otp_session';
const OTP_DURATION_SEC = 120;

type OtpSession = {
  mobile: string;
  expiresAt: number;
};

const toPersianDigits = (n: number, minDigits = 1) =>
  n.toLocaleString('fa-IR', { minimumIntegerDigits: minDigits, useGrouping: false });

const formatTimer = (secs: number) => {
  const minutes = Math.floor(secs / 60);
  const seconds = secs % 60;
  return `${toPersianDigits(minutes)}:${toPersianDigits(seconds, 2)}`;
};

const saveOtpSession = (mobile: string) => {
  const session: OtpSession = {
    mobile,
    expiresAt: Date.now() + OTP_DURATION_SEC * 1000,
  };
  sessionStorage.setItem(OTP_SESSION_KEY, JSON.stringify(session));
};

const clearOtpSession = () => {
  sessionStorage.removeItem(OTP_SESSION_KEY);
};

const readOtpSession = (): { mobile: string; remainingSec: number } | null => {
  try {
    const raw = sessionStorage.getItem(OTP_SESSION_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as OtpSession;
    const remainingSec = Math.floor((session.expiresAt - Date.now()) / 1000);
    if (remainingSec <= 0 || !session.mobile) {
      clearOtpSession();
      return null;
    }
    return { mobile: session.mobile, remainingSec };
  } catch {
    clearOtpSession();
    return null;
  }
};

export function AuthScreen(props: Props) {
  const { onAuthSuccess, onCloseModal } = props;
  const [step, setStep] = useState<'mobile' | 'code' | 'name'>('mobile');
  const [mobile, setMobile] = useState('');
  const [code, setCode] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [customUsername, setCustomUsername] = useState('');
  const [editingUsername, setEditingUsername] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [timer, setTimer] = useState(0);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const verifyInFlightRef = useRef(false);

  const suggestedUsername = transliterateDisplayNameToSlug(displayName);
  const isMobileValid = isValidIranMobile(mobile);
  const previewFormatted = formatIranMobileInternational(mobile);

  const parseApiError = (data: any, fallback: string): string => {
    if (typeof data?.error === 'string') return data.error;
    if (typeof data?.error?.message === 'string') return data.error.message;
    if (typeof data?.message === 'string') return data.message;
    return fallback;
  };

  const startTimer = useCallback((seconds: number) => {
    setTimer(seconds);
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      setTimer((prev) => {
        if (prev <= 1) {
          if (timerRef.current) clearInterval(timerRef.current);
          clearOtpSession();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  }, []);

  // Restore OTP step after refresh — do not resend SMS
  useEffect(() => {
    const restored = readOtpSession();
    if (restored) {
      setMobile(restored.mobile);
      setStep('code');
      startTimer(restored.remainingSec);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [startTimer]);

  useEffect(() => {
    if (!onCloseModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onCloseModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCloseModal, submitting]);

  const handleSendOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError(null);

    const cleanMobile = normalizePhone(mobile);
    if (!cleanMobile) {
      setError('شماره موبایل خود را وارد کنید.');
      return;
    }
    if (!isValidIranMobile(cleanMobile)) {
      setError('شماره موبایل نامعتبر است. شماره باید با ۰۹ شروع شده و ۱۱ رقم باشد.');
      return;
    }
    setMobile(cleanMobile);

    // If still within cooldown window, skip SMS and show code step
    const existing = readOtpSession();
    if (existing && existing.mobile === cleanMobile && existing.remainingSec > 0) {
      setStep('code');
      startTimer(existing.remainingSec);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ mobile: cleanMobile }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success('کد تایید ارسال شد.');
        saveOtpSession(cleanMobile);
        setStep('code');
        startTimer(OTP_DURATION_SEC);
      } else {
        setError(parseApiError(data, 'خطایی در ارسال کد تایید رخ داد.'));
      }
    } catch {
      setError('اتصال با سرور برقرار نشد. دسترسی اینترنت خود را بررسی کنید.');
    } finally {
      setSubmitting(false);
    }
  };

  const verifyOtpCode = async (cleanCode: string) => {
    if (verifyInFlightRef.current) return;
    verifyInFlightRef.current = true;
    setError(null);
    setSubmitting(true);

    try {
      const res = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ mobile: normalizePhone(mobile), code: cleanCode }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        clearOtpSession();
        if (data.accessToken) setStoredAccessToken(data.accessToken);
        if (data.exists) {
          if (data.welcomePreRegistration) {
            toast.success(
              `خوش آمدید ${data.user?.displayName || ''}! حساب پیش‌ثبت‌نام شما آماده است — نیازی به وارد کردن نام نیست.`,
            );
          } else {
            toast.success('ورود با موفقیت انجام شد.');
          }
          if (onAuthSuccess) {
            onAuthSuccess();
          } else {
            const cur = window.location.pathname;
            window.location.replace(cur === '/login' || cur === '/register' ? '/' : `${cur}${window.location.search}`);
          }
        } else {
          setStep('name');
        }
      } else {
        setError(parseApiError(data, 'کد تایید نادرست یا منقضی شده است.'));
        setCode('');
      }
    } catch {
      setError('خطایی در ارتباط با سرور رخ داد.');
    } finally {
      setSubmitting(false);
      verifyInFlightRef.current = false;
    }
  };

  const handleCodeChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 5);
    setCode(digits);
    if (digits.length === 5 && !submitting) {
      void verifyOtpCode(digits);
    }
  };

  const handleRegisterOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanName = displayName.trim();
    if (!cleanName) {
      setError('وارد کردن نام و نام خانوادگی الزامی است.');
      return;
    }
    if (cleanName.length < 3) {
      setError('نام و نام خانوادگی باید حداقل ۳ کاراکتر باشد.');
      return;
    }

    let customHandlePayload: string | undefined;
    if (editingUsername && customUsername.trim()) {
      const check = validateCustomUsername(customUsername);
      if ('message' in check) {
        setError(check.message);
        return;
      }
      customHandlePayload = check.username;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/register-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          mobile: normalizePhone(mobile),
          displayName: cleanName,
          ...(customHandlePayload ? { username: customHandlePayload } : {}),
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        clearOtpSession();
        if (data.accessToken) setStoredAccessToken(data.accessToken);
        toast.success('ثبت‌نام با موفقیت انجام شد.');
        if (onAuthSuccess) {
          onAuthSuccess();
        } else {
          const cur = window.location.pathname;
          window.location.replace(cur === '/login' || cur === '/register' ? '/' : `${cur}${window.location.search}`);
        }
      } else {
        setError(parseApiError(data, 'خطایی در ثبت‌نام رخ داد.'));
      }
    } catch {
      setError('خطایی در ارتباط با سرور رخ داد.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className={`${
        onCloseModal ? 'w-full max-w-md mx-auto relative' : 'min-h-[100dvh] bg-background flex items-center justify-center p-4 sm:p-6 relative overflow-hidden'
      }`}
      dir="rtl"
    >
      {!onCloseModal && (
        <>
          <div
            aria-hidden
            className="pointer-events-none absolute -top-32 -left-32 w-[55vw] h-[55vw] rounded-full blur-3xl opacity-20"
            style={{ background: 'radial-gradient(circle at 30% 30%, hsl(var(--primary)), transparent 60%)' }}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute -bottom-40 -right-32 w-[60vw] h-[60vw] rounded-full blur-3xl opacity-15"
            style={{ background: 'radial-gradient(circle at 70% 70%, hsl(var(--primary) / 0.8), transparent 60%)' }}
          />
        </>
      )}

      <div className="relative w-full max-w-md mx-auto bg-[var(--kh-bg-elevated)] backdrop-blur-xl rounded-2xl p-6 sm:p-8 shadow-2xl border border-[var(--kh-border-subtle)]">
        {onCloseModal && (
          <button
            type="button"
            onClick={onCloseModal}
            aria-label="بستن"
            className="absolute left-3 top-3 min-w-[44px] min-h-[44px] rounded-full bg-[var(--kh-bg-surface)] hover:bg-[var(--kh-bg-hover)] text-[var(--kh-text-secondary)] hover:text-[var(--kh-text-primary)] flex items-center justify-center cursor-pointer transition-colors"
          >
            <X size={18} />
          </button>
        )}
        <div className="flex justify-center mb-6">
          <img
            src={APP_LOGO_URL}
            alt={BRAND_NAME}
            width={72}
            height={72}
            className="w-[4.5rem] h-[4.5rem] rounded-2xl object-cover shadow-lg shadow-black/40"
            decoding="async"
          />
        </div>
        <BrandWordmark as="h1" className="text-3xl sm:text-4xl text-center mb-1 block w-full" />
        <p className="text-center text-sm text-slate-400 font-medium mb-1">{BRAND.tagline}</p>

        {step === 'mobile' && (
          <p className="text-slate-400 text-center mb-6 text-sm">
            برای ورود یا ثبت‌نام، شماره خود را وارد کنید.
          </p>
        )}
        {step === 'code' && (
          <p className="text-slate-400 text-center mb-6 text-sm">
            کد تایید ۵ رقمی ارسال شده به شماره{' '}
            <span className="font-bold text-teal-300 tracking-wider font-mono" dir="ltr">
              {formatIranMobileInternational(mobile)}
            </span> را وارد کنید.
          </p>
        )}
        {step === 'name' && (
          <p className="text-slate-400 text-center mb-6 text-sm">
            حسابی با این شماره یافت نشد. جهت عضویت نام و نام خانوادگی خود را وارد کنید.
          </p>
        )}

        {error ? (
          <div
            role="alert"
            className="rounded-2xl border border-red-500/20 bg-red-500/10 px-4 py-3 flex gap-3 items-start mb-4"
          >
            <AlertCircle size={18} className="text-red-400 shrink-0 mt-0.5" />
            <p className="text-sm text-red-200 leading-relaxed font-semibold">{error}</p>
          </div>
        ) : null}

        {step === 'mobile' && (
          <form onSubmit={handleSendOtp} className="space-y-4">
            <div>
              <label htmlFor="auth-mobile" className="block text-xs font-bold text-[var(--kh-text-secondary)] mb-2 mr-1">
                شماره موبایل
              </label>
              <div className="relative">
                <input
                  id="auth-mobile"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel"
                  required
                  value={mobile}
                  onChange={(e) => {
                    const ascii = toAsciiDigits(e.target.value);
                    const sanitized = ascii.replace(/[^\d\s+-]/g, '').slice(0, 18);
                    setMobile(sanitized);
                    if (error) setError(null);
                  }}
                  disabled={submitting}
                  className={`w-full min-h-[48px] bg-[var(--kh-bg-surface)] border rounded-xl pr-11 py-3 text-base text-right tracking-widest transition-all outline-none disabled:opacity-50 text-[var(--kh-text-primary)] placeholder:text-[var(--kh-text-muted)] kh-num ${
                    mobile.length > 0 ? (isMobileValid ? 'pl-20' : 'pl-11') : 'pl-4'
                  } ${
                    isMobileValid
                      ? 'border-teal-500/60 focus:border-teal-400 focus:ring-1 focus:ring-teal-400/30'
                      : 'border-[var(--kh-border-default)] focus:border-[var(--kh-accent)]'
                  }`}
                  placeholder="۰۹۱۲۳۴۵۶۷۸۹"
                  maxLength={18}
                  dir="ltr"
                />
                <Phone
                  size={18}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-[var(--kh-text-muted)] pointer-events-none"
                  aria-hidden
                />

                {/* Left side actions: Quick clear button (×) and live validation checkmark */}
                <div className="absolute left-3 top-1/2 -translate-y-1/2 flex items-center gap-1.5 z-10">
                  {mobile.length > 0 && !submitting && (
                    <button
                      type="button"
                      onClick={() => {
                        setMobile('');
                        setError(null);
                        const inputEl = document.getElementById('auth-mobile');
                        if (inputEl) inputEl.focus();
                      }}
                      tabIndex={-1}
                      aria-label="پاک‌کردن شماره"
                      title="پاک‌کردن شماره"
                      className="w-6 h-6 rounded-full flex items-center justify-center text-slate-400 hover:text-white bg-white/5 hover:bg-white/15 transition-all cursor-pointer"
                    >
                      <X size={13} strokeWidth={2.5} />
                    </button>
                  )}

                  {isMobileValid && (
                    <span
                      title="شماره موبایل تایید شد"
                      className="w-6 h-6 rounded-full flex items-center justify-center text-teal-400 bg-teal-500/15 animate-in zoom-in-75 fade-in duration-200"
                    >
                      <CheckCircle2 size={16} strokeWidth={2.5} className="text-teal-400" />
                    </span>
                  )}
                </div>
              </div>

              {/* Transparent verified preview badge under field */}
              {isMobileValid && (
                <div
                  className="mt-2.5 px-3.5 py-2.5 rounded-xl bg-teal-500/10 border border-teal-500/30 backdrop-blur-md flex items-center justify-between gap-2 transition-all animate-in fade-in slide-in-from-top-1 duration-200"
                  aria-live="polite"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <CheckCircle2 size={16} className="text-teal-400 shrink-0" />
                    <span className="text-teal-200/90 text-xs font-medium truncate">
                      ارسال کد تأیید به شماره مقصد:
                    </span>
                  </div>
                  <span
                    className="font-mono font-bold text-teal-300 tracking-wider text-sm select-all shrink-0"
                    dir="ltr"
                  >
                    {previewFormatted}
                  </span>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full bg-primary text-primary-foreground font-black py-3.5 rounded-full hover:bg-primary/90 hover:scale-[1.01] active:scale-[0.99] transition-all shadow-lg shadow-primary/20 mt-2 disabled:opacity-60 disabled:pointer-events-none flex items-center justify-center gap-2 cursor-pointer text-sm"
            >
              {submitting ? (
                <>
                  <Loader2 size={18} className="animate-spin" />
                  <span>درحال ارسال...</span>
                </>
              ) : (
                'ارسال کد تایید'
              )}
            </button>
          </form>
        )}

        {step === 'code' && (
          <div className="space-y-4">
            <div>
              <label htmlFor="auth-otp-code" className="block text-xs font-bold text-[var(--kh-text-secondary)] mb-2 mr-1">کد تایید ۵ رقمی</label>
              <div className="relative">
                <input
                  id="auth-otp-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(e) => handleCodeChange(e.target.value)}
                  disabled={submitting}
                  className="w-full min-h-[48px] bg-[var(--kh-bg-surface)] border border-[var(--kh-border-default)] rounded-xl px-11 py-3 text-lg text-center tracking-[0.75em] focus:border-[var(--kh-accent)] transition-colors outline-none disabled:opacity-50 text-[var(--kh-text-primary)] placeholder:text-[var(--kh-text-muted)] kh-num"
                  placeholder="•••••"
                  maxLength={5}
                  dir="ltr"
                  autoFocus
                />
                <Key size={18} className="absolute right-4 top-1/2 -translate-y-1/2 text-[var(--kh-text-muted)]" aria-hidden />
              </div>
              {submitting ? (
                <div className="flex items-center justify-center gap-2 mt-3 text-sm text-slate-400">
                  <Loader2 size={16} className="animate-spin" />
                  <span>درحال بررسی کد...</span>
                </div>
              ) : null}
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  clearOtpSession();
                  setStep('mobile');
                  setCode('');
                  setTimer(0);
                  if (timerRef.current) clearInterval(timerRef.current);
                }}
                className="text-slate-400 hover:text-white font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
              >
                <span>ویرایش شماره موبایل</span>
              </button>

              {timer > 0 ? (
                <span className="text-slate-500 font-semibold">
                  {formatTimer(timer)} تا ارسال مجدد کد
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => handleSendOtp()}
                  className="text-primary hover:text-primary/80 font-bold transition-colors cursor-pointer"
                >
                  ارسال مجدد کد تایید
                </button>
              )}
            </div>
          </div>
        )}

        {step === 'name' && (
          <form onSubmit={handleRegisterOtp} className="space-y-4">
            <div>
              <label htmlFor="auth-display-name" className="block text-xs font-bold text-[var(--kh-text-secondary)] mb-2 mr-1">نام و نام خانوادگی</label>
              <div className="relative">
                <input
                  id="auth-display-name"
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  disabled={submitting}
                  className="w-full min-h-[48px] bg-[var(--kh-bg-surface)] border border-[var(--kh-border-default)] rounded-xl pr-11 pl-4 py-3 text-sm focus:border-[var(--kh-accent)] transition-colors outline-none disabled:opacity-50 text-[var(--kh-text-primary)] placeholder:text-[var(--kh-text-muted)] font-semibold"
                  placeholder="مثال: علی رضایی"
                />
                <User size={18} className="absolute right-4 top-1/2 -translate-y-1/2 text-[var(--kh-text-muted)]" aria-hidden />
              </div>
            </div>

            {!editingUsername ? (
              <div className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.03] border border-white/5 px-3.5 py-2.5 text-xs">
                <div className="min-w-0 text-right">
                  <span className="text-slate-400">نام کاربری پیشنهادی: </span>
                  <span dir="ltr" className="font-mono font-bold text-teal-300">
                    @{suggestedUsername || 'user'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (!customUsername && suggestedUsername) setCustomUsername(suggestedUsername);
                    setEditingUsername(true);
                  }}
                  className="text-primary hover:text-primary/80 font-bold shrink-0 cursor-pointer"
                >
                  تغییر
                </button>
              </div>
            ) : (
              <div>
                <div className="flex items-center justify-between mb-1.5 mr-1">
                  <label htmlFor="auth-custom-username" className="block text-xs font-bold text-[var(--kh-text-secondary)]">نام کاربری دلخواه (انگلیسی)</label>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingUsername(false);
                      setCustomUsername('');
                    }}
                    className="text-[11px] font-bold text-[var(--kh-text-secondary)] hover:text-[var(--kh-text-primary)] cursor-pointer"
                  >
                    استفاده از پیشنهاد خودکار
                  </button>
                </div>
                <div className="relative" dir="ltr">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-[var(--kh-text-muted)] select-none" aria-hidden>@</span>
                  <input
                    id="auth-custom-username"
                    type="text"
                    value={customUsername}
                    onChange={(e) => setCustomUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
                    disabled={submitting}
                    maxLength={32}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    className="w-full min-h-[44px] bg-[var(--kh-bg-surface)] border border-[var(--kh-border-default)] rounded-xl pl-8 pr-4 py-2.5 text-sm font-mono focus:border-[var(--kh-accent)] transition-colors outline-none disabled:opacity-50 text-[var(--kh-text-primary)] placeholder:text-[var(--kh-text-muted)] text-left"
                    placeholder={suggestedUsername || 'ali_rezaei'}
                  />
                </div>
                <p className="text-[10px] text-slate-500 mt-1 text-right">
                  فقط حروف کوچک انگلیسی، عدد و خط زیر (_) — هرگز شماره موبایل نمایش داده نمی‌شود.
                </p>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full bg-primary text-primary-foreground font-black py-3.5 rounded-full hover:bg-primary/90 hover:scale-[1.01] active:scale-[0.99] transition-all shadow-lg shadow-primary/20 mt-2 disabled:opacity-60 disabled:pointer-events-none flex items-center justify-center gap-2 cursor-pointer text-sm"
            >
              {submitting ? (
                <>
                  <Loader2 size={18} className="animate-spin" />
                  <span>درحال عضویت...</span>
                </>
              ) : (
                'ثبت‌نام و ورود به خیمه'
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
