import React, { useEffect } from 'react';
import {
  Users,
  Radio,
  MessageSquare,
  Copy,
  Link2,
  RefreshCw,
  X,
  Send,
  ChevronDown,
  Reply,
  Music,
  Crown,
  Layers,
  Disc,
  Lock,
  Play,
  Pause,
  SkipForward,
  SkipBack,
  Trash2,
  WifiOff,
  Sparkles,
  HeartHandshake,
  Plus,
  Search,
  ThumbsUp,
  Check,
} from 'lucide-react';
import type {
  JamLiveReaction,
  JamReactionKind,
  JamSession,
  JamChatMessage,
  KhimeUser,
  Track,
} from '../../types';
import type { TelpatConnectionState } from '../../../../lib/telpatClient';
import { UserAvatar } from '../UserAvatar';
import { JamControlPolicySwitcher } from '../jam/JamControlPolicySwitcher';

type JamViewProps = {
  jamSession: JamSession | null;
  isJamHost: boolean;
  canControl: boolean;
  connectionState: TelpatConnectionState;
  isJamChatOpen: boolean;
  setIsJamChatOpen: React.Dispatch<React.SetStateAction<boolean>>;
  jamChatUnreadCount: number;
  copyTelpatCode: (code: string) => Promise<void>;
  copyTelpatInviteLink: (code: string) => Promise<void>;
  jamSyncBarOpen: boolean;
  setJamSyncBarOpen: React.Dispatch<React.SetStateAction<boolean>>;
  socket: any;
  leaveActiveTelpat: (opts?: { silent?: boolean }) => void;
  closeActiveTelpat?: () => void;
  setView: (v: any) => void;
  toast: any;
  jamOffsetSnapshot: any;
  user: KhimeUser | null;
  emitJamSyncRoom: (mode: 'host' | 'slowest' | 'fastest') => void;
  emitJamControl: (command: 'play' | 'pause' | 'next' | 'prev') => void;
  emitRemoveFromQueue: (index: number) => void;
  catalogTracks?: Track[];
  liveReactions?: JamLiveReaction[];
  onSendSalawat?: () => void;
  onSendReaction?: (kind: JamReactionKind) => void;
  onSuggestTrack?: (track: Track) => Promise<void> | void;
  onVoteSuggestion?: (suggestionId: string) => void;
  onResolveSuggestion?: (suggestionId: string, action: 'approve' | 'reject') => void;
  onSetSuggestionPolicy?: (policy: 'auto' | 'manual') => void;
  jamMobileTab: 'now' | 'members' | 'queue';
  setJamMobileTab: (tab: 'now' | 'members' | 'queue') => void;
  jamChatMobileExpanded: boolean;
  setJamChatMobileExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  jamChatListRef: React.RefObject<HTMLDivElement | null>;
  handleJamChatScroll: (e: React.UIEvent<HTMLDivElement>) => void;
  jamChatMessages: JamChatMessage[];
  jamChatShowJumpFab: boolean;
  scrollJamChatToBottom: (behavior?: ScrollBehavior) => void;
  setJamChatShowJumpFab: (show: boolean) => void;
  jamChatDraft: string;
  setJamChatDraft: (draft: string) => void;
  jamChatSending: boolean;
  submitJamChat: (e: React.FormEvent<HTMLFormElement>) => void;
  jamReplyingTo: JamChatMessage | null;
  setJamReplyingTo: (msg: JamChatMessage | null) => void;
  goToArtistIfKnown: (artist: string | null) => void;
  setIsAvailableTelpatOpen: (open: boolean) => void;
  jamChatDragStartY: React.MutableRefObject<number | null>;
};

export default function JamView({
  jamSession,
  isJamHost,
  canControl,
  connectionState,
  isJamChatOpen,
  setIsJamChatOpen,
  jamChatUnreadCount,
  copyTelpatCode,
  copyTelpatInviteLink,
  jamSyncBarOpen,
  setJamSyncBarOpen,
  socket,
  leaveActiveTelpat,
  closeActiveTelpat,
  setView,
  toast,
  jamOffsetSnapshot,
  user,
  emitJamSyncRoom,
  emitJamControl,
  emitRemoveFromQueue,
  catalogTracks = [],
  liveReactions = [],
  onSendSalawat,
  onSendReaction,
  onSuggestTrack,
  onVoteSuggestion,
  onResolveSuggestion,
  onSetSuggestionPolicy,
  jamMobileTab,
  setJamMobileTab,
  jamChatMobileExpanded,
  setJamChatMobileExpanded,
  jamChatListRef,
  handleJamChatScroll,
  jamChatMessages,
  jamChatShowJumpFab,
  scrollJamChatToBottom,
  setJamChatShowJumpFab,
  jamChatDraft,
  setJamChatDraft,
  jamChatSending,
  submitJamChat,
  jamReplyingTo,
  setJamReplyingTo,
  goToArtistIfKnown,
  setIsAvailableTelpatOpen,
  jamChatDragStartY,
}: JamViewProps) {
  const isJamDrawerActive = isJamChatOpen;
  const [suggestQuery, setSuggestQuery] = React.useState('');
  const [salawatPulse, setSalawatPulse] = React.useState(false);

  const suggestMatches = React.useMemo(() => {
    const q = suggestQuery.trim().toLowerCase();
    if (!q || catalogTracks.length === 0) return [];
    const results: Track[] = [];
    for (const t of catalogTracks) {
      const title = (t.title || t.name || '').toLowerCase();
      const artist = (t.artist || '').toLowerCase();
      const album = (t.album || '').toLowerCase();
      if (title.includes(q) || artist.includes(q) || album.includes(q)) {
        results.push(t);
        if (results.length >= 6) break;
      }
    }
    return results;
  }, [suggestQuery, catalogTracks]);

  useEffect(() => {
    if (!isJamChatOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsJamChatOpen(false);
        setJamChatMobileExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isJamChatOpen, setIsJamChatOpen, setJamChatMobileExpanded]);

  if (!jamSession) {
    return (
      <div className="flex-1 w-full min-h-[60vh] flex items-center justify-center p-6" dir="rtl">
        <div className="max-w-md w-full rounded-2xl bg-[var(--kh-bg-surface)] border border-[var(--kh-border-subtle)] p-8 text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] flex items-center justify-center">
            <Radio size={26} className="text-[var(--kh-accent)]" />
          </div>
          <h2 className="text-lg font-black text-[var(--kh-text-primary)]">
            در اتاق محفل فعالی نیستید
          </h2>
          <p className="text-xs text-[var(--kh-text-muted)] leading-relaxed text-balance">
            یک اتاق جدید بسازید یا با کد دعوت به اتاق دوستانتان بپیوندید تا همزمان گوش دهید.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setIsAvailableTelpatOpen(true)}
              className="min-h-[44px] px-5 rounded-xl bg-[var(--kh-accent)] text-[#061211] text-xs font-black hover:opacity-90 cursor-pointer"
            >
              باز کردن محفل
            </button>
            <button
              type="button"
              onClick={() => setView('home')}
              className="min-h-[44px] px-4 rounded-xl bg-[var(--kh-bg-elevated)] border border-[var(--kh-border-default)] text-xs font-bold text-[var(--kh-text-secondary)] hover:text-[var(--kh-text-primary)] cursor-pointer"
            >
              بازگشت به خانه
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isPlaying = Boolean(jamSession.playbackState?.isPlaying);
  const currentTrack = jamSession.playbackState?.track;
  const hostMember = jamSession.members.find((m) => m.socketId === jamSession.hostId);
  const lastActor = jamSession.playbackState?.updatedBy
    ? jamSession.members.find((m) => m.username === jamSession.playbackState.updatedBy)?.displayName ||
      jamSession.playbackState.updatedBy
    : null;

  return (
    <div className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden custom-scrollbar" dir="rtl">
      <div className="relative bg-gradient-to-b from-teal-950/35 via-transparent to-transparent min-h-full pb-36">
        <div className="w-full max-w-6xl mx-auto px-3 sm:px-5 md:px-6 pt-3 sm:pt-5 space-y-4 min-w-0">
          {/* Connection notice */}
          {connectionState !== 'connected' ? (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 flex items-center gap-2.5 text-xs font-bold text-amber-200">
              <WifiOff size={16} className="shrink-0" />
              <span>
                {connectionState === 'reconnecting' || connectionState === 'connecting'
                  ? 'در حال برقراری مجدد اتصال زنده به اتاق محفل...'
                  : 'اتصال زنده موقتاً قطع شده است. در حال تلاش برای بازیابی...'}
              </span>
            </div>
          ) : null}

          {/* Room Header */}
          <header className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between bg-[var(--kh-bg-surface)]/95 border border-[var(--kh-border-accent)] rounded-2xl p-3 sm:p-4 backdrop-blur-xl shadow-xl min-w-0 overflow-hidden">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
              <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] flex items-center justify-center shrink-0">
                <Radio size={20} className="text-[var(--kh-accent)]" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                  <span className="text-[11px] font-black text-[var(--kh-accent)]">
                    {jamSession.ceremonyTitle ? jamSession.ceremonyTitle : 'محفل زنده'}
                  </span>
                  {isPlaying ? (
                    <span className="flex gap-0.5 items-end h-2.5" aria-hidden>
                      <span className="w-0.5 bg-[var(--kh-accent)] h-2 animate-pulse" />
                      <span className="w-0.5 bg-[var(--kh-accent)] h-1.5 animate-pulse" />
                      <span className="w-0.5 bg-[var(--kh-accent)] h-full animate-pulse" />
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span dir="ltr" className="text-xs font-mono text-[var(--kh-text-primary)] font-bold">
                    {jamSession.id}
                  </span>
                  <span
                    className={`inline-flex text-[11px] font-bold px-2 py-0.5 rounded-md border ${
                      jamSession.isPublic
                        ? 'bg-[var(--kh-accent-soft)] text-[var(--kh-accent)] border-[var(--kh-border-accent)]'
                        : 'bg-[var(--kh-bg-elevated)] text-[var(--kh-text-secondary)] border-[var(--kh-border-default)]'
                    }`}
                  >
                    {jamSession.isPublic ? 'عمومی' : 'خصوصی'}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 w-full xl:w-auto xl:shrink-0 min-w-0">
              <button
                type="button"
                onClick={() => setIsAvailableTelpatOpen(true)}
                className="min-h-[38px] min-w-[38px] sm:min-w-0 sm:min-h-[44px] px-2 sm:px-3 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--kh-accent-soft)] hover:bg-[var(--kh-accent)]/20 text-[var(--kh-accent)] text-xs font-black border border-[var(--kh-border-accent)] transition-colors cursor-pointer"
                title="مشاهده اتاق‌های عمومی محفل"
                aria-label="اتاق‌های عمومی محفل"
              >
                <Radio size={15} className="shrink-0" />
                <span className="hidden sm:inline">اتاق‌ها</span>
              </button>

              <button
                type="button"
                onClick={() => setIsJamChatOpen((prev) => !prev)}
                className="relative min-h-[38px] min-w-[38px] sm:min-w-0 sm:min-h-[44px] px-2 sm:px-4 inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--kh-bg-elevated)] hover:bg-[var(--kh-bg-hover)] text-[var(--kh-text-primary)] text-xs font-bold border border-[var(--kh-border-default)] transition-colors cursor-pointer"
                aria-label="گفتگوی اتاق"
              >
                <MessageSquare size={16} />
                <span className="hidden sm:inline">گفتگو</span>
                {!isJamChatOpen && jamChatUnreadCount > 0 ? (
                  <span className="absolute -top-1.5 -left-1.5 inline-flex min-w-5 h-5 items-center justify-center rounded-full bg-[var(--kh-accent)] text-[#061211] text-[10px] font-black px-1.5 shadow-lg tabular-nums">
                    {jamChatUnreadCount > 99 ? '+99' : jamChatUnreadCount}
                  </span>
                ) : null}
              </button>

              <button
                type="button"
                onClick={() => void copyTelpatCode(jamSession.id)}
                className="min-h-[38px] min-w-[38px] sm:min-w-0 sm:min-h-[44px] px-2 sm:px-3 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--kh-accent)] text-[#061211] text-xs font-black hover:opacity-90 transition-opacity cursor-pointer"
                aria-label="کپی کد اتاق"
              >
                <Copy size={15} />
                <span className="hidden sm:inline">کد اتاق</span>
              </button>

              <button
                type="button"
                onClick={() => void copyTelpatInviteLink(jamSession.id)}
                className="min-h-[38px] min-w-[38px] sm:min-w-0 sm:min-h-[44px] px-2 sm:px-3 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--kh-bg-elevated)] hover:bg-[var(--kh-bg-hover)] text-[var(--kh-text-primary)] text-xs font-bold border border-[var(--kh-border-default)] transition-colors cursor-pointer"
                aria-label="کپی لینک دعوت"
              >
                <Link2 size={16} />
                <span className="hidden sm:inline">لینک</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setJamSyncBarOpen((open) => {
                    const next = !open;
                    if (next) socket?.emit('jam:offsets_poll', { jamId: jamSession.id });
                    return next;
                  });
                }}
                className={`min-h-[38px] min-w-[38px] sm:min-w-0 sm:min-h-[44px] px-2 sm:px-3 inline-flex items-center justify-center gap-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                  jamSyncBarOpen
                    ? 'bg-[var(--kh-accent-soft)] text-[var(--kh-accent)] border-[var(--kh-border-accent)]'
                    : 'bg-[var(--kh-bg-elevated)] text-[var(--kh-text-primary)] border-[var(--kh-border-default)] hover:bg-[var(--kh-bg-hover)]'
                }`}
                aria-label="همگام‌سازی پخش"
                aria-pressed={jamSyncBarOpen}
              >
                <RefreshCw size={15} />
                <span className="hidden sm:inline">همگام‌سازی</span>
              </button>

              {isJamHost ? (
                <JamControlPolicySwitcher
                  session={jamSession}
                  onSet={(policy) => {
                    socket?.emit('jam:control_policy:set', { jamId: jamSession.id, policy });
                  }}
                  onSetInvited={(usernames) => {
                    socket?.emit('jam:control_policy:set', {
                      jamId: jamSession.id,
                      policy: 'invited',
                      controllerUsernames: usernames,
                    });
                  }}
                />
              ) : null}

              {isJamHost && closeActiveTelpat ? (
                <button
                  type="button"
                  onClick={() => closeActiveTelpat()}
                  className="min-h-[38px] min-w-[38px] sm:min-w-0 sm:min-h-[44px] px-2 sm:px-3.5 inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-500/15 text-amber-200 hover:bg-amber-500 hover:text-black text-xs font-bold border border-amber-500/30 transition-colors cursor-pointer"
                  aria-label="بستن اتاق"
                >
                  <X size={16} />
                  <span className="hidden sm:inline">بستن اتاق</span>
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => {
                  leaveActiveTelpat({ silent: true });
                  setView('home');
                  toast.info('از اتاق محفل خارج شدید.');
                }}
                className="min-h-[38px] min-w-[38px] sm:min-w-0 sm:min-h-[44px] px-2 sm:px-4 inline-flex items-center justify-center gap-1.5 rounded-xl bg-red-500/10 text-red-300 hover:bg-red-500 hover:text-white text-xs font-bold border border-red-500/25 transition-colors cursor-pointer"
                aria-label="خروج از اتاق"
              >
                <X size={16} />
                <span className="hidden sm:inline">خروج</span>
              </button>
            </div>
          </header>

          {/* Offset Sync Bar */}
          {jamSyncBarOpen ? (
            <div className="rounded-xl border border-[var(--kh-border-accent)] bg-[var(--kh-bg-surface)] px-4 py-3 text-xs text-[var(--kh-text-secondary)] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-black text-[var(--kh-accent)]">
                  اختلاف زمانی پخش نسبت به میزبان (ثانیه)
                </p>
                <button
                  type="button"
                  className="text-xs font-bold text-[var(--kh-text-primary)] hover:underline cursor-pointer"
                  onClick={() => socket?.emit('jam:offsets_poll', { jamId: jamSession.id })}
                >
                  بروزرسانی
                </button>
              </div>
              {!jamOffsetSnapshot || jamOffsetSnapshot.jamId !== jamSession.id.toUpperCase() ? (
                <p className="text-[var(--kh-text-muted)] text-xs">در حال دریافت موقعیت پخش اعضا...</p>
              ) : (
                <>
                  <p className="text-[11px] text-[var(--kh-text-muted)] tabular-nums">
                    زمان فعلی میزبان: حدود {Math.round(jamOffsetSnapshot.hostProgress).toLocaleString('fa-IR')} ثانیه
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {jamOffsetSnapshot.members.map((m: any) => (
                      <span
                        key={m.username}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 border text-[11px] ${
                          user?.username === m.username
                            ? 'border-[var(--kh-border-accent)] bg-[var(--kh-accent-soft)] text-[var(--kh-text-primary)]'
                            : 'border-[var(--kh-border-subtle)] bg-[var(--kh-bg-canvas)] text-[var(--kh-text-secondary)]'
                        }`}
                      >
                        <span className="truncate max-w-[7rem] font-bold">{m.displayName}</span>
                        <span dir="ltr" className="font-mono tabular-nums shrink-0">
                          {m.deltaSec == null ? '…' : `${m.deltaSec > 0 ? '+' : ''}${m.deltaSec}s`}
                        </span>
                      </span>
                    ))}
                  </div>
                  <p className="text-[11px] text-[var(--kh-text-muted)] leading-relaxed">
                    عدد مثبت یعنی جلوتر از میزبان و عدد منفی یعنی عقب‌تر از میزبان هستید.
                  </p>
                  {canControl ? (
                    <div className="flex flex-wrap gap-2 pt-0.5">
                      <button
                        type="button"
                        className="min-h-[38px] px-3 rounded-lg bg-[var(--kh-accent-soft)] text-[var(--kh-accent)] border border-[var(--kh-border-accent)] text-xs font-bold hover:bg-[var(--kh-accent)]/20 cursor-pointer"
                        onClick={() => emitJamSyncRoom('host')}
                      >
                        همگام با میزبان
                      </button>
                      <button
                        type="button"
                        className="min-h-[38px] px-3 rounded-lg bg-[var(--kh-bg-elevated)] text-[var(--kh-text-primary)] border border-[var(--kh-border-default)] text-xs font-bold hover:bg-[var(--kh-bg-hover)] cursor-pointer"
                        onClick={() => emitJamSyncRoom('slowest')}
                      >
                        همگام با کندترین
                      </button>
                      <button
                        type="button"
                        className="min-h-[38px] px-3 rounded-lg bg-[var(--kh-bg-elevated)] text-[var(--kh-text-primary)] border border-[var(--kh-border-default)] text-xs font-bold hover:bg-[var(--kh-bg-hover)] cursor-pointer"
                        onClick={() => emitJamSyncRoom('fastest')}
                      >
                        همگام با سریع‌ترین
                      </button>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          ) : null}

          {lastActor ? (
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--kh-text-muted)] px-1">
              <span>
                آخرین تغییر توسط{' '}
                <strong className="text-[var(--kh-text-primary)]">{lastActor}</strong>
              </span>
              {jamSession.controlPolicy && jamSession.controlPolicy !== 'everyone' ? (
                <span className="inline-flex items-center gap-1 bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] text-[var(--kh-accent)] text-[11px] font-bold px-2 py-0.5 rounded-md">
                  <Lock size={11} />
                  {jamSession.controlPolicy === 'host'
                    ? 'کنترل فقط با میزبان'
                    : `افراد منتخب (${(jamSession.controllerUsernames?.length || 0).toLocaleString('fa-IR')})`}
                </span>
              ) : null}
            </div>
          ) : null}

          {/* Main grid */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 min-w-0">
            {/* Now Playing */}
            <div className={`min-w-0 lg:col-span-2 ${jamMobileTab === 'now' ? 'block' : 'hidden'} lg:block`}>
              <div className="bg-[var(--kh-bg-surface)] border border-[var(--kh-border-subtle)] rounded-2xl p-4 sm:p-5 md:p-6 relative overflow-hidden">
                {currentTrack ? (
                  <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4 sm:gap-6 min-w-0">
                    <div className="w-36 h-36 sm:w-44 sm:h-44 md:w-48 md:h-48 bg-[var(--kh-bg-elevated)] border border-[var(--kh-border-subtle)] rounded-2xl overflow-hidden shadow-xl shrink-0">
                      <img
                        src={`/api/cover?file=${encodeURIComponent(currentTrack.path)}`}
                        alt={currentTrack.title || currentTrack.name}
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    </div>
                    <div className="w-full flex-1 text-center sm:text-right min-w-0 space-y-2.5">
                      <p className="text-xs font-black text-[var(--kh-accent)]">در حال پخش در اتاق</p>
                      <h3 className="text-lg sm:text-xl md:text-2xl font-black leading-snug text-[var(--kh-text-primary)] break-words line-clamp-2">
                        {currentTrack.title || currentTrack.name}
                      </h3>
                      <button
                        type="button"
                        onClick={() => goToArtistIfKnown(currentTrack.artist || null)}
                        className="block w-full sm:w-auto text-sm text-[var(--kh-text-secondary)] hover:text-[var(--kh-text-primary)] hover:underline truncate cursor-pointer"
                      >
                        {currentTrack.artist || 'مداح نامشخص'}
                      </button>

                      {/* Inline playback controls */}
                      <div className="flex items-center justify-center sm:justify-start gap-2 pt-1">
                        <button
                          type="button"
                          disabled={!canControl}
                          onClick={() => emitJamControl('prev')}
                          className="min-h-[44px] min-w-[44px] rounded-xl bg-[var(--kh-bg-elevated)] hover:bg-[var(--kh-bg-hover)] border border-[var(--kh-border-default)] text-[var(--kh-text-primary)] flex items-center justify-center disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                          aria-label="قطعه قبلی اتاق"
                          title="قبلی"
                        >
                          <SkipForward size={18} />
                        </button>
                        <button
                          type="button"
                          disabled={!canControl}
                          onClick={() => emitJamControl(isPlaying ? 'pause' : 'play')}
                          className="min-h-[48px] px-6 rounded-xl bg-[var(--kh-accent)] hover:opacity-90 text-[#061211] font-black text-xs inline-flex items-center gap-2 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                          aria-label={isPlaying ? 'توقف پخش اتاق' : 'ادامه پخش اتاق'}
                        >
                          {isPlaying ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
                          {isPlaying ? 'توقف' : 'پخش'}
                        </button>
                        <button
                          type="button"
                          disabled={!canControl}
                          onClick={() => emitJamControl('next')}
                          className="min-h-[44px] min-w-[44px] rounded-xl bg-[var(--kh-bg-elevated)] hover:bg-[var(--kh-bg-hover)] border border-[var(--kh-border-default)] text-[var(--kh-text-primary)] flex items-center justify-center disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                          aria-label="قطعه بعدی اتاق"
                          title="بعدی"
                        >
                          <SkipBack size={18} />
                        </button>
                      </div>

                      <div className="inline-flex items-center gap-3 bg-[var(--kh-bg-canvas)] px-3 py-2 rounded-xl border border-[var(--kh-border-subtle)] mt-1">
                        <div className="w-9 h-9 rounded-full border-2 border-[var(--kh-accent)] overflow-hidden shrink-0">
                          <UserAvatar
                            profilePic={hostMember?.profilePic}
                            className="w-full h-full"
                            iconClassName="w-[55%] h-[55%]"
                          />
                        </div>
                        <div className="text-right">
                          <p className="text-[11px] font-bold text-[var(--kh-accent)]">میزبان اتاق</p>
                          <p className="text-sm font-bold text-[var(--kh-text-primary)] truncate max-w-[14rem]">
                            {jamSession.hostName}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="py-12 sm:py-16 text-center text-[var(--kh-text-muted)] flex flex-col items-center gap-3">
                    <div className="w-20 h-20 rounded-full bg-[var(--kh-bg-elevated)] flex items-center justify-center border border-[var(--kh-border-subtle)]">
                      <Disc size={38} className="opacity-50" />
                    </div>
                    <p className="text-base sm:text-lg font-bold text-[var(--kh-text-primary)]">
                      هنوز قطعه‌ای در اتاق پخش نشده
                    </p>
                    <p className="text-xs sm:text-sm max-w-sm">
                      یک نوحه را از خانه یا جستجو پخش کنید تا برای همه اعضای اتاق همزمان شروع شود.
                    </p>
                  </div>
                )}

                {/* Live Coordinated Salawat Counter & Respectful Reactions */}
                <div className="mt-5 pt-4 border-t border-[var(--kh-border-subtle)] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setSalawatPulse(true);
                        window.setTimeout(() => setSalawatPulse(false), 260);
                        onSendSalawat?.();
                      }}
                      className={`min-h-[44px] px-4 rounded-xl bg-gradient-to-l from-teal-500/20 to-emerald-500/15 hover:from-teal-500/30 hover:to-emerald-500/25 border border-[var(--kh-border-accent)] text-[var(--kh-text-primary)] inline-flex items-center gap-2.5 text-xs font-black transition-transform cursor-pointer whitespace-nowrap shrink-0 ${
                        salawatPulse ? 'scale-[0.97]' : ''
                      }`}
                    >
                      <Sparkles size={16} className="text-[var(--kh-accent)] shrink-0" />
                      <span>ذکر صلوات جمعی</span>
                      <span className="px-2 py-0.5 rounded-lg bg-[var(--kh-accent)] text-[#061211] font-black tabular-nums">
                        {Number(jamSession.salawatCount || 0).toLocaleString('fa-IR')}
                      </span>
                    </button>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          { kind: 'yahussain', label: 'یا حسین (ع)' },
                          { kind: 'dua', label: 'التماس دعا' },
                          { kind: 'yaabalfazl', label: 'یا ابوالفضل (ع)' },
                        ] as const
                      ).map((r) => (
                        <button
                          key={r.kind}
                          type="button"
                          onClick={() => onSendReaction?.(r.kind)}
                          className="min-h-[40px] px-3 rounded-xl bg-[var(--kh-bg-canvas)] hover:bg-[var(--kh-bg-hover)] border border-[var(--kh-border-subtle)] hover:border-[var(--kh-border-accent)] text-[var(--kh-text-secondary)] hover:text-[var(--kh-text-primary)] text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <HeartHandshake size={13} className="text-[var(--kh-accent)] shrink-0" />
                          {r.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {liveReactions.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5" aria-live="polite">
                      {liveReactions.slice(-5).map((burst) => (
                        <span
                          key={burst.id}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] text-[11px] font-bold text-[var(--kh-text-primary)] animate-fade-in"
                        >
                          <span className="text-[var(--kh-accent)]">{burst.label}</span>
                          <span className="text-[var(--kh-text-muted)]">· {burst.displayName}</span>
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Right column */}
            <div className="min-w-0 lg:col-span-1 space-y-4">
              {/* Mobile tabs */}
              <div className="lg:hidden sticky top-0 z-10 -mx-1 px-1 pt-1 pb-2 bg-[var(--kh-bg-canvas)]/95 backdrop-blur-sm">
                <div className="flex items-center gap-1 bg-[var(--kh-bg-surface)] rounded-xl p-1 border border-[var(--kh-border-subtle)]">
                  {([
                    { id: 'now', label: 'اکنون', icon: <Music size={14} /> },
                    {
                      id: 'members',
                      label: `اعضا (${jamSession.members.length.toLocaleString('fa-IR')})`,
                      icon: <Users size={14} />,
                    },
                    {
                      id: 'queue',
                      label: `صف (${(jamSession.queue?.length || 0).toLocaleString('fa-IR')})`,
                      icon: <Layers size={14} />,
                    },
                  ] as const).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setJamMobileTab(t.id)}
                      className={`flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 px-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        jamMobileTab === t.id
                          ? 'bg-[var(--kh-accent)] text-[#061211]'
                          : 'text-[var(--kh-text-secondary)]'
                      }`}
                    >
                      {t.icon}
                      <span className="truncate">{t.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Members */}
              <div
                className={`bg-[var(--kh-bg-surface)] border border-[var(--kh-border-subtle)] rounded-2xl p-4 sm:p-5 ${
                  jamMobileTab === 'members' ? 'block' : 'hidden'
                } lg:block`}
              >
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-xs font-black text-[var(--kh-text-secondary)] flex items-center gap-2">
                    <Users size={14} className="text-[var(--kh-accent)]" /> شرکت‌کنندگان
                  </h2>
                  <span className="bg-[var(--kh-bg-elevated)] text-[var(--kh-text-primary)] px-2 py-0.5 rounded-md text-xs font-bold tabular-nums">
                    {jamSession.members.length.toLocaleString('fa-IR')}
                  </span>
                </div>
                <div className="space-y-2">
                  {jamSession.members.map((m) => (
                    <div
                      key={m.socketId || m.username}
                      className={`flex items-center gap-3 p-2.5 rounded-xl border ${
                        m.socketId === jamSession.hostId
                          ? 'border-[var(--kh-border-accent)] bg-[var(--kh-accent-soft)]'
                          : 'border-[var(--kh-border-subtle)] bg-[var(--kh-bg-canvas)]'
                      }`}
                    >
                      <div className="w-10 h-10 rounded-full bg-[var(--kh-bg-elevated)] overflow-hidden flex items-center justify-center relative shrink-0">
                        <UserAvatar
                          profilePic={m.profilePic}
                          className="w-full h-full"
                          iconClassName="w-[50%] h-[50%]"
                        />
                        {m.socketId === jamSession.hostId ? (
                          <div className="absolute -bottom-0.5 -left-0.5 bg-[var(--kh-accent)] text-[#061211] p-0.5 rounded-full border-2 border-[var(--kh-bg-surface)]">
                            <Crown size={10} strokeWidth={3} />
                          </div>
                        ) : null}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-bold truncate text-[var(--kh-text-primary)]">
                          {m.displayName}
                        </p>
                        <p className="text-[11px] text-[var(--kh-text-muted)] font-bold">
                          {m.socketId === jamSession.hostId ? 'میزبان' : 'شنونده'}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Queue & Collaborative Suggestions */}
              <div
                className={`bg-[var(--kh-bg-surface)] border border-[var(--kh-border-subtle)] rounded-2xl p-4 sm:p-5 space-y-4 ${
                  jamMobileTab === 'queue' ? 'block' : 'hidden'
                } lg:block`}
              >
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-xs font-black text-[var(--kh-text-secondary)] flex items-center gap-2">
                      <Layers size={14} className="text-[var(--kh-accent)]" /> صف پخش اتاق
                    </h2>
                    <span className="bg-[var(--kh-bg-elevated)] text-[var(--kh-text-primary)] px-2 py-0.5 rounded-md text-xs font-bold tabular-nums">
                      {(jamSession.queue?.length || 0).toLocaleString('fa-IR')}
                    </span>
                  </div>
                  {(jamSession.queue || []).length === 0 ? (
                    <p className="text-xs text-[var(--kh-text-muted)]">صف پخش فعلاً خالی است.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-[40vh] overflow-y-auto custom-scrollbar pl-1">
                      {(jamSession.queue || []).slice(0, 50).map((t, i) => (
                        <div
                          key={`${t.path}-${i}`}
                          className="flex items-center gap-2.5 p-2 rounded-xl bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-subtle)]"
                        >
                          <div className="w-9 h-9 rounded-lg bg-[var(--kh-bg-elevated)] overflow-hidden shrink-0">
                            <img
                              src={`/api/cover?file=${encodeURIComponent(t.path)}`}
                              alt=""
                              className="w-full h-full object-cover"
                              referrerPolicy="no-referrer"
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                              }}
                            />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-bold text-[var(--kh-text-primary)] truncate">
                              {t.title || t.name}
                            </p>
                            <div className="flex items-center gap-2 text-[11px] text-[var(--kh-text-muted)]">
                              <button
                                type="button"
                                className="hover:text-[var(--kh-text-primary)] truncate max-w-full cursor-pointer"
                                onClick={() => goToArtistIfKnown(t.artist || null)}
                              >
                                {t.artist || 'مداح نامشخص'}
                              </button>
                              {t.addedByDisplayName ? (
                                <span className="truncate opacity-75">· پیشنهاد {t.addedByDisplayName}</span>
                              ) : null}
                            </div>
                          </div>
                          {canControl ? (
                            <button
                              type="button"
                              onClick={() => emitRemoveFromQueue(i)}
                              className="min-h-[38px] min-w-[38px] rounded-lg hover:bg-red-500/15 text-[var(--kh-text-muted)] hover:text-red-300 flex items-center justify-center shrink-0 cursor-pointer"
                              aria-label={`حذف ${t.title || t.name} از صف`}
                            >
                              <Trash2 size={14} />
                            </button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Collaborative Track Suggestion Picker & Voting List */}
                <div className="pt-3 border-t border-[var(--kh-border-subtle)] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-black text-[var(--kh-text-secondary)]">
                      پیشنهاد نوای شنوندگان
                    </h3>
                    {isJamHost && onSetSuggestionPolicy ? (
                      <div className="inline-flex rounded-lg bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-subtle)] p-0.5 text-[11px] font-bold">
                        <button
                          type="button"
                          onClick={() => onSetSuggestionPolicy('auto')}
                          className={`px-2 py-1 rounded-md transition-colors cursor-pointer ${
                            (jamSession.suggestionPolicy || 'auto') === 'auto'
                              ? 'bg-[var(--kh-accent)] text-[#061211]'
                              : 'text-[var(--kh-text-muted)] hover:text-[var(--kh-text-primary)]'
                          }`}
                        >
                          افزودن خودکار
                        </button>
                        <button
                          type="button"
                          onClick={() => onSetSuggestionPolicy('manual')}
                          className={`px-2 py-1 rounded-md transition-colors cursor-pointer ${
                            jamSession.suggestionPolicy === 'manual'
                              ? 'bg-[var(--kh-accent)] text-[#061211]'
                              : 'text-[var(--kh-text-muted)] hover:text-[var(--kh-text-primary)]'
                          }`}
                        >
                          تأیید میزبان
                        </button>
                      </div>
                    ) : (
                      <span className="text-[11px] text-[var(--kh-text-muted)]">
                        {jamSession.suggestionPolicy === 'manual' ? 'با تأیید میزبان' : 'حداکثر ۲ نوا'}
                      </span>
                    )}
                  </div>

                  {onSuggestTrack ? (
                    <div className="space-y-2">
                      <div className="relative">
                        <Search
                          size={14}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--kh-text-muted)]"
                          aria-hidden
                        />
                        <input
                          type="search"
                          value={suggestQuery}
                          onChange={(e) => setSuggestQuery(e.target.value)}
                          placeholder="جستجوی نوا یا مداح برای پیشنهاد..."
                          className="w-full min-h-[40px] rounded-xl bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] pr-9 pl-3 text-xs text-[var(--kh-text-primary)] placeholder:text-[var(--kh-text-muted)] focus:border-[var(--kh-accent)] outline-none"
                        />
                      </div>

                      {suggestMatches.length > 0 ? (
                        <div className="rounded-xl border border-[var(--kh-border-accent)] bg-[var(--kh-bg-canvas)] divide-y divide-[var(--kh-border-subtle)] max-h-48 overflow-y-auto custom-scrollbar">
                          {suggestMatches.map((track) => (
                            <div
                              key={track.path}
                              className="px-2.5 py-2 flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-[var(--kh-text-primary)] truncate">
                                  {track.title || track.name}
                                </p>
                                <p className="text-[11px] text-[var(--kh-text-muted)] truncate">
                                  {track.artist || 'مداح نامشخص'}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={async () => {
                                  await onSuggestTrack(track);
                                  setSuggestQuery('');
                                }}
                                className="min-h-[34px] px-2.5 rounded-lg bg-[var(--kh-accent-soft)] hover:bg-[var(--kh-accent)] text-[var(--kh-accent)] hover:text-[#061211] border border-[var(--kh-border-accent)] text-[11px] font-black inline-flex items-center gap-1 shrink-0 cursor-pointer whitespace-nowrap"
                              >
                                <Plus size={12} /> پیشنهاد
                              </button>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {(jamSession.suggestedQueue || []).length > 0 ? (
                    <div className="space-y-1.5 max-h-60 overflow-y-auto custom-scrollbar pl-1">
                      {(jamSession.suggestedQueue || []).map((item) => {
                        const myVote = Boolean(user?.username && item.votes.includes(user.username));
                        const isMine = Boolean(user?.username && item.suggestedByUsername === user.username);
                        return (
                          <div
                            key={item.id}
                            className="p-2.5 rounded-xl bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-subtle)] flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold text-[var(--kh-text-primary)] truncate">
                                {item.track.title || item.track.name}
                              </p>
                              <p className="text-[11px] text-[var(--kh-text-muted)] truncate">
                                {item.track.artist || 'مداح نامشخص'} · {item.suggestedByDisplayName}
                              </p>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => onVoteSuggestion?.(item.id)}
                                className={`min-h-[34px] px-2 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 tabular-nums cursor-pointer ${
                                  myVote
                                    ? 'bg-[var(--kh-accent-soft)] border-[var(--kh-border-accent)] text-[var(--kh-accent)]'
                                    : 'bg-[var(--kh-bg-surface)] border-[var(--kh-border-subtle)] text-[var(--kh-text-secondary)] hover:text-[var(--kh-text-primary)]'
                                }`}
                                aria-label="حمایت از این پیشنهاد"
                              >
                                <ThumbsUp size={12} />
                                {item.votes.length.toLocaleString('fa-IR')}
                              </button>
                              {canControl ? (
                                <button
                                  type="button"
                                  onClick={() => onResolveSuggestion?.(item.id, 'approve')}
                                  className="min-h-[34px] min-w-[34px] rounded-lg bg-emerald-500/15 hover:bg-emerald-500 text-emerald-300 hover:text-black border border-emerald-500/30 flex items-center justify-center cursor-pointer"
                                  title="افزودن به صف"
                                  aria-label="تأیید و افزودن به صف"
                                >
                                  <Check size={14} />
                                </button>
                              ) : null}
                              {canControl || isMine ? (
                                <button
                                  type="button"
                                  onClick={() => onResolveSuggestion?.(item.id, 'reject')}
                                  className="min-h-[34px] min-w-[34px] rounded-lg hover:bg-red-500/15 text-[var(--kh-text-muted)] hover:text-red-300 flex items-center justify-center cursor-pointer"
                                  title="حذف پیشنهاد"
                                  aria-label="حذف پیشنهاد"
                                >
                                  <X size={14} />
                                </button>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Chat Drawer */}
        <aside
          className={
            'fixed z-[85] bg-[var(--kh-bg-elevated)]/98 backdrop-blur-xl shadow-2xl ' +
            'transform transition-[transform,height] duration-300 ease-out border-[var(--kh-border-default)] ' +
            'top-auto bottom-0 left-0 right-0 rounded-t-3xl border-t ' +
            (jamChatMobileExpanded
              ? 'h-[100dvh] max-h-[100dvh] rounded-none md:h-auto md:max-h-none '
              : 'h-[min(70vh,30rem)] max-h-[70vh] ') +
            'md:top-0 md:bottom-24 md:right-auto md:left-0 md:w-[22rem] md:rounded-none md:rounded-r-2xl md:border-r md:border-t-0 ' +
            (isJamDrawerActive
              ? 'translate-y-0 md:translate-y-0 md:translate-x-0 '
              : 'translate-y-full md:translate-y-0 md:-translate-x-full ') +
            (isJamDrawerActive ? '' : 'pointer-events-none')
          }
          aria-hidden={!isJamDrawerActive}
        >
          <div className="h-full flex flex-col">
            <div
              className="shrink-0 px-4 pt-[max(0.75rem,env(safe-area-inset-top,0px)+0.5rem)] pb-3 border-b border-[var(--kh-border-subtle)] bg-[var(--kh-bg-surface)]"
              onTouchStart={(e) => {
                if (window.matchMedia('(min-width: 768px)').matches) return;
                jamChatDragStartY.current = e.touches[0].clientY;
              }}
              onTouchMove={(e) => {
                if (jamChatDragStartY.current == null) return;
                const dy = jamChatDragStartY.current - e.touches[0].clientY;
                if (dy > 48) setJamChatMobileExpanded(true);
              }}
              onTouchEnd={() => {
                jamChatDragStartY.current = null;
              }}
            >
              <div className="md:hidden flex flex-col items-center pb-2">
                <span className="w-10 h-1 rounded-full bg-white/20 mb-1.5" aria-hidden />
                <p className="text-[11px] text-[var(--kh-text-muted)] text-center">
                  برای تمام‌صفحه کردن گفتگو به بالا بکشید
                </p>
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex items-center gap-2.5">
                  <span className="w-9 h-9 rounded-xl bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] flex items-center justify-center text-[var(--kh-accent)]">
                    <MessageSquare size={16} />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[11px] font-black text-[var(--kh-accent)]">گفتگوی محفل</p>
                    <p className="text-sm font-bold text-[var(--kh-text-primary)] truncate">
                      اتاق <span dir="ltr" className="font-mono">{jamSession.id}</span>
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    className="md:hidden min-h-[44px] min-w-[44px] rounded-xl hover:bg-[var(--kh-bg-hover)] text-[var(--kh-text-secondary)] text-[11px] font-bold flex items-center justify-center cursor-pointer"
                    onClick={() => setJamChatMobileExpanded((v) => !v)}
                    aria-label={jamChatMobileExpanded ? 'کوچک کردن گفتگو' : 'تمام‌صفحه کردن گفتگو'}
                  >
                    {jamChatMobileExpanded ? 'کوچک' : 'کامل'}
                  </button>
                  <button
                    type="button"
                    className="min-h-[44px] min-w-[44px] rounded-xl hover:bg-[var(--kh-bg-hover)] text-[var(--kh-text-secondary)] hover:text-[var(--kh-text-primary)] flex items-center justify-center cursor-pointer"
                    onClick={() => setIsJamChatOpen(false)}
                    aria-label="بستن کشوی گفتگو"
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>
            </div>

            <div className="relative flex-1 min-h-0 flex flex-col">
              <div
                ref={jamChatListRef}
                onScroll={handleJamChatScroll}
                className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-3 py-3 space-y-2.5"
              >
                {jamChatMessages.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[var(--kh-border-default)] bg-[var(--kh-bg-surface)] p-4 text-xs text-[var(--kh-text-muted)] text-center">
                    هنوز پیامی ارسال نشده است. اولین پیام را بفرستید.
                  </div>
                ) : (
                  jamChatMessages.map((message) => {
                    if (message.kind === 'system') {
                      if (message.actorUsername && message.actorUsername === user?.username) return null;
                      return (
                        <div key={message.id} className="flex justify-center">
                          <div className="text-[11px] text-[var(--kh-accent)] bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] px-3 py-1 rounded-full max-w-[92%] text-center">
                            {message.body}
                            <span className="mr-2 opacity-60 tabular-nums">
                              {new Date(message.createdAt).toLocaleTimeString('fa-IR', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                        </div>
                      );
                    }
                    const isMe = message.authorUsername === user?.username;
                    return (
                      <div key={message.id} className={`flex flex-col ${isMe ? 'items-start' : 'items-end'}`}>
                        <div
                          className={`max-w-[85%] rounded-2xl px-3.5 py-2 ${
                            isMe
                              ? 'bg-[var(--kh-accent)] text-[#061211] rounded-br-md'
                              : 'bg-[var(--kh-bg-surface)] text-[var(--kh-text-primary)] border border-[var(--kh-border-subtle)] rounded-bl-md'
                          }`}
                        >
                          {message.replyTo ? (
                            <div
                              className={`mb-2 p-1.5 rounded-lg text-[11px] border-r-2 leading-tight ${
                                isMe
                                  ? 'bg-black/10 border-black/30 text-black/75'
                                  : 'bg-[var(--kh-bg-elevated)] border-[var(--kh-accent)] text-[var(--kh-text-secondary)]'
                              }`}
                            >
                              <p className="font-bold mb-0.5 opacity-80">{message.replyTo.authorDisplayName}</p>
                              <p className="line-clamp-1">{message.replyTo.body}</p>
                            </div>
                          ) : null}
                          {!isMe ? (
                            <p className="text-[11px] font-black text-[var(--kh-accent)] mb-0.5">
                              {message.authorDisplayName}
                            </p>
                          ) : null}
                          <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{message.body}</p>
                          <div
                            className={`flex items-center justify-between gap-2 mt-1 ${
                              isMe ? 'text-black/60' : 'text-[var(--kh-text-muted)]'
                            }`}
                          >
                            <p className="text-[10px] tabular-nums">
                              {new Date(message.createdAt).toLocaleTimeString('fa-IR', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </p>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  void navigator.clipboard?.writeText(message.body).then(
                                    () => toast.success('پیام کپی شد'),
                                    () => toast.error('کپی انجام نشد'),
                                  );
                                }}
                                className="p-1 rounded hover:bg-black/10 cursor-pointer"
                                title="کپی پیام"
                                aria-label="کپی پیام"
                              >
                                <Copy size={12} />
                              </button>
                              <button
                                type="button"
                                onClick={() => setJamReplyingTo(message)}
                                className="text-[11px] font-bold inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-black/10 cursor-pointer"
                              >
                                <Reply size={12} /> پاسخ
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {jamChatShowJumpFab ? (
                <button
                  type="button"
                  onClick={() => {
                    scrollJamChatToBottom('smooth');
                    setJamChatShowJumpFab(false);
                  }}
                  className="absolute bottom-3 left-3 z-10 min-h-[38px] inline-flex items-center gap-1.5 rounded-full bg-[var(--kh-accent)] text-[#061211] px-3 text-xs font-black shadow-lg cursor-pointer"
                  aria-label="پرش به آخرین پیام‌ها"
                >
                  <ChevronDown size={14} />
                  آخرین پیام‌ها
                </button>
              ) : null}
            </div>

            {/* Composer */}
            <div className="shrink-0 border-t border-[var(--kh-border-subtle)] bg-[var(--kh-bg-surface)]">
              {jamReplyingTo ? (
                <div className="px-3 py-2 bg-[var(--kh-accent-soft)] border-b border-[var(--kh-border-subtle)] flex items-center justify-between gap-2">
                  <div className="flex-1 min-w-0 border-r-2 border-[var(--kh-accent)] pr-2">
                    <p className="text-[11px] font-black text-[var(--kh-accent)]">
                      در پاسخ به {jamReplyingTo.authorDisplayName}
                    </p>
                    <p className="text-xs text-[var(--kh-text-secondary)] truncate">{jamReplyingTo.body}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setJamReplyingTo(null)}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center text-[var(--kh-text-muted)] hover:text-[var(--kh-text-primary)] cursor-pointer"
                    aria-label="لغو پاسخ"
                  >
                    <X size={15} />
                  </button>
                </div>
              ) : null}
              <form
                onSubmit={submitJamChat}
                className="px-3 pt-2 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] flex items-center gap-2"
              >
                <input
                  value={jamChatDraft}
                  onChange={(e) => setJamChatDraft(e.target.value)}
                  placeholder={jamChatSending ? 'در حال ارسال...' : 'پیامی برای اتاق بنویسید...'}
                  disabled={jamChatSending}
                  className="flex-1 min-h-[44px] bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-xl px-3.5 text-sm text-[var(--kh-text-primary)] placeholder:text-[var(--kh-text-muted)] focus:border-[var(--kh-accent)] outline-none disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={!jamChatDraft.trim() || jamChatSending}
                  className="min-h-[44px] min-w-[44px] shrink-0 bg-[var(--kh-accent)] hover:opacity-90 disabled:opacity-40 text-[#061211] rounded-xl inline-flex items-center justify-center cursor-pointer disabled:cursor-not-allowed"
                  aria-label="ارسال پیام"
                >
                  {jamChatSending ? (
                    <span className="w-4 h-4 border-2 border-[#061211] border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <Send size={18} />
                  )}
                </button>
              </form>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
