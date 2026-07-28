import React from 'react';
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
  Lock 
} from 'lucide-react';
import { motion } from 'motion/react';
import type { Track, JamSession, JamChatMessage, KhimeUser } from '../../types';
import { CoverMosaic } from '../tracks/CoverMosaic';
import { UserAvatar } from '../UserAvatar';
import { JamControlPolicySwitcher } from '../jam/JamControlPolicySwitcher';

type JamViewProps = {
  jamSession: JamSession | null;
  isJamHost: boolean;
  isJamChatOpen: boolean;
  setIsJamChatOpen: React.Dispatch<React.SetStateAction<boolean>>;
  jamChatUnreadCount: number;
  copyTelpatCode: (code: string) => Promise<void>;
  copyTelpatInviteLink: (code: string) => Promise<void>;
  jamSyncBarOpen: boolean;
  setJamSyncBarOpen: React.Dispatch<React.SetStateAction<boolean>>;
  socket: any;
  leaveActiveTelpat: (opts?: { silent?: boolean }) => void;
  setView: (v: any) => void;
  toast: any;
  jamOffsetSnapshot: any;
  user: KhimeUser | null;
  emitJamSyncRoom: (mode: 'host' | 'slowest' | 'fastest') => void;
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
  isJamChatOpen,
  setIsJamChatOpen,
  jamChatUnreadCount,
  copyTelpatCode,
  copyTelpatInviteLink,
  jamSyncBarOpen,
  setJamSyncBarOpen,
  socket,
  leaveActiveTelpat,
  setView,
  toast,
  jamOffsetSnapshot,
  user,
  emitJamSyncRoom,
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

  return (
    <div className="flex-1 animate-in fade-in duration-300 overflow-y-auto custom-scrollbar">
      <div className="relative bg-gradient-to-b from-teal-900/30 via-teal-950/10 to-transparent min-h-full pb-32">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 md:px-8 pt-4 sm:pt-6 md:pt-8 space-y-4 sm:space-y-6">
          {/* Compact header */}
          <header className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between bg-black/40 border border-teal-500/20 rounded-2xl p-3 sm:p-4 backdrop-blur-xl shadow-xl">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-gradient-to-br from-teal-400 to-teal-600 flex items-center justify-center shadow-lg shrink-0">
                <Users size={22} className="text-black" fill="black" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 mb-0.5">
                  <span className="text-[10px] uppercase tracking-[0.2em] font-black text-teal-300">Live Telpat</span>
                  {jamSession?.playbackState?.isPlaying && (
                    <span className="flex gap-0.5 items-end h-2">
                      <span className="w-0.5 bg-teal-500 h-2 animate-[y-bounce_0.8s_ease-in-out_infinite]"></span>
                      <span className="w-0.5 bg-teal-500 h-1.5 animate-[y-bounce_0.8s_ease-in-out_0.15s_infinite]"></span>
                      <span className="w-0.5 bg-teal-500 h-full animate-[y-bounce_0.8s_ease-in-out_0.3s_infinite]"></span>
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono text-white/90 truncate">{jamSession?.id}</span>
                  <span className={`hidden sm:inline-flex text-[10px] uppercase font-bold px-2 py-0.5 rounded-md border ${jamSession?.isPublic ? 'bg-teal-500/10 text-teal-300 border-teal-500/30' : 'bg-gray-500/10 text-gray-400 border-gray-500/20'}`}>
                    {jamSession?.isPublic ? 'Public' : 'Private'}
                  </span>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2 w-full lg:w-auto lg:max-w-none lg:shrink-0">
              <button
                type="button"
                onClick={() => setIsAvailableTelpatOpen(true)}
                className="telpat-public-blink h-10 px-2.5 sm:px-3 inline-flex items-center justify-center gap-1.5 rounded-full sm:rounded-xl bg-teal-500/15 hover:bg-teal-500/25 text-white text-[10px] sm:text-xs font-black uppercase tracking-tight border border-teal-400/40 transition-colors"
                title="Browse public Telpats"
              >
                <Radio size={15} className="text-teal-200 shrink-0" />
                <span className="leading-none">Public</span>
              </button>
              <button
                type="button"
                onClick={() => setIsJamChatOpen((prev) => !prev)}
                className="relative w-10 h-10 sm:w-auto sm:h-auto sm:px-4 sm:py-2 inline-flex items-center justify-center gap-2 rounded-full sm:rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold border border-white/10 transition-colors"
                aria-label="تغییر وضعیت گفتگو"
              >
                <MessageSquare size={16} />
                <span className="hidden sm:inline">Chat</span>
                {!isJamChatOpen && jamChatUnreadCount > 0 ? (
                  <span className="absolute -top-1.5 -right-1.5 inline-flex min-w-5 h-5 items-center justify-center rounded-full bg-teal-500 text-black text-[10px] font-black px-1.5 shadow-lg">
                    {jamChatUnreadCount > 99 ? '99+' : jamChatUnreadCount}
                  </span>
                ) : null}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!jamSession?.id) return;
                  void copyTelpatCode(jamSession.id);
                }}
                className="w-10 h-10 sm:w-auto sm:h-auto sm:px-3 sm:py-2 inline-flex items-center justify-center gap-1.5 rounded-full sm:rounded-xl bg-white text-black text-xs font-bold transition-transform active:scale-95"
                aria-label="کپی کد تِلپَت"
              >
                <Copy size={16} />
                <span className="hidden sm:inline">Code</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!jamSession?.id) return;
                  void copyTelpatInviteLink(jamSession.id);
                }}
                className="w-10 h-10 sm:w-auto sm:h-auto sm:px-3 sm:py-2 inline-flex items-center justify-center gap-1.5 rounded-full sm:rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold border border-white/10 transition-colors"
                aria-label="کپی لینک دعوت"
              >
                <Link2 size={16} />
                <span className="hidden sm:inline">Link</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!jamSession) return;
                  setJamSyncBarOpen((open) => {
                    const next = !open;
                    if (next) socket.emit('jam:offsets_poll', { jamId: jamSession.id });
                    return next;
                  });
                }}
                className={`w-10 h-10 sm:w-auto sm:h-auto sm:px-3 sm:py-2 inline-flex items-center justify-center gap-1.5 rounded-full sm:rounded-xl text-xs font-bold border transition-colors ${
                  jamSyncBarOpen
                    ? 'bg-teal-500/20 text-teal-200 border-teal-400/40'
                    : 'bg-white/5 text-white border-white/10 hover:bg-white/10'
                }`}
                aria-label="همگام‌سازی پخش"
                aria-pressed={jamSyncBarOpen}
              >
                <RefreshCw size={16} />
                <span className="hidden sm:inline">Sync</span>
              </button>
              {isJamHost && jamSession ? (
                <JamControlPolicySwitcher
                  session={jamSession}
                  onSet={(policy) => {
                    if (!jamSession) return;
                    socket.emit('jam:control_policy:set', { jamId: jamSession.id, policy });
                  }}
                  onSetInvited={(usernames) => {
                    if (!jamSession) return;
                    socket.emit('jam:control_policy:set', {
                      jamId: jamSession.id,
                      policy: 'invited',
                      controllerUsernames: usernames,
                    });
                  }}
                />
              ) : null}
              <button 
                type="button"
                onClick={() => {
                  leaveActiveTelpat({ silent: true });
                  setView('home');
                  toast.info('Left Telpat Session');
                }}
                className="w-10 h-10 sm:w-auto sm:h-auto sm:px-4 sm:py-2 inline-flex items-center justify-center gap-2 rounded-full sm:rounded-xl bg-red-500/10 text-red-400 hover:bg-red-500 hover:text-white text-xs font-bold border border-red-500/20 transition-colors"
                aria-label="خروج"
              >
                <X size={16} />
                <span className="hidden sm:inline">Leave</span>
              </button>
            </div>
          </header>

          {jamSyncBarOpen && jamSession ? (
            <div className="rounded-xl border border-teal-500/25 bg-black/45 px-3 py-2.5 backdrop-blur-sm text-[11px] text-gray-300 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[10px] uppercase tracking-wider font-black text-teal-400/90">
                  Offset vs host (seconds)
                </p>
                <button
                  type="button"
                  className="text-[10px] font-bold text-white/70 hover:text-white underline-offset-2 hover:underline"
                  onClick={() => socket.emit('jam:offsets_poll', { jamId: jamSession.id })}
                >
                  Refresh
                </button>
              </div>
              {!jamOffsetSnapshot || jamOffsetSnapshot.jamId !== jamSession.id.toUpperCase() ? (
                <p className="text-gray-500 italic text-[11px]">Collecting positions…</p>
              ) : (
                <>
                  <p className="text-[10px] text-gray-500 font-mono">
                    Host playback ~{Math.round(jamOffsetSnapshot.hostProgress)}s
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {jamOffsetSnapshot.members.map((m: any) => (
                      <span
                        key={m.username}
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 border text-[10px] ${
                          user?.username === m.username
                            ? 'border-teal-400/50 bg-teal-500/15 text-teal-100'
                            : 'border-white/10 bg-white/5 text-gray-200'
                        }`}
                      >
                        <span className="truncate max-w-[7rem] font-bold">{m.displayName}</span>
                        <span className="font-mono tabular-nums shrink-0">
                          {m.deltaSec == null ? '…' : `${m.deltaSec > 0 ? '+' : ''}${m.deltaSec}s`}
                        </span>
                      </span>
                    ))}
                  </div>
                  <p className="text-[10px] text-gray-500 leading-snug">
                    Positive = you are ahead of the host clock; negative = behind. Use align to pull everyone to one timeline.
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    <button
                      type="button"
                      className="px-2.5 py-1 rounded-lg bg-teal-500/20 text-teal-100 border border-teal-500/30 text-[10px] font-black uppercase tracking-wide hover:bg-teal-500/30"
                      onClick={() => emitJamSyncRoom('host')}
                    >
                      Match host
                    </button>
                    <button
                      type="button"
                      className="px-2.5 py-1 rounded-lg bg-white/5 text-gray-200 border border-white/10 text-[10px] font-black uppercase tracking-wide hover:bg-white/10"
                      onClick={() => emitJamSyncRoom('slowest')}
                    >
                      Match slowest
                    </button>
                    <button
                      type="button"
                      className="px-2.5 py-1 rounded-lg bg-white/5 text-gray-200 border border-white/10 text-[10px] font-black uppercase tracking-wide hover:bg-white/10"
                      onClick={() => emitJamSyncRoom('fastest')}
                    >
                      Match fastest
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : null}

          {jamSession?.playbackState?.updatedBy ? (
            <p className="text-[11px] text-teal-200/70 px-1">
              Last action by <span className="font-bold text-white">
                {jamSession.members.find((m) => m.username === jamSession.playbackState.updatedBy)?.displayName || jamSession.playbackState.updatedBy}
              </span>
              {jamSession.controlPolicy && jamSession.controlPolicy !== 'everyone' ? (
                <span className="ml-2 inline-flex items-center gap-1 bg-teal-500/10 border border-teal-400/20 text-teal-200 text-[10px] uppercase tracking-wider font-black px-1.5 py-0.5 rounded-full">
                  <Lock size={10} /> {jamSession.controlPolicy === 'host' ? 'Host only' : `Invited (${jamSession.controllerUsernames?.length || 0})`}
                </span>
              ) : null}
            </p>
          ) : null}

          {/* Desktop: 2 columns. Mobile: tabs */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
            {/* Now Playing hero */}
            <div className={`lg:col-span-2 ${jamMobileTab === 'now' ? 'block' : 'hidden'} lg:block`}>
              <div className="bg-[#181818]/60 border border-white/5 rounded-2xl sm:rounded-3xl p-4 sm:p-6 md:p-8 backdrop-blur-sm relative overflow-hidden">
                <div className="absolute top-0 right-0 w-48 sm:w-64 h-48 sm:h-64 bg-teal-500/10 blur-[100px] rounded-full pointer-events-none -z-10"></div>
                {jamSession?.playbackState?.track ? (
                  <div className="flex flex-col md:flex-row items-center md:items-start gap-5 md:gap-8">
                    <div className="w-40 h-40 sm:w-48 sm:h-48 md:w-56 md:h-56 bg-[#282828] rounded-2xl overflow-hidden shadow-2xl relative shrink-0">
                      <img 
                        src={`/api/cover?file=${encodeURIComponent(jamSession.playbackState.track.path)}`} 
                        alt="" 
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                        onError={(e) => { e.currentTarget.style.display = 'none'; }}
                      />
                    </div>
                    <div className="flex-1 text-center md:text-left min-w-0">
                      <p className="text-[10px] uppercase tracking-[0.2em] font-black text-teal-300 mb-2">Now playing</p>
                      <h3 className="text-xl sm:text-2xl md:text-4xl font-black leading-tight mb-1 sm:mb-2 truncate">{jamSession.playbackState.track.title || jamSession.playbackState.track.name}</h3>
                      <button
                        type="button"
                        onClick={() => goToArtistIfKnown(jamSession.playbackState.track?.artist || null)}
                        className="hidden md:inline-block text-sm sm:text-base md:text-lg text-gray-400 mb-4 sm:mb-6 truncate max-w-full min-w-0 text-left hover:text-white hover:underline"
                      >
                        {jamSession.playbackState.track.artist || 'Unknown Artist'}
                      </button>
                      <p className="md:hidden text-sm sm:text-base text-gray-400 mb-4 sm:mb-6 truncate max-w-full w-full">
                        {jamSession.playbackState.track.artist || 'Unknown Artist'}
                      </p>
                      <div className="inline-flex items-center gap-3 bg-black/40 px-3 py-2 rounded-xl border border-white/5">
                        <div className="w-9 h-9 rounded-full border-2 border-teal-500 overflow-hidden shrink-0">
                          <UserAvatar
                            profilePic={jamSession.members.find((m: any) => m.socketId === jamSession.hostId)?.profilePic}
                            className="w-full h-full"
                            iconClassName="w-[55%] h-[55%]"
                          />
                        </div>
                        <div className="text-left">
                          <p className="text-[10px] uppercase text-teal-400 font-bold tracking-wider">Host is playing</p>
                          <p className="text-sm font-bold text-white leading-tight truncate max-w-[14rem]">{jamSession.hostName}</p>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="py-12 sm:py-16 text-center text-gray-400 flex flex-col items-center gap-4">
                    <div className="w-20 h-20 rounded-full bg-white/5 flex items-center justify-center border border-white/10">
                      <Disc size={40} className="opacity-40" />
                    </div>
                    <div>
                      <p className="text-base sm:text-lg font-bold text-white mb-1">Silence in the room</p>
                      <p className="text-xs sm:text-sm">The host hasn't played anything yet.</p>
                    </div>
                  </div>
                )}
              </div>
            </div>
             
            {/* Right column / tab */}
            <div className="lg:col-span-1 space-y-4 sm:space-y-6">
              {/* Mobile tab strip */}
              <div className="lg:hidden sticky top-0 z-10 -mx-1 px-1 pt-1 pb-2 bg-gradient-to-b from-[#121212] via-[#121212]/95 to-transparent">
                <div className="flex items-center gap-1 bg-white/5 rounded-xl p-1 border border-white/10">
                  {([
                    { id: 'now', label: 'اکنون', icon: <Music size={14} /> },
                    { id: 'members', label: `اعضا · ${(jamSession?.members?.length || 0).toLocaleString('fa-IR')}`, icon: <Users size={14} /> },
                    { id: 'queue', label: `صف · ${(jamSession?.queue?.length || 0).toLocaleString('fa-IR')}`, icon: <Layers size={14} /> },
                  ] as const).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setJamMobileTab(t.id)}
                      className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2 py-2 rounded-lg text-[11px] font-black uppercase tracking-wider transition-colors ${jamMobileTab === t.id ? 'bg-teal-500 text-black shadow' : 'text-gray-300'}`}
                    >
                      {t.icon}
                      <span className="truncate">{t.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Members panel */}
              <div className={`bg-[#181818]/60 border border-white/5 rounded-2xl sm:rounded-3xl p-4 sm:p-5 backdrop-blur-sm ${jamMobileTab === 'members' ? 'block' : 'hidden'} lg:block`}>
                <div className="flex items-center justify-between mb-3 sm:mb-4">
                  <h2 className="text-xs font-black uppercase text-gray-400 tracking-widest flex items-center gap-2">
                    <Users size={14} /> Participants
                  </h2>
                  <span className="bg-white/10 text-white px-2 py-0.5 rounded-full text-[11px] font-bold">{jamSession?.members?.length || 0}</span>
                </div>
                <div className="space-y-2">
                  {jamSession?.members?.map((m: any) => (
                    <div key={m.socketId} className={`flex items-center gap-3 bg-black/40 p-2.5 rounded-xl border ${m.socketId === jamSession.hostId ? 'border-teal-500/30 bg-teal-500/5' : 'border-white/5'}`}>
                      <div className="w-10 h-10 rounded-full bg-[#282828] overflow-hidden flex items-center justify-center relative shrink-0">
                        <UserAvatar profilePic={m.profilePic} className="w-full h-full" iconClassName="w-[50%] h-[50%]" />
                        {m.socketId === jamSession.hostId && (
                          <div className="absolute -bottom-1 -right-1 bg-teal-500 text-black p-0.5 rounded-full border-2 border-[#181818]">
                            <Crown size={10} strokeWidth={4} />
                          </div>
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-bold truncate text-white">{m.displayName}</p>
                        <p className="text-[10px] text-gray-400 uppercase font-bold tracking-wider">{m.socketId === jamSession.hostId ? 'Host' : 'Listener'}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Queue panel */}
              <div className={`bg-[#181818]/60 border border-white/5 rounded-2xl sm:rounded-3xl p-4 sm:p-5 backdrop-blur-sm ${jamMobileTab === 'queue' ? 'block' : 'hidden'} lg:block`}>
                <div className="flex items-center justify-between mb-3 sm:mb-4">
                  <h2 className="text-xs font-black uppercase text-gray-400 tracking-widest flex items-center gap-2">
                    <Layers size={14} /> صف پخش
                  </h2>
                  <span className="bg-white/10 text-white px-2 py-0.5 rounded-full text-[11px] font-bold">{jamSession?.queue?.length || 0}</span>
                </div>
                {(jamSession?.queue || []).length === 0 ? (
                  <p className="text-xs text-gray-500 italic">صف خالی است.</p>
                ) : (
                  <div className="space-y-1.5 max-h-[60vh] overflow-y-auto custom-scrollbar pr-1">
                    {(jamSession?.queue || []).slice(0, 30).map((t: any, i: number) => (
                      <div key={`${t.path}-${i}`} className="flex items-center gap-3 p-2 rounded-lg bg-black/30">
                        <div className="w-9 h-9 rounded-md bg-[#282828] overflow-hidden shrink-0">
                          <img src={`/api/cover?file=${encodeURIComponent(t.path)}`} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-bold truncate">{t.title || t.name}</p>
                          <span className="md:hidden text-[10px] text-gray-400 truncate max-w-full block">
                            {t.artist || 'Unknown Artist'}
                          </span>
                          <button
                            type="button"
                            className="hidden md:inline text-[10px] text-gray-400 truncate max-w-full text-left hover:text-white hover:underline"
                            onClick={() => goToArtistIfKnown(t.artist || null)}
                          >
                            {t.artist || 'Unknown Artist'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Sidebar chat drawer */}
        <aside
          className={
            'fixed z-[85] bg-[#0f0f0f]/97 backdrop-blur-xl shadow-2xl ' +
            'transform transition-[transform,height] duration-300 ease-out border-white/10 ' +
            'top-auto bottom-0 left-0 right-0 rounded-t-3xl border-t ' +
            (jamChatMobileExpanded
              ? 'h-[100dvh] max-h-[100dvh] rounded-none md:h-auto md:max-h-none '
              : 'h-[min(70vh,30rem)] max-h-[70vh] ') +
            'md:top-0 md:bottom-24 md:left-auto md:right-0 md:w-[22rem] md:rounded-none md:rounded-l-2xl md:border-l md:border-t-0 ' +
            (isJamDrawerActive
              ? 'translate-y-0 md:translate-y-0 md:translate-x-0 '
              : 'translate-y-full md:translate-y-0 md:translate-x-full ') +
            (isJamDrawerActive ? '' : 'pointer-events-none')
          }
          aria-hidden={!isJamDrawerActive}
        >
          <div className="h-full flex flex-col">
            <div
              className="shrink-0 px-4 pt-[max(0.75rem,env(safe-area-inset-top,0px)+0.5rem)] pb-3 border-b border-white/10 bg-black/40 md:cursor-default"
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
                <span className="w-10 h-1 rounded-full bg-white/20 mb-2" aria-hidden />
                <p className="text-[10px] text-gray-500 font-semibold text-center">
                  Swipe up for full-screen chat
                </p>
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex items-center gap-2.5">
                  <span className="w-9 h-9 rounded-full bg-teal-500/15 border border-teal-400/30 flex items-center justify-center text-teal-300">
                    <MessageSquare size={16} />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[10px] uppercase tracking-[0.2em] font-black text-teal-300">Telpat chat</p>
                    <p className="text-sm font-bold text-white truncate">Room {jamSession?.id || ''}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    className="md:hidden w-10 h-10 rounded-full hover:bg-white/10 transition-colors text-gray-300 hover:text-white flex items-center justify-center text-[10px] font-black uppercase"
                    onClick={() => setJamChatMobileExpanded((v) => !v)}
                    aria-label={jamChatMobileExpanded ? 'Exit full-screen chat' : 'Full-screen chat'}
                  >
                    {jamChatMobileExpanded ? 'Min' : 'Full'}
                  </button>
                  <button
                    type="button"
                    className="w-10 h-10 rounded-full hover:bg-white/10 transition-colors text-gray-300 hover:text-white flex items-center justify-center"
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
                  <div className="rounded-2xl border border-dashed border-white/10 bg-black/20 p-4 text-sm text-gray-500 text-center">
                    No chat yet. Say something to the room.
                  </div>
                ) : (
                  jamChatMessages.map((message) => {
                    if (message.kind === 'system') {
                      if (message.actorUsername && message.actorUsername === user?.username) return null;
                      return (
                        <div key={message.id} className="flex justify-center">
                          <div className="text-[11px] text-teal-200/80 bg-teal-500/5 border border-teal-400/15 px-3 py-1 rounded-full max-w-[90%] text-center">
                            {message.body}
                            <span className="ml-2 text-teal-200/40 tabular-nums">{new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                          </div>
                        </div>
                      );
                    }
                    const isMe = message.authorUsername === user?.username;
                    return (
                      <div key={message.id} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                        <div
                          className={`max-w-[85%] rounded-2xl px-3.5 py-2 relative ${isMe ? 'bg-teal-500 text-black rounded-br-md' : 'bg-white/[0.06] text-white border border-white/10 rounded-bl-md'}`}
                          onTouchStart={(e) => {
                            if (e.touches.length !== 1) return;
                            const el = e.currentTarget as HTMLElement & { _jamSwipe?: { x: number; y: number } };
                            el._jamSwipe = { x: e.touches[0].clientX, y: e.touches[0].clientY };
                          }}
                          onTouchEnd={(e) => {
                            const el = e.currentTarget as HTMLElement & { _jamSwipe?: { x: number; y: number } };
                            const start = el._jamSwipe;
                            el._jamSwipe = undefined;
                            if (!start) return;
                            const t = e.changedTouches[0];
                            const dx = t.clientX - start.x;
                            const dy = t.clientY - start.y;
                            if (dx > 72 && Math.abs(dy) < 50) {
                              setJamReplyingTo(message);
                            }
                          }}
                        >
                          {message.replyTo && (
                            <div className={`mb-2 p-1.5 rounded-lg text-[11px] border-l-2 leading-tight ${isMe ? 'bg-black/10 border-black/30 text-black/70' : 'bg-white/5 border-teal-500/50 text-gray-400'}`}>
                              <p className="font-black uppercase tracking-tighter mb-0.5 opacity-60">{message.replyTo.authorDisplayName}</p>
                              <p className="line-clamp-1">{message.replyTo.body}</p>
                            </div>
                          )}
                          {!isMe ? (
                            <p className="text-[10px] font-black uppercase tracking-wider text-teal-300 mb-0.5">{message.authorDisplayName}</p>
                          ) : null}
                          <p className="text-[13.5px] leading-snug break-words whitespace-pre-wrap">{message.body}</p>
                          <div className={`flex items-center justify-end gap-1 mt-1 ${isMe ? 'text-black/55' : 'text-gray-500'}`}>
                            <p className="text-[10px] tabular-nums mr-auto">
                              {new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(message.body).then(
                                  () => toast.success('کپی شد'),
                                  () => toast.error('کپی نشد'),
                                );
                              }}
                              className={`text-[10px] font-black uppercase tracking-wide inline-flex items-center gap-0.5 shrink-0 rounded-md px-1 py-0.5 ${isMe ? 'text-black/60 hover:bg-black/10 hover:text-black' : 'text-gray-400 hover:bg-white/10 hover:text-white'}`}
                              title="Copy message"
                            >
                              <Copy size={11} aria-hidden />
                            </button>
                            <button
                              type="button"
                              onClick={() => setJamReplyingTo(message)}
                              className={`text-[10px] font-black uppercase tracking-wide inline-flex items-center gap-1 shrink-0 rounded-md px-1.5 py-0.5 -mr-1 ${isMe ? 'text-black/60 hover:bg-black/10 hover:text-black' : 'text-teal-400/90 hover:bg-white/10 hover:text-teal-200'}`}
                            >
                              <Reply size={12} aria-hidden /> Reply
                            </button>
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
                  className="absolute bottom-3 right-3 z-10 inline-flex items-center gap-1.5 rounded-full bg-teal-500 text-black px-3 py-2 text-[11px] font-black uppercase tracking-wide shadow-lg shadow-teal-500/30"
                  aria-label="پرش به آخرین پیام‌ها"
                >
                  <ChevronDown size={14} />
                  Latest
                </button>
              ) : null}
            </div>

            {/* Fixed composer */}
            <div className="shrink-0 border-t border-white/10 bg-black/40">
              {jamReplyingTo && (
                <div className="px-3 py-2 bg-teal-500/5 border-b border-white/5 flex items-center justify-between animate-in slide-in-from-bottom-2">
                  <div className="flex-1 min-w-0 border-l-2 border-teal-500 pl-2">
                    <p className="text-[10px] font-black uppercase text-teal-400">Replying to {jamReplyingTo.authorDisplayName}</p>
                    <p className="text-xs text-gray-400 truncate">{jamReplyingTo.body}</p>
                  </div>
                  <button onClick={() => setJamReplyingTo(null)} className="text-gray-500 hover:text-white p-1">
                    <X size={14} />
                  </button>
                </div>
              )}
              <form
                onSubmit={submitJamChat}
                className="px-3 pt-2 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] flex items-center gap-2"
              >
                <input
                  value={jamChatDraft}
                  onChange={(e) => setJamChatDraft(e.target.value)}
                  placeholder={jamChatSending ? 'Sending...' : 'Message Telpat...'}
                  disabled={jamChatSending}
                  className="flex-1 bg-white/5 border border-white/10 rounded-full px-4 py-3 text-sm focus:ring-2 focus:ring-teal-500 outline-none transition-all disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={!jamChatDraft.trim() || jamChatSending}
                  className="w-12 h-12 shrink-0 bg-teal-500 hover:bg-teal-400 disabled:opacity-40 text-black rounded-full font-black transition-all inline-flex items-center justify-center shadow-lg shadow-teal-500/30"
                  aria-label="ارسال پیام"
                >
                  {jamChatSending ? (
                    <span className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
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
