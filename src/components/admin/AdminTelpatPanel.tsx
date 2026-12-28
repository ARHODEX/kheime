import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  CalendarClock,
  Crown,
  Lock,
  MessageSquare,
  Play,
  Power,
  Radio,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Unlock,
  UserCheck,
  UserMinus,
  Users,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { OCCASION_DEFS } from '../../shared/occasions';
import {
  clearTelpatQueue,
  closeSpotifyJamRoom,
  createTelpatCeremony,
  deleteTelpatCeremony,
  fetchSpotifyJamAudit,
  fetchSpotifyJamRooms,
  fetchTelpatAccessState,
  fetchTelpatCeremonies,
  fetchTelpatMetrics,
  fetchTelpatPolicy,
  fetchTelpatRoomDetail,
  kickTelpatMember,
  launchTelpatCeremony,
  notifySpotifyJamRoom,
  searchTelpatUsers,
  setSpotifyJamClosing,
  setTelpatRoomLocked,
  transferTelpatHost,
  updateTelpatCapacity,
  updateTelpatDiscovery,
  updateTelpatPolicy,
  updateTelpatUserAccess,
  type TelpatAccessAuditEntry,
  type TelpatAccessMode,
  type TelpatAdminRoomSummary,
  type TelpatPolicyConfig,
  type TelpatRealMetrics,
  type TelpatRoomDetail,
  type TelpatScheduledCeremonyDto,
  type TelpatShutdownPolicy,
  type TelpatUserSearchRow,
} from '../../lib/adminTelpatJamApi';
import {
  AdminButton,
  AdminEmptyState,
  AdminLoadingState,
  AdminModal,
  AdminPageHeader,
  AdminSection,
  AdminStatStrip,
  adminInputClass,
  adminSelectClass,
} from './ui/AdminPrimitives';

type SubTab = 'overview' | 'rooms' | 'ceremonies' | 'access' | 'config' | 'audit';

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  active: { label: 'فعال', cls: 'text-emerald-300 bg-emerald-500/12 border-emerald-500/30' },
  waiting: { label: 'در انتظار', cls: 'text-sky-300 bg-sky-500/12 border-sky-500/30' },
  idle: { label: 'بدون فعالیت', cls: 'text-amber-300 bg-amber-500/12 border-amber-500/30' },
  empty: { label: 'خالی', cls: 'text-zinc-300 bg-white/[0.06] border-[var(--kh-border-default)]' },
  locked: { label: 'قفل‌شده', cls: 'text-violet-300 bg-violet-500/12 border-violet-500/30' },
  closing: { label: 'در حال بسته‌شدن', cls: 'text-red-300 bg-red-500/12 border-red-500/30' },
};

function fmtDate(ts: number | null | undefined): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString('fa-IR');
  } catch {
    return '—';
  }
}

export function AdminTelpatPanel({ isOwner = false }: { isOwner?: boolean }) {
  const [subTab, setSubTab] = useState<SubTab>('overview');
  const [loading, setLoading] = useState(true);
  const [rooms, setRooms] = useState<(TelpatAdminRoomSummary & { effectiveStatus?: string; locked?: boolean })[]>([]);
  const [metrics, setMetrics] = useState<TelpatRealMetrics | null>(null);
  const [policyDraft, setPolicyDraft] = useState<TelpatPolicyConfig | null>(null);
  const [discoveryEnabled, setDiscoveryEnabled] = useState(true);
  const [maxRoomsDraft, setMaxRoomsDraft] = useState(10);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, any>>>([]);
  const [accessAudit, setAccessAudit] = useState<TelpatAccessAuditEntry[]>([]);

  // Live Rooms filter/search/sort
  const [roomSearch, setRoomSearch] = useState('');
  const [roomStatusFilter, setRoomStatusFilter] = useState<string>('all');
  const [roomSort, setRoomSort] = useState<'members' | 'recent'>('recent');

  // Room Detail Modal
  const [detailRoom, setDetailRoom] = useState<TelpatRoomDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [notifyText, setNotifyText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  // User Access Management
  const [userQuery, setUserQuery] = useState('');
  const [userResults, setUserResults] = useState<TelpatUserSearchRow[]>([]);
  const [accessReason, setAccessReason] = useState('');
  const [manualUsername, setManualUsername] = useState('');

  // Scheduled Ceremonies
  const [ceremonies, setCeremonies] = useState<TelpatScheduledCeremonyDto[]>([]);
  const [ceremonyTitle, setCeremonyTitle] = useState('');
  const [ceremonyHost, setCeremonyHost] = useState('');
  const [ceremonyOccasion, setCeremonyOccasion] = useState('monajat');
  const [ceremonyDateTime, setCeremonyDateTime] = useState('');
  const [ceremonyDesc, setCeremonyDesc] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [roomsRes, metricsRes, policyRes, auditRes, accessRes, ceremoniesRes] = await Promise.all([
        fetchSpotifyJamRooms(),
        fetchTelpatMetrics(),
        fetchTelpatPolicy(),
        fetchSpotifyJamAudit(120),
        fetchTelpatAccessState(),
        fetchTelpatCeremonies().catch(() => ({ ceremonies: [] as TelpatScheduledCeremonyDto[] })),
      ]);
      setRooms(roomsRes.rooms);
      setMetrics(metricsRes);
      setPolicyDraft(policyRes.policy);
      setDiscoveryEnabled(policyRes.publicTelpatDiscoveryEnabled);
      setMaxRoomsDraft(policyRes.telpatMaxOpenRooms);
      setAuditLogs(auditRes.auditLogs || []);
      setAccessAudit(accessRes.accessAudit || []);
      setCeremonies(ceremoniesRes.ceremonies || []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت اطلاعات محفل ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
    const timer = setInterval(() => {
      void loadAll();
    }, 15_000);
    return () => clearInterval(timer);
  }, [loadAll]);

  const filteredRooms = useMemo(() => {
    const q = roomSearch.trim().toLowerCase();
    return rooms
      .filter((r) => {
        if (roomStatusFilter !== 'all') {
          const eff = r.effectiveStatus || r.status;
          if (eff !== roomStatusFilter) return false;
        }
        if (!q) return true;
        return (
          r.id.toLowerCase().includes(q) ||
          (r.leader || '').toLowerCase().includes(q) ||
          (r.leaderUserId || '').toLowerCase().includes(q) ||
          (r.currentTrack || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) =>
        roomSort === 'members'
          ? (b.participantCount || 0) - (a.participantCount || 0)
          : (b.lastActiveAt || 0) - (a.lastActiveAt || 0),
      );
  }, [rooms, roomSearch, roomSort, roomStatusFilter]);

  const openRoomDetail = async (roomId: string) => {
    setDetailOpen(true);
    setDetailRoom(null);
    setNotifyText('');
    try {
      const res = await fetchTelpatRoomDetail(roomId);
      setDetailRoom(res.room);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت جزئیات اتاق ناموفق بود.');
      setDetailOpen(false);
    }
  };

  const refreshDetail = async (roomId: string) => {
    try {
      const res = await fetchTelpatRoomDetail(roomId);
      setDetailRoom(res.room);
    } catch {
      setDetailOpen(false);
    }
    await loadAll();
  };

  const handleSavePolicy = async (patch?: Partial<TelpatPolicyConfig>) => {
    if (!policyDraft || !isOwner) return;
    setBusy('policy');
    try {
      const payload = patch || policyDraft;
      const res = await updateTelpatPolicy(payload);
      setPolicyDraft(res.policy);
      toast.success(
        res.affectedRooms > 0
          ? `سیاست ذخیره شد (${res.affectedRooms} اتاق تحت تأثیر قرار گرفت).`
          : 'سیاست‌های محفل ذخیره و اعمال شد.',
      );
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ذخیره سیاست ناموفق بود.');
    } finally {
      setBusy(null);
    }
  };

  const handleCapacitySave = async () => {
    if (!isOwner) return;
    setBusy('capacity');
    try {
      await updateTelpatCapacity(maxRoomsDraft);
      toast.success('ظرفیت حداکثر اتاق‌ها به‌روزرسانی شد.');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ذخیره ظرفیت ناموفق بود.');
    } finally {
      setBusy(null);
    }
  };

  const handleDiscoveryToggle = async () => {
    if (!isOwner) return;
    setBusy('discovery');
    try {
      const res = await updateTelpatDiscovery(!discoveryEnabled);
      setDiscoveryEnabled(res.publicTelpatDiscoveryEnabled);
      toast.success(res.publicTelpatDiscoveryEnabled ? 'نمایش اتاق‌های عمومی فعال شد.' : 'نمایش اتاق‌های عمومی مخفی شد.');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'تغییر وضعیت ناموفق بود.');
    } finally {
      setBusy(null);
    }
  };

  const handleUserSearch = async () => {
    if (!userQuery.trim()) return;
    setBusy('search');
    try {
      const res = await searchTelpatUsers(userQuery.trim());
      setUserResults(res.users);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'جستجو ناموفق بود.');
    } finally {
      setBusy(null);
    }
  };

  const handleAccessAction = async (
    username: string,
    action: 'allow' | 'deny' | 'remove_allow' | 'remove_deny' | 'clear_expiry',
  ) => {
    if (!isOwner) return;
    setBusy(`acc:${username}`);
    try {
      const res = await updateTelpatUserAccess({
        username,
        action,
        reason: accessReason.trim() || undefined,
      });
      setAccessAudit(res.accessAudit);
      toast.success(`دسترسی «${username}» به‌روزرسانی شد.`);
      if (userQuery.trim()) await handleUserSearch();
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'تغییر دسترسی ناموفق بود.');
    } finally {
      setBusy(null);
    }
  };

  if (loading) return <AdminLoadingState label="در حال بارگذاری مرکز کنترل محفل…" />;

  const navItems: Array<{ id: SubTab; label: string }> = [
    { id: 'overview', label: 'نمای کلی' },
    { id: 'rooms', label: `اتاق‌های زنده (${rooms.length})` },
    { id: 'ceremonies', label: `مراسم‌های عمومی (${ceremonies.length})` },
    { id: 'access', label: 'دسترسی کاربران' },
    { id: 'config', label: 'تنظیمات و سیاست‌ها' },
    { id: 'audit', label: 'گزارش ممیزی' },
  ];

  const isGlobalOff = policyDraft ? !policyDraft.enabled || policyDraft.accessMode === 'disabled' : false;

  return (
    <div className="max-w-[1440px] mx-auto space-y-5">
      <AdminPageHeader
        title="مرکز کنترل محفل"
        description="پایش لحظه‌ای اتاق‌ها، کنترل سراسری سرویس، مدیریت دسترسی کاربران و سیاست‌های امنیتی سمت سرور."
        actions={
          <AdminButton size="sm" onClick={() => void loadAll()}>
            <RefreshCw size={14} />
            بروزرسانی
          </AdminButton>
        }
      />

      {isGlobalOff || policyDraft?.maintenanceMode ? (
        <div className="rounded-[var(--kh-radius-md)] border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200 flex items-center gap-2.5">
          <ShieldAlert size={16} className="shrink-0" />
          <span>
            {isGlobalOff
              ? 'سرویس محفل در سطح سرور غیرفعال است. کاربران جدید امکان ساخت یا ورود به اتاق ندارند.'
              : 'حالت نگهداری محفل فعال است. عملیات‌های ایجاد و تغییر توسط سرور متوقف شده‌اند.'}
          </span>
        </div>
      ) : null}

      <div className="flex items-center gap-1 border-b border-[var(--kh-border-subtle)] overflow-x-auto">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSubTab(item.id)}
            className={`relative px-3 py-2.5 text-[12.5px] whitespace-nowrap transition-colors cursor-pointer ${
              subTab === item.id
                ? 'text-[var(--kh-text-primary)] font-semibold'
                : 'text-[var(--kh-text-muted)] hover:text-[var(--kh-text-secondary)]'
            }`}
          >
            {item.label}
            {subTab === item.id ? (
              <span className="absolute bottom-0 right-2 left-2 h-[2px] rounded-full bg-[var(--kh-accent)]" />
            ) : null}
          </button>
        ))}
      </div>

      {subTab === 'overview' && metrics && policyDraft ? (
        <div className="space-y-5">
          <AdminStatStrip
            cols={4}
            items={[
              {
                label: 'اتاق‌های فعال',
                value: metrics.totalActive.toLocaleString('fa-IR'),
                hint: `از ظرفیت ${metrics.maxRooms.toLocaleString('fa-IR')}`,
                tone: 'accent',
              },
              {
                label: 'کاربران متصل',
                value: metrics.activeUsers.toLocaleString('fa-IR'),
                hint: 'اتصال زنده یا reconnect',
              },
              {
                label: 'اتاق‌های ساخته‌شده امروز',
                value: metrics.roomsCreatedToday.toLocaleString('fa-IR'),
                hint: 'شمارنده واقعی سرور',
              },
              {
                label: 'حافظه ذخیره‌سازی',
                value: metrics.storageMode === 'redis' ? 'Redis' : 'Memory',
                tone: metrics.storeHealth?.degraded ? 'warning' : 'default',
                hint: metrics.storeHealth?.degraded ? 'حالت fallback فعال' : 'پایدار',
              },
            ]}
          />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <AdminSection
              title="کلید سراسری سرویس محفل"
              description="تغییرات بلافاصله در REST و Socket.IO سمت سرور اعمال می‌شوند."
            >
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between gap-3 rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface-2)] p-3">
                  <div>
                    <p className="font-bold text-[var(--kh-text-primary)]">وضعیت کلی سرویس</p>
                    <p className="text-[11px] text-[var(--kh-text-muted)]">
                      {policyDraft.enabled ? 'محفل فعال و در دسترس است' : 'محفل کاملاً خاموش است'}
                    </p>
                  </div>
                  {isOwner ? (
                    <AdminButton
                      size="sm"
                      variant={policyDraft.enabled ? 'danger' : 'primary'}
                      onClick={() => void handleSavePolicy({ enabled: !policyDraft.enabled })}
                      disabled={busy === 'policy'}
                    >
                      <Power size={13} />
                      {policyDraft.enabled ? 'خاموش‌کردن' : 'فعال‌سازی'}
                    </AdminButton>
                  ) : (
                    <span className="text-[11px] text-[var(--kh-text-muted)]">فقط مالک کل</span>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={!isOwner || busy === 'policy'}
                    onClick={() => void handleSavePolicy({ allowCreate: !policyDraft.allowCreate })}
                    className={`rounded-[var(--kh-radius-md)] border p-3 text-right transition-colors cursor-pointer disabled:opacity-50 ${
                      policyDraft.allowCreate
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                        : 'border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface-2)] text-[var(--kh-text-muted)]'
                    }`}
                  >
                    <p className="font-semibold">ساخت اتاق جدید</p>
                    <p className="text-[11px] mt-0.5">{policyDraft.allowCreate ? 'مجاز' : 'متوقف'}</p>
                  </button>
                  <button
                    type="button"
                    disabled={!isOwner || busy === 'policy'}
                    onClick={() => void handleSavePolicy({ allowJoin: !policyDraft.allowJoin })}
                    className={`rounded-[var(--kh-radius-md)] border p-3 text-right transition-colors cursor-pointer disabled:opacity-50 ${
                      policyDraft.allowJoin
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                        : 'border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface-2)] text-[var(--kh-text-muted)]'
                    }`}
                  >
                    <p className="font-semibold">ورود به اتاق‌ها</p>
                    <p className="text-[11px] mt-0.5">{policyDraft.allowJoin ? 'مجاز' : 'متوقف'}</p>
                  </button>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface-2)] p-3">
                  <div>
                    <p className="font-semibold text-[var(--kh-text-primary)]">نمایش اتاق‌های عمومی</p>
                    <p className="text-[11px] text-[var(--kh-text-muted)]">
                      {discoveryEnabled ? 'اتاق‌های عمومی در فهرست نمایش داده می‌شوند' : 'فهرست اتاق‌های عمومی مخفی است'}
                    </p>
                  </div>
                  <AdminButton size="sm" onClick={() => void handleDiscoveryToggle()} disabled={!isOwner || busy === 'discovery'}>
                    {discoveryEnabled ? 'مخفی‌سازی' : 'نمایش'}
                  </AdminButton>
                </div>
              </div>
            </AdminSection>

            <AdminSection title="تفکیک وضعیت اتاق‌ها" description="طبقه‌بندی واقعی از وضعیت لحظه‌ای سرور">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                {Object.entries(STATUS_BADGE).map(([key, meta]) => (
                  <div
                    key={key}
                    className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface-2)] p-3"
                  >
                    <p className="text-[11px] text-[var(--kh-text-muted)]">{meta.label}</p>
                    <p className="mt-1 text-xl font-bold kh-num text-[var(--kh-text-primary)]">
                      {(metrics.byStatus[key] || 0).toLocaleString('fa-IR')}
                    </p>
                  </div>
                ))}
              </div>
            </AdminSection>
          </div>
        </div>
      ) : null}

      {subTab === 'rooms' ? (
        <AdminSection
          title="اتاق‌های زنده محفل"
          description="جستجو، فیلتر و مدیریت کامل اتاق‌ها، اعضا و صف پخش"
          noPadding
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={roomSearch}
                onChange={(e) => setRoomSearch(e.target.value)}
                placeholder="جستجوی کد، میزبان یا قطعه…"
                className={`${adminInputClass} !min-h-[34px] !py-1 w-48 text-xs`}
              />
              <select
                value={roomStatusFilter}
                onChange={(e) => setRoomStatusFilter(e.target.value)}
                className={`${adminSelectClass} !min-h-[34px] !py-1 text-xs`}
              >
                <option value="all">همه وضعیت‌ها</option>
                <option value="active">فعال</option>
                <option value="waiting">در انتظار</option>
                <option value="idle">بدون فعالیت</option>
                <option value="empty">خالی</option>
                <option value="locked">قفل‌شده</option>
                <option value="closing">در حال بسته‌شدن</option>
              </select>
              <select
                value={roomSort}
                onChange={(e) => setRoomSort(e.target.value as 'members' | 'recent')}
                className={`${adminSelectClass} !min-h-[34px] !py-1 text-xs`}
              >
                <option value="recent">جدیدترین فعالیت</option>
                <option value="members">بیشترین عضو</option>
              </select>
            </div>
          }
        >
          {filteredRooms.length === 0 ? (
            <AdminEmptyState
              icon={<Radio size={34} />}
              title="اتاقی با این مشخصات فعال نیست"
              description="هنگامی که شنوندگان اتاق هم‌شنوی ایجاد کنند، در این بخش به‌صورت زنده نمایش داده می‌شوند."
            />
          ) : (
            <div className="divide-y divide-[var(--kh-border-subtle)]">
              {filteredRooms.map((room) => {
                const eff = room.effectiveStatus || room.status;
                const badge = STATUS_BADGE[eff] || STATUS_BADGE.active;
                return (
                  <div
                    key={room.id}
                    className="px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-xs text-[var(--kh-text-primary)] kh-ltr">{room.id}</span>
                        <span className={`px-2 py-0.5 text-[11px] font-semibold rounded-[var(--kh-radius-sm)] border ${badge.cls}`}>
                          {badge.label}
                        </span>
                        <span className="text-[11px] text-[var(--kh-text-muted)]">
                          {room.isPublic ? 'عمومی' : 'خصوصی'}
                        </span>
                        {room.locked ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-violet-300">
                            <Lock size={11} /> قفل
                          </span>
                        ) : null}
                      </div>
                      <p className="text-[11px] text-[var(--kh-text-secondary)]">
                        میزبان: {room.leader} ({room.leaderUserId}) · اعضا: {room.participantCount.toLocaleString('fa-IR')} · صف: {(room.queueLength || 0).toLocaleString('fa-IR')}
                        {room.currentTrack ? ` · در حال پخش: ${room.currentTrack}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <AdminButton size="sm" onClick={() => void openRoomDetail(room.id)}>
                        جزئیات و مدیریت
                      </AdminButton>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </AdminSection>
      ) : null}

      {subTab === 'ceremonies' ? (
        <div className="space-y-4">
          <AdminSection
            title="زمان‌بندی مراسم عمومی محفل"
            description="مراسم‌های زمان‌بندی‌شده در لابی محفل و صفحه اصلی با شمارش معکوس نمایش داده می‌شوند و با یک کلیک یا در زمان مقرر شروع می‌شوند."
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <label className="space-y-1.5">
                <span className="text-[var(--kh-text-secondary)] font-medium">عنوان مراسم</span>
                <input
                  type="text"
                  value={ceremonyTitle}
                  onChange={(e) => setCeremonyTitle(e.target.value)}
                  placeholder="مثلاً: مناجات شب جمعه هیئت"
                  className={adminInputClass}
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-[var(--kh-text-secondary)] font-medium">نام مداح یا میزبان</span>
                <input
                  type="text"
                  value={ceremonyHost}
                  onChange={(e) => setCeremonyHost(e.target.value)}
                  placeholder="مثلاً: حاج میثم مطیعی"
                  className={adminInputClass}
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-[var(--kh-text-secondary)] font-medium">مناسبت</span>
                <select
                  value={ceremonyOccasion}
                  onChange={(e) => setCeremonyOccasion(e.target.value)}
                  className={`${adminSelectClass} w-full`}
                >
                  {OCCASION_DEFS.filter((o) => o.id !== 'all').map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                  <option value="general">عمومی هیئت</option>
                </select>
              </label>
              <label className="space-y-1.5">
                <span className="text-[var(--kh-text-secondary)] font-medium">زمان شروع</span>
                <input
                  type="datetime-local"
                  value={ceremonyDateTime}
                  onChange={(e) => setCeremonyDateTime(e.target.value)}
                  className={`${adminInputClass} kh-ltr`}
                />
              </label>
              <label className="space-y-1.5 sm:col-span-2 lg:col-span-3">
                <span className="text-[var(--kh-text-secondary)] font-medium">توضیح کوتاه (اختیاری)</span>
                <input
                  type="text"
                  value={ceremonyDesc}
                  onChange={(e) => setCeremonyDesc(e.target.value)}
                  placeholder="مثال: پخش هم‌زمان دعای کمیل و روضه شب جمعه"
                  className={adminInputClass}
                />
              </label>
              <div className="flex items-end">
                <AdminButton
                  variant="primary"
                  disabled={busy === 'ceremony:create' || !ceremonyTitle.trim() || !ceremonyHost.trim() || !ceremonyDateTime}
                  onClick={async () => {
                    const ts = new Date(ceremonyDateTime).getTime();
                    if (!Number.isFinite(ts) || ts <= 0) {
                      toast.error('زمان شروع معتبر وارد کنید.');
                      return;
                    }
                    setBusy('ceremony:create');
                    try {
                      await createTelpatCeremony({
                        title: ceremonyTitle.trim(),
                        hostDisplayName: ceremonyHost.trim(),
                        occasion: ceremonyOccasion,
                        scheduledAt: ts,
                        description: ceremonyDesc.trim() || undefined,
                      });
                      setCeremonyTitle('');
                      setCeremonyHost('');
                      setCeremonyDesc('');
                      setCeremonyDateTime('');
                      toast.success('مراسم جدید زمان‌بندی شد.');
                      await loadAll();
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : 'ثبت مراسم ناموفق بود.');
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  <CalendarClock size={14} /> ثبت مراسم
                </AdminButton>
              </div>
            </div>
          </AdminSection>

          <AdminSection title="فهرست مراسم‌های ثبت‌شده" noPadding>
            {ceremonies.length === 0 ? (
              <AdminEmptyState
                icon={<CalendarClock size={32} />}
                title="مراسم زمان‌بندی‌شده‌ای وجود ندارد"
                description="از فرم بالا برای معرفی محفل‌ها و روضه‌های همگانی استفاده کنید."
              />
            ) : (
              <div className="divide-y divide-[var(--kh-border-subtle)]">
                {ceremonies.map((c) => {
                  const occLabel = OCCASION_DEFS.find((o) => o.id === c.occasion)?.label || 'هیئت';
                  return (
                    <div
                      key={c.id}
                      className="px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-sm text-[var(--kh-text-primary)]">{c.title}</span>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                              c.status === 'live'
                                ? 'text-emerald-300 bg-emerald-500/15 border-emerald-500/35'
                                : c.status === 'ended'
                                  ? 'text-zinc-400 bg-white/[0.04] border-[var(--kh-border-subtle)]'
                                  : 'text-teal-300 bg-teal-500/15 border-teal-500/35'
                            }`}
                          >
                            {c.status === 'live' ? 'در حال برگزاری' : c.status === 'ended' ? 'پایان‌یافته' : 'زمان‌بندی‌شده'}
                          </span>
                          <span className="text-[11px] text-[var(--kh-text-muted)]">{occLabel}</span>
                          {c.activeRoomId ? (
                            <span className="font-mono kh-ltr text-[11px] text-[var(--kh-accent)]">{c.activeRoomId}</span>
                          ) : null}
                        </div>
                        <p className="text-[11px] text-[var(--kh-text-secondary)] kh-num">
                          مداح/میزبان: {c.hostDisplayName} · شروع: {fmtDate(c.scheduledAt)}
                          {c.description ? ` · ${c.description}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {c.status !== 'live' ? (
                          <AdminButton
                            size="sm"
                            variant="primary"
                            disabled={busy === `launch:${c.id}`}
                            onClick={async () => {
                              setBusy(`launch:${c.id}`);
                              try {
                                const res = await launchTelpatCeremony(c.id);
                                toast.success(`مراسم با کد ${res.roomId} راه‌اندازی شد.`);
                                await loadAll();
                              } catch (err) {
                                toast.error(err instanceof Error ? err.message : 'شروع مراسم ناموفق بود.');
                              } finally {
                                setBusy(null);
                              }
                            }}
                          >
                            <Play size={12} /> شروع فوری اتاق
                          </AdminButton>
                        ) : null}
                        <AdminButton
                          size="sm"
                          variant="danger"
                          disabled={busy === `del:${c.id}`}
                          onClick={async () => {
                            setBusy(`del:${c.id}`);
                            try {
                              await deleteTelpatCeremony(c.id);
                              toast.success('مراسم حذف شد.');
                              await loadAll();
                            } catch (err) {
                              toast.error(err instanceof Error ? err.message : 'حذف مراسم ناموفق بود.');
                            } finally {
                              setBusy(null);
                            }
                          }}
                        >
                          <Trash2 size={12} /> حذف
                        </AdminButton>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </AdminSection>
        </div>
      ) : null}

      {subTab === 'access' && policyDraft ? (
        <div className="space-y-4">
          <AdminSection
            title="مدل دسترسی کاربران (Rollout)"
            description="ارزیابی fail-closed روی REST و Socket.IO انجام می‌شود."
          >
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    { id: 'everyone', label: 'همه کاربران' },
                    { id: 'allowlist', label: 'فقط کاربران مجاز (Allowlist)' },
                    { id: 'disabled', label: 'غیرفعال برای همه' },
                  ] as Array<{ id: TelpatAccessMode; label: string }>
                ).map((mode) => (
                  <AdminButton
                    key={mode.id}
                    size="sm"
                    variant={policyDraft.accessMode === mode.id ? 'primary' : 'secondary'}
                    disabled={!isOwner || busy === 'policy'}
                    onClick={() => void handleSavePolicy({ accessMode: mode.id })}
                  >
                    {mode.label}
                  </AdminButton>
                ))}
              </div>
              <span className="text-[11px] text-[var(--kh-text-muted)] kh-num">
                مجاز: {policyDraft.allowlist.length.toLocaleString('fa-IR')} · مسدود: {policyDraft.denylist.length.toLocaleString('fa-IR')}
              </span>
            </div>
          </AdminSection>

          <AdminSection title="جستجو و تخصیص دسترسی کاربر" description="اطلاعات حساس کاربران مانند شماره تلفن یا رمز هرگز نمایش داده نمی‌شود.">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-3">
              <div className="flex gap-2 md:col-span-2">
                <input
                  type="search"
                  value={userQuery}
                  onChange={(e) => setUserQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleUserSearch()}
                  placeholder="نام کاربری یا نام نمایشی…"
                  className={adminInputClass}
                />
                <AdminButton onClick={() => void handleUserSearch()} disabled={busy === 'search'}>
                  <Search size={14} />
                  جستجو
                </AdminButton>
              </div>
              <input
                type="text"
                value={accessReason}
                onChange={(e) => setAccessReason(e.target.value)}
                placeholder="علت تغییر (اختیاری)"
                className={adminInputClass}
              />
            </div>

            {isOwner ? (
              <div className="flex flex-wrap items-center gap-2 mb-4 pb-3 border-b border-[var(--kh-border-subtle)] text-xs">
                <input
                  type="text"
                  value={manualUsername}
                  onChange={(e) => setManualUsername(e.target.value)}
                  placeholder="افزودن مستقیم نام کاربری (مثلاً ali)"
                  className={`${adminInputClass} max-w-xs kh-ltr`}
                />
                <AdminButton
                  size="sm"
                  onClick={() => {
                    if (manualUsername.trim()) {
                      void handleAccessAction(manualUsername.trim(), 'allow');
                      setManualUsername('');
                    }
                  }}
                >
                  <UserCheck size={13} /> افزودن به مجازها
                </AdminButton>
                <AdminButton
                  size="sm"
                  variant="danger"
                  onClick={() => {
                    if (manualUsername.trim()) {
                      void handleAccessAction(manualUsername.trim(), 'deny');
                      setManualUsername('');
                    }
                  }}
                >
                  <Ban size={13} /> مسدودسازی
                </AdminButton>
              </div>
            ) : null}

            {userResults.length > 0 ? (
              <div className="divide-y divide-[var(--kh-border-subtle)] rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)]">
                {userResults.map((u) => (
                  <div key={u.username} className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <p className="font-semibold text-[var(--kh-text-primary)]">
                        {u.displayName} <span className="font-mono kh-ltr text-[var(--kh-text-muted)]">@{u.username}</span>
                      </p>
                      <p className={`text-[11px] mt-0.5 ${u.eligible ? 'text-emerald-300' : 'text-amber-300'}`}>
                        {u.eligible ? 'مجاز: ' : 'عدم دسترسی: '}
                        {u.reason}
                      </p>
                    </div>
                    {isOwner ? (
                      <div className="flex flex-wrap gap-1.5">
                        {!u.inAllowlist ? (
                          <AdminButton size="sm" onClick={() => void handleAccessAction(u.username, 'allow')}>
                            مجازکردن
                          </AdminButton>
                        ) : (
                          <AdminButton size="sm" variant="ghost" onClick={() => void handleAccessAction(u.username, 'remove_allow')}>
                            حذف از مجازها
                          </AdminButton>
                        )}
                        {!u.inDenylist ? (
                          <AdminButton size="sm" variant="danger" onClick={() => void handleAccessAction(u.username, 'deny')}>
                            مسدود
                          </AdminButton>
                        ) : (
                          <AdminButton size="sm" onClick={() => void handleAccessAction(u.username, 'remove_deny')}>
                            رفع مسدودیت
                          </AdminButton>
                        )}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-4 text-xs">
              <div className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface-2)] p-3 space-y-2">
                <p className="font-bold text-emerald-300">فهرست مجازها ({policyDraft.allowlist.length})</p>
                {policyDraft.allowlist.length === 0 ? (
                  <p className="text-[11px] text-[var(--kh-text-muted)]">خالی است.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {policyDraft.allowlist.map((u) => (
                      <span key={u} className="inline-flex items-center gap-1 rounded-[var(--kh-radius-sm)] border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono kh-ltr">
                        {u}
                        {isOwner ? (
                          <button type="button" onClick={() => void handleAccessAction(u, 'remove_allow')} className="hover:text-red-300 cursor-pointer">×</button>
                        ) : null}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface-2)] p-3 space-y-2">
                <p className="font-bold text-red-300">فهرست مسدودها ({policyDraft.denylist.length})</p>
                {policyDraft.denylist.length === 0 ? (
                  <p className="text-[11px] text-[var(--kh-text-muted)]">خالی است.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {policyDraft.denylist.map((u) => (
                      <span key={u} className="inline-flex items-center gap-1 rounded-[var(--kh-radius-sm)] border border-red-500/30 bg-red-500/10 px-2 py-0.5 font-mono kh-ltr">
                        {u}
                        {isOwner ? (
                          <button type="button" onClick={() => void handleAccessAction(u, 'remove_deny')} className="hover:text-emerald-300 cursor-pointer">×</button>
                        ) : null}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </AdminSection>

          <AdminSection title="تاریخچه تغییرات دسترسی" noPadding>
            {accessAudit.length === 0 ? (
              <AdminEmptyState icon={<Users size={28} />} title="تغییری ثبت نشده است" />
            ) : (
              <div className="divide-y divide-[var(--kh-border-subtle)] text-xs">
                {accessAudit.slice(0, 30).map((entry) => (
                  <div key={entry.id} className="px-4 py-2.5 flex flex-wrap justify-between gap-2">
                    <span>
                      <strong className="font-mono kh-ltr">{entry.action}</strong> — <span className="font-mono kh-ltr">{entry.target}</span> توسط {entry.actor}
                      {entry.reason ? ` (${entry.reason})` : ''}
                    </span>
                    <span className="text-[11px] text-[var(--kh-text-muted)] kh-num">{fmtDate(entry.at)}</span>
                  </div>
                ))}
              </div>
            )}
          </AdminSection>
        </div>
      ) : null}

      {subTab === 'config' && policyDraft ? (
        <AdminSection title="پیکربندی و سیاست‌های عملیاتی محفل" description="تمام محدودیت‌ها در سرور اعتبارسنجی و ذخیره می‌شوند.">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            <label className="space-y-1.5">
              <span className="text-[var(--kh-text-secondary)] font-medium">حداکثر اتاق‌های باز همزمان</span>
              <div className="flex gap-2">
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={maxRoomsDraft}
                  onChange={(e) => setMaxRoomsDraft(Number(e.target.value))}
                  disabled={!isOwner}
                  className={adminInputClass}
                />
                <AdminButton size="sm" onClick={() => void handleCapacitySave()} disabled={!isOwner || busy === 'capacity'}>
                  ذخیره
                </AdminButton>
              </div>
            </label>

            <label className="space-y-1.5">
              <span className="text-[var(--kh-text-secondary)] font-medium">سیاست هنگام غیرفعال‌سازی</span>
              <select
                value={policyDraft.shutdownPolicy}
                onChange={(e) => setPolicyDraft({ ...policyDraft, shutdownPolicy: e.target.value as TelpatShutdownPolicy })}
                disabled={!isOwner}
                className={`${adminSelectClass} w-full`}
              >
                <option value="graceful">مهربانانه (۶۰ ثانیه مهلت)</option>
                <option value="immediate">فوری (بستن آنی اتاق‌ها)</option>
                <option value="readonly">فقط‌خواندنی (اطلاع‌رسانی بدون بستن)</option>
              </select>
            </label>

            <label className="space-y-1.5">
              <span className="text-[var(--kh-text-secondary)] font-medium">حداکثر اعضای هر اتاق</span>
              <input
                type="number"
                min={2}
                max={500}
                value={policyDraft.maxRoomParticipants}
                onChange={(e) => setPolicyDraft({ ...policyDraft, maxRoomParticipants: Number(e.target.value) })}
                disabled={!isOwner}
                className={adminInputClass}
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-[var(--kh-text-secondary)] font-medium">حداکثر طول صف پخش</span>
              <input
                type="number"
                min={5}
                max={500}
                value={policyDraft.maxQueueSize}
                onChange={(e) => setPolicyDraft({ ...policyDraft, maxQueueSize: Number(e.target.value) })}
                disabled={!isOwner}
                className={adminInputClass}
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-[var(--kh-text-secondary)] font-medium">مدت انقضای اتاق (دقیقه)</span>
              <input
                type="number"
                min={10}
                max={4320}
                value={policyDraft.roomTtlMinutes}
                onChange={(e) => setPolicyDraft({ ...policyDraft, roomTtlMinutes: Number(e.target.value) })}
                disabled={!isOwner}
                className={adminInputClass}
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-[var(--kh-text-secondary)] font-medium">حداکثر طول پیام چت</span>
              <input
                type="number"
                min={100}
                max={2000}
                value={policyDraft.chatMaxLength}
                onChange={(e) => setPolicyDraft({ ...policyDraft, chatMaxLength: Number(e.target.value) })}
                disabled={!isOwner}
                className={adminInputClass}
              />
            </label>

            <label className="space-y-1.5 sm:col-span-2 lg:col-span-3">
              <span className="text-[var(--kh-text-secondary)] font-medium">پیام عدم دسترس‌پذیری برای شنوندگان</span>
              <input
                type="text"
                value={policyDraft.unavailableMessage}
                onChange={(e) => setPolicyDraft({ ...policyDraft, unavailableMessage: e.target.value })}
                disabled={!isOwner}
                className={adminInputClass}
                maxLength={300}
              />
            </label>

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={policyDraft.maintenanceMode}
                onChange={(e) => setPolicyDraft({ ...policyDraft, maintenanceMode: e.target.checked })}
                disabled={!isOwner}
                className="accent-[var(--kh-accent)]"
              />
              <span>حالت نگهداری (Maintenance Mode)</span>
            </label>

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={policyDraft.chatEnabled}
                onChange={(e) => setPolicyDraft({ ...policyDraft, chatEnabled: e.target.checked })}
                disabled={!isOwner}
                className="accent-[var(--kh-accent)]"
              />
              <span>فعال‌بودن چت داخل اتاق‌ها</span>
            </label>

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={policyDraft.defaultIsPublic}
                onChange={(e) => setPolicyDraft({ ...policyDraft, defaultIsPublic: e.target.checked })}
                disabled={!isOwner}
                className="accent-[var(--kh-accent)]"
              />
              <span>عمومی بودن پیش‌فرض اتاق جدید</span>
            </label>
          </div>

          {isOwner ? (
            <div className="mt-5 flex justify-end">
              <AdminButton variant="primary" onClick={() => void handleSavePolicy()} disabled={busy === 'policy'}>
                ذخیره کامل سیاست‌ها
              </AdminButton>
            </div>
          ) : null}
        </AdminSection>
      ) : null}

      {subTab === 'audit' ? (
        <AdminSection title="گزارش ممیزی محفل" noPadding>
          {auditLogs.length === 0 ? (
            <AdminEmptyState icon={<MessageSquare size={28} />} title="رویدادی ثبت نشده است" />
          ) : (
            <div className="divide-y divide-[var(--kh-border-subtle)] text-xs">
              {auditLogs.map((entry, idx) => (
                <div key={String(entry.id || idx)} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <span className="font-mono font-semibold kh-ltr text-[var(--kh-text-primary)]">{String(entry.action || 'event')}</span>
                    <p className="text-[11px] text-[var(--kh-text-muted)] kh-ltr text-right break-all">
                      {JSON.stringify(entry.metadata || {})}
                    </p>
                  </div>
                  <span className="text-[11px] text-[var(--kh-text-muted)] kh-num shrink-0">{fmtDate(entry.createdAt)}</span>
                </div>
              ))}
            </div>
          )}
        </AdminSection>
      ) : null}

      {/* Room Detail & Moderation Modal */}
      <AdminModal
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        title={detailRoom ? `اتاق ${detailRoom.id}` : 'جزئیات اتاق'}
        subtitle={detailRoom ? `میزبان: ${detailRoom.leader} (@${detailRoom.leaderUserId})` : ''}
        maxWidth="max-w-2xl"
        footer={
          <AdminButton variant="ghost" onClick={() => setDetailOpen(false)}>
            بستن
          </AdminButton>
        }
      >
        {!detailRoom ? (
          <AdminLoadingState label="در حال بارگذاری جزئیات اتاق…" />
        ) : (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap gap-2">
              {isOwner ? (
                <AdminButton
                  size="sm"
                  onClick={async () => {
                    await setTelpatRoomLocked(detailRoom.id, !detailRoom.locked);
                    toast.success(detailRoom.locked ? 'قفل اتاق باز شد.' : 'اتاق قفل شد.');
                    await refreshDetail(detailRoom.id);
                  }}
                >
                  {detailRoom.locked ? <Unlock size={13} /> : <Lock size={13} />}
                  {detailRoom.locked ? 'باز کردن قفل' : 'قفل اتاق'}
                </AdminButton>
              ) : null}
              {isOwner ? (
                <AdminButton
                  size="sm"
                  onClick={async () => {
                    await clearTelpatQueue(detailRoom.id);
                    toast.success('صف پخش پاک‌سازی شد.');
                    await refreshDetail(detailRoom.id);
                  }}
                >
                  <Trash2 size={13} /> پاک‌سازی صف
                </AdminButton>
              ) : null}
              <AdminButton
                size="sm"
                onClick={async () => {
                  await setSpotifyJamClosing(detailRoom.id, { closingInSeconds: 60, reason: 'اتاق توسط مدیر در حال بسته شدن است.' });
                  toast.success('شمارش معکوس ۶۰ ثانیه‌ای فعال شد.');
                  await refreshDetail(detailRoom.id);
                }}
              >
                بستن زمان‌دار (۶۰s)
              </AdminButton>
              <AdminButton
                size="sm"
                variant="danger"
                onClick={async () => {
                  await closeSpotifyJamRoom(detailRoom.id, 'اتاق توسط مدیر بسته شد.');
                  toast.success('اتاق بسته شد.');
                  setDetailOpen(false);
                  await loadAll();
                }}
              >
                <XCircle size={13} /> بستن فوری
              </AdminButton>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={notifyText}
                onChange={(e) => setNotifyText(e.target.value)}
                placeholder="ارسال پیام مدیریتی به اعضای اتاق…"
                className={adminInputClass}
              />
              <AdminButton
                size="sm"
                onClick={async () => {
                  if (!notifyText.trim()) return;
                  await notifySpotifyJamRoom(detailRoom.id, notifyText.trim());
                  toast.success('پیام ارسال شد.');
                  setNotifyText('');
                  await refreshDetail(detailRoom.id);
                }}
              >
                ارسال
              </AdminButton>
            </div>

            <div className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface-2)] p-3 space-y-2">
              <p className="font-bold text-[var(--kh-text-primary)]">اعضای اتاق ({detailRoom.members?.length || 0})</p>
              {(detailRoom.members || []).map((m) => (
                <div key={m.username} className="flex items-center justify-between gap-2 py-1 border-b border-[var(--kh-border-subtle)] last:border-b-0">
                  <span>
                    {m.displayName} <span className="font-mono kh-ltr text-[var(--kh-text-muted)]">@{m.username}</span>
                    {m.username === detailRoom.leaderUserId ? (
                      <span className="mr-1.5 text-[10.5px] font-bold text-amber-300">میزبان</span>
                    ) : null}
                  </span>
                  {isOwner ? (
                    <div className="flex items-center gap-1.5">
                      {m.username !== detailRoom.leaderUserId ? (
                        <AdminButton
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            await transferTelpatHost(detailRoom.id, m.username);
                            toast.success('میزبانی منتقل شد.');
                            await refreshDetail(detailRoom.id);
                          }}
                        >
                          <Crown size={12} /> میزبان
                        </AdminButton>
                      ) : null}
                      <AdminButton
                        size="sm"
                        variant="danger"
                        onClick={async () => {
                          await kickTelpatMember(detailRoom.id, m.username);
                          toast.success('عضو اخراج شد.');
                          await refreshDetail(detailRoom.id);
                        }}
                      >
                        <UserMinus size={12} /> اخراج
                      </AdminButton>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>

            <div className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface-2)] p-3 space-y-1">
              <p className="font-bold text-[var(--kh-text-primary)]">صف پخش ({detailRoom.queue?.length || 0})</p>
              {detailRoom.queue?.length === 0 ? (
                <p className="text-[11px] text-[var(--kh-text-muted)]">صف خالی است.</p>
              ) : (
                detailRoom.queue.slice(0, 10).map((t, i) => (
                  <p key={i} className="text-[11px] text-[var(--kh-text-secondary)]">
                    {i + 1}. {String(t.title || t.name || 'قطعه')}
                  </p>
                ))
              )}
            </div>
          </div>
        )}
      </AdminModal>
    </div>
  );
}
