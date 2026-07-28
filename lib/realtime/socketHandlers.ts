import type { Server, Socket } from 'socket.io';
import os from 'os';
import crypto from 'crypto';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { bumpPlatformMetric } from '../services/platformAnalytics';
import { tryIncrementTrackPlayCount } from '../services/trackPlayStats';
import { createSocketRateLimiter } from './socketConfig';
import {
  redisClient,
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
  getOnlineUsers,
  getOnlineUsersCount,
} from '../persistence/redisClient';

export type SocketHandlerDeps = {
  store: MontiboxDataStore;
  getMusicIndex: () => Record<string, any>[];
  getLoadingProgress: () => { progress: number; stage: string };
};

export function registerSocketHandlers(io: Server, deps: SocketHandlerDeps) {
  const { store, getMusicIndex, getLoadingProgress } = deps;
  
  const allowSocketEvent = createSocketRateLimiter(Number(process.env.SOCKET_RATE_LIMIT_MS || 800));
  const JAM_SYNC_MIN_MS = Number(process.env.JAM_SYNC_MIN_MS || 5000);
  const JAM_PROGRESS_MIN_MS = Number(process.env.JAM_PROGRESS_MIN_MS || 12000);
  const JAM_DISCONNECT_GRACE_MS = 60_000;
  const JAM_CHAT_HISTORY_LIMIT = Math.max(50, Number(process.env.JAM_CHAT_HISTORY_LIMIT || 200));
  const JAM_CHAT_BODY_MAX_LEN = Math.max(200, Number(process.env.JAM_CHAT_BODY_MAX_LEN || 700));
  const jamDisconnectTimers = new Map<string, NodeJS.Timeout>();

  const getSocketIp = (socket: Socket) => {
    const forwarded = socket.handshake.headers['x-forwarded-for'];
    if (forwarded) {
      const ips = Array.isArray(forwarded) ? forwarded : (typeof forwarded === 'string' ? forwarded.split(',') : [forwarded]);
      return ips[0].trim();
    }
    return socket.handshake.address || '127.0.0.1';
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

  const pushSpotifyJamAudit = async (action: string, metadata: Record<string, any> = {}) => {
    const auditObj = {
      id: crypto.randomUUID(),
      action,
      metadata,
      createdAt: Date.now()
    };
    await redisClient.lpush('khime:spotify_jam_audit', JSON.stringify(auditObj));
    await redisClient.ltrim('khime:spotify_jam_audit', 0, 299);
  };

  const getSpotifyJamSummaries = async () => {
    const sessions = await getAllJamSessions();
    const summaries = [];
    for (const session of sessions) {
      if (session.status === 'closed') continue;
      const hostSock = io.sockets.sockets.get(session.hostId);
      const hostConnected = Boolean(hostSock && hostSock.connected);
      const members = [];
      for (const m of session.members) {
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
      const track = session.playbackState.track;
      summaries.push({
        id: session.id,
        leader: session.hostName,
        leaderUserId: session.hostUsername,
        participantCount: session.members.length,
        connectedCount: members.filter((m) => m.connected).length,
        createdAt: session.createdAt,
        lastActiveAt: session.lastActivityAt,
        idleTimeMs: Math.max(0, Date.now() - session.lastActivityAt),
        status: session.status,
        isPublic: session.isPublic,
        controlPolicy: session.controlPolicy || 'everyone',
        currentTrack: track?.title || track?.name || null,
        currentArtist: track?.artist || null,
        isPlaying: Boolean(session.playbackState.isPlaying),
        queueLength: session.queue.length,
        hostConnected,
        members,
        chatActive: Boolean(session.lastChatAt && Date.now() - session.lastChatAt < 10 * 60 * 1000),
        lastChatAt: session.lastChatAt || null,
        closingReason: session.closingReason || null,
      });
    }
    return summaries;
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
      ts: Date.now()
    });
  };

  const finalizeJamClose = async (jamId: string, reason: string, auditAction = 'spotify_jam.closed') => {
    const session = await getJamSession(jamId);
    if (session) {
      session.status = 'closed';
      session.closingReason = reason;
      for (const member of session.members) {
        await deleteSocketJamRoom(member.socketId);
        io.sockets.sockets.get(member.socketId)?.leave(roomName(jamId));
      }
      await deleteJamSession(jamId);
    } else {
      await deleteSocketJamRoom(jamId);
    }
    await deleteJamChatHistory(jamId);
    await deleteJamPlaybackReports(jamId);
    await removePublicJam(jamId);
    io.to(roomName(jamId)).emit('jam:notification', { message: reason });
    io.to(roomName(jamId)).emit('jam:closed', { jamId, reason });
    await broadcastPublicJamList();
    await pushSpotifyJamAudit(auditAction, { jamId, reason });
    await emitSpotifyJamAdminUpdate();
    return Boolean(session);
  };

  const clearJamDisconnectTimer = (socketId: string) => {
    const timer = jamDisconnectTimers.get(socketId);
    if (timer) {
      clearTimeout(timer);
      jamDisconnectTimers.delete(socketId);
    }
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
    await deleteSocketJamRoom(socketId);
    const timer = setTimeout(async () => {
      jamDisconnectTimers.delete(socketId);
      const sess = await getJamSession(jamId);
      const mem = sess?.members.find((m: any) => m.socketId === socketId);
      if (!mem) return;
      if (mem.disconnectGraceUntil && Date.now() < mem.disconnectGraceUntil) return;
      await leaveJamSession(socketId, 'disconnect');
    }, JAM_DISCONNECT_GRACE_MS);
    jamDisconnectTimers.set(socketId, timer);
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

  const sanitizeTrack = (track: any) => {
    if (!track || typeof track !== 'object') return null;
    if (!track.path || !track.name) return null;
    return track;
  };

  const getPlaybackProgress = (state: any) => {
    if (!state) return 0;
    if (!state.isPlaying) return Math.max(0, Number(state.progress || 0));
    const elapsed = (Date.now() - Number(state.updatedAt || Date.now())) / 1000;
    return Math.max(0, Number(state.progress || 0) + elapsed);
  };

  const buildJamSnapshot = (session: any) => ({
    ...session,
    queue: [...session.queue],
    history: [...session.history],
    members: session.members.map((member: any) => ({ ...member })),
    playbackState: {
      ...session.playbackState,
      progress: getPlaybackProgress(session.playbackState)
    }
  });

  const getPublicJamList = async () => {
    if (store.appConfig.publicTelpatDiscoveryEnabled === false) {
      return [];
    }
    const publicIds = await getPublicJamIds();
    const list = [];
    for (const id of publicIds) {
      const session = await getJamSession(id);
      if (!session) {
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
        isPublic: true
      });
    }
    return list;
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

  const getRecoveredUser = async (socket: Socket, userData?: any) => {
    let user = await getOnlineUser(socket.id);
    if (!user && userData?.username && userData?.displayName) {
      user = {
        username: userData.username,
        displayName: userData.displayName,
        profilePic: userData.profilePic || null,
        status: 'idle',
        song: null,
        ip: getSocketIp(socket),
        socketId: socket.id,
        lastSeen: Date.now()
      };
      await setOnlineUser(socket.id, user);
    }
    return user;
  };

  const trackToHistory = (session: any, track: any) => {
    const cleanTrack = sanitizeTrack(track);
    if (!cleanTrack) return;
    if (session.history[0]?.path === cleanTrack.path) return;
    session.history.unshift(cleanTrack);
    session.history = session.history.slice(0, 50);
  };

  const updatePlaybackState = (session: any, patch: Partial<any>) => {
    session.playbackState = {
      ...session.playbackState,
      ...patch,
      progress: Math.max(0, Number(patch.progress ?? session.playbackState.progress ?? 0)),
      isPlaying: typeof patch.isPlaying === 'boolean' ? patch.isPlaying : session.playbackState.isPlaying,
      updatedAt: Date.now()
    };
    session.lastActivityAt = Date.now();
    session.updatedAt = session.lastActivityAt;
    if (session.status === 'idle') {
      session.status = 'active';
    }
  };

  const switchJamTrack = (session: any, track: any, opts: { queue?: any[], progress?: number, isPlaying?: boolean } = {}) => {
    const cleanTrack = sanitizeTrack(track);
    if (!cleanTrack) return false;
    if (session.playbackState.track?.path && session.playbackState.track.path !== cleanTrack.path) {
      trackToHistory(session, session.playbackState.track);
    }
    if (Array.isArray(opts.queue)) {
      session.queue = opts.queue.map(sanitizeTrack).filter(Boolean);
    }
    updatePlaybackState(session, {
      track: cleanTrack,
      progress: Math.max(0, Number(opts.progress ?? 0)),
      isPlaying: typeof opts.isPlaying === 'boolean' ? opts.isPlaying : true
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
      authorDisplayName: 'Telpat',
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
          progress: Math.max(0, Number(payload?.time || 0)),
          isPlaying: session.playbackState.isPlaying
        });
        return true;
      case 'play_track':
      case 'track_change':
        return switchJamTrack(session, payload?.track, {
          queue: Array.isArray(payload?.queue) ? payload.queue : undefined,
          progress: Number(payload?.progress || 0),
          isPlaying: payload?.isPlaying !== false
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
        const currentTrack = sanitizeTrack(session.playbackState.track);
        if (currentTrack) {
          session.queue.unshift(currentTrack);
        }
        updatePlaybackState(session, {
          track: previousTrack,
          progress: 0,
          isPlaying: true
        });
        return true;
      }
      default:
        return false;
    }
  };

  const addMemberToJam = async (session: any, socket: Socket, user: any) => {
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
      joinedAt: Date.now()
    };
    session.members.push(member);
    await setSocketJamRoom(socket.id, session.id);
    session.updatedAt = Date.now();
    return member;
  };

  const leaveJamSession = async (socketId: string, reason: 'left' | 'disconnect' = 'left') => {
    clearJamDisconnectTimer(socketId);
    const jamId = await getSocketJamRoom(socketId);
    await deleteSocketJamRoom(socketId);
    io.sockets.sockets.get(socketId)?.leave(roomName(jamId || ''));

    if (!jamId) {
      const allSessions = await getAllJamSessions();
      for (const session of allSessions) {
        if (session.status === 'closed') continue;
        const idx = session.members.findIndex((m: any) => m.socketId === socketId);
        if (idx === -1) continue;
        session.members.splice(idx, 1);
        await pruneDisconnectedJamMembers(session);
        if (session.members.length === 0) {
          await finalizeJamClose(session.id, 'Telpat closed — everyone left', 'spotify_jam.closed_empty');
        } else {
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
        reason === 'disconnect' ? 'Telpat closed — everyone disconnected' : 'Telpat closed — everyone left',
        'spotify_jam.closed_empty',
      );
      console.log(`[Jam] Session ${jamId} closed (no members)`);
      return;
    }

    if (session.hostId === socketId) {
      const nextHost = session.members[0];
      session.hostId = nextHost.socketId;
      session.hostUsername = nextHost.username;
      session.hostName = nextHost.displayName;
      emitJamNotification(jamId, `${nextHost.displayName} is now the host`);
      console.log(`[Jam] Session ${jamId} host transferred to ${nextHost.displayName}`);
    }

    if (leavingMember) {
      emitJamNotification(
        jamId,
        `${leavingMember.displayName} ${reason === 'disconnect' ? 'disconnected from' : 'left'} the jam`,
      );
    }
    await saveJamSession(session);
    await emitJamSession(jamId);
    await emitSpotifyJamAdminUpdate();
  };

  const updateListeningDuration = async (username: string, songId: string, duration: number) => {
    const d = Number(duration);
    if (isNaN(d) || d <= 0) return;
    await store.incrementListeningDuration(username, songId, d);
    void bumpPlatformMetric(store, 'listenSeconds', Math.min(3600, Math.floor(d))).catch(() => undefined);
  };

  // Reject connections exceeding memory limits (Phase 5)
  io.use((socket, next) => {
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
    console.log(`[Socket] New connection from ${ip} (ID: ${socket.id})`);

    const lp = getLoadingProgress();
    socket.emit('system:loading', { progress: lp.progress, stage: lp.stage });

    // Rate Limiting Middleware on incoming packets (Phase 5)
    socket.use(([event, ...args], next) => {
      const limitMs = Number(process.env.SOCKET_RATE_LIMIT_MS || 800);
      if (event !== 'disconnect' && !allowSocketEvent(socket.id, event, limitMs)) {
        socket.emit('error:rate_limit', { event, message: 'Too many requests. Please slow down.' });
        return;
      }
      next();
    });

    socket.on('user:online', async (data) => {
      const { username, displayName, profilePic } = data;
      if (username) socket.join(`user-playback:${username}`);
      const user = {
        username,
        displayName,
        profilePic,
        status: 'idle',
        song: null,
        ip,
        socketId: socket.id,
        lastSeen: Date.now()
      };
      await setOnlineUser(socket.id, user);
      socket.emit('jam:public_list', await getPublicJamList());
    });

    socket.on('playback:register', (data: { username?: string; deviceId?: string }) => {
      const username = String(data?.username || '').trim();
      if (username) socket.join(`user-playback:${username}`);
    });

    socket.on('user:status', async (data) => {
      const user = await getOnlineUser(socket.id);
      if (user) {
        user.status = data.status;
        user.song = data.song;
        user.lastSeen = Date.now();
        await setOnlineUser(socket.id, user);
      }
    });

    socket.on('jam:create', async (data: { isPublic?: boolean, user?: any } = {}, ack?: (response: any) => void) => {
      try {
        const user = await getRecoveredUser(socket, data.user);
        if (!user) {
          socket.emit('jam:error', { message: 'Please wait a moment and try again (Socket initializing)' });
          socket.emit('user:reannounce');
          ack?.({ ok: false, message: 'Socket initializing' });
          return;
        }

        await leaveJamSession(socket.id);
        const openRooms = await countOpenJamRooms();
        if (openRooms >= getTelpatMaxOpenRooms()) {
          socket.emit('jam:error', { message: 'Telpat capacity is full right now. Try again in a moment.' });
          ack?.({ ok: false, message: 'Telpat capacity is full right now', code: 'ROOM_CAPACITY_REACHED' });
          return;
        }

        const jamId = Math.random().toString(36).substring(2, 9).toUpperCase();
        const session = {
          id: jamId,
          hostId: socket.id,
          hostUsername: user.username,
          hostName: user.displayName,
          members: [{
            socketId: socket.id,
            username: user.username,
            displayName: user.displayName,
            profilePic: user.profilePic || null,
            joinedAt: Date.now()
          }],
          playbackState: {
            track: null,
            progress: 0,
            isPlaying: false,
            updatedAt: Date.now(),
            updatedBy: user.username
          },
          queue: [],
          history: [],
          isPublic: !!data.isPublic,
          status: 'active',
          lastActivityAt: Date.now(),
          closingReason: null,
          lastChatAt: null,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          controlPolicy: 'everyone',
          controllerUsernames: [user.username],
        };

        await saveJamSession(session);
        await setSocketJamRoom(socket.id, jamId);
        if (session.isPublic) await addPublicJam(jamId);

        socket.join(roomName(jamId));
        const snapshot = buildJamSnapshot(session);
        socket.emit('jam:created', snapshot);
        socket.emit('jam:session', snapshot);
        ack?.({ ok: true, session: snapshot });
        if (session.isPublic) await broadcastPublicJamList();
        await emitSpotifyJamAdminUpdate();
        await pushSpotifyJamAudit('spotify_jam.create', { jamId, hostUsername: user.username });
        void bumpPlatformMetric(store, 'telpatCreates', 1).catch(() => undefined);
      } catch (error) {
        console.error('[Jam] jam:create crashed', error);
        socket.emit('jam:error', { message: 'Server failed to create jam' });
        ack?.({ ok: false, message: 'Server failed to create jam' });
      }
    });

    socket.on('jam:join', async (data, ack?: (response: any) => void) => {
      try {
        const jamId = String(typeof data === 'string' ? data : data?.jamId || '').toUpperCase().trim();
        const user = await getRecoveredUser(socket, typeof data === 'object' ? data.user : null);

        if (!user) {
          socket.emit('jam:error', { message: 'Unable to identify user for jam session' });
          ack?.({ ok: false, message: 'Unable to identify user' });
          return;
        }

        const session = await getJamSession(jamId);
        if (!session) {
          socket.emit('jam:error', 'Session not found');
          ack?.({ ok: false, message: 'Session not found' });
          return;
        }
        if (session.status === 'closed' || session.status === 'closing') {
          socket.emit('jam:error', { message: session.closingReason || 'Session is closing' });
          ack?.({ ok: false, message: session.closingReason || 'Session is closing', code: 'ROOM_CLOSED' });
          return;
        }

        const currentMembership = await getSocketJamRoom(socket.id);
        if (currentMembership && currentMembership !== jamId) {
          await leaveJamSession(socket.id);
        }

        await addMemberToJam(session, socket, user);
        updatePlaybackState(session, {});
        await saveJamSession(session);
        socket.join(roomName(jamId));

        const snapshot = buildJamSnapshot(session);
        socket.emit('jam:joined', snapshot);
        ack?.({ ok: true, session: snapshot });
        emitJamNotification(jamId, `${user.displayName} joined the jam`, socket.id);
        await emitJamSession(jamId);
        await emitSpotifyJamAdminUpdate();
        await pushSpotifyJamAudit('spotify_jam.join', { jamId, username: user.username });
        void bumpPlatformMetric(store, 'telpatJoins', 1).catch(() => undefined);
      } catch (error) {
        console.error('[Jam] jam:join crashed', error);
        socket.emit('jam:error', { message: 'Server failed to join jam' });
        ack?.({ ok: false, message: 'Server failed to join jam' });
      }
    });

    socket.on('jam:fetch_public', async () => {
      socket.emit('jam:public_list', await getPublicJamList());
    });

    socket.on('jam:sync', async (data) => {
      const jamId = String(data?.jamId || '').toUpperCase().trim();
      if (!allowSocketEvent(socket.id, `jam:sync:${jamId}`, JAM_SYNC_MIN_MS)) return;
      const session = await getJamSession(jamId);
      const user = await getOnlineUser(socket.id);
      if (!session || !user) return;
      if (session.hostUsername !== user.username) return;

      const playbackState = data?.playbackState || {};
      const nextTrack = sanitizeTrack(playbackState.track) || session.playbackState.track;
      updatePlaybackState(session, {
        track: nextTrack,
        progress: Number(playbackState.progress ?? getPlaybackProgress(session.playbackState)),
        isPlaying: typeof playbackState.isPlaying === 'boolean' ? playbackState.isPlaying : session.playbackState.isPlaying,
        updatedBy: user.username
      });

      await saveJamSession(session);
      await emitJamSession(jamId);
    });

    socket.on('jam:progress_report', async (data) => {
      const jamId = String(data?.jamId || '').toUpperCase().trim();
      if (!allowSocketEvent(socket.id, `jam:progress:${jamId}`, JAM_PROGRESS_MIN_MS)) return;
      const session = await getJamSession(jamId);
      const user = await getOnlineUser(socket.id);
      if (!session || !user) return;
      if (!session.members.some((m: any) => m.socketId === socket.id || m.username === user.username)) return;
      const progress = Number(data?.progress);
      if (Number.isNaN(progress) || progress < 0) return;
      await saveJamPlaybackReport(jamId, user.username, progress, Date.now());
    });

    socket.on('jam:offsets_poll', async (data) => {
      const jamId = String(data?.jamId || '').toUpperCase().trim();
      const session = await getJamSession(jamId);
      const user = await getOnlineUser(socket.id);
      if (!session || !user) return;
      if (!session.members.some((m: any) => m.socketId === socket.id || m.username === user.username)) return;
      const hostProg = getPlaybackProgress(session.playbackState);
      const now = Date.now();
      const rep = await getJamPlaybackReports(jamId);
      const members = session.members.map((m: any) => {
        const e = rep[m.username];
        const fresh = e && now - e.at < 15000;
        const deltaSec = fresh && session.playbackState.track ? Math.round((e!.progress - hostProg) * 10) / 10 : null;
        return { username: m.username, displayName: m.displayName, deltaSec };
      });
      io.to(roomName(jamId)).emit('jam:sync_offsets', { jamId, hostProgress: hostProg, members });
    });

    socket.on('jam:sync_room', async (data, ack?: (response: any) => void) => {
      const jamId = String(data?.jamId || '').toUpperCase().trim();
      const mode = String(data?.mode || 'host').toLowerCase();
      const session = await getJamSession(jamId);
      const user = await getOnlineUser(socket.id);
      if (!session || !user) { ack?.({ ok: false, error: 'No session' }); return; }
      if (!session.members.some((m: any) => m.socketId === socket.id || m.username === user.username)) { ack?.({ ok: false, error: 'Not in room' }); return; }
      if (!session.playbackState.track) { ack?.({ ok: false, error: 'Nothing playing' }); return; }
      
      const hostProg = getPlaybackProgress(session.playbackState);
      const now = Date.now();
      const rep = await getJamPlaybackReports(jamId);
      const progs: number[] = [hostProg];
      for (const m of session.members) {
        const e = rep[m.username];
        if (e && now - e.at < 15000) progs.push(e.progress);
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
      });
      session.playbackState.updatedBy = user.username;
      await saveJamSession(session);
      await emitJamSession(jamId);
      ack?.({ ok: true, target });
    });

    socket.on('jam:control', async (data, ack?: (response: any) => void) => {
      const jamId = String(data?.jamId || '').toUpperCase().trim();
      const session = await getJamSession(jamId);
      const user = await getOnlineUser(socket.id);
      if (!session || !user) { ack?.({ ok: false, error: 'No session' }); return; }
      if (!session.members.some((member: any) => member.socketId === socket.id || member.username === user.username)) { ack?.({ ok: false, error: 'Not in room' }); return; }
      if (!userCanControlJam(session, user.username)) {
        ack?.({ ok: false, error: 'Only the host can control playback right now.' });
        return;
      }

      const trackBefore = session.playbackState.track;
      const wasPlayingBefore = session.playbackState.isPlaying;
      const applied = applyJamCommand(session, data?.command, data?.payload);
      if (!applied) { ack?.({ ok: false, error: 'Bad command' }); return; }

      session.playbackState.updatedBy = user.username;
      await saveJamSession(session);
      await emitJamSession(jamId);

      const command = String(data?.command || '');
      const trackAfter = session.playbackState.track;
      const trackLabel = (t: any) => t ? `${t.title || t.name}${t.artist ? ' — ' + t.artist : ''}` : '';
      const who = `${user.displayName} (@${user.username})`;
      if (command === 'play_track' || command === 'track_change') {
        await emitJamSystemMessage(session, `${who} is playing ${trackLabel(trackAfter) || 'a track'}`, {}, user.username);
      } else if (command === 'next' || command === 'prev') {
        await emitJamSystemMessage(session, `${who} skipped to ${trackLabel(trackAfter) || 'the next track'}`, {}, user.username);
      } else if (command === 'play' && !wasPlayingBefore && session.playbackState.isPlaying) {
        await emitJamSystemMessage(session, `${who} resumed playback`, {}, user.username);
      } else if (command === 'pause' && wasPlayingBefore && !session.playbackState.isPlaying) {
        await emitJamSystemMessage(session, `${who} paused playback`, {}, user.username);
      }
      if (!trackBefore && trackAfter && (command === 'play' || command === 'play_track')) {
        await emitJamSystemMessage(session, `Now playing: ${trackLabel(trackAfter)}`);
      }
      ack?.({ ok: true });
    });

    socket.on('jam:control_policy:set', async (data, ack?: (response: any) => void) => {
      const jamId = String(data?.jamId || '').toUpperCase().trim();
      const session = await getJamSession(jamId);
      const user = await getOnlineUser(socket.id);
      if (!session || !user) { ack?.({ ok: false, error: 'No session' }); return; }
      if (user.username !== session.hostUsername) {
        ack?.({ ok: false, error: 'Only the host can change the control policy' });
        return;
      }
      const next = String(data?.policy || '');
      if (!['everyone', 'host', 'invited'].includes(next)) {
        ack?.({ ok: false, error: 'Unknown policy' });
        return;
      }
      session.controlPolicy = next as 'everyone' | 'host' | 'invited';
      const list = Array.isArray(data?.controllerUsernames)
        ? data.controllerUsernames.filter((u: any) => typeof u === 'string')
        : (session.controllerUsernames || []);
      if (!list.includes(session.hostUsername)) list.push(session.hostUsername);
      session.controllerUsernames = list;
      session.updatedAt = Date.now();
      await saveJamSession(session);
      await emitJamSession(jamId);
      await emitJamSystemMessage(
        session,
        next === 'everyone'
          ? `${user.displayName} unlocked playback — everyone can drive now`
          : next === 'host'
            ? `${user.displayName} locked playback to host only`
            : `${user.displayName} restricted playback to invited controllers (${list.length})`,
        {},
        user.username,
      );
      ack?.({ ok: true });
    });

    socket.on('jam:queue_update', async (data) => {
      const jamId = String(data?.jamId || '').toUpperCase().trim();
      const session = await getJamSession(jamId);
      const user = await getOnlineUser(socket.id);
      if (!session || !user) return;
      if (!session.members.some((member: any) => member.socketId === socket.id || member.username === user.username)) return;

      session.queue = Array.isArray(data?.queue)
        ? data.queue.map((t: any) => {
          const s = sanitizeTrack(t);
          if (!s) return null;
          return {
            ...s,
            addedByUsername: t?.addedByUsername || user.username,
            addedByDisplayName: t?.addedByDisplayName || user.displayName,
          };
        }).filter(Boolean)
        : [];
      session.updatedAt = Date.now();
      await saveJamSession(session);
      await emitJamSession(jamId);
    });

    socket.on('jam:add_to_queue', async (data) => {
      const jamId = String(data?.jamId || '').toUpperCase().trim();
      const session = await getJamSession(jamId);
      const user = await getOnlineUser(socket.id);
      const sanitized = sanitizeTrack(data?.track);
      if (!session || !user || !sanitized) return;
      if (!session.members.some((member: any) => member.socketId === socket.id || member.username === user.username)) return;
      const track = {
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
      const where = data?.position === 'next' ? 'play next' : 'the queue';
      await emitJamSystemMessage(session, `${user.displayName} added ${track.title || track.name} to ${where}`, {}, user.username);
      await saveJamSession(session);
      await emitJamSession(jamId);
    });

    socket.on('jam:remove_from_queue', async (data) => {
      const jamId = String(data?.jamId || '').toUpperCase().trim();
      const session = await getJamSession(jamId);
      const user = await getOnlineUser(socket.id);
      const index = Number(data?.index);
      if (!session || !user || Number.isNaN(index)) return;
      if (!session.members.some((member: any) => member.socketId === socket.id || member.username === user.username)) return;
      const removed = session.queue[index];
      if (!removed) return;

      session.queue.splice(index, 1);
      session.updatedAt = Date.now();
      await emitJamSystemMessage(session, `${user.displayName} removed ${removed.title || removed.name} from the queue`, {}, user.username);
      await saveJamSession(session);
      await emitJamSession(jamId);
    });

    socket.on('jam:leave', async () => {
      await leaveJamSession(socket.id);
    });

    socket.on('jam:chat:history', async (data, ack?: (response: any) => void) => {
      const jamId = String(data?.jamId || '').toUpperCase().trim();
      const session = await getJamSession(jamId);
      if (!session) {
        ack?.({ ok: false, error: 'Telpat room not found' });
        return;
      }
      const history = await getJamChatHistory(jamId, JAM_CHAT_HISTORY_LIMIT);
      ack?.({ ok: true, messages: history, chatCount: history.length, chatBodyMaxLen: JAM_CHAT_BODY_MAX_LEN });
    });

    socket.on('jam:chat:send', async (data, ack?: (response: any) => void) => {
      const jamId = String(data?.jamId || '').toUpperCase().trim();
      const body = String(data?.body || '').trim();
      const clientMessageId = String(data?.clientMessageId || '').slice(0, 80);
      const session = await getJamSession(jamId);
      const user = await getOnlineUser(socket.id);
      if (!session || !user) {
        ack?.({ ok: false, error: 'Telpat session is not available' });
        return;
      }
      if (!body) {
        ack?.({ ok: false, error: 'Message is empty' });
        return;
      }
      if (body.length > JAM_CHAT_BODY_MAX_LEN) {
        ack?.({ ok: false, error: `Message is too long (max ${JAM_CHAT_BODY_MAX_LEN} chars)` });
        return;
      }

      let replyTo: any;
      const rt = data?.replyTo;
      if (rt && typeof rt === 'object' && typeof (rt as any).id === 'string' && String((rt as any).id).trim()) {
        replyTo = {
          id: String((rt as any).id).trim().slice(0, 80),
          body: String((rt as any).body ?? '').trim().slice(0, 200),
          authorDisplayName: String((rt as any).authorDisplayName ?? '').trim().slice(0, 80),
        };
        if (!replyTo.authorDisplayName) replyTo.authorDisplayName = 'Member';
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
      session.lastChatAt = Date.now();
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
      const socketUser = (socket.request as any).session?.user?.username;
      if (socketUser !== 'admin') {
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
          openSlots: Math.max(0, maxRooms - summaries.length)
        }
      });
    });

    socket.on('admin:spotify_jams:close', async (payload: { jamId?: string; reason?: string } = {}, ack?: (response: any) => void) => {
      const socketUser = (socket.request as any).session?.user?.username;
      if (socketUser !== 'admin') {
        ack?.({ error: 'Forbidden' });
        return;
      }
      const jamId = String(payload?.jamId || '').toUpperCase().trim();
      if (!jamId) {
        ack?.({ error: 'jamId is required' });
        return;
      }
      const reason = String(payload?.reason || 'Telpat closed by admin').trim();
      const session = await getJamSession(jamId);
      await finalizeJamClose(jamId, reason, session ? 'spotify_jam.admin_close' : 'spotify_jam.admin_close_stale');
      ack?.({ success: true, alreadyClosed: !session });
    });

    socket.on('disconnect', async () => {
      await removeOnlineUser(socket.id);
      await scheduleJamMemberDisconnect(socket.id);
    });

    socket.on('listen:duration', (data) => {
      const { username, songId, duration } = data;
      if (!username || !songId) return;
      console.log(`[Socket] listen:duration from ${username} for ${songId}: ${duration}s`);
      updateListeningDuration(username, songId, duration);
    });
  });
}
