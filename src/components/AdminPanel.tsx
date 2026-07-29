import React, { useState, useEffect, useRef } from 'react';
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
  ArrowRight,
  Music,
  Clock,
  Mail,
  Calendar,
  Heart,
  Headphones,
  RefreshCw,
  Folder,
  TrendingUp,
  BarChart2,
  Plus,
  PlusSquare,
  Code,
  Copy,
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
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { motion, AnimatePresence } from 'motion/react';
import { Link } from 'react-router-dom';
import { toast, Toaster } from 'sonner';
import Monitoring from './Monitoring';
import AdminLyricsPanel from './admin/AdminLyricsPanel';
import AdminMusicCatalog from './admin/AdminMusicCatalog';
import { AdminArtistsPanel } from './admin/AdminArtistsPanel';
import { AdminNamayehPanel } from './admin/AdminNamayehPanel';
import { AdminAnalyticsPanel } from './admin/AdminAnalyticsPanel';
import { AdminHomeExplorePanel } from './admin/AdminHomeExplorePanel';
import { AdminBackupPanel } from './admin/AdminBackupPanel';
import { AdminUserReportsPanel } from './admin/AdminUserReportsPanel';
import { AdminPromoSlidesPanel } from './admin/AdminPromoSlidesPanel';
import { AdminDonateLinkPanel } from './admin/AdminDonateLinkPanel';
import { AdminTrackPicker } from './admin/AdminTrackPicker';
import AdminManagersTab from './admin/AdminManagersTab';
import { UserAvatar } from '../features/khime/components/UserAvatar';
import { stripPlaylistFlairFromName } from '../lib/suggestionLabels';
import {
  readinessLabelFa,
  readinessHintFa,
  onlineStatusFa,
  translateAnalyticsNote,
  translateVisitLogNote,
} from '../lib/adminPersian';

function adminFetch(input: string, init?: RequestInit): Promise<Response> {
  return fetch(input, { ...init, credentials: 'include', cache: 'no-store' });
}

const formatDuration = (seconds: number) => {
  if (!seconds) return '0s';
  if (seconds < 60) return `${Math.floor(seconds)}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.floor(seconds % 60);
  if (minutes < 60) return `${minutes}m ${remainingSeconds}s`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `${hours}h ${remainingMinutes}m`;
};

/** `user:status` may send `song` as a string or as `{ title, artist, path }` — never render raw objects in React. */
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

interface User {
  username: string;
  displayName: string;
  profilePic: string | null;
  createdAt: number;
  referralCode: string | null;
  playlistsCount: number;
  favoritesCount: number;
  role?: string;
  signupSource?: string;
  signupLabel?: string;
  playlists: any[];
  favorites: any[];
  listeningHistory?: any[];
}

type LeaderboardUser = {
  username: string;
  displayName: string;
  profilePic: unknown;
  signupSource: string;
  signupLabel: string;
  totalDurationSec: number;
  totalPlays: number;
};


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
    if (!newAdmin.username || !newAdmin.password) return alert('فیلدها را پر کنید');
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

  const changeAdminPassword = async (username: string) => {
    const password = prompt('رمز عبور جدید برای ' + username + ':');
    if (!password) return;
    try {
      const res = await adminFetch(`/api/admin/admins/${username}/password`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password })
      });
      if (res.ok) toast.success('رمز عبور به‌روز شد');
      else toast.error('ناموفق');
    } catch {
      toast.error('خطای شبکه');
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
    <div className="p-8 space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="bg-[#2a2a2a] rounded-2xl p-6 shadow-xl border border-white/5">
        <h3 className="text-xl font-black mb-6 text-white flex items-center gap-2">
          <Shield className="text-indigo-500" /> حساب‌های مدیریت
        </h3>
        {loading ? <div className="text-gray-400">در حال بارگذاری...</div> : (
          <div className="space-y-4">
            {admins.map(a => (
              <div key={a.username} className="flex items-center justify-between bg-black/20 p-4 rounded-xl border border-white/5">
                <div>
                  <div className="font-bold text-white flex items-center gap-2">
                    {a.username}
                    {a.role === 'owner' && <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-500 text-xs uppercase tracking-wider">مالک</span>}
                  </div>
                  <div className="text-xs text-gray-400 mt-1">تاریخ ایجاد: {new Date(a.createdAt).toLocaleDateString()}</div>
                </div>
                {a.role !== 'owner' && (
                  <div className="flex gap-2">
                    <button onClick={() => changeAdminPassword(a.username)} className="px-3 py-1.5 bg-blue-500/20 text-blue-400 rounded-lg text-sm hover:bg-blue-500/30">بازنشانی رمزعبور</button>
                    <button onClick={() => deleteAdmin(a.username)} className="px-3 py-1.5 bg-red-500/20 text-red-400 rounded-lg text-sm hover:bg-red-500/30">حذف</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
        <div className="bg-[#2a2a2a] rounded-2xl p-6 shadow-xl border border-white/5">
          <h3 className="text-xl font-black mb-4 text-white">افزودن مدیر محدود</h3>
          <p className="text-sm text-gray-400 mb-4">مدیران محدود می‌توانند آمار، وضعیت و بازخوردها را ببینند اما اجازه تغییر تنظیمات را ندارند.</p>
          <div className="space-y-4">
            <input 
              type="text" 
              placeholder="نام کاربری" 
              value={newAdmin.username} 
              onChange={e => setNewAdmin({...newAdmin, username: e.target.value})}
              className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-white placeholder-gray-500 outline-none focus:border-indigo-500 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            />
            <input 
              type="password" 
              placeholder="رمز عبور" 
              value={newAdmin.password} 
              onChange={e => setNewAdmin({...newAdmin, password: e.target.value})}
              className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-white placeholder-gray-500 outline-none focus:border-indigo-500 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            />
            <button 
              onClick={addAdmin}
              className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-3 px-4 rounded-xl transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <UserPlus size={18} /> افزودن مدیر
            </button>
          </div>
        </div>

        <div className="bg-[#2a2a2a] rounded-2xl p-6 shadow-xl border border-amber-500/20">
          <h3 className="text-xl font-black mb-4 text-amber-500">به‌روزرسانی اطلاعات مالک</h3>
          <p className="text-sm text-gray-400 mb-4">با ورود رمز فعلی، نام کاربری یا رمز عبور خود را امن تغییر دهید.</p>
          <div className="space-y-4">
            <input
              type="password"
              placeholder="رمز فعلی"
              value={newOwnerCredentials.currentPassword}
              onChange={e => setNewOwnerCredentials({ ...newOwnerCredentials, currentPassword: e.target.value })}
              className="w-full bg-black/40 border border-amber-500/20 rounded-xl px-4 py-3 text-white placeholder-gray-500 outline-none focus:border-amber-500 transition-colors"
            />
            <input 
              type="text" 
              placeholder="نام کاربری جدید" 
              value={newOwnerCredentials.username} 
              onChange={e => setNewOwnerCredentials({...newOwnerCredentials, username: e.target.value})}
              className="w-full bg-black/40 border border-amber-500/20 rounded-xl px-4 py-3 text-white placeholder-gray-500 outline-none focus:border-amber-500 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            />
            <input 
              type="password" 
              placeholder="رمز عبور جدید (اختیاری)" 
              value={newOwnerCredentials.password} 
              onChange={e => setNewOwnerCredentials({...newOwnerCredentials, password: e.target.value})}
              className="w-full bg-black/40 border border-amber-500/20 rounded-xl px-4 py-3 text-white placeholder-gray-500 outline-none focus:border-amber-500 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            />
            <button 
              onClick={updateOwnerCredentials}
              className="w-full bg-amber-600 hover:bg-amber-700 text-white font-bold py-3 px-4 rounded-xl transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Key size={18} /> به‌روزرسانی اطلاعات
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-8">
        <div className="bg-gradient-to-b from-[#252f44] to-[#1d2638] rounded-2xl p-6 shadow-xl border border-[#d4af78]/25">
          <h3 className="text-xl font-black mb-3 text-[#f1d9a6]">تایید دو مرحله‌ای (2FA)</h3>
          <p className="text-xs text-slate-300 mb-4">
            وضعیت فعلی: {securityProfile?.twoFactorEnabled ? 'فعال' : 'غیرفعال'}
          </p>
          {!securityProfile?.twoFactorEnabled ? (
            <div className="space-y-3">
              <button
                onClick={begin2faSetup}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold"
              >
                شروع فعال‌سازی
              </button>
              {twoFactorSetup ? (
                <div className="rounded-xl border border-white/10 bg-black/25 p-3 space-y-2">
                  <p className="text-[11px] text-slate-300">Secret:</p>
                  <p className="font-mono text-xs break-all text-emerald-300">{twoFactorSetup.secret}</p>
                  <p className="text-[10px] text-slate-400">این secret را در Google Authenticator / Authy اضافه کنید.</p>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(twoFactorSetup.otpauthUri);
                      toast.success('لینک otpauth کپی شد');
                    }}
                    className="px-3 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-[11px] text-white"
                  >
                    کپی لینک otpauth
                  </button>
                  <input
                    type="text"
                    value={twoFactorCode}
                    onChange={(e) => setTwoFactorCode(e.target.value)}
                    placeholder="کد ۶ رقمی"
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white"
                  />
                  <button
                    onClick={enable2fa}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold"
                  >
                    تایید و فعال‌سازی
                  </button>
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
                className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white"
              />
              <input
                type="text"
                value={twoFactorCode}
                onChange={(e) => setTwoFactorCode(e.target.value)}
                placeholder="کد ۶ رقمی اپ"
                className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-white"
              />
              <button
                onClick={disable2fa}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-bold"
              >
                غیرفعال‌سازی 2FA
              </button>
            </div>
          )}
        </div>

        <div className="bg-[#222b3c] rounded-2xl p-6 shadow-xl border border-white/10">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-xl font-black text-white">نشست‌های فعال</h3>
            <button
              onClick={revokeOtherSessions}
              className="px-3 py-1.5 text-xs rounded-lg bg-amber-600/80 hover:bg-amber-500 text-white font-bold"
            >
              خروج از سایر نشست‌ها
            </button>
          </div>
          {sessionsLoading ? (
            <p className="text-sm text-slate-400">در حال بارگذاری…</p>
          ) : sessions.length === 0 ? (
            <p className="text-sm text-slate-500">نشستی ثبت نشده.</p>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {sessions.map((s) => (
                <div key={s.sid} className="rounded-xl border border-white/10 bg-black/20 px-3 py-2 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white truncate">
                      {s.username} {s.current ? <span className="text-emerald-300">(این نشست)</span> : null}
                    </p>
                    <p className="text-[10px] text-slate-400">
                      {new Date(s.lastSeenAt).toLocaleString('fa-IR')} · {s.role}
                    </p>
                  </div>
                  <button
                    disabled={s.current}
                    onClick={() => void revokeSession(s.sid)}
                    className="px-2.5 py-1 text-[11px] rounded-lg bg-rose-600/80 hover:bg-rose-500 text-white disabled:opacity-40"
                  >
                    بستن
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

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
    | 'admins'
    | 'managers';
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [adminRole, setAdminRole] = useState<'owner' | 'limited' | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [userStats, setUserStats] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<AdminTab>('users');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const adminMainScrollRef = useRef<HTMLDivElement>(null);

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
  const [referralCodes, setReferralCodes] = useState<string[]>([]);
  const [expiredReferralCodes, setExpiredReferralCodes] = useState<string[]>([]);
  const [configLoading, setConfigLoading] = useState(false);
  const [musicReindexBusy, setMusicReindexBusy] = useState(false);
  const [stats, setStats] = useState({
    totalUsers: 0,
    totalPlaylists: 0,
    totalLikes: 0,
    totalStorage: 0,
    freeStorage: 0
  });
  const [lyricsEntryCount, setLyricsEntryCount] = useState<number | null>(null);
  const [leaderboard, setLeaderboard] = useState<{
    topByListenTime: LeaderboardUser[];
    topByPlays: LeaderboardUser[];
  }>({ topByListenTime: [], topByPlays: [] });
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

    loadUsers();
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
    if (activeTab === 'users') loadUsers(true);
  }, [isLoggedIn, activeTab]);

  useEffect(() => {
    if (!isLoggedIn) return;
    const onVis = () => {
      if (document.visibilityState === 'visible' && activeTab === 'users') loadUsers(true);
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
        alert('اعلان با موفقیت ارسال شد');
      }
    } catch (err) {
      alert('ارسال اعلان ناموفق بود');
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
        alert('اعلان با موفقیت دوباره ارسال شد');
      }
    } catch (err) {
      alert('Failed to resend notification');
    }
  };

  const loadConfig = async () => {
    setConfigLoading(true);
    try {
      const res = await adminFetch('/api/admin/config');
      if (res.ok) {
        const data = await res.json();
        setFmPasswordConfigured(!!data.fmPasswordConfigured);
        setReferralCodes(Array.isArray(data.referralCodes) ? data.referralCodes : []);
        setExpiredReferralCodes(data.expiredReferralCodes || []);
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

  type DailyPlaylistEditorRow = {
    id: string;
    name: string;
    genres: string[];
    trackCount: number;
    paths: string[];
    /** Track ordering: 'manual' = the drag-ordered `paths`; 'newest'/'oldest' = by نوا date. */
    sortMode: 'manual' | 'newest' | 'oldest';
    coverPath?: string | null;
    /** Cache-bust token bumped on each cover upload — the cover is written to a fixed
        path, so without this the browser keeps showing the old (cached) image. */
    coverBust?: number;
    showOnHome: boolean;
    visible?: boolean;
    expanded: boolean;
    trackPickerOpen: boolean;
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
  // Drag state for reordering tracks *within* a manual playlist: { rowIdx, from }.
  const [trackReorderDrag, setTrackReorderDrag] = useState<{ rowIdx: number; from: number } | null>(null);
  const trackLabelFromPath = (p: string) => {
    const base = (p.split('/').pop() || p);
    return base.replace(/\.[^.]+$/, '').replace(/^\d+[-_.\s]+/, '').replace(/[-_]+/g, ' ').trim() || p;
  };
  const moveTrackInRow = (rowIdx: number, from: number, to: number) =>
    setDailyPlaylistRows((rows) => {
      if (from === to || from < 0 || to < 0) return rows;
      const next = rows.slice();
      const row = next[rowIdx];
      if (!row || from >= row.paths.length || to >= row.paths.length) return rows;
      const paths = row.paths.slice();
      const [moved] = paths.splice(from, 1);
      paths.splice(to, 0, moved);
      next[rowIdx] = { ...row, paths, sortMode: 'manual' };
      return next;
    });
  const [dailySuggestDragId, setDailySuggestDragId] = useState<string | null>(null);
  const dailySuggestDropLockRef = React.useRef(false);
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
          return {
            id: String(p.id || ''),
            name: stripPlaylistFlairFromName(String(p.name || '')),
            genres: Array.isArray(p.genres) ? p.genres.map((g: string) => String(g).trim()).filter(Boolean) : [],
            trackCount,
            paths,
            sortMode: p.sortMode === 'newest' || p.sortMode === 'oldest' ? p.sortMode : 'manual',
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
    } catch (err) {
      console.error(err);
      toast.error('خطا در بارگذاری تنظیمات پیشنهادات');
    } finally {
      setSuggestionsLoading(false);
    }
  };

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
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/admin/suggestions-config/playlist-cover/${encodeURIComponent(id)}`);
    xhr.withCredentials = true;
    xhr.responseType = 'json';
    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable) {
        const pct = Math.round((e.loaded / e.total) * 100);
        toast.loading(`آپلود کاور… ${pct}%`, { id: `cover-upload-${rowIdx}` });
      }
    });
    xhr.onload = () => {
      toast.dismiss(`cover-upload-${rowIdx}`);
      if (xhr.status >= 200 && xhr.status < 300) {
        const data = xhr.response as Record<string, unknown>;
        setDailyPlaylistRows((rows) => {
          const next = rows.slice();
          next[rowIdx] = { ...next[rowIdx], coverPath: (data?.coverPath as string) ?? null, coverBust: Date.now() };
          return next;
        });
        toast.success('کاور آپلود شد');
      } else {
        toast.error('آپلود کاور ناموفق بود');
      }
    };
    xhr.onerror = () => { toast.dismiss(`cover-upload-${rowIdx}`); toast.error('آپلود کاور ناموفق بود'); };
    xhr.send(form);
  };

  const removeSuggestionCover = async (rowIdx: number) => {
    const row = dailyPlaylistRows[rowIdx];
    const id = row?.id?.trim();
    if (!id) return;
    try {
      const res = await adminFetch(`/api/admin/suggestions-config/playlist-cover/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('delete_failed');
      setDailyPlaylistRows((rows) => {
        const next = rows.slice();
        next[rowIdx] = { ...next[rowIdx], coverPath: null };
        return next;
      });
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
        alert('تنظیمات حمایت مالی بروزرسانی شد');
      } else {
        alert('خطا در بروزرسانی حمایت مالی');
      }
    } catch (err) {
      console.error(err);
      alert('خطای شبکه');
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

  const handleAddReferralCode = () => {
    const code = prompt('Enter new referral code:');
    if (!code) return;
    if (referralCodes.includes(code)) return alert('Code already exists');
    const newCodes = [...referralCodes, code];
    updateReferralCodes(newCodes);
  };

  const handleDeleteReferralCode = (code: string) => {
    if (!confirm(`Are you sure you want to delete code ${code}?`)) return;
    const newCodes = referralCodes.filter(c => c !== code);
    updateReferralCodes(newCodes);
  };

  const handleExpireReferralCode = (code: string) => {
    if (!confirm(`Are you sure you want to expire code ${code}? New users won't be able to use it.`)) return;
    const newActive = referralCodes.filter(c => c !== code);
    const newExpired = [...expiredReferralCodes, code];
    updateReferralCodes(newActive, newExpired);
  };

  const updateReferralCodes = async (codes: string[], expired?: string[]) => {
    try {
      const res = await adminFetch('/api/admin/referral-codes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          referralCodes: codes,
          expiredReferralCodes: expired || expiredReferralCodes
        })
      });
      if (res.ok) {
        const data = await res.json();
        setReferralCodes(data.referralCodes);
        setExpiredReferralCodes(data.expiredReferralCodes);
      }
    } catch (err) {
      alert('Failed to update referral codes');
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
    if (!window.confirm('حذف this feedback entry?')) return;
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
    if (!window.confirm(`حذف uploaded track "${fileName}"? This removes it from the public موسیقی‌های برگزاری شده playlist as well.`)) return;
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

  const handleUserClick = async (u: User) => {
      setSelectedUser(u);
      try {
          const res = await adminFetch(`/api/admin/users/${u.username}/history`);
          const data = await res.json();
          setSelectedUser({ ...u, listeningHistory: data.history });
          setUserStats(data.stats);
      } catch (err) {
          console.error('Failed to fetch history:', err);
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
        loadUsers();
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
  };

  const handleCopyApiDocs = () => {
    const docs = `// Khime Referral API Documentation

// 1. Check Referral Code Validity
// Use this to validate a code before registration
GET /api/auth/check-referral?code=YOUR_CODE
Response: 
{ 
  "valid": boolean, 
  "expired": boolean, 
  "message": string (optional error message) 
}

// 2. Register User with Referral
// Include the referralCode in the registration payload
POST /api/auth/register
Body: 
{ 
  "username": "...", 
  "password": "...", 
  "referralCode": "..." 
}
Response: 
{ 
  "success": boolean, 
  "user": { ... } 
}`;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(docs);
      alert('API Documentation copied to clipboard!');
    } else {
      alert('Clipboard not available. Please copy manually.');
    }
  };

  const handleCopyCode = (code: string) => {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code);
      toast?.success('Copied to clipboard');
    }
  };

  const [usersPage, setUsersPage] = useState(1);
  const [usersHasMore, setUsersHasMore] = useState(false);
  const [usersTotal, setUsersTotal] = useState(0);

  const loadUsers = async (silent = false, page = 1, append = false) => {
    if (!silent) setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), limit: '50' });
      if (searchQuery.trim()) params.set('q', searchQuery.trim());
      const [listRes, statsRes, leaderboardRes] = await Promise.all([
        adminFetch(`/api/admin/users?${params}`),
        page === 1 && !append ? adminFetch('/api/admin/users/stats') : Promise.resolve(null),
        page === 1 && !append ? adminFetch('/api/admin/users/leaderboard?limit=5') : Promise.resolve(null),
      ]);
      if (listRes.ok) {
        const data = await listRes.json();
        const batch = data.users || [];
        setUsers((prev) => (append ? [...prev, ...batch] : batch));
        setUsersPage(data.page || page);
        setUsersHasMore(!!data.hasMore);
        setUsersTotal(data.total ?? batch.length);
      }
      if (statsRes?.ok) {
        const statsData = await statsRes.json();
        setStats((prev) => ({
          ...prev,
          totalUsers: statsData.totalUsers ?? 0,
          totalPlaylists: statsData.totalPlaylists ?? 0,
          totalLikes: statsData.totalLikes ?? 0,
        }));
      }
      if (leaderboardRes?.ok) {
        const lb = await leaderboardRes.json();
        setLeaderboard({
          topByListenTime: lb.topByListenTime || [],
          topByPlays: lb.topByPlays || [],
        });
      }
    } catch (err) {
      console.error('Failed to load users:', err);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  const handlePasswordReset = async (username: string) => {
    const newPassword = prompt(`Enter new password for ${username}:`);
    if (!newPassword) return;
    try {
      const res = await adminFetch(`/api/admin/users/${username}/password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPassword })
      });
      if (res.ok) alert('Password updated successfully');
    } catch (err) {
      alert('Failed to update password');
    }
  };

  const handleUserUpdate = async (username: string, updates: any) => {
    try {
      const res = await adminFetch(`/api/admin/users/${username}/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates)
      });
      if (res.ok) {
        loadUsers();
        alert('User updated successfully');
      }
    } catch (err) {
      alert('Update failed');
    }
  };

  useEffect(() => {
    if (!isLoggedIn || activeTab !== 'users') return;
    const t = window.setTimeout(() => {
      void loadUsers(true, 1, false);
    }, 300);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, isLoggedIn, activeTab]);

  const filteredUsers = users;

  if (!isLoggedIn) {
    return (
      <div className="min-h-screen bg-[#0f172a] flex items-center justify-center p-4 font-sans">
        <Toaster position="top-right" theme="dark" closeButton richColors />
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="w-full max-w-md bg-[#1e293b] rounded-2xl p-8 shadow-2xl border border-white/5"
        >
          <div className="flex justify-center mb-8">
            <div className="w-16 h-16 bg-blue-600 rounded-2xl flex items-center justify-center shadow-lg shadow-blue-600/20 rotate-12">
              <Shield size={32} className="text-white -rotate-12" />
            </div>
          </div>
          <h1 className="text-3xl font-black text-center text-white mb-2">پنل مدیریت</h1>
          <p className="text-slate-400 text-center mb-8">دسترسی امن به مدیریت سیستم</p>
          
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-500 uppercase mb-2 ml-1">نام کاربری</label>
              <input 
                name="username"
                type="text" 
                required
                className="w-full bg-[#0f172a] border border-slate-700 rounded-xl px-4 py-3 text-white focus:ring-2 focus:ring-blue-500 transition-all outline-none disabled:opacity-50 disabled:cursor-not-allowed"
                placeholder="نام کاربری مدیر"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-500 uppercase mb-2 ml-1">رمز عبور</label>
              <input 
                name="password"
                type="password" 
                required
                className="w-full bg-[#0f172a] border border-slate-700 rounded-xl px-4 py-3 text-white focus:ring-2 focus:ring-blue-500 transition-all outline-none disabled:opacity-50 disabled:cursor-not-allowed"
                placeholder="رمز عبور مدیر"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-500 uppercase mb-2 ml-1">کد دو مرحله‌ای (در صورت فعال بودن)</label>
              <input
                name="otpCode"
                type="text"
                inputMode="numeric"
                className="w-full bg-[#0f172a] border border-slate-700 rounded-xl px-4 py-3 text-white focus:ring-2 focus:ring-blue-500 transition-all outline-none"
                placeholder="123456"
              />
            </div>
            <button 
              type="submit"
              className="w-full bg-blue-600 text-white font-bold py-4 rounded-xl hover:bg-blue-500 transition-all shadow-lg shadow-blue-600/20 mt-4 flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              ورود به پیشخوان <ArrowRight size={18} />
            </button>
          </form>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0f172a] text-slate-200 font-sans lg:flex overflow-hidden relative" dir="rtl">
      <Toaster position="top-right" theme="dark" closeButton richColors />
      {mobileMenuOpen ? (
        <button
          type="button"
          aria-label="بستن منوی کناری"
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 z-40 bg-black/55 lg:hidden"
        />
      ) : null}
      {/* Sidebar */}
      <aside
        className={`fixed right-0 top-0 z-50 h-full w-[85vw] max-w-72 min-h-0 bg-[#1e293b] border-l border-white/5 flex flex-col shrink-0 transition-transform duration-300 lg:static lg:z-auto lg:w-64 lg:max-w-none lg:border-l-0 lg:border-r ${
          mobileMenuOpen ? 'translate-x-0' : 'translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="p-4 sm:p-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-blue-600 rounded-lg flex items-center justify-center">
            <Shield size={20} className="text-white" />
          </div>
          <span className="font-black text-xl text-white tracking-tight">خیمه</span>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-2 rounded-lg text-slate-300 hover:bg-white/10"
            aria-label="بستن منو"
          >
            <X size={18} />
          </button>
        </div>
        
        <nav className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-4 space-y-2 custom-scrollbar">
          <button 
            onClick={() => setActiveTab('users')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'users' ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <Users size={20} /> کاربران
          </button>
          <button
            onClick={() => setActiveTab('analytics')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'analytics' ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <BarChart2 size={20} /> آنالیز
          </button>
          <button
            onClick={() => setActiveTab('artists')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'artists' ? 'bg-violet-600 text-white shadow-lg shadow-violet-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <BadgeCheck size={20} /> آرتیست‌ها
          </button>
          <button
            onClick={() => setActiveTab('namayeh')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'namayeh' ? 'bg-violet-600 text-white shadow-lg shadow-violet-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <Clapperboard size={20} /> نمایه‌ها
          </button>
          <button
            onClick={() => setActiveTab('capacity')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'capacity' ? 'bg-teal-600 text-white shadow-lg shadow-teal-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <Signal size={20} /> ظرفیت زنده
          </button>
          <button
            onClick={() => setActiveTab('music-catalog')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'music-catalog' ? 'bg-teal-600 text-white shadow-lg shadow-teal-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <Music size={20} /> مدیریت نوحه و مناجات
          </button>
          <button
            onClick={() => setActiveTab('suggestions')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'suggestions' ? 'bg-violet-600 text-white shadow-lg shadow-violet-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <ListMusic size={20} /> پلی‌لیست‌ها
          </button>
          <button
            onClick={() => setActiveTab('home-explore')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'home-explore' ? 'bg-teal-600 text-white shadow-lg shadow-teal-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <Compass size={20} /> کاوش · صفحهٔ اصلی
          </button>
          <button
            onClick={() => setActiveTab('home-promo')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'home-promo' ? 'bg-cyan-600 text-white shadow-lg shadow-cyan-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <ImagePlus size={20} /> اسلایدر پیشنهاد ویژه
          </button>
          <button
            onClick={() => setActiveTab('donate')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'donate' ? 'bg-amber-600 text-white shadow-lg shadow-amber-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <Coffee size={20} /> لینک دونیت
          </button>
          <button
            onClick={() => setActiveTab('readiness')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'readiness' ? 'bg-teal-600 text-white shadow-lg shadow-teal-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <Shield size={20} /> آمادگی راه‌اندازی
          </button>
          <button
            onClick={() => setActiveTab('requests')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'requests' ? 'bg-cyan-600 text-white shadow-lg shadow-cyan-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <BarChart2 size={20} /> درخواست‌های API
          </button>
          <button
            onClick={() => setActiveTab('incidents')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'incidents' ? 'bg-amber-600 text-white shadow-lg shadow-amber-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <AlertTriangle size={20} /> حوادث
          </button>
          <button 
            onClick={() => setActiveTab('notifications')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'notifications' ? 'bg-purple-600 text-white shadow-lg shadow-purple-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <Bell size={20} /> اعلان‌ها
          </button>
          <button 
            onClick={() => setActiveTab('activity')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'activity' ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <Activity size={20} /> گزارش فعالیت‌ها
          </button>
          <button 
            onClick={() => setActiveTab('monitoring')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'monitoring' ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <Database size={20} /> نظارت
          </button>
          <button
            onClick={() => setActiveTab('backup')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'backup' ? 'bg-teal-600 text-white shadow-lg shadow-teal-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <Archive size={20} /> بکاپ دیتابیس
          </button>
          <button
            onClick={() => setActiveTab('uploads')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'uploads' ? 'bg-teal-600 text-white shadow-lg shadow-teal-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <UploadCloud size={20} /> بارگذاری‌های کاربر
          </button>
          <button
            onClick={() => setActiveTab('lyrics')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'lyrics' ? 'bg-teal-600 text-white shadow-lg shadow-teal-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <ListMusic size={20} /> مدیریت شعر
          </button>
          <button
            onClick={() => setActiveTab('user-reports')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'user-reports' ? 'bg-amber-600 text-white shadow-lg shadow-amber-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <AlertTriangle size={20} /> گزارش‌های کاربران
          </button>
          <button
            onClick={() => setActiveTab('feedback')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'feedback' ? 'bg-rose-600 text-white shadow-lg shadow-rose-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <MessageCircle size={20} /> بازخوردها
            {feedbackUnseen > 0 ? (
              <span className="ml-auto inline-flex min-w-5 h-5 items-center justify-center rounded-full bg-rose-500 text-[10px] font-black px-1.5">
                {feedbackUnseen > 99 ? '99+' : feedbackUnseen}
              </span>
            ) : null}
          </button>
          {/* Referral codes — disabled for Khime v1 */}
          <Link 
            to="/files"
            className="w-full flex items-center gap-3 px-4 py-3 text-slate-400 hover:bg-white/5 rounded-xl transition-colors font-bold disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Folder size={20} /> باز کردن فایلیفای
          </Link>
          <button 
            onClick={() => setActiveTab('settings')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'settings' ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/20' : 'text-slate-400 hover:bg-white/5'}`}
          >
            <Settings size={20} /> تنظیمات
          </button>
          {adminRole === 'owner' && (
            <button
              onClick={() => setActiveTab('admins')}
              className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'admins' ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/20' : 'text-slate-400 hover:bg-white/5'}`}
            >
              <Shield size={18} /> نقش‌های مدیر
            </button>
          )}
          {adminRole === 'owner' && (
            <button
              onClick={() => setActiveTab('managers')}
              className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-all ${activeTab === 'managers' ? 'bg-teal-600 text-white shadow-lg shadow-teal-600/20' : 'text-slate-400 hover:bg-white/5'}`}
            >
              <Music size={18} /> مدیران برنامه
            </button>
          )}
        </nav>
        
        <div className="p-4 border-t border-white/5">
          <button 
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-4 py-3 text-red-400 hover:bg-red-400/10 rounded-xl transition-colors font-bold disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <LogOut size={20} /> خروج
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="min-w-0 flex-1 flex flex-col overflow-hidden">
        {/* Header */}
        <header className="h-16 sm:h-20 bg-[#1e293b]/50 backdrop-blur-md border-b border-white/5 px-3 sm:px-5 lg:px-8 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 lg:hidden">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="inline-flex items-center justify-center rounded-lg border border-white/10 bg-white/5 p-2 text-slate-200"
              aria-label="باز کردن منوی مدیریت"
            >
              <GripVertical size={16} />
            </button>
          </div>
          <div className="relative w-full max-w-[14rem] sm:max-w-sm lg:w-96">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500" size={18} />
            <input 
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="جستجوی کاربران بر اساس نام یا نام کاربری..."
              className="w-full bg-[#0f172a] border border-slate-700 rounded-xl py-2 pl-10 pr-3 sm:py-2.5 sm:pl-12 sm:pr-4 text-xs sm:text-sm focus:ring-2 focus:ring-blue-500 outline-none transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            />
          </div>
          
          <div className="flex items-center gap-2 sm:gap-4">
            <div className="text-right hidden sm:block">
              <p className="text-sm font-bold text-white">مدیر</p>
              <p className="text-xs text-slate-500 uppercase font-black">پنل خیمه</p>
            </div>
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 border-2 border-white/10" />
          </div>
        </header>

        {/* Dashboard Content */}
        <div
          ref={adminMainScrollRef}
          className="flex-1 overflow-y-auto p-3 sm:p-5 lg:p-8 custom-scrollbar"
        >
          {activeTab === 'users' ? (
            <>
              {/* Stats Grid */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
                <div className="bg-[#1e293b] p-6 rounded-2xl border border-white/5 shadow-lg">
                  <div className="flex items-center justify-between mb-4">
                    <p className="text-xs font-black text-slate-500 uppercase tracking-widest">کل کاربران</p>
                    <Users size={20} className="text-blue-500" />
                  </div>
                  <h2 className="text-3xl font-black text-white">{stats.totalUsers}</h2>
                  <p className="text-[10px] text-slate-500 mt-2">حساب‌های ثبت‌شده</p>
                </div>
                <div className="bg-[#1e293b] p-6 rounded-2xl border border-white/5 shadow-lg">
                  <div className="flex items-center justify-between mb-4">
                    <p className="text-xs font-black text-slate-500 uppercase tracking-widest">کل لیست‌پخش‌ها</p>
                    <Music size={20} className="text-purple-500" />
                  </div>
                  <h2 className="text-3xl font-black text-white">{stats.totalPlaylists}</h2>
                  <p className="text-[10px] text-slate-500 mt-2">لیست‌پخش‌های ساخته‌شده توسط کاربران</p>
                </div>
                <div className="bg-[#1e293b] p-6 rounded-2xl border border-white/5 shadow-lg">
                  <div className="flex items-center justify-between mb-4">
                    <p className="text-xs font-black text-slate-500 uppercase tracking-widest">فضای مصرف‌شده</p>
                    <Database size={20} className="text-teal-500" />
                  </div>
                  <h2 className="text-3xl font-black text-white">{(stats.totalStorage / (1024 * 1024 * 1024)).toFixed(2)} GB</h2>
                  <p className="text-[10px] text-slate-500 mt-2">آزاد: {(stats.freeStorage / (1024 * 1024 * 1024)).toFixed(2)} GB</p>
                </div>
              </div>

              {/* Top Listeners Section */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
                <div className="bg-[#1e293b] p-6 rounded-2xl border border-white/5 shadow-lg">
                  <div className="flex items-center justify-between mb-6">
                    <h3 className="text-sm font-black text-white uppercase tracking-widest flex items-center gap-2">
                      <TrendingUp size={18} className="text-teal-500" /> بیشترین زمان گوش دادن
                    </h3>
                    <BarChart2 size={18} className="text-slate-500" />
                  </div>
                  <div className="space-y-4">
                    {leaderboard.topByListenTime.length === 0 ? (
                      <p className="text-xs text-slate-500 text-center py-6">هنوز داده‌ای ثبت نشده</p>
                    ) : (
                    leaderboard.topByListenTime.map((u, i) => (
                        <div key={u.username} className="flex items-center justify-between group cursor-pointer" onClick={() => handleUserClick(u as unknown as User)}>
                          <div className="flex items-center gap-3">
                            <span className="text-xs font-black text-slate-600 w-4">{i + 1}</span>
                            <UserAvatar
                              profilePic={u.profilePic ? String(u.profilePic) : null}
                              className="w-8 h-8 border border-white/5"
                              roundedClassName="rounded-lg"
                              iconClassName="w-[50%] h-[50%]"
                            />
                            <div>
                              <p className="text-xs font-bold text-white group-hover:text-blue-400 transition-colors">{u.displayName}</p>
                              <p className="text-[10px] text-slate-500 font-mono">@{u.username}</p>
                            </div>
                          </div>
                          <div className="text-right">
                            <p className="text-xs font-black text-teal-500">{formatDuration(u.totalDurationSec)}</p>
                            <p className="text-[10px] text-slate-600 uppercase font-black">زمان گوش دادن</p>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="bg-[#1e293b] p-6 rounded-2xl border border-white/5 shadow-lg">
                  <div className="flex items-center justify-between mb-6">
                    <h3 className="text-sm font-black text-white uppercase tracking-widest flex items-center gap-2">
                      <Music size={18} className="text-blue-500" /> فعال‌ترین کاربران (پخش)
                    </h3>
                    <Activity size={18} className="text-slate-500" />
                  </div>
                  <div className="space-y-4">
                    {leaderboard.topByPlays.length === 0 ? (
                      <p className="text-xs text-slate-500 text-center py-6">هنوز داده‌ای ثبت نشده</p>
                    ) : (
                    leaderboard.topByPlays.map((u, i) => (
                        <div key={u.username} className="flex items-center justify-between group cursor-pointer" onClick={() => handleUserClick(u as unknown as User)}>
                          <div className="flex items-center gap-3">
                            <span className="text-xs font-black text-slate-600 w-4">{i + 1}</span>
                            <UserAvatar
                              profilePic={u.profilePic ? String(u.profilePic) : null}
                              className="w-8 h-8 border border-white/5"
                              roundedClassName="rounded-lg"
                              iconClassName="w-[50%] h-[50%]"
                            />
                            <div>
                              <p className="text-xs font-bold text-white group-hover:text-blue-400 transition-colors">{u.displayName}</p>
                              <p className="text-[10px] text-slate-500 font-mono">@{u.username}</p>
                            </div>
                          </div>
                          <div className="text-right">
                            <p className="text-xs font-black text-blue-500">{u.totalPlays.toLocaleString('fa-IR')}</p>
                            <p className="text-[10px] text-slate-600 uppercase font-black">پخش‌ها</p>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {/* System Quick عملیات */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
                <div className="bg-[#1e293b] p-6 rounded-2xl border border-white/5 shadow-lg">
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="text-sm font-black text-white uppercase tracking-widest">رمز فایل‌منیجر</h3>
                    <Settings size={18} className="text-slate-500" />
                  </div>
                  <div className="flex gap-2">
                    <input 
                      type="password"
                      value={fmPassword}
                      onChange={(e) => setFmPassword(e.target.value)}
                      className="flex-1 bg-black/20 border border-white/5 rounded-xl px-4 py-2 text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none"
                      placeholder="رمز قوی جدید (حداقل ۱۰ کاراکتر)"
                    />
                    <button 
                      onClick={() => handleUpdateFmPassword()}
                      className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-xl text-xs font-bold transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      ذخیره
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-500 mt-2 italic">
                    وضعیت: {fmPasswordConfigured ? 'تنظیم شده' : 'تنظیم نشده'}
                  </p>
                </div>

                <div className="bg-black/20 rounded-2xl border border-white/5 p-6 backdrop-blur-xl">
                  <h3 className="text-lg font-bold text-white mb-2 flex items-center gap-2">
                    <Settings className="text-teal-400" size={20} />
                    تنظیمات حمایت مالی (Donate)
                  </h3>
                  <p className="text-sm text-slate-400 mb-6 leading-relaxed">
                    با فعال‌سازی و تنظیم این بخش، دکمه حمایت مالی در منوی اپلیکیشن نمایش داده می‌شود.
                  </p>
                  
                  <div className="flex flex-col gap-4">
                    <label className="flex items-center gap-3 cursor-pointer select-none">
                      <div className="relative inline-flex items-center">
                        <input
                          type="checkbox"
                          checked={donateConfig.enabled}
                          onChange={(e) => setDonateConfig({...donateConfig, enabled: e.target.checked})}
                          className="sr-only peer"
                        />
                        <div className="w-11 h-6 bg-white/10 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-teal-500"></div>
                      </div>
                      <span className="text-sm font-medium text-white">نمایش در منوی اپلیکیشن</span>
                    </label>

                    <div className="flex gap-3 mt-2">
                      <input 
                        type="text"
                        value={donateConfig.label}
                        onChange={(e) => setDonateConfig({...donateConfig, label: e.target.value})}
                        className="w-1/3 bg-black/20 border border-white/5 rounded-xl px-4 py-2 text-sm text-white focus:ring-2 focus:ring-teal-500 outline-none"
                        placeholder="عنوان (مثلا: حمایت مالی)"
                      />
                      <input 
                        type="url"
                        value={donateConfig.url}
                        onChange={(e) => setDonateConfig({...donateConfig, url: e.target.value})}
                        className="flex-1 bg-black/20 border border-white/5 rounded-xl px-4 py-2 text-sm text-white focus:ring-2 focus:ring-teal-500 outline-none"
                        placeholder="لینک (https://zarinp.al/...)"
                        dir="ltr"
                      />
                    </div>
                    
                    <button 
                      onClick={handleUpdateDonateLink}
                      className="bg-teal-500 hover:bg-teal-400 text-black px-6 py-2.5 rounded-xl font-bold transition-all mt-2 w-max"
                    >
                      ذخیره تنظیمات
                    </button>
                  </div>
                </div>

                <div className="bg-black/20 rounded-2xl border border-white/5 p-6 backdrop-blur-xl">
                  <h3 className="text-lg font-bold text-white mb-2 flex items-center gap-2">
                    <Settings className="text-teal-400" size={20} />
                    نسخه اپلیکیشن موبایل (آپدیت اجباری)
                  </h3>
                  <p className="text-sm text-slate-400 mb-6 leading-relaxed">
                    حداقل نسخه‌ی مجاز را تعیین کنید؛ اپ موبایل با صدا زدن
                    <span dir="ltr" className="mx-1 font-mono text-teal-300">/api/app/version</span>
                    می‌فهمد که کاربر باید آپدیت اجباری شود یا نه. (بقیه‌ی منطق سمت اپ موبایل هندل می‌شود.)
                  </p>

                  <div className="flex flex-col gap-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <p className="text-xs font-bold text-slate-300 mb-2">اندروید (Android)</p>
                        <div className="flex flex-col gap-2">
                          <input type="text" dir="ltr" value={appVersionConfig.minVersion.android}
                            onChange={(e) => setAppVersionConfig({ ...appVersionConfig, minVersion: { ...appVersionConfig.minVersion, android: e.target.value } })}
                            className="bg-black/20 border border-white/5 rounded-xl px-4 py-2 text-sm text-white focus:ring-2 focus:ring-teal-500 outline-none" placeholder="حداقل نسخه مجاز (مثلا 1.2.0)" />
                          <input type="text" dir="ltr" value={appVersionConfig.latestVersion.android}
                            onChange={(e) => setAppVersionConfig({ ...appVersionConfig, latestVersion: { ...appVersionConfig.latestVersion, android: e.target.value } })}
                            className="bg-black/20 border border-white/5 rounded-xl px-4 py-2 text-sm text-white focus:ring-2 focus:ring-teal-500 outline-none" placeholder="آخرین نسخه (مثلا 1.3.0)" />
                          <input type="url" dir="ltr" value={appVersionConfig.updateUrl.android}
                            onChange={(e) => setAppVersionConfig({ ...appVersionConfig, updateUrl: { ...appVersionConfig.updateUrl, android: e.target.value } })}
                            className="bg-black/20 border border-white/5 rounded-xl px-4 py-2 text-sm text-white focus:ring-2 focus:ring-teal-500 outline-none" placeholder="لینک دانلود/استور اندروید" />
                        </div>
                      </div>
                      <div>
                        <p className="text-xs font-bold text-slate-300 mb-2">آی‌اواس (iOS)</p>
                        <div className="flex flex-col gap-2">
                          <input type="text" dir="ltr" value={appVersionConfig.minVersion.ios}
                            onChange={(e) => setAppVersionConfig({ ...appVersionConfig, minVersion: { ...appVersionConfig.minVersion, ios: e.target.value } })}
                            className="bg-black/20 border border-white/5 rounded-xl px-4 py-2 text-sm text-white focus:ring-2 focus:ring-teal-500 outline-none" placeholder="حداقل نسخه مجاز (مثلا 1.2.0)" />
                          <input type="text" dir="ltr" value={appVersionConfig.latestVersion.ios}
                            onChange={(e) => setAppVersionConfig({ ...appVersionConfig, latestVersion: { ...appVersionConfig.latestVersion, ios: e.target.value } })}
                            className="bg-black/20 border border-white/5 rounded-xl px-4 py-2 text-sm text-white focus:ring-2 focus:ring-teal-500 outline-none" placeholder="آخرین نسخه (مثلا 1.3.0)" />
                          <input type="url" dir="ltr" value={appVersionConfig.updateUrl.ios}
                            onChange={(e) => setAppVersionConfig({ ...appVersionConfig, updateUrl: { ...appVersionConfig.updateUrl, ios: e.target.value } })}
                            className="bg-black/20 border border-white/5 rounded-xl px-4 py-2 text-sm text-white focus:ring-2 focus:ring-teal-500 outline-none" placeholder="لینک دانلود/استور آی‌اواس" />
                        </div>
                      </div>
                    </div>

                    <textarea value={appVersionConfig.message}
                      onChange={(e) => setAppVersionConfig({ ...appVersionConfig, message: e.target.value })}
                      rows={2}
                      className="bg-black/20 border border-white/5 rounded-xl px-4 py-2 text-sm text-white focus:ring-2 focus:ring-teal-500 outline-none resize-none"
                      placeholder="پیام آپدیت (اختیاری) — در دیالوگ آپدیت اپ نمایش داده می‌شود" />

                    <button onClick={handleUpdateAppVersion} disabled={appVersionSaving}
                      className="bg-teal-500 hover:bg-teal-400 disabled:opacity-50 text-black px-6 py-2.5 rounded-xl font-bold transition-all mt-2 w-max">
                      {appVersionSaving ? 'در حال ذخیره…' : 'ذخیره تنظیمات نسخه'}
                    </button>
                  </div>
                </div>

                {/* سیستم معرفی — غیرفعال در نسخه فعلی */}
              </div>

              {/* کاربران Table */}
              <div className="bg-[#1e293b] rounded-2xl border border-white/5 shadow-xl overflow-hidden">
                <div className="p-6 border-b border-white/5 flex items-center justify-between">
                  <h2 className="text-xl font-black text-white">مدیریت کاربران</h2>
                  <div className="flex items-center gap-2">
                    <button 
                      onClick={() => loadUsers(true)}
                      className="p-2 bg-white/5 hover:bg-white/10 text-white/70 hover:text-white rounded-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                      title="به‌روزرسانی کاربران"
                    >
                      <RefreshCw size={18} />
                    </button>
                    <button className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-lg text-sm font-bold flex items-center gap-2 transition-all disabled:opacity-50 disabled:cursor-not-allowed">
                      <UserPlus size={18} /> افزودن کاربر
                    </button>
                  </div>
                </div>
                
                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="text-slate-500 text-xs font-black uppercase tracking-widest bg-black/20">
                        <th className="py-4 px-6">پروفایل کاربر</th>
                        <th className="py-4 px-6">آمار</th>
                        <th className="py-4 px-6">تاریخ عضویت</th>
                        <th className="py-4 px-6 text-right">عملیات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {loading ? (
                        <tr>
                          <td colSpan={4} className="py-20 text-center text-slate-500 italic">در حال بارگذاری کاربران...</td>
                        </tr>
                      ) : filteredUsers.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0)).map(u => (
                        <tr key={u.username} className="hover:bg-white/5 transition-colors group cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed" onClick={() => handleUserClick(u)}>
                          <td className="py-4 px-6">
                            <div className="flex items-center gap-4">
                              <UserAvatar
                                profilePic={u.profilePic}
                                className="w-12 h-12 border border-white/10"
                                roundedClassName="rounded-xl"
                                iconClassName="w-[46%] h-[46%]"
                              />
                              <div>
                                <p className="font-bold text-white group-hover:text-blue-400 transition-colors disabled:opacity-50 disabled:cursor-not-allowed">{u.displayName}</p>
                                <p className="text-xs text-slate-500 font-mono">@{u.username}</p>
                                {u.role === 'artist' ? (
                                  <span className="inline-block mt-1 text-[10px] font-bold text-violet-300 bg-violet-500/15 px-2 py-0.5 rounded-full">
                                    آرتیست
                                  </span>
                                ) : u.signupLabel ? (
                                  <span className={`inline-block mt-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                    u.signupSource === 'pre-registration'
                                      ? 'text-amber-300 bg-amber-500/15'
                                      : 'text-slate-300 bg-white/10'
                                  }`}>
                                    {u.signupLabel}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          </td>
                          <td className="py-4 px-6">
                            <div className="flex items-center gap-4">
                              <div className="flex flex-col">
                                <span className="text-white font-bold">{u.playlistsCount}</span>
                                <span className="text-[10px] text-slate-500 uppercase font-black">لیست‌پخش‌ها</span>
                              </div>
                              <div className="w-px h-6 bg-white/10" />
                              <div className="flex flex-col">
                                <span className="text-white font-bold">{u.favoritesCount}</span>
                                <span className="text-[10px] text-slate-500 uppercase font-black">پسندها</span>
                              </div>
                            </div>
                          </td>
                          <td className="py-4 px-6">
                            <div className="flex items-center gap-2 text-slate-400 text-sm">
                              <Calendar size={14} />
                              {new Date(u.createdAt).toLocaleDateString()}
                            </div>
                          </td>
                          <td className="py-4 px-6">
                            <div className="flex items-center justify-end gap-2">
                              {adminRole === 'owner' && (
                                <>
                                  <button 
                                    onClick={() => handlePasswordReset(u.username)}
                                    className="p-2 hover:bg-blue-600/20 text-blue-400 rounded-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                                    title="بازنشانی رمزعبورword"
                                  >
                                    <Key size={18} />
                                  </button>
                                  <button 
                                    onClick={() => {
                                      const newName = prompt('Enter new display name:', u.displayName);
                                      if (newName) handleUserUpdate(u.username, { displayName: newName });
                                    }}
                                    className="p-2 hover:bg-teal-600/20 text-teal-400 rounded-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                                    title="ویرایش کاربر"
                                  >
                                    <Edit3 size={18} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      const next = u.role === 'artist' ? 'user' : 'artist';
                                      void handleUserUpdate(u.username, { role: next });
                                    }}
                                    className="px-2 py-1.5 rounded-lg text-[10px] font-bold bg-violet-600/20 text-violet-300 hover:bg-violet-600/30"
                                    title="تغییر نقش آرتیست"
                                  >
                                    {u.role === 'artist' ? 'لغو آرتیست' : 'آرتیست'}
                                  </button>
                                  {u.username !== 'admin' && (
                                    <button 
                                      onClick={async () => {
                                        if (confirm(`Are you sure you want to delete user ${u.username}?`)) {
                                          try {
                                            const res = await adminFetch(`/api/admin/users/${u.username}`, { method: 'DELETE' });
                                            if (res.ok) loadUsers();
                                          } catch (err) {
                                            alert('حذف failed');
                                          }
                                        }
                                      }}
                                      className="p-2 hover:bg-red-600/20 text-red-400 rounded-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                                      title="حذف User"
                                    >
                                      <Trash2 size={18} />
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {usersHasMore ? (
                    <div className="p-4 border-t border-white/5 flex justify-center">
                      <button
                        type="button"
                        onClick={() => void loadUsers(true, usersPage + 1, true)}
                        className="px-4 py-2 rounded-xl text-sm font-bold text-blue-400 bg-blue-500/10 border border-blue-500/20 hover:bg-blue-500/20"
                      >
                        بارگذاری بیشتر ({users.length.toLocaleString('fa-IR')} / {usersTotal.toLocaleString('fa-IR')})
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            </>
          ) : activeTab === 'capacity' ? (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div className="bg-[#1e293b] p-6 rounded-2xl border border-white/5 shadow-lg">
                  <p className="text-xs font-black text-slate-500 uppercase tracking-widest mb-2">اتصال‌های زنده</p>
                  <h2 className="text-3xl font-black text-white">{onlineUsersLoading ? '…' : onlineUsers.length}</h2>
                  <p className="text-[10px] text-slate-500 mt-2">اتصال زنده (به‌روز هر ۵ ثانیه)</p>
                </div>
                <div className="bg-[#1e293b] p-6 rounded-2xl border border-white/5 shadow-lg">
                  <p className="text-xs font-black text-slate-500 uppercase tracking-widest mb-2">حافظه ماشین (RSS)</p>
                  <h2 className="text-3xl font-black text-white">
                    {capacityStats?.memory
                      ? `${(capacityStats.memory.used / (1024 * 1024)).toFixed(0)} MB`
                      : '—'}
                  </h2>
                  <p className="text-[10px] text-slate-500 mt-2">
                    {capacityStats?.memory
                      ? `${Number(capacityStats.memory.usagePercent || 0).toFixed(1)}٪ از رم سرور`
                      : 'برای نمونه‌گیری تب ظرفیت زنده را باز کنید'}
                  </p>
                </div>
                <div className="bg-[#1e293b] p-6 rounded-2xl border border-white/5 shadow-lg">
                  <p className="text-xs font-black text-slate-500 uppercase tracking-widest mb-2">وضعیت CPU سرور</p>
                  <h2 className="text-3xl font-black text-white">
                    {capacityStats?.cpu ? `${Number(capacityStats.cpu.usagePercent || 0).toFixed(0)}%` : '—'}
                  </h2>
                  <p className="text-[10px] text-slate-500 mt-2">برای جزئیات بیشتر از بخش پایش استفاده کنید</p>
                </div>
              </div>

              <p className="text-[10px] text-slate-500 font-mono">
                تعداد شعر در پایگاه داده:{' '}
                <span className="text-slate-300 font-bold">{lyricsEntryCount === null ? '…' : lyricsEntryCount.toLocaleString('fa-IR')}</span>
              </p>

              <div className="bg-[#1e293b] rounded-2xl border border-white/5 shadow-xl overflow-hidden">
                <div className="p-6 border-b border-white/5 flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-black text-white inline-flex items-center gap-2">
                      <Headphones size={22} className="text-teal-400" />
                      آنلاین اکنون
                    </h2>
                    <p className="text-sm text-slate-500 mt-1">
                      {onlineUsersLoading
                        ? 'در حال به‌روزرسانی…'
                        : `${onlineUsers.length.toLocaleString('fa-IR')} اتصال فعال`}
                    </p>
                  </div>
                </div>
                <div className="overflow-x-auto max-h-[360px] overflow-y-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="text-slate-500 text-xs font-black uppercase tracking-widest bg-black/20 sticky top-0">
                        <th className="py-3 px-6">کاربر</th>
                        <th className="py-3 px-6">وضعیت</th>
                        <th className="py-3 px-6">در حال پخش</th>
                        <th className="py-3 px-6">IP</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {onlineUsers.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-12 text-center text-slate-500 italic text-sm">
                            اتصال فعالی نیست.
                          </td>
                        </tr>
                      ) : (
                        onlineUsers.map((u) => {
                          const nowPlaying = formatOnlineNowPlaying(u.song);
                          return (
                            <tr key={u.socketId || `${u.username}-${u.ip}`} className="hover:bg-white/5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                              <td className="py-3 px-6">
                                <div className="font-bold text-white text-sm">{u.displayName || u.username}</div>
                                <div className="text-[10px] text-slate-500 font-mono">@{u.username}</div>
                              </td>
                              <td className="py-3 px-6">
                                <span className="text-xs font-bold text-teal-300/90">{onlineStatusFa(u.status)}</span>
                              </td>
                              <td className="py-3 px-6 text-sm text-slate-300 max-w-xs truncate" title={nowPlaying}>
                                {nowPlaying ? nowPlaying : <span className="text-slate-600 italic">—</span>}
                              </td>
                              <td className="py-3 px-6 text-[11px] font-mono text-slate-500">{u.ip || '—'}</td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-[#1e293b] rounded-2xl border border-white/5 p-6">
                <h3 className="text-sm font-black text-white uppercase tracking-widest mb-3 flex items-center gap-2">
                  <Cpu size={18} className="text-sky-400" /> سلامت فرایند (هر ۳۰ ثانیه)
                </h3>
                <div className="overflow-x-auto max-h-56 overflow-y-auto text-[11px] font-mono">
                  <table className="w-full text-left text-slate-300">
                    <thead>
                      <tr className="text-slate-500 uppercase text-[10px]">
                        <th className="py-2 pr-4">زمان</th>
                        <th className="py-2 pr-4">RSS (مگ)</th>
                        <th className="py-2 pr-4">Heap (مگ)</th>
                        <th className="py-2 pr-4">سوکت‌ها</th>
                        <th className="py-2 pr-4">اتاق‌های تلپت</th>
                        <th className="py-2">RSS/میزبان</th>
                      </tr>
                    </thead>
                    <tbody>
                      {healthSamples.slice(-24).reverse().map((s) => (
                        <tr key={s.t} className="border-t border-white/5">
                          <td className="py-1.5 pr-4 whitespace-nowrap">{new Date(s.t).toLocaleTimeString()}</td>
                          <td className="py-1.5 pr-4">{(s.rss / (1024 * 1024)).toFixed(0)}</td>
                          <td className="py-1.5 pr-4">{(s.heapUsed / (1024 * 1024)).toFixed(0)}</td>
                          <td className="py-1.5 pr-4">{s.onlineSockets}</td>
                          
                          <td className="py-1.5">{(Number(s.rssVsMachine || 0) * 100).toFixed(1)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {healthSamples.length === 0 ? (
                    <p className="text-slate-500 text-sm mt-2 italic">هنوز نمونه‌ای نیست — تا ۳۰ ثانیه پس از راه‌اندازی سرور صبر کنید.</p>
                  ) : null}
                </div>
              </div>

              <div className="bg-[#1e293b] rounded-2xl border border-white/5 p-6 space-y-3">
                <h3 className="text-sm font-black text-white uppercase tracking-widest">پیام همگانی به همه کاربران</h3>
                <p className="text-xs text-slate-500 leading-relaxed">
                  پیام کوتاه به همه کاربران متصل در اپ. سرور حداقل ۵ دقیقه فاصله بین ارسال‌ها را اعمال می‌کند.
                </p>
                <textarea
                  value={broadcastMsg}
                  onChange={(e) => setBroadcastMsg(e.target.value)}
                  rows={3}
                  className="w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-teal-500"
                  placeholder="پیام کوتاه (حداکثر ۴۲۰ کاراکتر)"
                />
                <div className="flex flex-wrap items-center gap-3">
                  <select
                    value={broadcastLevel}
                    onChange={(e) => setBroadcastLevel(e.target.value as 'warn' | 'critical')}
                    className="bg-black/30 border border-white/10 rounded-lg px-3 py-2 text-sm text-white"
                  >
                    <option value="warn">هشدار</option>
                    <option value="critical">بحرانی</option>
                  </select>
                  <button
                    type="button"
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
                        toast.error(data.error || 'Broadcast failed');
                      }
                    }}
                    className="bg-teal-600 hover:bg-teal-500 text-white px-4 py-2 rounded-xl text-xs font-bold"
                  >
                    ارسال همگانی
                  </button>
                </div>
              </div>
            </div>
          ) : activeTab === 'readiness' ? (
            <div className="space-y-4 max-w-3xl">
              <h2 className="text-2xl font-black text-white">آمادگی راه‌اندازی</h2>
              <p className="text-sm text-slate-400">
                این موارد همین الان روی سرور بررسی می‌شوند. امنیت کامل را تضمین نمی‌کنند — فقط کمک می‌کنند تنظیمات رایج production روشن باشد.
              </p>
              {!readiness ? (
                <p className="text-slate-500">در حال بارگذاری…</p>
              ) : (
                <>
                  <div className="flex items-center gap-3 mb-2">
                    <span className="text-3xl font-black text-white">{readiness.score.passed}</span>
                    <span className="text-slate-500 text-sm font-bold"> از {readiness.score.total.toLocaleString('fa-IR')} بررسی موفق</span>
                  </div>
                  <ul className="space-y-2">
                    {readiness.items.map((it) => (
                      <li
                        key={it.id}
                        className={`flex items-start gap-3 rounded-xl border px-4 py-3 ${
                          it.ok ? 'border-teal-500/30 bg-teal-500/5' : 'border-amber-500/30 bg-amber-500/5'
                        }`}
                      >
                        {it.ok ? (
                          <CheckCircle2 className="text-teal-400 shrink-0 mt-0.5" size={18} />
                        ) : (
                          <AlertCircle className="text-amber-400 shrink-0 mt-0.5" size={18} />
                        )}
                        <div>
                          <p className="font-bold text-white text-sm">{readinessLabelFa(it.id, it.label)}</p>
                          <p className="text-xs text-slate-400 mt-0.5">{readinessHintFa(it.id, it.hint)}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-8 pt-6 border-t border-white/10 flex flex-col sm:flex-row sm:items-center gap-4">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold text-white">ایندکس کتابخانه موسیقی</p>
                      <p className="text-xs text-slate-500 mt-1">
                        اگر فایل جدید اضافه شده و سرور خودکار ایندکس نکرده، پوشه موسیقی را دوباره اسکن کنید.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={musicReindexBusy}
                      onClick={() => void triggerMusicReindex()}
                      className="shrink-0 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white text-sm font-black transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <RefreshCw size={16} className={musicReindexBusy ? 'animate-spin' : ''} />
                      {musicReindexBusy ? 'در حال شروع…' : 'بازسازی ایندکس موسیقی'}
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : activeTab === 'analytics' ? (
            <div className="space-y-6">
              <AdminAnalyticsPanel adminFetch={adminFetch} />
              <div className="bg-[#1e293b] rounded-2xl border border-white/5 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setVisitLogOpen((v) => !v)}
                  className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-white/5 transition-colors"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {visitLogOpen ? (
                      <ChevronDown size={18} className="text-slate-400 shrink-0" />
                    ) : (
                      <ChevronRight size={18} className="text-slate-400 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-black text-white">لاگ IP بازدید</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        جزئیات بازدید پوسته برای بررسی کمپین
                      </p>
                    </div>
                  </div>
                  <Globe size={18} className="text-indigo-300 shrink-0" />
                </button>
                {visitLogOpen ? (
                  <div className="border-t border-white/5 px-3 py-3 bg-black/20">
                    <p className="text-[11px] text-slate-500 mb-2">{translateVisitLogNote(visitLogNote)}</p>
                    {visitLogLoading ? (
                      <p className="text-slate-500 text-sm py-6 text-center">در حال بارگذاری…</p>
                    ) : visitLogEntries.length === 0 ? (
                      <p className="text-slate-500 text-sm py-6 text-center">هنوز موردی ثبت نشده.</p>
                    ) : (
                      <div className="max-h-[28rem] overflow-y-auto overflow-x-auto rounded-lg border border-white/5">
                        <table className="w-full text-left text-xs whitespace-nowrap">
                          <thead className="text-[10px] uppercase text-slate-500 bg-black/30 sticky top-0">
                            <tr>
                              <th className="py-2 px-2">زمان (محلی)</th>
                              <th className="py-2 px-2">IP</th>
                              <th className="py-2 px-2">کاربر</th>
                              <th className="py-2 px-2 min-w-[14rem]">دستگاه / مرورگر</th>
                              <th className="py-2 px-2">مسیر</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/5 text-slate-300">
                            {visitLogEntries.map((row, idx) => (
                              <tr key={`${row.at}-${row.ip}-${idx}`}>
                                <td className="py-1.5 px-2 font-mono text-[10px]">{new Date(row.at).toLocaleString()}</td>
                                <td className="py-1.5 px-2 font-mono text-[10px]">{row.ip}</td>
                                <td className="py-1.5 px-2">{row.username || '—'}</td>
                                <td className="py-1.5 px-2 max-w-md truncate" title={row.userAgent}>
                                  {row.userAgent || '—'}
                                </td>
                                <td className="py-1.5 px-2 font-mono text-[10px]">{row.path}</td>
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
            <div className="space-y-4">
              <h2 className="text-2xl font-black text-white">حوادث سرور</h2>
              <p className="text-sm text-slate-400 max-w-3xl">
                خطاهای مهم و promiseهای ردشده اینجا ثبت می‌شوند (۲۰۰ مورد آخر). پس از خطای uncaught ممکن است فرایند خاموش شود — لاگ میزبان را هم ببینید.
              </p>
              {incidents.length === 0 ? (
                <p className="text-slate-500 italic">هنوز حادثه‌ای در پایگاه داده ثبت نشده.</p>
              ) : (
                <ul className="space-y-3">
                  {incidents.map((ev, i) => (
                    <li key={`${ev.at}-${i}`} className="bg-[#1e293b] border border-red-500/20 rounded-xl p-4">
                      <p className="text-[10px] text-slate-500 font-mono">
                        {ev.at ? new Date(ev.at).toISOString() : ''} · {ev.kind}
                      </p>
                      <p className="text-sm text-white font-bold mt-1">{ev.message}</p>
                      {ev.stack ? (
                        <pre className="mt-2 text-[11px] text-slate-400 whitespace-pre-wrap max-h-40 overflow-y-auto">{ev.stack}</pre>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : activeTab === 'monitoring' ? (
            <Monitoring />
          ) : activeTab === 'requests' ? (
            <div className="space-y-6">
              <h2 className="text-2xl font-black text-white">مانیتور درخواست‌های API</h2>
              <p className="text-sm text-slate-400 max-w-3xl">
                آمار روزانه درخواست‌های API — دسته‌بندی بر اساس نوع (موزیک، کاور، پلی‌لیست و …). بدون WebSocket.
              </p>
              {requestMetricsLoading && !requestMetrics ? (
                <p className="text-slate-500">در حال بارگذاری…</p>
              ) : requestMetrics?.totals ? (
                <>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <div className="bg-[#1e293b] rounded-xl border border-white/5 p-4">
                      <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest">کل (۱۴ روز)</p>
                      <p className="text-2xl font-black text-white mt-1">{requestMetrics.totals.total.toLocaleString('fa-IR')}</p>
                    </div>
                    {Object.entries(requestMetrics.totals.byCategory || {}).filter(([, v]) => Number(v) > 0).slice(0, 7).map(([cat, val]) => (
                      <div key={cat} className="bg-[#1e293b] rounded-xl border border-white/5 p-4">
                        <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest">{({ music: 'موزیک', cover: 'کاور', playlist: 'پلی‌لیست', auth: 'ورود', user: 'کاربر', namayeh: 'نمایه', lyrics: 'شعر', admin: 'ادمین', static: 'استاتیک', other: 'سایر' } as Record<string, string>)[cat] || cat}</p>
                        <p className="text-2xl font-black text-teal-300 mt-1">{Number(val).toLocaleString('fa-IR')}</p>
                      </div>
                    ))}
                  </div>
                  <div className="bg-[#1e293b] rounded-2xl border border-white/5 overflow-hidden">
                    <div className="px-4 py-3 border-b border-white/5 flex justify-between items-center">
                      <h3 className="text-sm font-black text-white">پرتکرارترین مسیرها</h3>
                      <button type="button" onClick={() => void loadRequestMetrics()} className="text-xs text-teal-400 font-bold">به‌روزرسانی</button>
                    </div>
                    <table className="w-full text-left text-sm">
                      <thead className="text-xs uppercase text-slate-500 bg-black/20"><tr><th className="py-3 px-4">مسیر</th><th className="py-3 px-4">دسته</th><th className="py-3 px-4">تعداد</th></tr></thead>
                      <tbody className="divide-y divide-white/5 text-slate-300">
                        {(requestMetrics.topPathsAll || []).slice(0, 30).map((row: any) => (
                          <tr key={row.path}><td className="py-2 px-4 font-mono text-xs" dir="ltr">{row.path}</td><td className="py-2 px-4 text-xs">{row.category}</td><td className="py-2 px-4 tabular-nums">{Number(row.count).toLocaleString('fa-IR')}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="bg-[#1e293b] rounded-2xl border border-white/5 overflow-hidden">
                    <h3 className="text-sm font-black text-white px-4 py-3 border-b border-white/5">روزانه (UTC)</h3>
                    <table className="w-full text-left text-sm">
                      <thead className="text-xs uppercase text-slate-500 bg-black/20"><tr><th className="py-3 px-4">روز</th><th className="py-3 px-4">کل</th><th className="py-3 px-4">موزیک</th><th className="py-3 px-4">کاور</th><th className="py-3 px-4">پلی‌لیست</th><th className="py-3 px-4">نمایه</th><th className="py-3 px-4">کاربر</th></tr></thead>
                      <tbody className="divide-y divide-white/5 text-slate-300">
                        {(requestMetrics.days || []).map((d: any) => (
                          <tr key={d.date}><td className="py-2 px-4 font-mono text-xs">{d.date}</td><td className="py-2 px-4">{d.row.total.toLocaleString('fa-IR')}</td><td className="py-2 px-4">{d.row.byCategory.music.toLocaleString('fa-IR')}</td><td className="py-2 px-4">{d.row.byCategory.cover.toLocaleString('fa-IR')}</td><td className="py-2 px-4">{d.row.byCategory.playlist.toLocaleString('fa-IR')}</td><td className="py-2 px-4">{d.row.byCategory.namayeh.toLocaleString('fa-IR')}</td><td className="py-2 px-4">{d.row.byCategory.user.toLocaleString('fa-IR')}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <p className="text-slate-500">داده‌ای نیست — بعد از ترافیک API اینجا پر می‌شود.</p>
              )}
            </div>
            ) : activeTab === 'admins' ? (
            <AdminUsersTab activeTab={activeTab} />
          ) : activeTab === 'settings' ? (
            <div className="space-y-8 max-w-4xl">
              <div className="bg-[#1e293b] rounded-2xl border border-white/5 shadow-xl overflow-hidden p-8">
                <div className="flex items-center justify-between mb-8">
                  <div>
                    <h2 className="text-2xl font-black text-white">تنظیمات سیستم</h2>
                    <p className="text-slate-500 text-sm">مدیریت امنیت فایل‌منیجر و سیستم معرفی.</p>
                  </div>
                  <div className="p-3 bg-blue-600/10 rounded-xl text-blue-500">
                    <Settings size={24} />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                  {/* FM Password Section */}
                  <div className="bg-black/20 p-6 rounded-xl border border-white/5">
                    <div className="flex items-center gap-3 mb-4">
                      <Key className="text-amber-500" size={20} />
                      <h3 className="font-bold text-white">رمز فایل‌منیجر</h3>
                    </div>
                    <p className="text-xs text-slate-400 mb-6">برای باز کردن فایل‌منیجر در مرورگر و عملیات محافظت‌شده. رمز قوی بگذارید و فقط به مدیران مورد اعتماد بدهید.</p>
                    <div className="flex items-center justify-between bg-[#0f172a] p-4 rounded-lg border border-slate-700">
                      <span className="font-mono text-blue-400">••••••••</span>
                      <button disabled={adminRole !== 'owner'} onClick={() => void handleUpdateFmPassword()}
                        className="text-xs font-black uppercase tracking-widest text-blue-500 hover:text-blue-400 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        تغییر
                      </button>
                    </div>
                  </div>

                  {/* Pre-registration (admin bulk) */}
                  <div className="bg-black/20 p-6 rounded-xl border border-white/5 md:col-span-2">
                    <div className="flex items-center gap-3 mb-4">
                      <UserPlus className="text-amber-400" size={20} />
                      <h3 className="font-bold text-white">پیش‌ثبت‌نام کاربر</h3>
                    </div>
                    <p className="text-xs text-slate-400 mb-4">شماره و نام را وارد کنید — کاربر پس از لانچ اپ فقط با OTP وارد می‌شود (بدون فرم نام).</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
                      <input
                        type="text"
                        value={preRegMobile}
                        onChange={(e) => setPreRegMobile(e.target.value)}
                        placeholder="09123456789"
                        dir="ltr"
                        className="bg-[#0f172a] border border-slate-700 rounded-xl px-4 py-2 text-sm text-white outline-none"
                      />
                      <input
                        type="text"
                        value={preRegName}
                        onChange={(e) => setPreRegName(e.target.value)}
                        placeholder="نام و نام خانوادگی"
                        className="bg-[#0f172a] border border-slate-700 rounded-xl px-4 py-2 text-sm text-white outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={preRegBusy}
                      onClick={async () => {
                        setPreRegBusy(true);
                        try {
                          const res = await adminFetch('/api/admin/users/pre-register', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              entries: [{ mobile: preRegMobile.trim(), displayName: preRegName.trim() }],
                            }),
                          });
                          const data = await res.json();
                          if (!res.ok || !data.results?.[0]?.ok) {
                            alert(data.results?.[0]?.error || 'ناموفق');
                            return;
                          }
                          setPreRegMobile('');
                          setPreRegName('');
                          alert('پیش‌ثبت‌نام انجام شد');
                          void loadUsers();
                        } finally {
                          setPreRegBusy(false);
                        }
                      }}
                      className="bg-amber-600 hover:bg-amber-500 text-white px-4 py-2 rounded-xl text-xs font-bold disabled:opacity-50"
                    >
                      ثبت پیش‌ثبت‌نام
                    </button>
                  </div>

                  <div className="bg-black/20 p-6 rounded-xl border border-white/5 md:col-span-2 space-y-3">
                    <div className="flex items-center gap-3">
                      <Shield className="text-emerald-400" size={20} />
                      <h3 className="font-bold text-white">نکات امنیتی پیشخوان</h3>
                    </div>
                    <ul className="text-xs text-slate-400 space-y-1.5 leading-6">
                      <li>• آدرس ادمین: <span dir="ltr" className="font-mono text-slate-300">{window.location.origin}/admin</span></li>
                      <li>• آدرس منیجر: <span dir="ltr" className="font-mono text-slate-300">{window.location.origin}/manager/login</span></li>
                      <li>• تغییر رمز ادمین‌ها از تب «نقش‌های مدیر» انجام می‌شود.</li>
                      <li>• رمزها را دوره‌ای بچرخانید و از رمز قوی با حروف کوچک/بزرگ و عدد استفاده کنید.</li>
                    </ul>
                  </div>

                </div>
              </div>
            </div>
          ) : activeTab === 'notifications' ? (
            <div className="khime-notification-ui space-y-8">
              <div className="bg-[#1e293b] p-8 rounded-2xl border border-white/5 shadow-lg">
                <h3 className="text-lg font-black text-white uppercase tracking-widest mb-6 flex items-center gap-3">
                  <Send size={24} className="text-purple-500" /> {editingNotif ? 'ویرایش اعلان' : 'ارسال اعلان جدید'}
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
                  <div className="space-y-2">
                    <label className="text-xs font-black text-slate-500 uppercase tracking-widest">عنوان</label>
                    <input 
                      type="text"
                      value={editingNotif ? editingNotif.title : newNotif.title}
                      onChange={(e) => editingNotif ? setEditingNotif({...editingNotif, title: e.target.value}) : setNewNotif({...newNotif, title: e.target.value})}
                      className="w-full bg-black/20 border border-white/5 rounded-xl px-4 py-3 text-sm text-white focus:ring-2 focus:ring-purple-500 outline-none"
                      placeholder="عنوان اعلان"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-black text-slate-500 uppercase tracking-widest">نوع</label>
                    <select 
                      value={editingNotif ? editingNotif.type : newNotif.type}
                      onChange={(e) => editingNotif ? setEditingNotif({...editingNotif, type: e.target.value}) : setNewNotif({...newNotif, type: e.target.value})}
                      className="w-full bg-black/20 border border-white/5 rounded-xl px-4 py-3 text-sm text-white focus:ring-2 focus:ring-purple-500 outline-none"
                    >
                      <option value="info">اطلاعات</option>
                      <option value="success">موفقیت</option>
                      <option value="warning">هشدار</option>
                      <option value="error">خطا</option>
                    </select>
                  </div>
                </div>
                <div className="space-y-2 mb-6">
                  <label className="text-xs font-black text-slate-500 uppercase tracking-widest">پیام</label>
                  <textarea 
                    value={editingNotif ? editingNotif.message : newNotif.message}
                    onChange={(e) => editingNotif ? setEditingNotif({...editingNotif, message: e.target.value}) : setNewNotif({...newNotif, message: e.target.value})}
                    className="w-full bg-black/20 border border-white/5 rounded-xl px-4 py-3 text-sm text-white focus:ring-2 focus:ring-purple-500 outline-none h-32 resize-none"
                    placeholder="پیام خود را اینجا بنویسید..."
                  />
                </div>
                <div className="flex gap-3">
                  {editingNotif ? (
                    <>
                      <button 
                        onClick={handleUpdateNotification}
                        className="bg-purple-600 hover:bg-purple-500 text-white px-8 py-3 rounded-xl text-sm font-bold transition-all shadow-lg shadow-purple-600/20 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        به‌روزرسانی اعلان
                      </button>
                      <button 
                        onClick={() => setEditingNotif(null)}
                        className="bg-slate-700 hover:bg-slate-600 text-white px-8 py-3 rounded-xl text-sm font-bold transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        انصراف
                      </button>
                    </>
                  ) : (
                    <button 
                      onClick={handleCreateNotification}
                      className="bg-purple-600 hover:bg-purple-500 text-white px-8 py-3 rounded-xl text-sm font-bold transition-all shadow-lg shadow-purple-600/20 flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Send size={18} /> ارسال به همه کاربران
                    </button>
                  )}
                </div>
              </div>

              <div className="bg-[#1e293b] rounded-2xl border border-white/5 shadow-lg overflow-hidden">
                <div className="p-6 border-b border-white/5 flex items-center justify-between">
                  <h3 className="text-sm font-black text-white uppercase tracking-widest">تاریخچه اعلان‌ها</h3>
                  <button onClick={loadاعلان‌ها} className="text-slate-400 hover:text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                    <RefreshCw size={18} className={notifLoading ? 'animate-spin' : ''} />
                  </button>
                </div>
                <div className="divide-y divide-white/5">
                  {notifications.length > 0 ? (
                    notifications.map((n) => (
                      <div key={n.id} className="p-6 hover:bg-white/5 transition-colors group disabled:opacity-50 disabled:cursor-not-allowed">
                        <div className="flex items-start justify-between gap-4">
                          <div className="flex gap-4">
                            <div className={`mt-1 p-2 rounded-lg ${
                              n.type === 'success' ? 'bg-teal-500/10 text-teal-500' :
                              n.type === 'warning' ? 'bg-amber-500/10 text-amber-500' :
                              n.type === 'error' ? 'bg-red-500/10 text-red-500' :
                              'bg-blue-500/10 text-blue-500'
                            }`}>
                              {n.type === 'success' ? <CheckCircle2 size={20} /> :
                               n.type === 'warning' ? <AlertTriangle size={20} /> :
                               n.type === 'error' ? <AlertCircle size={20} /> :
                               <Info size={20} />}
                            </div>
                            <div>
                              <h4 className="text-sm font-bold text-white mb-1">{n.title}</h4>
                              <p className="text-xs text-slate-400 leading-relaxed max-w-2xl">{n.message}</p>
                              <p className="text-[10px] text-slate-600 mt-2 tabular-nums">
                                {new Date(n.timestamp).toLocaleString('fa-IR')}
                                {n.updatedAt && ` (ویرایش: ${new Date(n.updatedAt).toLocaleString('fa-IR')})`}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                            <button 
                              onClick={() => handleResendNotification(n.id)}
                              className="p-2 text-blue-400 hover:bg-blue-400/10 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                              title="ارسال مجدد"
                            >
                              <RefreshCw size={18} />
                            </button>
                            <button 
                              onClick={() => setEditingNotif(n)}
                              className="p-2 text-amber-400 hover:bg-amber-400/10 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                              title="ویرایش"
                            >
                              <Edit3 size={18} />
                            </button>
                            <button 
                              onClick={() => handleDeleteNotification(n.id)}
                              className="p-2 text-red-400 hover:bg-red-400/10 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                              title="حذف"
                            >
                              <Trash2 size={18} />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="p-12 text-center text-slate-500">
                      <Bell size={48} className="mx-auto mb-4 opacity-10" />
                      <p className="text-sm font-bold uppercase tracking-widest">هنوز اعلانی ارسال نشده</p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : activeTab === 'uploads' ? (
            <div className="space-y-6">
              <div className="bg-[#1e293b] rounded-2xl border border-white/5 shadow-xl overflow-hidden">
                <div className="p-6 border-b border-white/5 flex items-center justify-between flex-wrap gap-3">
                  <div>
                    <h2 className="text-xl font-black text-white flex items-center gap-2">
                      <UploadCloud size={20} className="text-teal-400" /> بارگذاری‌های کاربر
                    </h2>
                    <p className="text-xs text-slate-400 mt-1">نوحه‌های بارگذاری‌شده توسط کاربران — به‌طور خودکار به لیست «موسیقی‌های بارگذاری شده» اضافه می‌شوند.</p>
                  </div>
                  <button
                    onClick={loadUploads}
                    className="p-2 hover:bg-white/5 rounded-lg transition-colors text-slate-400 disabled:opacity-50 disabled:cursor-not-allowed"
                    title="به‌روزرسانی"
                  >
                    <RefreshCw size={20} />
                  </button>
                </div>

                {/* Per-day summary */}
                {Object.keys(uploadsByDate).length > 0 ? (
                  <div className="p-4 border-b border-white/5 bg-black/20">
                    <p className="text-[11px] uppercase tracking-widest font-black text-slate-500 mb-2">بارگذاری به تفکیک روز (۳۵ روز اخیر)</p>
                    <div className="flex flex-wrap gap-2">
                      {Object.entries(uploadsByDate)
                        .sort((a, b) => b[0].localeCompare(a[0]))
                        .slice(0, 14)
                        .map(([date, perUser]) => {
                          const total = Object.values(perUser).reduce((acc, n) => acc + (Number(n) || 0), 0);
                          return (
                            <span key={date} className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-[12px]">
                              <span className="font-mono text-slate-300">{date}</span>
                              <span className="font-black text-teal-400">{total}</span>
                              <span className="text-slate-500">نوحه</span>
                            </span>
                          );
                        })}
                    </div>
                  </div>
                ) : null}

                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="text-slate-500 text-xs font-black uppercase tracking-widest bg-black/20">
                        <th className="py-4 px-6">تاریخ بارگذاری</th>
                        <th className="py-4 px-6">کاربر</th>
                        <th className="py-4 px-6">قطعه</th>
                        <th className="py-4 px-6">حجم / مدت</th>
                        <th className="py-4 px-6 text-right">عملیات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {uploadsLoading ? (
                        <tr><td colSpan={5} className="py-20 text-center text-slate-500 italic">در حال بارگذاری آپلودها...</td></tr>
                      ) : uploads.length === 0 ? (
                        <tr><td colSpan={5} className="py-20 text-center text-slate-500 italic">هنوز بارگذاری‌ای نیست.</td></tr>
                      ) : uploads.map((u, i) => (
                        <tr key={`${u.fileName}-${i}`} className="hover:bg-white/5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                          <td className="py-4 px-6">
                            <div className="flex flex-col">
                              <span className="text-white font-bold text-sm">{new Date(u.uploadedAt).toLocaleTimeString()}</span>
                              <span className="text-[10px] text-slate-500">{new Date(u.uploadedAt).toLocaleDateString()}</span>
                            </div>
                          </td>
                          <td className="py-4 px-6">
                            <div className="flex flex-col">
                              <span className="text-white font-bold text-sm">{u.displayName || u.username}</span>
                              <span className="text-[10px] text-slate-500 font-mono">@{u.username}</span>
                            </div>
                          </td>
                          <td className="py-4 px-6">
                            <div className="flex flex-col min-w-0">
                              <span className="text-white font-bold text-sm truncate">{u.title}</span>
                              <span className="text-[11px] text-slate-400 truncate">{u.artist}{u.album ? ` · ${u.album}` : ''}</span>
                              <span className="text-[10px] text-slate-500 font-mono truncate">{u.fileName}</span>
                            </div>
                          </td>
                          <td className="py-4 px-6">
                            <div className="flex flex-col text-xs text-slate-300">
                              <span>{(u.sizeBytes / (1024 * 1024)).toFixed(2)} MB</span>
                              <span className="text-slate-500">{Math.floor((u.duration || 0) / 60)}:{String(Math.floor((u.duration || 0) % 60)).padStart(2, '0')}</span>
                            </div>
                          </td>
                          <td className="py-4 px-6 text-right">
                            <div className="inline-flex items-center gap-2">
                              {adminRole === 'owner' ? (
                                <button
                                  onClick={() => openUploadEditor(u)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/10 text-amber-200 hover:bg-amber-500/20 text-xs font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                  <Edit3 size={14} /> ویرایش
                                </button>
                              ) : null}
                              <button
                                onClick={() => deleteUploadedTrack(u.fileName)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/10 text-red-300 hover:bg-red-500/20 text-xs font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                <Trash2 size={14} /> حذف
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : activeTab === 'artists' ? (
            <AdminArtistsPanel adminFetch={adminFetch} />
          ) : activeTab === 'backup' ? (
            <AdminBackupPanel adminFetch={adminFetch} isOwner={adminRole === 'owner'} />
          ) : activeTab === 'user-reports' ? (
            <AdminUserReportsPanel adminFetch={adminFetch} />
          ) : activeTab === 'namayeh' ? (
            <AdminNamayehPanel adminFetch={adminFetch} />
          ) : activeTab === 'home-explore' ? (
            <AdminHomeExplorePanel adminFetch={adminFetch} />
          ) : activeTab === 'home-promo' ? (
            <AdminPromoSlidesPanel adminFetch={adminFetch} />
          ) : activeTab === 'donate' ? (
            <AdminDonateLinkPanel adminFetch={adminFetch} />
          ) : activeTab === 'music-catalog' ? (
            <AdminMusicCatalog />
          ) : activeTab === 'lyrics' ? (
            <AdminLyricsPanel />
          ) : activeTab === 'managers' ? (
            <AdminManagersTab />
          ) : activeTab === 'suggestions' ? (
            <div className="space-y-6 max-w-6xl font-sans">
              <div className="bg-[#1e293b] rounded-2xl border border-white/5 shadow-xl overflow-hidden">
                <div className="p-5 border-b border-white/5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-black text-white flex items-center gap-2">
                      <ListMusic size={20} className="text-violet-400" /> پلی‌لیست‌ها
                    </h2>
                    <p className="text-xs text-slate-400 mt-1">
                      <span className="text-white font-bold">{suggestionsMode === 'custom' ? 'سفارشی' : 'خودکار'}</span>
                      {' — '}
                      با تیک «نمایش در خانه» مشخص کنید کدام‌ها در انتخاب‌های روز دیده شوند؛ بقیه از دکمه «همه» در اپ قابل دسترسی‌اند.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={loadSuggestionsAdmin}
                      className="p-2 hover:bg-white/5 rounded-lg text-slate-400"
                      title="بارگذاری مجدد"
                    >
                      <RefreshCw size={18} className={suggestionsLoading ? 'animate-spin' : ''} />
                    </button>
                    <button
                      type="button"
                      onClick={refreshSuggestionsCache}
                      className="px-3 py-2 rounded-xl bg-amber-500/15 text-amber-200 border border-amber-500/30 text-xs font-bold"
                    >
                      تازه‌سازی حافظه
                    </button>
                    <button
                      type="button"
                      onClick={saveSuggestionsAdmin}
                      disabled={suggestionsSaving}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-violet-600 text-white text-xs font-black hover:bg-violet-500 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {suggestionsSaving ? <RefreshCw size={14} className="animate-spin" /> : <Send size={14} />}
                      ذخیره و انتشار
                    </button>
                  </div>
                </div>

                <div className="p-5 space-y-6">
                  {musicCatalogTracks === 0 ? (
                    <p className="text-sm text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
                      کاتالوگ موسیقی در این فرایند سرور خالی است (۰ نوحه). اگر در اپ اصلی لیست می‌بینید، مطمئن شوید ادمین به همان فرایند سروری وصل است که ایندکس تمام شده.
                    </p>
                  ) : null}
                  <div className="max-w-xs">
                    <label className="text-slate-500 font-bold text-xs">
                      دوره به‌هم‌زنی / تازه‌سازی (ساعت)
                      <input
                        type="number"
                        min={1}
                        max={168}
                        className="mt-1 w-full bg-[#0f172a] border border-slate-700 rounded-lg px-2 py-1.5 text-white"
                        value={suggestionsRefreshHours}
                        onChange={(e) =>
                          setSuggestionsRefreshHours(Math.max(1, Math.min(168, Number(e.target.value) || 1)))
                        }
                      />
                    </label>
                    <p className="text-[10px] text-slate-500 mt-1.5 leading-relaxed">
                      وقتی لیست سفارشی ذخیره نشده، استخر خودکار سرور از آخرین تنظیمات تعداد لیست و آستانه سبک استفاده می‌کند.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
                    <div>
                      <p className="text-[10px] font-bold text-slate-500">
                        لیست‌پخش‌ها ({dailyPlaylistRows.length.toLocaleString('fa-IR')}) · پیش‌نمایش {dailyPreview?.date || '—'} ·{' '}
                        {musicCatalogTracks.toLocaleString('fa-IR')} نوحه در کاتالوگ
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setDailyPlaylistRows((rows) => [
                            ...rows,
                            {
                              id: `pl-${Date.now().toString(36)}`,
                              name: '',
                              genres: [],
                              trackCount: 20,
                              paths: [],
                              sortMode: 'manual',
                              coverPath: null,
                              showOnHome: true,
                              expanded: true,
                              trackPickerOpen: false,
                            },
                          ])
                        }
                        className="text-xs font-bold text-violet-300 hover:text-white inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-violet-500/30"
                      >
                        <Plus size={14} /> افزودن لیست
                      </button>
                      <button
                        type="button"
                        onClick={clearCustomPlaylistsAndSave}
                        className="text-xs font-bold text-red-300 hover:text-red-200 px-2 py-1 rounded-lg border border-red-500/20"
                      >
                        بازگشت به خودکار
                      </button>
                    </div>
                  </div>

                  {dailyPlaylistRows.length === 0 ? (
                    <p className="text-sm text-slate-500 italic">
                      هنوز لیستی در پیش‌نمایش نیست — ایندکس کاتالوگ یا بارگذاری مجدد را بررسی کنید.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {dailyPlaylistRows.map((row, idx) => (
                        <div
                          key={row.id}
                          className={`rounded-xl border bg-black/20 overflow-hidden transition-shadow ${
                            dailySuggestDragId === row.id
                              ? 'border-violet-500/60 ring-1 ring-violet-500/30'
                              : 'border-white/10'
                          }`}
                          onDragOver={(e) => {
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            if (dailySuggestDropLockRef.current) return;
                            const draggedId = e.dataTransfer.getData('application/x-khime-suggest-id');
                            if (!draggedId || draggedId === row.id) return;
                            dailySuggestDropLockRef.current = true;
                            window.setTimeout(() => {
                              dailySuggestDropLockRef.current = false;
                            }, 150);
                            setDailyPlaylistRows((rows) => {
                              const from = rows.findIndex((r) => r.id === draggedId);
                              if (from === -1 || from === idx) return rows;
                              const next = [...rows];
                              const [item] = next.splice(from, 1);
                              let insertAt = idx;
                              if (from < idx) insertAt = idx - 1;
                              next.splice(insertAt, 0, item);
                              return next;
                            });
                            setDailySuggestDragId(null);
                          }}
                        >
                          <div className="w-full flex items-center gap-1.5 px-2 py-2 sm:px-3 sm:py-2.5 hover:bg-white/[0.04] transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                            <span
                              draggable
                              title="کشیدن برای مرتب‌سازی"
                              className="shrink-0 cursor-grab active:cursor-grabbing text-slate-500 hover:text-violet-300 p-1 rounded-md hover:bg-white/5 touch-none"
                              onDragStart={(e) => {
                                e.stopPropagation();
                                e.dataTransfer.setData('application/x-khime-suggest-id', row.id);
                                e.dataTransfer.effectAllowed = 'move';
                                setDailySuggestDragId(row.id);
                              }}
                              onDragEnd={() => setDailySuggestDragId(null)}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <GripVertical size={18} aria-hidden />
                            </span>
                            <label
                              className="shrink-0 flex items-center gap-1 px-1.5 py-1 rounded-lg hover:bg-white/5 cursor-pointer"
                              title="فعال در برنامه"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="checkbox"
                                checked={row.visible !== false}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setDailyPlaylistRows((rows) => {
                                    const next = rows.slice();
                                    next[idx] = { ...next[idx], visible: checked };
                                    return next;
                                  });
                                }}
                                className="rounded border-slate-600 text-emerald-500"
                              />
                              <span className="text-[10px] text-slate-400 font-bold hidden sm:inline">فعال</span>
                            </label>
                            <label
                              className="shrink-0 flex items-center gap-1 px-1.5 py-1 rounded-lg hover:bg-white/5 cursor-pointer"
                              title="نمایش در خانه"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="checkbox"
                                checked={row.showOnHome}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setDailyPlaylistRows((rows) => {
                                    const next = rows.slice();
                                    next[idx] = { ...next[idx], showOnHome: checked };
                                    return next;
                                  });
                                }}
                                className="rounded border-slate-600 text-violet-500"
                              />
                              <span className="text-[10px] text-slate-400 font-bold hidden sm:inline">خانه</span>
                            </label>
                            <button
                              type="button"
                              className="flex-1 min-w-0 flex items-center gap-3 py-0.5 text-right transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                              onClick={() =>
                                setDailyPlaylistRows((rows) => {
                                  const next = rows.slice();
                                  next[idx] = { ...next[idx], expanded: !next[idx].expanded };
                                  return next;
                                })
                              }
                            >
                              <span className="text-slate-500 shrink-0">
                                {row.expanded ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                              </span>
                              {row.coverPath ? (
                                <img
                                  src={`/api/cover?file=${encodeURIComponent(row.coverPath)}${row.coverBust ? `&t=${row.coverBust}` : ''}`}
                                  alt=""
                                  className="w-11 h-11 rounded-lg object-cover shrink-0 bg-slate-800"
                                />
                              ) : (
                                <img
                                  src="/playlist.png"
                                  alt=""
                                  className="w-11 h-11 rounded-lg object-cover shrink-0 bg-slate-800"
                                />
                              )}
                              <div className="flex-1 min-w-0">
                                <p className="font-bold text-white truncate text-sm">{row.name || 'بدون عنوان'}</p>
                                <p className="text-[11px] text-slate-500 truncate">
                                  {!row.showOnHome ? 'فقط از «همه» · ' : ''}
                                  {row.paths.length > 0
                                    ? `${row.paths.length.toLocaleString('fa-IR')} نوحه دستی`
                                    : row.genres.length
                                      ? row.genres.join(' · ')
                                      : 'سبک یا انتخاب دستی نوحه'}
                                </p>
                              </div>
                              <span className="text-[11px] text-violet-300 shrink-0 tabular-nums font-bold">
                                {row.paths.length > 0
                                  ? `${row.paths.length.toLocaleString('fa-IR')} انتخاب`
                                  : `حداکثر ${row.trackCount.toLocaleString('fa-IR')}`}
                              </span>
                            </button>
                          </div>
                          {row.expanded ? (
                            <div className="border-t border-white/10 p-3 space-y-3 bg-black/30">
                              <div className="flex flex-wrap items-center gap-3 pb-2 border-b border-white/5">
                                <div className="w-16 h-16 rounded-xl overflow-hidden bg-slate-800 shrink-0">
                                  {row.coverPath ? (
                                    <img
                                      src={`/api/cover?file=${encodeURIComponent(row.coverPath)}${row.coverBust ? `&t=${row.coverBust}` : ''}`}
                                      alt=""
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <img src="/playlist.png" alt="" className="w-full h-full object-cover" />
                                  )}
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-violet-600/20 text-violet-200 text-xs font-bold cursor-pointer hover:bg-violet-600/30">
                                    <UploadCloud size={14} />
                                    آپلود کاور
                                    <input
                                      type="file"
                                      accept="image/*"
                                      className="hidden"
                                      onChange={(e) => {
                                        const f = e.target.files?.[0];
                                        if (f) void uploadSuggestionCover(idx, f);
                                        e.target.value = '';
                                      }}
                                    />
                                  </label>
                                  {row.coverPath ? (
                                    <button
                                      type="button"
                                      onClick={() => void removeSuggestionCover(idx)}
                                      className="px-3 py-2 rounded-lg bg-red-500/10 text-red-300 text-xs font-bold hover:bg-red-500/20"
                                    >
                                      حذف کاور
                                    </button>
                                  ) : null}
                                </div>
                              </div>
                              <div className="flex flex-wrap gap-2 items-end">
                                <label className="flex-1 min-w-[120px] text-[10px] font-bold text-slate-500">
                                  شناسه ثابت
                                  <input
                                    className="mt-1 w-full bg-[#0f172a] border border-slate-700 rounded-lg px-2 py-1.5 text-sm text-white"
                                    dir="ltr"
                                    value={row.id}
                                    onChange={(e) => {
                                      const v = e.target.value;
                                      setDailyPlaylistRows((rows) => {
                                        const next = rows.slice();
                                        next[idx] = { ...next[idx], id: v };
                                        return next;
                                      });
                                    }}
                                  />
                                </label>
                                <label className="flex-[2] min-w-[160px] text-[10px] font-bold text-slate-500">
                                  عنوان
                                  <input
                                    className="mt-1 w-full bg-[#0f172a] border border-slate-700 rounded-lg px-2 py-1.5 text-sm text-white"
                                    value={row.name}
                                    onChange={(e) => {
                                      const v = e.target.value;
                                      setDailyPlaylistRows((rows) => {
                                        const next = rows.slice();
                                        next[idx] = { ...next[idx], name: v };
                                        return next;
                                      });
                                    }}
                                    placeholder="نام لیست پخش"
                                  />
                                </label>
                                <label className="w-28 text-[10px] font-bold text-slate-500">
                                  حداکثر نوحه
                                  <input
                                    type="number"
                                    min={1}
                                    max={200}
                                    className="mt-1 w-full bg-[#0f172a] border border-slate-700 rounded-lg px-2 py-1.5 text-sm text-white tabular-nums"
                                    value={row.trackCount}
                                    onChange={(e) => {
                                      const n = Math.max(1, Math.min(200, Number(e.target.value) || 1));
                                      setDailyPlaylistRows((rows) => {
                                        const next = rows.slice();
                                        next[idx] = { ...next[idx], trackCount: n };
                                        return next;
                                      });
                                    }}
                                  />
                                </label>
                                <label className="flex items-center gap-2 text-[10px] font-bold text-slate-400 shrink-0 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={row.visible !== false}
                                    onChange={(e) => {
                                      const checked = e.target.checked;
                                      setDailyPlaylistRows((rows) => {
                                        const next = rows.slice();
                                        next[idx] = { ...next[idx], visible: checked };
                                        return next;
                                      });
                                    }}
                                    className="rounded border-slate-600 text-emerald-500"
                                  />
                                  نمایش در برنامه (فعال)
                                </label>
                                <label className="flex items-center gap-2 text-[10px] font-bold text-slate-400 shrink-0 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={row.showOnHome}
                                    onChange={(e) => {
                                      const checked = e.target.checked;
                                      setDailyPlaylistRows((rows) => {
                                        const next = rows.slice();
                                        next[idx] = { ...next[idx], showOnHome: checked };
                                        return next;
                                      });
                                    }}
                                    className="rounded border-slate-600 text-violet-500"
                                  />
                                  نمایش در خانه
                                </label>
                                <button
                                  type="button"
                                  className="text-xs text-red-400 font-bold px-2 py-2 shrink-0"
                                  onClick={() =>
                                    setDailyPlaylistRows((rows) => rows.filter((_, i) => i !== idx))
                                  }
                                >
                                  حذف
                                </button>
                              </div>
                              <div className="flex flex-wrap gap-1.5 items-center">
                                {row.genres.map((g) => (
                                  <span
                                    key={g}
                                    className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-white"
                                  >
                                    {g}
                                    <button
                                      type="button"
                                      className="text-slate-400 hover:text-white"
                                      onClick={() =>
                                        setDailyPlaylistRows((rows) => {
                                          const next = rows.slice();
                                          next[idx] = {
                                            ...next[idx],
                                            genres: next[idx].genres.filter((x) => x !== g),
                                          };
                                          return next;
                                        })
                                      }
                                    >
                                      ×
                                    </button>
                                  </span>
                                ))}
                                <select
                                  className="bg-[#0f172a] border border-slate-700 rounded-lg px-2 py-1 text-[11px] text-slate-300 max-w-[12rem]"
                                  defaultValue=""
                                  onChange={(e) => {
                                    const g = e.target.value;
                                    if (!g) return;
                                    setDailyPlaylistRows((rows) => {
                                      const next = rows.slice();
                                      if (next[idx].genres.includes(g)) return rows;
                                      next[idx] = { ...next[idx], genres: [...next[idx].genres, g] };
                                      return next;
                                    });
                                    e.target.value = '';
                                  }}
                                >
                                  <option value="">+ سبک…</option>
                                  {catalogGenres.map((cg) => (
                                    <option key={cg.genre} value={cg.genre}>
                                      {cg.genre} ({cg.count.toLocaleString('fa-IR')})
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="rounded-xl border border-violet-500/20 bg-violet-500/5 overflow-hidden">
                                <button
                                  type="button"
                                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-sm font-bold text-violet-200 hover:bg-white/5"
                                  onClick={() =>
                                    setDailyPlaylistRows((rows) => {
                                      const next = rows.slice();
                                      next[idx] = { ...next[idx], trackPickerOpen: !next[idx].trackPickerOpen };
                                      return next;
                                    })
                                  }
                                >
                                  <span>
                                    انتخاب دستی نوحه‌ها
                                    {row.paths.length > 0 ? ` (${row.paths.length.toLocaleString('fa-IR')})` : ''}
                                  </span>
                                  {row.trackPickerOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                                </button>
                                {row.trackPickerOpen ? (
                                  <div className="border-t border-white/10 p-3">
                                    {/* Track ordering mode — manual (drag) / by نوا date */}
                                    <div className="mb-3">
                                      <label className="block text-[11px] font-bold text-slate-400 mb-1.5">ترتیب نوحه‌ها</label>
                                      <div className="inline-flex rounded-lg border border-white/10 overflow-hidden text-xs font-bold">
                                        {([
                                          { k: 'manual', t: 'دستی' },
                                          { k: 'newest', t: 'جدیدترین' },
                                          { k: 'oldest', t: 'قدیمی‌ترین' },
                                        ] as const).map((opt) => (
                                          <button
                                            key={opt.k}
                                            type="button"
                                            onClick={() =>
                                              setDailyPlaylistRows((rows) => {
                                                const next = rows.slice();
                                                next[idx] = { ...next[idx], sortMode: opt.k };
                                                return next;
                                              })
                                            }
                                            className={`px-3 py-1.5 transition-colors ${
                                              (row.sortMode || 'manual') === opt.k
                                                ? 'bg-violet-500 text-white'
                                                : 'bg-white/5 text-slate-300 hover:bg-white/10'
                                            }`}
                                          >
                                            {opt.t}
                                          </button>
                                        ))}
                                      </div>
                                      <p className="mt-1.5 text-[10px] text-slate-500">
                                        {(row.sortMode || 'manual') === 'manual'
                                          ? 'ترتیب دستی — نوحه‌ها را با کشیدن جابه‌جا کنید.'
                                          : 'ترتیب خودکار بر اساس تاریخ آپلود نوا.'}
                                      </p>
                                    </div>

                                    {/* Manual drag-reorder list of selected نوحه‌ها */}
                                    {(row.sortMode || 'manual') === 'manual' && row.paths.length > 0 ? (
                                      <div className="mb-3 space-y-1">
                                        {row.paths.map((p, ti) => (
                                          <div
                                            key={p}
                                            draggable
                                            onDragStart={(e) => {
                                              e.stopPropagation();
                                              e.dataTransfer.effectAllowed = 'move';
                                              e.dataTransfer.setData('text/plain', String(ti)); // Firefox needs data to start a drag
                                              setTrackReorderDrag({ rowIdx: idx, from: ti });
                                            }}
                                            onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }}
                                            onDrop={(e) => {
                                              e.preventDefault();
                                              e.stopPropagation();
                                              if (trackReorderDrag && trackReorderDrag.rowIdx === idx) {
                                                moveTrackInRow(idx, trackReorderDrag.from, ti);
                                              }
                                              setTrackReorderDrag(null);
                                            }}
                                            onDragEnd={() => setTrackReorderDrag(null)}
                                            className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border bg-white/5 cursor-grab active:cursor-grabbing ${
                                              trackReorderDrag?.rowIdx === idx && trackReorderDrag?.from === ti
                                                ? 'border-violet-400/60 opacity-60'
                                                : 'border-white/10'
                                            }`}
                                          >
                                            <GripVertical size={14} className="shrink-0 text-slate-500" aria-hidden />
                                            <span className="shrink-0 text-[10px] tabular-nums text-slate-500 w-5 text-center">
                                              {(ti + 1).toLocaleString('fa-IR')}
                                            </span>
                                            <span className="flex-1 min-w-0 truncate text-xs text-slate-200" dir="rtl">
                                              {trackLabelFromPath(p)}
                                            </span>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setDailyPlaylistRows((rows) => {
                                                  const next = rows.slice();
                                                  next[idx] = { ...next[idx], paths: next[idx].paths.filter((_, j) => j !== ti) };
                                                  return next;
                                                })
                                              }
                                              className="shrink-0 text-slate-500 hover:text-red-300"
                                              aria-label="حذف نوحه"
                                            >
                                              <X size={14} />
                                            </button>
                                          </div>
                                        ))}
                                      </div>
                                    ) : null}
                                    {row.paths.length > 0 ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setDailyPlaylistRows((rows) => {
                                            const next = rows.slice();
                                            next[idx] = { ...next[idx], paths: [] };
                                            return next;
                                          })
                                        }
                                        className="mb-3 text-xs font-bold text-red-300 hover:text-red-200"
                                      >
                                        پاک کردن انتخاب‌ها
                                      </button>
                                    ) : null}
                                    <AdminTrackPicker
                                      selectedPaths={row.paths}
                                      onChangeSelected={(paths) =>
                                        setDailyPlaylistRows((rows) => {
                                          const next = rows.slice();
                                          next[idx] = {
                                            ...next[idx],
                                            paths,
                                            trackCount: Math.max(paths.length, next[idx].trackCount),
                                          };
                                          return next;
                                        })
                                      }
                                      filterGenre={row.genres[0]}
                                      maxHeightClass="max-h-[min(70vh,44rem)]"
                                    />
                                  </div>
                                ) : null}
                              </div>
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : activeTab === 'feedback' ? (
            <div className="space-y-6">
              <div className="bg-[#1e293b] rounded-2xl border border-white/5 shadow-xl overflow-hidden">
                <div className="p-6 border-b border-white/5 flex items-center justify-between gap-4 flex-wrap">
                  <div className="min-w-0">
                    <h2 className="text-xl font-black text-white">بازخورد کاربران</h2>
                    <p className="text-xs text-slate-400 mt-1">
                      {feedback.length.toLocaleString('fa-IR')} مورد • {feedbackUnseen.toLocaleString('fa-IR')} دیده‌نشده
                    </p>
                  </div>
                  <button
                    onClick={loadبازخوردها}
                    className="p-2 hover:bg-white/5 rounded-lg transition-colors text-slate-400 disabled:opacity-50 disabled:cursor-not-allowed"
                    title="به‌روزرسانی"
                  >
                    <RefreshCw size={20} />
                  </button>
                </div>

                <div className="divide-y divide-white/5">
                  {feedbackLoading ? (
                    <div className="py-20 text-center text-slate-500 italic">در حال بارگذاری بازخوردها...</div>
                  ) : feedback.length === 0 ? (
                    <div className="py-20 text-center text-slate-500">
                      <MessageCircle size={32} className="mx-auto mb-3 opacity-30" />
                      <p>هنوز بازخوردی نیست.</p>
                    </div>
                  ) : (
                    feedback.map((entry) => (
                      <div key={entry.id} className={`p-5 sm:p-6 ${entry.seen ? '' : 'bg-rose-500/[0.04]'}`}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold text-white">{entry.displayName || entry.username}</span>
                              <span className="text-xs text-slate-500">@{entry.username}</span>
                              {!entry.seen ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-rose-300 bg-rose-500/15 px-2 py-0.5 rounded-full">
                                  New
                                </span>
                              ) : null}
                            </div>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              {new Date(entry.createdAt).toLocaleString()}
                              {entry.userAgent ? <span className="ml-2 opacity-70">• {entry.userAgent}</span> : null}
                            </p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {!entry.seen ? (
                              <button
                                onClick={() => markبازخوردهاSeen(entry.id)}
                                className="p-2 hover:bg-white/5 rounded-lg text-slate-300"
                                title="علامت به‌عنوان دیده‌شده"
                              >
                                <Eye size={16} />
                              </button>
                            ) : (
                              <span className="p-2 text-slate-600" title="دیده‌شده">
                                <EyeOff size={16} />
                              </span>
                            )}
                            <button
                              onClick={() => deleteبازخوردها(entry.id)}
                              className="p-2 hover:bg-red-500/10 text-red-300 rounded-lg"
                              title="حذف"
                            >
                              <Trash2 size={16} />
                            </button>
                          </div>
                        </div>
                        <p className="mt-3 text-sm text-slate-100 whitespace-pre-wrap break-words leading-7">{entry.message}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          ) : activeTab === 'activity' ? (
            <div className="space-y-6">
              <div className="bg-[#1e293b] rounded-2xl border border-white/5 shadow-xl overflow-hidden">
                <div className="p-6 border-b border-white/5 flex items-center justify-between">
                  <h2 className="text-xl font-black text-white">فعالیت فایل‌منیجر</h2>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const blob = new Blob([JSON.stringify(logs, null, 2)], { type: 'application/json' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `activity-logs-${new Date().toISOString().slice(0, 19)}.json`;
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
                      disabled={logs.length === 0}
                      className="text-xs font-black uppercase tracking-widest text-slate-400 hover:text-white px-3 py-2 rounded-lg border border-white/10 disabled:opacity-40"
                    >
                      خروجی JSON
                    </button>
                    <button 
                      onClick={loadLogs}
                      className="p-2 hover:bg-white/5 rounded-lg transition-colors text-slate-400 disabled:opacity-50 disabled:cursor-not-allowed"
                      title="به‌روزرسانی لاگ‌ها"
                    >
                      <RefreshCw size={20} />
                    </button>
                  </div>
                </div>
                
                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="text-slate-500 text-xs font-black uppercase tracking-widest bg-black/20">
                        <th className="py-4 px-6">زمان</th>
                        <th className="py-4 px-6">کاربر / IP</th>
                        <th className="py-4 px-6">عملیات</th>
                        <th className="py-4 px-6">جزئیات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {logsLoading ? (
                        <tr>
                          <td colSpan={4} className="py-20 text-center text-slate-500 italic">در حال بارگذاری گزارش فعالیت...</td>
                        </tr>
                      ) : logs.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-20 text-center text-slate-500 italic">هنوز فعالیتی ثبت نشده.</td>
                        </tr>
                      ) : logs.map((log, i) => {
                        const t = formatActivityLogInstant(log);
                        return (
                        <tr key={i} className="hover:bg-white/5 transition-colors group disabled:opacity-50 disabled:cursor-not-allowed">
                          <td className="py-4 px-6">
                            <div className="flex flex-col">
                              <span className="text-white font-bold text-sm">{t.label}</span>
                              {t.iso ? (
                                <span className="text-[10px] text-slate-500 font-mono mt-0.5" title="UTC ISO timestamp">
                                  {t.iso}
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td className="py-4 px-6">
                            <div className="flex flex-col">
                              <span className="text-white font-bold text-sm">{log.username}</span>
                              <span className="text-[10px] text-slate-500 font-mono">{log.ip}</span>
                            </div>
                          </td>
                          <td className="py-4 px-6">
                            <span className={`px-2 py-1 rounded-md text-[10px] font-black uppercase tracking-widest ${
                              log.action === 'upload' ? 'bg-teal-500/10 text-teal-500' :
                              log.action === 'delete' ? 'bg-red-500/10 text-red-500' :
                              log.action === 'move' ? 'bg-blue-500/10 text-blue-500' :
                              'bg-slate-500/10 text-slate-500'
                            }`}>
                              {log.action}
                            </span>
                          </td>
                          <td className="py-4 px-6">
                            <div className="flex flex-col max-w-md">
                              <span className="text-slate-300 text-xs truncate" title={log.details}>{log.details}</span>
                              <span className="text-[10px] text-slate-500 truncate" title={log.userAgent}>{log.userAgent}</span>
                            </div>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : activeTab === 'referrals' ? (
            <div className="p-8 text-center text-slate-400">
              <p className="text-lg font-black text-white mb-2">کد معرفی</p>
              <p className="text-sm">در نسخه فعلی خیمه غیرفعال است.</p>
            </div>
          ) : (false as boolean) && activeTab === ('referrals_legacy' as typeof activeTab) ? (
            <div className="space-y-6 hidden">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="bg-[#1e293b] p-6 rounded-2xl border border-white/5 shadow-xl">
                  <div className="flex items-center justify-between mb-6">
                    <h2 className="text-xl font-black text-white">کدهای معرفی فعال</h2>
                    <button 
                      onClick={handleAddReferralCode}
                      className="bg-blue-600 hover:bg-blue-500 text-white p-2 rounded-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Plus size={20} />
                    </button>
                  </div>
                    <div className="space-y-3">
                      {referralCodes.length === 0 ? (
                        <p className="text-slate-500 text-sm italic py-4 text-center">کد معرفی فعالی نیست.</p>
                      ) : referralCodes.map(code => (
                        <div key={code} className={`p-4 rounded-xl border flex items-center justify-between group transition-all ${
                          code === 'Monty' 
                            ? 'bg-teal-500/10 border-teal-500/30' 
                            : 'bg-black/20 border-white/5'
                        }`}>
                          <div>
                            <div className="flex items-center gap-2">
                              <p className="text-lg font-black text-white font-mono tracking-wider">{code}</p>
                              {code === 'Monty' && (
                                <span className="bg-teal-500 text-black text-[8px] font-black px-1.5 py-0.5 rounded uppercase tracking-tighter">پیش‌فرض</span>
                              )}
                              <button 
                                onClick={() => handleCopyCode(code)}
                                className="p-1 hover:bg-white/10 text-slate-500 hover:text-white rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                title="Copy Code"
                              >
                                <Copy size={12} />
                              </button>
                            </div>
                            <p className="text-[10px] text-slate-500 uppercase font-black">
                              {users.filter(u => u.referralCode === code).length} کاربر ثبت‌شده
                            </p>
                          </div>
                          <div className="flex gap-2">
                            <button 
                              onClick={() => handleExpireReferralCode(code)}
                              className="p-2 hover:bg-orange-500/20 text-orange-500 rounded-lg transition-all opacity-0 group-hover:opacity-100 disabled:opacity-50 disabled:cursor-not-allowed"
                              title="Expire Code"
                            >
                              <Clock size={18} />
                            </button>
                            <button 
                              onClick={() => handleDeleteReferralCode(code)}
                              className="p-2 hover:bg-red-500/20 text-red-500 rounded-lg transition-all opacity-0 group-hover:opacity-100 disabled:opacity-50 disabled:cursor-not-allowed"
                              title="حذف Code"
                            >
                              <Trash2 size={18} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
  
                  <div className="bg-[#1e293b] p-6 rounded-2xl border border-white/5 shadow-xl">
                    <h2 className="text-xl font-black text-white mb-6">کدهای معرفی منقضی</h2>
                    <div className="space-y-3">
                      {expiredReferralCodes.length === 0 ? (
                        <p className="text-slate-500 text-sm italic py-4 text-center">کد معرفی منقضی‌ای نیست.</p>
                      ) : expiredReferralCodes.map(code => (
                        <div key={code} className="bg-black/10 p-4 rounded-xl border border-white/5 flex items-center justify-between group opacity-60">
                          <div>
                            <p className="text-lg font-black text-slate-400 font-mono tracking-wider line-through">{code}</p>
                            <p className="text-[10px] text-slate-500 uppercase font-black">
                              {users.filter(u => u.referralCode === code).length} کاربر ثبت‌شده
                            </p>
                          </div>
                          <button 
                            onClick={() => {
                              const newExpired = expiredReferralCodes.filter(c => c !== code);
                              updateReferralCodes(referralCodes, newExpired);
                            }}
                            className="p-2 hover:bg-red-500/20 text-red-500 rounded-lg transition-all opacity-0 group-hover:opacity-100 disabled:opacity-50 disabled:cursor-not-allowed"
                            title="Permanently حذف"
                          >
                            <Trash2 size={18} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
  
                <div className="bg-blue-500/10 border border-blue-500/20 p-6 rounded-2xl">
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-3">
                      <Code className="text-blue-500" size={20} />
                      <h3 className="font-bold text-white">مستندات API موبایل</h3>
                    </div>
                    <button 
                      onClick={handleCopyApiDocs}
                      className="text-xs font-black uppercase tracking-widest text-blue-500 hover:text-blue-400 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      Copy Docs
                    </button>
                  </div>
                  <pre className="bg-black/40 p-4 rounded-lg text-[10px] font-mono text-blue-300 overflow-x-auto whitespace-pre-wrap">
                    {`// Check Referral Code
GET /api/auth/check-referral?code=YOUR_CODE
Response: { valid: boolean, expired: boolean, message?: string }

// Register with Referral
POST /api/auth/register
Body: { username, password, referralCode }`}
                  </pre>
                </div>
  
                <div className="bg-[#1e293b] rounded-2xl border border-white/5 shadow-xl overflow-hidden">
                <div className="p-6 border-b border-white/5">
                  <h2 className="text-xl font-black text-white">پیگیری کاربران معرفی‌شده</h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="text-slate-500 text-xs font-black uppercase tracking-widest bg-black/20">
                        <th className="py-4 px-6">کاربر</th>
                        <th className="py-4 px-6">کد معرفی</th>
                        <th className="py-4 px-6">تاریخ عضویت At</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {users.filter(u => u.referralCode).length === 0 ? (
                        <tr>
                          <td colSpan={3} className="py-10 text-center text-slate-500 italic">هنوز کاربری با کد معرفی ثبت‌نام نکرده.</td>
                        </tr>
                      ) : users.filter(u => u.referralCode).map(u => (
                        <tr key={u.username} className="hover:bg-white/5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                          <td className="py-4 px-6">
                            <div className="flex items-center gap-3">
                              <UserAvatar
                                profilePic={u.profilePic}
                                className="w-8 h-8 border border-white/5"
                                roundedClassName="rounded-lg"
                                iconClassName="w-[50%] h-[50%]"
                              />
                              <span className="font-bold text-white text-sm">{u.displayName}</span>
                            </div>
                          </td>
                          <td className="py-4 px-6">
                            <span className="bg-purple-500/10 text-purple-400 text-xs px-2 py-1 rounded border border-purple-500/20 font-mono">
                              {u.referralCode}
                            </span>
                          </td>
                          <td className="py-4 px-6 text-slate-400 text-xs">
                            {new Date(u.createdAt).toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </main>
      {selectedUser && (
          <div className="fixed inset-0 bg-black/80 flex items-center justify-center p-8 z-50 backdrop-blur-sm">
              <motion.div 
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="bg-[#1e293b] rounded-2xl p-8 max-w-4xl w-full border border-white/10 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
              >
                  <div className="flex items-center justify-between mb-8">
                    <div className="flex items-center gap-4">
                      <UserAvatar
                        profilePic={selectedUser.profilePic}
                        className="w-16 h-16 border border-white/10"
                        roundedClassName="rounded-2xl"
                        iconClassName="w-[42%] h-[42%]"
                      />
                      <div>
                        <h2 className="text-3xl font-black text-white">{selectedUser.displayName}</h2>
                        <p className="text-slate-500 font-mono text-sm">@{selectedUser.username}</p>
                      </div>
                    </div>
                    <button 
                      onClick={() => setSelectedUser(null)}
                      className="p-2 hover:bg-white/5 rounded-full transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Trash2 size={24} className="text-slate-500 rotate-45" />
                    </button>
                  </div>

                  <div className="flex-1 overflow-y-auto custom-scrollbar space-y-8 pr-2">
                    {/* Stats Summary */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div className="bg-white/5 p-4 rounded-xl border border-white/5">
                        <p className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1">کل پخش‌ها</p>
                        <p className="text-2xl font-black text-white">
                          {selectedUser.listeningHistory?.reduce((acc: number, h: any) => acc + h.playCount, 0) || 0}
                        </p>
                      </div>
                      <div className="bg-white/5 p-4 rounded-xl border border-white/5">
                        <p className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1">کل زمان</p>
                        <p className="text-2xl font-black text-[#14b8a6]">
                          {formatDuration(selectedUser.listeningHistory?.reduce((acc: number, h: any) => acc + Number(h.totalDuration || 0), 0) || 0)}
                        </p>
                      </div>
                      <div className="bg-white/5 p-4 rounded-xl border border-white/5">
                        <p className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1">لیست‌پخش‌ها</p>
                        <p className="text-2xl font-black text-blue-500">{selectedUser.playlistsCount}</p>
                      </div>
                    </div>

                    {/* Charts */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div className="bg-white/5 p-6 rounded-2xl border border-white/5">
                        <h4 className="text-sm font-black uppercase tracking-widest text-gray-400 mb-6 flex items-center gap-2">
                          <BarChart2 size={16} className="text-[#14b8a6]" /> فعالیت روزانه
                        </h4>
                        <div className="h-48 w-full">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={Object.entries(userStats?.daily || {}).map(([date, duration]: [string, any]) => ({
                              date: new Date(date).toLocaleDateString(undefined, { weekday: 'short' }),
                              minutes: Math.round(duration / 60)
                            })).slice(-7)}>
                              <CartesianGrid strokeDasharray="3 3" stroke="#333" vertical={false} />
                              <XAxis dataKey="date" stroke="#555" fontSize={10} tickLine={false} axisLine={false} />
                              <YAxis stroke="#555" fontSize={10} tickLine={false} axisLine={false} />
                              <Tooltip 
                                contentStyle={{ backgroundColor: '#181818', border: 'none', borderRadius: '8px', fontSize: '10px' }}
                              />
                              <Bar dataKey="minutes" fill="#14b8a6" radius={[4, 4, 0, 0]} />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </div>

                      <div className="bg-white/5 p-6 rounded-2xl border border-white/5">
                        <h4 className="text-sm font-black uppercase tracking-widest text-gray-400 mb-6 flex items-center gap-2">
                          <TrendingUp size={16} className="text-blue-500" /> برترین قطعات
                        </h4>
                        <div className="h-48 w-full">
                          <ResponsiveContainer width="100%" height="100%">
                            <PieChart>
                              <Pie
                                data={selectedUser.listeningHistory?.sort((a: any, b: any) => b.playCount - a.playCount).slice(0, 5)}
                                dataKey="playCount"
                                nameKey="songName"
                                cx="50%"
                                cy="50%"
                                innerRadius={40}
                                outerRadius={60}
                                paddingAngle={5}
                              >
                                {selectedUser.listeningHistory?.slice(0, 5).map((_: any, index: number) => (
                                  <Cell key={`cell-${index}`} fill={['#14b8a6', '#509bf5', '#f573a0', '#b49bc8', '#f5a623'][index % 5]} />
                                ))}
                              </Pie>
                              <Tooltip 
                                contentStyle={{ backgroundColor: '#181818', border: 'none', borderRadius: '8px', fontSize: '10px' }}
                              />
                            </PieChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                    </div>

                    {/* History Table */}
                    <div className="bg-white/5 rounded-2xl border border-white/5 overflow-hidden">
                      <div className="p-4 border-b border-white/5 bg-white/10">
                        <h4 className="text-sm font-black uppercase tracking-widest text-gray-400">تاریخچه کامل گوش دادن</h4>
                      </div>
                      <table className="w-full text-left text-sm">
                        <thead>
                          <tr className="text-gray-500 text-[10px] uppercase font-black tracking-widest border-b border-white/5">
                            <th className="p-4">قطعه</th>
                            <th className="p-4">پخش‌ها</th>
                            <th className="p-4">زمان</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5">
                          {selectedUser.listeningHistory?.map((h: any, i: number) => (
                            <tr key={i} className="hover:bg-white/5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                              <td className="p-4">
                                <div className="flex items-center gap-3">
                                  <img src={h.coverUrl} alt="" className="w-8 h-8 rounded shadow-lg" />
                                  <div>
                                    <p className="font-bold text-xs">{h.title?.trim() || h.songName}</p>
                                    <p className="text-[10px] text-gray-500">{h.artist}</p>
                                  </div>
                                </div>
                              </td>
                              <td className="p-4 font-bold text-xs">{h.playCount}</td>
                              <td className="p-4 text-xs text-gray-400">{formatDuration(Number(h.totalDuration || 0))}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="mt-8 flex justify-end">
                    <button 
                      onClick={() => setSelectedUser(null)} 
                      className="bg-blue-600 hover:bg-blue-500 text-white font-bold px-8 py-3 rounded-xl transition-all shadow-lg shadow-blue-600/20 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      بستن تحلیل
                    </button>
                  </div>
              </motion.div>
          </div>
      )}

      {editingUpload ? (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 p-4" dir="rtl">
          <div className="w-full max-w-xl rounded-2xl border border-white/10 bg-[#0b1220] shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-white/10 flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-widest font-black text-slate-500">ویرایش موزیک آپلود شده</p>
                <p className="text-white font-black truncate">{editingUpload.fileName}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingUpload(null)}
                className="w-10 h-10 rounded-full hover:bg-white/10 text-slate-300 flex items-center justify-center"
                aria-label="بستن"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-16 h-16 rounded-xl overflow-hidden bg-white/5 border border-white/10 shrink-0">
                  <img
                    src={`/api/cover?file=${encodeURIComponent(String(editingUpload.path || `Playlists/Users-Musics/${editingUpload.fileName}`))}`}
                    alt=""
                    className="w-full h-full object-cover"
                    onError={(e) => ((e.currentTarget.style.display = 'none'))}
                  />
                </div>
                <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-violet-600/20 text-violet-200 border border-violet-500/30 text-xs font-black cursor-pointer hover:bg-violet-600/30">
                  <UploadCloud size={14} />
                  کاور ترک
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
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  عنوان، مداح و کاور داخل خود فایل صوتی ذخیره می‌شوند. با «ذخیره»، پلی‌لیست‌های کاربران هم به‌روز می‌شوند.
                </p>
              </div>

              <label className="block text-[11px] font-black text-slate-400">
                عنوان
                <input
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white"
                  value={editUploadTitle}
                  onChange={(e) => setEditUploadTitle(e.target.value)}
                  placeholder="اسم نوا"
                />
              </label>

              <label className="block text-[11px] font-black text-slate-400">
                مداح‌ها / ذاکرها (با «،» یا «,» جدا کنید)
                <input
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white"
                  value={editUploadArtists}
                  onChange={(e) => setEditUploadArtists(e.target.value)}
                  placeholder="مثلاً: مداح ۱، مداح ۲، مداح ۳"
                />
              </label>
            </div>
            <div className="p-5 border-t border-white/10 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingUpload(null)}
                className="px-4 py-2 rounded-xl bg-white/5 text-slate-200 hover:bg-white/10 text-xs font-black"
              >
                انصراف
              </button>
              <button
                type="button"
                disabled={editUploadSaving}
                onClick={() => void saveUploadEdits()}
                className="px-4 py-2 rounded-xl bg-teal-600 text-white hover:bg-teal-500 disabled:opacity-50 text-xs font-black inline-flex items-center gap-2"
              >
                {editUploadSaving ? <RefreshCw size={14} className="animate-spin" /> : null}
                ذخیره
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
