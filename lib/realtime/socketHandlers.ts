import type { Server, Socket } from 'socket.io';
import os from 'os';
import crypto from 'crypto';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { bumpPlatformMetric } from '../services/platformAnalytics';
import { normalizeDurationIncrement } from '../services/listeningIntelligence';
import { createSocketRateLimiter } from './socketConfig';
import { resolveClientIp } from '../security/clientIp';
import {
  collectServerTelemetrySnapshot,
  onActiveStreamsChanged,
  triggerDiskBreakdownScan,
} from '../services/serverTelemetryService';
import {
  saveJamSession,
  getJamSession,
  deleteJamSession,
  getAllJamSessions,
  getPublicJamIds,
  addPublicJam,
  removePublicJam,
  setSocketJamRoom,
  getSocketJamRoom,
  deleteSocketJamRoom,
  saveJamChatMessage,
  getJamChatHistory,
  deleteJamChatHistory,
  saveJamPlaybackReport,
  getJamPlaybackReports,
  deleteJamPlaybackReports,
  setOnlineUser,
  getOnlineUser,
  removeOnlineUser,
  pushJamAudit,
  getJamAudit,
  getTelpatStorageMode,
  getTelpatStoreHealth,
  type TelpatStorageMode,
  type TelpatStoreHealth,
} from '../persistence/telpatStore';

import {
  evaluateTelpatAccess,
  getTelpatPolicy,
  normalizeTelpatUsername,
  type TelpatPolicyConfig,
} from '../services/telpatPolicy';

export type SocketHandlerDeps = {
  store: MontiboxDataStore;
  getMusicIndex?: () => Record<string, any>[];
  getLoadingProgress?: () => { progress: number; stage: string };
  allowUnverifiedSessionForTests?: boolean;
};

export type TelpatVerifiedUser = {
  username: string;
  displayName: string;
  profilePic: string | null;
  role: string;
  isAdmin: boolean;
};

export type TelpatController = {
  getSpotifyJamSummaries: () => Promise<any[]>;
  getRoomDetail: (jamId: string) => Promise<any | null>;
  getPublicJamList: () => Promise<any[]>;
  getPublicRoomPreview: (jamId: string, viewerIsAdmin?: boolean) => Promise<any | null>;
  finalizeJamClose: (jamId: string, reason: string, auditAction?: string) => Promise<boolean>;
  notifyJamRoom: (jamId: string, message: string, actorUsername?: string) => Promise<{ ok: boolean; error?: string }>;
  setJamClosing: (
    jamId: string,
    opts: { reason?: string; closingInSeconds?: number; actorUsername?: string },
  ) => Promise<{ ok: boolean; error?: string; closingAt?: number }>;
  setRoomLocked: (jamId: string, locked: boolean, actorUsername?: string) => Promise<{ ok: boolean; error?: string; locked?: boolean }>;
  kickMember: (jamId: string, username: string, actorUsername?: string, reason?: string) => Promise<{ ok: boolean; error?: string }>;
  transferHost: (jamId: string, nextHostUsername: string, actorUsername?: string) => Promise<{ ok: boolean; error?: string }>;
  clearQueue: (jamId: string, actorUsername?: string) => Promise<{ ok: boolean; error?: string; clearedCount?: number }>;
  applyGlobalPolicyChange: (prev: TelpatPolicyConfig, next: TelpatPolicyConfig, actorUsername?: string) => Promise<{ affectedRooms: number }>;
  getPolicy: () => TelpatPolicyConfig;
  getRealMetrics: () => Promise<{
    totalActive: number;
    activeUsers: number;
    roomsCreatedToday: number;
    byStatus: Record<string, number>;
  }>;
  emitSpotifyJamAdminUpdate: () => Promise<void>;
  broadcastPublicJamList: () => Promise<void>;
  getTelpatMaxOpenRooms: () => number;
  countOpenJamRooms: () => Promise<number>;
  findActiveRoomForUsername: (username: string) => Promise<{ id: string; hostUsername: string; isHost: boolean } | null>;
  getAuditLogs: (limit?: number) => Promise<Record<string, any>[]>;
  getStorageMode: () => TelpatStorageMode;
  getStoreHealth: () => TelpatStoreHealth;
  createScheduledCeremonyRoom: (opts: {
    ceremonyId: string;
    title: string;
    hostDisplayName: string;
    hostUsername?: string;
    occasion?: string;
  }) => Promise<{ ok: boolean; roomId?: string; error?: string }>;
  cleanupTimers: () => void;
};

const MAX_QUEUE_LENGTH = 100;
const MAX_HISTORY_LENGTH = 50;
const MAX_SUGGESTED_QUEUE_LENGTH = 40;
const MAX_SUGGESTIONS_PER_USER = 2;
const MAX_CONTROLLERS = 50;
const MAX_TRACK_STR_LEN = 300;
const MAX_PATH_LEN = 800;

const REACTION_LABELS: Record<string, string> = {
  yahussain: 'یا حسین (ع)',
  salawat: 'اللهم صل علی محمد و آل محمد',
  dua: 'التماس دعا',
  yaabalfazl: 'یا ابوالفضل (ع)',
};

function trimStr(value: unknown, maxLen: number): string {
  return String(value ?? '').trim().slice(0, maxLen);
}

/**
 * Derive verified identity strictly from the Express session / auth middleware attached to socket.request.
 * Never trusts client-supplied username, displayName, or admin flags.
 */
export function resolveVerifiedSocketUser(socket: Socket): TelpatVerifiedUser | null {
  const req = socket.request as any;
  const session = req?.session;
  const userObj = req?.user || session?.user;
  if (!userObj || typeof userObj !== 'object') {
    if (session?.admin === true) {
      const adminName = trimStr(session.adminUsername || 'admin', 64) || 'admin';
      return {
        username: adminName,
        displayName: trimStr(session.adminDisplayName || 'مدیر خیمه', 80) || 'مدیر خیمه',
        profilePic: null,
        role: trimStr(session.adminRole || 'admin', 32) || 'admin',
        isAdmin: true,
      };
    }
    return null;
  }
  const username = trimStr(userObj.username, 64);
  if (!username) return null;
  const role = trimStr(userObj.role || session?.adminRole || 'user', 32).toLowerCase();
  const isAdmin =
    session?.admin === true ||
    userObj.isAdmin === true ||
    role === 'admin' ||
    role === 'owner' ||
    username.toLowerCase() === 'admin';
  return {
    username,
    displayName: trimStr(userObj.displayName || username, 80) || username,
    profilePic: typeof userObj.profilePic === 'string' && userObj.profilePic.trim()
      ? userObj.profilePic.trim().slice(0, 500)
      : null,
    role,
    isAdmin,
  };
}

export function isVerifiedSocketAdmin(socket: Socket): boolean {
  const u = resolveVerifiedSocketUser(socket);
  return Boolean(u?.isAdmin);
}

function generateJamCode(): string {
  // 12-char uppercase hex room code (48-bit entropy) from cryptographically secure RNG.
  return crypto.randomBytes(6).toString('hex').toUpperCase();
}

export function sanitizeTelpatTrack(track: any): Record<string, any> | null {
  if (!track || typeof track !== 'object') return null;
  const rawPath = trimStr(track.path, MAX_PATH_LEN);
  const rawName = trimStr(track.name || track.title, MAX_TRACK_STR_LEN);
  if (!rawPath || !rawName) return null;
  // Disallow control characters and obvious path-traversal attempts.
  if (rawPath.includes('\0') || rawPath.includes('..')) return null;

  const durationRaw = Number(track.duration);
  const duration = Number.isFinite(durationRaw) && durationRaw >= 0 && durationRaw <= 24 * 3600
    ? durationRaw
    : undefined;
  const sizeRaw = Number(track.size);
  const modifiedRaw = Number(track.modified);

  return {
    path: rawPath,
    name: rawName,
    title: trimStr(track.title || rawName, MAX_TRACK_STR_LEN) || rawName,
    artist: trimStr(track.artist, MAX_TRACK_STR_LEN) || undefined,
    album: trimStr(track.album, MAX_TRACK_STR_LEN) || undefined,
    duration,
    hasCover: Boolean(track.hasCover),
    size: Number.isFinite(sizeRaw) && sizeRaw >= 0 ? sizeRaw : 0,
    modified: Number.isFinite(modifiedRaw) && modifiedRaw >= 0 ? modifiedRaw : 0,
  };
}

export function registerSocketHandlers(io: Server, deps: SocketHandlerDeps): TelpatController {
  const { store, getLoadingProgress } = deps;

  const allowSocketEvent = createSocketRateLimiter(Number(process.env.SOCKET_RATE_LIMIT_MS || 250));
  const JAM_SYNC_MIN_MS = Number(process.env.JAM_SYNC_MIN_MS || 5000);
  const JAM_PROGRESS_MIN_MS = Number(process.env.JAM_PROGRESS_MIN_MS || 12000);
  const JAM_DISCONNECT_GRACE_MS = Math.max(100, Number(process.env.JAM_DISCONNECT_GRACE_MS || 60_000));
  const JAM_CHAT_HISTORY_LIMIT = Math.max(50, Number(process.env.JAM_CHAT_HISTORY_LIMIT || 200));
  const JAM_CHAT_BODY_MAX_LEN = Math.max(200, Number(process.env.JAM_CHAT_BODY_MAX_LEN || 700));

  const jamDisconnectTimers = new Map<string, NodeJS.Timeout>();
  const jamClosingTimers = new Map<string, NodeJS.Timeout>();
  const failedJoinAttempts = new Map<string, number[]>();
  const JOIN_FAIL_WINDOW_MS = 60_000;
  const JOIN_FAIL_MAX = Math.max(3, Number(process.env.TELPAT_JOIN_FAIL_MAX || 10));
  let createLock: Promise<void> = Promise.resolve();

  let monitoringTimer: NodeJS.Timeout | null = null;
  let monitoringPushInFlight = false;
  const emitMonitoringSnapshotToRoom = async () => {
    const roomSize = io.sockets.adapter.rooms.get('admin:monitoring')?.size || 0;
    if (roomSize === 0) {
      if (monitoringTimer) {
        clearInterval(monitoringTimer);
        monitoringTimer = null;
      }
      return;
    }
    if (monitoringPushInFlight) return;
    monitoringPushInFlight = true;
    try {
      const snapshot = await collectServerTelemetrySnapshot();
      io.to('admin:monitoring').emit('admin:monitoring:snapshot', snapshot);
    } catch {
      /* ignore telemetry tick error */
    } finally {
      monitoringPushInFlight = false;
    }
  };
  const ensureMonitoringLoop = () => {
    if (monitoringTimer) return;
    monitoringTimer = setInterval(() => {
      void emitMonitoringSnapshotToRoom();
    }, 1000);
    if (typeof monitoringTimer.unref === 'function') monitoringTimer.unref();
  };
  const unsubStreamTelemetry = onActiveStreamsChanged(() => {
    if ((io.sockets.adapter.rooms.get('admin:monitoring')?.size || 0) > 0) {
      void emitMonitoringSnapshotToRoom();
    }
  });

  const getPolicy = (): TelpatPolicyConfig => getTelpatPolicy(store.appConfig as Record<string, any>);
  let createdTodayKey = new Date().toISOString().slice(0, 10);
  let roomsCreatedToday = 0;
  const bumpRoomsCreatedToday = () => {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== createdTodayKey) {
      createdTodayKey = today;
      roomsCreatedToday = 0;
    }
    roomsCreatedToday += 1;
  };
  const getRoomsCreatedToday = () => {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== createdTodayKey) {
      createdTodayKey = today;
      roomsCreatedToday = 0;
    }
    return roomsCreatedToday;
  };

  const isJoinRateLimited = (socketId: string): boolean => {
    const now = Date.now();
    const maxFails = Math.max(JOIN_FAIL_MAX > 0 ? 3 : 3, getPolicy().joinFailMaxPerMinute || JOIN_FAIL_MAX);
    const list = (failedJoinAttempts.get(socketId) || []).filter((ts) => now - ts < JOIN_FAIL_WINDOW_MS);
    if (list.length === 0) {
      failedJoinAttempts.delete(socketId);
      return false;
    }
    failedJoinAttempts.set(socketId, list);
    return list.length >= maxFails;
  };

  const recordFailedJoin = (socketId: string): void => {
    const now = Date.now();
    const list = (failedJoinAttempts.get(socketId) || []).filter((ts) => now - ts < JOIN_FAIL_WINDOW_MS);
    list.push(now);
    failedJoinAttempts.set(socketId, list);
  };

  const withCreateLock = async <T>(fn: () => Promise<T>): Promise<T> => {
    const prev = createLock;
    let release!: () => void;
    createLock = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  };

  const getSocketIp = (socket: Socket) => {
    const info = resolveClientIp({
      headers: socket.handshake.headers as Record<string, string | string[] | undefined>,
      socket: { remoteAddress: socket.handshake.address } as never,
      ip: socket.handshake.address,
    });
    return info.ip || 'unknown';
  };

  const roomName = (jamId: string) => `jam:${jamId}`;

  const getTelpatMaxOpenRooms = () => {
    const n = Number(store.appConfig.telpatMaxOpenRooms);
    return Number.isFinite(n) ? Math.max(1, Math.min(500, Math.floor(n))) : 10;
  };

  const countOpenJamRooms = async () => {
    const sessions = await getAllJamSessions();
    return sessions.filter((session) => session.status !== 'closed').length;
  };

  const findActiveRoomForUsername = async (
    username: string,
  ): Promise<{ id: string; hostUsername: string; isHost: boolean } | null> => {
    const norm = normalizeTelpatUsername(username);
    if (!norm) return null;
    const sessions = await getAllJamSessions();
    for (const session of sessions) {
      if (session.status === 'closed') continue;
      const isHost = normalizeTelpatUsername(session.hostUsername) === norm;
      const isMember = (session.members || []).some(
        (m: any) => normalizeTelpatUsername(m.username) === norm,
      );
      if (isHost || isMember) {
        return {
          id: String(session.id),
          hostUsername: String(session.hostUsername || ''),
          isHost,
        };
      }
    }
    return null;
  };

  const pushSpotifyJamAudit = async (action: string, metadata: Record<string, any> = {}) => {
    await pushJamAudit({
      id: crypto.randomUUID(),
      action,
      metadata,
      createdAt: Date.now(),
    });
  };

  const getSpotifyJamSummaries = async () => {
    const sessions = await getAllJamSessions();
    const summaries = [];
    for (const session of sessions) {
      if (session.status === 'closed') continue;
      const hostSock = io.sockets.sockets.get(session.hostId);
      const hostConnected = Boolean(hostSock && hostSock.connected);
      const members = [];
      for (const m of session.members || []) {
        const sock = io.sockets.sockets.get(m.socketId);
        const connected = Boolean(sock && sock.connected);
        const grace = !connected && m.disconnectGraceUntil != null && Date.now() < m.disconnectGraceUntil;
        members.push({
          username: m.username,
          displayName: m.displayName,
          connected: connected || grace,
          reconnecting: grace,
        });
      }
      const track = session.playbackState?.track;
      const connectedCount = members.filter((m) => m.connected).length;
      const idleTimeMs = Math.max(0, Date.now() - (session.lastActivityAt || session.createdAt || Date.now()));
      const effectiveStatus =
        session.status === 'closing'
          ? 'closing'
          : session.locked
            ? 'locked'
            : connectedCount === 0
              ? 'empty'
              : members.length <= 1
                ? 'waiting'
                : idleTimeMs > 10 * 60 * 1000 && !session.playbackState?.isPlaying
                  ? 'idle'
                  : 'active';
      summaries.push({
        id: session.id,
        leader: session.hostName,
        leaderUserId: session.hostUsername,
        participantCount: (session.members || []).length,
        connectedCount,
        createdAt: session.createdAt,
        lastActiveAt: session.lastActivityAt,
        idleTimeMs,
        status: session.status,
        effectiveStatus,
        locked: Boolean(session.locked),
        isPublic: Boolean(session.isPublic),
        controlPolicy: session.controlPolicy || 'everyone',
        currentTrack: track?.title || track?.name || null,
        currentArtist: track?.artist || null,
        isPlaying: Boolean(session.playbackState?.isPlaying),
        queueLength: (session.queue || []).length,
        hostConnected,
        members,
        chatActive: Boolean(session.lastChatAt && Date.now() - session.lastChatAt < 10 * 60 * 1000),
        lastChatAt: session.lastChatAt || null,
        closingReason: session.closingReason || null,
        closingAt: session.closingAt || null,
      });
    }
    return summaries;
  };

  const getRealMetrics = async () => {
    const summaries = await getSpotifyJamSummaries();
    const byStatus: Record<string, number> = {
      active: 0,
      waiting: 0,
      empty: 0,
      idle: 0,
      locked: 0,
      closing: 0,
    };
    let activeUsers = 0;
    for (const r of summaries) {
      const key = String(r.effectiveStatus || 'active');
      byStatus[key] = (byStatus[key] || 0) + 1;
      activeUsers += Number(r.connectedCount || 0);
    }
    return {
      totalActive: summaries.length,
      activeUsers,
      roomsCreatedToday: getRoomsCreatedToday(),
      byStatus,
    };
  };

  const getRoomDetail = async (rawJamId: string) => {
    const jamId = trimStr(rawJamId, 24).toUpperCase();
    if (!jamId) return null;
    const session = await getJamSession(jamId);
    if (!session || session.status === 'closed') return null;
    const summaries = await getSpotifyJamSummaries();
    const summary = summaries.find((s) => s.id === jamId);
    const audit = (await getJamAudit(200)).filter((entry: any) => String(entry?.metadata?.jamId || '').toUpperCase() === jamId).slice(0, 50);
    const chat = await getJamChatHistory(jamId, 30);
    return {
      ...(summary || {}),
      queue: (session.queue || []).slice(0, 100),
      history: (session.history || []).slice(0, 20),
      controllerUsernames: session.controllerUsernames || [],
      playbackState: {
        track: session.playbackState?.track || null,
        progress: getPlaybackProgress(session.playbackState),
        isPlaying: Boolean(session.playbackState?.isPlaying),
        updatedAt: session.playbackState?.updatedAt || null,
        updatedBy: session.playbackState?.updatedBy || null,
      },
      chatCount: chat.length,
      audit,
    };
  };

  const emitSpotifyJamAdminUpdate = async () => {
    const summaries = await getSpotifyJamSummaries();
    const maxRooms = getTelpatMaxOpenRooms();
    const activeRooms = summaries.length;
    io.to('spotify-jam-admin').emit('admin:spotify_jams:update', {
      rooms: summaries,
      capacity: {
        maxRooms,
        activeRooms,
        openSlots: Math.max(0, maxRooms - activeRooms),
      },
      storageMode: getTelpatStorageMode(),
      storeHealth: getTelpatStoreHealth(),
      ts: Date.now(),
    });
  };

  const clearJamClosingTimer = (jamId: string) => {
    const timer = jamClosingTimers.get(jamId);
    if (timer) {
      clearTimeout(timer);
      jamClosingTimers.delete(jamId);
    }
  };

  const clearJamDisconnectTimer = (socketId: string) => {
    const timer = jamDisconnectTimers.get(socketId);
    if (timer) {
      clearTimeout(timer);
      jamDisconnectTimers.delete(socketId);
    }
  };

  const getPlaybackProgress = (state: any) => {
    if (!state) return 0;
    if (!state.isPlaying) return Math.max(0, Number(state.progress || 0));
    const elapsed = (Date.now() - Number(state.updatedAt || Date.now())) / 1000;
    return Math.max(0, Number(state.progress || 0) + elapsed);
  };

  const buildJamSnapshot = (session: any) => ({
    ...session,
    queue: [...(session.queue || [])],
    history: [...(session.history || [])],
    suggestedQueue: [...(session.suggestedQueue || [])],
    suggestionPolicy: session.suggestionPolicy === 'manual' ? 'manual' : 'auto',
    salawatCount: Number(session.salawatCount || 0),
    members: (session.members || []).map((member: any) => ({ ...member })),
    playbackState: {
      ...session.playbackState,
      progress: getPlaybackProgress(session.playbackState),
    },
  });

  const getPublicJamList = async () => {
    const policy = getPolicy();
    if (!policy.enabled || policy.accessMode === 'disabled' || store.appConfig.publicTelpatDiscoveryEnabled === false) {
      return [];
    }
    const publicIds = await getPublicJamIds();
    const list = [];
    for (const id of publicIds) {
      const session = await getJamSession(id);
      if (!session || session.status === 'closed' || !session.isPublic) {
        await removePublicJam(id);
        continue;
      }
      const snapshot = buildJamSnapshot(session);
      list.push({
        id: snapshot.id,
        hostName: snapshot.hostName,
        membersCount: snapshot.members.length,
        memberPreview: snapshot.members.slice(0, 8).map((m: any) => m.displayName || m.username),
        currentTrack: snapshot.playbackState.track?.title || snapshot.playbackState.track?.name || null,
        currentArtist: snapshot.playbackState.track?.artist || null,
        isPlaying: Boolean(snapshot.playbackState.isPlaying),
        status: snapshot.status,
        isPublic: true,
        salawatCount: Number(snapshot.salawatCount || 0),
        ceremonyTitle: snapshot.ceremonyTitle || null,
        ceremonyOccasion: snapshot.ceremonyOccasion || null,
      });
    }
    return list;
  };

  const getPublicRoomPreview = async (rawJamId: string, viewerIsAdmin = false) => {
    const jamId = trimStr(rawJamId, 24).toUpperCase();
    if (!jamId) return null;
    const session = await getJamSession(jamId);
    if (!session || session.status === 'closed') return null;
    const isPublic = Boolean(session.isPublic);
    const showDetails = isPublic || viewerIsAdmin;
    return {
      id: session.id,
      hostName: showDetails ? session.hostName : 'میزبان خصوصی',
      membersCount: (session.members || []).length,
      isPublic,
      status: session.status,
      currentTrack: showDetails ? session.playbackState?.track?.title || session.playbackState?.track?.name || null : null,
      currentArtist: showDetails ? session.playbackState?.track?.artist || null : null,
      isPlaying: showDetails ? Boolean(session.playbackState?.isPlaying) : false,
      closingReason: session.closingReason || null,
      closingAt: session.closingAt || null,
    };
  };

  const broadcastPublicJamList = async () => {
    io.emit('jam:public_list', await getPublicJamList());
  };

  const emitJamNotification = (jamId: string, message: string, excludeSocketId?: string) => {
    const room = roomName(jamId);
    if (excludeSocketId) {
      const sock = io.sockets.sockets.get(excludeSocketId);
      if (sock) {
        sock.to(room).emit('jam:notification', { message });
        return;
      }
    }
    io.to(room).emit('jam:notification', { message });
  };

  const emitJamSession = async (jamId: string) => {
    const session = await getJamSession(jamId);
    if (!session) return;
    const snapshot = buildJamSnapshot(session);
    io.to(roomName(jamId)).emit('jam:session', snapshot);
    io.to(roomName(jamId)).emit('jam:members_update', snapshot.members);
    io.to(roomName(jamId)).emit('jam:state_sync', snapshot.playbackState);
    io.to(roomName(jamId)).emit('jam:queue_sync', snapshot.queue);
    if (session.isPublic) await broadcastPublicJamList();
    await emitSpotifyJamAdminUpdate();
  };

  const emitJamSystemMessage = async (
    session: any,
    body: string,
    extra: Record<string, any> = {},
    actorUsername?: string,
  ) => {
    const message = {
      id: crypto.randomUUID(),
      jamId: session.id,
      authorUsername: '__system__',
      authorDisplayName: 'تِلپَت',
      body,
      createdAt: Date.now(),
      kind: 'system',
      ...(actorUsername ? { actorUsername } : {}),
      ...extra,
    };
    const cappedLen = await saveJamChatMessage(session.id, message, JAM_CHAT_HISTORY_LIMIT);
    session.lastChatAt = message.createdAt;
    await saveJamSession(session);
    io.to(roomName(session.id)).emit('jam:chat:message', message);
    io.to(roomName(session.id)).emit('jam:chat:meta', {
      jamId: session.id,
      chatCount: cappedLen,
      lastMessageAt: message.createdAt,
    });
  };

  const finalizeJamClose = async (
    rawJamId: string,
    reason: string,
    auditAction = 'spotify_jam.closed',
  ) => {
    const jamId = trimStr(rawJamId, 24).toUpperCase();
    clearJamClosingTimer(jamId);
    const session = await getJamSession(jamId);
    // Notify room members BEFORE removing their sockets from the Socket.IO room.
    io.to(roomName(jamId)).emit('jam:notification', { message: reason });
    io.to(roomName(jamId)).emit('jam:closed', { jamId, reason });
    if (session) {
      session.status = 'closed';
      session.closingReason = reason;
      for (const member of session.members || []) {
        clearJamDisconnectTimer(member.socketId);
        await deleteSocketJamRoom(member.socketId);
        io.sockets.sockets.get(member.socketId)?.leave(roomName(jamId));
      }
      await deleteJamSession(jamId);
    }
    await deleteJamChatHistory(jamId);
    await deleteJamPlaybackReports(jamId);
    await removePublicJam(jamId);
    await broadcastPublicJamList();
    await pushSpotifyJamAudit(auditAction, { jamId, reason });
    await emitSpotifyJamAdminUpdate();
    return Boolean(session);
  };

  const notifyJamRoom = async (rawJamId: string, message: string, actorUsername = 'admin') => {
    const jamId = trimStr(rawJamId, 24).toUpperCase();
    const cleanMsg = trimStr(message, 400);
    if (!jamId || !cleanMsg) return { ok: false, error: 'شناسه اتاق و متن پیام الزامی است.' };
    const session = await getJamSession(jamId);
    if (!session || session.status === 'closed') {
      return { ok: false, error: 'اتاق تِلپَت یافت نشد.' };
    }
    emitJamNotification(jamId, cleanMsg);
    await emitJamSystemMessage(session, cleanMsg, { fromAdmin: true });
    await pushSpotifyJamAudit('spotify_jam.admin_notify', { jamId, actorUsername, message: cleanMsg });
    await emitSpotifyJamAdminUpdate();
    return { ok: true };
  };

  const setJamClosing = async (
    rawJamId: string,
    opts: { reason?: string; closingInSeconds?: number; actorUsername?: string },
  ) => {
    const jamId = trimStr(rawJamId, 24).toUpperCase();
    const session = await getJamSession(jamId);
    if (!session || session.status === 'closed') {
      return { ok: false, error: 'اتاق تِلپَت یافت نشد.' };
    }
    const secondsRaw = Number(opts.closingInSeconds);
    const hasCountdown = Number.isFinite(secondsRaw) && secondsRaw > 0;
    const seconds = hasCountdown ? Math.max(5, Math.min(3600, Math.floor(secondsRaw))) : 0;
    const reason = trimStr(
      opts.reason || (hasCountdown ? `اتاق تا ${seconds} ثانیه دیگر بسته می‌شود.` : 'این اتاق در حال بسته شدن است.'),
      300,
    );

    session.status = 'closing';
    session.closingReason = reason;
    session.closingAt = hasCountdown ? Date.now() + seconds * 1000 : null;
    session.updatedAt = Date.now();
    await saveJamSession(session);
    await removePublicJam(jamId);

    clearJamClosingTimer(jamId);
    if (hasCountdown) {
      const timer = setTimeout(() => {
        jamClosingTimers.delete(jamId);
        void finalizeJamClose(jamId, reason, 'spotify_jam.admin_closing_elapsed');
      }, seconds * 1000);
      timer.unref?.();
      jamClosingTimers.set(jamId, timer);
    }

    io.to(roomName(jamId)).emit('jam:closing', {
      jamId,
      reason,
      closingAt: session.closingAt,
      closingInSeconds: hasCountdown ? seconds : null,
    });
    emitJamNotification(jamId, reason);
    await emitJamSystemMessage(session, reason, { fromAdmin: true });
    await emitJamSession(jamId);
    await broadcastPublicJamList();
    await pushSpotifyJamAudit('spotify_jam.admin_set_closing', {
      jamId,
      actorUsername: opts.actorUsername || 'admin',
      reason,
      closingInSeconds: hasCountdown ? seconds : null,
    });
    return { ok: true, closingAt: session.closingAt || undefined };
  };

  const setRoomLocked = async (rawJamId: string, locked: boolean, actorUsername = 'owner') => {
    const jamId = trimStr(rawJamId, 24).toUpperCase();
    const session = await getJamSession(jamId);
    if (!session || session.status === 'closed') {
      return { ok: false, error: 'اتاق تِلپَت یافت نشد.' };
    }
    session.locked = Boolean(locked);
    session.updatedAt = Date.now();
    await saveJamSession(session);
    const notice = session.locked
      ? 'ورود اعضای جدید به این اتاق توسط مدیر قفل شد.'
      : 'قفل ورود به این اتاق توسط مدیر باز شد.';
    emitJamNotification(jamId, notice);
    await emitJamSystemMessage(session, notice, { fromAdmin: true });
    await emitJamSession(jamId);
    await pushSpotifyJamAudit(session.locked ? 'spotify_jam.admin_lock' : 'spotify_jam.admin_unlock', {
      jamId,
      actorUsername,
    });
    return { ok: true, locked: session.locked };
  };

  const kickMember = async (rawJamId: string, rawUsername: string, actorUsername = 'owner', reason?: string) => {
    const jamId = trimStr(rawJamId, 24).toUpperCase();
    const targetUser = normalizeTelpatUsername(rawUsername);
    const session = await getJamSession(jamId);
    if (!session || session.status === 'closed') {
      return { ok: false, error: 'اتاق تِلپَت یافت نشد.' };
    }
    const targetMembers = (session.members || []).filter(
      (m: any) => normalizeTelpatUsername(m.username) === targetUser,
    );
    if (targetMembers.length === 0) {
      return { ok: false, error: 'این کاربر عضو اتاق نیست.' };
    }
    const cleanReason = trimStr(reason || 'شما توسط مدیر از اتاق خارج شدید.', 240);
    for (const m of targetMembers) {
      const sock = io.sockets.sockets.get(m.socketId);
      if (sock) {
        sock.emit('jam:notification', { message: cleanReason });
        sock.emit('jam:closed', { jamId, reason: cleanReason, kicked: true });
        sock.leave(roomName(jamId));
      }
      clearJamDisconnectTimer(m.socketId);
      await deleteSocketJamRoom(m.socketId);
    }
    session.members = (session.members || []).filter(
      (m: any) => normalizeTelpatUsername(m.username) !== targetUser,
    );
    session.controllerUsernames = (session.controllerUsernames || []).filter(
      (u: string) => normalizeTelpatUsername(u) !== targetUser,
    );
    if (session.members.length === 0) {
      await finalizeJamClose(jamId, 'اتاق پس از خروج آخرین عضو بسته شد.', 'spotify_jam.admin_kick_closed');
      return { ok: true };
    }
    if (normalizeTelpatUsername(session.hostUsername) === targetUser) {
      const nextHost =
        session.members.find((m: any) => io.sockets.sockets.get(m.socketId)?.connected) || session.members[0];
      session.hostId = nextHost.socketId;
      session.hostUsername = nextHost.username;
      session.hostName = nextHost.displayName;
    }
    session.updatedAt = Date.now();
    await saveJamSession(session);
    await emitJamSystemMessage(session, `${targetMembers[0].displayName || rawUsername} توسط مدیر از اتاق خارج شد.`, {
      fromAdmin: true,
    });
    await emitJamSession(jamId);
    await pushSpotifyJamAudit('spotify_jam.admin_kick', {
      jamId,
      actorUsername,
      targetUsername: rawUsername,
      reason: cleanReason,
    });
    return { ok: true };
  };

  const transferHost = async (rawJamId: string, rawNextHost: string, actorUsername = 'owner') => {
    const jamId = trimStr(rawJamId, 24).toUpperCase();
    const targetNorm = normalizeTelpatUsername(rawNextHost);
    const session = await getJamSession(jamId);
    if (!session || session.status === 'closed') {
      return { ok: false, error: 'اتاق تِلپَت یافت نشد.' };
    }
    const candidate = (session.members || []).find(
      (m: any) => normalizeTelpatUsername(m.username) === targetNorm,
    );
    if (!candidate) {
      return { ok: false, error: 'کاربر مقصد باید عضو فعال اتاق باشد.' };
    }
    session.hostId = candidate.socketId;
    session.hostUsername = candidate.username;
    session.hostName = candidate.displayName;
    const controllers = new Set<string>(session.controllerUsernames || []);
    controllers.add(candidate.username);
    session.controllerUsernames = Array.from(controllers);
    session.updatedAt = Date.now();
    await saveJamSession(session);
    const notice = `میزبانی اتاق توسط مدیر به ${candidate.displayName || candidate.username} منتقل شد.`;
    emitJamNotification(jamId, notice);
    await emitJamSystemMessage(session, notice, { fromAdmin: true });
    await emitJamSession(jamId);
    await pushSpotifyJamAudit('spotify_jam.admin_transfer_host', {
      jamId,
      actorUsername,
      nextHostUsername: candidate.username,
    });
    return { ok: true };
  };

  const clearQueue = async (rawJamId: string, actorUsername = 'owner') => {
    const jamId = trimStr(rawJamId, 24).toUpperCase();
    const session = await getJamSession(jamId);
    if (!session || session.status === 'closed') {
      return { ok: false, error: 'اتاق تِلپَت یافت نشد.' };
    }
    const clearedCount = Array.isArray(session.queue) ? session.queue.length : 0;
    session.queue = [];
    session.updatedAt = Date.now();
    await saveJamSession(session);
    await emitJamSystemMessage(session, 'صف پخش این اتاق توسط مدیر پاک‌سازی شد.', { fromAdmin: true });
    await emitJamSession(jamId);
    await pushSpotifyJamAudit('spotify_jam.admin_clear_queue', { jamId, actorUsername, clearedCount });
    return { ok: true, clearedCount };
  };

  const applyGlobalPolicyChange = async (
    prev: TelpatPolicyConfig,
    next: TelpatPolicyConfig,
    actorUsername = 'owner',
  ) => {
    const becameUnavailable =
      (prev.enabled && !next.enabled) ||
      (prev.accessMode !== 'disabled' && next.accessMode === 'disabled') ||
      (!prev.maintenanceMode && next.maintenanceMode);

    let affectedRooms = 0;
    if (becameUnavailable) {
      const sessions = await getAllJamSessions();
      const open = sessions.filter((s) => s.status !== 'closed');
      affectedRooms = open.length;
      if (next.shutdownPolicy === 'immediate') {
        for (const s of open) {
          await finalizeJamClose(s.id, next.unavailableMessage, 'spotify_jam.global_shutdown_immediate');
        }
      } else if (next.shutdownPolicy === 'graceful') {
        for (const s of open) {
          await setJamClosing(s.id, {
            reason: next.unavailableMessage,
            closingInSeconds: 60,
            actorUsername,
          });
        }
      } else {
        for (const s of open) {
          emitJamNotification(s.id, next.unavailableMessage);
        }
      }
    }
    await broadcastPublicJamList();
    await emitSpotifyJamAdminUpdate();
    await pushSpotifyJamAudit('spotify_jam.policy_updated', {
      actorUsername,
      enabled: next.enabled,
      maintenanceMode: next.maintenanceMode,
      accessMode: next.accessMode,
      shutdownPolicy: next.shutdownPolicy,
      affectedRooms,
    });
    return { affectedRooms };
  };

  const createScheduledCeremonyRoom = async (opts: {
    ceremonyId: string;
    title: string;
    hostDisplayName: string;
    hostUsername?: string;
    occasion?: string;
  }): Promise<{ ok: boolean; roomId?: string; error?: string }> => {
    return withCreateLock(async () => {
      const sessions = await getAllJamSessions();
      const existing = sessions.find(
        (s) => s.status !== 'closed' && s.ceremonyId && s.ceremonyId === opts.ceremonyId,
      );
      if (existing) {
        return { ok: true, roomId: existing.id };
      }
      const openRooms = sessions.filter((s) => s.status !== 'closed').length;
      if (openRooms >= getTelpatMaxOpenRooms()) {
        return { ok: false, error: 'ظرفیت اتاق‌های محفل پر است.' };
      }
      let jamId = generateJamCode();
      while (await getJamSession(jamId)) {
        jamId = generateJamCode();
      }
      const now = Date.now();
      const hostUsername = trimStr(opts.hostUsername || 'admin', 64) || 'admin';
      const hostName = trimStr(opts.hostDisplayName || 'هیئت خیمه', 80) || 'هیئت خیمه';
      const session = {
        id: jamId,
        hostId: '',
        hostUsername,
        hostName,
        members: [],
        playbackState: {
          track: null,
          progress: 0,
          isPlaying: false,
          updatedAt: now,
          updatedBy: hostUsername,
        },
        queue: [],
        history: [],
        suggestedQueue: [],
        suggestionPolicy: 'auto',
        salawatCount: 0,
        ceremonyId: trimStr(opts.ceremonyId, 80),
        ceremonyTitle: trimStr(opts.title, 140),
        ceremonyOccasion: trimStr(opts.occasion || 'general', 60) || 'general',
        isPublic: true,
        locked: false,
        status: 'active',
        lastActivityAt: now,
        closingReason: null,
        closingAt: null,
        lastChatAt: null,
        createdAt: now,
        updatedAt: now,
        controlPolicy: 'everyone',
        controllerUsernames: [hostUsername],
      };
      await saveJamSession(session);
      await addPublicJam(jamId);
      bumpRoomsCreatedToday();
      await broadcastPublicJamList();
      await emitSpotifyJamAdminUpdate();
      await pushSpotifyJamAudit('spotify_jam.ceremony_launch', {
        jamId,
        ceremonyId: session.ceremonyId,
        title: session.ceremonyTitle,
        hostUsername,
      });
      return { ok: true, roomId: jamId };
    });
  };

  const trackToHistory = (session: any, track: any) => {
    const cleanTrack = sanitizeTelpatTrack(track);
    if (!cleanTrack) return;
    if (session.history[0]?.path === cleanTrack.path) return;
    session.history.unshift(cleanTrack);
    session.history = session.history.slice(0, MAX_HISTORY_LENGTH);
  };

  const updatePlaybackState = (session: any, patch: Partial<any>) => {
    session.playbackState = {
      ...session.playbackState,
      ...patch,
      progress: Math.max(0, Number(patch.progress ?? session.playbackState.progress ?? 0)),
      isPlaying: typeof patch.isPlaying === 'boolean' ? patch.isPlaying : session.playbackState.isPlaying,
      updatedAt: Date.now(),
    };
    session.lastActivityAt = Date.now();
    session.updatedAt = session.lastActivityAt;
    if (session.status === 'idle') {
      session.status = 'active';
    }
  };

  const switchJamTrack = (
    session: any,
    track: any,
    opts: { queue?: any[]; progress?: number; isPlaying?: boolean } = {},
  ) => {
    const cleanTrack = sanitizeTelpatTrack(track);
    if (!cleanTrack) return false;
    if (session.playbackState.track?.path && session.playbackState.track.path !== cleanTrack.path) {
      trackToHistory(session, session.playbackState.track);
    }
    if (Array.isArray(opts.queue)) {
      session.queue = opts.queue.map(sanitizeTelpatTrack).filter(Boolean).slice(0, MAX_QUEUE_LENGTH);
    }
    updatePlaybackState(session, {
      track: cleanTrack,
      progress: Math.max(0, Number(opts.progress ?? 0)),
      isPlaying: typeof opts.isPlaying === 'boolean' ? opts.isPlaying : true,
    });
    return true;
  };

  const userCanControlJam = (session: any, username: string | undefined) => {
    if (!username) return false;
    const policy = session.controlPolicy || 'everyone';
    if (policy === 'everyone') return true;
    if (username === session.hostUsername) return true;
    if (policy === 'invited' && Array.isArray(session.controllerUsernames)) {
      return session.controllerUsernames.includes(username);
    }
    return false;
  };

  const isSessionMember = (session: any, socketId: string, username: string) =>
    Boolean(
      session &&
        Array.isArray(session.members) &&
        session.members.some((m: any) => m.socketId === socketId || m.username === username),
    );

  const applyJamCommand = (session: any, command: string, payload: any = {}) => {
    const effectiveProgress = getPlaybackProgress(session.playbackState);

    switch (command) {
      case 'play':
        if (!session.playbackState.track && session.queue.length > 0) {
          const nextTrack = session.queue.shift();
          return switchJamTrack(session, nextTrack, { progress: 0, isPlaying: true });
        }
        if (!session.playbackState.track) return false;
        updatePlaybackState(session, { progress: effectiveProgress, isPlaying: true });
        return true;
      case 'pause':
        if (!session.playbackState.track) return false;
        updatePlaybackState(session, { progress: effectiveProgress, isPlaying: false });
        return true;
      case 'seek':
        if (!session.playbackState.track) return false;
        updatePlaybackState(session, {
          progress: Math.max(0, Math.min(24 * 3600, Number(payload?.time || 0))),
          isPlaying: session.playbackState.isPlaying,
        });
        return true;
      case 'play_track':
      case 'track_change':
        return switchJamTrack(session, payload?.track, {
          queue: Array.isArray(payload?.queue) ? payload.queue : undefined,
          progress: Number(payload?.progress || 0),
          isPlaying: payload?.isPlaying !== false,
        });
      case 'next': {
        const nextTrack = session.queue.shift();
        if (!nextTrack) {
          updatePlaybackState(session, { progress: 0, isPlaying: false });
          return true;
        }
        return switchJamTrack(session, nextTrack, { progress: 0, isPlaying: true });
      }
      case 'prev': {
        const previousTrack = session.history.shift();
        if (!previousTrack) {
          updatePlaybackState(session, { progress: 0, isPlaying: false });
          return true;
        }
        const currentTrack = sanitizeTelpatTrack(session.playbackState.track);
        if (currentTrack && session.queue.length < MAX_QUEUE_LENGTH) {
          session.queue.unshift(currentTrack);
        }
        updatePlaybackState(session, {
          track: previousTrack,
          progress: 0,
          isPlaying: true,
        });
        return true;
      }
      default:
        return false;
    }
  };

  const addMemberToJam = async (session: any, socket: Socket, user: TelpatVerifiedUser) => {
    const existingBySocket = session.members.find((member: any) => member.socketId === socket.id);
    if (existingBySocket) {
      existingBySocket.displayName = user.displayName;
      existingBySocket.profilePic = user.profilePic || null;
      return existingBySocket;
    }

    const existingByUsername = session.members.find((member: any) => member.username === user.username);
    if (existingByUsername) {
      clearJamDisconnectTimer(existingByUsername.socketId);
      await deleteSocketJamRoom(existingByUsername.socketId);
      io.sockets.sockets.get(existingByUsername.socketId)?.leave(roomName(session.id));
      existingByUsername.socketId = socket.id;
      existingByUsername.displayName = user.displayName;
      existingByUsername.profilePic = user.profilePic || null;
      existingByUsername.disconnectGraceUntil = undefined;
      if (session.hostUsername === user.username) {
        session.hostId = socket.id;
        session.hostName = user.displayName;
      }
      await setSocketJamRoom(socket.id, session.id);
      return existingByUsername;
    }

    const member = {
      socketId: socket.id,
      username: user.username,
      displayName: user.displayName,
      profilePic: user.profilePic || null,
      joinedAt: Date.now(),
    };
    session.members.push(member);
    await setSocketJamRoom(socket.id, session.id);
    session.updatedAt = Date.now();
    return member;
  };

  const pruneDisconnectedJamMembers = async (session: any) => {
    const before = session.members.length;
    const nextMembers = [];
    for (const member of session.members) {
      const sock = io.sockets.sockets.get(member.socketId);
      const live = Boolean(sock && sock.connected);
      if (live) {
        member.disconnectGraceUntil = undefined;
        nextMembers.push(member);
      } else if (member.disconnectGraceUntil && Date.now() < member.disconnectGraceUntil) {
        nextMembers.push(member);
      } else {
        clearJamDisconnectTimer(member.socketId);
        await deleteSocketJamRoom(member.socketId);
      }
    }
    session.members = nextMembers;
    if (session.members.length !== before) {
      session.updatedAt = Date.now();
      session.lastActivityAt = session.updatedAt;
    }
    return before !== session.members.length;
  };

  const leaveJamSession = async (socketId: string, reason: 'left' | 'disconnect' = 'left') => {
    clearJamDisconnectTimer(socketId);
    const jamId = await getSocketJamRoom(socketId);
    await deleteSocketJamRoom(socketId);
    if (jamId) {
      io.sockets.sockets.get(socketId)?.leave(roomName(jamId));
    }

    if (!jamId) {
      const allSessions = await getAllJamSessions();
      for (const session of allSessions) {
        if (session.status === 'closed') continue;
        const idx = session.members.findIndex((m: any) => m.socketId === socketId);
        if (idx === -1) continue;
        const leaving = session.members[idx];
        session.members.splice(idx, 1);
        await pruneDisconnectedJamMembers(session);
        if (session.members.length === 0) {
          await finalizeJamClose(session.id, 'اتاق تِلپَت بسته شد — همه اعضا خارج شدند.', 'spotify_jam.closed_empty');
        } else {
          if (session.hostId === socketId) {
            const nextHost =
              session.members.find((m: any) => io.sockets.sockets.get(m.socketId)?.connected) || session.members[0];
            session.hostId = nextHost.socketId;
            session.hostUsername = nextHost.username;
            session.hostName = nextHost.displayName;
            emitJamNotification(session.id, `${nextHost.displayName} میزبان جدید اتاق شد.`);
          }
          if (leaving) {
            emitJamNotification(
              session.id,
              `${leaving.displayName} ${reason === 'disconnect' ? 'از اتاق قطع شد' : 'اتاق را ترک کرد'}.`,
            );
          }
          await saveJamSession(session);
          await emitJamSession(session.id);
          await emitSpotifyJamAdminUpdate();
        }
        return;
      }
      return;
    }

    const session = await getJamSession(jamId);
    if (!session) {
      await deleteJamSession(jamId);
      await emitSpotifyJamAdminUpdate();
      return;
    }

    const memberIndex = session.members.findIndex((member: any) => member.socketId === socketId);
    let leavingMember: any = null;
    if (memberIndex !== -1) {
      leavingMember = session.members[memberIndex]!;
      session.members.splice(memberIndex, 1);
      session.updatedAt = Date.now();
      session.lastActivityAt = session.updatedAt;
    }

    await pruneDisconnectedJamMembers(session);

    if (session.members.length === 0) {
      await finalizeJamClose(
        jamId,
        reason === 'disconnect' ? 'اتاق تِلپَت بسته شد — اتصال همه قطع شد.' : 'اتاق تِلپَت بسته شد — همه اعضا خارج شدند.',
        'spotify_jam.closed_empty',
      );
      return;
    }

    if (session.hostId === socketId) {
      const nextHost =
        session.members.find((m: any) => io.sockets.sockets.get(m.socketId)?.connected) || session.members[0];
      session.hostId = nextHost.socketId;
      session.hostUsername = nextHost.username;
      session.hostName = nextHost.displayName;
      emitJamNotification(jamId, `${nextHost.displayName} میزبان جدید اتاق شد.`);
    }

    if (leavingMember) {
      emitJamNotification(
        jamId,
        `${leavingMember.displayName} ${reason === 'disconnect' ? 'از اتاق قطع شد' : 'اتاق را ترک کرد'}.`,
      );
    }
    await saveJamSession(session);
    await emitJamSession(jamId);
    await emitSpotifyJamAdminUpdate();
  };

  const scheduleJamMemberDisconnect = async (socketId: string) => {
    clearJamDisconnectTimer(socketId);
    const jamId = await getSocketJamRoom(socketId);
    if (!jamId) return;
    const session = await getJamSession(jamId);
    const member = session?.members.find((m: any) => m.socketId === socketId);
    if (member) {
      member.disconnectGraceUntil = Date.now() + JAM_DISCONNECT_GRACE_MS;
      await saveJamSession(session);
    }
    const timer = setTimeout(() => {
      jamDisconnectTimers.delete(socketId);
      void (async () => {
        const sess = await getJamSession(jamId);
        const mem = sess?.members.find((m: any) => m.socketId === socketId);
        if (!mem) return;
        if (mem.disconnectGraceUntil && Date.now() < mem.disconnectGraceUntil) return;
        await leaveJamSession(socketId, 'disconnect');
      })();
    }, JAM_DISCONNECT_GRACE_MS);
    timer.unref?.();
    jamDisconnectTimers.set(socketId, timer);
  };

  const getVerifiedOnlineUser = async (socket: Socket): Promise<TelpatVerifiedUser | null> => {
    const verified = resolveVerifiedSocketUser(socket);
    if (!verified) return null;
    const existing = await getOnlineUser(socket.id);
    if (!existing || existing.username !== verified.username) {
      await setOnlineUser(socket.id, {
        username: verified.username,
        displayName: verified.displayName,
        profilePic: verified.profilePic,
        status: 'idle',
        song: null,
        ip: getSocketIp(socket),
        socketId: socket.id,
        lastSeen: Date.now(),
      });
    }
    return verified;
  };

  const updateListeningDuration = async (username: string, songId: string, duration: number) => {
    const d = normalizeDurationIncrement(duration);
    if (d <= 0) return;
    await store.incrementListeningDuration(username, songId, d);
    void bumpPlatformMetric(store, 'listenSeconds', Math.floor(d)).catch(() => undefined);
  };

  // Reject connections exceeding memory limits
  io.use((_socket, next) => {
    const rss = process.memoryUsage().rss;
    const totalMem = os.totalmem();
    const ratio = rss / totalMem;
    const critRatio = Number(process.env.CAPACITY_CRIT_RSS_RATIO || 0.92);
    if (ratio > critRatio) {
      console.error(`[Socket] Connection rejected: Memory capacity critical (${(ratio * 100).toFixed(1)}% RSS)`);
      next(new Error('Server is at capacity. Please try again later.'));
      return;
    }
    next();
  });

  io.on('connection', (socket) => {
    const ip = getSocketIp(socket);
    if (getLoadingProgress) {
      const lp = getLoadingProgress();
      socket.emit('system:loading', { progress: lp.progress, stage: lp.stage });
    }

    // Per-socket rate limiting
    socket.use((packet, next) => {
      const event = packet[0];
      const limitMs = Number(process.env.SOCKET_RATE_LIMIT_MS || 250);
      const bypass = event === 'disconnect' || event === 'jam:progress_report' || event === 'jam:sync';
      if (!bypass && !allowSocketEvent(socket.id, event, limitMs)) {
        const msg = 'درخواست‌های زیاد. لطفاً کمی صبر کنید.';
        socket.emit('error:rate_limit', { event, message: msg });
        const lastArg = packet[packet.length - 1];
        if (typeof lastArg === 'function') {
          lastArg({ ok: false, error: msg, message: msg, code: 'RATE_LIMITED' });
        }
        return;
      }
      next();
    });

    // Register verified user presence (ignores client-supplied username/displayName/profilePic!)
    socket.on('user:online', async () => {
      const verified = await getVerifiedOnlineUser(socket);
      if (verified) {
        socket.join(`user-playback:${verified.username}`);
      }
      socket.emit('jam:public_list', await getPublicJamList());
    });

    socket.on('playback:register', () => {
      const verified = resolveVerifiedSocketUser(socket);
      if (verified) {
        socket.join(`user-playback:${verified.username}`);
      }
    });

    socket.on('user:status', async (data: { status?: string; song?: string | null }) => {
      const verified = resolveVerifiedSocketUser(socket);
      if (!verified) return;
      const user = await getOnlineUser(socket.id);
      if (user) {
        user.status = trimStr(data?.status || 'idle', 32);
        user.song = data?.song ? trimStr(data.song, MAX_TRACK_STR_LEN) : null;
        user.lastSeen = Date.now();
        await setOnlineUser(socket.id, user);
      }
    });

    socket.on('jam:create', async (data: { isPublic?: boolean } = {}, ack?: (response: any) => void) => {
      try {
        const user = await getVerifiedOnlineUser(socket);
        if (!user) {
          socket.emit('jam:error', { message: 'برای ساخت اتاق تِلپَت ابتدا وارد حساب کاربری شوید.', code: 'AUTH_REQUIRED' });
          ack?.({ ok: false, message: 'برای ساخت اتاق تِلپَت ابتدا وارد حساب کاربری شوید.', code: 'AUTH_REQUIRED' });
          return;
        }

        const policy = getPolicy();
        const access = evaluateTelpatAccess(policy, user.username, 'create');
        if (!access.allowed) {
          socket.emit('jam:error', { message: access.reason, code: access.code });
          ack?.({ ok: false, message: access.reason, code: access.code });
          return;
        }

        const result = await withCreateLock(async () => {
          const existingRoom = await findActiveRoomForUsername(user.username);
          if (existingRoom) {
            return {
              ok: false as const,
              code: 'ALREADY_IN_ROOM',
              activeRoomId: existingRoom.id,
              message: existingRoom.isHost
                ? `شما هم‌اکنون مالک اتاق فعال ${existingRoom.id} هستید. برای ساخت اتاق جدید ابتدا آن را ببندید.`
                : `شما هم‌اکنون عضو اتاق فعال ${existingRoom.id} هستید. برای ساخت اتاق جدید ابتدا از آن خارج شوید.`,
            };
          }
          const openRooms = await countOpenJamRooms();
          if (openRooms >= getTelpatMaxOpenRooms()) {
            return { ok: false as const, code: 'ROOM_CAPACITY_REACHED', message: 'ظرفیت اتاق‌های تِلپَت فعلاً پر است. کمی بعد دوباره تلاش کنید.' };
          }

          let jamId = generateJamCode();
          while (await getJamSession(jamId)) {
            jamId = generateJamCode();
          }

          const now = Date.now();
          const session = {
            id: jamId,
            hostId: socket.id,
            hostUsername: user.username,
            hostName: user.displayName,
            members: [
              {
                socketId: socket.id,
                username: user.username,
                displayName: user.displayName,
                profilePic: user.profilePic || null,
                joinedAt: now,
              },
            ],
            playbackState: {
              track: null,
              progress: 0,
              isPlaying: false,
              updatedAt: now,
              updatedBy: user.username,
            },
            queue: [],
            history: [],
            suggestedQueue: [],
            suggestionPolicy: 'auto',
            salawatCount: 0,
            isPublic: typeof data?.isPublic === 'boolean' ? data.isPublic : Boolean(policy.defaultIsPublic),
            locked: false,
            status: 'active',
            lastActivityAt: now,
            closingReason: null,
            closingAt: null,
            lastChatAt: null,
            createdAt: now,
            updatedAt: now,
            controlPolicy: 'everyone',
            controllerUsernames: [user.username],
          };

          await saveJamSession(session);
          await setSocketJamRoom(socket.id, jamId);
          if (session.isPublic) await addPublicJam(jamId);
          bumpRoomsCreatedToday();
          return { ok: true as const, session };
        });

        if (!result.ok) {
          const errPayload: any = { message: result.message, code: result.code };
          if ('activeRoomId' in result && result.activeRoomId) errPayload.activeRoomId = result.activeRoomId;
          socket.emit('jam:error', errPayload);
          ack?.({ ok: false, ...errPayload });
          return;
        }

        const { session } = result;
        socket.join(roomName(session.id));
        const snapshot = buildJamSnapshot(session);
        socket.emit('jam:created', snapshot);
        socket.emit('jam:session', snapshot);
        ack?.({ ok: true, session: snapshot });
        if (session.isPublic) await broadcastPublicJamList();
        await emitSpotifyJamAdminUpdate();
        await pushSpotifyJamAudit('spotify_jam.create', {
          jamId: session.id,
          hostUsername: user.username,
          isPublic: session.isPublic,
        });
        void bumpPlatformMetric(store, 'telpatCreates', 1).catch(() => undefined);
      } catch (error) {
        console.error('[Telpat] jam:create failed', error);
        socket.emit('jam:error', { message: 'خطا در ساخت اتاق تِلپَت.' });
        ack?.({ ok: false, message: 'خطا در ساخت اتاق تِلپَت.' });
      }
    });

    socket.on('jam:join', async (data: any, ack?: (response: any) => void) => {
      try {
        const jamId = trimStr(typeof data === 'string' ? data : data?.jamId, 24).toUpperCase();
        const user = await getVerifiedOnlineUser(socket);
        if (!user) {
          socket.emit('jam:error', { message: 'برای ورود به اتاق تِلپَت ابتدا وارد حساب کاربری شوید.', code: 'AUTH_REQUIRED' });
          ack?.({ ok: false, message: 'برای ورود به اتاق تِلپَت ابتدا وارد حساب کاربری شوید.', code: 'AUTH_REQUIRED' });
          return;
        }
        if (!jamId) {
          ack?.({ ok: false, message: 'کد اتاق نامعتبر است.', code: 'INVALID_CODE' });
          return;
        }
        if (isJoinRateLimited(socket.id)) {
          socket.emit('jam:error', {
            message: 'تعداد تلاش‌های ناموفق برای ورود به اتاق زیاد است. کمی بعد دوباره تلاش کنید.',
            code: 'RATE_LIMITED',
          });
          ack?.({
            ok: false,
            message: 'تعداد تلاش‌های ناموفق برای ورود به اتاق زیاد است. کمی بعد دوباره تلاش کنید.',
            code: 'RATE_LIMITED',
          });
          return;
        }

        const session = await getJamSession(jamId);
        if (!session) {
          recordFailedJoin(socket.id);
          socket.emit('jam:error', { message: 'اتاق تِلپَت یافت نشد.', code: 'NOT_FOUND' });
          ack?.({ ok: false, message: 'اتاق تِلپَت یافت نشد.', code: 'NOT_FOUND' });
          return;
        }
        const policy = getPolicy();
        const joinAccess = evaluateTelpatAccess(policy, user.username, 'join');
        if (!joinAccess.allowed) {
          socket.emit('jam:error', { message: joinAccess.reason, code: joinAccess.code });
          ack?.({ ok: false, message: joinAccess.reason, code: joinAccess.code });
          return;
        }
        if (session.status === 'closed' || session.status === 'closing') {
          const msg = session.closingReason || 'این اتاق در حال بسته شدن است.';
          socket.emit('jam:error', { message: msg, code: 'ROOM_CLOSED' });
          ack?.({ ok: false, message: msg, code: 'ROOM_CLOSED' });
          return;
        }
        if (session.locked) {
          const msg = 'این اتاق توسط مدیر قفل شده است و امکان ورود عضو جدید وجود ندارد.';
          socket.emit('jam:error', { message: msg, code: 'ROOM_LOCKED' });
          ack?.({ ok: false, message: msg, code: 'ROOM_LOCKED' });
          return;
        }
        const alreadyMember = (session.members || []).some(
          (m: any) => normalizeTelpatUsername(m.username) === normalizeTelpatUsername(user.username),
        );
        if (!alreadyMember && (session.members || []).length >= policy.maxRoomParticipants) {
          const msg = 'ظرفیت اعضای این اتاق تکمیل شده است.';
          socket.emit('jam:error', { message: msg, code: 'ROOM_FULL' });
          ack?.({ ok: false, message: msg, code: 'ROOM_FULL' });
          return;
        }

        const existingOther = await findActiveRoomForUsername(user.username);
        if (existingOther && existingOther.id !== jamId) {
          const msg = existingOther.isHost
            ? `شما مالک اتاق فعال ${existingOther.id} هستید و همزمان نمی‌توانید وارد اتاق دیگری شوید.`
            : `شما هم‌اکنون عضو اتاق فعال ${existingOther.id} هستید و ابتدا باید از آن خارج شوید.`;
          socket.emit('jam:error', { message: msg, code: 'ALREADY_IN_ROOM', activeRoomId: existingOther.id });
          ack?.({ ok: false, message: msg, code: 'ALREADY_IN_ROOM', activeRoomId: existingOther.id });
          return;
        }

        const currentMembership = await getSocketJamRoom(socket.id);
        if (currentMembership && currentMembership !== jamId) {
          await leaveJamSession(socket.id);
        }

        await addMemberToJam(session, socket, user);
        session.lastActivityAt = Date.now();
        session.updatedAt = session.lastActivityAt;
        await saveJamSession(session);
        socket.join(roomName(jamId));

        const snapshot = buildJamSnapshot(session);
        socket.emit('jam:joined', snapshot);
        ack?.({ ok: true, session: snapshot });
        emitJamNotification(jamId, `${user.displayName} وارد اتاق شد.`, socket.id);
        await emitJamSession(jamId);
        await emitSpotifyJamAdminUpdate();
        await pushSpotifyJamAudit('spotify_jam.join', { jamId, username: user.username });
        void bumpPlatformMetric(store, 'telpatJoins', 1).catch(() => undefined);
      } catch (error) {
        console.error('[Telpat] jam:join failed', error);
        socket.emit('jam:error', { message: 'خطا در ورود به اتاق تِلپَت.' });
        ack?.({ ok: false, message: 'خطا در ورود به اتاق تِلپَت.' });
      }
    });

    socket.on('jam:fetch_public', async (ack?: (response: any) => void) => {
      const rooms = await getPublicJamList();
      socket.emit('jam:public_list', rooms);
      if (typeof ack === 'function') {
        ack({ ok: true, rooms, discoveryEnabled: store.appConfig.publicTelpatDiscoveryEnabled !== false });
      }
    });

    socket.on('jam:sync', async (data: any) => {
      const jamId = trimStr(data?.jamId, 24).toUpperCase();
      if (!allowSocketEvent(socket.id, `jam:sync:${jamId}`, JAM_SYNC_MIN_MS)) return;
      const session = await getJamSession(jamId);
      const user = resolveVerifiedSocketUser(socket);
      if (!session || !user || session.status === 'closed') return;
      if (session.hostUsername !== user.username) return;

      const playbackState = data?.playbackState || {};
      const nextTrack = sanitizeTelpatTrack(playbackState.track) || session.playbackState.track;
      updatePlaybackState(session, {
        track: nextTrack,
        progress: Math.max(0, Math.min(24 * 3600, Number(playbackState.progress ?? getPlaybackProgress(session.playbackState)))),
        isPlaying: typeof playbackState.isPlaying === 'boolean' ? playbackState.isPlaying : session.playbackState.isPlaying,
        updatedBy: user.username,
      });

      await saveJamSession(session);
      await emitJamSession(jamId);
    });

    socket.on('jam:progress_report', async (data: any) => {
      const jamId = trimStr(data?.jamId, 24).toUpperCase();
      if (!allowSocketEvent(socket.id, `jam:progress:${jamId}`, JAM_PROGRESS_MIN_MS)) return;
      const session = await getJamSession(jamId);
      const user = resolveVerifiedSocketUser(socket);
      if (!session || !user || session.status === 'closed') return;
      if (!isSessionMember(session, socket.id, user.username)) return;
      const progress = Number(data?.progress);
      if (!Number.isFinite(progress) || progress < 0 || progress > 24 * 3600) return;
      await saveJamPlaybackReport(jamId, user.username, progress, Date.now());
    });

    socket.on('jam:offsets_poll', async (data: any) => {
      const jamId = trimStr(data?.jamId, 24).toUpperCase();
      const session = await getJamSession(jamId);
      const user = resolveVerifiedSocketUser(socket);
      if (!session || !user || session.status === 'closed') return;
      if (!isSessionMember(session, socket.id, user.username)) return;
      const hostProg = getPlaybackProgress(session.playbackState);
      const now = Date.now();
      const rep = await getJamPlaybackReports(jamId);
      const members = session.members.map((m: any) => {
        const e = rep[m.username];
        const fresh = e && now - e.at < 20_000;
        const deltaSec = fresh && session.playbackState.track ? Math.round((e!.progress - hostProg) * 10) / 10 : null;
        return { username: m.username, displayName: m.displayName, deltaSec };
      });
      io.to(roomName(jamId)).emit('jam:sync_offsets', { jamId, hostProgress: hostProg, members });
    });

    socket.on('jam:sync_room', async (data: any, ack?: (response: any) => void) => {
      const jamId = trimStr(data?.jamId, 24).toUpperCase();
      const mode = trimStr(data?.mode || 'host', 24).toLowerCase();
      const session = await getJamSession(jamId);
      const user = resolveVerifiedSocketUser(socket);
      if (!session || !user) {
        ack?.({ ok: false, error: 'اتاق در دسترس نیست.' });
        return;
      }
      if (session.status === 'closing' || session.status === 'closed') {
        ack?.({ ok: false, error: 'اتاق در حال بسته شدن است.' });
        return;
      }
      if (!isSessionMember(session, socket.id, user.username)) {
        ack?.({ ok: false, error: 'شما عضو این اتاق نیستید.' });
        return;
      }
      if (!userCanControlJam(session, user.username)) {
        ack?.({ ok: false, error: 'اجازه همگام‌سازی پخش برای شما فعال نیست.' });
        return;
      }
      if (!session.playbackState.track) {
        ack?.({ ok: false, error: 'قطعه‌ای در حال پخش نیست.' });
        return;
      }

      const hostProg = getPlaybackProgress(session.playbackState);
      const now = Date.now();
      const rep = await getJamPlaybackReports(jamId);
      const progs: number[] = [hostProg];
      for (const m of session.members) {
        const e = rep[m.username];
        if (e && now - e.at < 20_000) progs.push(e.progress);
      }
      let target = hostProg;
      if (mode === 'slowest' || mode === 'match_slowest') {
        target = Math.min(...progs);
      } else if (mode === 'fastest' || mode === 'match_fastest') {
        target = Math.max(...progs);
      }
      target = Math.max(0, Math.min(target, 6 * 3600));
      updatePlaybackState(session, {
        progress: target,
        isPlaying: session.playbackState.isPlaying,
        updatedBy: user.username,
      });
      await saveJamSession(session);
      await emitJamSession(jamId);
      ack?.({ ok: true, target });
    });

    socket.on('jam:control', async (data: any, ack?: (response: any) => void) => {
      const jamId = trimStr(data?.jamId, 24).toUpperCase();
      const session = await getJamSession(jamId);
      const user = resolveVerifiedSocketUser(socket);
      if (!session || !user) {
        ack?.({ ok: false, error: 'اتاق در دسترس نیست.' });
        return;
      }
      if (session.status === 'closing' || session.status === 'closed') {
        ack?.({ ok: false, error: 'اتاق در حال بسته شدن است.', code: 'ROOM_CLOSED' });
        return;
      }
      if (!isSessionMember(session, socket.id, user.username)) {
        ack?.({ ok: false, error: 'شما عضو این اتاق نیستید.' });
        return;
      }
      const mutateAccess = evaluateTelpatAccess(getPolicy(), user.username, 'mutate');
      if (!mutateAccess.allowed) {
        ack?.({ ok: false, error: mutateAccess.reason, code: mutateAccess.code });
        return;
      }
      if (!userCanControlJam(session, user.username)) {
        ack?.({ ok: false, error: 'در حال حاضر فقط میزبان اجازه کنترل پخش را دارد.' });
        return;
      }

      const trackBefore = session.playbackState.track;
      const wasPlayingBefore = session.playbackState.isPlaying;
      const applied = applyJamCommand(session, trimStr(data?.command, 32), data?.payload);
      if (!applied) {
        ack?.({ ok: false, error: 'فرمان پخش نامعتبر است.' });
        return;
      }

      session.playbackState.updatedBy = user.username;
      await saveJamSession(session);
      await emitJamSession(jamId);

      const command = trimStr(data?.command, 32);
      const trackAfter = session.playbackState.track;
      const trackLabel = (t: any) => (t ? `${t.title || t.name}${t.artist ? ' — ' + t.artist : ''}` : '');
      if (command === 'play_track' || command === 'track_change') {
        await emitJamSystemMessage(session, `${user.displayName} پخش «${trackLabel(trackAfter) || 'قطعه'}» را شروع کرد.`, {}, user.username);
      } else if (command === 'next' || command === 'prev') {
        await emitJamSystemMessage(session, `${user.displayName} به «${trackLabel(trackAfter) || 'قطعه بعدی'}» رفت.`, {}, user.username);
      } else if (command === 'play' && !wasPlayingBefore && session.playbackState.isPlaying) {
        await emitJamSystemMessage(session, `${user.displayName} پخش را ادامه داد.`, {}, user.username);
      } else if (command === 'pause' && wasPlayingBefore && !session.playbackState.isPlaying) {
        await emitJamSystemMessage(session, `${user.displayName} پخش را متوقف کرد.`, {}, user.username);
      }
      if (!trackBefore && trackAfter && (command === 'play' || command === 'play_track')) {
        await emitJamSystemMessage(session, `در حال پخش: ${trackLabel(trackAfter)}`);
      }
      ack?.({ ok: true });
    });

    socket.on('jam:control_policy:set', async (data: any, ack?: (response: any) => void) => {
      const jamId = trimStr(data?.jamId, 24).toUpperCase();
      const session = await getJamSession(jamId);
      const user = resolveVerifiedSocketUser(socket);
      if (!session || !user || session.status === 'closing' || session.status === 'closed') {
        ack?.({ ok: false, error: 'اتاق در دسترس نیست.' });
        return;
      }
      if (user.username !== session.hostUsername) {
        ack?.({ ok: false, error: 'فقط میزبان می‌تواند مجوز کنترل پخش را تغییر دهد.' });
        return;
      }
      const next = trimStr(data?.policy, 16);
      if (!['everyone', 'host', 'invited'].includes(next)) {
        ack?.({ ok: false, error: 'سیاست دسترسی نامعتبر است.' });
        return;
      }
      session.controlPolicy = next as 'everyone' | 'host' | 'invited';
      const rawList = Array.isArray(data?.controllerUsernames)
        ? data.controllerUsernames
        : session.controllerUsernames || [];
      const unique = new Set<string>();
      unique.add(session.hostUsername);
      for (const item of rawList) {
        if (unique.size >= MAX_CONTROLLERS) break;
        if (typeof item === 'string') {
          const cleaned = trimStr(item, 64);
          if (cleaned) unique.add(cleaned);
        }
      }
      session.controllerUsernames = Array.from(unique);
      session.updatedAt = Date.now();
      await saveJamSession(session);
      await emitJamSession(jamId);
      await emitJamSystemMessage(
        session,
        next === 'everyone'
          ? `${user.displayName} کنترل پخش را برای همه آزاد کرد.`
          : next === 'host'
            ? `${user.displayName} کنترل پخش را فقط به میزبان محدود کرد.`
            : `${user.displayName} کنترل پخش را به ${session.controllerUsernames.length} نفر محدود کرد.`,
        {},
        user.username,
      );
      ack?.({ ok: true });
    });

    socket.on('jam:queue_update', async (data: any, ack?: (response: any) => void) => {
      const jamId = trimStr(data?.jamId, 24).toUpperCase();
      const session = await getJamSession(jamId);
      const user = resolveVerifiedSocketUser(socket);
      if (!session || !user || session.status === 'closing' || session.status === 'closed') {
        ack?.({ ok: false, error: 'اتاق در دسترس نیست.' });
        return;
      }
      if (!isSessionMember(session, socket.id, user.username)) {
        ack?.({ ok: false, error: 'شما عضو این اتاق نیستید.' });
        return;
      }
      if (!userCanControlJam(session, user.username)) {
        ack?.({ ok: false, error: 'اجازه ویرایش صف برای شما فعال نیست.' });
        return;
      }
      const quPolicy = getPolicy();
      const quAccess = evaluateTelpatAccess(quPolicy, user.username, 'mutate');
      if (!quAccess.allowed) {
        ack?.({ ok: false, error: quAccess.reason, code: quAccess.code });
        return;
      }
      const quMax = Math.min(MAX_QUEUE_LENGTH, quPolicy.maxQueueSize || MAX_QUEUE_LENGTH);

      const existingByPath = new Map<string, { username: string; displayName: string; addedAt?: number }>();
      for (const item of session.queue || []) {
        if (item?.path && !existingByPath.has(item.path)) {
          existingByPath.set(item.path, {
            username: trimStr(item.addedByUsername || session.hostUsername || user.username, 64),
            displayName: trimStr(item.addedByDisplayName || session.hostName || user.displayName, 80),
            addedAt: typeof item.addedAt === 'number' ? item.addedAt : undefined,
          });
        }
      }

      session.queue = Array.isArray(data?.queue)
        ? data.queue
            .slice(0, quMax)
            .map((t: any) => {
              const s = sanitizeTelpatTrack(t);
              if (!s) return null;
              const prev = existingByPath.get(s.path);
              return {
                ...s,
                addedByUsername: prev ? prev.username : user.username,
                addedByDisplayName: prev ? prev.displayName : user.displayName,
                ...(prev?.addedAt ? { addedAt: prev.addedAt } : { addedAt: Date.now() }),
              };
            })
            .filter(Boolean)
        : [];
      session.updatedAt = Date.now();
      await saveJamSession(session);
      await emitJamSession(jamId);
      ack?.({ ok: true, queueLength: session.queue.length });
    });

    socket.on('jam:add_to_queue', async (data: any, ack?: (response: any) => void) => {
      const jamId = trimStr(data?.jamId, 24).toUpperCase();
      const session = await getJamSession(jamId);
      const user = resolveVerifiedSocketUser(socket);
      const sanitized = sanitizeTelpatTrack(data?.track);
      if (!session || !user || !sanitized) {
        ack?.({ ok: false, error: 'اطلاعات قطعه یا اتاق نامعتبر است.' });
        return;
      }
      if (session.status === 'closing' || session.status === 'closed') {
        ack?.({ ok: false, error: 'اتاق در حال بسته شدن است.', code: 'ROOM_CLOSED' });
        return;
      }
      if (!isSessionMember(session, socket.id, user.username)) {
        ack?.({ ok: false, error: 'شما عضو این اتاق نیستید.' });
        return;
      }
      const queuePolicy = getPolicy();
      const qAccess = evaluateTelpatAccess(queuePolicy, user.username, 'mutate');
      if (!qAccess.allowed) {
        ack?.({ ok: false, error: qAccess.reason, code: qAccess.code });
        return;
      }
      const maxQ = Math.min(MAX_QUEUE_LENGTH, queuePolicy.maxQueueSize || MAX_QUEUE_LENGTH);
      if (session.queue.length >= maxQ) {
        ack?.({ ok: false, error: `صف اتاق پر است (حداکثر ${maxQ} قطعه).`, code: 'QUEUE_FULL' });
        return;
      }
      const track: Record<string, any> = {
        ...sanitized,
        addedByUsername: user.username,
        addedByDisplayName: user.displayName,
        addedAt: Date.now(),
      };

      if (data?.position === 'next') {
        session.queue.unshift(track);
      } else {
        session.queue.push(track);
      }
      session.updatedAt = Date.now();
      const where = data?.position === 'next' ? 'پخش بعدی' : 'صف پخش';
      await saveJamSession(session);
      await emitJamSystemMessage(session, `${user.displayName} «${track.title || track.name}» را به ${where} افزود.`, {}, user.username);
      await emitJamSession(jamId);
      ack?.({ ok: true, queueLength: session.queue.length });
    });

    socket.on('jam:remove_from_queue', async (data: any, ack?: (response: any) => void) => {
      const jamId = trimStr(data?.jamId, 24).toUpperCase();
      const session = await getJamSession(jamId);
      const user = resolveVerifiedSocketUser(socket);
      const index = Number(data?.index);
      if (!session || !user || !Number.isInteger(index) || index < 0) {
        ack?.({ ok: false, error: 'درخواست نامعتبر است.' });
        return;
      }
      if (session.status === 'closing' || session.status === 'closed') {
        ack?.({ ok: false, error: 'اتاق در حال بسته شدن است.' });
        return;
      }
      if (!isSessionMember(session, socket.id, user.username)) {
        ack?.({ ok: false, error: 'شما عضو این اتاق نیستید.' });
        return;
      }
      if (!userCanControlJam(session, user.username)) {
        ack?.({ ok: false, error: 'اجازه حذف از صف برای شما فعال نیست.' });
        return;
      }
      const removed = session.queue[index];
      if (!removed) {
        ack?.({ ok: false, error: 'مورد در صف یافت نشد.' });
        return;
      }

      session.queue.splice(index, 1);
      session.updatedAt = Date.now();
      await saveJamSession(session);
      await emitJamSystemMessage(session, `${user.displayName} «${removed.title || removed.name}» را از صف حذف کرد.`, {}, user.username);
      await emitJamSession(jamId);
      ack?.({ ok: true, queueLength: session.queue.length });
    });

    socket.on('jam:salawat_increment', async (data: any, ack?: (response: any) => void) => {
      const jamId = trimStr(data?.jamId, 24).toUpperCase();
      if (!allowSocketEvent(socket.id, `salawat:${jamId}`, 350)) {
        ack?.({ ok: false, error: 'کمی آهسته‌تر ذکر بفرستید.' });
        return;
      }
      const session = await getJamSession(jamId);
      const user = resolveVerifiedSocketUser(socket);
      if (!session || !user || session.status === 'closing' || session.status === 'closed') {
        ack?.({ ok: false, error: 'اتاق در دسترس نیست.' });
        return;
      }
      if (!isSessionMember(session, socket.id, user.username)) {
        ack?.({ ok: false, error: 'شما عضو این اتاق نیستید.' });
        return;
      }
      session.salawatCount = Math.max(0, Number(session.salawatCount || 0)) + 1;
      session.lastActivityAt = Date.now();
      session.updatedAt = session.lastActivityAt;
      await saveJamSession(session);
      io.to(roomName(jamId)).emit('jam:salawat_update', {
        jamId,
        salawatCount: session.salawatCount,
        byDisplayName: user.displayName,
      });
      ack?.({ ok: true, salawatCount: session.salawatCount });
    });

    socket.on('jam:reaction', async (data: any, ack?: (response: any) => void) => {
      const jamId = trimStr(data?.jamId, 24).toUpperCase();
      if (!allowSocketEvent(socket.id, `reaction:${jamId}`, 700)) {
        ack?.({ ok: false, error: 'لطفاً چند لحظه بعد واکنش ارسال کنید.' });
        return;
      }
      const kind = trimStr(data?.kind, 32);
      const label = REACTION_LABELS[kind];
      if (!label) {
        ack?.({ ok: false, error: 'نوع واکنش نامعتبر است.' });
        return;
      }
      const session = await getJamSession(jamId);
      const user = resolveVerifiedSocketUser(socket);
      if (!session || !user || session.status === 'closing' || session.status === 'closed') {
        ack?.({ ok: false, error: 'اتاق در دسترس نیست.' });
        return;
      }
      if (!isSessionMember(session, socket.id, user.username)) {
        ack?.({ ok: false, error: 'شما عضو این اتاق نیستید.' });
        return;
      }
      io.to(roomName(jamId)).emit('jam:reaction_burst', {
        id: crypto.randomUUID(),
        jamId,
        kind,
        label,
        displayName: user.displayName,
        createdAt: Date.now(),
      });
      ack?.({ ok: true });
    });

    socket.on('jam:suggestion_policy:set', async (data: any, ack?: (response: any) => void) => {
      const jamId = trimStr(data?.jamId, 24).toUpperCase();
      const policyVal = trimStr(data?.policy, 16);
      const session = await getJamSession(jamId);
      const user = resolveVerifiedSocketUser(socket);
      if (!session || !user || session.status === 'closing' || session.status === 'closed') {
        ack?.({ ok: false, error: 'اتاق در دسترس نیست.' });
        return;
      }
      if (user.username !== session.hostUsername && !user.isAdmin) {
        ack?.({ ok: false, error: 'فقط میزبان می‌تواند شیوه پیشنهاد نوا را تغییر دهد.' });
        return;
      }
      if (policyVal !== 'auto' && policyVal !== 'manual') {
        ack?.({ ok: false, error: 'گزینه نامعتبر است.' });
        return;
      }
      session.suggestionPolicy = policyVal;
      session.updatedAt = Date.now();
      await saveJamSession(session);
      await emitJamSystemMessage(
        session,
        policyVal === 'auto'
          ? 'پیشنهاد نوای شنوندگان به‌صورت خودکار (حداکثر ۲ نوا) به صف اضافه می‌شود.'
          : 'پیشنهاد نوای شنوندگان با تأیید میزبان به صف اضافه می‌شود.',
        {},
        user.username,
      );
      await emitJamSession(jamId);
      ack?.({ ok: true, suggestionPolicy: policyVal });
    });

    socket.on('jam:suggest_track', async (data: any, ack?: (response: any) => void) => {
      const jamId = trimStr(data?.jamId, 24).toUpperCase();
      const session = await getJamSession(jamId);
      const user = resolveVerifiedSocketUser(socket);
      const sanitized = sanitizeTelpatTrack(data?.track);
      if (!session || !user || !sanitized) {
        ack?.({ ok: false, error: 'اطلاعات قطعه یا اتاق نامعتبر است.' });
        return;
      }
      if (session.status === 'closing' || session.status === 'closed') {
        ack?.({ ok: false, error: 'اتاق در حال بسته شدن است.' });
        return;
      }
      if (!isSessionMember(session, socket.id, user.username)) {
        ack?.({ ok: false, error: 'شما عضو این اتاق نیستید.' });
        return;
      }
      const policy = getPolicy();
      const access = evaluateTelpatAccess(policy, user.username, 'mutate');
      if (!access.allowed) {
        ack?.({ ok: false, error: access.reason, code: access.code });
        return;
      }
      if (!Array.isArray(session.suggestedQueue)) session.suggestedQueue = [];
      if (!Array.isArray(session.queue)) session.queue = [];

      const alreadyPlaying = session.playbackState?.track?.path === sanitized.path;
      const inQueue = session.queue.some((t: any) => t.path === sanitized.path);
      const inSuggested = session.suggestedQueue.some((s: any) => s.track?.path === sanitized.path);
      if (alreadyPlaying || inQueue || inSuggested) {
        ack?.({ ok: false, error: 'این نوا هم‌اکنون در صف یا فهرست پیشنهادها قرار دارد.' });
        return;
      }

      const activeSuggestedByUser = session.suggestedQueue.filter(
        (s: any) => normalizeTelpatUsername(s.suggestedByUsername) === normalizeTelpatUsername(user.username),
      ).length;
      const activeAutoQueuedByUser = session.queue.filter(
        (t: any) => t.suggestedByUser && normalizeTelpatUsername(t.addedByUsername) === normalizeTelpatUsername(user.username),
      ).length;
      if (activeSuggestedByUser + activeAutoQueuedByUser >= MAX_SUGGESTIONS_PER_USER) {
        ack?.({ ok: false, error: `هر شنونده همزمان حداکثر ${MAX_SUGGESTIONS_PER_USER} نوا می‌تواند پیشنهاد دهد.` });
        return;
      }

      const maxQ = Math.min(MAX_QUEUE_LENGTH, policy.maxQueueSize || MAX_QUEUE_LENGTH);
      const sPolicy = session.suggestionPolicy === 'manual' ? 'manual' : 'auto';
      if (sPolicy === 'auto' && session.queue.length < maxQ) {
        session.queue.push({
          ...sanitized,
          addedByUsername: user.username,
          addedByDisplayName: user.displayName,
          suggestedByUser: true,
          addedAt: Date.now(),
        });
        session.updatedAt = Date.now();
        session.lastActivityAt = session.updatedAt;
        await saveJamSession(session);
        await emitJamSystemMessage(
          session,
          `${user.displayName} «${sanitized.title || sanitized.name}» را به صف محفل افزود.`,
          {},
          user.username,
        );
        await emitJamSession(jamId);
        ack?.({ ok: true, mode: 'auto' });
        return;
      }

      if (session.suggestedQueue.length >= MAX_SUGGESTED_QUEUE_LENGTH) {
        ack?.({ ok: false, error: 'فهرست پیشنهادهای این اتاق پر است.' });
        return;
      }

      session.suggestedQueue.push({
        id: crypto.randomUUID(),
        track: sanitized,
        suggestedByUsername: user.username,
        suggestedByDisplayName: user.displayName,
        votes: [user.username],
        createdAt: Date.now(),
      });
      session.updatedAt = Date.now();
      session.lastActivityAt = session.updatedAt;
      await saveJamSession(session);
      io.to(roomName(jamId)).emit('jam:suggestions_sync', {
        jamId,
        suggestedQueue: session.suggestedQueue,
      });
      await emitJamSession(jamId);
      ack?.({ ok: true, mode: 'pending' });
    });

    socket.on('jam:vote_suggestion', async (data: any, ack?: (response: any) => void) => {
      const jamId = trimStr(data?.jamId, 24).toUpperCase();
      const suggestionId = trimStr(data?.suggestionId, 80);
      const session = await getJamSession(jamId);
      const user = resolveVerifiedSocketUser(socket);
      if (!session || !user || !suggestionId || session.status === 'closing' || session.status === 'closed') {
        ack?.({ ok: false, error: 'درخواست نامعتبر است.' });
        return;
      }
      if (!isSessionMember(session, socket.id, user.username)) {
        ack?.({ ok: false, error: 'شما عضو این اتاق نیستید.' });
        return;
      }
      if (!Array.isArray(session.suggestedQueue)) session.suggestedQueue = [];
      const item = session.suggestedQueue.find((s: any) => s.id === suggestionId);
      if (!item) {
        ack?.({ ok: false, error: 'پیشنهاد مورد نظر یافت نشد.' });
        return;
      }
      const votes: string[] = Array.isArray(item.votes) ? [...item.votes] : [];
      const idx = votes.indexOf(user.username);
      if (idx === -1) votes.push(user.username);
      else votes.splice(idx, 1);
      item.votes = votes;
      session.suggestedQueue.sort((a: any, b: any) => {
        const diff = (b.votes?.length || 0) - (a.votes?.length || 0);
        return diff !== 0 ? diff : (a.createdAt || 0) - (b.createdAt || 0);
      });
      session.updatedAt = Date.now();
      await saveJamSession(session);
      io.to(roomName(jamId)).emit('jam:suggestions_sync', {
        jamId,
        suggestedQueue: session.suggestedQueue,
      });
      await emitJamSession(jamId);
      ack?.({ ok: true, votes: votes.length });
    });

    socket.on('jam:resolve_suggestion', async (data: any, ack?: (response: any) => void) => {
      const jamId = trimStr(data?.jamId, 24).toUpperCase();
      const suggestionId = trimStr(data?.suggestionId, 80);
      const action = trimStr(data?.action, 16);
      const session = await getJamSession(jamId);
      const user = resolveVerifiedSocketUser(socket);
      if (!session || !user || !suggestionId || session.status === 'closing' || session.status === 'closed') {
        ack?.({ ok: false, error: 'درخواست نامعتبر است.' });
        return;
      }
      if (!isSessionMember(session, socket.id, user.username)) {
        ack?.({ ok: false, error: 'شما عضو این اتاق نیستید.' });
        return;
      }
      if (!Array.isArray(session.suggestedQueue)) session.suggestedQueue = [];
      const idx = session.suggestedQueue.findIndex((s: any) => s.id === suggestionId);
      if (idx === -1) {
        ack?.({ ok: false, error: 'پیشنهاد یافت نشد.' });
        return;
      }
      const item = session.suggestedQueue[idx];
      const isAuthor = normalizeTelpatUsername(item.suggestedByUsername) === normalizeTelpatUsername(user.username);
      const canModerate = userCanControlJam(session, user.username) || user.username === session.hostUsername;

      if (action === 'approve') {
        if (!canModerate) {
          ack?.({ ok: false, error: 'فقط میزبان می‌تواند پیشنهادها را به صف اضافه کند.' });
          return;
        }
        const maxQ = Math.min(MAX_QUEUE_LENGTH, getPolicy().maxQueueSize || MAX_QUEUE_LENGTH);
        if ((session.queue || []).length >= maxQ) {
          ack?.({ ok: false, error: 'صف پخش اتاق پر است.' });
          return;
        }
        session.suggestedQueue.splice(idx, 1);
        session.queue.push({
          ...item.track,
          addedByUsername: item.suggestedByUsername,
          addedByDisplayName: item.suggestedByDisplayName,
          addedAt: Date.now(),
        });
        session.updatedAt = Date.now();
        await saveJamSession(session);
        await emitJamSystemMessage(
          session,
          `پیشنهاد «${item.track?.title || item.track?.name}» (${item.suggestedByDisplayName}) به صف محفل اضافه شد.`,
          {},
          user.username,
        );
        io.to(roomName(jamId)).emit('jam:suggestions_sync', {
          jamId,
          suggestedQueue: session.suggestedQueue,
        });
        await emitJamSession(jamId);
        ack?.({ ok: true });
        return;
      }

      if (action === 'reject') {
        if (!canModerate && !isAuthor) {
          ack?.({ ok: false, error: 'شما مجاز به حذف این پیشنهاد نیستید.' });
          return;
        }
        session.suggestedQueue.splice(idx, 1);
        session.updatedAt = Date.now();
        await saveJamSession(session);
        io.to(roomName(jamId)).emit('jam:suggestions_sync', {
          jamId,
          suggestedQueue: session.suggestedQueue,
        });
        await emitJamSession(jamId);
        ack?.({ ok: true });
        return;
      }

      ack?.({ ok: false, error: 'عملیات نامعتبر است.' });
    });

    socket.on('jam:leave', async (dataOrAck?: any, maybeAck?: (response: any) => void) => {
      const ack = typeof dataOrAck === 'function' ? dataOrAck : maybeAck;
      await leaveJamSession(socket.id);
      if (typeof ack === 'function') ack({ ok: true });
    });

    socket.on('jam:close', async (dataOrAck?: any, maybeAck?: (response: any) => void) => {
      const ack = typeof dataOrAck === 'function' ? dataOrAck : maybeAck;
      const data = typeof dataOrAck === 'object' && dataOrAck !== null ? dataOrAck : {};
      const user = resolveVerifiedSocketUser(socket);
      if (!user) {
        ack?.({ ok: false, message: 'ابتدا وارد حساب کاربری شوید.', code: 'AUTH_REQUIRED' });
        return;
      }
      const requestedId = trimStr(data?.jamId, 24).toUpperCase();
      const targetId = requestedId || (await findActiveRoomForUsername(user.username))?.id || '';
      if (!targetId) {
        ack?.({ ok: false, message: 'اتاق فعالی برای بستن یافت نشد.', code: 'NOT_FOUND' });
        return;
      }
      const session = await getJamSession(targetId);
      if (!session) {
        ack?.({ ok: true, alreadyClosed: true });
        return;
      }
      const isHost = normalizeTelpatUsername(session.hostUsername) === normalizeTelpatUsername(user.username);
      if (!isHost && !user.isAdmin) {
        ack?.({ ok: false, message: 'فقط میزبان اتاق می‌تواند اتاق را ببندد.', code: 'FORBIDDEN' });
        return;
      }
      await finalizeJamClose(targetId, 'اتاق تِلپَت توسط میزبان بسته شد.', 'spotify_jam.host_close');
      ack?.({ ok: true, closedJamId: targetId });
    });

    socket.on('jam:chat:history', async (data: any, ack?: (response: any) => void) => {
      const jamId = trimStr(data?.jamId, 24).toUpperCase();
      const user = resolveVerifiedSocketUser(socket);
      if (!user) {
        ack?.({ ok: false, error: 'ابتدا وارد حساب کاربری شوید.', code: 'AUTH_REQUIRED' });
        return;
      }
      const session = await getJamSession(jamId);
      if (!session) {
        ack?.({ ok: false, error: 'اتاق تِلپَت یافت نشد.' });
        return;
      }
      if (!isSessionMember(session, socket.id, user.username) && !user.isAdmin) {
        ack?.({ ok: false, error: 'فقط اعضای اتاق به گفتگو دسترسی دارند.', code: 'FORBIDDEN' });
        return;
      }
      const history = await getJamChatHistory(jamId, JAM_CHAT_HISTORY_LIMIT);
      ack?.({ ok: true, messages: history, chatCount: history.length, chatBodyMaxLen: JAM_CHAT_BODY_MAX_LEN });
    });

    socket.on('jam:chat:send', async (data: any, ack?: (response: any) => void) => {
      const clientHdr = String(socket.handshake.headers?.['x-khime-client'] || socket.handshake.auth?.client || '').trim().toLowerCase();
      const refHdr = String(socket.handshake.headers?.referer || '');
      if (clientHdr === 'eitaa' || /\/eitaa(?:\/|\?|$)/.test(refHdr)) {
        ack?.({ ok: false, error: 'گفت‌وگوی درون‌برنامکی در نسخه برنامک ایتا غیرفعال است.', code: 'EITAA_CHAT_DISABLED' });
        return;
      }
      const jamId = trimStr(data?.jamId, 24).toUpperCase();
      const body = trimStr(data?.body, JAM_CHAT_BODY_MAX_LEN + 10);
      const clientMessageId = trimStr(data?.clientMessageId, 80);
      const session = await getJamSession(jamId);
      const user = resolveVerifiedSocketUser(socket);
      if (!user) {
        ack?.({ ok: false, error: 'ابتدا وارد حساب کاربری شوید.', code: 'AUTH_REQUIRED' });
        return;
      }
      if (!session || session.status === 'closed') {
        ack?.({ ok: false, error: 'اتاق تِلپَت در دسترس نیست.' });
        return;
      }
      if (session.status === 'closing') {
        ack?.({ ok: false, error: 'اتاق در حال بسته شدن است.', code: 'ROOM_CLOSED' });
        return;
      }
      if (!isSessionMember(session, socket.id, user.username)) {
        ack?.({ ok: false, error: 'برای ارسال پیام ابتدا وارد اتاق شوید.', code: 'FORBIDDEN' });
        return;
      }
      const chatPolicy = getPolicy();
      const chatAccess = evaluateTelpatAccess(chatPolicy, user.username, 'chat');
      if (!chatAccess.allowed) {
        ack?.({ ok: false, error: chatAccess.reason, code: chatAccess.code });
        return;
      }
      if (!body) {
        ack?.({ ok: false, error: 'متن پیام خالی است.' });
        return;
      }
      const maxChatLen = Math.min(JAM_CHAT_BODY_MAX_LEN, chatPolicy.chatMaxLength || JAM_CHAT_BODY_MAX_LEN);
      if (body.length > maxChatLen) {
        ack?.({ ok: false, error: `متن پیام بیش از حد طولانی است (حداکثر ${maxChatLen} نویسه).` });
        return;
      }

      let replyTo: any;
      const rt = data?.replyTo;
      if (rt && typeof rt === 'object' && typeof rt.id === 'string' && rt.id.trim()) {
        replyTo = {
          id: trimStr(rt.id, 80),
          body: trimStr(rt.body, 200),
          authorDisplayName: trimStr(rt.authorDisplayName, 80) || 'کاربر',
        };
      }

      const existingHistory = await getJamChatHistory(jamId, JAM_CHAT_HISTORY_LIMIT);
      if (clientMessageId) {
        const dupe = existingHistory.find(
          (m: any) => m.clientMessageId === clientMessageId && m.authorUsername === user.username,
        );
        if (dupe) {
          ack?.({ ok: true, messageId: dupe.id, chatCount: existingHistory.length, deduped: true });
          return;
        }
      }

      const message = {
        id: crypto.randomUUID(),
        jamId,
        authorUsername: user.username,
        authorDisplayName: user.displayName,
        body,
        createdAt: Date.now(),
        ...(replyTo ? { replyTo } : {}),
        ...(clientMessageId ? { clientMessageId } : {}),
      };

      const cappedLen = await saveJamChatMessage(jamId, message, JAM_CHAT_HISTORY_LIMIT);
      session.lastChatAt = message.createdAt;
      session.lastActivityAt = message.createdAt;
      await saveJamSession(session);
      io.to(roomName(jamId)).emit('jam:chat:message', message);
      io.to(roomName(jamId)).emit('jam:chat:meta', {
        jamId,
        chatCount: cappedLen,
        lastMessageAt: message.createdAt,
      });
      await emitSpotifyJamAdminUpdate();
      ack?.({ ok: true, messageId: message.id, chatCount: cappedLen });
    });

    socket.on('admin:spotify_jams:subscribe', async (_payload, ack?: (response: any) => void) => {
      if (!isVerifiedSocketAdmin(socket)) {
        ack?.({ error: 'Forbidden' });
        return;
      }
      socket.join('spotify-jam-admin');
      const summaries = await getSpotifyJamSummaries();
      const maxRooms = getTelpatMaxOpenRooms();
      ack?.({
        ok: true,
        rooms: summaries,
        capacity: {
          maxRooms,
          activeRooms: summaries.length,
          openSlots: Math.max(0, maxRooms - summaries.length),
        },
        storageMode: getTelpatStorageMode(),
        storeHealth: getTelpatStoreHealth(),
      });
    });

    socket.on('admin:spotify_jams:close', async (payload: { jamId?: string; reason?: string } = {}, ack?: (response: any) => void) => {
      if (!isVerifiedSocketAdmin(socket)) {
        ack?.({ error: 'Forbidden' });
        return;
      }
      const jamId = trimStr(payload?.jamId, 24).toUpperCase();
      if (!jamId) {
        ack?.({ error: 'jamId is required' });
        return;
      }
      const reason = trimStr(payload?.reason || 'اتاق تِلپَت توسط مدیر بسته شد.', 300);
      const session = await getJamSession(jamId);
      await finalizeJamClose(jamId, reason, session ? 'spotify_jam.admin_close' : 'spotify_jam.admin_close_stale');
      ack?.({ success: true, alreadyClosed: !session });
    });

    socket.on('admin:monitoring:subscribe', async (_payload, ack?: (response: any) => void) => {
      if (!isVerifiedSocketAdmin(socket)) {
        ack?.({ ok: false, error: 'Forbidden' });
        return;
      }
      socket.join('admin:monitoring');
      ensureMonitoringLoop();
      try {
        const snapshot = await collectServerTelemetrySnapshot();
        ack?.({ ok: true, snapshot });
      } catch {
        ack?.({ ok: false, error: 'Telemetry unavailable' });
      }
    });

    socket.on('admin:monitoring:unsubscribe', () => {
      socket.leave('admin:monitoring');
      const roomSize = io.sockets.adapter.rooms.get('admin:monitoring')?.size || 0;
      if (roomSize === 0 && monitoringTimer) {
        clearInterval(monitoringTimer);
        monitoringTimer = null;
      }
    });

    socket.on('admin:monitoring:rescan_disk', async (_payload, ack?: (response: any) => void) => {
      if (!isVerifiedSocketAdmin(socket)) {
        ack?.({ ok: false, error: 'Forbidden' });
        return;
      }
      try {
        await triggerDiskBreakdownScan(true);
        const snapshot = await collectServerTelemetrySnapshot();
        io.to('admin:monitoring').emit('admin:monitoring:snapshot', snapshot);
        ack?.({ ok: true, snapshot });
      } catch {
        ack?.({ ok: false, error: 'Disk rescan failed' });
      }
    });

    socket.on('disconnect', async () => {
      failedJoinAttempts.delete(socket.id);
      await removeOnlineUser(socket.id);
      await scheduleJamMemberDisconnect(socket.id);
      const roomSize = io.sockets.adapter.rooms.get('admin:monitoring')?.size || 0;
      if (roomSize === 0 && monitoringTimer) {
        clearInterval(monitoringTimer);
        monitoringTimer = null;
      }
    });

    socket.on('listen:duration', (data: { songId?: string; duration?: number }) => {
      const verified = resolveVerifiedSocketUser(socket);
      if (!verified) return;
      const songId = trimStr(data?.songId, MAX_PATH_LEN);
      if (!songId) return;
      void updateListeningDuration(verified.username, songId, Number(data?.duration));
    });
  });

  const cleanupTimers = () => {
    for (const timer of jamDisconnectTimers.values()) clearTimeout(timer);
    jamDisconnectTimers.clear();
    for (const timer of jamClosingTimers.values()) clearTimeout(timer);
    jamClosingTimers.clear();
    failedJoinAttempts.clear();
    if (monitoringTimer) {
      clearInterval(monitoringTimer);
      monitoringTimer = null;
    }
    unsubStreamTelemetry();
  };

  return {
    getSpotifyJamSummaries,
    getRoomDetail,
    getPublicJamList,
    getPublicRoomPreview,
    finalizeJamClose,
    notifyJamRoom,
    setJamClosing,
    setRoomLocked,
    kickMember,
    transferHost,
    clearQueue,
    applyGlobalPolicyChange,
    getPolicy,
    getRealMetrics,
    emitSpotifyJamAdminUpdate,
    broadcastPublicJamList,
    getTelpatMaxOpenRooms,
    countOpenJamRooms,
    findActiveRoomForUsername,
    getAuditLogs: getJamAudit,
    getStorageMode: getTelpatStorageMode,
    getStoreHealth: getTelpatStoreHealth,
    createScheduledCeremonyRoom,
    cleanupTimers,
  };
}
