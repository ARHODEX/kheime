/**
 * Automated verification for Telpat Control Center global switches, access policies,
 * room lock/kick/transfer-host/clear-queue, real metrics, safe user search, and RBAC.
 */
import assert from 'assert';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import express from 'express';
import { Server as SocketIOServer } from 'socket.io';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import { registerSocketHandlers } from '../lib/realtime/socketHandlers';
import { registerTelpatRoutes } from '../lib/routes/registerTelpatRoutes';
import {
  defaultTelpatPolicy,
  evaluateTelpatAccess,
  validateAndMergeTelpatPolicy,
} from '../lib/services/telpatPolicy';
import { initTelpatStore } from '../lib/persistence/telpatStore';
import { MontiboxDataStore } from '../lib/persistence/montiboxDataStore';

let passed = 0;
function ok(name: string) {
  passed += 1;
  console.log(`PASS ${passed}: ${name}`);
}

function connectSocket(port: number, user: { username: string; displayName: string; role?: string }): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const client = ioClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      auth: user,
      query: { username: user.username, displayName: user.displayName },
    });
    const timer = setTimeout(() => reject(new Error('socket connect timeout')), 5000);
    client.on('connect', () => {
      clearTimeout(timer);
      resolve(client);
    });
    client.on('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function emitAck<T = any>(socket: ClientSocket, event: string, payload?: any): Promise<T> {
  return new Promise((resolve) => {
    socket.emit(event, payload, (resp: T) => resolve(resp));
  });
}

async function main() {
  // 1. Unit tests for fail-closed evaluateTelpatAccess & policy validation
  const base = defaultTelpatPolicy();
  assert.strictEqual(evaluateTelpatAccess(null as any, 'alice', 'create').allowed, false);
  assert.strictEqual(evaluateTelpatAccess({ ...base, enabled: false }, 'alice', 'create').code, 'TELPAT_DISABLED');
  assert.strictEqual(evaluateTelpatAccess({ ...base, maintenanceMode: true }, 'alice', 'create').code, 'MAINTENANCE_MODE');
  assert.strictEqual(evaluateTelpatAccess({ ...base, allowCreate: false }, 'alice', 'create').code, 'CREATE_SUSPENDED');
  assert.strictEqual(evaluateTelpatAccess({ ...base, allowJoin: false }, 'alice', 'join').code, 'JOIN_SUSPENDED');
  assert.strictEqual(evaluateTelpatAccess({ ...base, chatEnabled: false }, 'alice', 'chat').code, 'CHAT_DISABLED');
  assert.strictEqual(
    evaluateTelpatAccess({ ...base, accessMode: 'allowlist', allowlist: ['bob'] }, 'alice', 'create').code,
    'NOT_IN_ALLOWLIST',
  );
  assert.strictEqual(
    evaluateTelpatAccess({ ...base, accessMode: 'allowlist', allowlist: ['alice'] }, 'alice', 'create').allowed,
    true,
  );
  assert.strictEqual(
    evaluateTelpatAccess({ ...base, denylist: ['alice'] }, 'alice', 'create').code,
    'USER_DENYLISTED',
  );
  assert.strictEqual(
    evaluateTelpatAccess({ ...base, userExpiry: { alice: Date.now() - 1000 } }, 'alice', 'create').code,
    'ACCESS_EXPIRED',
  );
  let invalidRejected = false;
  try {
    validateAndMergeTelpatPolicy(base, { maxRoomParticipants: 99999 });
  } catch {
    invalidRejected = true;
  }
  assert.strictEqual(invalidRejected, true);
  ok('Fail-closed Telpat policy evaluator and validation bounds pass');

  // 2. Integration test with isolated store + Express + Socket.IO
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-tp-ctrl-'));
  delete process.env.MONGO_URI;
  const store = new MontiboxDataStore(tmpRoot);
  await store.init();
  await store.saveUserRow({
    username: 'alice',
    profile: { displayName: 'Alice', phone: '09120000001', password: 'SECRET_PASSWORD_HASH' },
    playlists: [],
    favorites: [],
    favoritePlaylists: [],
    listeningHistory: [],
    listeningStats: { daily: {} },
  });
  await store.saveUserRow({
    username: 'bob',
    profile: { displayName: 'Bob', phone: '09120000002', password: 'SECRET_PASSWORD_HASH_2' },
    playlists: [],
    favorites: [],
    favoritePlaylists: [],
    listeningHistory: [],
    listeningStats: { daily: {} },
  });

  process.env.TELPAT_STORE = 'memory';
  await initTelpatStore();
  const app = express();
  app.use(express.json());
  const server = http.createServer(app);
  const io = new SocketIOServer(server);

  io.use((socket, next) => {
    const auth = socket.handshake.auth as any;
    (socket.request as any).session = {
      user: {
        username: auth.username,
        displayName: auth.displayName,
        role: auth.role || 'user',
        isAdmin: auth.role === 'owner' || auth.role === 'admin',
      },
    };
    next();
  });

  const telpat = registerSocketHandlers(io, { store });
  registerTelpatRoutes(app, {
    store,
    telpat,
    adminAuthenticate: (req: any, res: any, next: any) => {
      const role = req.headers['x-test-role'];
      if (role === 'owner' || role === 'limited') {
        req.session = { admin: true, adminRole: role, adminUsername: role };
        return next();
      }
      res.status(403).json({ message: 'Forbidden' });
    },
    ownerAuthenticate: (req: any, res: any, next: any) => {
      if (req.headers['x-test-role'] === 'owner') {
        req.session = { admin: true, adminRole: 'owner', adminUsername: 'owner' };
        return next();
      }
      res.status(403).json({ message: 'Forbidden' });
    },
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const socks: ClientSocket[] = [];

  try {
    const alice = await connectSocket(port, { username: 'alice', displayName: 'Alice' });
    const bob = await connectSocket(port, { username: 'bob', displayName: 'Bob' });
    socks.push(alice, bob);

    // 3. Create room & verify real roomsCreatedToday metric
    const created = await emitAck(alice, 'jam:create', { isPublic: true });
    assert.strictEqual(created.ok, true);
    const jamId = created.session.id;

    const metricsRes = await fetch(`${baseUrl}/api/admin/telpat/metrics`, { headers: { 'x-test-role': 'owner' } });
    assert.strictEqual(metricsRes.status, 200);
    const metrics = await metricsRes.json();
    assert.strictEqual(metrics.totalActive, 1);
    assert.strictEqual(metrics.roomsCreatedToday, 1);
    ok('Room creation increments real roomsCreatedToday metric');

    // 4. Owner locks room -> Bob cannot join
    const lockLimited = await fetch(`${baseUrl}/api/admin/spotify-jams/rooms/${jamId}/lock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-role': 'limited' },
      body: JSON.stringify({ locked: true }),
    });
    assert.strictEqual(lockLimited.status, 403);

    const lockOwner = await fetch(`${baseUrl}/api/admin/spotify-jams/rooms/${jamId}/lock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-role': 'owner' },
      body: JSON.stringify({ locked: true }),
    });
    assert.strictEqual(lockOwner.status, 200);

    const blockedJoin = await emitAck(bob, 'jam:join', { jamId });
    assert.strictEqual(blockedJoin.ok, false);
    assert.strictEqual(blockedJoin.code, 'ROOM_LOCKED');

    // Unlock and let Bob join
    await fetch(`${baseUrl}/api/admin/spotify-jams/rooms/${jamId}/lock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-role': 'owner' },
      body: JSON.stringify({ locked: false }),
    });
    await new Promise((r) => setTimeout(r, 320));
    const okJoin = await emitAck(bob, 'jam:join', { jamId });
    assert.strictEqual(okJoin.ok, true, JSON.stringify(okJoin));
    ok('Room lock/unlock blocks/allows new joins and enforces Owner RBAC');

    // 5. Add track to queue & Owner clears queue
    await emitAck(alice, 'jam:add_to_queue', { jamId, track: { path: '/a/1.mp3', name: 'Track 1' } });
    const detailBefore = await (await fetch(`${baseUrl}/api/admin/telpat/rooms/${jamId}`, { headers: { 'x-test-role': 'owner' } })).json();
    assert.strictEqual(detailBefore.room.queue.length, 1);
    const cleared = await (await fetch(`${baseUrl}/api/admin/spotify-jams/rooms/${jamId}/clear-queue`, {
      method: 'POST',
      headers: { 'x-test-role': 'owner' },
    })).json();
    assert.strictEqual(cleared.clearedCount, 1);
    ok('Room detail inspect and Owner clear-queue work end-to-end');

    // 6. Transfer host to Bob & kick Alice
    const txRes = await fetch(`${baseUrl}/api/admin/spotify-jams/rooms/${jamId}/transfer-host`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-role': 'owner' },
      body: JSON.stringify({ nextHostUsername: 'bob' }),
    });
    assert.strictEqual(txRes.status, 200);
    const kickRes = await fetch(`${baseUrl}/api/admin/spotify-jams/rooms/${jamId}/kick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-role': 'owner' },
      body: JSON.stringify({ username: 'alice' }),
    });
    assert.strictEqual(kickRes.status, 200);
    const detailAfter = await (await fetch(`${baseUrl}/api/admin/telpat/rooms/${jamId}`, { headers: { 'x-test-role': 'owner' } })).json();
    assert.strictEqual(detailAfter.room.leaderUserId, 'bob');
    assert.strictEqual(detailAfter.room.participantCount, 1);
    ok('Transfer host and kick member update authoritative room state');

    // 7. Safe user search returns zero PII
    const searchRes = await (await fetch(`${baseUrl}/api/admin/telpat/users/search?q=ali`, { headers: { 'x-test-role': 'limited' } })).json();
    assert.strictEqual(searchRes.users.length, 1);
    const rawSearch = JSON.stringify(searchRes);
    assert.ok(!rawSearch.includes('09120000001'));
    assert.ok(!rawSearch.includes('SECRET_PASSWORD_HASH'));
    ok('Telpat user search returns zero phone/password PII');

    // 8. Selective allowlist access enforced on Socket.IO + REST
    const putPolicyLimited = await fetch(`${baseUrl}/api/admin/telpat/policy`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-test-role': 'limited' },
      body: JSON.stringify({ accessMode: 'allowlist' }),
    });
    assert.strictEqual(putPolicyLimited.status, 403);

    await fetch(`${baseUrl}/api/admin/telpat/policy`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-test-role': 'owner' },
      body: JSON.stringify({ accessMode: 'allowlist' }),
    });
    await new Promise((r) => setTimeout(r, 320));
    const deniedCreate = await emitAck(alice, 'jam:create', { isPublic: false });
    assert.strictEqual(deniedCreate.ok, false);
    assert.strictEqual(deniedCreate.code, 'NOT_IN_ALLOWLIST');

    await fetch(`${baseUrl}/api/admin/telpat/access/user`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-role': 'owner' },
      body: JSON.stringify({ username: 'alice', action: 'allow', reason: 'beta-user' }),
    });
    await new Promise((r) => setTimeout(r, 320));
    const allowedCreate = await emitAck(alice, 'jam:create', { isPublic: false });
    assert.strictEqual(allowedCreate.ok, true);
    ok('Allowlist rollout mode blocks non-listed users and grants listed users');

    // 9. Global shutdown with immediate policy closes open rooms & blocks REST/Socket
    await fetch(`${baseUrl}/api/admin/telpat/policy`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-test-role': 'owner' },
      body: JSON.stringify({ enabled: false, shutdownPolicy: 'immediate' }),
    });
    const afterShutdown = await (await fetch(`${baseUrl}/api/admin/telpat/metrics`, { headers: { 'x-test-role': 'owner' } })).json();
    assert.strictEqual(afterShutdown.totalActive, 0);
    const publicDisabled = await (await fetch(`${baseUrl}/api/telpat/public`)).json();
    assert.strictEqual(publicDisabled.telpatEnabled, false);
    assert.strictEqual(publicDisabled.rooms.length, 0);
    await new Promise((r) => setTimeout(r, 320));
    const createWhileOff = await emitAck(alice, 'jam:create', {});
    assert.strictEqual(createWhileOff.ok, false);
    assert.strictEqual(createWhileOff.code, 'TELPAT_DISABLED');
    ok('Global disable with immediate shutdown closes rooms and blocks REST + Socket.IO');

    console.log(`\nALL TELPAT CONTROL TESTS PASSED: ${passed}/${passed}`);
  } finally {
    telpat.cleanupTimers();
    for (const s of socks) s.close();
    io.close();
    server.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('TELPAT CONTROL TEST FAILED:', err);
  process.exit(1);
});
