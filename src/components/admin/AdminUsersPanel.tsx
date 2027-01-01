import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BadgeCheck,
  Ban,
  BarChart2,
  CheckCircle2,
  Clock,
  Database,
  Download,
  Eye,
  Headphones,
  Heart,
  Key,
  ListMusic,
  LogOut,
  Music,
  Phone,
  Play,
  Radio,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  TrendingUp,
  UserCheck,
  UserPlus,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { UserAvatar } from '../../features/khime/components/UserAvatar';
import { AdminButton, AdminPageHeader } from './ui/AdminPrimitives';
import {
  AdminUserBehaviorTab,
  BehaviorMetricsCards,
  type BehaviorSummary,
  type PersonalizedRecommendations,
} from './AdminUserBehaviorTab';
import { AdminGuestsView } from './AdminGuestsView';

export type AdminUserSummary = {
  username: string;
  displayName: string;
  stageName?: string | null;
  profilePic: string | null;
  profileColor?: string | null;
  role?: string;
  isArtist?: boolean;
  artistVerified?: boolean;
  signupSource?: string;
  signupLabel?: string;
  hasCompletedAppLogin?: boolean;
  originSource?: string;
  transitionalFromEitaa?: boolean;
  transitionedAt?: number | null;
  eitaaUsername?: string | null;
  eitaaWriteAccess?: boolean;
  createdAt: number;
  firstAppLoginAt?: number | null;
  preRegisteredAt?: number | null;
  referralCode?: string | null;
  playlistsCount: number;
  favoritesCount: number;
  favoritePlaylistsCount?: number;
  recentlyPlayedCount?: number;
  totalPlays?: number;
  totalListenSec?: number;
  lastSeenAt?: number | null;
  lastDevice?: string | null;
  isOnlineNow?: boolean;
  isPlayingNow?: boolean;
  currentTrackTitle?: string | null;
  hasPhone?: boolean;
  phoneMasked?: string | null;
  hasPassword?: boolean;
  isSuspended?: boolean;
  suspendReason?: string | null;
};

type AdminUserDetail = AdminUserSummary & {
  id?: string | null;
  bio?: string | null;
  headline?: string | null;
  suspendedAt?: number | null;
  currentTrackArtist?: string | null;
  offlineCount?: number;
  followingCount?: number;
  followingArtists?: string[];
  preferredGenres?: string[];
  tasteProfile?: {
    updatedAt?: number;
    historyCount?: number;
    genres?: Record<string, number>;
    artists?: Record<string, number>;
  } | null;
  playlists?: Array<Record<string, unknown>>;
  favorites?: Array<Record<string, unknown>>;
  favoritePlaylists?: Array<Record<string, unknown>>;
  recentlyPlayed?: Array<Record<string, unknown>>;
  listeningHistory?: Array<Record<string, unknown>>;
  listeningStats?: { daily?: Record<string, number> };
};

type UsersStats = {
  totalUsers: number;
  guestCount?: number;
  totalArtists?: number;
  preRegisteredCount?: number;
  eitaaUsersCount?: number;
  transitionalEitaaCount?: number;
  onlineNowCount?: number;
  suspendedCount?: number;
  totalPlaylists: number;
  totalLikes: number;
  totalListenHours?: number;
  totalStorage?: number;
  freeStorage?: number;
};

type LeaderboardEntry = {
  username: string;
  displayName: string;
  profilePic: unknown;
  totalDurationSec: number;
  totalPlays: number;
};

type CountsSummary = {
  all: number;
  artist: number;
  preRegistration: number;
  eitaa?: number;
  eitaaTransitional?: number;
  online: number;
  suspended: number;
};

type FilterId = 'all' | 'eitaa' | 'eitaa-transitional' | 'pre-registration' | 'online' | 'suspended' | 'guests';
type SortId = 'newest' | 'lastSeen' | 'plays' | 'listen' | 'playlists' | 'favorites' | 'name';
type InspectorTab = 'overview' | 'behavior' | 'history' | 'library' | 'recent';

type Props = {
  adminFetch: (input: string, init?: RequestInit) => Promise<Response>;
  adminRole: 'owner' | 'limited' | null;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  stats: UsersStats;
  onStatsUpdate: (patch: Partial<UsersStats>) => void;
  onNavigateTab: (tab: 'artists' | 'analytics') => void;
  onOpenAddUser: () => void;
  onOpenPasswordReset: (username: string) => void;
  onOpenDeleteUser: (username: string) => void;
  refreshSignal: number;
};

const FILTER_OPTIONS: Array<{ id: FilterId; label: string }> = [
  { id: 'all', label: 'همه کاربران' },
  { id: 'eitaa', label: 'کاربر ایتا' },
  { id: 'eitaa-transitional', label: 'انتقالی از ایتا' },
  { id: 'pre-registration', label: 'پیش‌ثبت‌نام' },
  { id: 'online', label: 'آنلاین' },
  { id: 'suspended', label: 'مسدودشده' },
  { id: 'guests', label: 'کاربران مهمان' },
];

const SORT_OPTIONS: Array<{ id: SortId; label: string }> = [
  { id: 'newest', label: 'جدیدترین عضویت' },
  { id: 'lastSeen', label: 'آخرین فعالیت' },
  { id: 'plays', label: 'بیشترین پخش' },
  { id: 'listen', label: 'بیشترین زمان شنیدن' },
  { id: 'playlists', label: 'تعداد پلی‌لیست' },
  { id: 'favorites', label: 'علاقه‌مندی‌ها' },
  { id: 'name', label: 'نام (الفبا)' },
];

const DEVICE_LABEL: Record<string, string> = {
  web: 'وب',
  ios: 'iOS',
  android: 'اندروید',
  unknown: 'نامشخص',
};

function faNum(n: number | string | undefined | null): string {
  const v = Number(n ?? 0);
  if (!Number.isFinite(v)) return '—';
  return v.toLocaleString('fa-IR');
}

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  if (!s) return '۰ ثانیه';
  if (s < 60) return `${faNum(s)} ثانیه`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${faNum(m)} دقیقه`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return remM > 0 ? `${faNum(h)} ساعت و ${faNum(remM)} دقیقه` : `${faNum(h)} ساعت`;
}

function formatRelativeTime(ts: number | null | undefined): string {
  if (!ts || !Number.isFinite(ts)) return 'ثبت نشده';
  const diff = Math.max(0, Date.now() - ts);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return 'لحظاتی پیش';
  if (min < 60) return `${faNum(min)} دقیقه پیش`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${faNum(hr)} ساعت پیش`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${faNum(day)} روز پیش`;
  return new Date(ts).toLocaleDateString('fa-IR');
}

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const esc = (v: string | number) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = '\uFEFF' + [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const AdminUsersPanel: React.FC<Props> = ({
  adminFetch,
  adminRole,
  searchQuery,
  onSearchQueryChange,
  stats,
  onStatsUpdate,
  onNavigateTab,
  onOpenAddUser,
  onOpenPasswordReset,
  onOpenDeleteUser,
  refreshSignal,
}) => {
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [counts, setCounts] = useState<CountsSummary>({
    all: 0,
    artist: 0,
    preRegistration: 0,
    eitaa: 0,
    eitaaTransitional: 0,
    online: 0,
    suspended: 0,
  });
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState<FilterId>('all');
  const [sort, setSort] = useState<SortId>('newest');
  const [guestCount, setGuestCount] = useState<number>(stats.guestCount ?? 0);
  const [guestRowsInAll, setGuestRowsInAll] = useState<BehaviorSummary[]>([]);
  const [selectedGuest, setSelectedGuest] = useState<BehaviorSummary | null>(null);
  const [selectedGuestRecs, setSelectedGuestRecs] = useState<PersonalizedRecommendations | null>(null);
  const [selectedGuestLoading, setSelectedGuestLoading] = useState(false);
  const [leaderboard, setLeaderboard] = useState<{
    topByListenTime: LeaderboardEntry[];
    topByPlays: LeaderboardEntry[];
  }>({ topByListenTime: [], topByPlays: [] });

  // Inspector drawer/modal state
  const [inspectorUser, setInspectorUser] = useState<AdminUserDetail | null>(null);
  const [inspectorLoading, setInspectorLoading] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('overview');
  const [historyFilter, setHistoryFilter] = useState('');

  // Account edit form inside inspector
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [suspendReasonDraft, setSuspendReasonDraft] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  const onStatsUpdateRef = useRef(onStatsUpdate);
  useEffect(() => {
    onStatsUpdateRef.current = onStatsUpdate;
  }, [onStatsUpdate]);

  const loadData = useCallback(
    async (silent = false, targetPage = 1, append = false) => {
      if (filter === 'guests') return;
      if (!silent) setLoading(true);
      try {
        const params = new URLSearchParams({
          page: String(targetPage),
          limit: '50',
          filter,
          sort,
        });
        if (searchQuery.trim()) params.set('q', searchQuery.trim());

        const guestParams = new URLSearchParams({ limit: '50' });
        if (searchQuery.trim()) guestParams.set('q', searchQuery.trim());

        const [listRes, statsRes, lbRes, guestsRes] = await Promise.all([
          adminFetch(`/api/admin/users?${params}`),
          targetPage === 1 && !append ? adminFetch('/api/admin/users/stats') : Promise.resolve(null),
          targetPage === 1 && !append ? adminFetch('/api/admin/users/leaderboard?limit=5') : Promise.resolve(null),
          filter === 'all' && targetPage === 1 && !append
            ? adminFetch(`/api/admin/users/guests?${guestParams}`).catch(() => null)
            : Promise.resolve(null),
        ]);

        if (listRes.ok) {
          const data = await listRes.json();
          const batch = (data.users || []) as AdminUserSummary[];
          setUsers((prev) => (append ? [...prev, ...batch] : batch));
          setPage(data.page || targetPage);
          setHasMore(Boolean(data.hasMore));
          setTotal(data.total ?? batch.length);
          if (data.counts) setCounts(data.counts);
        }

        if (guestsRes?.ok) {
          const gd = await guestsRes.json().catch(() => null);
          if (gd && Array.isArray(gd.guests)) {
            setGuestRowsInAll(gd.guests);
            if (typeof gd.total === 'number') setGuestCount(gd.total);
          }
        } else if (filter !== 'all') {
          setGuestRowsInAll([]);
        }

        if (statsRes?.ok) {
          const sd = await statsRes.json();
          if (typeof sd.guestCount === 'number') setGuestCount(sd.guestCount);
          onStatsUpdateRef.current({
            totalUsers: sd.totalUsers ?? 0,
            guestCount: sd.guestCount ?? 0,
            totalArtists: sd.totalArtists ?? 0,
            preRegisteredCount: sd.preRegisteredCount ?? 0,
            eitaaUsersCount: sd.eitaaUsersCount ?? 0,
            transitionalEitaaCount: sd.transitionalEitaaCount ?? 0,
            onlineNowCount: sd.onlineNowCount ?? 0,
            suspendedCount: sd.suspendedCount ?? 0,
            totalPlaylists: sd.totalPlaylists ?? 0,
            totalLikes: sd.totalLikes ?? 0,
            totalListenHours: sd.totalListenHours ?? 0,
          });
        }

        if (lbRes?.ok) {
          const lb = await lbRes.json();
          setLeaderboard({
            topByListenTime: lb.topByListenTime || [],
            topByPlays: lb.topByPlays || [],
          });
        }
      } catch (e) {
        console.error('[AdminUsersPanel] loadData failed:', e);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [adminFetch, filter, sort, searchQuery],
  );

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadData(false, 1, false);
    }, 220);
    return () => window.clearTimeout(t);
  }, [loadData, refreshSignal]);

  const openInspector = async (username: string, preview?: Partial<AdminUserSummary>) => {
    setInspectorTab('overview');
    setHistoryFilter('');
    if (preview) {
      setInspectorUser(preview as AdminUserDetail);
      setEditDisplayName(preview.displayName || '');
      setEditUsername(preview.username || '');
      setSuspendReasonDraft(preview.suspendReason || '');
    }
    setInspectorLoading(true);
    try {
      const res = await adminFetch(`/api/admin/users/${encodeURIComponent(username)}`);
      if (!res.ok) throw new Error('failed');
      const data = await res.json();
      const detail = data.user as AdminUserDetail;
      setInspectorUser(detail);
      setEditDisplayName(detail.displayName || '');
      setEditUsername(detail.username || '');
      setSuspendReasonDraft(detail.suspendReason || '');
    } catch {
      toast.error('خطا در بارگذاری جزئیات کاربر');
    } finally {
      setInspectorLoading(false);
    }
  };

  const handleUpdateUser = async (
    username: string,
    payload: Record<string, unknown>,
    successMsg = 'اطلاعات کاربر به‌روزرسانی شد',
  ): Promise<boolean> => {
    setActionBusy(true);
    try {
      const res = await adminFetch(`/api/admin/users/${encodeURIComponent(username)}/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.message || data.error || 'خطا در به‌روزرسانی کاربر');
        return false;
      }
      toast.success(successMsg);
      const promotedToArtist = payload.role === 'artist';
      const nextHandle = data.username || username;
      await loadData(true, 1, false);
      if (promotedToArtist) {
        setInspectorUser(null);
      } else if (inspectorUser) {
        await openInspector(nextHandle);
      }
      return true;
    } catch {
      toast.error('خطای شبکه هنگام ذخیره تغییرات');
      return false;
    } finally {
      setActionBusy(false);
    }
  };

  const handleSaveIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectorUser) return;
    const dn = editDisplayName.trim();
    const un = editUsername.trim();
    if (!dn) {
      toast.error('نام نمایشی نمی‌تواند خالی باشد');
      return;
    }
    setEditSaving(true);
    await handleUpdateUser(
      inspectorUser.username,
      {
        displayName: dn,
        ...(un && un !== inspectorUser.username ? { username: un } : {}),
      },
      'هویت و نام کاربر ذخیره شد',
    );
    setEditSaving(false);
  };

  const handleRevokeSessions = async (username: string) => {
    setActionBusy(true);
    try {
      const res = await adminFetch(`/api/admin/users/${encodeURIComponent(username)}/revoke-sessions`, {
        method: 'POST',
      });
      if (!res.ok) {
        toast.error('لغو نشست‌های کاربر ناموفق بود');
        return;
      }
      toast.success('تمام توکن‌ها و نشست‌های فعال کاربر باطل شدند');
    } catch {
      toast.error('خطای شبکه');
    } finally {
      setActionBusy(false);
    }
  };

  const exportUsersCsv = () => {
    if (!users.length) return;
    downloadCsv(
      `khime-users-${filter}.csv`,
      ['نام نمایشی', 'نام کاربری', 'نقش', 'منبع', 'شماره موبایل', 'پخش‌ها', 'زمان شنیدن (دقیقه)', 'پلی‌لیست', 'پسند', 'وضعیت', 'تاریخ عضویت'],
      users.map((u) => [
        u.displayName,
        u.username,
        u.isArtist ? 'آرتیست' : 'کاربر',
        u.signupLabel || 'کاربر',
        u.phoneMasked || '—',
        u.totalPlays || 0,
        Math.round((u.totalListenSec || 0) / 60),
        u.playlistsCount,
        u.favoritesCount,
        u.isSuspended ? 'مسدود' : u.isOnlineNow ? 'آنلاین' : 'عادی',
        u.createdAt ? new Date(u.createdAt).toLocaleDateString('fa-IR') : '—',
      ]),
    );
  };

  const usedBytes = Math.max(0, Number(stats.totalStorage) || 0);
  const freeBytes = Math.max(0, Number(stats.freeStorage) || 0);
  const totalBytes = usedBytes + freeBytes;
  const usedPct = totalBytes > 0 ? Math.min(100, Math.round((usedBytes / totalBytes) * 100)) : 0;
  const usedGb = (usedBytes / (1024 * 1024 * 1024)).toFixed(2);
  const freeGb = (freeBytes / (1024 * 1024 * 1024)).toFixed(2);

  const filteredHistory = useMemo(() => {
    const list = inspectorUser?.listeningHistory || [];
    const q = historyFilter.trim().toLowerCase();
    const sorted = [...list].sort((a, b) => Number(b.playCount || 0) - Number(a.playCount || 0));
    if (!q) return sorted;
    return sorted.filter(
      (h) =>
        String(h.title || h.songName || '').toLowerCase().includes(q) ||
        String(h.artist || '').toLowerCase().includes(q),
    );
  }, [inspectorUser, historyFilter]);

  return (
    <div className="space-y-5" dir="rtl">
      {/* Unified Header */}
      <AdminPageHeader
        icon={<Users size={18} />}
        title="کاربران و جامعه"
        description="مدیریت مستقل کاربران عادی، کاربران ایتا و تحلیل رفتار کاربران مهمان (آرتیست‌ها در بخش مجزا نگهداری می‌شوند)."
        meta={`${faNum(stats.totalUsers)} عضو · ${faNum(guestCount || stats.guestCount || 0)} مهمان`}
        actions={
          <>
            <AdminButton variant="secondary" size="sm" onClick={() => onNavigateTab('artists')}>
              <BadgeCheck size={14} className="text-teal-400" />
              آرتیست‌ها ({faNum(stats.totalArtists ?? counts.artist)})
            </AdminButton>
            <AdminButton variant="secondary" size="sm" onClick={() => onNavigateTab('analytics')}>
              <BarChart2 size={14} className="text-sky-400" />
              آنالیز کل
            </AdminButton>
            <AdminButton variant="primary" size="sm" onClick={onOpenAddUser}>
              <UserPlus size={14} />
              افزودن کاربر
            </AdminButton>
          </>
        }
      />

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="rounded-xl border border-white/[0.07] bg-[var(--kh-bg-surface)] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>کل کاربران</span>
            <Users size={15} className="text-sky-400" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-white">{faNum(stats.totalUsers)}</p>
          <p className="mt-1 text-[11px] tabular-nums text-slate-500">
            فقط کاربران عادی (آرتیست‌ها مجزا هستند)
          </p>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[var(--kh-bg-surface)] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>آنلاین الان</span>
            <Radio size={15} className="text-emerald-400" />
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span
              className={`h-2 w-2 rounded-full ${
                (stats.onlineNowCount ?? counts.online) > 0 ? 'bg-emerald-400' : 'bg-slate-600'
              }`}
            />
            <p className="text-2xl font-bold tabular-nums text-emerald-300">
              {faNum(stats.onlineNowCount ?? counts.online)}
            </p>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">فعال در ۵ دقیقه اخیر</p>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[var(--kh-bg-surface)] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>در انتظار ورود</span>
            <Clock size={15} className="text-amber-400" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-amber-300">
            {faNum(stats.preRegisteredCount ?? counts.preRegistration)}
          </p>
          <p className="mt-1 text-[11px] tabular-nums text-slate-500">
            {faNum(stats.suspendedCount ?? counts.suspended)} حساب مسدودشده
          </p>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[var(--kh-bg-surface)] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>تعامل و محتوا</span>
            <Headphones size={15} className="text-teal-400" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-teal-300">
            {faNum(stats.totalListenHours ?? 0)} <span className="text-xs font-normal text-slate-400">ساعت</span>
          </p>
          <p className="mt-1 text-[11px] tabular-nums text-slate-500">
            {faNum(stats.totalPlaylists)} پلی‌لیست · {faNum(stats.totalLikes)} پسند
          </p>
        </div>

        <div className="col-span-2 rounded-xl border border-white/[0.07] bg-[var(--kh-bg-surface)] p-4 lg:col-span-1">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>دیسک سرور</span>
            <Database size={15} className="text-[var(--kh-accent-hover)]" />
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <p className="text-xl font-bold tabular-nums text-white" dir="ltr">
              {usedGb} GB
            </p>
            <span className="text-[11px] font-semibold tabular-nums text-teal-300">
              {faNum(usedPct)}٪
            </span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
            <div className="h-full rounded-full bg-teal-400" style={{ width: `${usedPct}%` }} />
          </div>
          <p className="mt-1 text-[10px] tabular-nums text-slate-500" dir="ltr">
            {freeGb} GB free
          </p>
        </div>
      </div>

      {/* Top Users Quick Cards */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-white/[0.07] bg-[var(--kh-bg-surface)] overflow-hidden">
          <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
            <h3 className="flex items-center gap-2 text-xs font-bold text-slate-100">
              <TrendingUp size={15} className="text-teal-400" />
              بیشترین زمان شنیدن
            </h3>
            <button
              type="button"
              onClick={() => onNavigateTab('analytics')}
              className="text-[11px] font-semibold text-slate-400 hover:text-teal-300"
            >
              آمار کامل
            </button>
          </div>
          <div className="divide-y divide-white/[0.05]">
            {leaderboard.topByListenTime.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">هنوز داده‌ای ثبت نشده</p>
            ) : (
              leaderboard.topByListenTime.map((u, i) => (
                <button
                  key={u.username}
                  type="button"
                  onClick={() => void openInspector(u.username, u as unknown as AdminUserSummary)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-right hover:bg-white/[0.03] transition-colors"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="w-4 text-center text-[11px] font-bold tabular-nums text-slate-500">
                      {faNum(i + 1)}
                    </span>
                    <UserAvatar
                      profilePic={u.profilePic ? String(u.profilePic) : null}
                      className="h-8 w-8 shrink-0 border border-white/10"
                      roundedClassName="rounded-lg"
                      iconClassName="w-[46%] h-[46%]"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-white">{u.displayName}</p>
                      <p className="truncate text-[10px] font-mono text-slate-500" dir="ltr">
                        @{u.username}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 text-[11px] font-bold tabular-nums text-teal-300">
                    {formatDuration(u.totalDurationSec)}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[var(--kh-bg-surface)] overflow-hidden">
          <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
            <h3 className="flex items-center gap-2 text-xs font-bold text-slate-100">
              <Activity size={15} className="text-sky-400" />
              فعال‌ترین شنوندگان (تعداد پخش)
            </h3>
            <button
              type="button"
              onClick={() => onNavigateTab('analytics')}
              className="text-[11px] font-semibold text-slate-400 hover:text-sky-300"
            >
              آمار کامل
            </button>
          </div>
          <div className="divide-y divide-white/[0.05]">
            {leaderboard.topByPlays.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">هنوز داده‌ای ثبت نشده</p>
            ) : (
              leaderboard.topByPlays.map((u, i) => (
                <button
                  key={u.username}
                  type="button"
                  onClick={() => void openInspector(u.username, u as unknown as AdminUserSummary)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-right hover:bg-white/[0.03] transition-colors"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="w-4 text-center text-[11px] font-bold tabular-nums text-slate-500">
                      {faNum(i + 1)}
                    </span>
                    <UserAvatar
                      profilePic={u.profilePic ? String(u.profilePic) : null}
                      className="h-8 w-8 shrink-0 border border-white/10"
                      roundedClassName="rounded-lg"
                      iconClassName="w-[46%] h-[46%]"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-white">{u.displayName}</p>
                      <p className="truncate text-[10px] font-mono text-slate-500" dir="ltr">
                        @{u.username}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 text-[11px] font-bold tabular-nums text-sky-300">
                    {faNum(u.totalPlays)} پخش
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Main Users Management Table */}
      <div className="rounded-xl border border-white/[0.07] bg-[var(--kh-bg-surface)] overflow-hidden">
        <div className="border-b border-white/[0.06] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-white">فهرست کاربران و دسترسی‌ها</h3>
              <p className="mt-0.5 text-[11px] tabular-nums text-slate-400">
                نمایش {faNum(users.length)} از {faNum(total || users.length)} حساب
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={exportUsersCsv}
                disabled={!users.length}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 text-[11px] font-semibold text-slate-300 hover:border-white/20 hover:text-white disabled:opacity-40"
              >
                <Download size={13} />
                خروجی CSV
              </button>
              <button
                type="button"
                onClick={() => void loadData(false, 1, false)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 text-[11px] font-semibold text-slate-300 hover:border-white/20 hover:text-white"
              >
                <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
                بروزرسانی
              </button>
            </div>
          </div>

          {/* Search, Filter Tabs & Sort */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-white/[0.08] bg-[var(--adm-bg-input)] p-0.5">
              {FILTER_OPTIONS.map((opt) => {
                const active = filter === opt.id;
                const badgeCount =
                  opt.id === 'all'
                    ? counts.all
                    : opt.id === 'eitaa'
                      ? (counts.eitaa ?? stats.eitaaUsersCount ?? 0)
                      : opt.id === 'eitaa-transitional'
                        ? (counts.eitaaTransitional ?? stats.transitionalEitaaCount ?? 0)
                        : opt.id === 'pre-registration'
                          ? counts.preRegistration
                          : opt.id === 'online'
                            ? counts.online
                            : opt.id === 'suspended'
                              ? counts.suspended
                              : opt.id === 'guests'
                                ? (guestCount || stats.guestCount || 0)
                                : undefined;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setFilter(opt.id)}
                    className={`whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      active
                        ? opt.id === 'guests'
                          ? 'bg-indigo-500/25 text-indigo-100 ring-1 ring-inset ring-indigo-400/45'
                          : 'bg-[var(--kh-accent-soft)] text-teal-300 ring-1 ring-inset ring-teal-400/35'
                        : opt.id === 'guests'
                          ? 'text-indigo-200/80 hover:text-indigo-100'
                          : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                    {badgeCount !== undefined ? (
                      <span className="mr-1 text-[10px] opacity-75 tabular-nums">
                        ({faNum(badgeCount)})
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            {filter !== 'guests' ? (
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[210px]">
                  <Search size={13} className="pointer-events-none absolute right-2.5 top-2.5 text-slate-500" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => onSearchQueryChange(e.target.value)}
                    placeholder="نام، @یوزرنیم یا ۴ رقم آخر شماره…"
                    className="w-full rounded-lg border border-white/10 bg-[var(--adm-bg-input)] py-1.5 pr-8 pl-3 text-xs text-white placeholder:text-slate-600 outline-none focus:border-[var(--kh-border-accent)]"
                  />
                </div>

                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value as SortId)}
                  className="rounded-lg border border-white/10 bg-[var(--adm-bg-input)] px-2.5 py-1.5 text-xs font-semibold text-slate-200 outline-none focus:border-[var(--kh-border-accent)]"
                >
                  {SORT_OPTIONS.map((s) => (
                    <option key={s.id} value={s.id}>
                      مرتب‌سازی: {s.label}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>
        </div>

        {filter === 'guests' ? (
          <div className="p-4">
            <AdminGuestsView adminFetch={adminFetch} onCountChange={setGuestCount} />
          </div>
        ) : (
        <>

        <div className="overflow-x-auto">
          <table className="admin-stack w-full text-right text-xs">
            <thead className="border-b border-white/[0.06] bg-[var(--kh-bg-canvas)] text-[11px] text-slate-400">
              <tr>
                <th className="whitespace-nowrap px-4 py-3 font-semibold">کاربر و وضعیت</th>
                <th className="whitespace-nowrap px-4 py-3 font-semibold">احراز هویت و دسترسی</th>
                <th className="whitespace-nowrap px-4 py-3 font-semibold">آمار شنیدن و کتابخانه</th>
                <th className="whitespace-nowrap px-4 py-3 font-semibold">آخرین حضور / دستگاه</th>
                <th className="whitespace-nowrap px-4 py-3 font-semibold">عضویت</th>
                <th className="whitespace-nowrap px-4 py-3 text-left font-semibold">مدیریت</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {loading && users.length === 0 && guestRowsInAll.length === 0 ? (
                Array.from({ length: 5 }).map((_, idx) => (
                  <tr key={idx}>
                    <td colSpan={6} className="px-4 py-3.5">
                      <div className="h-9 animate-pulse rounded-lg bg-white/[0.04]" />
                    </td>
                  </tr>
                ))
              ) : users.length === 0 && (filter !== 'all' || guestRowsInAll.length === 0) ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-slate-500">
                    کاربری با این مشخصات یافت نشد
                  </td>
                </tr>
              ) : (
                <>
                {filter === 'all'
                  ? guestRowsInAll.map((g) => {
                      const platLabel =
                        g.platform === 'eitaa'
                          ? 'ایتا'
                          : g.platform === 'android'
                            ? 'اندروید'
                            : g.platform === 'ios'
                              ? 'iOS'
                              : g.platform === 'pwa'
                                ? 'PWA'
                                : 'وب';
                      return (
                        <tr
                          key={`guest:${g.id}`}
                          onClick={async () => {
                            setSelectedGuest(g);
                            setSelectedGuestRecs(null);
                            setSelectedGuestLoading(true);
                            try {
                              const r = await adminFetch(`/api/admin/users/guests/${encodeURIComponent(g.id)}`);
                              if (r.ok) {
                                const d = await r.json();
                                setSelectedGuest(d.guest || g);
                                setSelectedGuestRecs(d.recommendations || null);
                              }
                            } finally {
                              setSelectedGuestLoading(false);
                            }
                          }}
                          className="cursor-pointer bg-indigo-500/[0.06] transition-colors hover:bg-indigo-500/[0.11]"
                        >
                          <td className="px-4 py-3" data-label="کاربر">
                            <div className="flex items-center gap-3">
                              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-indigo-400/25 bg-indigo-500/15 text-indigo-200">
                                <UserRound size={16} />
                              </div>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="truncate font-bold text-indigo-100">
                                    {g.deviceInfo?.deviceModel && g.deviceInfo.deviceModel !== 'نامشخص'
                                      ? `مهمان (${g.deviceInfo.deviceModel})`
                                      : 'کاربر مهمان'}
                                  </p>
                                  {g.linkedUsername ? (
                                    <span className="text-[10px] font-medium text-emerald-300">
                                      · متصل به @{g.linkedUsername}
                                    </span>
                                  ) : null}
                                  {(g.recoveryCount || 0) > 0 ? (
                                    <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200 kh-num">
                                      بازیابی ({faNum(g.recoveryCount || 0)})
                                    </span>
                                  ) : null}
                                </div>
                                <p className="mt-0.5 truncate font-mono text-[11px] text-indigo-200/70 max-w-[13rem]" dir="ltr">
                                  {g.id}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3" data-label="احراز هویت">
                            <div className="space-y-0.5">
                              <p className="text-[11px] font-semibold text-indigo-200">
                                مهمان بدون حساب · {platLabel}
                                {typeof g.completenessScore === 'number' ? ` · ${faNum(g.completenessScore)}٪` : ''}
                              </p>
                              <p className="text-[10px] text-slate-400 truncate max-w-[13rem]">
                                {g.topGenres?.length
                                  ? g.topGenres.slice(0, 2).map((x) => x.name).join(' · ')
                                  : g.segments?.slice(0, 2).join(' · ') || 'در حال کشف'}
                              </p>
                            </div>
                          </td>
                          <td className="px-4 py-3 tabular-nums" data-label="آمار">
                            <div className="space-y-0.5">
                              <p className="font-semibold text-slate-100">
                                {faNum(g.totalPlays)} پخش ·{' '}
                                <span className="text-indigo-200">{formatDuration(g.totalListenSec)}</span>
                              </p>
                              <p className="text-[10px] text-slate-400">
                                {faNum(g.sessionCount)} نشست · {faNum(g.recentSearches?.length || 0)} جستجو
                              </p>
                            </div>
                          </td>
                          <td className="px-4 py-3" data-label="آخرین حضور">
                            <div className="space-y-0.5">
                              <p className="text-[11px] text-slate-200">{formatRelativeTime(g.lastSeenAt)}</p>
                              <p className="text-[10px] text-indigo-200/80 truncate max-w-[13rem]">
                                {g.deviceInfo
                                  ? `${g.deviceInfo.osName} ${g.deviceInfo.osVersion || ''} · ${g.deviceInfo.browserName}`
                                  : platLabel}
                              </p>
                              {g.locationLabel && g.locationLabel !== 'نامشخص' ? (
                                <p className="text-[10px] text-slate-400 truncate max-w-[13rem]">{g.locationLabel}</p>
                              ) : null}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-[11px] text-slate-400 tabular-nums" data-label="عضویت">
                            {formatRelativeTime(g.firstSeenAt)}
                          </td>
                          <td className="px-4 py-3 text-left" data-label="مدیریت">
                            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-indigo-300/20 bg-indigo-500/15 text-indigo-100">
                              <Eye size={14} />
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  : null}
                {users.map((u) => {
                  const isEitaaUser = Boolean(
                    u.signupSource === 'eitaa' ||
                      u.originSource === 'eitaa' ||
                      u.transitionalFromEitaa ||
                      u.eitaaUsername,
                  );
                  return (
                  <tr
                    key={u.username}
                    onClick={() => void openInspector(u.username, u)}
                    className={`cursor-pointer transition-colors ${
                      u.isSuspended
                        ? 'bg-rose-500/[0.04] hover:bg-rose-500/[0.08]'
                        : isEitaaUser
                          ? 'bg-orange-500/[0.05] hover:bg-orange-500/[0.09]'
                          : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <td className="px-4 py-3" data-label="کاربر">
                      <div className="flex items-center gap-3">
                        <div className="relative shrink-0">
                          <UserAvatar
                            profilePic={u.profilePic}
                            className="h-9 w-9 border border-white/10"
                            roundedClassName="rounded-lg"
                            iconClassName="w-[46%] h-[46%]"
                          />
                          {u.isOnlineNow ? (
                            <span
                              title="آنلاین"
                              className="absolute -bottom-0.5 -left-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#131b29] bg-emerald-400"
                            />
                          ) : null}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate font-bold text-white max-w-[12rem]">{u.displayName}</p>
                            {u.isArtist ? (
                              <BadgeCheck size={13} className="shrink-0 text-teal-400" />
                            ) : null}
                            {u.isSuspended ? (
                              <span className="shrink-0 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300">
                                مسدود
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 truncate text-[11px] font-mono text-slate-500" dir="ltr">
                            @{u.username}
                          </p>
                        </div>
                      </div>
                    </td>

                    <td className="px-4 py-3" data-label="احراز هویت">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-[11px] font-semibold ${
                              u.isArtist
                                ? 'text-teal-300'
                                : u.transitionalFromEitaa
                                  ? 'text-sky-300'
                                  : u.signupSource === 'eitaa'
                                    ? 'text-orange-300'
                                    : u.signupSource === 'pre-registration'
                                      ? 'text-amber-300'
                                      : 'text-slate-300'
                            }`}
                          >
                            {u.isArtist ? 'آرتیست' : u.signupLabel || 'کاربر عادی'}
                          </span>
                          <span className="text-slate-700">·</span>
                          <span className="text-[10px] text-slate-400">
                            {u.signupSource === 'eitaa' && !u.transitionalFromEitaa
                              ? 'ورود ایتا'
                              : u.hasPassword
                                ? 'دارای رمز'
                                : 'ورود OTP'}
                          </span>
                        </div>
                        <p className="flex items-center gap-1 text-[10px] font-mono text-slate-500" dir="ltr">
                          <Phone size={10} className="text-slate-600" />
                          {u.phoneMasked || 'بدون موبایل'}
                        </p>
                      </div>
                    </td>

                    <td className="px-4 py-3 tabular-nums" data-label="آمار">
                      <div className="space-y-1">
                        <p className="font-semibold text-slate-100">
                          {faNum(u.totalPlays || 0)} پخش ·{' '}
                          <span className="text-teal-300">{formatDuration(u.totalListenSec || 0)}</span>
                        </p>
                        <p className="text-[10px] text-slate-400">
                          {faNum(u.playlistsCount)} پلی‌لیست · {faNum(u.favoritesCount)} پسند
                          {u.recentlyPlayedCount ? ` · ${faNum(u.recentlyPlayedCount)} اخیر` : ''}
                        </p>
                      </div>
                    </td>

                    <td className="px-4 py-3" data-label="آخرین حضور">
                      {u.isOnlineNow ? (
                        <div className="space-y-0.5">
                          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                            {u.isPlayingNow ? <Play size={11} /> : <Radio size={11} />}
                            {u.isPlayingNow ? 'در حال پخش' : 'آنلاین الان'}
                            {u.lastDevice ? ` · ${DEVICE_LABEL[u.lastDevice] || u.lastDevice}` : ''}
                          </p>
                          {u.currentTrackTitle ? (
                            <p className="truncate text-[10px] text-slate-400 max-w-[11rem]">
                              {u.currentTrackTitle}
                            </p>
                          ) : null}
                        </div>
                      ) : (
                        <div className="space-y-0.5">
                          <p className="text-[11px] text-slate-300">{formatRelativeTime(u.lastSeenAt)}</p>
                          <p className="text-[10px] text-slate-500">
                            {u.lastDevice ? DEVICE_LABEL[u.lastDevice] || u.lastDevice : '—'}
                          </p>
                        </div>
                      )}
                    </td>

                    <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-400" data-label="عضویت">
                      {u.createdAt ? new Date(u.createdAt).toLocaleDateString('fa-IR') : '—'}
                    </td>

                    <td
                      className="px-4 py-3"
                      data-label="عملیات"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => void openInspector(u.username, u)}
                          className="rounded-lg p-1.5 text-slate-300 hover:bg-white/[0.08] hover:text-white"
                          title="بررسی کامل کاربر"
                        >
                          <Eye size={15} />
                        </button>
                        {adminRole === 'owner' ? (
                          <>
                            <button
                              type="button"
                              onClick={() => onOpenPasswordReset(u.username)}
                              className="rounded-lg p-1.5 text-sky-400 hover:bg-sky-500/15"
                              title="تغییر رمز عبور"
                            >
                              <Key size={15} />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                void handleUpdateUser(
                                  u.username,
                                  { role: 'artist' },
                                  'کاربر با حفظ کامل اطلاعات به بخش آرتیست‌ها منتقل شد',
                                );
                              }}
                              className="whitespace-nowrap shrink-0 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2 py-1 text-[10px] font-semibold text-slate-200 hover:bg-white/[0.09]"
                            >
                              انتقال به آرتیست‌ها
                            </button>
                            {u.username !== 'admin' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleUpdateUser(
                                      u.username,
                                      { isSuspended: !u.isSuspended },
                                      u.isSuspended ? 'مسدودی کاربر رفع شد' : 'کاربر مسدود شد',
                                    )
                                  }
                                  className={`rounded-lg p-1.5 transition-colors ${
                                    u.isSuspended
                                      ? 'text-emerald-400 hover:bg-emerald-500/15'
                                      : 'text-amber-400 hover:bg-amber-500/15'
                                  }`}
                                  title={u.isSuspended ? 'رفع مسدودی' : 'مسدود کردن کاربر'}
                                >
                                  {u.isSuspended ? <UserCheck size={15} /> : <Ban size={15} />}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onOpenDeleteUser(u.username)}
                                  className="rounded-lg p-1.5 text-rose-400 hover:bg-rose-500/15"
                                  title="حذف کاربر"
                                >
                                  <Trash2 size={15} />
                                </button>
                              </>
                            ) : null}
                          </>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                  );
                })}
                </>
              )}
            </tbody>
          </table>
        </div>

        {hasMore ? (
          <div className="flex justify-center border-t border-white/[0.06] p-3.5">
            <button
              type="button"
              onClick={() => void loadData(true, page + 1, true)}
              className="rounded-lg border border-[var(--kh-border-accent)] bg-[var(--kh-accent-soft)] px-4 py-1.5 text-xs font-semibold text-teal-300 hover:bg-[var(--kh-accent-soft)] tabular-nums"
            >
              بارگذاری بیشتر ({faNum(users.length)} از {faNum(total)})
            </button>
          </div>
        ) : null}
        </>
        )}
      </div>

      {/* Rich User Inspector Modal */}
      {inspectorUser ? (
        <div
          className="fixed inset-0 z-[240] flex items-center justify-center bg-black/80 p-3 sm:p-6 backdrop-blur-sm"
          dir="rtl"
          onClick={() => setInspectorUser(null)}
        >
          <div
            className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-white/10 bg-[var(--kh-bg-elevated)] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Inspector Header */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.07] bg-[var(--adm-bg-surface-2)] px-5 py-4">
              <div className="flex min-w-0 items-center gap-3.5">
                <UserAvatar
                  profilePic={inspectorUser.profilePic}
                  className="h-12 w-12 shrink-0 border border-white/10"
                  roundedClassName="rounded-xl"
                  iconClassName="w-[44%] h-[44%]"
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate text-lg font-bold text-white">{inspectorUser.displayName}</h3>
                    {inspectorUser.isArtist ? (
                      <span className="inline-flex items-center gap-1 rounded bg-[var(--kh-accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-teal-300">
                        <BadgeCheck size={11} /> آرتیست
                      </span>
                    ) : null}
                    {inspectorUser.isOnlineNow ? (
                      <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                        <Radio size={11} /> آنلاین
                      </span>
                    ) : null}
                    {inspectorUser.isSuspended ? (
                      <span className="inline-flex items-center gap-1 rounded bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-300">
                        <ShieldAlert size={11} /> مسدودشده
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span className="font-mono" dir="ltr">
                      @{inspectorUser.username}
                    </span>
                    {inspectorUser.phoneMasked ? (
                      <>
                        <span className="text-slate-600">·</span>
                        <span className="font-mono" dir="ltr">
                          {inspectorUser.phoneMasked}
                        </span>
                      </>
                    ) : null}
                    <span className="text-slate-600">·</span>
                    <span>{inspectorUser.signupLabel || 'کاربر'}</span>
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {inspectorLoading ? <RefreshCw size={15} className="animate-spin text-teal-400" /> : null}
                <button
                  type="button"
                  onClick={() => setInspectorUser(null)}
                  className="rounded-lg border border-white/10 bg-white/[0.04] p-2 text-slate-300 hover:bg-white/[0.08] hover:text-white"
                  aria-label="بستن"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Sub-Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[var(--adm-bg-surface)] px-5 py-2.5">
              <div className="flex flex-wrap items-center gap-1">
                {[
                  { id: 'overview', label: 'خلاصه و مدیریت حساب' },
                  {
                    id: 'behavior',
                    label: `رفتار، علایق و دنبال‌شده‌ها (${faNum(inspectorUser.followingCount || 0)})`,
                  },
                  {
                    id: 'history',
                    label: `تاریخچه شنیدن (${faNum(inspectorUser.listeningHistory?.length || 0)})`,
                  },
                  {
                    id: 'library',
                    label: `پلی‌لیست و پسندها (${faNum((inspectorUser.playlists?.length || 0) + (inspectorUser.favorites?.length || 0))})`,
                  },
                  {
                    id: 'recent',
                    label: `پخش‌های اخیر (${faNum(inspectorUser.recentlyPlayed?.length || 0)})`,
                  },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setInspectorTab(t.id as InspectorTab)}
                    className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      inspectorTab === t.id
                        ? 'bg-[var(--kh-accent-soft)] text-teal-300 ring-1 ring-inset ring-teal-400/35'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Inspector Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5 custom-scrollbar">
              {inspectorTab === 'overview' ? (
                <>
                  {/* User Metrics Grid */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                    <div className="rounded-lg border border-white/[0.06] bg-black/25 p-3">
                      <p className="text-[11px] text-slate-400">کل پخش‌ها</p>
                      <p className="mt-1 text-xl font-bold tabular-nums text-white">
                        {faNum(inspectorUser.totalPlays || 0)}
                      </p>
                    </div>
                    <div className="rounded-lg border border-white/[0.06] bg-black/25 p-3">
                      <p className="text-[11px] text-slate-400">مدت شنیدن</p>
                      <p className="mt-1 text-base font-bold tabular-nums text-teal-300">
                        {formatDuration(inspectorUser.totalListenSec || 0)}
                      </p>
                    </div>
                    <div className="rounded-lg border border-white/[0.06] bg-black/25 p-3">
                      <p className="text-[11px] text-slate-400">پلی‌لیست‌ها</p>
                      <p className="mt-1 text-xl font-bold tabular-nums text-sky-300">
                        {faNum(inspectorUser.playlistsCount)}
                      </p>
                    </div>
                    <div className="rounded-lg border border-white/[0.06] bg-black/25 p-3">
                      <p className="text-[11px] text-slate-400">مورد علاقه‌ها</p>
                      <p className="mt-1 text-xl font-bold tabular-nums text-rose-300">
                        {faNum(inspectorUser.favoritesCount)}
                      </p>
                    </div>
                    <div className="rounded-lg border border-white/[0.06] bg-black/25 p-3">
                      <p className="text-[11px] text-slate-400">دنبال‌شده‌ها</p>
                      <p className="mt-1 text-xl font-bold tabular-nums text-amber-300">
                        {faNum(inspectorUser.followingCount || 0)}
                      </p>
                    </div>
                    <div className="rounded-lg border border-white/[0.06] bg-black/25 p-3">
                      <p className="text-[11px] text-slate-400">دانلود آفلاین</p>
                      <p className="mt-1 text-xl font-bold tabular-nums text-slate-200">
                        {faNum(inspectorUser.offlineCount || 0)}
                      </p>
                    </div>
                  </div>

                  {/* Metadata & Taste Profile */}
                  <div className="grid gap-4 lg:grid-cols-2">
                    <div className="rounded-xl border border-white/[0.06] bg-black/20 p-4 space-y-3">
                      <h4 className="text-xs font-bold text-slate-200">اطلاعات ثبت‌نام و امنیت</h4>
                      <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                        <div>
                          <dt className="text-[10px] text-slate-500">تاریخ عضویت</dt>
                          <dd className="mt-0.5 tabular-nums text-slate-200">
                            {inspectorUser.createdAt
                              ? new Date(inspectorUser.createdAt).toLocaleString('fa-IR')
                              : '—'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[10px] text-slate-500">آخرین حضور</dt>
                          <dd className="mt-0.5 text-slate-200">
                            {formatRelativeTime(inspectorUser.lastSeenAt)}{' '}
                            {inspectorUser.lastDevice
                              ? `(${DEVICE_LABEL[inspectorUser.lastDevice] || inspectorUser.lastDevice})`
                              : ''}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[10px] text-slate-500">اولین ورود اپ</dt>
                          <dd className="mt-0.5 tabular-nums text-slate-200">
                            {inspectorUser.firstAppLoginAt
                              ? new Date(inspectorUser.firstAppLoginAt).toLocaleDateString('fa-IR')
                              : inspectorUser.hasCompletedAppLogin
                                ? 'تکمیل‌شده'
                                : 'هنوز وارد نشده'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[10px] text-slate-500">شماره موبایل / رمز</dt>
                          <dd className="mt-0.5 text-slate-200">
                            {inspectorUser.phoneMasked || 'بدون شماره'} ·{' '}
                            {inspectorUser.hasPassword ? 'دارای رمز' : 'بدون رمز'}
                          </dd>
                        </div>
                        {inspectorUser.referralCode ? (
                          <div>
                            <dt className="text-[10px] text-slate-500">کد معرف</dt>
                            <dd className="mt-0.5 font-mono text-slate-200">{inspectorUser.referralCode}</dd>
                          </div>
                        ) : null}
                        {inspectorUser.id ? (
                          <div>
                            <dt className="text-[10px] text-slate-500">شناسه داخلی</dt>
                            <dd className="mt-0.5 truncate font-mono text-[11px] text-slate-400" dir="ltr">
                              {inspectorUser.id}
                            </dd>
                          </div>
                        ) : null}
                      </dl>
                    </div>

                    <div className="rounded-xl border border-white/[0.06] bg-black/20 p-4 space-y-3">
                      <h4 className="text-xs font-bold text-slate-200">سلیقه و آرتیست‌های دنبال‌شده</h4>
                      {inspectorUser.preferredGenres?.length ? (
                        <div>
                          <p className="mb-1.5 text-[10px] text-slate-500">سبک‌های انتخابی کاربر</p>
                          <div className="flex flex-wrap gap-1.5">
                            {inspectorUser.preferredGenres.map((g) => (
                              <span
                                key={g}
                                className="rounded-md border border-[var(--kh-border-accent)] bg-[var(--kh-accent-soft)] px-2 py-0.5 text-[11px] text-teal-200"
                              >
                                {g}
                              </span>
                            ))}
                          </div>
                        </div>
                      ) : null}
                      {inspectorUser.tasteProfile?.artists &&
                      Object.keys(inspectorUser.tasteProfile.artists).length > 0 ? (
                        <div>
                          <p className="mb-1.5 text-[10px] text-slate-500">آرتیست‌های پرتکرار</p>
                          <div className="flex flex-wrap gap-1.5">
                            {(Object.entries(inspectorUser.tasteProfile.artists) as Array<[string, number]>)
                              .sort((a, b) => Number(b[1]) - Number(a[1]))
                              .slice(0, 6)
                              .map(([name, score]) => (
                                <span
                                  key={name}
                                  className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] text-slate-200"
                                >
                                  {name} ({faNum(Math.round(Number(score)))})
                                </span>
                              ))}
                          </div>
                        </div>
                      ) : null}
                      {inspectorUser.followingArtists?.length ? (
                        <div>
                          <p className="mb-1.5 text-[10px] text-slate-500">آرتیست‌های فالو‌شده</p>
                          <p className="text-xs leading-relaxed text-slate-300">
                            {inspectorUser.followingArtists.slice(0, 12).join('، ')}
                            {inspectorUser.followingArtists.length > 12 ? ' و…' : ''}
                          </p>
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500">هنوز پروفایل سلیقه یا فالو ثبت نشده است.</p>
                      )}
                    </div>
                  </div>

                  {/* Listening Charts */}
                  <div className="grid gap-4 lg:grid-cols-2">
                    <div className="rounded-xl border border-white/[0.06] bg-black/20 p-4">
                      <h4 className="mb-3 flex items-center gap-2 text-xs font-bold text-slate-200">
                        <BarChart2 size={14} className="text-teal-400" /> فعالیت شنیدن (۷ روز اخیر / دقیقه)
                      </h4>
                      <div className="h-44 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={Object.entries(inspectorUser.listeningStats?.daily || {})
                              .sort((a, b) => a[0].localeCompare(b[0]))
                              .slice(-7)
                              .map(([date, dur]) => ({
                                date: new Date(`${date}T12:00:00`).toLocaleDateString('fa-IR', {
                                  month: 'numeric',
                                  day: 'numeric',
                                }),
                                minutes: Math.round(Number(dur || 0) / 60),
                              }))}
                          >
                            <CartesianGrid stroke="rgba(148,163,184,0.1)" vertical={false} />
                            <XAxis dataKey="date" stroke="#64748b" fontSize={10} tickLine={false} axisLine={false} />
                            <YAxis stroke="#64748b" fontSize={10} tickLine={false} axisLine={false} width={30} />
                            <Tooltip
                              contentStyle={{
                                backgroundColor: '#0f172a',
                                border: '1px solid rgba(45,212,191,0.3)',
                                borderRadius: '8px',
                                fontSize: '11px',
                              }}
                            />
                            <Bar dataKey="minutes" name="دقیقه" fill="#2dd4bf" radius={[3, 3, 0, 0]} maxBarSize={24} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>

                    <div className="rounded-xl border border-white/[0.06] bg-black/20 p-4">
                      <h4 className="mb-3 flex items-center gap-2 text-xs font-bold text-slate-200">
                        <TrendingUp size={14} className="text-sky-400" /> ۵ قطعه پرشنیده‌ترین
                      </h4>
                      {inspectorUser.listeningHistory?.length ? (
                        <div className="h-44 w-full">
                          <ResponsiveContainer width="100%" height="100%">
                            <PieChart>
                              <Pie
                                data={[...(inspectorUser.listeningHistory || [])]
                                  .sort((a, b) => Number(b.playCount || 0) - Number(a.playCount || 0))
                                  .slice(0, 5)
                                  .map((h) => ({
                                    name: String(h.title || h.songName || 'قطعه'),
                                    playCount: Number(h.playCount || 0),
                                  }))}
                                dataKey="playCount"
                                nameKey="name"
                                cx="50%"
                                cy="50%"
                                innerRadius={38}
                                outerRadius={62}
                                paddingAngle={3}
                              >
                                {[0, 1, 2, 3, 4].map((index) => (
                                  <Cell
                                    key={index}
                                    fill={['#2dd4bf', '#60a5fa', '#fb7185', '#a78bfa', '#fbbf24'][index]}
                                  />
                                ))}
                              </Pie>
                              <Tooltip
                                contentStyle={{
                                  backgroundColor: '#0f172a',
                                  border: '1px solid rgba(96,165,250,0.3)',
                                  borderRadius: '8px',
                                  fontSize: '11px',
                                }}
                              />
                            </PieChart>
                          </ResponsiveContainer>
                        </div>
                      ) : (
                        <p className="py-14 text-center text-xs text-slate-500">سابقه پخشی ثبت نشده است</p>
                      )}
                    </div>
                  </div>

                  {/* Admin Account Management Actions */}
                  <div className="rounded-xl border border-white/[0.07] bg-[var(--adm-bg-surface-2)] p-4 space-y-4">
                    <h4 className="text-xs font-bold text-slate-200">ویرایش و کنترل دسترسی حساب</h4>

                    <form onSubmit={handleSaveIdentity} className="grid gap-3 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-[11px] text-slate-400">نام نمایشی</label>
                        <input
                          type="text"
                          value={editDisplayName}
                          onChange={(e) => setEditDisplayName(e.target.value)}
                          className="w-full rounded-lg border border-white/10 bg-[var(--adm-bg-input)] px-3 py-2 text-xs text-white outline-none focus:border-[var(--kh-border-accent)]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-slate-400">نام کاربری (انگلیسی)</label>
                        <input
                          type="text"
                          dir="ltr"
                          value={editUsername}
                          onChange={(e) => setEditUsername(e.target.value)}
                          className="w-full rounded-lg border border-white/10 bg-[var(--adm-bg-input)] px-3 py-2 font-mono text-xs text-white outline-none focus:border-[var(--kh-border-accent)]"
                        />
                      </div>
                      <div className="flex items-end">
                        <button
                          type="submit"
                          disabled={editSaving || actionBusy}
                          className="w-full rounded-lg bg-teal-600 px-4 py-2 text-xs font-bold text-white hover:bg-teal-500 disabled:opacity-50"
                        >
                          {editSaving ? 'در حال ذخیره…' : 'ذخیره نام و یوزرنیم'}
                        </button>
                      </div>
                    </form>

                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() =>
                            void handleUpdateUser(
                              inspectorUser.username,
                              { role: inspectorUser.isArtist ? 'user' : 'artist' },
                              inspectorUser.isArtist
                                ? 'حساب به فهرست کاربران عادی بازگردانده شد'
                                : 'حساب با حفظ کامل اطلاعات به بخش آرتیست‌ها منتقل شد',
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/[0.08]"
                        >
                          <BadgeCheck size={14} className="text-teal-400" />
                          {inspectorUser.isArtist ? 'بازگردانی به کاربر عادی' : 'انتقال به آرتیست‌ها'}
                        </button>

                        {inspectorUser.username !== 'admin' ? (
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void handleRevokeSessions(inspectorUser.username)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/[0.08]"
                          >
                            <LogOut size={14} className="text-amber-400" />
                            خروج اجباری از همه دستگاه‌ها
                          </button>
                        ) : null}

                        {adminRole === 'owner' ? (
                          <button
                            type="button"
                            onClick={() => onOpenPasswordReset(inspectorUser.username)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/25 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/20"
                          >
                            <Key size={14} />
                            تغییر رمز
                          </button>
                        ) : null}
                      </div>

                      {inspectorUser.username !== 'admin' ? (
                        <div className="flex flex-wrap items-center gap-2">
                          {!inspectorUser.isSuspended ? (
                            <input
                              type="text"
                              value={suspendReasonDraft}
                              onChange={(e) => setSuspendReasonDraft(e.target.value)}
                              placeholder="دلیل مسدودی (اختیاری)"
                              className="rounded-lg border border-white/10 bg-[var(--adm-bg-input)] px-2.5 py-1.5 text-xs text-white outline-none"
                            />
                          ) : null}
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() =>
                              void handleUpdateUser(
                                inspectorUser.username,
                                {
                                  isSuspended: !inspectorUser.isSuspended,
                                  suspendReason: suspendReasonDraft,
                                },
                                inspectorUser.isSuspended ? 'حساب رفع مسدودی شد' : 'حساب مسدود و نشست‌ها باطل شد',
                              )
                            }
                            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold ${
                              inspectorUser.isSuspended
                                ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                                : 'bg-rose-600/90 text-white hover:bg-rose-500'
                            }`}
                          >
                            {inspectorUser.isSuspended ? (
                              <>
                                <CheckCircle2 size={14} /> رفع مسدودی
                              </>
                            ) : (
                              <>
                                <Ban size={14} /> مسدود کردن حساب
                              </>
                            )}
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </>
              ) : inspectorTab === 'behavior' ? (
                <AdminUserBehaviorTab adminFetch={adminFetch} username={inspectorUser.username} />
              ) : inspectorTab === 'history' ? (
                <div className="space-y-3">
                  <div className="relative max-w-sm">
                    <Search size={13} className="pointer-events-none absolute right-2.5 top-2.5 text-slate-500" />
                    <input
                      type="text"
                      value={historyFilter}
                      onChange={(e) => setHistoryFilter(e.target.value)}
                      placeholder="جستجو قطعه یا مداح…"
                      className="w-full rounded-lg border border-white/10 bg-[var(--adm-bg-input)] py-1.5 pr-8 pl-3 text-xs text-white outline-none focus:border-[var(--kh-border-accent)]"
                    />
                  </div>
                  <div className="overflow-x-auto rounded-lg border border-white/[0.06]">
                    <table className="w-full text-right text-xs">
                      <thead className="border-b border-white/[0.06] bg-[var(--kh-bg-canvas)] text-[11px] text-slate-400">
                        <tr>
                          <th className="px-4 py-2.5 font-semibold">قطعه</th>
                          <th className="px-4 py-2.5 font-semibold">مداح / آرتیست</th>
                          <th className="px-4 py-2.5 font-semibold">تعداد پخش</th>
                          <th className="px-4 py-2.5 font-semibold">مدت زمان</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {filteredHistory.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                              سابقه پخشی ثبت نشده است
                            </td>
                          </tr>
                        ) : (
                          filteredHistory.map((h, i) => (
                            <tr key={i} className="hover:bg-white/[0.02]">
                              <td className="px-4 py-2.5 font-semibold text-white">
                                {String(h.title || h.songName || 'قطعه')}
                              </td>
                              <td className="px-4 py-2.5 text-slate-400">{String(h.artist || '—')}</td>
                              <td className="px-4 py-2.5 font-bold tabular-nums text-teal-300">
                                {faNum(Number(h.playCount || 0))}
                              </td>
                              <td className="px-4 py-2.5 tabular-nums text-slate-300">
                                {formatDuration(Number(h.totalDuration || 0))}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : inspectorTab === 'library' ? (
                <div className="grid gap-4 lg:grid-cols-2">
                  <div className="rounded-xl border border-white/[0.06] bg-black/20 p-4">
                    <h4 className="mb-3 flex items-center gap-2 text-xs font-bold text-slate-200">
                      <ListMusic size={14} className="text-sky-400" />
                      پلی‌لیست‌های کاربر ({faNum(inspectorUser.playlists?.length || 0)})
                    </h4>
                    <div className="max-h-80 space-y-2 overflow-y-auto pe-1">
                      {!inspectorUser.playlists?.length ? (
                        <p className="py-6 text-center text-xs text-slate-500">پلی‌لیستی ساخته نشده</p>
                      ) : (
                        inspectorUser.playlists.map((pl, idx) => {
                          const tracks = Array.isArray(pl.tracks) ? pl.tracks : [];
                          return (
                            <div
                              key={String(pl.id || idx)}
                              className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.05] bg-white/[0.02] px-3 py-2"
                            >
                              <div className="min-w-0">
                                <p className="truncate text-xs font-semibold text-white">
                                  {String(pl.name || pl.title || 'پلی‌لیست')}
                                </p>
                                <p className="text-[10px] text-slate-500">
                                  {faNum(tracks.length)} قطعه
                                </p>
                              </div>
                              <Music size={14} className="shrink-0 text-slate-500" />
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl border border-white/[0.06] bg-black/20 p-4">
                    <h4 className="mb-3 flex items-center gap-2 text-xs font-bold text-slate-200">
                      <Heart size={14} className="text-rose-400" />
                      علاقه‌مندی‌ها ({faNum(inspectorUser.favorites?.length || 0)})
                    </h4>
                    <div className="max-h-80 space-y-1.5 overflow-y-auto pe-1">
                      {!inspectorUser.favorites?.length ? (
                        <p className="py-6 text-center text-xs text-slate-500">قطعه لایک‌شده‌ای نیست</p>
                      ) : (
                        inspectorUser.favorites.map((fav, idx) => (
                          <div
                            key={idx}
                            className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.04] bg-white/[0.02] px-3 py-2 text-xs"
                          >
                            <span className="truncate font-medium text-white">
                              {String(fav.title || fav.name || fav.path || 'قطعه')}
                            </span>
                            <span className="shrink-0 text-[10px] text-slate-400">
                              {String(fav.artist || '')}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-white/[0.06] bg-black/20 p-4">
                  <h4 className="mb-3 text-xs font-bold text-slate-200">آخرین قطعات پخش‌شده</h4>
                  {!inspectorUser.recentlyPlayed?.length ? (
                    <p className="py-8 text-center text-xs text-slate-500">پخش اخیری ثبت نشده است</p>
                  ) : (
                    <div className="space-y-1.5">
                      {inspectorUser.recentlyPlayed.map((rp, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.04] bg-white/[0.02] px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-medium text-white">
                              {String(rp.title || rp.name || rp.songName || rp.path || 'قطعه')}
                            </p>
                            <p className="truncate text-[10px] text-slate-500">
                              {String(rp.artist || '—')}
                            </p>
                          </div>
                          {rp.playedAt ? (
                            <span className="shrink-0 text-[10px] tabular-nums text-slate-500">
                              {formatRelativeTime(Number(rp.playedAt))}
                            </span>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* Guest Behavior Inspector Modal (from All Users tab) */}
      {selectedGuest ? (
        <div
          className="fixed inset-0 z-[245] flex items-center justify-center bg-black/80 p-3 sm:p-6 backdrop-blur-sm"
          dir="rtl"
          onClick={() => setSelectedGuest(null)}
        >
          <div
            className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-indigo-400/25 bg-[var(--adm-bg-canvas)] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] bg-indigo-500/[0.08] px-5 py-4">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-indigo-200">پروفایل رفتاری کاربر مهمان</p>
                <p className="mt-0.5 truncate font-mono text-sm font-bold text-white kh-ltr">{selectedGuest.id}</p>
                <p className="mt-1 text-[11px] text-slate-300 kh-num">
                  اولین بازدید: {formatRelativeTime(selectedGuest.firstSeenAt)} · آخرین حضور:{' '}
                  {formatRelativeTime(selectedGuest.lastSeenAt)}
                  {selectedGuest.linkedUsername ? ` · تبدیل‌شده به @${selectedGuest.linkedUsername}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedGuest(null)}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
              >
                <X size={16} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 custom-scrollbar">
              {selectedGuestLoading ? (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
                  <RefreshCw size={15} className="animate-spin" />
                  در حال بارگذاری پیشنهادها…
                </div>
              ) : (
                <BehaviorMetricsCards behavior={selectedGuest} recommendations={selectedGuestRecs} />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};
