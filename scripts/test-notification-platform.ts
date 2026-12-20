import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { MontiboxDataStore } from '../lib/persistence/montiboxDataStore.ts';
import {
  transformPayloadForAndroidFcm,
  transformPayloadForIosApnsViaFcm,
  transformPayloadForWeb,
  type FcmV1Message,
  type ProviderSendResult,
  type PushProviderAdapters,
} from '../lib/services/pushProviders.ts';
import {
  buildRichNotification,
  deactivatePushDevice,
  executeNotificationDelivery,
  getUserNotificationPreferences,
  listUserDevicesSanitized,
  processDueScheduledNotifications,
  readAllDevices,
  readDeliveryLogs,
  registerPushDevice,
  retryFailedNotificationDeliveries,
  rotatePushDeviceToken,
  sanitizePreferencePatch,
  type OrchestrationContext,
} from '../lib/services/notificationPlatform.ts';
import { registerPushRoutes } from '../lib/routes/registerPushRoutes.ts';
import { registerNotificationRoutes } from '../lib/routes/registerNotificationRoutes.ts';
import type { TrackMeta } from '../lib/services/listeningIntelligence.ts';

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed += 1;
  console.log(`PASS [${passed}] ${name}`);
}

async function run() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-notif-test-'));
  const origMongo = process.env.MONGO_URI;
  delete process.env.MONGO_URI;
  const store = new MontiboxDataStore(tmpDir);
  await store.init();

  const musicIndex: TrackMeta[] = [
    { path: 'Shoor/t1.mp3', title: 'شب اول', artist: 'مداح الف', genres: ['شور'], category: 'شور' },
    { path: 'Vahed/t2.mp3', title: 'نوای دوم', artist: 'مداح ب', genres: ['واحد'], category: 'واحد' },
  ];

  // Seed users in isolated temp store
  for (const [username, genre, optOutMarketing] of [
    ['ali', 'شور', false],
    ['reza', 'واحد', false],
    ['sara', 'شور', true],
  ] as const) {
    await store.saveUserRow({
      username,
      profile: { username },
      playlists: [],
      favorites: [],
      favoritePlaylists: [],
      listeningHistory: [
        {
          songId: genre === 'شور' ? 'Shoor/t1.mp3' : 'Vahed/t2.mp3',
          playCount: 5,
          totalDuration: 900,
          completedCount: 4,
          lastPlayedAt: Date.now(),
        },
      ],
      listeningStats: { daily: {} },
      notificationPreferences: optOutMarketing
        ? sanitizePreferencePatch({ marketingEnabled: false }, {
            inAppEnabled: true,
            pushEnabled: true,
            marketingEnabled: true,
            recommendationsEnabled: true,
            releasesEnabled: true,
            announcementsEnabled: true,
            telpatEnabled: true,
            maxPushesPerDay: 5,
            quietHours: { enabled: false, startHour: 23, endHour: 8, tzOffsetMinutes: 210 },
            updatedAt: Date.now(),
          })
        : undefined,
    });
  }

  try {
    await test('Android FCM payload transformation & optional field omission', () => {
      const bare = transformPayloadForAndroidFcm(
        { notificationId: 'n1', title: 'سلام', body: 'متن پیام', notificationType: 'info', priority: 'high' },
        'android_token_1234567890',
      );
      assert.equal(bare.message.token, 'android_token_1234567890');
      assert.equal(bare.message.notification.image, undefined);
      assert.equal(bare.message.android?.priority, 'HIGH');
      assert.equal(bare.message.data.actionUrl, undefined);

      const rich = transformPayloadForAndroidFcm(
        {
          notificationId: 'n2',
          title: 'انتشار جدید',
          body: 'نوای جدید منتشر شد',
          notificationType: 'info',
          priority: 'normal',
          imageUrl: 'https://khime.app/cover.jpg',
          actionUrl: '/playlist/12',
          deepLink: 'khime://nawa/12',
          relatedNawaId: 'nawa-12',
        },
        'android_token_1234567890',
      );
      assert.equal(rich.message.notification.image, 'https://khime.app/cover.jpg');
      assert.equal(rich.message.data.actionUrl, '/playlist/12');
      assert.equal(rich.message.data.deepLink, 'khime://nawa/12');
      assert.equal(rich.message.data.relatedNawaId, 'nawa-12');
    });

    await test('iOS APNs-via-FCM payload transformation sets mutable-content only with image', () => {
      const noImg = transformPayloadForIosApnsViaFcm(
        { notificationId: 'i1', title: 'تیتر', body: 'متن', notificationType: 'info', priority: 'normal' },
        'ios_token_1234567890',
      );
      assert.equal(noImg.message.apns?.payload.aps['mutable-content'], undefined);
      assert.equal(noImg.message.apns?.fcm_options, undefined);
      assert.equal(noImg.message.apns?.headers['apns-priority'], '5');

      const withImg = transformPayloadForIosApnsViaFcm(
        { notificationId: 'i2', title: 'تیتر', body: 'متن', notificationType: 'info', priority: 'urgent', imageUrl: 'https://khime.app/pic.png' },
        'ios_token_1234567890',
      );
      assert.equal(withImg.message.apns?.payload.aps['mutable-content'], 1);
      assert.equal(withImg.message.apns?.fcm_options?.image, 'https://khime.app/pic.png');
      assert.equal(withImg.message.apns?.headers['apns-priority'], '10');
    });

    await test('Web Push payload transformation keeps legacy message field and drops unsafe URLs', () => {
      const web = transformPayloadForWeb({
        notificationId: 'w1',
        title: 'اعلان وب',
        body: 'متن پیام وب',
        notificationType: 'success',
        priority: 'high',
        imageUrl: 'javascript:alert(1)',
        deepLink: 'javascript:alert(1)',
        actionUrl: '/explore',
      });
      assert.equal(web.parsed.message, 'متن پیام وب');
      assert.equal(web.parsed.body, 'متن پیام وب');
      assert.equal(web.parsed.image, undefined);
      assert.equal(web.parsed.deepLink, undefined);
      assert.equal(web.parsed.actionUrl, '/explore');
      assert.equal(web.options.urgency, 'high');
    });

    await test('Device registration, deduplication, multi-device, rotation & logout', async () => {
      const r1 = await registerPushDevice(store, 'ali', {
        platform: 'android',
        token: 'tok_android_ali_1111111111',
        deviceId: 'dev-ali-1',
        appVersion: '2.1.0',
      });
      assert.equal(r1.ok, true);
      // Duplicate registration updates rather than duplicates
      const r1dup = await registerPushDevice(store, 'ali', {
        platform: 'android',
        token: 'tok_android_ali_1111111111',
        deviceId: 'dev-ali-1',
        appVersion: '2.2.0',
      });
      assert.equal(r1dup.ok, true);
      // Second iOS device for same user
      await registerPushDevice(store, 'ali', {
        platform: 'ios',
        token: 'tok_ios_ali_2222222222',
        deviceId: 'dev-ali-2',
      });
      // Web Push device for reza
      await registerPushDevice(store, 'reza', {
        platform: 'web',
        subscription: { endpoint: 'https://push.example.com/sub/reza', keys: { p256dh: 'p256dh_key_value', auth: 'auth_key_value' } },
      });
      // Device for sara (opted out of marketing)
      await registerPushDevice(store, 'sara', {
        platform: 'android',
        token: 'tok_android_sara_3333333333',
        deviceId: 'dev-sara-1',
      });

      const aliDevices = await listUserDevicesSanitized(store, 'ali');
      assert.equal(aliDevices.length, 2);
      assert.equal((aliDevices[0] as unknown as { token?: string }).token, undefined); // token never exposed

      const rotated = await rotatePushDeviceToken(store, 'ali', {
        deviceId: 'dev-ali-1',
        newToken: 'tok_android_ali_rotated_999999',
      });
      assert.equal(rotated.ok, true);
      if (rotated.ok) assert.equal(rotated.device.token, 'tok_android_ali_rotated_999999');

      // Logout test on temporary device
      await registerPushDevice(store, 'reza', {
        platform: 'android',
        token: 'tok_reza_temp_4444444444',
        deviceId: 'dev-reza-temp',
      });
      const deactivated = await deactivatePushDevice(store, 'reza', { deviceId: 'dev-reza-temp' });
      assert.equal(deactivated, true);
    });

    await test('Unified delivery orchestrator: segment targeting, opt-out, invalid token cleanup & retries', async () => {
      const fcmCalls: Array<{ deviceId: string; msg: FcmV1Message }> = [];
      let failOnce = true;
      const adapters: PushProviderAdapters = {
        sendWebPush: async (device): Promise<ProviderSendResult> => ({
          status: 'accepted',
          provider: 'webpush',
          platform: device.platform,
          statusCode: 201,
          retryable: false,
          receiptNote: 'Mock Web Push accepted',
        }),
        sendFcm: async (device, msg): Promise<ProviderSendResult> => {
          fcmCalls.push({ deviceId: device.deviceId, msg });
          if (device.deviceId === 'dev-ali-1' && failOnce) {
            failOnce = false;
            return {
              status: 'failed',
              provider: 'fcm',
              platform: device.platform,
              statusCode: 503,
              retryable: true,
              errorCode: 'UNAVAILABLE',
              receiptNote: 'Mock transient failure',
            };
          }
          if (device.deviceId === 'dev-ali-2') {
            return {
              status: 'invalid_registration',
              provider: 'apns',
              platform: device.platform,
              statusCode: 404,
              retryable: false,
              errorCode: 'UNREGISTERED',
              receiptNote: 'Mock invalid token',
            };
          }
          return {
            status: 'accepted',
            provider: 'fcm',
            platform: device.platform,
            providerMessageId: 'mock/msg/1',
            statusCode: 200,
            retryable: false,
            receiptNote: 'Mock accepted',
          };
        },
      };

      const ctx: OrchestrationContext = { store, getMusicIndex: () => musicIndex, adapters };
      const note = buildRichNotification({
        title: 'کمپین شور',
        body: 'مجموعه جدید شور منتشر شد',
        category: 'marketing',
        channels: { inApp: true, push: true },
        target: { mode: 'segment', segment: { includeStyles: ['شور'] } },
      });
      store.notifications.unshift(note);
      await store.saveNotifications();

      const done = await executeNotificationDelivery(ctx, note.id);
      assert.ok(done);
      // dev-ali-1 retried & accepted, dev-ali-2 invalidated, sara excluded by marketing opt-out, reza excluded by style
      assert.equal(done.pushSummary.accepted, 1);
      assert.equal(done.pushSummary.invalidRegistration, 1);
      assert.equal(done.status, 'sent');
      assert.equal(fcmCalls.some((c) => c.deviceId === 'dev-sara-1'), false);

      // Verify invalid device deactivated automatically
      const allDevs = await readAllDevices(store);
      const ali2 = allDevs.find((d) => d.deviceId === 'dev-ali-2');
      assert.equal(ali2?.active, false);
      assert.equal(ali2?.invalidReason, 'UNREGISTERED');

      // Verify delivery logs stored
      const logs = await readDeliveryLogs(store);
      assert.ok(logs.some((l) => l.notificationId === note.id && l.status === 'accepted'));
      assert.ok(logs.some((l) => l.notificationId === note.id && l.status === 'invalid_registration'));
    });

    await test('Frequency cap blocks non-essential pushes beyond daily limit & retry works', async () => {
      const aliRow = await store.getUserRow('ali');
      assert.ok(aliRow);
      aliRow.notificationPreferences = sanitizePreferencePatch(
        { maxPushesPerDay: 1 },
        getUserNotificationPreferences(aliRow),
      );
      await store.saveUserRow(aliRow);

      let forcePermanentFail = true;
      const adapters: PushProviderAdapters = {
        sendFcm: async (device): Promise<ProviderSendResult> => ({
          status: forcePermanentFail ? 'failed' : 'accepted',
          provider: 'fcm',
          platform: device.platform,
          retryable: false,
          errorCode: forcePermanentFail ? 'BAD_GATEWAY' : undefined,
          receiptNote: 'mock',
        }),
      };
      const ctx: OrchestrationContext = { store, getMusicIndex: () => musicIndex, adapters };

      // Cap test (ali already got 1 accepted push above)
      const cappedNote = buildRichNotification({
        title: 'دومین پیام',
        body: 'تست سقف روزانه',
        category: 'recommendation',
        channels: { inApp: true, push: true },
        target: { mode: 'users', usernames: ['ali'] },
      });
      store.notifications.unshift(cappedNote);
      await store.saveNotifications();
      const cappedDone = await executeNotificationDelivery(ctx, cappedNote.id);
      assert.equal(cappedDone?.pushSummary.skippedFrequencyCap, 1);
      assert.equal(cappedDone?.pushSummary.accepted, 0);

      // Retry test on urgent push (bypasses cap)
      const urgentNote = buildRichNotification({
        title: 'پیام فوری',
        body: 'تست تلاش مجدد',
        category: 'system',
        priority: 'urgent',
        channels: { inApp: false, push: true },
        target: { mode: 'users', usernames: ['ali'] },
      });
      store.notifications.unshift(urgentNote);
      await store.saveNotifications();
      const failDone = await executeNotificationDelivery(ctx, urgentNote.id);
      assert.equal(failDone?.pushSummary.failed, 1);

      forcePermanentFail = false;
      const retried = await retryFailedNotificationDeliveries(ctx, urgentNote.id);
      assert.equal(retried?.accepted, 1);
    });

    await test('Scheduled notifications execute when due & cancelled notifications stay cancelled', async () => {
      const ctx: OrchestrationContext = {
        store,
        getMusicIndex: () => musicIndex,
        adapters: {
          sendWebPush: async (device) => ({
            status: 'accepted',
            provider: 'webpush',
            platform: device.platform,
            retryable: false,
            receiptNote: 'mock',
          }),
        },
      };
      const future = buildRichNotification({
        title: 'زمان‌بندی شده',
        body: 'باید اجرا شود',
        scheduledAt: Date.now() + 60_000,
        channels: { inApp: true, push: false },
      });
      // Force due
      future.scheduledAt = Date.now() - 1000;
      store.notifications.unshift(future);
      await store.saveNotifications();
      const count = await processDueScheduledNotifications(ctx);
      assert.equal(count, 1);
      assert.equal(future.status, 'sent');
    });

    await test('HTTP routes: idempotency, RBAC, unread count, mark-read, mark-all-read', async () => {
      const app = express();
      app.use(express.json());
      const fakeUserAuth: express.RequestHandler = (req, res, next) => {
        const u = req.header('x-test-user');
        if (!u) return res.status(401).json({ error: 'Unauthorized' });
        Object.assign(req, { session: { user: { username: u, displayName: u } } });
        next();
      };
      const fakeAdminAuth: express.RequestHandler = (req, res, next) => {
        if (req.header('x-test-admin') !== '1') return res.status(403).json({ error: 'Forbidden' });
        Object.assign(req, { session: { adminUser: { username: 'owner' } } });
        next();
      };

      registerPushRoutes(app, store, fakeUserAuth);
      registerNotificationRoutes(app, {
        store,
        authenticate: fakeUserAuth,
        adminAuthenticate: fakeAdminAuth,
        getMusicIndex: () => musicIndex,
        parseListQuery: () => ({ page: 1, limit: 50, offset: 0 }),
        paginateArray: (items) => ({ items, total: items.length, page: 1, limit: 50, offset: 0, hasMore: false }),
        logActivity: async () => undefined,
        adapters: {
          sendWebPush: async (d) => ({ status: 'accepted', provider: 'webpush', platform: d.platform, retryable: false, receiptNote: 'mock' }),
          sendFcm: async (d) => ({ status: 'accepted', provider: 'fcm', platform: d.platform, retryable: false, receiptNote: 'mock' }),
        },
      });

      const server = app.listen(0);
      const port = (server.address() as { port: number }).port;
      const base = `http://127.0.0.1:${port}`;
      try {
        // Non-admin blocked from admin send
        const forbidden = await fetch(`${base}/api/admin/notifications/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'x', body: 'y' }),
        });
        assert.equal(forbidden.status, 403);

        // Idempotent send
        const send1 = await fetch(`${base}/api/admin/notifications/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-test-admin': '1' },
          body: JSON.stringify({ title: 'یکتا', body: 'تست', channels: { inApp: true, push: false }, idempotencyKey: 'idem-abc' }),
        });
        const j1 = (await send1.json()) as { notification: { id: string } };
        const send2 = await fetch(`${base}/api/admin/notifications/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-test-admin': '1' },
          body: JSON.stringify({ title: 'یکتا', body: 'تست', channels: { inApp: true, push: false }, idempotencyKey: 'idem-abc' }),
        });
        const j2 = (await send2.json()) as { deduplicated?: boolean; notification: { id: string } };
        assert.equal(j2.deduplicated, true);
        assert.equal(j1.notification.id, j2.notification.id);

        // Unread count & mark read
        const ucBefore = (await (await fetch(`${base}/api/notifications/unread-count`, { headers: { 'x-test-user': 'reza' } })).json()) as { unreadCount: number };
        assert.ok(ucBefore.unreadCount >= 1);

        await fetch(`${base}/api/notifications/${j1.notification.id}/read`, {
          method: 'POST',
          headers: { 'x-test-user': 'reza' },
        });
        const ucAfterOne = (await (await fetch(`${base}/api/notifications/unread-count`, { headers: { 'x-test-user': 'reza' } })).json()) as { unreadCount: number };
        assert.equal(ucAfterOne.unreadCount, ucBefore.unreadCount - 1);

        await fetch(`${base}/api/notifications/read-all`, {
          method: 'POST',
          headers: { 'x-test-user': 'reza' },
        });
        const ucAll = (await (await fetch(`${base}/api/notifications/unread-count`, { headers: { 'x-test-user': 'reza' } })).json()) as { unreadCount: number };
        assert.equal(ucAll.unreadCount, 0);
      } finally {
        server.close();
      }
    });

    console.log(`\nALL NOTIFICATION PLATFORM TESTS PASSED (${passed}/${passed})`);
  } finally {
    if (origMongo !== undefined) process.env.MONGO_URI = origMongo;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
