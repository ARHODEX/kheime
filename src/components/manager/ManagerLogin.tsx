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
        style={{ fontFamily: 'Vazirmatn, Vazir, system-ui, sans-serif', direction: 'rtl' }}
        className="min-h-screen bg-[#0a0f0e] flex items-center justify-center"
      >
        <Loader2 className="animate-spin text-teal-400" size={28} />
      </div>
    );
  }

  return (
    <div
      style={{ fontFamily: 'Vazirmatn, Vazir, system-ui, sans-serif', direction: 'rtl' }}
      className="min-h-screen bg-[#0a0f0e] flex items-center justify-center px-4"
    >
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-teal-500/10 border border-teal-500/20 mb-4">
            <Music size={30} className="text-teal-400" />
          </div>
          <h1 className="text-2xl font-black text-white">پنل مدیر برنامه</h1>
          <p className="text-sm text-gray-400 mt-1">مدیریت صفحه آرتیست خیمه</p>
        </div>

        <form onSubmit={handleSubmit} className="bg-[#111916] border border-white/10 rounded-2xl p-6 space-y-4 shadow-xl">
          <div>
            <label className="block text-sm font-semibold text-gray-300 mb-1.5">نام کاربری</label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              inputMode="text"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="manager_username"
              className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-white text-sm outline-none focus:border-teal-500/50 focus:bg-white/10 transition-colors placeholder:text-gray-600"
              style={{ direction: 'ltr', textAlign: 'left' }}
              disabled={loading}
            />
          </div>

          <div>
            <label className="block text-sm font-semibold text-gray-300 mb-1.5">رمز عبور</label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                placeholder="••••••••"
                className="w-full bg-white/5 border border-white/10 rounded-xl pr-4 pl-11 py-3 text-white text-sm outline-none focus:border-teal-500/50 focus:bg-white/10 transition-colors placeholder:text-gray-600"
                style={{ direction: 'ltr', textAlign: 'left' }}
                disabled={loading}
              />
              <button
                type="button"
                tabIndex={-1}
                onClick={() => setShowPassword((v) => !v)}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white transition-colors p-1"
                aria-label={showPassword ? 'مخفی کردن رمز' : 'نمایش رمز'}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          {error && (
            <div className="bg-red-500/10 border border-red-500/25 rounded-xl px-4 py-3 text-red-400 text-sm text-center">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading || !username.trim() || !password}
            className="w-full bg-teal-500 hover:bg-teal-400 disabled:bg-teal-500/30 disabled:text-teal-500/50 text-black font-black rounded-xl py-3 text-sm transition-colors inline-flex items-center justify-center gap-2"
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
