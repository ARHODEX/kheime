import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import { execSync, spawn } from 'node:child_process';
import express from 'express';
import session from 'express-session';
import Redis from 'ioredis';
import { Server as SocketIOServer } from 'socket.io';
import { io as ioClient, type Socket } from 'socket.io-client';
import {
  initTelpatStore,
  closeTelpatStore,
  getTelpatStoreHealth,
  resetTelpatMemoryStore,
  saveJamSession,
  getJamSession,
  deleteJamSession,
  getAllJamSessions,
  addPublicJam,
  getPublicJamIds,
  saveJamChatMessage,
  getJamChatHistory,
  saveJamPlaybackReport,
  getJamPlaybackReports,
  setOnlineUser,
  getOnlineUsersCount,
  pushJamAudit,
  getJamAudit,
  redisKeyPrefix,
} from '../lib/persistence/telpatStore';
import { buildSocketServerOptions } from '../lib/realtime/socketConfig';
import { registerSocketHandlers } from '../lib/realtime/socketHandlers';
import { registerTelpatRoutes } from '../lib/routes/registerTelpatRoutes';

const REDIS_PORT = 16379;
const REDIS_DIR = '/tmp/telpat-redis-test';
const REDIS_PID = `${REDIS_DIR}/redis.pid`;
const REDIS_LOG = `${REDIS_DIR}/redis.log`;
const REDIS_URL = `redis://127.0.0.1:${REDIS_PORT}`;
const TEST_PREFIX = 'telpat_test:';

function startRedis(): void {
  fs.mkdirSync(REDIS_DIR, { recursive: true });
  execSync(
    `redis-server --port ${REDIS_PORT} --bind 127.0.0.1 --dir ${REDIS_DIR} --save "" --appendonly no --daemonize yes --pidfile ${REDIS_PID} --logfile ${REDIS_LOG}`,
  );
}

function stopRedis(): void {
  if (fs.existsSync(REDIS_PID)) {
    const pid = fs.readFileSync(REDIS_PID, 'utf8').trim();
    if (pid) {
      try {
        process.kill(Number(pid), 'SIGTERM');
      } catch {}
    }
  }
}

async function waitForRedisPing(timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const out = execSync(`redis-cli -h 127.0.0.1 -p ${REDIS_PORT} ping`, { stdio: 'pipe' }).toString().trim();
      if (out === 'PONG') return;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Timed out waiting for isolated Redis to respond to PING');
}

async function waitForHealth(
  predicate: (h: ReturnType<typeof getTelpatStoreHealth>) => boolean,
  timeoutMs = 8000,
): Promise<ReturnType<typeof getTelpatStoreHealth>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const h = getTelpatStoreHealth();
    if (predicate(h)) return h;
    await new Promise((r) => setTimeout(r, 150));
  }
  return getTelpatStoreHealth();
}

function makeFakeStore() {
  const appConfig: Record<string, any> = {
    telpatMaxOpenRooms: 10,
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

function spawnAppInstance(label: string) {
  return new Promise<{
    baseUrl: string;
    proc: ReturnType<typeof spawn>;
    stop: () => Promise<void>;
  }>((resolve, reject) => {
    const proc = spawn('./node_modules/.bin/tsx', ['scripts/telpat-test-instance.ts'], {
      env: {
        ...process.env,
        REDIS_URL,
        TELPAT_STORE: 'redis',
        TELPAT_REDIS_PREFIX: TEST_PREFIX,
        SOCKET_RATE_LIMIT_MS: '10',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    const timer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch {}
      reject(new Error(`Instance ${label} timed out starting. stderr=${stderr}`));
    }, 10_000);
    proc.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    proc.stdout.on('data', (d) => {
      const m = d.toString().match(/READY:(\d+)/);
      if (m) {
        clearTimeout(timer);
        resolve({
          baseUrl: `http://127.0.0.1:${m[1]}`,
          proc,
          stop: () =>
            new Promise<void>((done) => {
              let settled = false;
              const finish = () => {
                if (settled) return;
                settled = true;
                done();
              };
              proc.once('exit', finish);
              try { proc.kill('SIGTERM'); } catch { finish(); }
              setTimeout(() => {
                try { proc.kill('SIGKILL'); } catch {}
                finish();
              }, 1200).unref();
            }),
        });
      }
    });
  });
}

async function emitAck<T = any>(socket: Socket, event: string, payload?: any): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Timeout ack ${event}`)), 4000);
    socket.emit(event, payload, (res: T) => {
      clearTimeout(t);
      resolve(res);
    });
  });
}

async function loginAndSocket(baseUrl: string, user: { username: string; displayName: string; isAdmin?: boolean }) {
  const res = await fetch(`${baseUrl}/__test/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(user),
  });
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0] || '';
  const socket = ioClient(baseUrl, {
    path: '/socket.io',
    transports: ['websocket'],
    extraHeaders: { Cookie: cookie },
    forceNew: true,
    reconnection: false,
  });
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Timeout waiting for socket connect')), 4000);
    socket.once('connect', () => { clearTimeout(t); resolve(); });
    socket.once('connect_error', (e) => { clearTimeout(t); reject(e); });
  });
  socket.emit('user:online', {});
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Timeout waiting for jam:public_list')), 4000);
    socket.once('jam:public_list', () => { clearTimeout(t); resolve(); });
  });
  return { socket, cookie };
}

async function main() {
  let passed = 0;
  const check = async (name: string, fn: () => Promise<void> | void) => {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  };

  process.env.REDIS_URL = REDIS_URL;
  process.env.TELPAT_STORE = 'redis';
  process.env.TELPAT_REDIS_PREFIX = TEST_PREFIX;
  delete process.env.TELPAT_STRICT_REDIS;

  console.log(`[test-telpat-redis] Starting isolated Redis 7 on 127.0.0.1:${REDIS_PORT} (prefix="${TEST_PREFIX}")...`);
  startRedis();
  await waitForRedisPing();

  const inspect = new Redis(REDIS_URL);
  let instA: Awaited<ReturnType<typeof spawnAppInstance>> | null = null;
  let instB: Awaited<ReturnType<typeof spawnAppInstance>> | null = null;

  try {
    await initTelpatStore();
    resetTelpatMemoryStore();

    await check('Connects to isolated Redis and reports healthy redis mode', () => {
      const h = getTelpatStoreHealth();
      assert.equal(h.configuredMode, 'redis');
      assert.equal(h.activeMode, 'redis');
      assert.equal(h.redisConnected, true);
      assert.equal(h.degraded, false);
      assert.equal(h.prefix, TEST_PREFIX);
    });

    await check('Persistence works for sessions, public set, chat, reports, online users, and audit log', async () => {
      const sessionObj = {
        id: 'TESTROOM0001',
        hostId: 'sock-1',
        hostUsername: 'ali',
        hostName: 'علی',
        members: [],
        playbackState: { track: null, progress: 0, isPlaying: false, updatedAt: Date.now() },
        queue: [],
        history: [],
        isPublic: true,
        status: 'active',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      await saveJamSession(sessionObj);
      await addPublicJam('TESTROOM0001');
      await saveJamChatMessage('TESTROOM0001', { id: 'm1', body: 'سلام ردیس' }, 50);
      await saveJamPlaybackReport('TESTROOM0001', 'ali', 42.5, Date.now());
      await setOnlineUser('sock-1', { username: 'ali' });
      await pushJamAudit({ id: 'a1', action: 'test', createdAt: Date.now() });

      const got = await getJamSession('TESTROOM0001');
      assert.equal(got?.id, 'TESTROOM0001');
      assert.deepEqual(await getPublicJamIds(), ['TESTROOM0001']);
      const chat = await getJamChatHistory('TESTROOM0001', 50);
      assert.equal(chat.length, 1);
      assert.equal(chat[0].body, 'سلام ردیس');
      const reports = await getJamPlaybackReports('TESTROOM0001');
      assert.equal(reports.ali.progress, 42.5);
      assert.equal(await getOnlineUsersCount(), 1);
      const audit = await getJamAudit(10);
      assert.equal(audit[0].id, 'a1');
    });

    await check('Actual Redis TTL is set (<=86400s) and expired keys auto-prune from active_jams', async () => {
      const prefix = redisKeyPrefix();
      const ttl = await inspect.ttl(`${prefix}jam:TESTROOM0001`);
      const chatTtl = await inspect.ttl(`${prefix}jam_chat:TESTROOM0001`);
      const pubTtl = await inspect.ttl(`${prefix}public_jams`);
      assert.ok(ttl > 86_000 && ttl <= 86_400, `Expected jam TTL near 86400, got ${ttl}`);
      assert.ok(chatTtl > 86_000 && chatTtl <= 86_400, `Expected chat TTL near 86400, got ${chatTtl}`);
      assert.ok(pubTtl > 86_000 && pubTtl <= 86_400, `Expected public_jams TTL near 86400, got ${pubTtl}`);

      // Simulate expiry by setting 1-second TTL
      await saveJamSession({ id: 'EXPIRESOON01', hostId: 'x', hostUsername: 'u', members: [], status: 'active' });
      await inspect.expire(`${prefix}jam:EXPIRESOON01`, 1);
      await new Promise((r) => setTimeout(r, 1200));
      const all = await getAllJamSessions();
      assert.equal(all.some((s) => s.id === 'EXPIRESOON01'), false);
      const isMember = await inspect.sismember(`${prefix}active_jams`, 'EXPIRESOON01');
      assert.equal(isMember, 0);
      await deleteJamSession('TESTROOM0001');
    });

    // Multi-instance verification (2 separate Node processes sharing isolated Redis)
    instA = await spawnAppInstance('A');
    instB = await spawnAppInstance('B');
    const hostA = await loginAndSocket(instA.baseUrl, { username: 'ali', displayName: 'علی' });
    const adminB = await loginAndSocket(instB.baseUrl, { username: 'mod', displayName: 'مدیر', isAdmin: true });

    let sharedRoomId = '';
    await check('Multi-instance: room created on Instance A is immediately visible via REST on Instance B', async () => {
      const created = await emitAck<any>(hostA.socket, 'jam:create', { isPublic: true });
      assert.equal(created.ok, true);
      sharedRoomId = created.session.id;

      const pubB = await fetch(`${instB!.baseUrl}/api/telpat/public`).then((r) => r.json());
      assert.equal(pubB.ok, true);
      assert.ok(pubB.rooms.some((rm: any) => rm.id === sharedRoomId));

      const previewB = await fetch(`${instB!.baseUrl}/api/telpat/rooms/${sharedRoomId}`).then((r) => r.json());
      assert.equal(previewB.ok, true);
      assert.equal(previewB.room.hostName, 'علی');
      assert.equal(previewB.room.id, sharedRoomId);

      const adminRoomsB = await fetch(`${instB!.baseUrl}/api/admin/spotify-jams/rooms`, {
        headers: { Cookie: adminB.cookie },
      }).then((r) => r.json());
      assert.equal(adminRoomsB.storageMode, 'redis');
      assert.equal(adminRoomsB.storeHealth?.redisConnected, true);
      assert.ok(adminRoomsB.rooms.some((rm: any) => rm.id === sharedRoomId));
    });

    await check('Multi-instance: concurrent creates across A and B produce unique codes and accurate Redis count', async () => {
      const u1 = await loginAndSocket(instA!.baseUrl, { username: 'u1', displayName: 'کاربر۱' });
      const u2 = await loginAndSocket(instB!.baseUrl, { username: 'u2', displayName: 'کاربر۲' });
      const [r1, r2] = await Promise.all([
        emitAck<any>(u1.socket, 'jam:create', { isPublic: true }),
        emitAck<any>(u2.socket, 'jam:create', { isPublic: true }),
      ]);
      assert.equal(r1.ok, true);
      assert.equal(r2.ok, true);
      assert.notEqual(r1.session.id, r2.session.id);

      const pubA = await fetch(`${instA!.baseUrl}/api/telpat/public`).then((r) => r.json());
      assert.equal(pubA.rooms.length, 3);
      await emitAck(u1.socket, 'jam:leave');
      await emitAck(u2.socket, 'jam:leave');
      u1.socket.disconnect();
      u2.socket.disconnect();
    });

    await check('Multi-instance: cross-instance Socket.IO broadcast limitation confirmed (no @socket.io/redis-adapter)', async () => {
      let sawCrossBroadcast = false;
      const listener = () => {
        sawCrossBroadcast = true;
      };
      hostA.socket.on('jam:closed', listener);
      await fetch(`${instB!.baseUrl}/api/admin/spotify-jams/rooms/${sharedRoomId}/close`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: adminB.cookie },
        body: JSON.stringify({ reason: 'closed from B' }),
      });
      await new Promise((r) => setTimeout(r, 300));
      hostA.socket.off('jam:closed', listener);

      // REST consistency works immediately across instances:
      const checkA = await fetch(`${instA!.baseUrl}/api/telpat/rooms/${sharedRoomId}`);
      assert.equal(checkA.status, 404);
      console.log(`        (cross-instance socket jam:closed broadcast received without redis-adapter: ${sawCrossBroadcast})`);
    });

    hostA.socket.disconnect();
    adminB.socket.disconnect();
    await instA.stop();
    await instB.stop();
    instA = null;
    instB = null;

    await check('Redis outage triggers degraded fallback (observable) & strict mode refuses silent writes', async () => {
      stopRedis();
      const degradedHealth = await waitForHealth((h) => h.degraded && !h.redisConnected, 5000);
      assert.equal(degradedHealth.activeMode, 'memory');
      assert.equal(degradedHealth.degraded, true);
      assert.equal(degradedHealth.redisConnected, false);

      // Non-strict mode falls back explicitly and increments fallbackWrites
      const beforeFb = degradedHealth.fallbackWrites;
      await saveJamSession({ id: 'OUTAGEFALL01', hostId: 'x', hostUsername: 'ali', members: [], status: 'active' });
      const afterFb = getTelpatStoreHealth();
      assert.equal(afterFb.fallbackWrites, beforeFb + 1);
      const localRead = await getJamSession('OUTAGEFALL01');
      assert.equal(localRead?.id, 'OUTAGEFALL01');

      // Strict mode throws instead of silently diverging
      process.env.TELPAT_STRICT_REDIS = '1';
      await assert.rejects(
        () => saveJamSession({ id: 'STRICTFAIL01', hostId: 'x', hostUsername: 'ali', members: [], status: 'active' }),
        /TELPAT_STRICT_REDIS/,
      );
      delete process.env.TELPAT_STRICT_REDIS;
    });

    await check('Redis recovery automatically reconnects and clears degraded state', async () => {
      startRedis();
      await waitForRedisPing();
      const recovered = await waitForHealth((h) => h.redisConnected && !h.degraded, 8000);
      assert.equal(recovered.activeMode, 'redis');
      assert.equal(recovered.redisConnected, true);
      assert.equal(recovered.degraded, false);
      assert.ok(recovered.lastReconnectAt !== null);

      // Confirm new writes go to Redis and NOT memory fallback
      const prevFb = recovered.fallbackWrites;
      await saveJamSession({ id: 'RECOVERED001', hostId: 'x', hostUsername: 'ali', members: [], status: 'active' });
      assert.equal(getTelpatStoreHealth().fallbackWrites, prevFb);
      const raw = await inspect.get(`${TEST_PREFIX}jam:RECOVERED001`);
      assert.ok(raw && raw.includes('RECOVERED001'));

      // Explicit check: outage memory write is NOT present in Redis (explains why degraded banner matters!)
      const outageInRedis = await inspect.get(`${TEST_PREFIX}jam:OUTAGEFALL01`);
      assert.equal(outageInRedis, null);
    });

    console.log(`\n[test-telpat-redis] ALL ${passed} REDIS TESTS PASSED!`);
  } finally {
    if (instA) await instA.stop();
    if (instB) await instB.stop();
    try {
      const keys = await inspect.keys(`${TEST_PREFIX}*`);
      if (keys.length > 0) await inspect.del(...keys);
    } catch {}
    try { await inspect.quit(); } catch { inspect.disconnect(); }
    await closeTelpatStore();
    stopRedis();
    try { fs.rmSync(REDIS_DIR, { recursive: true, force: true }); } catch {}
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('[test-telpat-redis] FAILED:', err);
  stopRedis();
  try { fs.rmSync(REDIS_DIR, { recursive: true, force: true }); } catch {}
  process.exit(1);
});
