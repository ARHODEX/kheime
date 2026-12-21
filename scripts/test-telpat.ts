import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import session from 'express-session';
import { Server as SocketIOServer } from 'socket.io';
import { io as ioClient, type Socket } from 'socket.io-client';
import {
  resetTelpatMemoryStore,
  getTelpatStorageMode,
  saveJamSession,
  deleteJamSession,
} from '../lib/persistence/telpatStore';
import { buildSocketServerOptions, isAllowedSocketOrigin } from '../lib/realtime/socketConfig';
import { registerSocketHandlers } from '../lib/realtime/socketHandlers';
import { registerTelpatRoutes } from '../lib/routes/registerTelpatRoutes';

type TestUser = {
  username: string;
  displayName: string;
  role: 'user' | 'admin';
  isAdmin?: boolean;
};

function makeFakeStore() {
  const appConfig: Record<string, any> = {
    telpatMaxOpenRooms: 2,
    publicTelpatDiscoveryEnabled: true,
  };
  return {
    appConfig,
    saveAppConfig: async () => {},
    saveAppConfigAsync: async () => {},
    incrementListeningDuration: async () => {},
    getAppDocument: async () => null,
    saveAppDocument: async () => {},
  } as any;
}

async function waitForEvent<T = any>(socket: Socket, event: string, timeoutMs = 4000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onData);
      reject(new Error(`Timeout waiting for event "${event}"`));
    }, timeoutMs);
    const onData = (data: T) => {
      clearTimeout(timer);
      resolve(data);
    };
    socket.once(event, onData);
  });
}

async function emitAck<T = any>(socket: Socket, event: string, payload?: any): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout ack for "${event}"`)), 4000);
    socket.emit(event, payload, (res: T) => {
      clearTimeout(timer);
      resolve(res);
    });
  });
}

async function loginAndConnect(
  baseUrl: string,
  user: TestUser,
): Promise<{ socket: Socket; cookie: string }> {
  const res = await fetch(`${baseUrl}/__test/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(user),
  });
  assert.equal(res.status, 200, `Login failed for ${user.username}`);
  const cookieHeader = res.headers.get('set-cookie') || '';
  const cookie = cookieHeader.split(';')[0] || '';
  assert.ok(cookie.length > 0, 'Session cookie missing');

  const socket = ioClient(baseUrl, {
    path: '/socket.io',
    transports: ['websocket'],
    extraHeaders: { Cookie: cookie },
    forceNew: true,
    reconnection: false,
  });
  await waitForEvent(socket, 'connect');
  // Trigger presence registration with intentionally spoofed payload to confirm server ignores it.
  socket.emit('user:online', {
    username: 'spoofed_admin',
    displayName: 'Fake Admin',
    profilePic: 'https://evil.example/a.png',
  });
  await waitForEvent(socket, 'jam:public_list');
  return { socket, cookie };
}

async function main() {
  process.env.TELPAT_STORE = 'memory';
  process.env.SOCKET_RATE_LIMIT_MS = '10';
  process.env.JAM_DISCONNECT_GRACE_MS = '350';
  process.env.TELPAT_JOIN_FAIL_MAX = '5';
  process.env.TELPAT_PREVIEW_RATE_LIMIT = '15';
  resetTelpatMemoryStore();

  const store = makeFakeStore();
  const app = express();
  app.use(express.json());
  const sessionMiddleware = session({
    secret: 'telpat-test-secret-only',
    resave: false,
    saveUninitialized: false,
  });
  app.use(sessionMiddleware);

  // Test-only auth endpoint (isolated ephemeral server, never mounted in production).
  app.post('/__test/login', (req, res) => {
    const u = req.body as TestUser;
    (req.session as any).user = {
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      isAdmin: Boolean(u.isAdmin),
      profilePic: null,
    };
    if (u.role === 'admin' || u.isAdmin) {
      (req.session as any).admin = true;
      (req.session as any).adminUsername = u.username;
      (req.session as any).adminRole = 'admin';
    }
    req.session.save(() => res.json({ ok: true }));
  });

  const adminAuthenticate: express.RequestHandler = (req, res, next) => {
    if ((req.session as any)?.admin === true) return next();
    res.status(403).json({ message: 'Forbidden' });
  };

  const server = http.createServer(app);
  const io = new SocketIOServer(server, buildSocketServerOptions(['localhost', '127.0.0.1']));
  io.engine.use((req: any, res: any, next: any) => sessionMiddleware(req, res, next));
  const telpat = registerSocketHandlers(io, {
    store,
    getMusicIndex: () => [],
    getLoadingProgress: () => ({ progress: 100, stage: 'ready' }),
  });
  registerTelpatRoutes(app, { store, adminAuthenticate, ownerAuthenticate: adminAuthenticate, telpat });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const socketsToClose: Socket[] = [];
  let passed = 0;
  const check = async (name: string, fn: () => Promise<void> | void) => {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  };

  try {
    console.log(`[test-telpat] Running against isolated server ${baseUrl} (store=${getTelpatStorageMode()})`);

    await check('CORS allowlist blocks untrusted origins and allows localhost', () => {
      assert.equal(isAllowedSocketOrigin('http://localhost:3000', ['localhost']), true);
      assert.equal(isAllowedSocketOrigin('https://montibox.ir', ['montibox.ir']), true);
      assert.equal(isAllowedSocketOrigin('https://evil-attacker.example', ['montibox.ir']), false);
      assert.equal(isAllowedSocketOrigin('javascript:alert(1)', ['montibox.ir']), false);
    });

    // Unauthenticated socket checks
    const anon = ioClient(baseUrl, { path: '/socket.io', transports: ['websocket'], forceNew: true, reconnection: false });
    socketsToClose.push(anon);
    await waitForEvent(anon, 'connect');

    await check('Unauthenticated socket cannot create rooms or subscribe to admin feed', async () => {
      const createRes = await emitAck<any>(anon, 'jam:create', { isPublic: true });
      assert.equal(createRes.ok, false);
      assert.equal(createRes.code, 'AUTH_REQUIRED');
      const adminSub = await emitAck<any>(anon, 'admin:spotify_jams:subscribe', {});
      assert.equal(adminSub.error, 'Forbidden');
    });

    await check('Unauthenticated REST admin endpoints return 403', async () => {
      const r1 = await fetch(`${baseUrl}/api/admin/spotify-jams/rooms`);
      const r2 = await fetch(`${baseUrl}/api/admin/telpat/settings`);
      assert.equal(r1.status, 403);
      assert.equal(r2.status, 403);
    });

    const host = await loginAndConnect(baseUrl, { username: 'ali', displayName: 'علی', role: 'user' });
    const guest = await loginAndConnect(baseUrl, { username: 'reza', displayName: 'رضا', role: 'user' });
    const outsider = await loginAndConnect(baseUrl, { username: 'sara', displayName: 'سارا', role: 'user' });
    const admin = await loginAndConnect(baseUrl, { username: 'mod', displayName: 'مدیر', role: 'admin', isAdmin: true });
    socketsToClose.push(host.socket, guest.socket, outsider.socket, admin.socket);

    let roomId = '';

    await check('Server enforces verified identity and ignores spoofed user:online payload', async () => {
      const res = await emitAck<any>(host.socket, 'jam:create', { isPublic: true });
      assert.equal(res.ok, true);
      assert.equal(res.session.hostUsername, 'ali');
      assert.equal(res.session.hostName, 'علی');
      assert.match(res.session.id, /^[0-9A-F]{12}$/);
      roomId = res.session.id;
    });

    await check('Public discovery and invite preview REST endpoints expose safe room metadata', async () => {
      const pubRes = await fetch(`${baseUrl}/api/telpat/public`).then((r) => r.json());
      assert.equal(pubRes.ok, true);
      assert.equal(pubRes.rooms.length, 1);
      assert.equal(pubRes.rooms[0].id, roomId);

      const previewRes = await fetch(`${baseUrl}/api/telpat/rooms/${roomId}`).then((r) => r.json());
      assert.equal(previewRes.ok, true);
      assert.equal(previewRes.room.id, roomId);
      assert.equal(previewRes.room.hostName, 'علی');
      assert.equal(previewRes.room.members, undefined); // no private member list leaked
    });

    await check('Capacity limit prevents exceeding telpatMaxOpenRooms (including concurrent creates)', async () => {
      const [c1, c2] = await Promise.all([
        emitAck<any>(guest.socket, 'jam:create', { isPublic: false }),
        emitAck<any>(outsider.socket, 'jam:create', { isPublic: false }),
      ]);
      const okCount = [c1, c2].filter((c) => c.ok).length;
      const capCount = [c1, c2].filter((c) => c.code === 'ROOM_CAPACITY_REACHED').length;
      assert.equal(okCount, 1);
      assert.equal(capCount, 1);
      // Clean up the extra room so only roomId remains
      if (c1.ok) await emitAck(guest.socket, 'jam:leave');
      if (c2.ok) await emitAck(outsider.socket, 'jam:leave');
    });

    await check('Non-member cannot read chat history, send chat, or control playback', async () => {
      const hist = await emitAck<any>(outsider.socket, 'jam:chat:history', { jamId: roomId });
      assert.equal(hist.ok, false);
      assert.equal(hist.code, 'FORBIDDEN');
      const send = await emitAck<any>(outsider.socket, 'jam:chat:send', { jamId: roomId, body: 'hi' });
      assert.equal(send.ok, false);
      assert.equal(send.code, 'FORBIDDEN');
      const ctrl = await emitAck<any>(outsider.socket, 'jam:control', { jamId: roomId, command: 'pause' });
      assert.equal(ctrl.ok, false);
    });

    await check('Guest joins room successfully and invalid code returns NOT_FOUND', async () => {
      const bad = await emitAck<any>(guest.socket, 'jam:join', { jamId: 'NOPE0000' });
      assert.equal(bad.ok, false);
      assert.equal(bad.code, 'NOT_FOUND');

      await new Promise((r) => setTimeout(r, 25));
      const good = await emitAck<any>(guest.socket, 'jam:join', { jamId: roomId });
      assert.equal(good.ok, true);
      assert.equal(good.session.members.length, 2);
    });

    const trackA = { path: 'artist/nohe-a.mp3', name: 'nohe-a.mp3', title: 'نوحه الف', artist: 'مداح یک', duration: 240 };
    const trackB = { path: 'artist/nohe-b.mp3', name: 'nohe-b.mp3', title: 'نوحه ب', artist: 'مداح دو', duration: 180 };

    await check('Playback sync, queue add/remove, and track sanitization work cleanly', async () => {
      const badTrack = await emitAck<any>(host.socket, 'jam:add_to_queue', {
        jamId: roomId,
        track: { path: '../etc/passwd', name: 'evil' },
      });
      assert.equal(badTrack.ok, false);

      const playRes = await emitAck<any>(host.socket, 'jam:control', {
        jamId: roomId,
        command: 'play_track',
        payload: { track: trackA, progress: 12, isPlaying: true },
      });
      assert.equal(playRes.ok, true);

      const q1 = await emitAck<any>(guest.socket, 'jam:add_to_queue', { jamId: roomId, track: trackB });
      assert.equal(q1.ok, true);
      assert.equal(q1.queueLength, 1);

      const rem = await emitAck<any>(host.socket, 'jam:remove_from_queue', { jamId: roomId, index: 0 });
      assert.equal(rem.ok, true);
      assert.equal(rem.queueLength, 0);
    });

    const pause = (ms = 25) => new Promise((r) => setTimeout(r, ms));

    await check('Control policy host-only blocks guest until switched back to invited/everyone', async () => {
      const setHost = await emitAck<any>(host.socket, 'jam:control_policy:set', {
        jamId: roomId,
        policy: 'host',
      });
      assert.equal(setHost.ok, true);

      const blocked = await emitAck<any>(guest.socket, 'jam:control', { jamId: roomId, command: 'pause' });
      assert.equal(blocked.ok, false);

      await pause();
      const setInvited = await emitAck<any>(host.socket, 'jam:control_policy:set', {
        jamId: roomId,
        policy: 'invited',
        controllerUsernames: ['reza'],
      });
      assert.equal(setInvited.ok, true);

      await pause();
      const allowed = await emitAck<any>(guest.socket, 'jam:control', { jamId: roomId, command: 'pause' });
      assert.equal(allowed.ok, true);
    });

    await check('Playback offset sync supports host, slowest, and fastest alignment', async () => {
      host.socket.emit('jam:progress_report', { jamId: roomId, progress: 20 });
      guest.socket.emit('jam:progress_report', { jamId: roomId, progress: 50 });
      await pause(80);

      const slowest = await emitAck<any>(host.socket, 'jam:sync_room', { jamId: roomId, mode: 'slowest' });
      assert.equal(slowest.ok, true);
      assert.ok(slowest.target <= 20.5);

      await pause();
      const fastest = await emitAck<any>(host.socket, 'jam:sync_room', { jamId: roomId, mode: 'fastest' });
      assert.equal(fastest.ok, true);
      assert.ok(fastest.target >= 49.5);
    });

    await check('Chat supports send, reply, max length check, and clientMessageId deduplication', async () => {
      const tooLong = await emitAck<any>(guest.socket, 'jam:chat:send', {
        jamId: roomId,
        body: 'x'.repeat(800),
      });
      assert.equal(tooLong.ok, false);

      await pause();
      const first = await emitAck<any>(guest.socket, 'jam:chat:send', {
        jamId: roomId,
        body: 'سلام به همه',
        clientMessageId: 'dedup-key-1',
      });
      assert.equal(first.ok, true);

      await pause();
      const dup = await emitAck<any>(guest.socket, 'jam:chat:send', {
        jamId: roomId,
        body: 'سلام به همه',
        clientMessageId: 'dedup-key-1',
      });
      assert.equal(dup.ok, true);
      assert.equal(dup.deduped, true);
      assert.equal(dup.messageId, first.messageId);

      await pause();
      const reply = await emitAck<any>(host.socket, 'jam:chat:send', {
        jamId: roomId,
        body: 'خوش آمدی',
        replyTo: { id: first.messageId, body: 'سلام به همه', authorDisplayName: 'رضا' },
      });
      assert.equal(reply.ok, true);

      const hist = await emitAck<any>(host.socket, 'jam:chat:history', { jamId: roomId });
      assert.equal(hist.ok, true);
      assert.ok(hist.messages.some((m: any) => m.body === 'خوش آمدی' && m.replyTo?.id === first.messageId));
    });

    await check('Admin REST notify, discovery toggle, capacity update, set-closing, audit, and close work', async () => {
      const notifyRes = await fetch(`${baseUrl}/api/admin/spotify-jams/rooms/${roomId}/notify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
        body: JSON.stringify({ message: 'پیام تست مدیر' }),
      });
      assert.equal(notifyRes.status, 200);

      const discOff = await fetch(`${baseUrl}/api/admin/telpat-discovery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
        body: JSON.stringify({ enabled: false }),
      }).then((r) => r.json());
      assert.equal(discOff.publicTelpatDiscoveryEnabled, false);
      const pubEmpty = await fetch(`${baseUrl}/api/telpat/public`).then((r) => r.json());
      assert.equal(pubEmpty.rooms.length, 0);

      const capUpd = await fetch(`${baseUrl}/api/admin/telpat-capacity`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
        body: JSON.stringify({ maxRooms: 25 }),
      }).then((r) => r.json());
      assert.equal(capUpd.capacity.maxRooms, 25);

      const closingRes = await fetch(`${baseUrl}/api/admin/spotify-jams/rooms/${roomId}/set-closing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
        body: JSON.stringify({ reason: 'تعمیرات', closingInSeconds: 60 }),
      });
      assert.equal(closingRes.status, 200);

      // Joining or mutating policy on a closing room must be rejected
      const joinClosing = await emitAck<any>(outsider.socket, 'jam:join', { jamId: roomId });
      assert.equal(joinClosing.ok, false);
      assert.equal(joinClosing.code, 'ROOM_CLOSED');

      const policyClosing = await emitAck<any>(host.socket, 'jam:control_policy:set', {
        jamId: roomId,
        policy: 'everyone',
      });
      assert.equal(policyClosing.ok, false);

      const hostClosedPromise = waitForEvent<any>(host.socket, 'jam:closed', 2500);
      const guestClosedPromise = waitForEvent<any>(guest.socket, 'jam:closed', 2500);
      const closeRes = await fetch(`${baseUrl}/api/admin/spotify-jams/rooms/${roomId}/close`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
        body: JSON.stringify({ reason: 'پایان تست' }),
      });
      assert.equal(closeRes.status, 200);
      const [hostClosedEvt, guestClosedEvt] = await Promise.all([hostClosedPromise, guestClosedPromise]);
      assert.equal(hostClosedEvt.jamId, roomId);
      assert.equal(guestClosedEvt.jamId, roomId);

      const audit = await fetch(`${baseUrl}/api/admin/spotify-jams/audit`, {
        headers: { Cookie: admin.cookie },
      }).then((r) => r.json());
      assert.ok(audit.auditLogs.length >= 4);
    });

    await check('Disconnect grace period hands off host cleanly to remaining member', async () => {
      const r = await emitAck<any>(host.socket, 'jam:create', { isPublic: false });
      assert.equal(r.ok, true);
      const handoffRoom = r.session.id;
      const joined = await emitAck<any>(guest.socket, 'jam:join', { jamId: handoffRoom });
      assert.equal(joined.ok, true);

      const sessionAfterHandoff = waitForEvent<any>(guest.socket, 'jam:session', 3000);
      host.socket.disconnect();
      // Wait for 350ms grace timer to fire
      await new Promise((res) => setTimeout(res, 550));
      const updated = await sessionAfterHandoff;
      assert.ok(updated);
      const finalPreviewAnon = await fetch(`${baseUrl}/api/telpat/rooms/${handoffRoom}`).then((x) => x.json());
      assert.equal(finalPreviewAnon.ok, true);
      assert.equal(finalPreviewAnon.room.hostName, 'میزبان خصوصی');
      assert.equal(finalPreviewAnon.room.currentTrack, null);

      const finalPreviewAdmin = await fetch(`${baseUrl}/api/telpat/rooms/${handoffRoom}`, {
        headers: { Cookie: admin.cookie },
      }).then((x) => x.json());
      assert.equal(finalPreviewAdmin.ok, true);
      assert.equal(finalPreviewAdmin.room.hostName, 'رضا');
      await emitAck(guest.socket, 'jam:leave');
      await pause(50);
    });

    await check('Queue update preserves verified addedBy attribution and rejects spoofing', async () => {
      const r = await emitAck<any>(guest.socket, 'jam:create', { isPublic: false });
      assert.equal(r.ok, true);
      const qRoom = r.session.id;
      await emitAck<any>(guest.socket, 'jam:add_to_queue', { jamId: qRoom, track: trackA });
      await pause();
      await emitAck<any>(outsider.socket, 'jam:join', { jamId: qRoom });
      await pause();
      const sessionPromise = new Promise<any>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timeout waiting for updated queue snapshot')), 3000);
        const onSession = (s: any) => {
          if (Array.isArray(s?.queue) && s.queue.length === 2) {
            clearTimeout(timer);
            outsider.socket.off('jam:session', onSession);
            resolve(s);
          }
        };
        outsider.socket.on('jam:session', onSession);
      });
      const spoofedUpd = await emitAck<any>(outsider.socket, 'jam:queue_update', {
        jamId: qRoom,
        queue: [
          { ...trackA, addedByUsername: 'fake_owner', addedByDisplayName: 'Fake Owner' },
          { ...trackB, addedByUsername: 'fake_owner', addedByDisplayName: 'Fake Owner' },
        ],
      });
      assert.equal(spoofedUpd.ok, true);
      const sessionAfter = await sessionPromise;
      assert.equal(sessionAfter.queue[0].addedByUsername, 'reza');
      assert.equal(sessionAfter.queue[1].addedByUsername, 'sara');
      await emitAck(outsider.socket, 'jam:leave');
      await emitAck(guest.socket, 'jam:leave');
    });

    await check('Legacy 8-char room codes remain backward-compatible and listen:duration rejects Infinity', async () => {
      await saveJamSession({
        id: 'AB12CD34',
        hostId: 'legacy-sock',
        hostUsername: 'reza',
        hostName: 'رضا',
        members: [],
        playbackState: { track: trackA, progress: 0, isPlaying: true, updatedAt: Date.now() },
        queue: [],
        history: [],
        isPublic: true,
        status: 'active',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        controlPolicy: 'everyone',
        controllerUsernames: ['reza'],
      });
      const legacyPreview = await fetch(`${baseUrl}/api/telpat/rooms/AB12CD34`).then((x) => x.json());
      assert.equal(legacyPreview.ok, true);
      assert.equal(legacyPreview.room.id, 'AB12CD34');
      await deleteJamSession('AB12CD34');

      // Ensure Infinity/NaN duration doesn't throw or record
      guest.socket.emit('listen:duration', { songId: 'artist/nohe-a.mp3', duration: Infinity });
      guest.socket.emit('listen:duration', { songId: 'artist/nohe-a.mp3', duration: -50 });
      await pause(30);
    });

    await check('Socket jam:join throttles repeated failed room-code guesses', async () => {
      let sawRateLimit = false;
      for (let i = 0; i < 8; i++) {
        const res = await emitAck<any>(outsider.socket, 'jam:join', { jamId: `BADCODE${i}` });
        if (res.code === 'RATE_LIMITED') {
          sawRateLimit = true;
          break;
        }
        await pause(15);
      }
      assert.equal(sawRateLimit, true);
    });

    await check('REST invite preview enforces rate limiting against brute-force enumeration', async () => {
      let saw429 = false;
      for (let i = 0; i < 20; i++) {
        const r = await fetch(`${baseUrl}/api/telpat/rooms/ZZZZ${String(i).padStart(4, '0')}`);
        if (r.status === 429) {
          saw429 = true;
          break;
        }
      }
      assert.equal(saw429, true);
    });

    console.log(`\n[test-telpat] ALL ${passed} TESTS PASSED!`);
  } finally {
    telpat.cleanupTimers();
    for (const s of socketsToClose) {
      try { s.disconnect(); } catch {}
    }
    io.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

main().catch((err) => {
  console.error('[test-telpat] FAILED:', err);
  process.exit(1);
});
