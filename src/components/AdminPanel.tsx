import React, { useState, useEffect, useRef } from 'react';
import { clearKhimeCaches } from '../lib/cacheReset';
import {
  Users,
  Search,
  Shield,
  LogOut,
  Settings,
  Activity,
  Database,
  Key,
  Edit3,
  Trash2,
  UserPlus,
  Music,
  Clock,
  Mail,
  Heart,
  Headphones,
  RefreshCw,
  Folder,
  TrendingUp,
  BarChart2,
  Plus,
  Bell,
  Info,
  AlertCircle,
  CheckCircle2,
  AlertTriangle,
  Send,
  XCircle,
  X,
  UploadCloud,
  MessageCircle,
  Eye,
  EyeOff,
  ListMusic,
  ChevronDown,
  ChevronRight,
  GripVertical,
  Cpu,
  Signal,
  Globe,
  BadgeCheck,
  Clapperboard,
  Coffee,
  Compass,
  ImagePlus,
  Archive,
  Radio,
  Menu,
  Command,
  ExternalLink,
  ChevronLeft,
} from 'lucide-react';
import { motion } from 'motion/react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { toast, Toaster } from 'sonner';
import Monitoring from './Monitoring';
import AdminLyricsPanel from './admin/AdminLyricsPanel';
import AdminMusicCatalog from './admin/AdminMusicCatalog';
import { AdminArtistsPanel } from './admin/AdminArtistsPanel';
import { AdminNamayehPanel } from './admin/AdminNamayehPanel';
import { AdminAnalyticsPanel } from './admin/AdminAnalyticsPanel';
import { AdminUsersPanel } from './admin/AdminUsersPanel';
import { AdminHomeExplorePanel } from './admin/AdminHomeExplorePanel';
import { AdminBackupPanel } from './admin/AdminBackupPanel';
import { AdminUserReportsPanel } from './admin/AdminUserReportsPanel';
import { AdminPromoSlidesPanel } from './admin/AdminPromoSlidesPanel';
import { AdminDonateLinkPanel } from './admin/AdminDonateLinkPanel';
import { AdminSeoPanel } from './admin/AdminSeoPanel';
import { AdminTelpatPanel } from './admin/AdminTelpatPanel';
import AdminPlaylistsWorkspace, { type DailyPlaylistEditorRow } from './admin/AdminPlaylistsWorkspace';
import {
  ALL_VALID_ADMIN_TABS,
  findAdminTabMeta,
  getVisibleWorkspaces,
  type AdminTabId,
} from './admin/ui/adminNavConfig';
import {
  AdminButton,
  AdminCommandPalette,
  AdminEmptyState,
  AdminLoadingState,
  AdminModal,
  AdminPageHeader,
  AdminSection,
  AdminStatStrip,
  adminInputClass,
  adminSelectClass,
  adminTextareaClass,
} from './admin/ui/AdminPrimitives';
import { stripPlaylistFlairFromName } from '../lib/suggestionLabels';
import { getStoredAccessToken } from '../lib/accessToken';
import {
  readinessLabelFa,
  readinessHintFa,
  onlineStatusFa,
  translateAnalyticsNote,
  translateVisitLogNote,
} from '../lib/adminPersian';

function adminFetch(input: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (!headers.has('X-Khime-Client')) headers.set('X-Khime-Client', 'web');
  if (!headers.has('X-Requested-With')) headers.set('X-Requested-With', 'XMLHttpRequest');
  return fetch(input, { ...init, headers, credentials: 'include', cache: 'no-store' });
}

function formatOnlineNowPlaying(song: unknown): string {
  if (song == null) return '';
  if (typeof song === 'string') return song.trim();
  if (typeof song === 'object') {
    const o = song as { title?: string; name?: string; artist?: string; path?: string };
    const title = String(o.title || o.name || '').trim();
    const artist = String(o.artist || '').trim();
    if (title && artist) return `${title} — ${artist}`;
    if (title) return title;
    const path = String(o.path || '').trim();
    if (path) {
      const base = path.split(/[/\\]/).pop();
      return (base || path).trim();
    }
  }
  return '';
}


function AdminUsersTab({ activeTab }: { activeTab: string }) {
  const [admins, setAdmins] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [newAdmin, setNewAdmin] = useState({ username: '', password: '' });
  const [newOwnerCredentials, setNewOwnerCredentials] = useState({
    currentPassword: '',
    username: '',
    password: '',
  });
  const [securityProfile, setSecurityProfile] = useState<{
    username: string;
    role: string;
    twoFactorEnabled: boolean;
  } | null>(null);
  const [twoFactorSetup, setTwoFactorSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [disable2faPassword, setDisable2faPassword] = useState('');
  const [sessions, setSessions] = useState<
    Array<{ sid: string; username: string; role: string; current: boolean; lastSeenAt: number; expiresAt: number | null }>
  >([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [adminPasswordTarget, setAdminPasswordTarget] = useState<string | null>(null);
  const [adminPasswordDraft, setAdminPasswordDraft] = useState('');
  const [adminPasswordBusy, setAdminPasswordBusy] = useState(false);

  useEffect(() => {
    if (activeTab === 'admins') {
      void loadAdmins();
      void loadSecurityProfile();
      void loadSessions();
    }
  }, [activeTab]);

  const loadAdmins = async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/admins');
      if (res.ok) {
        const data = await res.json();
        setAdmins(data.admins || []);
      }
    } finally {
      setLoading(false);
    }
  };

  const loadSecurityProfile = async () => {
    try {
      const res = await adminFetch('/api/admin/security/profile');
      if (!res.ok) return;
      const data = await res.json();
      setSecurityProfile(data);
      setNewOwnerCredentials((prev) => ({ ...prev, username: data.username || '' }));
    } catch {
      /* noop */
    }
  };

  const loadSessions = async () => {
    setSessionsLoading(true);
    try {
      const res = await adminFetch('/api/admin/security/sessions');
      if (!res.ok) return;
      const data = await res.json();
      setSessions(Array.isArray(data.sessions) ? data.sessions : []);
    } finally {
      setSessionsLoading(false);
    }
  };

  const addAdmin = async () => {
    if (!newAdmin.username || !newAdmin.password) return toast.error('نام کاربری و رمز را وارد کنید');
    try {
      const res = await adminFetch('/api/admin/admins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...newAdmin, role: 'limited' })
      });
      if (res.ok) {
        toast.success('مدیر اضافه شد');
        setNewAdmin({ username: '', password: '' });
        loadAdmins();
      } else {
        const d = await res.json();
        toast.error(d.error || 'ناموفق');
      }
    } catch {
      toast.error('خطای شبکه');
    }
  };

  const deleteAdmin = async (username: string) => {
    if (!confirm('حذف admin ' + username + '?')) return;
    try {
      const res = await adminFetch(`/api/admin/admins/${username}`, { method: 'DELETE' });
      if (res.ok) {
        toast.success('مدیر حذف شد');
        loadAdmins();
      } else {
        toast.error('ناموفق');
      }
    } catch {
      toast.error('خطای شبکه');
    }
  };

  const submitAdminPassword = async () => {
    if (!adminPasswordTarget) return;
    const password = adminPasswordDraft.trim();
    if (!password) {
      toast.error('رمز جدید را وارد کنید');
      return;
    }
    setAdminPasswordBusy(true);
    try {
      const res = await adminFetch(`/api/admin/admins/${adminPasswordTarget}/password`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password })
      });
      if (res.ok) {
        toast.success('رمز عبور به‌روز شد');
        setAdminPasswordTarget(null);
        setAdminPasswordDraft('');
      } else toast.error('تغییر رمز ناموفق بود');
    } catch {
      toast.error('خطای شبکه');
    } finally {
      setAdminPasswordBusy(false);
    }
  };

  const updateOwnerCredentials = async () => {
    if (!newOwnerCredentials.currentPassword) return toast.error('رمز فعلی را وارد کنید');
    if (!newOwnerCredentials.username && !newOwnerCredentials.password) {
      return toast.error('نام کاربری جدید یا رمز جدید را وارد کنید');
    }
    try {
      const res = await adminFetch('/api/admin/security/change-credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: newOwnerCredentials.currentPassword,
          newUsername: newOwnerCredentials.username,
          newPassword: newOwnerCredentials.password,
        }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.success('اطلاعات ورود با موفقیت به‌روز شد');
        setNewOwnerCredentials({ currentPassword: '', username: data?.username || '', password: '' });
        void loadAdmins();
        void loadSecurityProfile();
      } else {
        const d = await res.json();
        toast.error(d.error || 'ناموفق');
      }
    } catch {
      toast.error('خطای شبکه');
    }
  };

  const begin2faSetup = async () => {
    try {
      const res = await adminFetch('/api/admin/security/2fa/setup', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return toast.error(data.error || 'شروع راه‌اندازی ناموفق بود');
      setTwoFactorSetup({ secret: data.secret, otpauthUri: data.otpauthUri });
      setTwoFactorCode('');
    } catch {
      toast.error('خطای شبکه');
    }
  };

  const enable2fa = async () => {
    if (!twoFactorCode.trim()) return toast.error('کد ۲مرحله‌ای را وارد کنید');
    try {
      const res = await adminFetch('/api/admin/security/2fa/enable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: twoFactorCode.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return toast.error(data.error || 'فعال‌سازی ۲مرحله‌ای ناموفق بود');
      toast.success('تایید دو مرحله‌ای فعال شد');
      setTwoFactorSetup(null);
      setTwoFactorCode('');
      void loadSecurityProfile();
    } catch {
      toast.error('خطای شبکه');
    }
  };

  const disable2fa = async () => {
    if (!disable2faPassword.trim()) return toast.error('رمز فعلی را وارد کنید');
    if (!twoFactorCode.trim()) return toast.error('کد ۲مرحله‌ای را وارد کنید');
    try {
      const res = await adminFetch('/api/admin/security/2fa/disable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: disable2faPassword, code: twoFactorCode.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return toast.error(data.error || 'غیرفعال‌سازی ۲مرحله‌ای ناموفق بود');
      toast.success('تایید دو مرحله‌ای غیرفعال شد');
      setDisable2faPassword('');
      setTwoFactorCode('');
      void loadSecurityProfile();
    } catch {
      toast.error('خطای شبکه');
    }
  };

  const revokeSession = async (sid: string) => {
    try {
      const res = await adminFetch(`/api/admin/security/sessions/${encodeURIComponent(sid)}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return toast.error(data.error || 'خروج نشست ناموفق بود');
      toast.success('نشست بسته شد');
      void loadSessions();
    } catch {
      toast.error('خطای شبکه');
    }
  };

  const revokeOtherSessions = async () => {
    try {
      const res = await adminFetch('/api/admin/security/sessions/revoke-others', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return toast.error(data.error || 'ناموفق');
      toast.success(`${Number(data.removed || 0).toLocaleString('fa-IR')} نشست دیگر بسته شد`);
      void loadSessions();
    } catch {
      toast.error('خطای شبکه');
    }
  };

  if (activeTab !== 'admins') return null;

  return (
    <div className="max-w-[1280px] mx-auto space-y-6">
      <AdminPageHeader
        title="نقش‌های مدیر و امنیت"
        description="مدیریت حساب‌های مدیر محدود، اطلاعات ورود مالک، تأیید دو مرحله‌ای و نشست‌های فعال پیشخوان."
      />

      <AdminSection
        title="حساب‌های مدیریت"
        description={`${admins.length.toLocaleString('fa-IR')} حساب ثبت‌شده`}
        noPadding
      >
        {loading ? (
          <AdminLoadingState />
        ) : admins.length === 0 ? (
          <AdminEmptyState icon={<Shield size={28} />} title="حساب مدیری یافت نشد" />
        ) : (
          <div className="divide-y divide-[var(--kh-border-subtle)]">
            {admins.map((a) => (
              <div
                key={a.username}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5 hover:bg-white/[0.02] transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm text-[var(--kh-text-primary)] kh-ltr">{a.username}</span>
                    <span className="text-[11px] font-medium text-[var(--kh-text-muted)]">·</span>
                    <span
                      className={`text-xs font-semibold ${
                        a.role === 'owner' ? 'text-[var(--kh-accent-hover)]' : 'text-[var(--kh-text-secondary)]'
                      }`}
                    >
                      {a.role === 'owner' ? 'مالک کل' : 'مدیر محدود'}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--kh-text-muted)] mt-0.5 kh-num">
                    تاریخ ایجاد: {new Date(a.createdAt).toLocaleDateString('fa-IR')}
                  </p>
                </div>
                {a.role !== 'owner' && (
                  <div className="flex items-center gap-2">
                    <AdminButton
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setAdminPasswordDraft('');
                        setAdminPasswordTarget(a.username);
                      }}
                    >
                      بازنشانی رمز
                    </AdminButton>
                    <AdminButton variant="danger" size="sm" onClick={() => deleteAdmin(a.username)}>
                      حذف
                    </AdminButton>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </AdminSection>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <AdminSection
          title="افزودن مدیر محدود"
          description="مدیران محدود به آمار، وضعیت و بازخوردها دسترسی دارند اما تنظیمات اصلی را تغییر نمی‌دهند."
        >
          <div className="space-y-3">
            <div>
              <label htmlFor="new-admin-user" className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">
                نام کاربری
              </label>
              <input
                id="new-admin-user"
                type="text"
                placeholder="username"
                value={newAdmin.username}
                onChange={(e) => setNewAdmin({ ...newAdmin, username: e.target.value })}
                className={`${adminInputClass} kh-ltr`}
              />
            </div>
            <div>
              <label htmlFor="new-admin-pass" className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">
                رمز عبور
              </label>
              <input
                id="new-admin-pass"
                type="password"
                placeholder="••••••••"
                value={newAdmin.password}
                onChange={(e) => setNewAdmin({ ...newAdmin, password: e.target.value })}
                className={`${adminInputClass} kh-ltr`}
              />
            </div>
            <AdminButton variant="primary" className="w-full" onClick={addAdmin}>
              <UserPlus size={16} aria-hidden />
              افزودن مدیر
            </AdminButton>
          </div>
        </AdminSection>

        <AdminSection
          title="به‌روزرسانی اطلاعات مالک"
          description="برای تغییر امن نام کاربری یا رمز عبور مالک، رمز فعلی خود را وارد کنید."
        >
          <div className="space-y-3">
            <div>
              <label htmlFor="owner-current-pass" className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">
                رمز فعلی
              </label>
              <input
                id="owner-current-pass"
                type="password"
                placeholder="رمز فعلی"
                value={newOwnerCredentials.currentPassword}
                onChange={(e) => setNewOwnerCredentials({ ...newOwnerCredentials, currentPassword: e.target.value })}
                className={`${adminInputClass} kh-ltr`}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="owner-new-user" className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">
                  نام کاربری جدید
                </label>
                <input
                  id="owner-new-user"
                  type="text"
                  placeholder="نام کاربری جدید"
                  value={newOwnerCredentials.username}
                  onChange={(e) => setNewOwnerCredentials({ ...newOwnerCredentials, username: e.target.value })}
                  className={`${adminInputClass} kh-ltr`}
                />
              </div>
              <div>
                <label htmlFor="owner-new-pass" className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">
                  رمز جدید (اختیاری)
                </label>
                <input
                  id="owner-new-pass"
                  type="password"
                  placeholder="••••••••"
                  value={newOwnerCredentials.password}
                  onChange={(e) => setNewOwnerCredentials({ ...newOwnerCredentials, password: e.target.value })}
                  className={`${adminInputClass} kh-ltr`}
                />
              </div>
            </div>
            <AdminButton variant="secondary" className="w-full" onClick={updateOwnerCredentials}>
              <Key size={16} aria-hidden />
              به‌روزرسانی اطلاعات مالک
            </AdminButton>
          </div>
        </AdminSection>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <AdminSection
          title="تأیید دو مرحله‌ای (2FA)"
          description={`وضعیت فعلی: ${securityProfile?.twoFactorEnabled ? 'فعال' : 'غیرفعال'}`}
          actions={
            <span
              className={`text-xs font-semibold ${
                securityProfile?.twoFactorEnabled ? 'text-emerald-400' : 'text-amber-300'
              }`}
            >
              {securityProfile?.twoFactorEnabled ? 'محافظت‌شده' : 'غیرفعال'}
            </span>
          }
        >
          {!securityProfile?.twoFactorEnabled ? (
            <div className="space-y-3">
              <AdminButton variant="primary" onClick={begin2faSetup}>
                شروع فعال‌سازی 2FA
              </AdminButton>
              {twoFactorSetup ? (
                <div className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-canvas)] p-3.5 space-y-3">
                  <div>
                    <p className="text-[11px] font-medium text-[var(--kh-text-muted)]">کلید مخفی (Secret)</p>
                    <p className="mt-1 font-mono text-xs break-all text-[var(--kh-accent-hover)] kh-ltr">{twoFactorSetup.secret}</p>
                    <p className="mt-1 text-[11px] text-[var(--kh-text-muted)]">
                      این کلید را در Google Authenticator یا Authy اضافه کنید.
                    </p>
                  </div>
                  <AdminButton
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      navigator.clipboard.writeText(twoFactorSetup.otpauthUri);
                      toast.success('لینک otpauth کپی شد');
                    }}
                  >
                    کپی لینک otpauth
                  </AdminButton>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={twoFactorCode}
                    onChange={(e) => setTwoFactorCode(e.target.value)}
                    placeholder="کد ۶ رقمی"
                    className={`${adminInputClass} kh-ltr kh-num`}
                  />
                  <AdminButton variant="primary" onClick={enable2fa}>
                    تأیید و فعال‌سازی
                  </AdminButton>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="space-y-3">
              <input
                type="password"
                value={disable2faPassword}
                onChange={(e) => setDisable2faPassword(e.target.value)}
                placeholder="رمز فعلی"
                className={`${adminInputClass} kh-ltr`}
              />
              <input
                type="text"
                inputMode="numeric"
                value={twoFactorCode}
                onChange={(e) => setTwoFactorCode(e.target.value)}
                placeholder="کد ۶ رقمی اپلیکیشن"
                className={`${adminInputClass} kh-ltr kh-num`}
              />
              <AdminButton variant="danger" onClick={disable2fa}>
                غیرفعال‌سازی 2FA
              </AdminButton>
            </div>
          )}
        </AdminSection>

        <AdminSection
          title="نشست‌های فعال"
          description="مدیریت دستگاه‌های متصل به حساب مدیریت"
          actions={
            <AdminButton variant="secondary" size="sm" onClick={revokeOtherSessions}>
              خروج از سایر نشست‌ها
            </AdminButton>
          }
          noPadding
        >
          {sessionsLoading ? (
            <AdminLoadingState />
          ) : sessions.length === 0 ? (
            <AdminEmptyState title="نشستی ثبت نشده" />
          ) : (
            <div className="divide-y divide-[var(--kh-border-subtle)] max-h-72 overflow-y-auto">
              {sessions.map((s) => (
                <div key={s.sid} className="px-4 py-3 sm:px-5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-[13px] font-semibold text-[var(--kh-text-primary)] truncate kh-ltr">{s.username}</p>
                      {s.current ? (
                        <span className="text-[11px] font-medium text-[var(--kh-accent-hover)]">· نشست فعلی</span>
                      ) : null}
                    </div>
                    <p className="text-[11px] text-[var(--kh-text-muted)] mt-0.5 kh-num">
                      {new Date(s.lastSeenAt).toLocaleString('fa-IR')} · {s.role === 'owner' ? 'مالک' : 'محدود'}
                    </p>
                  </div>
                  <AdminButton
                    variant="danger"
                    size="sm"
                    disabled={s.current}
                    onClick={() => void revokeSession(s.sid)}
                  >
                    بستن
                  </AdminButton>
                </div>
              ))}
            </div>
          )}
        </AdminSection>
      </div>

      <AdminModal
        open={Boolean(adminPasswordTarget)}
        onClose={() => setAdminPasswordTarget(null)}
        title="رمز جدید مدیر"
        subtitle={<span className="kh-ltr">{adminPasswordTarget}</span>}
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setAdminPasswordTarget(null)}>
              انصراف
            </AdminButton>
            <AdminButton variant="primary" disabled={adminPasswordBusy} onClick={() => void submitAdminPassword()}>
              {adminPasswordBusy ? 'در حال ذخیره…' : 'ذخیره رمز'}
            </AdminButton>
          </>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitAdminPassword();
          }}
        >
          <label htmlFor="reset-admin-pw" className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">
            رمز عبور جدید
          </label>
          <input
            id="reset-admin-pw"
            type="password"
            autoComplete="new-password"
            value={adminPasswordDraft}
            onChange={(e) => setAdminPasswordDraft(e.target.value)}
            placeholder="••••••••"
            className={`${adminInputClass} kh-ltr`}
          />
        </form>
      </AdminModal>
    </div>
  );
}

const ADMIN_TAB_TITLE: Record<string, string> = {
  users: 'کاربران',
  analytics: 'آنالیز',
  artists: 'آرتیست‌ها',
  namayeh: 'نمایه‌ها',
  capacity: 'ظرفیت زنده',
  'music-catalog': 'مدیریت نوحه و مناجات',
  suggestions: 'پلی‌لیست‌ها',
  'home-explore': 'کاوش · صفحهٔ اصلی',
  'home-promo': 'اسلایدر پیشنهاد ویژه',
  donate: 'لینک دونیت',
  readiness: 'آمادگی راه‌اندازی',
  requests: 'درخواست‌های API',
  incidents: 'حوادث',
  notifications: 'اعلان‌ها',
  activity: 'گزارش فعالیت‌ها',
  monitoring: 'نظارت',
  backup: 'بکاپ دیتابیس',
  uploads: 'بارگذاری‌های کاربر',
  lyrics: 'مدیریت شعر',
  seo: 'سئو و گوگل',
  'user-reports': 'گزارش‌های کاربران',
  feedback: 'بازخوردها',
  settings: 'تنظیمات',
  admins: 'نقش‌های مدیر',
  referrals: 'کد معرفی',
  telpat: 'تِلپَت (هم‌شنوی زنده)',
};

const VALID_ADMIN_TABS = ALL_VALID_ADMIN_TABS;

export default function AdminPanel() {
  type AdminTab =
    | 'users'
    | 'artists'
    | 'namayeh'
    | 'home-explore'
    | 'home-promo'
    | 'donate'
    | 'capacity'
    | 'readiness'
    | 'analytics'
    | 'requests'
    | 'incidents'
    | 'activity'
    | 'monitoring'
    | 'backup'
    | 'user-reports'
    | 'settings'
    | 'referrals'
    | 'notifications'
    | 'uploads'
    | 'feedback'
    | 'suggestions'
    | 'music-catalog'
    | 'lyrics'
    | 'seo'
    | 'telpat'
    | 'admins';

  const location = useLocation();
  const navigate = useNavigate();

  const resolveAdminRouteState = (pathname: string, search: string): { tab: AdminTab; sub: 'artists' | 'managers' } => {
    const clean = pathname.replace(/^\/admin\/?/, '').split('/').filter(Boolean);
    const seg = (clean[0] || '').toLowerCase();
    const sp = new URLSearchParams(search);
    if (seg === 'managers') return { tab: 'artists', sub: 'managers' };
    if (seg === 'artists' && (clean[1]?.toLowerCase() === 'managers' || sp.get('subtab') === 'managers')) {
      return { tab: 'artists', sub: 'managers' };
    }
    if (VALID_ADMIN_TABS.has(seg)) {
      return { tab: seg as AdminTab, sub: 'artists' };
    }
    return { tab: 'users', sub: 'artists' };
  };

  const [artistsSubTab, setArtistsSubTabState] = useState<'artists' | 'managers'>(() =>
    resolveAdminRouteState(location.pathname, location.search).sub,
  );
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [adminRole, setAdminRole] = useState<'owner' | 'limited' | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [addUserOpen, setAddUserOpen] = useState(false);
  const [passwordTarget, setPasswordTarget] = useState<string | null>(null);
  const [passwordDraft, setPasswordDraft] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [usersRefreshSignal, setUsersRefreshSignal] = useState(0);
  const [activeTab, setActiveTabState] = useState<AdminTab>(() =>
    resolveAdminRouteState(location.pathname, location.search).tab,
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const adminMainScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key === 'Escape' && mobileMenuOpen) {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileMenuOpen]);

  const setActiveTab = (next: AdminTab) => {
    setActiveTabState(next);
    if (next === 'artists') {
      navigate(artistsSubTab === 'managers' ? '/admin/managers' : '/admin/artists');
    } else {
      navigate(`/admin/${next}`);
    }
  };

  const setArtistsSubTab = (sub: 'artists' | 'managers') => {
    setArtistsSubTabState(sub);
    if (activeTab === 'artists') {
      navigate(sub === 'managers' ? '/admin/managers' : '/admin/artists', { replace: true });
    }
  };

  useEffect(() => {
    if (!location.pathname.startsWith('/admin')) return;
    const { tab, sub } = resolveAdminRouteState(location.pathname, location.search);
    setActiveTabState(tab);
    setArtistsSubTabState(sub);
    if (location.pathname === '/admin' || location.pathname === '/admin/') {
      navigate('/admin/users', { replace: true });
    }
  }, [location.pathname, location.search, navigate]);

  useEffect(() => {
    adminMainScrollRef.current?.scrollTo({ top: 0, behavior: 'instant' });
    setMobileMenuOpen(false);
  }, [activeTab]);
  const [uploads, setUploads] = useState<any[]>([]);
  const [uploadsByDate, setUploadsByDate] = useState<Record<string, Record<string, number>>>({});
  const [uploadsLoading, setUploadsLoading] = useState(false);
  const [editingUpload, setEditingUpload] = useState<any | null>(null);
  const [editUploadSaving, setEditUploadSaving] = useState(false);
  const [editUploadTitle, setEditUploadTitle] = useState('');
  const [editUploadArtists, setEditUploadArtists] = useState('');

  type بازخوردهاEntry = {
    id: string;
    username: string;
    displayName?: string;
    message: string;
    userAgent?: string;
    createdAt: number;
    seen?: boolean;
  };
  const [feedback, setبازخوردها] = useState<بازخوردهاEntry[]>([]);
  const [feedbackLoading, setبازخوردهاLoading] = useState(false);
  const feedbackUnseen = feedback.filter((f) => !f.seen).length;
  const [notifications, setاعلان‌ها] = useState<any[]>([]);
  const [notifLoading, setNotifLoading] = useState(false);
  const [newNotif, setNewNotif] = useState({ title: '', message: '', type: 'info' });
  const [editingNotif, setEditingNotif] = useState<any>(null);
  const [logs, setLogs] = useState<any[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [fmPassword, setFmPassword] = useState('');
  const [fmPasswordConfigured, setFmPasswordConfigured] = useState(false);
  const [donateConfig, setDonateConfig] = useState<{enabled: boolean, url: string, label: string}>({ enabled: false, url: '', label: 'حمایت مالی' });
  type AppVersionConfig = {
    minVersion: { android: string; ios: string };
    latestVersion: { android: string; ios: string };
    updateUrl: { android: string; ios: string };
    message: string;
  };
  const emptyAppVersion: AppVersionConfig = { minVersion: { android: '', ios: '' }, latestVersion: { android: '', ios: '' }, updateUrl: { android: '', ios: '' }, message: '' };
  const [appVersionConfig, setAppVersionConfig] = useState<AppVersionConfig>(emptyAppVersion);
  const [appVersionSaving, setAppVersionSaving] = useState(false);
  const [configLoading, setConfigLoading] = useState(false);
  const [musicReindexBusy, setMusicReindexBusy] = useState(false);
  const [stats, setStats] = useState({
    totalUsers: 0,
    totalArtists: 0,
    preRegisteredCount: 0,
    onlineNowCount: 0,
    suspendedCount: 0,
    totalPlaylists: 0,
    totalLikes: 0,
    totalListenHours: 0,
    totalStorage: 0,
    freeStorage: 0,
  });
  const [lyricsEntryCount, setLyricsEntryCount] = useState<number | null>(null);
  const [preRegMobile, setPreRegMobile] = useState('');
  const [preRegName, setPreRegName] = useState('');
  const [preRegBusy, setPreRegBusy] = useState(false);

  type OnlineUserRow = {
    username: string;
    displayName?: string;
    profilePic?: string | null;
    status?: string;
    song?: unknown;
    ip?: string;
    socketId?: string;
    lastSeen?: number;
  };
  const [onlineUsers, setOnlineکاربران] = useState<OnlineUserRow[]>([]);
  const [onlineUsersLoading, setOnlineکاربرانLoading] = useState(false);

  const [readiness, setآمادگی] = useState<{ items: { id: string; label: string; ok: boolean; hint: string }[]; score: { passed: number; total: number } } | null>(null);
  const [requestMetrics, setRequestMetrics] = useState<any>(null);
  const [requestMetricsLoading, setRequestMetricsLoading] = useState(false);
  type VisitLogRow = { at: number; ip: string; userAgent: string; path: string; username: string | null };
  const [visitLogOpen, setVisitLogOpen] = useState(false);
  const [visitLogLoading, setVisitLogLoading] = useState(false);
  const [visitLogEntries, setVisitLogEntries] = useState<VisitLogRow[]>([]);
  const [visitLogNote, setVisitLogNote] = useState('');
  const [incidents, setحوادث] = useState<any[]>([]);
  const [healthSamples, setHealthSamples] = useState<any[]>([]);
  const [capacityStats, setCapacityStats] = useState<any>(null);
  const [broadcastMsg, setBroadcastMsg] = useState('');
  const [broadcastLevel, setBroadcastLevel] = useState<'warn' | 'critical'>('warn');

  const formatActivityLogInstant = (log: any) => {
    const raw = log?.timestamp ?? log?._at;
    let ms: number;
    if (typeof raw === 'number' && Number.isFinite(raw)) ms = raw;
    else if (raw instanceof Date) ms = raw.getTime();
    else if (raw && typeof raw === 'object' && '$date' in raw) {
      const inner = (raw as { $date?: string | number }).$date;
      ms = typeof inner === 'number' ? inner : Date.parse(String(inner ?? ''));
    } else if (typeof raw === 'string') ms = Date.parse(raw);
    else ms = NaN;
    const d = Number.isFinite(ms) ? new Date(ms) : null;
    return {
      label: d ? d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' }) : '—',
      iso: d ? d.toISOString() : '',
    };
  };

  useEffect(() => {
    let cancelled = false;
    void adminFetch('/api/auth/session?issueToken=0')
      .then(async (res) => {
        if (!res.ok) return null;
        return res.json();
      })
      .then((data) => {
        if (cancelled || !data?.authenticated || !data?.adminRole) return;
        setIsLoggedIn(true);
        setAdminRole(data.adminRole === 'owner' ? 'owner' : 'limited');
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isLoggedIn) return;

    loadStorageInfo();
    loadConfig();
    if (activeTab === 'activity') loadLogs();
    if (activeTab === 'notifications') loadاعلان‌ها();
    if (activeTab === 'uploads') loadUploads();
    if (activeTab === 'feedback') loadبازخوردها();
    if (activeTab === 'suggestions') loadSuggestionsAdmin();
    if (activeTab === 'requests') loadRequestMetrics();
    loadبازخوردها();
  }, [isLoggedIn, activeTab]);


  useEffect(() => {
    if (!isLoggedIn || activeTab !== 'capacity') return;
    let cancelled = false;
    const tick = async () => {
      setOnlineکاربرانLoading(true);
      try {
        const [o, s, h, lc] = await Promise.all([
          adminFetch('/api/admin/online-users'),
          adminFetch('/api/admin/system-stats'),
          adminFetch('/api/admin/health-timeline'),
          adminFetch('/api/admin/lyrics-count'),
        ]);
        if (cancelled) return;
        if (o.ok) {
          const d = await o.json();
          setOnlineکاربران(Array.isArray(d.users) ? d.users : []);
        }
        if (s.ok) setCapacityStats(await s.json());
        if (h.ok) {
          const hd = await h.json();
          setHealthSamples(Array.isArray(hd.samples) ? hd.samples : []);
        }
        if (lc.ok) {
          try {
            const ld = await lc.json();
            if (typeof ld.totalEntries === 'number') setLyricsEntryCount(ld.totalEntries);
          } catch {
            /* ignore */
          }
        }
      } catch (e) {
        console.error('ظرفیت poll failed', e);
      } finally {
        if (!cancelled) setOnlineکاربرانLoading(false);
      }
    };
    void tick();
    const id = window.setInterval(tick, 15000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [isLoggedIn, activeTab]);

  useEffect(() => {
    if (!isLoggedIn || activeTab !== 'readiness') return;
    void adminFetch('/api/admin/readiness').then(async (r) => {
      if (r.ok) setآمادگی(await r.json());
    });
  }, [isLoggedIn, activeTab]);

  useEffect(() => {
    if (!isLoggedIn || activeTab !== 'analytics' || !visitLogOpen) return;
    let cancelled = false;
    setVisitLogLoading(true);
    void adminFetch('/api/admin/visit-log?limit=500')
      .then(async (r) => {
        if (!r.ok) return;
        const d = await r.json();
        if (cancelled) return;
        setVisitLogNote(typeof d.note === 'string' ? d.note : '');
        setVisitLogEntries(Array.isArray(d.entries) ? d.entries : []);
      })
      .catch(() => {
        if (!cancelled) setVisitLogEntries([]);
      })
      .finally(() => {
        if (!cancelled) setVisitLogLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isLoggedIn, activeTab, visitLogOpen]);

  useEffect(() => {
    if (!isLoggedIn || activeTab !== 'incidents') return;
    void adminFetch('/api/admin/incidents').then(async (r) => {
      if (r.ok) {
        const d = await r.json();
        setحوادث(d.items || []);
      }
    });
  }, [isLoggedIn, activeTab]);

  useEffect(() => {
    if (!isLoggedIn) return;
    if (activeTab === 'users') setUsersRefreshSignal((n) => n + 1);
  }, [isLoggedIn, activeTab]);

  useEffect(() => {
    if (!isLoggedIn) return;
    const onVis = () => {
      if (document.visibilityState === 'visible' && activeTab === 'users') {
        setUsersRefreshSignal((n) => n + 1);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [isLoggedIn, activeTab]);

  const loadاعلان‌ها = async () => {
    setNotifLoading(true);
    try {
      const res = await adminFetch('/api/admin/notifications', {
        credentials: 'include',
        cache: 'no-store',
      });
      if (res.ok) {
        const data = await res.json();
        setاعلان‌ها(data.notifications || []);
      }
    } catch (err) {
      console.error('Failed to load notifications:', err);
    } finally {
      setNotifLoading(false);
    }
  };





  const handleCreateNotification = async () => {
    if (!newNotif.title || !newNotif.message) return alert('عنوان و پیام الزامی است');
    try {
      const res = await adminFetch('/api/admin/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newNotif)
      });
      if (res.ok) {
        setNewNotif({ title: '', message: '', type: 'info' });
        loadاعلان‌ها();
        toast.success('اعلان فرستاده شد. گوشی کاربرانی که اجازه داده‌اند زنگ می‌خورد.');
      } else {
        toast.error('ارسال اعلان ناموفق بود');
      }
    } catch (err) {
      toast.error('ارسال اعلان ناموفق بود');
    }
  };

  const handleUpdateNotification = async () => {
    if (!editingNotif) return;
    try {
      const res = await adminFetch(`/api/admin/notifications/${editingNotif.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editingNotif)
      });
      if (res.ok) {
        setEditingNotif(null);
        loadاعلان‌ها();
        alert('اعلان با موفقیت به‌روز شد');
      }
    } catch (err) {
      alert('به‌روزرسانی اعلان ناموفق بود');
    }
  };

  const handleDeleteNotification = async (id: string) => {
    if (!confirm('آیا از حذف این اعلان مطمئن هستید؟')) return;
    try {
      const res = await adminFetch(`/api/admin/notifications/${id}`, {
        method: 'DELETE'
      });
      if (res.ok) {
        loadاعلان‌ها();
      }
    } catch (err) {
      alert('حذف اعلان ناموفق بود');
    }
  };

  const handleResendNotification = async (id: string) => {
    try {
      const res = await adminFetch(`/api/admin/notifications/${id}/resend`, {
        method: 'POST'
      });
      if (res.ok) {
        toast.success('اعلان دوباره فرستاده شد و گوشی‌ها زنگ می‌خورند.');
      } else {
        toast.error('ارسال دوباره ناموفق بود');
      }
    } catch (err) {
      toast.error('ارسال دوباره ناموفق بود');
    }
  };

  const loadConfig = async () => {
    setConfigLoading(true);
    try {
      const res = await adminFetch('/api/admin/config');
      if (res.ok) {
        const data = await res.json();
        setFmPasswordConfigured(!!data.fmPasswordConfigured);
      }
      
      const donateRes = await adminFetch('/api/admin/donate-link');
      if (donateRes.ok) {
        const d = await donateRes.json();
        if (d.config) setDonateConfig(d.config);
      }

      const appVerRes = await adminFetch('/api/admin/app-version');
      if (appVerRes.ok) {
        const d = await appVerRes.json();
        if (d.config) {
          setAppVersionConfig({
            minVersion: { android: d.config.minVersion?.android || '', ios: d.config.minVersion?.ios || '' },
            latestVersion: { android: d.config.latestVersion?.android || '', ios: d.config.latestVersion?.ios || '' },
            updateUrl: { android: d.config.updateUrl?.android || '', ios: d.config.updateUrl?.ios || '' },
            message: d.config.message || '',
          });
        }
      }
    } catch (err) {
      console.error('Failed to load config:', err);
    } finally {
      setConfigLoading(false);
    }
  };



  const triggerMusicReindex = async () => {
    setMusicReindexBusy(true);
    try {
      const res = await adminFetch('/api/admin/music-reindex', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409) toast.message('Music index is already running');
      else if (res.ok) toast.success('بازسازی ایندکس موسیقی آغاز شد');
      else toast.error(typeof data.error === 'string' ? data.error : 'Could not start reindex');
    } finally {
      setMusicReindexBusy(false);
    }
  };

  const dailyRowsComparable = (rows: DailyPlaylistEditorRow[]) =>
    rows.map((r) => ({
      id: r.id.trim(),
      name: r.name.trim(),
      genres: [...r.genres].map((g) => g.trim()).filter(Boolean).sort(),
      trackCount: Math.max(1, Math.min(200, Number(r.trackCount) || 24)),
      paths: [...r.paths],
      sortMode: r.sortMode || 'manual',
      coverPath: r.coverPath ?? null,
      showOnHome: r.showOnHome,
      visible: r.visible !== false,
    }));

  const [suggestionsRefreshHours, setSuggestionsRefreshHours] = useState(1);
  const [suggestionsAutoPersist, setSuggestionsAutoPersist] = useState({
    dailyPlaylistCount: 10,
    dailyMinGenreTracks: 11,
    dailyTracksMin: 24,
    dailyTracksMax: 24,
  });
  const [dailyPlaylistRows, setDailyPlaylistRows] = useState<DailyPlaylistEditorRow[]>([]);
  const [savedPlaylistRowsSnapshot, setSavedPlaylistRowsSnapshot] = useState<DailyPlaylistEditorRow[]>([]);
  const [savedRefreshHoursSnapshot, setSavedRefreshHoursSnapshot] = useState(1);
  const [dailyRowsBaseline, setDailyRowsBaseline] = useState<string | null>(null);
  const [suggestionsNonce, setSuggestionsNonce] = useState(0);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [suggestionsSaving, setSuggestionsSaving] = useState(false);
  const [catalogGenres, setCatalogGenres] = useState<{ genre: string; count: number }[]>([]);
  const [dailyPreview, setDailyPreview] = useState<{ date: string; playlists: any[] } | null>(null);
  const [suggestionsMode, setSuggestionsMode] = useState<'custom' | 'auto'>('auto');
  const [musicCatalogTracks, setMusicCatalogTracks] = useState(0);

  const previewGenresFromPl = (p: any): string[] => {
    if (Array.isArray(p?.genres)) return p.genres.filter(Boolean);
    const g = p?.genre;
    if (typeof g === 'string' && g.includes(' + ')) return g.split(' + ').map((s: string) => s.trim()).filter(Boolean);
    if (typeof g === 'string' && g.trim()) return [g.trim()];
    return [];
  };

  const loadSuggestionsAdmin = async () => {
    setSuggestionsLoading(true);
    try {
      const res = await adminFetch('/api/admin/suggestions-config');
      if (!res.ok) throw new Error('bad');
      const data = await res.json();
      const c = data.config || {};
      const preview = data.preview && Array.isArray(data.preview.playlists) ? data.preview : null;
      const previewPls = preview?.playlists || [];
      setSuggestionsNonce(Number(c.cacheBustNonce) || 0);
      setCatalogGenres(Array.isArray(data.catalogGenres) ? data.catalogGenres : []);
      setDailyPreview(preview);
      setSuggestionsMode(data.suggestionsMode === 'custom' ? 'custom' : 'auto');
      setMusicCatalogTracks(Number(data.musicCatalogTracks) || 0);
      const mn = Number(c.dailyTracksMin) || 24;
      const mx = Number(c.dailyTracksMax) || mn;
      setSuggestionsAutoPersist({
        dailyPlaylistCount: Number(c.dailyPlaylistCount) || 10,
        dailyMinGenreTracks: Number(c.dailyMinGenreTracks) || 11,
        dailyTracksMin: mn,
        dailyTracksMax: mx,
      });
      setSuggestionsRefreshHours(Math.max(1, Math.round((Number(c.dailyRefreshMinutes) || 60) / 60)));
      const resolvedHours = Math.max(1, Math.round((Number(c.dailyRefreshMinutes) || 60) / 60));

      const custom = Array.isArray(c.customDailyPlaylists) ? c.customDailyPlaylists : [];
      let rows: DailyPlaylistEditorRow[];
      if (custom.length > 0) {
        rows = custom.map((p: any, i: number) => {
          let trackCount = 24;
          if (p.trackCount != null && Number.isFinite(Number(p.trackCount))) {
            trackCount = Math.max(1, Math.min(200, Math.floor(Number(p.trackCount))));
          } else if (p.trackMin === p.trackMax && p.trackMin != null && Number.isFinite(Number(p.trackMin))) {
            trackCount = Math.max(1, Math.min(200, Math.floor(Number(p.trackMin))));
          } else if (previewPls[i]?.trackCount != null) {
            trackCount = Math.max(1, Math.min(200, Math.floor(Number(previewPls[i].trackCount))));
          } else if (Array.isArray(previewPls[i]?.tracks)) {
            trackCount = Math.max(1, Math.min(200, previewPls[i].tracks.length));
          }
          const paths = Array.isArray(p.paths) ? p.paths.map((x: string) => String(x).trim()).filter(Boolean) : [];
          const sortMode =
            p.sortMode === 'newest' || p.sortMode === 'oldest' || p.sortMode === 'title' ? p.sortMode : 'manual';
          return {
            id: String(p.id || ''),
            name: stripPlaylistFlairFromName(String(p.name || '')),
            genres: Array.isArray(p.genres) ? p.genres.map((g: string) => String(g).trim()).filter(Boolean) : [],
            trackCount,
            paths,
            sortMode,
            coverPath: p.coverPath ?? previewPls[i]?.coverPath ?? null,
            coverBust: Number(c.cacheBustNonce) || 0,
            showOnHome: p.showOnHome !== false,
            visible: p.visible !== false,
            expanded: false,
            trackPickerOpen: false,
          };
        });
        setDailyRowsBaseline(null);
      } else {
        rows = previewPls.map((p: any, i: number) => {
          const name = stripPlaylistFlairFromName(String(p.name || ''));
          const slug = String(p.id || '').replace(/^daily:[^:]+:/, '') || `slot-${i}`;
          const trackCount = Math.max(
            1,
            Math.min(
              200,
              Math.floor(
                Number(p.trackCount) ||
                  (Array.isArray(p.tracks) ? p.tracks.length : 0) ||
                  24,
              ),
            ),
          );
          return {
            id: slug || `pl-${i}`,
            name: name || '',
            genres: previewGenresFromPl(p),
            trackCount: trackCount || 24,
            paths: [],
            sortMode: 'manual',
            coverPath: p.coverPath ?? null,
            coverBust: Number(c.cacheBustNonce) || 0,
            showOnHome: true,
            visible: true,
            expanded: false,
            trackPickerOpen: false,
          };
        });
        setDailyRowsBaseline(JSON.stringify(dailyRowsComparable(rows)));
      }
      setDailyPlaylistRows(rows);
      setSavedPlaylistRowsSnapshot(rows.map((r) => ({ ...r, genres: [...r.genres], paths: [...r.paths] })));
      setSavedRefreshHoursSnapshot(resolvedHours);
    } catch (err) {
      console.error(err);
      toast.error('خطا در بارگذاری تنظیمات پیشنهادات');
    } finally {
      setSuggestionsLoading(false);
    }
  };

  const hasUnsavedSuggestionsChanges =
    JSON.stringify(dailyRowsComparable(dailyPlaylistRows)) !==
      JSON.stringify(dailyRowsComparable(savedPlaylistRowsSnapshot)) ||
    suggestionsRefreshHours !== savedRefreshHoursSnapshot;

  const saveSuggestionsAdmin = async () => {
    const bad = dailyPlaylistRows.filter((r) => !r.name.trim());
    if (bad.length > 0) {
      toast.error('هر لیست‌پخش باید عنوان داشته باشد.');
      return;
    }
    const badSource = dailyPlaylistRows.filter((r) =>
      r.id !== 'latest-new-uploads' &&
      !r.id.startsWith('Playlists/') &&
      !r.id.startsWith('Albums/') &&
      r.genres.length === 0 &&
      r.paths.length === 0
    );
    if (badSource.length > 0) {
      toast.error('هر لیست‌پخش به سبک یا انتخاب دستی نوحه نیاز دارد.');
      return;
    }
    setSuggestionsSaving(true);
    try {
      const rowsMatchAutoTemplate =
        dailyRowsBaseline != null && JSON.stringify(dailyRowsComparable(dailyPlaylistRows)) === dailyRowsBaseline;
      const customDailyPlaylists = rowsMatchAutoTemplate
        ? []
        : dailyPlaylistRows.map((row) => ({
            id: row.id.trim() || `pl-${Date.now().toString(36)}`,
            name: row.name.trim(),
            genres: row.genres,
            trackCount: Math.max(1, Math.min(200, Number(row.trackCount) || 24)),
            ...(row.paths.length > 0 ? { paths: row.paths } : {}),
            sortMode: row.sortMode || 'manual',
            coverPath: row.coverPath ?? null,
            showOnHome: row.showOnHome,
            visible: row.visible !== false,
          }));
      const res = await adminFetch('/api/admin/suggestions-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cacheBustNonce: suggestionsNonce,
          dailyRefreshMinutes: Math.max(5, suggestionsRefreshHours * 60),
          dailyPlaylistCount: suggestionsAutoPersist.dailyPlaylistCount,
          dailyTracksMin: suggestionsAutoPersist.dailyTracksMin,
          dailyTracksMax: suggestionsAutoPersist.dailyTracksMax,
          dailyMinGenreTracks: suggestionsAutoPersist.dailyMinGenreTracks,
          customDailyPlaylists,
        }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => null);
        throw new Error(String(errBody?.error || errBody?.message || res.status));
      }
      const data = await res.json();
      setSuggestionsNonce(Number(data.config?.cacheBustNonce) || 0);
      toast.success(customDailyPlaylists.length ? 'ذخیره شد — پیشنهادهای صفحه اصلی پس از رفرش عادی به‌روز می‌شوند.' : 'ذخیره شد — همچنان از لیست‌پخش‌های روزانه خودکار استفاده می‌شود.');
      await loadSuggestionsAdmin();
    } catch (err) {
      console.error('[admin/suggestions-save]', err);
      toast.error(err instanceof Error && err.message !== 'bad' ? `ذخیره نشد: ${err.message}` : 'ذخیره نشد');
    } finally {
      setSuggestionsSaving(false);
    }
  };

  const uploadSuggestionCover = (rowIdx: number, file: File) => {
    const row = dailyPlaylistRows[rowIdx];
    const id = row?.id?.trim();
    if (!id) { toast.error('ابتدا شناسه ثابت لیست را وارد کنید'); return; }
    const form = new FormData();
    form.append('cover', file);
    form.append('id', id);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/admin/suggestions-config/playlist-cover?id=${encodeURIComponent(id)}`);
    xhr.withCredentials = true;
    const token = getStoredAccessToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.responseType = 'json';
    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable) {
        const pct = Math.round((e.loaded / e.total) * 100);
        toast.loading(`آپلود کاور… ${pct}%`, { id: `cover-upload-${id}` });
      }
    });
    xhr.onload = () => {
      toast.dismiss(`cover-upload-${id}`);
      if (xhr.status >= 200 && xhr.status < 300) {
        const data = (xhr.response || {}) as Record<string, unknown>;
        const nextCoverPath = (data?.coverPath as string) ?? null;
        const bust = Date.now();
        setDailyPlaylistRows((rows) =>
          rows.map((r, i) =>
            r.id.trim() === id || (i === rowIdx && r.id.trim() === id)
              ? { ...r, coverPath: nextCoverPath, coverBust: bust }
              : r,
          ),
        );
        if (!data?.pendingSave) {
          setSavedPlaylistRowsSnapshot((snap) =>
            snap.map((r) => (r.id.trim() === id ? { ...r, coverPath: nextCoverPath, coverBust: bust } : r)),
          );
        }
        toast.success(data?.pendingSave ? 'کاور بارگذاری شد — برای ثبت نهایی ذخیره کنید' : 'کاور آپلود و ذخیره شد');
      } else {
        const errMsg = String((xhr.response as Record<string, unknown>)?.error || '');
        toast.error(errMsg ? `آپلود کاور ناموفق بود (${errMsg})` : 'آپلود کاور ناموفق بود');
      }
    };
    xhr.onerror = () => { toast.dismiss(`cover-upload-${id}`); toast.error('آپلود کاور ناموفق بود'); };
    xhr.send(form);
  };

  const removeSuggestionCover = async (rowIdx: number) => {
    const row = dailyPlaylistRows[rowIdx];
    const id = row?.id?.trim();
    if (!id) return;
    try {
      const res = await adminFetch(`/api/admin/suggestions-config/playlist-cover?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('delete_failed');
      setDailyPlaylistRows((rows) =>
        rows.map((r) => (r.id.trim() === id ? { ...r, coverPath: null, coverBust: Date.now() } : r)),
      );
      setSavedPlaylistRowsSnapshot((snap) =>
        snap.map((r) => (r.id.trim() === id ? { ...r, coverPath: null } : r)),
      );
      toast.success('کاور حذف شد');
    } catch {
      toast.error('حذف کاور ناموفق بود');
    }
  };

  const refreshSuggestionsCache = async () => {
    try {
      const res = await adminFetch('/api/admin/suggestions-config/refresh', { method: 'POST' });
      if (!res.ok) throw new Error('bad');
      const data = await res.json();
      setSuggestionsNonce(Number(data.config?.cacheBustNonce) || 0);
      toast.success('حافظه پنهان تازه‌سازی شد');
      await loadSuggestionsAdmin();
    } catch {
      toast.error('تازه‌سازی ناموفق بود');
    }
  };

  const clearCustomPlaylistsAndSave = async () => {
    if (!confirm('بازگشت به لیست‌های خودکار؟ لیست سفارشی فعلی پاک می‌شود.')) return;
    try {
      const res = await adminFetch('/api/admin/suggestions-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cacheBustNonce: suggestionsNonce,
          dailyRefreshMinutes: Math.max(5, suggestionsRefreshHours * 60),
          dailyPlaylistCount: suggestionsAutoPersist.dailyPlaylistCount,
          dailyTracksMin: suggestionsAutoPersist.dailyTracksMin,
          dailyTracksMax: suggestionsAutoPersist.dailyTracksMax,
          dailyMinGenreTracks: suggestionsAutoPersist.dailyMinGenreTracks,
          customDailyPlaylists: [],
        }),
      });
      if (!res.ok) throw new Error('bad');
      toast.success('بازگشت به لیست‌های پخش روزانه خودکار');
      await loadSuggestionsAdmin();
    } catch {
      toast.error('بازنشانی نشد');
    }
  };

  const handleUpdateFmPassword = async (newPass?: string) => {
    const passwordToSet = newPass || fmPassword;
    if (!passwordToSet) return;
    try {
      const res = await adminFetch('/api/admin/update-fm-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPassword: passwordToSet })
      });
      if (res.ok) {
        setFmPassword('');
        setFmPasswordConfigured(true);
        toast.success('رمز فایل‌منیجر با موفقیت به‌روزرسانی شد');
      } else {
        const data = await res.json().catch(() => ({}));
        toast.error(data?.error || 'به‌روزرسانی رمز فایل‌منیجر ناموفق بود');
      }
    } catch (err) {
      toast.error('خطای شبکه هنگام به‌روزرسانی رمز فایل‌منیجر');
    }
  };

  const handleUpdateDonateLink = async () => {
    try {
      const res = await adminFetch('/api/admin/donate-link', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(donateConfig)
      });
      if (res.ok) {
        toast.success('تنظیمات حمایت مالی به‌روزرسانی شد');
      } else {
        toast.error('خطا در به‌روزرسانی حمایت مالی');
      }
    } catch (err) {
      console.error(err);
      toast.error('خطای شبکه');
    }
  };

  const handleUpdateAppVersion = async () => {
    setAppVersionSaving(true);
    try {
      const res = await adminFetch('/api/admin/app-version', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(appVersionConfig),
      });
      if (res.ok) {
        const d = await res.json().catch(() => ({}));
        if (d?.config) {
          setAppVersionConfig({
            minVersion: { android: d.config.minVersion?.android || '', ios: d.config.minVersion?.ios || '' },
            latestVersion: { android: d.config.latestVersion?.android || '', ios: d.config.latestVersion?.ios || '' },
            updateUrl: { android: d.config.updateUrl?.android || '', ios: d.config.updateUrl?.ios || '' },
            message: d.config.message || '',
          });
        }
        toast.success('تنظیمات نسخه اپلیکیشن ذخیره شد');
      } else {
        toast.error('خطا در ذخیره تنظیمات نسخه');
      }
    } catch (err) {
      console.error(err);
      toast.error('خطای شبکه');
    } finally {
      setAppVersionSaving(false);
    }
  };

  const loadStorageInfo = async () => {
    try {
      const res = await adminFetch('/api/storage-info');
      if (res.ok) {
        const data = await res.json();
        setStats(prev => ({
          ...prev,
          totalStorage: data.total,
          freeStorage: data.free
        }));
      }
    } catch (err) {}
  };

  const loadRequestMetrics = async () => {
    setRequestMetricsLoading(true);
    try {
      const res = await adminFetch('/api/admin/request-metrics?days=14');
      if (res.ok) setRequestMetrics(await res.json());
    } catch (e) {
      console.error('request metrics failed', e);
    } finally {
      setRequestMetricsLoading(false);
    }
  };

  const loadLogs = async () => {
    setLogsLoading(true);
    try {
      const res = await adminFetch('/api/admin/logs');
      if (res.ok) {
        const data = await res.json();
        setLogs(data.logs || []);
      }
    } catch (err) {
      console.error('Failed to load logs:', err);
    } finally {
      setLogsLoading(false);
    }
  };

  const loadUploads = async () => {
    setUploadsLoading(true);
    try {
      const res = await adminFetch('/api/admin/uploads');
      if (res.ok) {
        const data = await res.json();
        setUploads(data.uploads || []);
        setUploadsByDate(data.byDate || {});
      }
    } catch (err) {
      console.error('Failed to load uploads:', err);
    } finally {
      setUploadsLoading(false);
    }
  };

  const loadبازخوردها = async () => {
    setبازخوردهاLoading(true);
    try {
      const res = await adminFetch('/api/admin/feedback?limit=100');
      if (res.ok) {
        const data = await res.json();
        setبازخوردها(Array.isArray(data.entries) ? data.entries : []);
      }
    } catch (err) {
      console.error('Failed to load feedback:', err);
    } finally {
      setبازخوردهاLoading(false);
    }
  };

  const markبازخوردهاSeen = async (id: string) => {
    // Optimistic update first so the badge reacts immediately.
    setبازخوردها((prev) => prev.map((f) => (f.id === id ? { ...f, seen: true } : f)));
    try {
      const res = await adminFetch(`/api/admin/feedback/${encodeURIComponent(id)}/seen`, { method: 'POST' });
      if (!res.ok) {
        // Roll the optimistic update back if the server rejected it.
        setبازخوردها((prev) => prev.map((f) => (f.id === id ? { ...f, seen: false } : f)));
      }
    } catch (err) {
      console.error('Failed to mark feedback seen:', err);
      setبازخوردها((prev) => prev.map((f) => (f.id === id ? { ...f, seen: false } : f)));
    }
  };

  const deleteبازخوردها = async (id: string) => {
    if (!window.confirm('آیا این بازخورد حذف شود؟')) return;
    try {
      const res = await adminFetch(`/api/admin/feedback/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (res.ok) {
        setبازخوردها((prev) => prev.filter((f) => f.id !== id));
      } else {
        toast.error('خطا در حذف بازخورد');
      }
    } catch (err) {
      console.error('حذف feedback failed:', err);
      toast.error('خطا در حذف بازخورد');
    }
  };

  const deleteUploadedTrack = async (fileName: string) => {
    if (!window.confirm(`فایل «${fileName}» حذف شود؟ این مورد از پلی‌لیست عمومی نیز برداشته می‌شود.`)) return;
    try {
      const res = await adminFetch(`/api/admin/uploads/${encodeURIComponent(fileName)}`, { method: 'DELETE' });
      if (res.ok) {
        toast.success('آپلود حذف شد.');
        loadUploads();
      } else {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error || 'Failed to delete');
      }
    } catch (err) {
      console.error('حذف upload failed:', err);
      toast.error('خطا در حذف');
    }
  };

  const openUploadEditor = (u: any) => {
    setEditingUpload(u);
    setEditUploadTitle(String(u?.title || '').trim());
    setEditUploadArtists(String(u?.artist || '').trim());
  };

  const normalizeArtistsInput = (raw: string): string[] => {
    return String(raw || '')
      .split(/[,&،]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  };

  const saveUploadEdits = async () => {
    const u = editingUpload;
    if (!u) return;
    if (adminRole !== 'owner') return toast.error('فقط مدیر کل می‌تواند ویرایش کند');
    const relPath = String(u.path || `Playlists/Users-Musics/${u.fileName}` || '').trim();
    if (!relPath) return toast.error('مسیر ترک نامعتبر است');
    const artists = normalizeArtistsInput(editUploadArtists);
    const title = String(editUploadTitle || '').trim();
    setEditUploadSaving(true);
    try {
      const res = await adminFetch('/api/admin/catalog/track', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: relPath,
          metadata: {
            title: title || undefined,
            artist: (artists[0] || '').trim() || undefined,
            artists: artists.length ? artists : undefined,
          },
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error || 'save_failed');
      }
      await adminFetch('/api/admin/catalog/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: [relPath] }),
      });
      toast.success('روی فایل ذخیره شد و در اپ ثبت شد');
      setUploads((prev) =>
        prev.map((x) =>
          x?.fileName === u.fileName
            ? { ...x, title: title || x.title, artist: artists.join(' · ') || x.artist }
            : x,
        ),
      );
      setEditingUpload(null);
    } catch (e: any) {
      toast.error(e?.message || 'خطا در ذخیره');
    } finally {
      setEditUploadSaving(false);
    }
  };

  const uploadUploadedTrackCover = async (fileName: string, file: File) => {
    if (adminRole !== 'owner') return toast.error('فقط مدیر کل می‌تواند کاور بگذارد');
    const relPath = `Playlists/Users-Musics/${fileName}`;
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('path', relPath);
      const res = await adminFetch('/api/admin/catalog/cover', {
        method: 'POST',
        body: fd,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error || 'cover_upload_failed');
      }
      toast.success('کاور داخل فایل ذخیره شد');
    } catch (e: any) {
      toast.error(e?.message || 'آپلود کاور ناموفق بود');
    }
  };

  const handleLogin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const username = formData.get('username') as string;
    const password = formData.get('password') as string;
    const otpCode = String(formData.get('otpCode') || '').trim();

    try {
      const res = await adminFetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, otpCode })
      });
      if (res.ok) {
        const data = await res.json();
        setIsLoggedIn(true);
        setAdminRole(data.role);
        setUsersRefreshSignal((n) => n + 1);
      } else {
        const err = await res.json().catch(() => ({}));
        toast.error(err?.error || 'ورود ناموفق');
      }
    } catch (err) {
      console.error('Login failed:', err);
      toast.error('خطای شبکه در ورود');
    }
  };

  const handleLogout = () => {
    setIsLoggedIn(false);
    setAdminRole(null);
    void adminFetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    void clearKhimeCaches();
  };

  const submitPasswordReset = async () => {
    if (!passwordTarget) return;
    const newPassword = passwordDraft.trim();
    if (!newPassword) {
      toast.error('رمز جدید را وارد کنید');
      return;
    }
    setPasswordBusy(true);
    try {
      const res = await adminFetch(`/api/admin/users/${passwordTarget}/password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPassword })
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(typeof data.error === 'string' ? data.error : 'تغییر رمز ناموفق بود');
        return;
      }
      toast.success('رمز کاربر به‌روز شد');
      setPasswordTarget(null);
      setPasswordDraft('');
      setUsersRefreshSignal((n) => n + 1);
    } catch {
      toast.error('خطای شبکه هنگام تغییر رمز');
    } finally {
      setPasswordBusy(false);
    }
  };

  const confirmDeleteUser = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      const res = await adminFetch(`/api/admin/users/${deleteTarget}`, { method: 'DELETE' });
      if (!res.ok) {
        toast.error('حذف کاربر ناموفق بود');
        return;
      }
      toast.success('کاربر حذف شد');
      setDeleteTarget(null);
      setUsersRefreshSignal((n) => n + 1);
    } catch {
      toast.error('خطای شبکه هنگام حذف کاربر');
    } finally {
      setDeleteBusy(false);
    }
  };

  const submitPreRegister = async () => {
    const mobile = preRegMobile.trim();
    const displayName = preRegName.trim();
    if (!mobile || !displayName) {
      toast.error('شماره و نام را وارد کنید');
      return;
    }
    setPreRegBusy(true);
    try {
      const res = await adminFetch('/api/admin/users/pre-register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entries: [{ mobile, displayName }],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.results?.[0]?.ok) {
        toast.error(data.results?.[0]?.error || data.error || 'پیش‌ثبت‌نام ناموفق بود');
        return;
      }
      setPreRegMobile('');
      setPreRegName('');
      setAddUserOpen(false);
      toast.success('پیش‌ثبت‌نام انجام شد');
      setUsersRefreshSignal((n) => n + 1);
    } catch {
      toast.error('خطای شبکه هنگام پیش‌ثبت‌نام');
    } finally {
      setPreRegBusy(false);
    }
  };

  if (!isLoggedIn) {
    return (
      <div className="admin-shell min-h-[100dvh] bg-[var(--adm-bg-canvas)] flex items-center justify-center p-4" dir="rtl">
        <Toaster position="top-right" theme="dark" closeButton richColors />
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22 }}
          className="w-full max-w-sm bg-[var(--adm-bg-surface)] rounded-[var(--kh-radius-xl)] p-6 sm:p-7 border border-[var(--kh-border-subtle)] shadow-[var(--kh-shadow-lg)]"
        >
          <div className="flex items-center gap-3 mb-6">
            <div className="w-10 h-10 bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] rounded-[var(--kh-radius-md)] flex items-center justify-center shrink-0">
              <Shield size={20} className="text-[var(--kh-accent)]" aria-hidden />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-bold text-[var(--kh-text-primary)] leading-tight">پنل مدیریت خیمه</h1>
              <p className="text-xs text-[var(--kh-text-muted)] mt-0.5">ورود امن به پیشخوان سیستم</p>
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label htmlFor="admin-username" className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">
                نام کاربری
              </label>
              <input
                id="admin-username"
                name="username"
                type="text"
                required
                autoComplete="username"
                className={`${adminInputClass} min-h-[44px] kh-ltr`}
                placeholder="username"
              />
            </div>
            <div>
              <label htmlFor="admin-password" className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">
                رمز عبور
              </label>
              <input
                id="admin-password"
                name="password"
                type="password"
                required
                autoComplete="current-password"
                className={`${adminInputClass} min-h-[44px] kh-ltr`}
                placeholder="••••••••"
              />
            </div>
            <div>
              <label htmlFor="admin-otp" className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">
                کد دو مرحله‌ای <span className="text-[var(--kh-text-muted)]">(اختیاری)</span>
              </label>
              <input
                id="admin-otp"
                name="otpCode"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                className={`${adminInputClass} min-h-[44px] kh-ltr kh-num`}
                placeholder="123456"
              />
            </div>
            <AdminButton type="submit" variant="primary" className="w-full min-h-[44px] mt-2">
              ورود به پیشخوان
              <ChevronLeft size={16} aria-hidden />
            </AdminButton>
          </form>
        </motion.div>
      </div>
    );
  }

  const visibleWorkspaces = getVisibleWorkspaces(adminRole);
  const activeMeta = findAdminTabMeta(activeTab, adminRole);
  const currentWorkspace = activeMeta?.workspace || visibleWorkspaces[0];

  return (
    <div className="admin-shell h-dvh max-h-dvh min-h-0 bg-[var(--adm-bg-canvas)] text-[var(--kh-text-primary)] flex flex-col lg:flex-row overflow-hidden relative" dir="rtl">
      <Toaster position="top-right" theme="dark" closeButton richColors />
      <AdminCommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSelectTab={(tab) => setActiveTab(tab)}
        adminRole={adminRole}
        activeTab={activeTab}
      />

      {mobileMenuOpen ? (
        <button
          type="button"
          aria-label="بستن منوی کناری"
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 z-40 bg-black/65 backdrop-blur-[1px] lg:hidden"
        />
      ) : null}

      {/* Sidebar */}
      <aside
        aria-label="ناوبری پنل مدیریت"
        className={`fixed right-0 top-0 z-50 h-full w-[82vw] max-w-[17rem] min-h-0 bg-[var(--adm-bg-sidebar)] border-l border-[var(--kh-border-subtle)] flex flex-col shrink-0 transition-transform duration-200 lg:static lg:z-auto lg:w-[15rem] lg:max-w-none ${
          mobileMenuOpen ? 'translate-x-0' : 'translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-14 px-4 flex items-center justify-between gap-3 border-b border-[var(--kh-border-subtle)] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] rounded-[var(--kh-radius-sm)] flex items-center justify-center shrink-0">
              <Shield size={15} className="text-[var(--kh-accent)]" aria-hidden />
            </div>
            <div className="min-w-0">
              <span className="font-bold text-sm text-[var(--kh-text-primary)] tracking-tight block leading-none">
                خیمه
              </span>
              <span className="text-[11px] text-[var(--kh-text-muted)] block mt-0.5 leading-none">کنسول مدیریت</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden inline-flex h-9 w-9 items-center justify-center rounded-[var(--kh-radius-sm)] text-[var(--kh-text-secondary)] hover:bg-white/[0.06]"
            aria-label="بستن منو"
          >
            <X size={17} />
          </button>
        </div>

        <nav className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-2.5 py-3 space-y-0.5">
          {visibleWorkspaces.map((ws) => {
            const isCurrent = ws.tabs.some((t) => t.id === activeTab);
            const WsIcon = ws.icon;
            const badge = ws.id === 'community-hub' ? feedbackUnseen : 0;
            return (
              <button
                key={ws.id}
                type="button"
                aria-current={isCurrent ? 'page' : undefined}
                onClick={() => setActiveTab(ws.defaultTab)}
                className={`relative w-full min-h-[40px] lg:min-h-[36px] flex items-center gap-2.5 px-3 py-2 rounded-[var(--kh-radius-md)] text-[13px] transition-colors cursor-pointer ${
                  isCurrent
                    ? 'bg-white/[0.07] text-[var(--kh-text-primary)] font-semibold'
                    : 'text-[var(--kh-text-secondary)] hover:bg-white/[0.04] hover:text-[var(--kh-text-primary)] font-medium'
                }`}
              >
                {isCurrent ? (
                  <span
                    className="absolute right-0 top-2 bottom-2 w-[2.5px] rounded-full bg-[var(--kh-accent)]"
                    aria-hidden
                  />
                ) : null}
                <WsIcon
                  size={16}
                  className={`shrink-0 ${isCurrent ? 'text-[var(--kh-accent)]' : 'text-[var(--kh-text-muted)]'}`}
                  aria-hidden
                />
                <span className="truncate flex-1 text-right">{ws.label}</span>
                {badge > 0 ? (
                  <span className="text-[11px] font-bold text-rose-300 kh-num">{badge > 99 ? '99+' : badge.toLocaleString('fa-IR')}</span>
                ) : null}
              </button>
            );
          })}

          <div className="pt-2.5 mt-2.5 border-t border-[var(--kh-border-subtle)] space-y-0.5">
            <Link
              to="/files"
              className="w-full min-h-[40px] lg:min-h-[36px] flex items-center gap-2.5 px-3 py-2 text-[var(--kh-text-secondary)] hover:bg-white/[0.04] hover:text-[var(--kh-text-primary)] rounded-[var(--kh-radius-md)] transition-colors text-[13px] font-medium"
            >
              <Folder size={16} className="text-[var(--kh-text-muted)] shrink-0" aria-hidden />
              <span className="flex-1 truncate">فایلیفای</span>
              <ExternalLink size={12} className="text-[var(--kh-text-muted)] opacity-70 shrink-0" aria-hidden />
            </Link>
          </div>
        </nav>

        <div className="p-2.5 border-t border-[var(--kh-border-subtle)] shrink-0">
          <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-[var(--kh-radius-md)]">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[var(--kh-text-primary)] truncate">
                {adminRole === 'owner' ? 'مالک کل' : 'مدیر محدود'}
              </p>
              <p className="text-[11px] text-[var(--kh-text-muted)] truncate">حساب پیشخوان</p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              title="خروج از پیشخوان"
              aria-label="خروج از پیشخوان"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--kh-radius-sm)] text-[var(--kh-text-muted)] hover:bg-red-500/10 hover:text-red-300 transition-colors cursor-pointer"
            >
              <LogOut size={15} aria-hidden />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="min-w-0 min-h-0 flex-1 flex flex-col overflow-hidden">
        {/* Header */}
        <header className="h-14 shrink-0 bg-[var(--adm-bg-canvas)] border-b border-[var(--kh-border-subtle)] px-3 sm:px-5 lg:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface)] text-[var(--kh-text-primary)] hover:bg-[var(--adm-bg-hover)] transition-colors"
              aria-label="باز کردن منوی مدیریت"
            >
              <Menu size={18} />
            </button>

            <div className="flex items-center gap-1.5 min-w-0 text-[13px]">
              <span className="hidden sm:inline text-[var(--kh-text-muted)] truncate">
                {currentWorkspace?.label || 'مدیریت'}
              </span>
              <ChevronLeft size={14} className="hidden sm:inline text-[var(--kh-text-muted)] opacity-60 shrink-0" aria-hidden />
              <h1 className="font-semibold text-[var(--kh-text-primary)] truncate">
                {activeMeta?.tab.label || ADMIN_TAB_TITLE[activeTab] || 'پنل مدیریت'}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeTab === 'users' ? (
              <div className="relative hidden md:block w-56 lg:w-64">
                <Search
                  className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--kh-text-muted)]"
                  size={14}
                  aria-hidden
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="جستجوی کاربر…"
                  className="w-full h-8 rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface)] pr-8 pl-3 text-xs text-[var(--kh-text-primary)] placeholder:text-[var(--kh-text-muted)] outline-none focus:border-[var(--kh-accent)] transition-colors"
                />
              </div>
            ) : null}

            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="inline-flex h-8 items-center gap-2 rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface)] px-2.5 text-xs text-[var(--kh-text-muted)] hover:border-[var(--kh-border-default)] hover:text-[var(--kh-text-primary)] transition-colors cursor-pointer"
              aria-label="پرش سریع بین بخش‌ها (Ctrl+K)"
            >
              <Command size={13} aria-hidden />
              <span className="hidden sm:inline">پرش سریع</span>
              <kbd className="hidden md:inline text-[10px] font-mono border border-[var(--kh-border-subtle)] rounded px-1 py-0.5 kh-ltr">
                ⌘K
              </kbd>
            </button>
          </div>
        </header>

        {/* Unified Workspace Sub-tabs */}
        {currentWorkspace && currentWorkspace.tabs.length > 1 ? (
          <div
            className="admin-subtabs shrink-0 bg-[var(--adm-bg-canvas)] border-b border-[var(--kh-border-subtle)] px-3 sm:px-5 lg:px-6 flex items-center gap-1 overflow-x-auto"
            role="tablist"
            aria-label="زیربخش‌های مدیریت"
          >
            {currentWorkspace.tabs.map((sub) => {
              const isSubActive = sub.id === activeTab;
              const badge = sub.id === 'feedback' ? feedbackUnseen : 0;
              return (
                <button
                  key={sub.id}
                  type="button"
                  role="tab"
                  aria-selected={isSubActive}
                  onClick={() => setActiveTab(sub.id)}
                  className={`relative inline-flex min-h-[42px] items-center gap-1.5 px-3 py-2 text-[12.5px] whitespace-nowrap transition-colors cursor-pointer ${
                    isSubActive
                      ? 'text-[var(--kh-text-primary)] font-semibold'
                      : 'text-[var(--kh-text-muted)] hover:text-[var(--kh-text-secondary)] font-medium'
                  }`}
                >
                  <span>{sub.shortLabel || sub.label}</span>
                  {badge > 0 ? (
                    <span className="text-[10.5px] font-bold text-rose-300 kh-num">
                      {badge > 99 ? '99+' : badge.toLocaleString('fa-IR')}
                    </span>
                  ) : null}
                  {isSubActive ? (
                    <span
                      className="absolute bottom-0 right-2 left-2 h-[2px] rounded-full bg-[var(--kh-accent)]"
                      aria-hidden
                    />
                  ) : null}
                </button>
              );
            })}
          </div>
        ) : null}

        {/* Dashboard Content */}
        <div
          ref={adminMainScrollRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain bg-[var(--adm-bg-canvas)] p-4 sm:p-6 lg:p-7"
        >
          {activeTab === 'users' ? (
            <div className="max-w-[1440px] mx-auto space-y-6">
              <AdminUsersPanel
                adminFetch={adminFetch}
                adminRole={adminRole}
                searchQuery={searchQuery}
                onSearchQueryChange={setSearchQuery}
                stats={stats}
                onStatsUpdate={(patch) => setStats((prev) => ({ ...prev, ...patch }))}
                onNavigateTab={(tab) => setActiveTab(tab)}
                onOpenAddUser={() => setAddUserOpen(true)}
                onOpenPasswordReset={(username) => {
                  setPasswordDraft('');
                  setPasswordTarget(username);
                }}
                onOpenDeleteUser={(username) => setDeleteTarget(username)}
                refreshSignal={usersRefreshSignal}
              />

              {/* Balanced 3-Column System Quick Settings */}
              <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
                <AdminSection
                  title="رمز فایل‌منیجر"
                  description="برای قفل‌گشایی امن بخش مدیریت فایل‌ها استفاده می‌شود."
                  actions={
                    <span className={`text-xs font-semibold ${fmPasswordConfigured ? 'text-emerald-400' : 'text-amber-300'}`}>
                      {fmPasswordConfigured ? 'تنظیم‌شده' : 'تنظیم‌نشده'}
                    </span>
                  }
                >
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={fmPassword}
                      onChange={(e) => setFmPassword(e.target.value)}
                      className={`${adminInputClass} flex-1 min-w-0 kh-ltr`}
                      placeholder="حداقل ۱۰ کاراکتر"
                    />
                    <AdminButton variant="primary" onClick={() => handleUpdateFmPassword()}>
                      ذخیره
                    </AdminButton>
                  </div>
                </AdminSection>

                <AdminSection
                  title="حمایت مالی (Donate)"
                  description="دکمه و لینک پرداخت حمایت مالی در منوی اپلیکیشن."
                  actions={
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                      <span className="text-xs text-[var(--kh-text-secondary)]">فعال</span>
                      <div className="relative inline-flex items-center">
                        <input
                          type="checkbox"
                          checked={donateConfig.enabled}
                          onChange={(e) => setDonateConfig({ ...donateConfig, enabled: e.target.checked })}
                          className="sr-only peer"
                        />
                        <div className="w-9 h-5 bg-white/10 rounded-full peer peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-[var(--kh-accent)]" />
                      </div>
                    </label>
                  }
                >
                  <div className="space-y-2.5">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={donateConfig.label}
                        onChange={(e) => setDonateConfig({ ...donateConfig, label: e.target.value })}
                        className={`${adminInputClass} w-2/5`}
                        placeholder="عنوان دکمه"
                      />
                      <input
                        type="url"
                        value={donateConfig.url}
                        onChange={(e) => setDonateConfig({ ...donateConfig, url: e.target.value })}
                        className={`${adminInputClass} flex-1 min-w-0 kh-ltr`}
                        placeholder="https://zarinp.al/..."
                      />
                    </div>
                    <AdminButton variant="primary" className="w-full" onClick={handleUpdateDonateLink}>
                      ذخیره تنظیمات حمایت مالی
                    </AdminButton>
                  </div>
                </AdminSection>

                <AdminSection
                  title="نسخه اپلیکیشن موبایل"
                  description="حداقل نسخه مجاز در /api/app/version"
                >
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-medium text-[var(--kh-text-secondary)]">Android</p>
                        <input
                          type="text"
                          value={appVersionConfig.minVersion.android}
                          onChange={(e) =>
                            setAppVersionConfig({
                              ...appVersionConfig,
                              minVersion: { ...appVersionConfig.minVersion, android: e.target.value },
                            })
                          }
                          className={`${adminInputClass} min-h-[34px] py-1 text-xs kh-ltr kh-num`}
                          placeholder="حداقل (1.2.0)"
                        />
                        <input
                          type="text"
                          value={appVersionConfig.latestVersion.android}
                          onChange={(e) =>
                            setAppVersionConfig({
                              ...appVersionConfig,
                              latestVersion: { ...appVersionConfig.latestVersion, android: e.target.value },
                            })
                          }
                          className={`${adminInputClass} min-h-[34px] py-1 text-xs kh-ltr kh-num`}
                          placeholder="آخرین (1.3.0)"
                        />
                        <input
                          type="url"
                          value={appVersionConfig.updateUrl.android}
                          onChange={(e) =>
                            setAppVersionConfig({
                              ...appVersionConfig,
                              updateUrl: { ...appVersionConfig.updateUrl, android: e.target.value },
                            })
                          }
                          className={`${adminInputClass} min-h-[34px] py-1 text-xs kh-ltr`}
                          placeholder="لینک دانلود"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-medium text-[var(--kh-text-secondary)]">iOS</p>
                        <input
                          type="text"
                          value={appVersionConfig.minVersion.ios}
                          onChange={(e) =>
                            setAppVersionConfig({
                              ...appVersionConfig,
                              minVersion: { ...appVersionConfig.minVersion, ios: e.target.value },
                            })
                          }
                          className={`${adminInputClass} min-h-[34px] py-1 text-xs kh-ltr kh-num`}
                          placeholder="حداقل (1.2.0)"
                        />
                        <input
                          type="text"
                          value={appVersionConfig.latestVersion.ios}
                          onChange={(e) =>
                            setAppVersionConfig({
                              ...appVersionConfig,
                              latestVersion: { ...appVersionConfig.latestVersion, ios: e.target.value },
                            })
                          }
                          className={`${adminInputClass} min-h-[34px] py-1 text-xs kh-ltr kh-num`}
                          placeholder="آخرین (1.3.0)"
                        />
                        <input
                          type="url"
                          value={appVersionConfig.updateUrl.ios}
                          onChange={(e) =>
                            setAppVersionConfig({
                              ...appVersionConfig,
                              updateUrl: { ...appVersionConfig.updateUrl, ios: e.target.value },
                            })
                          }
                          className={`${adminInputClass} min-h-[34px] py-1 text-xs kh-ltr`}
                          placeholder="لینک دانلود"
                        />
                      </div>
                    </div>
                    <input
                      type="text"
                      value={appVersionConfig.message}
                      onChange={(e) => setAppVersionConfig({ ...appVersionConfig, message: e.target.value })}
                      className={`${adminInputClass} min-h-[34px] py-1 text-xs`}
                      placeholder="پیام آپدیت اختیاری…"
                    />
                    <AdminButton
                      variant="secondary"
                      className="w-full"
                      onClick={handleUpdateAppVersion}
                      disabled={appVersionSaving}
                    >
                      {appVersionSaving ? 'در حال ذخیره…' : 'ذخیره تنظیمات نسخه'}
                    </AdminButton>
                  </div>
                </AdminSection>
              </div>
            </div>
          ) : activeTab === 'capacity' ? (
            <div className="max-w-[1440px] mx-auto space-y-6">
              <AdminPageHeader
                title="ظرفیت زنده"
                description="پایش لحظه‌ای اتصال‌های همزمان، حافظه و وضعیت پردازنده سرور"
                meta={lyricsEntryCount !== null ? `تعداد شعر در پایگاه داده: ${lyricsEntryCount.toLocaleString('fa-IR')}` : undefined}
              />

              <AdminStatStrip
                cols={3}
                items={[
                  {
                    label: 'اتصال‌های زنده',
                    value: onlineUsersLoading ? '…' : onlineUsers.length.toLocaleString('fa-IR'),
                    hint: 'به‌روزرسانی هر ۵ ثانیه',
                    tone: 'accent',
                  },
                  {
                    label: 'حافظه ماشین (RSS)',
                    value: capacityStats?.memory ? (
                      <span className="kh-ltr inline-block">
                        {(capacityStats.memory.used / (1024 * 1024)).toFixed(0)} MB
                      </span>
                    ) : '—',
                    hint: capacityStats?.memory
                      ? `${Number(capacityStats.memory.usagePercent || 0).toFixed(1)}٪ از رم سرور`
                      : 'در انتظار نمونه‌گیری',
                  },
                  {
                    label: 'وضعیت CPU سرور',
                    value: capacityStats?.cpu ? `${Number(capacityStats.cpu.usagePercent || 0).toFixed(0)}%` : '—',
                    hint: 'جزئیات بیشتر در بخش نظارت سرور',
                  },
                ]}
              />

              <AdminSection
                title="آنلاین اکنون"
                description={
                  onlineUsersLoading
                    ? 'در حال به‌روزرسانی…'
                    : `${onlineUsers.length.toLocaleString('fa-IR')} اتصال فعال`
                }
                noPadding
              >
                <div className="overflow-x-auto max-h-[360px] overflow-y-auto">
                  <table className="admin-stack w-full text-right">
                    <thead>
                      <tr className="text-[var(--kh-text-muted)] text-xs bg-black/20 sticky top-0 border-b border-[var(--kh-border-subtle)]">
                        <th className="py-2.5 px-5">کاربر</th>
                        <th className="py-2.5 px-5">وضعیت</th>
                        <th className="py-2.5 px-5">در حال پخش</th>
                        <th className="py-2.5 px-5">IP</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--kh-border-subtle)]">
                      {onlineUsers.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-12 text-center text-[var(--kh-text-muted)] text-sm">
                            اتصال فعالی نیست.
                          </td>
                        </tr>
                      ) : (
                        onlineUsers.map((u) => {
                          const nowPlaying = formatOnlineNowPlaying(u.song);
                          return (
                            <tr key={u.socketId || `${u.username}-${u.ip}`} className="hover:bg-white/[0.025] transition-colors">
                              <td className="py-3 px-5" data-label="کاربر">
                                <div className="font-semibold text-[var(--kh-text-primary)] text-[13px]">{u.displayName || u.username}</div>
                                <div className="text-[11px] text-[var(--kh-text-muted)] font-mono kh-ltr">@{u.username}</div>
                              </td>
                              <td className="py-3 px-5" data-label="وضعیت">
                                <span className="text-xs font-medium text-[var(--kh-accent-hover)]">{onlineStatusFa(u.status)}</span>
                              </td>
                              <td className="py-3 px-5 text-[13px] text-[var(--kh-text-secondary)] max-w-xs truncate" data-label="در حال پخش" title={nowPlaying}>
                                {nowPlaying || <span className="text-[var(--kh-text-muted)]">—</span>}
                              </td>
                              <td className="py-3 px-5 text-xs font-mono text-[var(--kh-text-muted)] kh-ltr" data-label="IP">{u.ip || '—'}</td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </AdminSection>

              <AdminSection title="سلامت فرایند" description="نمونه‌برداری خودکار هر ۳۰ ثانیه" noPadding>
                <div className="overflow-x-auto max-h-60 overflow-y-auto text-xs font-mono">
                  <table className="admin-stack w-full text-right text-[var(--kh-text-secondary)]">
                    <thead>
                      <tr className="text-[var(--kh-text-muted)] text-[11px] bg-black/20 border-b border-[var(--kh-border-subtle)] sticky top-0">
                        <th className="py-2.5 px-4">زمان</th>
                        <th className="py-2.5 px-4">RSS (MB)</th>
                        <th className="py-2.5 px-4">Heap (MB)</th>
                        <th className="py-2.5 px-4">سوکت‌ها</th>
                        <th className="py-2.5 px-4">اتاق‌های تلپت</th>
                        <th className="py-2.5 px-4">RSS/میزبان</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--kh-border-subtle)]">
                      {healthSamples.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center font-sans text-xs text-[var(--kh-text-muted)]">
                            هنوز نمونه‌ای ثبت نشده — تا ۳۰ ثانیه پس از راه‌اندازی سرور صبر کنید.
                          </td>
                        </tr>
                      ) : (
                        healthSamples.slice(-24).reverse().map((s) => (
                          <tr key={s.t} className="hover:bg-white/[0.02]">
                            <td className="py-2 px-4 whitespace-nowrap kh-num">{new Date(s.t).toLocaleTimeString('fa-IR')}</td>
                            <td className="py-2 px-4 kh-num">{(s.rss / (1024 * 1024)).toFixed(0)}</td>
                            <td className="py-2 px-4 kh-num">{(s.heapUsed / (1024 * 1024)).toFixed(0)}</td>
                            <td className="py-2 px-4 kh-num">{s.onlineSockets}</td>
                            <td className="py-2 px-4 kh-num">{typeof (s as any).activeRooms === 'number' ? (s as any).activeRooms : '—'}</td>
                            <td className="py-2 px-4 kh-num">{(Number(s.rssVsMachine || 0) * 100).toFixed(1)}%</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </AdminSection>

              <AdminSection
                title="پیام همگانی لحظه‌ای"
                description="پیام کوتاه برای کاربران متصل در اپلیکیشن (حداقل ۵ دقیقه فاصله بین ارسال‌ها)."
              >
                <div className="space-y-3">
                  <textarea
                    value={broadcastMsg}
                    onChange={(e) => setBroadcastMsg(e.target.value)}
                    rows={3}
                    className={adminTextareaClass}
                    placeholder="پیام کوتاه (حداکثر ۴۲۰ کاراکتر)"
                  />
                  <div className="flex flex-wrap items-center gap-2.5">
                    <select
                      value={broadcastLevel}
                      onChange={(e) => setBroadcastLevel(e.target.value as 'warn' | 'critical')}
                      className={adminSelectClass}
                    >
                      <option value="warn">هشدار</option>
                      <option value="critical">بحرانی</option>
                    </select>
                    <AdminButton
                      variant="primary"
                      onClick={async () => {
                        const res = await adminFetch('/api/admin/broadcast-capacity', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ message: broadcastMsg, level: broadcastLevel }),
                        });
                        const data = await res.json().catch(() => ({}));
                        if (res.ok) {
                          toast.success('پیام همگانی ارسال شد');
                          setBroadcastMsg('');
                        } else {
                          toast.error(data.error || 'ارسال پیام همگانی ناموفق بود');
                        }
                      }}
                    >
                      ارسال همگانی
                    </AdminButton>
                  </div>
                </div>
              </AdminSection>
            </div>
          ) : activeTab === 'readiness' ? (
            <div className="max-w-3xl mx-auto space-y-5">
              <AdminPageHeader
                title="آمادگی راه‌اندازی"
                description="بررسی خودکار تنظیمات رایج production روی سرور. این فهرست جایگزین ممیزی امنیتی کامل نیست."
                meta={
                  readiness
                    ? `${readiness.score.passed.toLocaleString('fa-IR')} از ${readiness.score.total.toLocaleString('fa-IR')} موفق`
                    : undefined
                }
              />
              {!readiness ? (
                <AdminSection><AdminLoadingState /></AdminSection>
              ) : (
                <>
                  <AdminSection noPadding>
                    <ul className="divide-y divide-[var(--kh-border-subtle)]">
                      {readiness.items.map((it) => (
                        <li key={it.id} className="flex items-start gap-3 px-4 py-3.5 sm:px-5">
                          {it.ok ? (
                            <CheckCircle2 className="text-emerald-400 shrink-0 mt-0.5" size={16} aria-hidden />
                          ) : (
                            <AlertCircle className="text-amber-300 shrink-0 mt-0.5" size={16} aria-hidden />
                          )}
                          <div className="min-w-0">
                            <p className="font-semibold text-[var(--kh-text-primary)] text-[13px]">
                              {readinessLabelFa(it.id, it.label)}
                            </p>
                            <p className="text-xs text-[var(--kh-text-muted)] mt-0.5 leading-relaxed">
                              {readinessHintFa(it.id, it.hint)}
                            </p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </AdminSection>
                  <AdminSection
                    title="ایندکس کتابخانه موسیقی"
                    description="اگر فایل صوتی جدید اضافه شده و خودکار ایندکس نشده، پوشه موسیقی را دوباره اسکن کنید."
                    actions={
                      <AdminButton
                        variant="primary"
                        disabled={musicReindexBusy}
                        onClick={() => void triggerMusicReindex()}
                      >
                        <RefreshCw size={14} className={musicReindexBusy ? 'animate-spin' : ''} aria-hidden />
                        {musicReindexBusy ? 'در حال شروع…' : 'بازسازی ایندکس موسیقی'}
                      </AdminButton>
                    }
                  >
                    <p className="text-xs text-[var(--kh-text-muted)]">
                      فرآیند بازسازی در پس‌زمینه سرور اجرا می‌شود و بدون قطع سرویس پخش انجام می‌گیرد.
                    </p>
                  </AdminSection>
                </>
              )}
            </div>
          ) : activeTab === 'analytics' ? (
            <div className="max-w-[1440px] mx-auto space-y-6">
              <AdminAnalyticsPanel adminFetch={adminFetch} />
              <div className="rounded-[var(--kh-radius-lg)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface)] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setVisitLogOpen((v) => !v)}
                  className="w-full flex items-center justify-between gap-3 px-4 py-3.5 sm:px-5 text-right hover:bg-white/[0.025] transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {visitLogOpen ? (
                      <ChevronDown size={15} className="text-[var(--kh-text-muted)] shrink-0" />
                    ) : (
                      <ChevronRight size={15} className="text-[var(--kh-text-muted)] shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-[var(--kh-text-primary)]">لاگ IP بازدید</p>
                      <p className="text-[11px] text-[var(--kh-text-muted)] truncate">
                        جزئیات بازدید پوسته برای بررسی کمپین
                      </p>
                    </div>
                  </div>
                  <Globe size={15} className="text-[var(--kh-accent)] shrink-0" aria-hidden />
                </button>
                {visitLogOpen ? (
                  <div className="border-t border-[var(--kh-border-subtle)] px-4 py-3.5 bg-[var(--adm-bg-canvas)]">
                    <p className="text-[11px] text-[var(--kh-text-muted)] mb-2.5">{translateVisitLogNote(visitLogNote)}</p>
                    {visitLogLoading ? (
                      <AdminLoadingState />
                    ) : visitLogEntries.length === 0 ? (
                      <AdminEmptyState title="هنوز موردی ثبت نشده" />
                    ) : (
                      <div className="max-h-[28rem] overflow-y-auto overflow-x-auto rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)]">
                        <table className="admin-stack w-full text-right text-xs whitespace-nowrap">
                          <thead className="text-[11px] text-[var(--kh-text-muted)] bg-black/30 sticky top-0 border-b border-[var(--kh-border-subtle)]">
                            <tr>
                              <th className="py-2 px-3">زمان</th>
                              <th className="py-2 px-3">IP</th>
                              <th className="py-2 px-3">کاربر</th>
                              <th className="py-2 px-3 min-w-[14rem]">دستگاه / مرورگر</th>
                              <th className="py-2 px-3">مسیر</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--kh-border-subtle)] text-[var(--kh-text-secondary)]">
                            {visitLogEntries.map((row, idx) => (
                              <tr key={`${row.at}-${row.ip}-${idx}`} className="hover:bg-white/[0.02]">
                                <td className="py-2 px-3 font-mono text-[11px] kh-num" data-label="زمان">{new Date(row.at).toLocaleString('fa-IR')}</td>
                                <td className="py-2 px-3 font-mono text-[11px] kh-ltr" data-label="IP">{row.ip}</td>
                                <td className="py-2 px-3" data-label="کاربر">{row.username || '—'}</td>
                                <td className="py-2 px-3 max-w-md truncate" data-label="دستگاه" title={row.userAgent}>
                                  {row.userAgent || '—'}
                                </td>
                                <td className="py-2 px-3 font-mono text-[11px] kh-ltr" data-label="مسیر">{row.path}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            </div>
          ) : activeTab === 'incidents' ? (
            <div className="max-w-[1280px] mx-auto space-y-5">
              <AdminPageHeader
                title="حوادث سرور"
                description="خطاهای مهم و promiseهای مدیریت‌نشده (۲۰۰ مورد آخر). در خطاهای بحرانی، لاگ میزبان را هم بررسی کنید."
                meta={`${incidents.length.toLocaleString('fa-IR')} مورد`}
              />
              {incidents.length === 0 ? (
                <AdminSection>
                  <AdminEmptyState icon={<CheckCircle2 size={28} />} title="حادثه‌ای ثبت نشده" description="در حال حاضر هیچ خطای بحرانی در پایگاه داده وجود ندارد." />
                </AdminSection>
              ) : (
                <AdminSection noPadding>
                  <ul className="divide-y divide-[var(--kh-border-subtle)]">
                    {incidents.map((ev, i) => (
                      <li key={`${ev.at}-${i}`} className="px-4 py-4 sm:px-5">
                        <p className="text-[11px] text-[var(--kh-text-muted)] font-mono kh-ltr">
                          {ev.at ? new Date(ev.at).toISOString() : ''} · <span className="text-red-300">{ev.kind}</span>
                        </p>
                        <p className="text-sm text-[var(--kh-text-primary)] font-semibold mt-1">{ev.message}</p>
                        {ev.stack ? (
                          <pre className="mt-2.5 rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-canvas)] p-3 text-[11px] text-[var(--kh-text-secondary)] whitespace-pre-wrap max-h-40 overflow-y-auto kh-ltr">
                            {ev.stack}
                          </pre>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </AdminSection>
              )}
            </div>
          ) : activeTab === 'monitoring' ? (
            <Monitoring />
          ) : activeTab === 'requests' ? (
            <div className="max-w-[1440px] mx-auto space-y-6">
              <AdminPageHeader
                title="درخواست‌های API"
                description="آمار ۱۴ روزه درخواست‌های API به تفکیک دسته و مسیرهای پرتکرار."
                actions={
                  <AdminButton variant="secondary" size="sm" onClick={() => void loadRequestMetrics()}>
                    <RefreshCw size={14} className={requestMetricsLoading ? 'animate-spin' : ''} aria-hidden />
                    به‌روزرسانی
                  </AdminButton>
                }
              />
              {requestMetricsLoading && !requestMetrics ? (
                <AdminSection><AdminLoadingState /></AdminSection>
              ) : requestMetrics?.totals ? (
                <>
                  <AdminStatStrip
                    cols={4}
                    items={[
                      { label: 'کل درخواست‌ها (۱۴ روز)', value: requestMetrics.totals.total.toLocaleString('fa-IR'), tone: 'accent' },
                      ...Object.entries(requestMetrics.totals.byCategory || {})
                        .filter(([, v]) => Number(v) > 0)
                        .slice(0, 7)
                        .map(([cat, val]) => ({
                          label:
                            ({
                              music: 'موزیک',
                              cover: 'کاور',
                              playlist: 'پلی‌لیست',
                              auth: 'ورود',
                              user: 'کاربر',
                              namayeh: 'نمایه',
                              lyrics: 'شعر',
                              admin: 'ادمین',
                              static: 'استاتیک',
                              other: 'سایر',
                            } as Record<string, string>)[cat] || cat,
                          value: Number(val).toLocaleString('fa-IR'),
                        })),
                    ]}
                  />
                  <AdminSection title="پرتکرارترین مسیرها" noPadding>
                    <div className="overflow-x-auto">
                      <table className="admin-stack w-full text-right text-[13px]">
                        <thead className="text-xs text-[var(--kh-text-muted)] bg-black/20 border-b border-[var(--kh-border-subtle)]">
                          <tr>
                            <th className="py-2.5 px-5">مسیر</th>
                            <th className="py-2.5 px-5">دسته</th>
                            <th className="py-2.5 px-5">تعداد</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--kh-border-subtle)] text-[var(--kh-text-secondary)]">
                          {(requestMetrics.topPathsAll || []).slice(0, 30).map((row: any) => (
                            <tr key={row.path} className="hover:bg-white/[0.02]">
                              <td className="py-2.5 px-5 font-mono text-xs kh-ltr text-[var(--kh-text-primary)]" data-label="مسیر">{row.path}</td>
                              <td className="py-2.5 px-5 text-xs" data-label="دسته">{row.category}</td>
                              <td className="py-2.5 px-5 kh-num text-[var(--kh-text-primary)]" data-label="تعداد">{Number(row.count).toLocaleString('fa-IR')}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </AdminSection>
                  <AdminSection title="آمار روزانه (UTC)" noPadding>
                    <div className="overflow-x-auto">
                      <table className="admin-stack w-full text-right text-[13px]">
                        <thead className="text-xs text-[var(--kh-text-muted)] bg-black/20 border-b border-[var(--kh-border-subtle)]">
                          <tr>
                            <th className="py-2.5 px-4">روز</th>
                            <th className="py-2.5 px-4">کل</th>
                            <th className="py-2.5 px-4">موزیک</th>
                            <th className="py-2.5 px-4">کاور</th>
                            <th className="py-2.5 px-4">پلی‌لیست</th>
                            <th className="py-2.5 px-4">نمایه</th>
                            <th className="py-2.5 px-4">کاربر</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--kh-border-subtle)] text-[var(--kh-text-secondary)] kh-num">
                          {(requestMetrics.days || []).map((d: any) => (
                            <tr key={d.date} className="hover:bg-white/[0.02]">
                              <td className="py-2.5 px-4 font-mono text-xs kh-ltr text-[var(--kh-text-primary)]" data-label="روز">{d.date}</td>
                              <td className="py-2.5 px-4 text-[var(--kh-text-primary)] font-semibold" data-label="کل">{d.row.total.toLocaleString('fa-IR')}</td>
                              <td className="py-2.5 px-4" data-label="موزیک">{d.row.byCategory.music.toLocaleString('fa-IR')}</td>
                              <td className="py-2.5 px-4" data-label="کاور">{d.row.byCategory.cover.toLocaleString('fa-IR')}</td>
                              <td className="py-2.5 px-4" data-label="پلی‌لیست">{d.row.byCategory.playlist.toLocaleString('fa-IR')}</td>
                              <td className="py-2.5 px-4" data-label="نمایه">{d.row.byCategory.namayeh.toLocaleString('fa-IR')}</td>
                              <td className="py-2.5 px-4" data-label="کاربر">{d.row.byCategory.user.toLocaleString('fa-IR')}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </AdminSection>
                </>
              ) : (
                <AdminSection>
                  <AdminEmptyState icon={<Activity size={28} />} title="داده‌ای ثبت نشده" description="پس از ثبت ترافیک API، آمار روزانه در اینجا نمایش داده می‌شود." />
                </AdminSection>
              )}
            </div>
          ) : activeTab === 'admins' ? (
            <AdminUsersTab activeTab={activeTab} />
          ) : activeTab === 'settings' ? (
            <div className="max-w-4xl mx-auto space-y-5">
              <AdminPageHeader
                title="تنظیمات سیستم"
                description="مدیریت رمز فایل‌منیجر، پیش‌ثبت‌نام سریع کاربران و نکات امنیتی پیشخوان."
              />

              <AdminSection
                title="رمز فایل‌منیجر"
                description="برای باز کردن فایلیفای و عملیات محافظت‌شده استفاده می‌شود."
                actions={
                  <span className={`text-xs font-semibold ${fmPasswordConfigured ? 'text-emerald-400' : 'text-amber-300'}`}>
                    {fmPasswordConfigured ? 'تنظیم‌شده' : 'تنظیم‌نشده'}
                  </span>
                }
              >
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="password"
                    value={fmPassword}
                    onChange={(e) => setFmPassword(e.target.value)}
                    disabled={adminRole !== 'owner'}
                    placeholder="رمز قوی جدید (حداقل ۱۰ کاراکتر)"
                    className={`${adminInputClass} flex-1 kh-ltr`}
                  />
                  <AdminButton
                    variant="primary"
                    disabled={adminRole !== 'owner' || !fmPassword.trim()}
                    onClick={() => void handleUpdateFmPassword()}
                  >
                    ذخیره رمز
                  </AdminButton>
                </div>
                {adminRole !== 'owner' ? (
                  <p className="mt-2 text-xs text-[var(--kh-text-muted)]">تغییر رمز فایل‌منیجر فقط توسط مالک کل امکان‌پذیر است.</p>
                ) : null}
              </AdminSection>

              <AdminSection
                title="پیش‌ثبت‌نام کاربر"
                description="شماره موبایل و نام را ثبت کنید — کاربر پس از ورود فقط با کد یک‌بارمصرف متصل می‌شود."
              >
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={preRegMobile}
                      onChange={(e) => setPreRegMobile(e.target.value)}
                      placeholder="09123456789"
                      className={`${adminInputClass} kh-ltr kh-num`}
                    />
                    <input
                      type="text"
                      value={preRegName}
                      onChange={(e) => setPreRegName(e.target.value)}
                      placeholder="نام و نام خانوادگی"
                      className={adminInputClass}
                    />
                  </div>
                  <AdminButton variant="primary" disabled={preRegBusy} onClick={() => void submitPreRegister()}>
                    <UserPlus size={15} aria-hidden />
                    {preRegBusy ? 'در حال ثبت…' : 'ثبت پیش‌ثبت‌نام'}
                  </AdminButton>
                </div>
              </AdminSection>

              <AdminSection title="راهنمای امنیتی پیشخوان">
                <ul className="text-[13px] text-[var(--kh-text-secondary)] space-y-2 leading-6">
                  <li>آدرس ادمین: <span className="font-mono text-xs text-[var(--kh-text-primary)] kh-ltr">{window.location.origin}/admin</span></li>
                  <li>آدرس منیجر: <span className="font-mono text-xs text-[var(--kh-text-primary)] kh-ltr">{window.location.origin}/manager/login</span></li>
                  <li>تغییر رمز مدیران محدود و فعال‌سازی تأیید دو مرحله‌ای از تب «نقش‌های مدیر و امنیت» انجام می‌شود.</li>
                </ul>
              </AdminSection>
            </div>
          ) : activeTab === 'notifications' ? (
            <div className="khime-notification-ui max-w-[1280px] mx-auto space-y-6">
              <AdminPageHeader
                title="اعلان‌ها"
                description="ارسال اعلان درون‌برنامه و پوش به کاربرانی که اعلان را فعال کرده‌اند."
              />

              <AdminSection title={editingNotif ? 'ویرایش اعلان' : 'ارسال اعلان جدید'}>
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">عنوان</label>
                      <input
                        type="text"
                        value={editingNotif ? editingNotif.title : newNotif.title}
                        onChange={(e) =>
                          editingNotif
                            ? setEditingNotif({ ...editingNotif, title: e.target.value })
                            : setNewNotif({ ...newNotif, title: e.target.value })
                        }
                        className={adminInputClass}
                        placeholder="عنوان اعلان"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">نوع</label>
                      <select
                        value={editingNotif ? editingNotif.type : newNotif.type}
                        onChange={(e) =>
                          editingNotif
                            ? setEditingNotif({ ...editingNotif, type: e.target.value })
                            : setNewNotif({ ...newNotif, type: e.target.value })
                        }
                        className={`${adminSelectClass} w-full`}
                      >
                        <option value="info">اطلاعات</option>
                        <option value="success">موفقیت</option>
                        <option value="warning">هشدار</option>
                        <option value="error">خطا</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">متن پیام</label>
                    <textarea
                      value={editingNotif ? editingNotif.message : newNotif.message}
                      onChange={(e) =>
                        editingNotif
                          ? setEditingNotif({ ...editingNotif, message: e.target.value })
                          : setNewNotif({ ...newNotif, message: e.target.value })
                      }
                      className={`${adminTextareaClass} h-28 resize-none`}
                      placeholder="پیام خود را بنویسید…"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {editingNotif ? (
                      <>
                        <AdminButton variant="primary" onClick={handleUpdateNotification}>
                          به‌روزرسانی اعلان
                        </AdminButton>
                        <AdminButton variant="ghost" onClick={() => setEditingNotif(null)}>
                          انصراف
                        </AdminButton>
                      </>
                    ) : (
                      <AdminButton variant="primary" onClick={handleCreateNotification}>
                        <Send size={15} aria-hidden />
                        ارسال به همه کاربران
                      </AdminButton>
                    )}
                  </div>
                </div>
              </AdminSection>

              <AdminSection
                title="تاریخچه اعلان‌ها"
                actions={
                  <AdminButton variant="ghost" size="sm" onClick={loadاعلان‌ها} aria-label="به‌روزرسانی اعلان‌ها">
                    <RefreshCw size={15} className={notifLoading ? 'animate-spin' : ''} aria-hidden />
                    به‌روزرسانی
                  </AdminButton>
                }
                noPadding
              >
                <div className="divide-y divide-[var(--kh-border-subtle)]">
                  {notifications.length > 0 ? (
                    notifications.map((n) => (
                      <div key={n.id} className="px-4 py-4 sm:px-5 hover:bg-white/[0.02] transition-colors">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex gap-3 min-w-0">
                            <div
                              className={`mt-0.5 shrink-0 ${
                                n.type === 'success'
                                  ? 'text-emerald-400'
                                  : n.type === 'warning'
                                    ? 'text-amber-300'
                                    : n.type === 'error'
                                      ? 'text-red-400'
                                      : 'text-[var(--kh-accent)]'
                              }`}
                            >
                              {n.type === 'success' ? (
                                <CheckCircle2 size={17} aria-hidden />
                              ) : n.type === 'warning' ? (
                                <AlertTriangle size={17} aria-hidden />
                              ) : n.type === 'error' ? (
                                <AlertCircle size={17} aria-hidden />
                              ) : (
                                <Info size={17} aria-hidden />
                              )}
                            </div>
                            <div className="min-w-0">
                              <h4 className="text-[13px] font-semibold text-[var(--kh-text-primary)]">{n.title}</h4>
                              <p className="text-xs text-[var(--kh-text-secondary)] leading-relaxed mt-1 max-w-2xl">{n.message}</p>
                              <p className="text-[11px] text-[var(--kh-text-muted)] mt-1.5 kh-num">
                                {new Date(n.timestamp).toLocaleString('fa-IR')}
                                {n.updatedAt ? ` · ویرایش: ${new Date(n.updatedAt).toLocaleString('fa-IR')}` : ''}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleResendNotification(n.id)}
                              className="p-2 text-[var(--kh-text-muted)] hover:text-[var(--kh-accent-hover)] hover:bg-white/[0.05] rounded-[var(--kh-radius-sm)] transition-colors cursor-pointer"
                              title="ارسال مجدد"
                              aria-label="ارسال مجدد اعلان"
                            >
                              <RefreshCw size={15} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingNotif(n)}
                              className="p-2 text-[var(--kh-text-muted)] hover:text-amber-300 hover:bg-white/[0.05] rounded-[var(--kh-radius-sm)] transition-colors cursor-pointer"
                              title="ویرایش"
                              aria-label="ویرایش اعلان"
                            >
                              <Edit3 size={15} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteNotification(n.id)}
                              className="p-2 text-[var(--kh-text-muted)] hover:text-red-300 hover:bg-red-500/10 rounded-[var(--kh-radius-sm)] transition-colors cursor-pointer"
                              title="حذف"
                              aria-label="حذف اعلان"
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))
                  ) : (
                    <AdminEmptyState icon={<Bell size={28} />} title="هنوز اعلانی ارسال نشده" />
                  )}
                </div>
              </AdminSection>
            </div>
          ) : activeTab === 'uploads' ? (
            <div className="max-w-[1440px] mx-auto space-y-5">
              <AdminPageHeader
                title="بارگذاری‌های کاربر"
                description="نوحه‌های بارگذاری‌شده توسط کاربران — به‌صورت خودکار در لیست موسیقی‌های بارگذاری‌شده قرار می‌گیرند."
                actions={
                  <AdminButton variant="secondary" size="sm" onClick={loadUploads}>
                    <RefreshCw size={14} className={uploadsLoading ? 'animate-spin' : ''} aria-hidden />
                    به‌روزرسانی
                  </AdminButton>
                }
              />

              {Object.keys(uploadsByDate).length > 0 ? (
                <AdminSection title="آمار روزانه" description="۱۴ روز اخیر">
                  <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs">
                    {Object.entries(uploadsByDate)
                      .sort((a, b) => b[0].localeCompare(a[0]))
                      .slice(0, 14)
                      .map(([date, perUser]) => {
                        const total = Object.values(perUser).reduce((acc, n) => acc + (Number(n) || 0), 0);
                        return (
                          <div key={date} className="inline-flex items-center gap-1.5 kh-num">
                            <span className="font-mono text-[var(--kh-text-muted)] kh-ltr">{date}</span>
                            <span className="font-bold text-[var(--kh-accent-hover)]">{total.toLocaleString('fa-IR')}</span>
                            <span className="text-[var(--kh-text-muted)]">نوحه</span>
                          </div>
                        );
                      })}
                  </div>
                </AdminSection>
              ) : null}

              <AdminSection noPadding>
                <div className="overflow-x-auto">
                  <table className="admin-stack w-full text-right">
                    <thead>
                      <tr className="text-[var(--kh-text-muted)] text-xs bg-black/20 border-b border-[var(--kh-border-subtle)]">
                        <th className="py-3 px-5">تاریخ</th>
                        <th className="py-3 px-5">کاربر</th>
                        <th className="py-3 px-5">قطعه</th>
                        <th className="py-3 px-5">حجم / مدت</th>
                        <th className="py-3 px-5 text-left">عملیات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--kh-border-subtle)]">
                      {uploadsLoading ? (
                        <tr><td colSpan={5} className="py-12 text-center text-xs text-[var(--kh-text-muted)]">در حال بارگذاری…</td></tr>
                      ) : uploads.length === 0 ? (
                        <tr><td colSpan={5} className="py-12 text-center text-xs text-[var(--kh-text-muted)]">هنوز بارگذاری‌ای ثبت نشده است.</td></tr>
                      ) : (
                        uploads.map((u, i) => (
                          <tr key={`${u.fileName}-${i}`} className="hover:bg-white/[0.02] transition-colors">
                            <td className="py-3 px-5" data-label="تاریخ">
                              <div className="text-[13px] font-medium text-[var(--kh-text-primary)] kh-num">{new Date(u.uploadedAt).toLocaleTimeString('fa-IR')}</div>
                              <div className="text-[11px] text-[var(--kh-text-muted)] kh-num">{new Date(u.uploadedAt).toLocaleDateString('fa-IR')}</div>
                            </td>
                            <td className="py-3 px-5" data-label="کاربر">
                              <div className="text-[13px] font-semibold text-[var(--kh-text-primary)]">{u.displayName || u.username}</div>
                              <div className="text-[11px] text-[var(--kh-text-muted)] font-mono kh-ltr">@{u.username}</div>
                            </td>
                            <td className="py-3 px-5" data-label="قطعه">
                              <div className="text-[13px] font-semibold text-[var(--kh-text-primary)] truncate max-w-xs">{u.title}</div>
                              <div className="text-[11px] text-[var(--kh-text-secondary)] truncate max-w-xs">{u.artist}{u.album ? ` · ${u.album}` : ''}</div>
                              <div className="text-[11px] text-[var(--kh-text-muted)] font-mono truncate max-w-xs kh-ltr">{u.fileName}</div>
                            </td>
                            <td className="py-3 px-5 text-xs text-[var(--kh-text-secondary)] kh-num" data-label="حجم / مدت">
                              <div className="kh-ltr inline-block">{(u.sizeBytes / (1024 * 1024)).toFixed(2)} MB</div>
                              <div className="text-[var(--kh-text-muted)]">{Math.floor((u.duration || 0) / 60)}:{String(Math.floor((u.duration || 0) % 60)).padStart(2, '0')}</div>
                            </td>
                            <td className="py-3 px-5 text-left" data-label="عملیات">
                              <div className="inline-flex items-center gap-1.5">
                                {adminRole === 'owner' ? (
                                  <AdminButton variant="secondary" size="sm" onClick={() => openUploadEditor(u)}>
                                    <Edit3 size={13} aria-hidden /> ویرایش
                                  </AdminButton>
                                ) : null}
                                <AdminButton variant="danger" size="sm" onClick={() => deleteUploadedTrack(u.fileName)}>
                                  <Trash2 size={13} aria-hidden /> حذف
                                </AdminButton>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </AdminSection>
            </div>
          ) : activeTab === 'artists' ? (
            <AdminArtistsPanel
              adminFetch={adminFetch}
              isOwner={adminRole === 'owner'}
              initialSubTab={artistsSubTab}
              onSubTabChange={setArtistsSubTab}
            />
          ) : activeTab === 'backup' ? (
            <AdminBackupPanel adminFetch={adminFetch} isOwner={adminRole === 'owner'} />
          ) : activeTab === 'user-reports' ? (
            <AdminUserReportsPanel adminFetch={adminFetch} />
          ) : activeTab === 'namayeh' ? (
            <AdminNamayehPanel adminFetch={adminFetch} />
          ) : activeTab === 'telpat' ? (
            <AdminTelpatPanel />
          ) : activeTab === 'home-explore' ? (
            <AdminHomeExplorePanel adminFetch={adminFetch} />
          ) : activeTab === 'home-promo' ? (
            <AdminPromoSlidesPanel adminFetch={adminFetch} />
          ) : activeTab === 'donate' ? (
            <AdminDonateLinkPanel adminFetch={adminFetch} />
          ) : activeTab === 'music-catalog' ? (
            <AdminMusicCatalog />
          ) : activeTab === 'seo' ? (
            <AdminSeoPanel adminFetch={adminFetch} />
          ) : activeTab === 'lyrics' ? (
            <AdminLyricsPanel />
          ) : activeTab === 'suggestions' ? (
            <AdminPlaylistsWorkspace
              rows={dailyPlaylistRows}
              onChangeRows={setDailyPlaylistRows}
              suggestionsMode={suggestionsMode}
              refreshHours={suggestionsRefreshHours}
              onChangeRefreshHours={setSuggestionsRefreshHours}
              catalogGenres={catalogGenres}
              dailyPreview={dailyPreview}
              musicCatalogTracks={musicCatalogTracks}
              loading={suggestionsLoading}
              saving={suggestionsSaving}
              hasUnsavedChanges={hasUnsavedSuggestionsChanges}
              onReload={loadSuggestionsAdmin}
              onRefreshCache={refreshSuggestionsCache}
              onSave={saveSuggestionsAdmin}
              onResetAuto={clearCustomPlaylistsAndSave}
              onResetDraft={() => {
                setDailyPlaylistRows(
                  savedPlaylistRowsSnapshot.map((r) => ({ ...r, genres: [...r.genres], paths: [...r.paths] })),
                );
                setSuggestionsRefreshHours(savedRefreshHoursSnapshot);
                toast.info('تغییرات ذخیره‌نشده بازگردانی شد');
              }}
              onUploadCover={uploadSuggestionCover}
              onRemoveCover={removeSuggestionCover}
            />
          ) : activeTab === 'feedback' ? (
            <div className="max-w-[1280px] mx-auto space-y-5">
              <AdminPageHeader
                title="بازخورد کاربران"
                meta={`${feedback.length.toLocaleString('fa-IR')} مورد · ${feedbackUnseen.toLocaleString('fa-IR')} دیده‌نشده`}
                actions={
                  <AdminButton variant="secondary" size="sm" onClick={loadبازخوردها}>
                    <RefreshCw size={14} className={feedbackLoading ? 'animate-spin' : ''} aria-hidden />
                    به‌روزرسانی
                  </AdminButton>
                }
              />

              <AdminSection noPadding>
                <div className="divide-y divide-[var(--kh-border-subtle)]">
                  {feedbackLoading ? (
                    <AdminLoadingState />
                  ) : feedback.length === 0 ? (
                    <AdminEmptyState icon={<MessageCircle size={28} />} title="هنوز بازخوردی ثبت نشده" />
                  ) : (
                    feedback.map((entry) => (
                      <div
                        key={entry.id}
                        className={`px-4 py-4 sm:px-5 ${entry.seen ? '' : 'bg-[var(--kh-accent-soft)]/35'}`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[13px] font-semibold text-[var(--kh-text-primary)]">
                                {entry.displayName || entry.username}
                              </span>
                              <span className="text-xs text-[var(--kh-text-muted)] kh-ltr">@{entry.username}</span>
                              {!entry.seen ? (
                                <span className="text-[11px] font-semibold text-[var(--kh-accent-hover)]">· جدید</span>
                              ) : null}
                            </div>
                            <p className="text-[11px] text-[var(--kh-text-muted)] mt-0.5 kh-num">
                              {new Date(entry.createdAt).toLocaleString('fa-IR')}
                              {entry.userAgent ? <span className="mr-2 opacity-75">· {entry.userAgent}</span> : null}
                            </p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {!entry.seen ? (
                              <button
                                type="button"
                                onClick={() => markبازخوردهاSeen(entry.id)}
                                className="p-2 hover:bg-white/[0.06] rounded-[var(--kh-radius-sm)] text-[var(--kh-text-secondary)] hover:text-[var(--kh-text-primary)] cursor-pointer"
                                title="علامت به‌عنوان دیده‌شده"
                                aria-label="علامت به‌عنوان دیده‌شده"
                              >
                                <Eye size={15} />
                              </button>
                            ) : (
                              <span className="p-2 text-[var(--kh-text-muted)] opacity-50" title="دیده‌شده">
                                <EyeOff size={15} aria-hidden />
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => deleteبازخوردها(entry.id)}
                              className="p-2 hover:bg-red-500/10 text-[var(--kh-text-muted)] hover:text-red-300 rounded-[var(--kh-radius-sm)] cursor-pointer"
                              title="حذف"
                              aria-label="حذف بازخورد"
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </div>
                        <p className="mt-2.5 text-[13px] text-[var(--kh-text-primary)] whitespace-pre-wrap break-words leading-7">
                          {entry.message}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </AdminSection>
            </div>
          ) : activeTab === 'activity' ? (
            <div className="max-w-[1440px] mx-auto space-y-5">
              <AdminPageHeader
                title="گزارش فعالیت‌ها"
                description="رویدادهای فایل‌منیجر و تاریخچه عملیات کاربران مجاز"
                actions={
                  <>
                    <AdminButton
                      variant="secondary"
                      size="sm"
                      disabled={logs.length === 0}
                      onClick={() => {
                        const blob = new Blob([JSON.stringify(logs, null, 2)], { type: 'application/json' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `activity-logs-${new Date().toISOString().slice(0, 19)}.json`;
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
                    >
                      خروجی JSON
                    </AdminButton>
                    <AdminButton variant="secondary" size="sm" onClick={loadLogs}>
                      <RefreshCw size={14} className={logsLoading ? 'animate-spin' : ''} aria-hidden />
                      به‌روزرسانی
                    </AdminButton>
                  </>
                }
              />

              <AdminSection noPadding>
                <div className="overflow-x-auto">
                  <table className="admin-stack w-full text-right">
                    <thead>
                      <tr className="text-[var(--kh-text-muted)] text-xs bg-black/20 border-b border-[var(--kh-border-subtle)]">
                        <th className="py-3 px-5">زمان</th>
                        <th className="py-3 px-5">کاربر / IP</th>
                        <th className="py-3 px-5">عملیات</th>
                        <th className="py-3 px-5">جزئیات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--kh-border-subtle)]">
                      {logsLoading ? (
                        <tr>
                          <td colSpan={4} className="py-12 text-center text-xs text-[var(--kh-text-muted)]">در حال بارگذاری گزارش فعالیت…</td>
                        </tr>
                      ) : logs.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-12 text-center text-xs text-[var(--kh-text-muted)]">هنوز فعالیتی ثبت نشده است.</td>
                        </tr>
                      ) : (
                        logs.map((log, i) => {
                          const t = formatActivityLogInstant(log);
                          return (
                            <tr key={i} className="hover:bg-white/[0.02] transition-colors">
                              <td className="py-3 px-5" data-label="زمان">
                                <div className="text-[13px] font-medium text-[var(--kh-text-primary)] kh-num">{t.label}</div>
                                {t.iso ? (
                                  <div className="text-[11px] text-[var(--kh-text-muted)] font-mono mt-0.5 kh-ltr" title="UTC ISO timestamp">
                                    {t.iso}
                                  </div>
                                ) : null}
                              </td>
                              <td className="py-3 px-5" data-label="کاربر / IP">
                                <div className="text-[13px] font-semibold text-[var(--kh-text-primary)] kh-ltr">{log.username}</div>
                                <div className="text-[11px] text-[var(--kh-text-muted)] font-mono kh-ltr">{log.ip}</div>
                              </td>
                              <td className="py-3 px-5" data-label="عملیات">
                                <span
                                  className={`text-xs font-semibold ${
                                    log.action === 'upload'
                                      ? 'text-[var(--kh-accent-hover)]'
                                      : log.action === 'delete'
                                        ? 'text-red-300'
                                        : 'text-[var(--kh-text-secondary)]'
                                  }`}
                                >
                                  {log.action}
                                </span>
                              </td>
                              <td className="py-3 px-5" data-label="جزئیات">
                                <div className="text-xs text-[var(--kh-text-secondary)] truncate max-w-md" title={log.details}>
                                  {log.details}
                                </div>
                                <div className="text-[11px] text-[var(--kh-text-muted)] truncate max-w-md" title={log.userAgent}>
                                  {log.userAgent}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </AdminSection>
            </div>
          ) : activeTab === 'referrals' ? (
            <div className="max-w-xl mx-auto">
              <AdminSection>
                <AdminEmptyState
                  icon={<Key size={28} />}
                  title="کد معرفی"
                  description="این ماژول در نسخه فعلی خیمه غیرفعال است و نیازی به پیکربندی ندارد."
                />
              </AdminSection>
            </div>
          ) : null}
        </div>
      </main>

      <AdminModal
        open={Boolean(editingUpload)}
        onClose={() => setEditingUpload(null)}
        title="ویرایش موزیک آپلودشده"
        subtitle={editingUpload ? <span className="kh-ltr font-mono">{editingUpload.fileName}</span> : undefined}
        maxWidth="max-w-xl"
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setEditingUpload(null)}>
              انصراف
            </AdminButton>
            <AdminButton variant="primary" disabled={editUploadSaving} onClick={() => void saveUploadEdits()}>
              {editUploadSaving ? <RefreshCw size={14} className="animate-spin" aria-hidden /> : null}
              ذخیره
            </AdminButton>
          </>
        }
      >
        {editingUpload ? (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-14 h-14 rounded-[var(--kh-radius-md)] overflow-hidden bg-white/[0.04] border border-[var(--kh-border-subtle)] shrink-0">
                <img
                  src={`/api/cover?file=${encodeURIComponent(String(editingUpload.path || `Playlists/Users-Musics/${editingUpload.fileName}`))}`}
                  alt=""
                  className="w-full h-full object-cover"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                />
              </div>
              <label className="inline-flex min-h-[36px] items-center gap-1.5 px-3 py-1.5 rounded-[var(--kh-radius-md)] border border-[var(--kh-border-default)] bg-[var(--adm-bg-surface-2)] text-[var(--kh-text-primary)] text-xs font-semibold cursor-pointer hover:bg-[var(--kh-bg-hover)]">
                <UploadCloud size={14} aria-hidden />
                آپلود کاور
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void uploadUploadedTrackCover(editingUpload.fileName, f);
                    e.target.value = '';
                  }}
                />
              </label>
              <p className="text-[11px] text-[var(--kh-text-muted)] leading-relaxed">
                عنوان، مداح و کاور داخل خود فایل صوتی ذخیره می‌شوند.
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">عنوان</label>
              <input
                className={adminInputClass}
                value={editUploadTitle}
                onChange={(e) => setEditUploadTitle(e.target.value)}
                placeholder="اسم نوا"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">
                مداح‌ها / ذاکرها (با «،» یا «,» جدا کنید)
              </label>
              <input
                className={adminInputClass}
                value={editUploadArtists}
                onChange={(e) => setEditUploadArtists(e.target.value)}
                placeholder="مثلاً: مداح ۱، مداح ۲"
              />
            </div>
          </div>
        ) : null}
      </AdminModal>

      <AdminModal
        open={addUserOpen}
        onClose={() => setAddUserOpen(false)}
        title="افزودن کاربر"
        subtitle="کاربر بعداً با کد یک‌بارمصرف وارد می‌شود."
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setAddUserOpen(false)}>
              انصراف
            </AdminButton>
            <AdminButton variant="primary" disabled={preRegBusy} onClick={() => void submitPreRegister()}>
              {preRegBusy ? 'در حال ثبت…' : 'ثبت پیش‌ثبت‌نام'}
            </AdminButton>
          </>
        }
      >
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submitPreRegister();
          }}
        >
          <input
            type="text"
            value={preRegMobile}
            onChange={(e) => setPreRegMobile(e.target.value)}
            placeholder="09123456789"
            className={`${adminInputClass} kh-ltr kh-num`}
          />
          <input
            type="text"
            value={preRegName}
            onChange={(e) => setPreRegName(e.target.value)}
            placeholder="نام و نام خانوادگی"
            className={adminInputClass}
          />
        </form>
      </AdminModal>

      <AdminModal
        open={Boolean(passwordTarget)}
        onClose={() => setPasswordTarget(null)}
        title="رمز جدید کاربر"
        subtitle={passwordTarget ? <span className="kh-ltr">@{passwordTarget}</span> : undefined}
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setPasswordTarget(null)}>
              انصراف
            </AdminButton>
            <AdminButton variant="primary" disabled={passwordBusy} onClick={() => void submitPasswordReset()}>
              {passwordBusy ? 'در حال ذخیره…' : 'ذخیره رمز'}
            </AdminButton>
          </>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitPasswordReset();
          }}
        >
          <input
            type="password"
            autoComplete="new-password"
            value={passwordDraft}
            onChange={(e) => setPasswordDraft(e.target.value)}
            placeholder="رمز جدید"
            className={`${adminInputClass} kh-ltr`}
          />
        </form>
      </AdminModal>

      <AdminModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="حذف کاربر"
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setDeleteTarget(null)}>
              انصراف
            </AdminButton>
            <AdminButton variant="danger" disabled={deleteBusy} onClick={() => void confirmDeleteUser()}>
              {deleteBusy ? 'در حال حذف…' : 'حذف کاربر'}
            </AdminButton>
          </>
        }
      >
        <p className="text-[13px] text-[var(--kh-text-secondary)] leading-7">
          آیا حساب کاربر <span className="font-mono text-[var(--kh-text-primary)] kh-ltr">@{deleteTarget}</span> حذف شود؟ این عملیات برگشت‌پذیر نیست.
        </p>
      </AdminModal>
    </div>
  );
}
