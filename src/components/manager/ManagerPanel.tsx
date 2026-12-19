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

const NAV: { id: Tab; label: string; icon: ReactNode; perm?: keyof ManagerPermissions }[] = [
  {
    id: 'dashboard', label: 'داشبورد',
    icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>,
  },
  {
    id: 'music', label: 'نواها', perm: 'uploadMusic',
    icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" strokeLinejoin="round" d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3"/></svg>,
  },
  {
    id: 'albums', label: 'آلبوم‌ها', perm: 'manageAlbums',
    icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/><path strokeLinecap="round" d="M12 3v3M12 18v3M3 12h3M18 12h3"/></svg>,
  },
  {
    id: 'namayeh', label: 'نمایه‌ها', perm: 'uploadNamayeh',
    icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="2" y="4" width="20" height="16" rx="2"/><path strokeLinecap="round" strokeLinejoin="round" d="M10 9l5 3-5 3V9z"/></svg>,
  },
  {
    id: 'profile', label: 'پروفایل', perm: 'editProfile',
    icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="8" r="4"/><path strokeLinecap="round" d="M4 20c0-4 3.6-7 8-7s8 3 8 7"/></svg>,
  },
  {
    id: 'analytics', label: 'آمار',
    icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" strokeLinejoin="round" d="M3 20h18M5 20V10m4 10V6m4 14V4m4 16v-6"/></svg>,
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
        if (!me.loggedIn) { navigate('/manager/login', { replace: true }); return; }
        setArtistUsername(me.artistUsername || '');
        setManagerUsername(me.managerUsername || '');
        setDisplayName(me.displayName || me.artistUsername || '');
        setPermissions(me.permissions || null);
      } catch {
        navigate('/manager/login', { replace: true });
      } finally { setChecking(false); }
    };
    void check();
  }, []);

  const handleLogout = async () => {
    await managerApi.logout();
    navigate('/manager/login', { replace: true });
  };

  if (checking) {
    return (
      <div dir="rtl" role="status" className="min-h-[100dvh] bg-[var(--kh-bg-canvas)] flex items-center justify-center">
        <div className="text-[var(--kh-text-secondary)] text-sm">در حال بارگذاری...</div>
      </div>
    );
  }

  const visibleTabs = NAV.filter((n) => !n.perm || !permissions || permissions[n.perm]);

  return (
    <div
      dir="rtl"
      className="min-h-[100dvh] bg-[var(--kh-bg-canvas)] text-[var(--kh-text-primary)] flex flex-col md:flex-row"
    >
      {/* Sidebar (desktop) */}
      <aside className="hidden md:flex flex-col w-60 bg-[var(--kh-bg-elevated)] border-l border-[var(--kh-border-subtle)] shrink-0 min-h-screen">
        <div className="p-5 border-b border-[var(--kh-border-subtle)]">
          <div className="text-xs text-[var(--kh-accent)] font-semibold mb-1">پنل مدیر برنامه</div>
          <div className="text-sm font-black text-[var(--kh-text-primary)] truncate">{displayName}</div>
          <div className="text-xs text-[var(--kh-text-muted)] mt-0.5 truncate kh-ltr text-right">@{artistUsername}</div>
          {managerUsername && (
            <div className="text-[11px] text-[var(--kh-text-muted)] mt-1 font-mono truncate kh-ltr text-right">ID: {managerUsername}</div>
          )}
        </div>
        <nav aria-label="منوی پنل مدیر برنامه" className="flex-1 p-3 space-y-1">
          {visibleTabs.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => setTab(n.id)}
              aria-current={tab === n.id ? 'page' : undefined}
              className={`w-full min-h-[42px] flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-semibold transition-colors text-right ${
                tab === n.id
                  ? 'bg-[var(--kh-accent-soft)] text-[var(--kh-accent)]'
                  : 'text-[var(--kh-text-secondary)] hover:text-[var(--kh-text-primary)] hover:bg-[var(--kh-bg-hover)]'
              }`}
            >
              {n.icon}
              {n.label}
            </button>
          ))}
        </nav>
        <div className="p-3 border-t border-[var(--kh-border-subtle)]">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full min-h-[42px] flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-semibold text-red-400/80 hover:text-red-300 hover:bg-red-500/10 transition-colors"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"/></svg>
            خروج
          </button>
        </div>
      </aside>

      {/* Main content */}
      <main className="flex-1 flex flex-col min-h-[100dvh]">
        {/* Top bar (mobile) */}
        <header className="md:hidden flex items-center justify-between px-4 py-2 border-b border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)] kh-safe-pt">
          <div className="min-w-0">
            <div className="text-sm font-black text-[var(--kh-text-primary)] truncate">{displayName}</div>
            <div className="text-xs text-[var(--kh-accent)] kh-ltr text-right">@{artistUsername}</div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-xs font-bold text-red-400/80 hover:text-red-300 transition-colors px-3 rounded-xl hover:bg-red-500/10"
          >
            خروج
          </button>
        </header>

        {/* Page title */}
        <div className="px-4 sm:px-6 pt-5 pb-2">
          <h1 className="text-lg font-black text-[var(--kh-text-primary)]">{NAV.find((n) => n.id === tab)?.label}</h1>
        </div>

        {/* Content */}
        <div className="flex-1 px-4 sm:px-6 pb-28 md:pb-8 overflow-y-auto">
          {tab === 'dashboard' && <DashboardTab artistUsername={artistUsername} />}
          {tab === 'music' && <MusicTab />}
          {tab === 'albums' && <AlbumsTab />}
          {tab === 'namayeh' && <NamayehTab />}
          {tab === 'profile' && <ProfileTab />}
          {tab === 'analytics' && <AnalyticsTab artistUsername={artistUsername} />}
        </div>
      </main>
      <Toaster position="top-center" theme="dark" closeButton richColors />

      {/* Bottom nav (mobile) */}
      <nav
        aria-label="ناوبری پایین پنل مدیر برنامه"
        className="md:hidden fixed bottom-0 left-0 right-0 bg-[var(--kh-bg-elevated)]/95 backdrop-blur-md border-t border-[var(--kh-border-subtle)] z-[var(--kh-z-nav)] overflow-x-auto"
      >
        <div className="flex items-stretch min-w-full px-1 py-1 pb-[calc(0.35rem+env(safe-area-inset-bottom))]">
        {visibleTabs.map((n) => (
          <button
            key={n.id}
            type="button"
            onClick={() => setTab(n.id)}
            aria-current={tab === n.id ? 'page' : undefined}
            className={`relative flex flex-1 min-w-[3.5rem] min-h-[48px] flex-col items-center justify-center gap-1 px-1 py-1.5 rounded-xl transition-colors ${
              tab === n.id ? 'text-[var(--kh-accent)]' : 'text-[var(--kh-text-muted)] hover:text-[var(--kh-text-secondary)]'
            }`}
          >
            {tab === n.id && (
              <span aria-hidden className="absolute top-0 h-0.5 w-6 rounded-full bg-[var(--kh-accent)]" />
            )}
            {n.icon}
            <span className="text-[10px] font-semibold leading-none whitespace-nowrap">{n.label}</span>
          </button>
        ))}
        </div>
      </nav>
    </div>
  );
}
