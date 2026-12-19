import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Loader2, Music } from 'lucide-react';
import { managerApi } from './lib/managerApi';

export default function ManagerLogin() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const me = await managerApi.me();
        if (active && me.loggedIn) {
          navigate('/manager', { replace: true });
          return;
        }
      } catch {
        /* ignore */
      } finally {
        if (active) setCheckingSession(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [navigate]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password || loading) return;
    setLoading(true);
    setError('');
    try {
      const res = await managerApi.login(username.trim(), password);
      if (res.success) {
        navigate('/manager', { replace: true });
      } else {
        setError(res.error || 'نام کاربری یا رمز عبور اشتباه است');
      }
    } catch {
      setError('خطا در اتصال به سرور');
    } finally {
      setLoading(false);
    }
  };

  if (checkingSession) {
    return (
      <div
        dir="rtl"
        role="status"
        aria-label="در حال بررسی نشست"
        className="min-h-[100dvh] bg-[var(--kh-bg-canvas)] flex items-center justify-center"
      >
        <Loader2 className="animate-spin text-[var(--kh-accent)]" size={28} />
      </div>
    );
  }

  return (
    <div
      dir="rtl"
      className="min-h-[100dvh] bg-[var(--kh-bg-canvas)] flex items-center justify-center px-4 py-8"
    >
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] mb-4">
            <Music size={30} className="text-[var(--kh-accent)]" aria-hidden />
          </div>
          <h1 className="text-2xl font-black text-[var(--kh-text-primary)]">پنل مدیر برنامه</h1>
          <p className="text-sm text-[var(--kh-text-secondary)] mt-1">مدیریت صفحه آرتیست خیمه</p>
        </div>

        <form onSubmit={handleSubmit} className="bg-[var(--kh-bg-elevated)] border border-[var(--kh-border-subtle)] rounded-2xl p-6 space-y-4 shadow-xl">
          <div>
            <label htmlFor="manager-username" className="block text-sm font-semibold text-[var(--kh-text-secondary)] mb-1.5">
              نام کاربری
            </label>
            <input
              id="manager-username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              inputMode="text"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="manager_username"
              className="w-full min-h-[44px] bg-[var(--kh-bg-surface)] border border-[var(--kh-border-default)] rounded-xl px-4 py-2.5 text-[var(--kh-text-primary)] text-sm outline-none focus:border-[var(--kh-accent)] transition-colors placeholder:text-[var(--kh-text-muted)] kh-ltr"
              disabled={loading}
            />
          </div>

          <div>
            <label htmlFor="manager-password" className="block text-sm font-semibold text-[var(--kh-text-secondary)] mb-1.5">
              رمز عبور
            </label>
            <div className="relative">
              <input
                id="manager-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                placeholder="••••••••"
                className="w-full min-h-[44px] bg-[var(--kh-bg-surface)] border border-[var(--kh-border-default)] rounded-xl pr-4 pl-12 py-2.5 text-[var(--kh-text-primary)] text-sm outline-none focus:border-[var(--kh-accent)] transition-colors placeholder:text-[var(--kh-text-muted)] kh-ltr"
                disabled={loading}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute left-0 top-1/2 -translate-y-1/2 flex h-[44px] w-[44px] items-center justify-center rounded-xl text-[var(--kh-text-muted)] hover:text-[var(--kh-text-primary)] transition-colors"
                aria-label={showPassword ? 'مخفی کردن رمز' : 'نمایش رمز'}
                aria-pressed={showPassword}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="bg-red-500/10 border border-red-500/25 rounded-xl px-4 py-3 text-red-300 text-sm text-center"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading || !username.trim() || !password}
            className="w-full min-h-[44px] bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] disabled:opacity-45 text-[var(--kh-accent-ink)] font-black rounded-xl py-2.5 text-sm transition-colors inline-flex items-center justify-center gap-2"
          >
            {loading ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                در حال ورود...
              </>
            ) : (
              'ورود به پنل'
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
