import React, { useCallback, useEffect, useState } from 'react';
import {
  Radio,
  RefreshCw,
  Users,
  Send,
  Timer,
  XCircle,
  ShieldCheck,
  Database,
  Globe,
  Lock,
  AlertCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  fetchSpotifyJamRooms,
  fetchSpotifyJamAudit,
  fetchTelpatSettings,
  updateTelpatCapacity,
  updateTelpatDiscovery,
  notifySpotifyJamRoom,
  setSpotifyJamClosing,
  closeSpotifyJamRoom,
  type TelpatAdminRoomSummary,
  type TelpatCapacitySnapshot,
  type TelpatStoreHealth,
} from '../../lib/adminTelpatJamApi';

const AUDIT_LABEL_FA: Record<string, string> = {
  'spotify_jam.create': 'ساخت اتاق جدید',
  'spotify_jam.join': 'ورود عضو به اتاق',
  'spotify_jam.closed_empty': 'بسته‌شدن خودکار (خالی)',
  'spotify_jam.admin_notify': 'ارسال پیام مدیر',
  'spotify_jam.admin_set_closing': 'اعلام بسته‌شدن زمان‌دار',
  'spotify_jam.admin_closing_elapsed': 'اتمام زمان و بسته‌شدن اتاق',
  'spotify_jam.admin_close': 'بستن اجباری توسط مدیر',
  'spotify_jam.admin_close_stale': 'پاک‌سازی اتاق قدیمی',
};

function formatIdleFa(ms: number | undefined | null): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '—';
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return `${sec.toLocaleString('fa-IR')} ثانیه`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min.toLocaleString('fa-IR')} دقیقه`;
  const hr = Math.floor(min / 60);
  return `${hr.toLocaleString('fa-IR')} ساعت`;
}

export function AdminTelpatPanel() {
  const [rooms, setRooms] = useState<TelpatAdminRoomSummary[]>([]);
  const [capacity, setCapacity] = useState<TelpatCapacitySnapshot>({
    maxRooms: 10,
    activeRooms: 0,
    openSlots: 10,
  });
  const [storageMode, setStorageMode] = useState<'redis' | 'memory'>('memory');
  const [storeHealth, setStoreHealth] = useState<TelpatStoreHealth | null>(null);
  const [discoveryEnabled, setDiscoveryEnabled] = useState(true);
  const [capacityInput, setCapacityInput] = useState('10');
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  // Action modal state
  const [modal, setModal] = useState<
    | null
    | { kind: 'notify'; roomId: string }
    | { kind: 'closing'; roomId: string }
    | { kind: 'close'; roomId: string }
  >(null);
  const [modalText, setModalText] = useState('');
  const [closingSeconds, setClosingSeconds] = useState('60');
  const [submittingAction, setSubmittingAction] = useState(false);

  const loadAll = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const [roomsRes, settingsRes, auditRes] = await Promise.all([
        fetchSpotifyJamRooms(),
        fetchTelpatSettings(),
        fetchSpotifyJamAudit(60),
      ]);
      setRooms(Array.isArray(roomsRes.rooms) ? roomsRes.rooms : []);
      const nextCapacity = roomsRes.capacity ?? { maxRooms: settingsRes.maxRooms ?? 10, activeRooms: 0, openSlots: settingsRes.maxRooms ?? 10 };
      setCapacity(nextCapacity);
      setStorageMode(settingsRes.storageMode || roomsRes.storageMode || 'memory');
      setStoreHealth(settingsRes.storeHealth || roomsRes.storeHealth || null);
      setDiscoveryEnabled(Boolean(settingsRes.publicTelpatDiscoveryEnabled));
      setCapacityInput(String(settingsRes.maxRooms ?? nextCapacity.maxRooms ?? 10));
      setAuditLogs(Array.isArray(auditRes.auditLogs) ? auditRes.auditLogs : []);
    } catch (err: any) {
      setError(err?.message || 'دریافت وضعیت تِلپَت ناموفق بود.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
    const timer = window.setInterval(() => {
      void loadAll(true);
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [loadAll]);

  useEffect(() => {
    if (!modal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModal(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modal]);

  const handleSaveCapacity = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(capacityInput);
    if (!Number.isFinite(n) || n < 1 || n > 500) {
      toast.error('ظرفیت باید عددی بین ۱ تا ۵۰۰ باشد.');
      return;
    }
    setSavingSettings(true);
    try {
      const res = await updateTelpatCapacity(Math.floor(n));
      setCapacity(res.capacity);
      toast.success('ظرفیت اتاق‌های تِلپَت ذخیره شد.');
    } catch (err: any) {
      toast.error(err?.message || 'خطا در ذخیره ظرفیت.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleToggleDiscovery = async () => {
    setSavingSettings(true);
    try {
      const next = !discoveryEnabled;
      const res = await updateTelpatDiscovery(next);
      setDiscoveryEnabled(Boolean(res.publicTelpatDiscoveryEnabled));
      toast.success(
        next ? 'نمایش اتاق‌های عمومی فعال شد.' : 'نمایش اتاق‌های عمومی غیرفعال شد.',
      );
    } catch (err: any) {
      toast.error(err?.message || 'خطا در تغییر تنظیمات نمایش عمومی.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleConfirmModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modal) return;
    setSubmittingAction(true);
    try {
      if (modal.kind === 'notify') {
        const msg = modalText.trim();
        if (!msg) {
          toast.error('متن پیام را وارد کنید.');
          setSubmittingAction(false);
          return;
        }
        await notifySpotifyJamRoom(modal.roomId, msg);
        toast.success('پیام به اتاق ارسال شد.');
      } else if (modal.kind === 'closing') {
        const sec = Number(closingSeconds);
        await setSpotifyJamClosing(modal.roomId, {
          reason: modalText.trim() || undefined,
          closingInSeconds: Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : undefined,
        });
        toast.success('وضعیت بسته‌شدن زمان‌دار ثبت شد.');
      } else {
        await closeSpotifyJamRoom(
          modal.roomId,
          modalText.trim() || 'اتاق تِلپَت توسط مدیر بسته شد.',
        );
        toast.success('اتاق بسته شد.');
      }
      setModal(null);
      setModalText('');
      await loadAll(true);
    } catch (err: any) {
      toast.error(err?.message || 'اجرای عملیات با خطا مواجه شد.');
    } finally {
      setSubmittingAction(false);
    }
  };

  return (
    <div className="max-w-[1440px] mx-auto space-y-6" dir="rtl">
      {/* Header & Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[var(--kh-bg-surface)] border border-[var(--kh-border-subtle)] rounded-[var(--kh-radius-lg)] p-4 sm:p-5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] flex items-center justify-center shrink-0">
            <Radio size={20} className="text-[var(--kh-accent)]" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-black text-[var(--kh-text-primary)] truncate">
              مدیریت تِلپَت (اتاق‌های هم‌شنوی زنده)
            </h2>
            <p className="text-xs text-[var(--kh-text-muted)]">
              پایش اتاق‌های فعال، مدیریت ظرفیت، تنظیم نمایش عمومی و ارسال هشدارهای مدیریتی.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="min-h-[42px] px-4 rounded-xl bg-[var(--kh-bg-elevated)] hover:bg-[var(--kh-bg-hover)] border border-[var(--kh-border-default)] text-xs font-bold text-[var(--kh-text-primary)] inline-flex items-center gap-2 cursor-pointer"
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          بروزرسانی
        </button>
      </div>

      {error ? (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 flex items-center gap-2.5 text-sm text-red-200">
          <AlertCircle size={18} className="shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {storeHealth?.degraded ? (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 flex items-center gap-2.5 text-sm text-amber-100">
          <AlertCircle size={18} className="shrink-0 text-amber-300" />
          <span>
            هشدار: اتصال Redis قطع شده و تِلپَت موقتاً روی حافظه داخلی (Fallback) فعال است.
            {storeHealth.fallbackWrites > 0
              ? ` تا این لحظه ${storeHealth.fallbackWrites.toLocaleString('fa-IR')} تغییر محلی ثبت شده است.`
              : ''}
          </span>
        </div>
      ) : null}

      {/* Metrics & Controls */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-surface)] border border-[var(--kh-border-subtle)] p-4">
          <p className="text-xs font-bold text-[var(--kh-text-muted)]">اتاق‌های فعال</p>
          <p className="text-2xl font-black text-[var(--kh-text-primary)] mt-1 tabular-nums">
            {capacity.activeRooms.toLocaleString('fa-IR')}
          </p>
          <p className="text-[11px] text-[var(--kh-text-muted)] mt-1 tabular-nums">
            از حداکثر {capacity.maxRooms.toLocaleString('fa-IR')} اتاق
          </p>
        </div>

        <div className="rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-surface)] border border-[var(--kh-border-subtle)] p-4">
          <p className="text-xs font-bold text-[var(--kh-text-muted)]">ظرفیت آزاد</p>
          <p className="text-2xl font-black text-[var(--kh-accent)] mt-1 tabular-nums">
            {capacity.openSlots.toLocaleString('fa-IR')}
          </p>
          <p className="text-[11px] text-[var(--kh-text-muted)] mt-1">اتاق قابل ساخت</p>
        </div>

        <div className="rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-surface)] border border-[var(--kh-border-subtle)] p-4">
          <p className="text-xs font-bold text-[var(--kh-text-muted)] flex items-center gap-1.5">
            <Database size={14} /> ذخیره‌ساز لحظه‌ای
          </p>
          <p className="text-base font-black text-[var(--kh-text-primary)] mt-2">
            {storageMode === 'redis' ? 'Redis متصل' : 'حافظه موقت ایمن (Memory Fallback)'}
          </p>
          <p className="text-[11px] text-[var(--kh-text-muted)] mt-1">
            {storageMode === 'redis' ? 'مناسب برای مقیاس چند-سروری' : 'فعال به‌صورت خودکار بدون Redis'}
          </p>
        </div>

        <div className="rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-surface)] border border-[var(--kh-border-subtle)] p-4 flex flex-col justify-between gap-2">
          <p className="text-xs font-bold text-[var(--kh-text-muted)]">نمایش اتاق‌های عمومی</p>
          <button
            type="button"
            disabled={savingSettings}
            onClick={handleToggleDiscovery}
            className={`min-h-[42px] px-3 rounded-xl border text-xs font-black flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              discoveryEnabled
                ? 'bg-[var(--kh-accent-soft)] border-[var(--kh-border-accent)] text-[var(--kh-accent)]'
                : 'bg-[var(--kh-bg-elevated)] border-[var(--kh-border-default)] text-[var(--kh-text-secondary)]'
            }`}
          >
            {discoveryEnabled ? <Globe size={15} /> : <Lock size={15} />}
            {discoveryEnabled ? 'فعال (قابل کشف)' : 'غیرفعال (فقط با کد)'}
          </button>
        </div>
      </div>

      {/* Capacity Form */}
      <form
        onSubmit={handleSaveCapacity}
        className="rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-surface)] border border-[var(--kh-border-subtle)] p-4 flex flex-wrap items-end gap-3"
      >
        <div className="flex-1 min-w-[180px] max-w-xs">
          <label
            htmlFor="telpat-max-rooms"
            className="block text-xs font-bold text-[var(--kh-text-secondary)] mb-1.5"
          >
            حداکثر تعداد اتاق‌های همزمان (۱ تا ۵۰۰)
          </label>
          <input
            id="telpat-max-rooms"
            type="number"
            min={1}
            max={500}
            dir="ltr"
            value={capacityInput}
            onChange={(e) => setCapacityInput(e.target.value)}
            className="w-full min-h-[42px] rounded-xl bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] px-3.5 text-sm font-mono text-[var(--kh-text-primary)] focus:border-[var(--kh-accent)] outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={savingSettings}
          className="min-h-[42px] px-5 rounded-xl bg-[var(--kh-accent)] hover:opacity-90 disabled:opacity-50 text-[var(--kh-accent-ink)] text-xs font-black cursor-pointer"
        >
          ذخیره ظرفیت
        </button>
      </form>

      {/* Active Rooms Table */}
      <section className="rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-surface)] border border-[var(--kh-border-subtle)] overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--kh-border-subtle)] flex items-center justify-between gap-2">
          <h3 className="text-sm font-black text-[var(--kh-text-primary)]">اتاق‌های فعال</h3>
          <span className="text-xs text-[var(--kh-text-muted)] tabular-nums">
            {rooms.length.toLocaleString('fa-IR')} اتاق
          </span>
        </div>

        {loading && rooms.length === 0 ? (
          <div className="p-6 text-center text-sm text-[var(--kh-text-muted)]">در حال بارگذاری...</div>
        ) : rooms.length === 0 ? (
          <div className="p-8 text-center text-sm text-[var(--kh-text-muted)]">
            هم‌اکنون هیچ اتاق تِلپَت فعالی باز نیست.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm">
              <thead className="bg-[var(--kh-bg-elevated)] text-[var(--kh-text-muted)] text-xs">
                <tr>
                  <th className="px-4 py-3 font-bold">کد اتاق</th>
                  <th className="px-4 py-3 font-bold">میزبان</th>
                  <th className="px-4 py-3 font-bold">وضعیت</th>
                  <th className="px-4 py-3 font-bold">اعضا</th>
                  <th className="px-4 py-3 font-bold">در حال پخش</th>
                  <th className="px-4 py-3 font-bold">صف</th>
                  <th className="px-4 py-3 font-bold">بیکاری</th>
                  <th className="px-4 py-3 font-bold">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--kh-border-subtle)]">
                {rooms.map((room) => (
                  <tr key={room.id} className="hover:bg-[var(--kh-bg-hover)]/60">
                    <td className="px-4 py-3 font-mono text-xs text-[var(--kh-accent)]" dir="ltr">
                      {room.id}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-bold text-[var(--kh-text-primary)]">{room.leader}</p>
                      <p className="text-[11px] text-[var(--kh-text-muted)]" dir="ltr">
                        @{room.leaderUserId}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border font-bold ${
                          room.status === 'closing'
                            ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                            : 'border-[var(--kh-border-accent)] bg-[var(--kh-accent-soft)] text-[var(--kh-accent)]'
                        }`}
                      >
                        {room.isPublic ? <Globe size={12} /> : <Lock size={12} />}
                        {room.status === 'closing'
                          ? 'در حال بسته‌شدن'
                          : room.isPublic
                            ? 'عمومی'
                            : 'خصوصی'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums text-[var(--kh-text-primary)]">
                      <span className="inline-flex items-center gap-1">
                        <Users size={13} className="text-[var(--kh-text-muted)]" />
                        {(room.connectedCount ?? room.participantCount).toLocaleString('fa-IR')} /{' '}
                        {room.participantCount.toLocaleString('fa-IR')}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-[var(--kh-text-secondary)] max-w-[14rem] truncate">
                      {room.currentTrack
                        ? `${room.currentTrack}${room.currentArtist ? ` — ${room.currentArtist}` : ''}`
                        : '—'}
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums text-[var(--kh-text-secondary)]">
                      {(room.queueLength ?? 0).toLocaleString('fa-IR')}
                    </td>
                    <td className="px-4 py-3 text-xs text-[var(--kh-text-muted)]">
                      {formatIdleFa(room.idleTimeMs)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setModalText('');
                            setModal({ kind: 'notify', roomId: room.id });
                          }}
                          className="min-h-[36px] px-2.5 rounded-lg bg-[var(--kh-bg-elevated)] hover:bg-[var(--kh-bg-hover)] border border-[var(--kh-border-default)] text-xs font-bold text-[var(--kh-text-primary)] inline-flex items-center gap-1 cursor-pointer"
                          title="ارسال اعلان به اتاق"
                        >
                          <Send size={13} /> پیام
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setModalText('');
                            setClosingSeconds('60');
                            setModal({ kind: 'closing', roomId: room.id });
                          }}
                          className="min-h-[36px] px-2.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-xs font-bold text-amber-300 inline-flex items-center gap-1 cursor-pointer"
                          title="اعلام بسته‌شدن زمان‌دار"
                        >
                          <Timer size={13} /> زمان‌دار
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setModalText('اتاق تِلپَت توسط مدیر بسته شد.');
                            setModal({ kind: 'close', roomId: room.id });
                          }}
                          className="min-h-[36px] px-2.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-xs font-bold text-red-300 inline-flex items-center gap-1 cursor-pointer"
                          title="بستن فوری اتاق"
                        >
                          <XCircle size={13} /> بستن
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Audit Logs */}
      <section className="rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-surface)] border border-[var(--kh-border-subtle)] overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--kh-border-subtle)] flex items-center gap-2">
          <ShieldCheck size={16} className="text-[var(--kh-accent)]" />
          <h3 className="text-sm font-black text-[var(--kh-text-primary)]">آخرین رخدادهای تِلپَت</h3>
        </div>
        {auditLogs.length === 0 ? (
          <p className="p-6 text-center text-xs text-[var(--kh-text-muted)]">هنوز رخدادی ثبت نشده است.</p>
        ) : (
          <div className="divide-y divide-[var(--kh-border-subtle)] max-h-80 overflow-y-auto custom-scrollbar">
            {auditLogs.slice(0, 40).map((entry, idx) => {
              const action = String(entry.action || '');
              const meta = (entry.metadata || {}) as Record<string, unknown>;
              const ts = Number(entry.createdAt || 0);
              return (
                <div
                  key={String(entry.id || idx)}
                  className="px-4 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-bold text-[var(--kh-text-primary)]">
                      {AUDIT_LABEL_FA[action] || action}
                    </span>
                    {meta.jamId ? (
                      <span dir="ltr" className="font-mono text-[var(--kh-accent)]">
                        #{String(meta.jamId)}
                      </span>
                    ) : null}
                    {meta.hostUsername || meta.username || meta.actorUsername ? (
                      <span className="text-[var(--kh-text-muted)]" dir="ltr">
                        @{String(meta.hostUsername || meta.username || meta.actorUsername)}
                      </span>
                    ) : null}
                    {meta.reason ? (
                      <span className="text-[var(--kh-text-secondary)] truncate max-w-xs">
                        {String(meta.reason)}
                      </span>
                    ) : null}
                  </div>
                  <span className="text-[var(--kh-text-muted)] tabular-nums shrink-0">
                    {ts ? new Date(ts).toLocaleString('fa-IR') : '—'}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Action Modal */}
      {modal ? (
        <div
          className="fixed inset-0 z-[220] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
          onClick={() => setModal(null)}
          role="presentation"
        >
          <form
            onSubmit={handleConfirmModal}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-elevated)] border border-[var(--kh-border-default)] p-5 space-y-4 shadow-2xl"
            role="dialog"
            aria-modal="true"
          >
            <h3 className="text-base font-black text-[var(--kh-text-primary)]">
              {modal.kind === 'notify'
                ? `ارسال اعلان به اتاق ${modal.roomId}`
                : modal.kind === 'closing'
                  ? `بسته‌شدن زمان‌دار اتاق ${modal.roomId}`
                  : `بستن فوری اتاق ${modal.roomId}`}
            </h3>

            {modal.kind === 'closing' ? (
              <div>
                <label className="block text-xs font-bold text-[var(--kh-text-secondary)] mb-1">
                  زمان باقی‌مانده تا بسته‌شدن (ثانیه)
                </label>
                <input
                  type="number"
                  min={5}
                  max={3600}
                  dir="ltr"
                  value={closingSeconds}
                  onChange={(e) => setClosingSeconds(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] px-3 text-sm font-mono text-[var(--kh-text-primary)] focus:border-[var(--kh-accent)] outline-none"
                />
              </div>
            ) : null}

            <div>
              <label className="block text-xs font-bold text-[var(--kh-text-secondary)] mb-1">
                {modal.kind === 'notify' ? 'متن پیام' : 'دلیل / پیام برای اعضا'}
              </label>
              <textarea
                rows={3}
                value={modalText}
                onChange={(e) => setModalText(e.target.value)}
                placeholder={
                  modal.kind === 'notify'
                    ? 'مثلاً: لطفاً قوانین گفتگو را رعایت کنید.'
                    : 'مثلاً: اتاق برای نگهداری سرور بسته می‌شود.'
                }
                className="w-full rounded-xl bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] px-3 py-2 text-sm text-[var(--kh-text-primary)] placeholder:text-[var(--kh-text-muted)] focus:border-[var(--kh-accent)] outline-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setModal(null)}
                className="min-h-[42px] px-4 rounded-xl bg-[var(--kh-bg-surface)] border border-[var(--kh-border-default)] text-xs font-bold text-[var(--kh-text-secondary)] cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="submit"
                disabled={submittingAction}
                className={`min-h-[42px] px-4 rounded-xl text-xs font-black cursor-pointer disabled:opacity-50 ${
                  modal.kind === 'close'
                    ? 'bg-red-500 text-white'
                    : modal.kind === 'closing'
                      ? 'bg-amber-500 text-black'
                      : 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)]'
                }`}
              >
                {submittingAction
                  ? 'در حال ارسال...'
                  : modal.kind === 'notify'
                    ? 'ارسال پیام'
                    : modal.kind === 'closing'
                      ? 'ثبت زمان بستن'
                      : 'بستن اتاق'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
