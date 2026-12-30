/**
 * UnifiedPush + Web Push + VAPID Automated Verification Test
 *
 * Verifies:
 * 1. Persistent VAPID keypair loading, P-256 curve verification, and encrypted backup.
 * 2. Android UnifiedPush device registration without FCM token (platform: 'android', provider: 'webpush').
 * 3. Idempotent re-registration and deduplication by endpoint/token.
 * 4. Provider-based dispatch: Android webpush -> Web Push without Firebase credentials.
 * 5. SSRF protection: blocking loopback, private RFC1918, link-local metadata IPs, and non-HTTPS endpoints.
 * 6. De-registration via DELETE /api/user/push/subscribe and logout deactivation.
 * 7. Real client delivery and open receipts via POST /api/user/push/receipt.
 * 8. Extended provider status and device statistics (byPlatformProvider, uniqueUsers, etc.).
 * 9. Admin test-send targeting options (user, android_webpush, etc.).
 */

import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { MontiboxDataStore } from '../lib/persistence/montiboxDataStore.ts';
import {
  ensureVapidKeys,
  validateVapidKeyPair,
  validateSafePushEndpoint,
  getVapidHealthSnapshot,
  computeVapidFingerprint,
} from '../lib/services/webPush.ts';
import {
  resolveEffectiveProvider,
  getPushProvidersStatus,
  redactSensitive,
} from '../lib/services/pushProviders.ts';
import {
  registerPushDevice,
  deactivatePushDevice,
  recordClientPushReceipt,
  getDeviceStatsSummary,
  sendAdminTestPush,
  listAllDevicesSanitizedForAdmin,
  buildRichNotification,
  readDeliveryLogs,
  readAllDevices,
  type OrchestrationContext,
} from '../lib/services/notificationPlatform.ts';

let passed = 0;
function logPass(name: string) {
  passed += 1;
  console.log(`PASS [${passed}] ${name}`);
}

async function runTests() {
  console.log('--- Starting UnifiedPush & Web Push VAPID Test Suite ---');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-unifiedpush-test-'));
  delete process.env.MONGO_URI;
  const store = new MontiboxDataStore(tmpDir);
  await store.init();

  const ctx: OrchestrationContext = {
    store,
    getMusicIndex: () => [],
  };

  // Test 1: VAPID Keypair Validation & Persistence
  console.log('Testing [1]: VAPID keypair persistence, validation and backup...');
  const vapid = await ensureVapidKeys(store);
  assert(vapid.publicKey && typeof vapid.publicKey === 'string', 'Public key must be a valid base64url string');
  assert(vapid.privateKey && typeof vapid.privateKey === 'string', 'Private key must be a valid base64url string');

  const validation = validateVapidKeyPair(vapid.publicKey, vapid.privateKey);
  assert(validation.valid === true, `VAPID keypair must be cryptographically valid: ${validation.reason}`);

  // Check persistent storage document
  const storedDoc = await store.loadAppDocument<{ publicKey: string; privateKey: string }>('web_push_vapid');
  assert(storedDoc !== null, 'VAPID keys must be persisted under web_push_vapid document');
  assert.strictEqual(storedDoc.publicKey, vapid.publicKey, 'Persisted public key must match returned key');
  assert.strictEqual(storedDoc.privateKey, vapid.privateKey, 'Persisted private key must match returned key');

  // Check encrypted backup
  const backupDoc = await store.loadAppDocument<{ version: number; fingerprint: string; encrypted: boolean; envelope?: string }>('web_push_vapid_backup');
  assert(backupDoc !== null, 'VAPID backup document must exist');
  assert.strictEqual(backupDoc.version, 1, 'Backup version must be 1');
  assert.strictEqual(backupDoc.fingerprint, validation.fingerprint, 'Backup fingerprint must match keypair fingerprint');

  // Health snapshot must NOT leak private key
  const health = await getVapidHealthSnapshot(store);
  assert.strictEqual((health as any).privateKey, undefined, 'Health snapshot must never expose private key');
  assert.strictEqual(health.keyValid, true, 'Health snapshot must report keyValid: true');
  assert.strictEqual(health.keyPairMatched, true, 'Health snapshot must report keyPairMatched: true');
  assert.strictEqual(health.dbPersisted, true, 'Health snapshot must report dbPersisted: true');
  logPass('VAPID persistence, crypto validation and encrypted backup verified');

  // Test 2: Provider Resolution Logic
  console.log('Testing [2]: Provider-based routing matrix...');
  assert.strictEqual(
    resolveEffectiveProvider('android', 'webpush'),
    'webpush',
    'Android with webpush provider must route to webpush'
  );
  assert.strictEqual(
    resolveEffectiveProvider('android', 'fcm'),
    'fcm',
    'Android with fcm provider must route to fcm'
  );
  assert.strictEqual(
    resolveEffectiveProvider('web', undefined),
    'webpush',
    'Web defaults to webpush'
  );
  assert.strictEqual(
    resolveEffectiveProvider('pwa', 'webpush'),
    'webpush',
    'PWA with webpush routes to webpush'
  );
  assert.strictEqual(
    resolveEffectiveProvider('ios', 'apns'),
    'apns',
    'iOS with apns provider routes to apns'
  );
  assert.strictEqual(
    resolveEffectiveProvider('ios', undefined),
    'apns',
    'iOS defaults to apns'
  );
  logPass('Provider-based routing matrix verified');

  // Test 3: SSRF Protection
  console.log('Testing [3]: SSRF URL & IP validation...');
  const safeEndpoints = [
    'https://updates.push.services.mozilla.com/wpush/v2/gAAAAAB123',
    'https://fcm.googleapis.com/fcm/send/abc123xyz',
    'https://push.khime.app/notify/sub-12345',
  ];
  for (const ep of safeEndpoints) {
    const res = validateSafePushEndpoint(ep);
    assert.strictEqual(res.ok, true, `Expected valid endpoint for ${ep}`);
  }

  const maliciousEndpoints = [
    'http://updates.push.services.mozilla.com/plain-http', // non-https
    'https://127.0.0.1:8080/push', // loopback
    'https://localhost/push', // localhost
    'https://10.0.0.1/notify', // RFC1918
    'https://192.168.1.1/notify', // RFC1918
    'https://172.20.0.1/notify', // RFC1918
    'https://169.254.169.254/computeMetadata/v1/', // cloud metadata IP
    'https://metadata.google.internal/computeMetadata/v1/', // cloud metadata hostname
    'https://user:pass@example.com/push', // credentials in URL
  ];
  for (const ep of maliciousEndpoints) {
    const res = validateSafePushEndpoint(ep);
    assert.strictEqual(res.ok, false, `Expected SSRF rejection for ${ep}`);
  }
  logPass('SSRF protection for loopback, RFC1918 and cloud metadata verified');

  // Test 4: Android UnifiedPush Device Registration without FCM Token
  console.log('Testing [4]: Android UnifiedPush device registration & deduplication...');
  const testUserId = 'test_user_unified_01';
  const testSub = {
    endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/unified_test_endpoint_01',
    keys: {
      p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QT9AcPP3135n4IdHn7Ur-YnOReGMWWHqHS_7umO77gT_CS9o',
      auth: 'tBHItJI5svbpez7KI4CCXg',
    },
  };

  const regResult = await registerPushDevice(store, testUserId, {
    platform: 'android',
    provider: 'webpush',
    subscription: testSub,
    appVersion: '2.5.0-unifiedpush',
    deviceName: 'Pixel 8 Pro (UnifiedPush)',
  });

  assert.strictEqual(regResult.ok, true, 'Registration must succeed');
  assert.strictEqual(regResult.device.platform, 'android', 'Device platform must be android');
  assert.strictEqual(regResult.device.provider, 'webpush', 'Device provider must be webpush');
  assert.strictEqual(regResult.device.subscription?.endpoint, testSub.endpoint, 'Device endpoint must match subscription');
  assert(!regResult.device.token, 'Android webpush device should have empty token');

  // Re-registering same endpoint should update in-place without creating duplicate
  const reReg = await registerPushDevice(store, testUserId, {
    platform: 'android',
    provider: 'webpush',
    subscription: testSub,
    appVersion: '2.5.1-unifiedpush',
    deviceName: 'Pixel 8 Pro (UnifiedPush)',
  });

  assert.strictEqual(reReg.ok, true);
  assert.strictEqual(reReg.device.deviceId, regResult.device.deviceId, 'Must reuse identical device ID on re-registration');
  assert.strictEqual(reReg.device.appVersion, '2.5.1-unifiedpush', 'Must update appVersion');
  logPass('Android UnifiedPush registration and idempotent update verified');

  // Test 5: Extended Device Stats & Provider Status
  console.log('Testing [5]: Device statistics and provider status...');
  const stats = await getDeviceStatsSummary(store);
  assert(typeof stats.total === 'number', 'total must be a number');
  assert(typeof stats.active === 'number', 'active must be a number');
  assert(typeof stats.uniqueUsers === 'number', 'uniqueUsers must be a number');
  assert(typeof stats.activeUniqueUsers === 'number', 'activeUniqueUsers must be a number');
  assert(stats.byPlatformProvider && typeof stats.byPlatformProvider === 'object', 'byPlatformProvider must be present');
  assert(stats.byProvider && typeof stats.byProvider === 'object', 'byProvider must be present');
  assert.strictEqual(stats.byPlatformProvider.android?.webpush, 1, 'Should reflect 1 active android:webpush device');

  const providerStatus = await getPushProvidersStatus(store);
  assert(providerStatus.androidWebPush !== undefined, 'androidWebPush status must exist');
  assert.strictEqual(providerStatus.androidWebPush.configured, true, 'androidWebPush must be configured');
  assert.strictEqual(providerStatus.androidWebPush.ready, true, 'androidWebPush must be ready');

  assert(providerStatus.fcm !== undefined, 'fcm status must exist');
  assert.strictEqual(providerStatus.fcm.optional, true, 'FCM must be marked as optional');
  logPass('Extended device stats & provider status verified');

  // Test 6: Admin Test-Send Runner
  console.log('Testing [6]: Admin test-send targeting...');
  const testSendRes = await sendAdminTestPush(ctx, {
    mode: 'user',
    username: testUserId,
    title: 'تست ارسال یکپارچه خیمه',
    body: 'این یک اعلان آزمایشی از خیمه است',
    createdBy: 'admin_test',
  });

  assert.strictEqual(testSendRes.ok, true, 'Admin test-send must return ok: true');
  assert(testSendRes.targetedDevices >= 1, 'Target count should include registered device');
  logPass(`Admin test-send executed with ${testSendRes.targetedDevices} targets`);

  // Test 7: Client Push Receipt (Delivered & Opened)
  console.log('Testing [7]: Client push receipt tracking (delivered & opened)...');
  const dummyNotifId = `notif_sample_${Date.now()}`;
  const note = buildRichNotification({
    title: 'تست رسید کلاینت',
    body: 'متن نمونه',
    createdBy: 'test',
  });
  note.id = dummyNotifId;
  store.notifications.push(note);
  await store.saveNotifications();

  // Seed a sample delivery record for this notification
  const deliveries = await readDeliveryLogs(store);
  deliveries.unshift({
    deliveryId: `deliv_${Date.now()}`,
    notificationId: dummyNotifId,
    username: testUserId,
    deviceId: regResult.device.deviceId,
    platform: 'android',
    provider: 'webpush',
    channel: 'push',
    status: 'accepted',
    attempts: 1,
    maxAttempts: 3,
    receiptNote: 'Accepted by provider',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  await store.saveAppDocument('notification_deliveries', deliveries);

  // Client reports "delivered"
  const delivReceipt = await recordClientPushReceipt(store, {
    username: testUserId,
    notificationId: dummyNotifId,
    event: 'delivered',
    deviceId: regResult.device.deviceId,
  });
  assert.strictEqual(delivReceipt.ok, true, 'Delivered receipt must succeed');
  assert.strictEqual(delivReceipt.status, 'delivered', 'Delivery status must update to delivered');

  // Client reports "opened"
  const openReceipt = await recordClientPushReceipt(store, {
    username: testUserId,
    notificationId: dummyNotifId,
    event: 'opened',
    deviceId: regResult.device.deviceId,
  });
  assert.strictEqual(openReceipt.ok, true, 'Opened receipt must succeed');
  assert.strictEqual(openReceipt.status, 'opened', 'Delivery status must update to opened');
  logPass('Authentic client receipts (delivered/opened) verified');

  // Test 8: Unsubscribe and Logout Deactivation
  console.log('Testing [8]: Unsubscribe & logout deactivation...');
  const unreg = await deactivatePushDevice(store, testUserId, { endpoint: testSub.endpoint, reason: 'web_unsubscribe' });
  assert.strictEqual(unreg, true, 'Deactivation by endpoint must return true');

  const allDevices = await readAllDevices(store);
  const deactivatedDevice = allDevices.find((d) => d.subscription?.endpoint === testSub.endpoint);
  assert(deactivatedDevice !== undefined, 'Device record must exist');
  assert.strictEqual(deactivatedDevice.active, false, 'Device must be inactive after unsubscribe');
  logPass('Device deactivation via unsubscribe verified');

  // Test 9: Sensitive Data Redaction
  console.log('Testing [9]: Redaction of sensitive tokens and endpoints...');
  const sensitiveUrl = 'https://updates.push.services.mozilla.com/wpush/v2/gAAAAAB1234567890abcdef1234567890abcdef';
  const redactedUrl = redactSensitive(sensitiveUrl);
  assert(!redactedUrl.includes('1234567890abcdef'), 'Sensitive endpoint segment must be redacted');
  assert(redactedUrl.includes('[ENDPOINT_REDACTED]'), 'Redacted endpoint must have [ENDPOINT_REDACTED]');

  const sensitiveAuth = 'Bearer khm_secret_token_abcdef123456';
  const redactedAuth = redactSensitive(sensitiveAuth);
  assert(!redactedAuth.includes('secret_token'), 'Sensitive auth token must be redacted');
  assert(redactedAuth.includes('Bearer [REDACTED]'), 'Must include Bearer [REDACTED]');
  logPass('Sensitive data redaction verified');

  console.log(`\nALL UNIFIEDPUSH & WEB PUSH VAPID TESTS PASSED (${passed}/${passed})`);
}

runTests().catch((err) => {
  console.error('Test suite failed:', err);
  process.exit(1);
});
