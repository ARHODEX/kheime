import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Radio,
  Users,
  Plus,
  LogIn,
  RefreshCw,
  X,
  Lock,
  Globe,
  Disc,
  Search,
  AlertCircle,
  CalendarClock,
  Sparkles,
} from 'lucide-react';
import type {
  TelpatCapacitySnapshot,
  TelpatPublicRoomSummary,
  TelpatScheduledCeremonyDto,
} from '../../../../lib/adminTelpatJamApi';
import type { TelpatConnectionState } from '../../../../lib/telpatClient';

type TelpatLobbyModalProps = {
  open: boolean;
  onClose: () => void;
  isAuthenticated: boolean;
  onRequestAuth: () => void;
  rooms: TelpatPublicRoomSummary[];
  ceremonies?: TelpatScheduledCeremonyDto[];
  discoveryEnabled: boolean;
  capacity: TelpatCapacitySnapshot | null;
  loading: boolean;
  error: string | null;
  connectionState: TelpatConnectionState;
  activeRoomId: string | null;
  creating: boolean;
  joiningId: string | null;
  onRefresh: () => void;
  onCreate: (isPublic: boolean) => void;
  onJoin: (roomCode: string) => void;
  onOpenActiveRoom: () => void;
};

export function TelpatLobbyModal({
  open,
  onClose,
  isAuthenticated,
  onRequestAuth,
  rooms,
  ceremonies = [],
  discoveryEnabled,
  capacity,
  loading,
  error,
  connectionState,
  activeRoomId,
  creating,
  joiningId,
  onRefresh,
  onCreate,
  onJoin,
  onOpenActiveRoom,
}: TelpatLobbyModalProps) {
  const [isPublic, setIsPublic] = useState(true);
  const [codeInput, setCodeInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const formatCountdown = (scheduledAt: number) => {
    const diffMin = Math.max(0, Math.round((scheduledAt - Date.now()) / 60_000));
    if (diffMin <= 1) return 'تا لحظاتی دیگر';
    if (diffMin < 60) return `${diffMin.toLocaleString('fa-IR')} دقیقه دیگر`;
    const hours = Math.floor(diffMin / 60);
    const mins = diffMin % 60;
    if (hours < 24) {
      return mins > 0
        ? `${hours.toLocaleString('fa-IR')} ساعت و ${mins.toLocaleString('fa-IR')} دقیقه دیگر`
        : `${hours.toLocaleString('fa-IR')} ساعت دیگر`;
    }
    return new Date(scheduledAt).toLocaleString('fa-IR', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const filteredRooms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rooms;
    return rooms.filter(
      (r) =>
        r.id.toLowerCase().includes(q) ||
        r.hostName.toLowerCase().includes(q) ||
        (r.currentTrack || '').toLowerCase().includes(q) ||
        (r.currentArtist || '').toLowerCase().includes(q),
    );
  }, [rooms, searchQuery]);

  if (!open || typeof document === 'undefined') return null;

  const normalizedCode = codeInput.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

  return createPortal(
    <div
      className="fixed inset-0 z-[210] flex items-center justify-center p-3 sm:p-5 bg-black/75 backdrop-blur-sm"
      onClick={onClose}
      role="presentation"
      dir="rtl"
    >
      <div
        className="w-full max-w-2xl max-h-[90dvh] flex flex-col bg-[var(--kh-bg-elevated)] border border-[var(--kh-border-default)] rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="telpat-lobby-title"
      >
        {/* Header */}
        <header className="shrink-0 flex items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-[var(--kh-border-subtle)] bg-[var(--kh-bg-surface)]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] flex items-center justify-center shrink-0">
              <Radio size={20} className="text-[var(--kh-accent)]" />
            </div>
            <div className="min-w-0">
              <h2
                id="telpat-lobby-title"
                className="text-base sm:text-lg font-black text-[var(--kh-text-primary)] truncate"
              >
                محفل · هم‌شنوی زنده
              </h2>
              <p className="text-xs text-[var(--kh-text-muted)] truncate">
                با دوستانتان همزمان نوحه بشنوید، صف پخش بسازید و گفت‌وگو کنید.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] rounded-xl hover:bg-[var(--kh-bg-hover)] text-[var(--kh-text-secondary)] hover:text-[var(--kh-text-primary)] flex items-center justify-center cursor-pointer"
            aria-label="بستن پنجره محفل"
          >
            <X size={20} />
          </button>
        </header>

        {/* Scrollable body */}
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-4 sm:p-6 space-y-5">
          {activeRoomId ? (
            <div className="rounded-xl border border-[var(--kh-border-accent)] bg-[var(--kh-accent-soft)] p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-black text-[var(--kh-accent)]">اتاق فعال شما</p>
                <p className="text-sm font-bold text-[var(--kh-text-primary)] mt-0.5">
                  شما هم‌اکنون در اتاق <span dir="ltr" className="font-mono">{activeRoomId}</span> هستید.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onOpenActiveRoom();
                  onClose();
                }}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--kh-accent)] text-[#061211] text-xs font-black hover:opacity-90 transition-opacity cursor-pointer"
              >
                بازگشت به اتاق
              </button>
            </div>
          ) : null}

          {!isAuthenticated ? (
            <div className="rounded-xl border border-[var(--kh-border-default)] bg-[var(--kh-bg-surface)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-[var(--kh-text-primary)]">
                  برای ساخت یا ورود به اتاق محفل وارد حساب کاربری شوید
                </p>
                <p className="text-xs text-[var(--kh-text-muted)] mt-1">
                  پخش عادی بدون نیاز به ورود همچنان برای شما آزاد است؛ اتاق‌های عمومی را می‌توانید همینجا ببینید.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRequestAuth();
                }}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--kh-accent)] text-[#061211] text-xs font-black shrink-0 hover:opacity-90 transition-opacity cursor-pointer"
              >
                ورود به حساب
              </button>
            </div>
          ) : null}

          {/* Create & Join grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {/* Create Room */}
            <div className="rounded-2xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-surface)] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-black text-[var(--kh-text-primary)]">ساخت اتاق جدید</h3>
                {capacity ? (
                  <span className="text-[11px] font-bold text-[var(--kh-text-muted)] tabular-nums">
                    ظرفیت آزاد: {capacity.openSlots.toLocaleString('fa-IR')} از{' '}
                    {capacity.maxRooms.toLocaleString('fa-IR')}
                  </span>
                ) : null}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setIsPublic(true)}
                  className={`min-h-[44px] px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    isPublic
                      ? 'bg-[var(--kh-accent-soft)] border-[var(--kh-border-accent)] text-[var(--kh-text-primary)]'
                      : 'bg-[var(--kh-bg-canvas)] border-[var(--kh-border-subtle)] text-[var(--kh-text-secondary)] hover:bg-[var(--kh-bg-hover)]'
                  }`}
                >
                  <Globe size={15} className="text-[var(--kh-accent)]" />
                  عمومی
                </button>
                <button
                  type="button"
                  onClick={() => setIsPublic(false)}
                  className={`min-h-[44px] px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    !isPublic
                      ? 'bg-[var(--kh-accent-soft)] border-[var(--kh-border-accent)] text-[var(--kh-text-primary)]'
                      : 'bg-[var(--kh-bg-canvas)] border-[var(--kh-border-subtle)] text-[var(--kh-text-secondary)] hover:bg-[var(--kh-bg-hover)]'
                  }`}
                >
                  <Lock size={15} className="text-[var(--kh-accent)]" />
                  خصوصی
                </button>
              </div>

              {activeRoomId ? (
                <p className="text-[11px] font-bold text-amber-300 leading-relaxed">
                  هر کاربر همزمان فقط می‌تواند در یک اتاق محفل حضور داشته باشد. ابتدا به اتاق فعال خود برگردید یا آن را ببندید.
                </p>
              ) : null}

              <button
                type="button"
                disabled={creating || Boolean(activeRoomId) || (capacity !== null && capacity.openSlots <= 0)}
                onClick={() => {
                  if (!isAuthenticated) {
                    onClose();
                    onRequestAuth();
                    return;
                  }
                  if (activeRoomId) {
                    onOpenActiveRoom();
                    onClose();
                    return;
                  }
                  onCreate(isPublic);
                }}
                className="w-full min-h-[44px] rounded-xl bg-[var(--kh-accent)] hover:opacity-90 disabled:opacity-45 text-[#061211] text-sm font-black flex items-center justify-center gap-2 transition-opacity cursor-pointer disabled:cursor-not-allowed"
              >
                {creating ? (
                  <RefreshCw size={16} className="animate-spin" />
                ) : (
                  <Plus size={18} />
                )}
                {creating ? 'در حال ساخت اتاق...' : activeRoomId ? 'شما اتاق فعال دارید' : 'شروع محفل جدید'}
              </button>
            </div>

            {/* Join by code */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!normalizedCode) return;
                if (!isAuthenticated) {
                  onClose();
                  onRequestAuth();
                  return;
                }
                onJoin(normalizedCode);
              }}
              className="rounded-2xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-surface)] p-4 flex flex-col justify-between gap-3"
            >
              <div>
                <h3 className="text-sm font-black text-[var(--kh-text-primary)]">ورود با کد اتاق</h3>
                <p className="text-xs text-[var(--kh-text-muted)] mt-1">
                  کد دعوت اتاق را وارد کنید.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  dir="ltr"
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                  placeholder="مثلاً A1B2C3D4E5F6"
                  maxLength={24}
                  aria-label="کد اتاق محفل"
                  className="flex-1 min-h-[44px] rounded-xl bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] px-3.5 text-sm font-mono tracking-wider text-[var(--kh-text-primary)] placeholder:text-[var(--kh-text-muted)] focus:border-[var(--kh-accent)] outline-none"
                />
                <button
                  type="submit"
                  disabled={!normalizedCode || Boolean(joiningId)}
                  className="min-h-[44px] px-4 rounded-xl bg-[var(--kh-bg-hover)] hover:bg-[var(--kh-accent)] hover:text-[#061211] disabled:opacity-45 text-[var(--kh-text-primary)] border border-[var(--kh-border-default)] text-xs font-black inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  <LogIn size={16} />
                  ورود
                </button>
              </div>
            </form>
          </div>

          {/* Scheduled Ceremonies Spotlight */}
          {ceremonies.length > 0 ? (
            <section className="space-y-2.5">
              <div className="flex items-center gap-2">
                <CalendarClock size={16} className="text-[var(--kh-accent)]" />
                <h3 className="text-sm font-black text-[var(--kh-text-primary)]">مراسم‌ها و محفل‌های پیش‌رو</h3>
              </div>
              <div className="space-y-2">
                {ceremonies.slice(0, 4).map((c) => {
                  const isLive = c.status === 'live' && Boolean(c.activeRoomId);
                  return (
                    <div
                      key={c.id}
                      className="rounded-2xl border border-teal-400/25 bg-gradient-to-l from-teal-500/12 via-[var(--kh-bg-surface)] to-[var(--kh-bg-surface)] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-black text-[var(--kh-text-primary)] truncate">
                            {c.title}
                          </span>
                          <span
                            className={`text-[11px] font-bold px-2 py-0.5 rounded-md border ${
                              isLive
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                                : 'bg-[var(--kh-accent-soft)] text-[var(--kh-accent)] border-[var(--kh-border-accent)]'
                            }`}
                          >
                            {isLive ? 'در حال برگزاری' : 'برنامه‌ریزی‌شده'}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--kh-text-muted)] tabular-nums">
                          با نوای <strong className="text-[var(--kh-text-secondary)]">{c.hostDisplayName}</strong>
                          {' · '}
                          {isLive ? 'هم‌اکنون فعال' : formatCountdown(c.scheduledAt)}
                        </p>
                      </div>
                      {isLive && c.activeRoomId ? (
                        <button
                          type="button"
                          disabled={joiningId === c.activeRoomId}
                          onClick={() => {
                            if (!isAuthenticated) {
                              onClose();
                              onRequestAuth();
                              return;
                            }
                            onJoin(c.activeRoomId!);
                          }}
                          className="min-h-[44px] px-4 rounded-xl bg-[var(--kh-accent)] text-[#061211] text-xs font-black shrink-0 whitespace-nowrap hover:opacity-90 cursor-pointer"
                        >
                          {joiningId === c.activeRoomId ? 'در حال ورود...' : 'ورود به مراسم'}
                        </button>
                      ) : (
                        <span className="text-[11px] font-bold text-[var(--kh-text-secondary)] shrink-0 tabular-nums">
                          {new Date(c.scheduledAt).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          {/* Public rooms */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-black text-[var(--kh-text-primary)]">اتاق‌های عمومی فعال</h3>
                <span className="text-xs font-bold text-[var(--kh-text-muted)] tabular-nums">
                  ({rooms.length.toLocaleString('fa-IR')})
                </span>
              </div>

              <div className="flex items-center gap-2">
                {connectionState === 'reconnecting' || connectionState === 'connecting' ? (
                  <span className="text-[11px] font-bold text-amber-300">در حال اتصال مجدد...</span>
                ) : null}
                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={loading}
                  className="min-h-[40px] px-3 rounded-xl bg-[var(--kh-bg-surface)] hover:bg-[var(--kh-bg-hover)] border border-[var(--kh-border-subtle)] text-xs font-bold text-[var(--kh-text-secondary)] hover:text-[var(--kh-text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                  بروزرسانی
                </button>
              </div>
            </div>

            {rooms.length > 3 ? (
              <div className="relative">
                <Search
                  size={16}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[var(--kh-text-muted)]"
                  aria-hidden
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="جستجو بر اساس میزبان، کد اتاق یا قطعه..."
                  className="w-full min-h-[42px] rounded-xl bg-[var(--kh-bg-surface)] border border-[var(--kh-border-subtle)] pr-10 pl-3 text-sm text-[var(--kh-text-primary)] placeholder:text-[var(--kh-text-muted)] focus:border-[var(--kh-accent)] outline-none"
                />
              </div>
            ) : null}

            {error ? (
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3.5 flex items-center gap-2.5 text-xs text-red-200">
                <AlertCircle size={16} className="shrink-0" />
                <span>{error}</span>
              </div>
            ) : null}

            {!discoveryEnabled ? (
              <div className="rounded-2xl border border-dashed border-[var(--kh-border-default)] bg-[var(--kh-bg-surface)] p-6 text-center space-y-1.5">
                <p className="text-sm font-bold text-[var(--kh-text-primary)]">
                  فهرست اتاق‌های عمومی موقتاً غیرفعال است
                </p>
                <p className="text-xs text-[var(--kh-text-muted)]">
                  همچنان می‌توانید با کد دعوت وارد اتاق‌های دیگران شوید یا اتاق جدید بسازید.
                </p>
              </div>
            ) : loading && rooms.length === 0 ? (
              <div className="space-y-2">
                {[0, 1].map((idx) => (
                  <div
                    key={idx}
                    className="h-[72px] rounded-2xl bg-[var(--kh-bg-surface)] border border-[var(--kh-border-subtle)] animate-pulse"
                  />
                ))}
              </div>
            ) : filteredRooms.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[var(--kh-border-default)] bg-[var(--kh-bg-surface)] p-8 text-center space-y-2">
                <Disc size={32} className="mx-auto text-[var(--kh-text-muted)] opacity-60" />
                <p className="text-sm font-bold text-[var(--kh-text-primary)]">
                  {searchQuery ? 'اتاقی با این عبارت پیدا نشد.' : 'در حال حاضر اتاق عمومی فعالی وجود ندارد.'}
                </p>
                <p className="text-xs text-[var(--kh-text-muted)]">
                  اولین اتاق عمومی را بسازید تا بقیه هم به شما بپیوندند.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {filteredRooms.map((room) => {
                  const isJoining = joiningId === room.id;
                  return (
                    <div
                      key={room.id}
                      className="rounded-2xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-surface)] hover:border-[var(--kh-border-accent)] p-3.5 flex items-center justify-between gap-3 transition-colors"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-[var(--kh-text-primary)] truncate">
                            {room.ceremonyTitle ? room.ceremonyTitle : `اتاق ${room.hostName}`}
                          </span>
                          <span
                            dir="ltr"
                            className="text-[11px] font-mono text-[var(--kh-accent)] bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] px-1.5 py-0.5 rounded-md"
                          >
                            {room.id}
                          </span>
                          {room.status === 'closing' ? (
                            <span className="text-[11px] font-bold text-amber-300">در حال بسته‌شدن</span>
                          ) : null}
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--kh-text-muted)]">
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Users size={13} />
                            {room.membersCount.toLocaleString('fa-IR')} عضو
                          </span>
                          {Number(room.salawatCount || 0) > 0 ? (
                            <span className="inline-flex items-center gap-1 text-teal-300 tabular-nums">
                              <Sparkles size={12} />
                              {Number(room.salawatCount || 0).toLocaleString('fa-IR')} صلوات
                            </span>
                          ) : null}
                          <span className="truncate max-w-[20rem]">
                            {room.currentTrack
                              ? `در حال پخش: ${room.currentTrack}${room.currentArtist ? ` — ${room.currentArtist}` : ''}`
                              : 'هنوز قطعه‌ای پخش نشده'}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={isJoining || room.status === 'closing'}
                        onClick={() => {
                          if (!isAuthenticated) {
                            onClose();
                            onRequestAuth();
                            return;
                          }
                          onJoin(room.id);
                        }}
                        className="min-h-[44px] px-4 rounded-xl bg-[var(--kh-accent)] hover:opacity-90 disabled:opacity-45 text-[#061211] text-xs font-black shrink-0 cursor-pointer disabled:cursor-not-allowed"
                      >
                        {isJoining ? 'در حال ورود...' : 'پیوستن'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>,
    document.body,
  );
}
