import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Toaster } from 'sonner';
import { managerApi, type ManagerPermissions } from './lib/managerApi';
import DashboardTab from './tabs/DashboardTab';
import MusicTab from './tabs/MusicTab';
import AlbumsTab from './tabs/AlbumsTab';
import NamayehTab from './tabs/NamayehTab';
import ProfileTab from './tabs/ProfileTab';
import AnalyticsTab from './tabs/AnalyticsTab';

type Tab = 'dashboard' | 'music' | 'albums' | 'namayeh' | 'profile' | 'analytics';

const NAV: {
  id: Tab;
  label: string;
  subtitle: string;
  icon: ReactNode;
  perm?: keyof ManagerPermissions;
}[] = [
  {
    id: 'dashboard',
    label: 'داشبورد',
    subtitle: 'خلاصه وضعیت آثار، آمار بازدید و فعالیت‌های اخیر',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </svg>
    ),
  },
  {
    id: 'music',
    label: 'نواها',
    subtitle: 'بارگذاری، ویرایش مشخصات و مدیریت متن نواها',
    perm: 'uploadMusic',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3"
        />
      </svg>
    ),
  },
  {
    id: 'albums',
    label: 'آلبوم‌ها',
    subtitle: 'سازمان‌دهی مجموعه‌ها و کاور آلبوم‌ها',
    perm: 'manageAlbums',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="3" />
        <path strokeLinecap="round" d="M12 3v3M12 18v3M3 12h3M18 12h3" />
      </svg>
    ),
  },
  {
    id: 'namayeh',
    label: 'نمایه‌ها',
    subtitle: 'مدیریت ویدیوهای کوتاه و اتصال به نواهای مداح',
    perm: 'uploadNamayeh',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <rect x="2" y="4" width="20" height="16" rx="2.5" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M10 9l5 3-5 3V9z" />
      </svg>
    ),
  },
  {
    id: 'profile',
    label: 'پروفایل',
    subtitle: 'تصویر، بنر، معرفی‌نامه و اطلاعات صفحه اختصاصی',
    perm: 'editProfile',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <circle cx="12" cy="8" r="4" />
        <path strokeLinecap="round" d="M4 20c0-4 3.6-7 8-7s8 3 8 7" />
      </svg>
    ),
  },
  {
    id: 'analytics',
    label: 'آمار',
    subtitle: 'عملکرد شنیداری و تعامل مخاطبان با آثار',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 20h18M5 20V10m4 10V6m4 14V4m4 16v-6" />
      </svg>
    ),
  },
];

export default function ManagerPanel() {
  const navigate = useNavigate();
  const [checking, setChecking] = useState(true);
  const [artistUsername, setArtistUsername] = useState('');
  const [managerUsername, setManagerUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [permissions, setPermissions] = useState<ManagerPermissions | null>(null);
  const [tab, setTab] = useState<Tab>('dashboard');

  useEffect(() => {
    const check = async () => {
      try {
        const me = await managerApi.me();
        if (!me.loggedIn) {
          navigate('/manager/login', { replace: true });
          return;
        }
        setArtistUsername(me.artistUsername || '');
        setManagerUsername(me.managerUsername || '');
        setDisplayName(me.displayName || me.artistUsername || '');
        setPermissions(me.permissions || null);
      } catch {
        navigate('/manager/login', { replace: true });
      } finally {
        setChecking(false);
      }
    };
    void check();
  }, [navigate]);

  const handleLogout = async () => {
    await managerApi.logout();
    navigate('/manager/login', { replace: true });
  };

  if (checking) {
    return (
      <div
        dir="rtl"
        role="status"
        className="min-h-[100dvh] bg-[var(--kh-bg-canvas)] flex flex-col items-center justify-center gap-3"
      >
        <div className="h-9 w-9 rounded-2xl border-2 border-[var(--kh-accent)]/30 border-t-[var(--kh-accent)] animate-spin" />
        <div className="text-[var(--kh-text-secondary)] text-sm font-medium">در حال بارگذاری پنل مدیر برنامه...</div>
      </div>
    );
  }

  const visibleTabs = NAV.filter((n) => !n.perm || !permissions || permissions[n.perm]);
  const activeMeta = NAV.find((n) => n.id === tab) || visibleTabs[0] || NAV[0];
  const initial = (displayName || artistUsername || 'خ').trim().charAt(0);

  return (
    <div
      dir="rtl"
      className="min-h-[100dvh] bg-[var(--kh-bg-canvas)] text-[var(--kh-text-primary)] flex flex-col md:flex-row"
    >
      {/* Sidebar (desktop & tablet landscape) */}
      <aside className="hidden md:flex flex-col w-56 lg:w-64 bg-[var(--kh-bg-elevated)]/95 backdrop-blur-md border-l border-[var(--kh-border-subtle)] shrink-0 sticky top-0 h-[100dvh]">
        <div className="p-4 lg:p-5 border-b border-[var(--kh-border-subtle)]">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-2xl bg-[var(--kh-accent-soft)] border border-[var(--kh-accent)]/25 text-[var(--kh-accent)] flex items-center justify-center text-base font-black shrink-0">
              {initial}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[10px] tracking-wide text-[var(--kh-accent)] font-bold">پنل مدیر برنامه</div>
              <div className="text-sm font-black text-[var(--kh-text-primary)] truncate mt-0.5">{displayName}</div>
              <div className="text-[11px] text-[var(--kh-text-muted)] truncate kh-ltr text-right">@{artistUsername}</div>
            </div>
          </div>
          {managerUsername ? (
            <div className="mt-3 px-2.5 py-1.5 rounded-xl bg-[var(--kh-bg-canvas)]/60 border border-[var(--kh-border-subtle)] flex items-center justify-between gap-2">
              <span className="text-[10px] text-[var(--kh-text-muted)]">شناسه مدیر</span>
              <span className="text-[11px] text-[var(--kh-text-secondary)] font-mono truncate kh-ltr">
                {managerUsername}
              </span>
            </div>
          ) : null}
        </div>

        <nav aria-label="منوی پنل مدیر برنامه" className="flex-1 p-3 space-y-1 overflow-y-auto">
          {visibleTabs.map((n) => {
            const active = tab === n.id;
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => setTab(n.id)}
                aria-current={active ? 'page' : undefined}
                className={`relative w-full min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition-all text-right ${
                  active
                    ? 'bg-[var(--kh-accent-soft)] text-[var(--kh-accent)] border border-[var(--kh-accent)]/20 shadow-sm'
                    : 'text-[var(--kh-text-secondary)] border border-transparent hover:text-[var(--kh-text-primary)] hover:bg-[var(--kh-bg-hover)]'
                }`}
              >
                {active ? (
                  <span
                    aria-hidden
                    className="absolute right-1.5 top-2.5 bottom-2.5 w-1 rounded-full bg-[var(--kh-accent)]"
                  />
                ) : null}
                <span className={active ? 'text-[var(--kh-accent)] mr-1' : 'text-[var(--kh-text-muted)] mr-1'}>
                  {n.icon}
                </span>
                <span className="truncate">{n.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-[var(--kh-border-subtle)] space-y-1.5">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="w-full min-h-[40px] flex items-center gap-2.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-[var(--kh-text-secondary)] hover:text-[var(--kh-text-primary)] hover:bg-[var(--kh-bg-hover)] transition-colors"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 10.5L12 3l9 7.5V20a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1v-9.5z" />
            </svg>
            بازگشت به خیمه
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full min-h-[40px] flex items-center gap-2.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-red-400/90 hover:text-red-300 hover:bg-red-500/10 transition-colors"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"
              />
            </svg>
            خروج از پنل
          </button>
        </div>
      </aside>

      {/* Main content */}
      <main className="flex-1 flex flex-col min-w-0 min-h-[100dvh]">
        {/* Mobile top header */}
        <header className="md:hidden sticky top-0 z-20 flex items-center justify-between gap-2 px-4 py-2.5 border-b border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)]/92 backdrop-blur-md kh-safe-pt">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-[var(--kh-accent-soft)] border border-[var(--kh-accent)]/25 text-[var(--kh-accent)] flex items-center justify-center text-sm font-black shrink-0">
              {initial}
            </div>
            <div className="min-w-0">
              <div className="text-sm font-black text-[var(--kh-text-primary)] truncate leading-tight">{displayName}</div>
              <div className="text-[11px] text-[var(--kh-accent)] kh-ltr text-right truncate">@{artistUsername}</div>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/')}
              aria-label="بازگشت به خیمه"
              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center text-[var(--kh-text-secondary)] hover:text-[var(--kh-text-primary)] rounded-xl hover:bg-[var(--kh-bg-hover)] transition-colors"
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 10.5L12 3l9 7.5V20a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1v-9.5z" />
              </svg>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="min-h-[38px] inline-flex items-center justify-center text-xs font-bold text-red-400/90 hover:text-red-300 transition-colors px-3 rounded-xl hover:bg-red-500/10"
            >
              خروج
            </button>
          </div>
        </header>

        {/* Unified responsive workspace header */}
        <div className="px-4 sm:px-6 lg:px-8 pt-5 pb-3 border-b border-[var(--kh-border-subtle)]/60 bg-[var(--kh-bg-elevated)]/25">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="h-10 w-10 rounded-xl bg-[var(--kh-accent-soft)] border border-[var(--kh-accent)]/20 text-[var(--kh-accent)] flex items-center justify-center shrink-0">
                {activeMeta.icon}
              </div>
              <div className="min-w-0">
                <h1 className="text-lg sm:text-xl font-black text-[var(--kh-text-primary)] tracking-tight leading-tight">
                  {activeMeta.label}
                </h1>
                <p className="text-xs text-[var(--kh-text-muted)] mt-0.5 leading-relaxed">
                  {activeMeta.subtitle}
                </p>
              </div>
            </div>

            {tab !== 'music' && (!permissions || permissions.uploadMusic) ? (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setTab('music')}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[var(--kh-accent)] text-[#041412] px-3.5 py-1.5 text-xs font-bold hover:opacity-90 transition-opacity shadow-sm"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14M5 12h14" />
                  </svg>
                  بارگذاری نوا
                </button>
              </div>
            ) : null}
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 px-4 sm:px-6 lg:px-8 py-5 pb-28 md:pb-10 overflow-y-auto">
          <div className="max-w-7xl mx-auto">
            {tab === 'dashboard' && <DashboardTab artistUsername={artistUsername} />}
            {tab === 'music' && <MusicTab />}
            {tab === 'albums' && <AlbumsTab />}
            {tab === 'namayeh' && <NamayehTab />}
            {tab === 'profile' && <ProfileTab />}
            {tab === 'analytics' && <AnalyticsTab artistUsername={artistUsername} />}
          </div>
        </div>
      </main>
      <Toaster position="top-center" theme="dark" closeButton richColors />

      {/* Bottom nav (mobile) */}
      <nav
        aria-label="ناوبری پایین پنل مدیر برنامه"
        className="md:hidden fixed bottom-0 left-0 right-0 bg-[var(--kh-bg-elevated)]/95 backdrop-blur-md border-t border-[var(--kh-border-subtle)] z-[var(--kh-z-nav)] overflow-x-auto"
      >
        <div className="flex items-stretch min-w-full px-1.5 py-1 pb-[calc(0.35rem+env(safe-area-inset-bottom))]">
          {visibleTabs.map((n) => {
            const active = tab === n.id;
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => setTab(n.id)}
                aria-current={active ? 'page' : undefined}
                className={`relative flex flex-1 min-w-[3.5rem] min-h-[50px] flex-col items-center justify-center gap-1 px-1 py-1.5 rounded-xl transition-colors ${
                  active
                    ? 'text-[var(--kh-accent)] bg-[var(--kh-accent-soft)]/50'
                    : 'text-[var(--kh-text-muted)] hover:text-[var(--kh-text-secondary)]'
                }`}
              >
                {active ? (
                  <span aria-hidden className="absolute top-0 h-0.5 w-7 rounded-full bg-[var(--kh-accent)]" />
                ) : null}
                {n.icon}
                <span className="text-[10px] font-semibold leading-none whitespace-nowrap">{n.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
