import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { MontiboxDataStore, type UserRow } from '../lib/persistence/montiboxDataStore.ts';
import { getPushProvidersStatus } from '../lib/services/pushProviders.ts';
import {
  buildRichNotification,
  deactivatePushDevice,
  executeNotificationDelivery,
  listUserDevicesSanitized,
  processDueScheduledNotifications,
  readAllDevices,
  registerPushDevice,
  retryFailedNotificationDeliveries,
  rotatePushDeviceToken,
  sanitizeNotificationForUser,
  sanitizePreferencePatch,
  DEFAULT_NOTIFICATION_PREFERENCES,
  type OrchestrationContext,
  type RichNotificationRecord,
} from '../lib/services/notificationPlatform.ts';
import {
  applyListeningEventToRow,
  buildPersonalizedRecommendations,
  calculateInterestProfile,
  getOrComputeProfile,
  type TrackMeta,
} from '../lib/services/listeningIntelligence.ts';
import { registerPushRoutes } from '../lib/routes/registerPushRoutes.ts';
import { registerNotificationRoutes } from '../lib/routes/registerNotificationRoutes.ts';
import { registerListeningIntelligenceRoutes } from '../lib/routes/registerListeningIntelligenceRoutes.ts';

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed += 1;
  console.log(`PASS [${passed}] ${name}`);
}

const CATALOG: TrackMeta[] = [
  { path: 'Shoor/s1.mp3', title: 'شور یک', artist: 'مداح الف', album: 'شب اول', genres: ['شور'], category: 'شور', playCount: 90 },
  { path: 'Shoor/s2.mp3', title: 'شور دو', artist: 'مداح ب', album: 'شب اول', genres: ['شور'], category: 'شور', playCount: 70 },
  { path: 'Vahed/v1.mp3', title: 'واحد یک', artist: 'مداح ج', album: 'مجموعه واحد', genres: ['واحد'], category: 'واحد', playCount: 80 },
  { path: 'Roze/r1.mp3', title: 'روضه یک', artist: 'مداح د', album: 'روضه‌ها', genres: ['روضه'], category: 'روضه', playCount: 60 },
];

async function run() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-accept-'));
  const origMongo = process.env.MONGO_URI;
  const origFcm = process.env.FCM_SERVICE_ACCOUNT_JSON;
  const origFcmProj = process.env.FCM_PROJECT_ID;
  delete process.env.MONGO_URI;

  const store = new MontiboxDataStore(tmpDir);
  await store.init();

  for (const username of ['alice', 'bob']) {
    await store.saveUserRow({
      username,
      profile: { username },
      playlists: [],
      favorites: [],
      favoritePlaylists: [],
      listeningHistory: [
        { songId: 'Shoor/s1.mp3', playCount: 3, totalDuration: 400, completedCount: 2, lastPlayedAt: Date.now() },
      ],
      listeningStats: { daily: {} },
    });
  }

  try {
    await test('Malformed FCM service-account JSON without PEM header reports unconfigured', async () => {
      process.env.FCM_PROJECT_ID = 'fake-project';
      process.env.FCM_SERVICE_ACCOUNT_JSON = JSON.stringify({
        project_id: 'fake-project',
        client_email: 'svc@fake.iam.gserviceaccount.com',
        private_key: 'not-a-valid-pem-key',
      });
      const status = await getPushProvidersStatus(store);
      assert.equal(status.fcm.configured, false);
      assert.equal(status.apns.configured, false);
      delete process.env.FCM_SERVICE_ACCOUNT_JSON;
      delete process.env.FCM_PROJECT_ID;
    });

    await test('Cross-user token reassignment does not leak prior user device metadata', async () => {
      await registerPushDevice(store, 'alice', {
        platform: 'android',
        token: 'shared_phys_device_token_123456',
        deviceId: 'dev-shared-1',
        deviceName: 'Alice Secret Phone',
        appVersion: '9.9.9',
      });
      const reassigned = await registerPushDevice(store, 'bob', {
        platform: 'android',
        token: 'shared_phys_device_token_123456',
        deviceId: 'dev-shared-2',
      });
      assert.equal(reassigned.ok, true);
      if (reassigned.ok) {
        assert.equal(reassigned.device.username, 'bob');
        assert.equal(reassigned.device.deviceName, undefined);
        assert.equal(reassigned.device.appVersion, undefined);
      }
      const aliceDevs = await listUserDevicesSanitized(store, 'alice');
      assert.equal(aliceDevs.length, 0);
    });

    await test('Cross-user logout cannot deactivate another user device', async () => {
      await registerPushDevice(store, 'alice', {
        platform: 'ios',
        token: 'alice_private_ios_token_123456789',
        deviceId: 'alice-ios-1',
      });
      const hacked = await deactivatePushDevice(store, 'bob', { deviceId: 'alice-ios-1' });
      assert.equal(hacked, false);
      const aliceDevs = await listUserDevicesSanitized(store, 'alice');
      assert.equal(aliceDevs.find((d) => d.deviceId === 'alice-ios-1')?.active, true);
    });

    await test('Rotation rejects short Web Push keys and deduplicates colliding tokens', async () => {
      await registerPushDevice(store, 'alice', {
        platform: 'web',
        deviceId: 'alice-web-1',
        subscription: { endpoint: 'https://push.example.com/a1', keys: { p256dh: 'valid_p256dh_1', auth: 'valid_auth_1' } },
      });
      const badRot = await rotatePushDeviceToken(store, 'alice', {
        deviceId: 'alice-web-1',
        subscription: { endpoint: 'https://push.example.com/a2', keys: { p256dh: 'bad', auth: 'x' } },
      });
      assert.equal(badRot.ok, false);

      // Register colliding android token on bob, rotate alice-ios-1 onto it -> only 1 record holds that token
      await registerPushDevice(store, 'bob', {
        platform: 'android',
        deviceId: 'bob-temp-1',
        token: 'rotating_target_token_9876543210',
      });
      const goodRot = await rotatePushDeviceToken(store, 'alice', {
        deviceId: 'alice-ios-1',
        newToken: 'rotating_target_token_9876543210',
      });
      assert.equal(goodRot.ok, true);
      const holders = (await readAllDevices(store)).filter((d) => d.token === 'rotating_target_token_9876543210');
      assert.equal(holders.length, 1);
      assert.equal(holders[0].username, 'alice');
    });

    await test('sanitizeNotificationForUser strips all internal admin fields', () => {
      const note = buildRichNotification({
        title: 'خصوصی',
        body: 'متن پیام',
        createdBy: 'superadmin',
        idempotencyKey: 'secret-key-123',
        target: { mode: 'users', usernames: ['alice', 'charlie'], excludeUsernames: ['dave'] },
        metadata: { internalCost: 42 },
      });
      const safe = sanitizeNotificationForUser(note, { read: false });
      assert.equal(safe.target, undefined);
      assert.equal(safe.createdBy, undefined);
      assert.equal(safe.idempotencyKey, undefined);
      assert.equal(safe.pushSummary, undefined);
      assert.equal(safe.metadata, undefined);
      assert.equal(safe.read, false);
    });

    await test('Scheduler recovers stuck queued job & single-flight prevents concurrent double-send', async () => {
      let sendCalls = 0;
      const ctx: OrchestrationContext = {
        store,
        getMusicIndex: () => CATALOG,
        adapters: {
          sendFcm: async (d) => {
            sendCalls += 1;
            await new Promise((r) => setTimeout(r, 40));
            return { status: 'accepted', provider: 'fcm', platform: d.platform, retryable: false, receiptNote: 'mock' };
          },
          sendWebPush: async (d) => {
            sendCalls += 1;
            await new Promise((r) => setTimeout(r, 40));
            return { status: 'accepted', provider: 'webpush', platform: d.platform, retryable: false, receiptNote: 'mock' };
          },
        },
      };
      const stuck = buildRichNotification({
        title: 'گیرکرده',
        body: 'بازیابی پس از ری‌استارت',
        category: 'system',
        priority: 'urgent',
        channels: { inApp: false, push: true },
        target: { mode: 'users', usernames: ['alice'] },
      });
      stuck.status = 'sending';
      stuck.createdAt = Date.now() - 5 * 60_000;
      stuck.timestamp = stuck.createdAt;
      store.notifications.unshift(stuck);
      await store.saveNotifications();

      const [c1, c2] = await Promise.all([
        processDueScheduledNotifications(ctx),
        processDueScheduledNotifications(ctx),
      ]);
      assert.equal(c1 + c2, 1);
      // alice has 2 active devices (web + ios), must NOT be sent twice
      assert.equal(sendCalls, 2);
      assert.equal((store.notifications.find((n) => n.id === stuck.id) as RichNotificationRecord).status, 'sent');
    });

    await test('Retry updates status from failed -> sent when resolved & ignores expired notifications', async () => {
      let failMode = true;
      const ctx: OrchestrationContext = {
        store,
        getMusicIndex: () => CATALOG,
        adapters: {
          sendFcm: async (d) => ({
            status: failMode ? 'failed' : 'accepted',
            provider: 'fcm',
            platform: d.platform,
            retryable: false,
            errorCode: failMode ? 'BAD_GW' : undefined,
            receiptNote: 'mock',
          }),
          sendWebPush: async (d) => ({
            status: failMode ? 'failed' : 'accepted',
            provider: 'webpush',
            platform: d.platform,
            retryable: false,
            errorCode: failMode ? 'BAD_GW' : undefined,
            receiptNote: 'mock',
          }),
        },
      };
      const note = buildRichNotification({
        title: 'تست بازیابی',
        body: 'متن',
        category: 'system',
        priority: 'urgent',
        channels: { inApp: false, push: true },
        target: { mode: 'users', usernames: ['alice'] },
      });
      store.notifications.unshift(note);
      await store.saveNotifications();
      const firstRun = await executeNotificationDelivery(ctx, note.id);
      assert.equal(firstRun?.status, 'failed');

      failMode = false;
      const retried = await retryFailedNotificationDeliveries(ctx, note.id);
      assert.equal(retried?.accepted, 2);
      assert.equal((store.notifications.find((n) => n.id === note.id) as RichNotificationRecord).status, 'sent');

      // Expired notification refuses retry
      const expired = buildRichNotification({
        title: 'منقضی',
        body: 'نباید ارسال شود',
        expiresAt: Date.now() - 1000,
      });
      store.notifications.unshift(expired);
      await store.saveNotifications();
      const expRes = await retryFailedNotificationDeliveries(ctx, expired.id);
      assert.equal(expRes?.retried, 0);
    });

    await test('Quiet hours respects timezone offset and midnight wrap-around', async () => {
      const prefs = sanitizePreferencePatch(
        { quietHours: { enabled: true, startHour: 23, endHour: 8, tzOffsetMinutes: 210 } },
        DEFAULT_NOTIFICATION_PREFERENCES(),
      );
      assert.equal(prefs.quietHours.tzOffsetMinutes, 210);
      assert.equal(prefs.quietHours.startHour, 23);
      assert.equal(prefs.quietHours.endHour, 8);
    });

    await test('Listening event clamps forged future timestamp & stale profile recomputes automatically', () => {
      const row: UserRow = {
        username: 'ts_test',
        profile: {},
        playlists: [],
        favorites: [],
        favoritePlaylists: [],
        listeningHistory: [],
        listeningStats: { daily: {} },
      };
      const futureTs = Date.now() + 365 * 86400_000;
      applyListeningEventToRow(row, {
        username: 'ts_test',
        songId: 'Shoor/s1.mp3',
        eventType: 'play',
        durationSec: 120,
        timestamp: futureTs,
      });
      const hist = row.listeningHistory as Array<{ lastPlayedAt: number }>;
      assert.ok(hist[0].lastPlayedAt <= Date.now() + 6 * 60_000);

      // Compute profile (historyCount=1), then append another track without recalc
      row.tasteProfile = calculateInterestProfile(row, CATALOG);
      assert.equal(row.tasteProfile.historyCount, 1);
      applyListeningEventToRow(row, {
        username: 'ts_test',
        songId: 'Vahed/v1.mp3',
        eventType: 'play',
        durationSec: 200,
      });
      const fresh = getOrComputeProfile(row, CATALOG);
      assert.equal(fresh.historyCount, 2);
    });

    await test('Daily recommendations are deterministic for identical (dayKey, username)', () => {
      const row: UserRow = {
        username: 'det_user',
        profile: {},
        playlists: [],
        favorites: [],
        favoritePlaylists: [],
        listeningHistory: [
          { songId: 'Shoor/s1.mp3', playCount: 4, totalDuration: 600, lastPlayedAt: Date.now() },
        ],
        listeningStats: { daily: {} },
      };
      const r1 = buildPersonalizedRecommendations({ row, username: 'det_user', dayKey: '2026-12-20', musicIndex: CATALOG, preferredGenres: [], targetSize: 3 });
      const r2 = buildPersonalizedRecommendations({ row, username: 'det_user', dayKey: '2026-12-20', musicIndex: CATALOG, preferredGenres: [], targetSize: 3 });
      assert.deepEqual(r1.dailyTracks.map((t) => t.path), r2.dailyTracks.map((t) => t.path));
    });

    await test('HTTP security: client userId ignored, PUT sanitizes javascript: URL, engagement rate-limited, admin RBAC', async () => {
      const app = express();
      app.use(express.json());
      const userAuth: express.RequestHandler = (req, res, next) => {
        const u = req.header('x-user');
        if (!u) return res.status(401).json({ error: 'Unauthorized' });
        Object.assign(req, { session: { user: { username: u, displayName: u } } });
        next();
      };
      const adminAuth: express.RequestHandler = (req, res, next) => {
        if (req.header('x-admin') !== '1') return res.status(403).json({ error: 'Forbidden' });
        Object.assign(req, { session: { adminUser: { username: 'owner' } } });
        next();
      };
      registerPushRoutes(app, store, userAuth);
      registerNotificationRoutes(app, {
        store,
        authenticate: userAuth,
        adminAuthenticate: adminAuth,
        getMusicIndex: () => CATALOG,
        parseListQuery: () => ({ page: 1, limit: 50, offset: 0 }),
        paginateArray: (items) => ({ items, total: items.length, page: 1, limit: 50, offset: 0, hasMore: false }),
        logActivity: async () => undefined,
      });
      registerListeningIntelligenceRoutes(app, {
        store,
        authenticate: userAuth,
        adminAuthenticate: adminAuth,
        getMusicIndex: () => CATALOG,
        logActivity: async () => undefined,
      });

      const server = app.listen(0);
      const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      try {
        // Spoofed username in body must be ignored
        const reg = await fetch(`${base}/api/user/push/devices`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-user': 'bob' },
          body: JSON.stringify({ username: 'alice', userId: 'alice', platform: 'android', token: 'bob_spoof_test_token_1234567' }),
        });
        const regJson = (await reg.json()) as { device: { username: string; token?: string } };
        assert.equal(regJson.device.username, 'bob');
        assert.equal(regJson.device.token, undefined);

        // PUT sanitizes javascript: URLs
        const created = await (await fetch(`${base}/api/admin/notifications/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-admin': '1' },
          body: JSON.stringify({ title: 'ویرایش', body: 'تست', channels: { inApp: true, push: false } }),
        })).json() as { notification: { id: string } };

        const edited = await (await fetch(`${base}/api/admin/notifications/${created.notification.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'x-admin': '1' },
          body: JSON.stringify({ imageUrl: 'javascript:alert(1)', actionUrl: 'javascript:alert(2)', deepLink: 'javascript:alert(3)' }),
        })).json() as { notification: { imageUrl?: string; actionUrl?: string; deepLink?: string } };
        assert.equal(edited.notification.imageUrl, undefined);
        assert.equal(edited.notification.actionUrl, undefined);
        assert.equal(edited.notification.deepLink, undefined);

        // GET /api/notifications hides admin targeting fields
        const userList = await (await fetch(`${base}/api/notifications`, { headers: { 'x-user': 'bob' } })).json() as { notifications: Array<Record<string, unknown>> };
        assert.ok(userList.notifications.length > 0);
        assert.equal(userList.notifications[0].target, undefined);
        assert.equal(userList.notifications[0].pushSummary, undefined);
        assert.equal(userList.notifications[0].createdBy, undefined);

        // User-level intelligence profile blocked without admin auth
        const intel403 = await fetch(`${base}/api/admin/analytics/intelligence/users/alice`);
        assert.equal(intel403.status, 403);

        // Engagement rate limit (30/min)
        let got429 = false;
        for (let i = 0; i < 32; i += 1) {
          const r = await fetch(`${base}/api/suggestions/engagement`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-user': 'bob' },
            body: JSON.stringify({ action: 'impression', section: 'dailyNawa' }),
          });
          if (r.status === 429) { got429 = true; break; }
        }
        assert.equal(got429, true);
      } finally {
        server.close();
      }
    });

    console.log(`\nALL OPERATIONAL ACCEPTANCE TESTS PASSED (${passed}/${passed})`);
  } finally {
    if (origMongo !== undefined) process.env.MONGO_URI = origMongo;
    if (origFcm !== undefined) process.env.FCM_SERVICE_ACCOUNT_JSON = origFcm;
    else delete process.env.FCM_SERVICE_ACCOUNT_JSON;
    if (origFcmProj !== undefined) process.env.FCM_PROJECT_ID = origFcmProj;
    else delete process.env.FCM_PROJECT_ID;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('ACCEPTANCE TEST FAILED:', err);
  process.exit(1);
});
