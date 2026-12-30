/**
 * Automated verification suite for Eitaa Mini-App login, registration, onboarding,
 * suspension enforcement, and account-linking security.
 *
 * Uses a strictly in-memory mock MontiboxDataStore — zero changes to real MongoDB/files.
 * Run: npx tsx scripts/test-eitaa-auth.ts
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import session from 'express-session';
import type { MontiboxDataStore, UserRow } from '../lib/persistence/montiboxDataStore';
import { verifyEitaaInitData } from '../lib/utils/eitaaAuth';
import { registerEitaaRoutes } from '../lib/routes/registerEitaaRoutes';
import { issueAccessToken, resolveAccessToken } from '../lib/utils/accessToken';
import { sanitizePublicProfile } from '../lib/utils/auth';
import {
  createEitaaLinkCode,
  ensureOwnEitaaKhimeCode,
  findOrCreateEitaaUser,
  findUserRowByEitaaId,
  redeemEitaaLinkCode,
} from '../lib/services/eitaaUserService';

const TEST_BOT_TOKEN = 'test-eitaa-bot-token-0000000000:TESTONLY';
let passed = 0;
let failed = 0;

function signEitaaInitData(
  params: Record<string, string>,
  botToken = TEST_BOT_TOKEN,
): string {
  const entries = Object.entries(params).filter(([k]) => k !== 'hash');
  const dataCheckString = entries
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  const qs = new URLSearchParams();
  for (const [k, v] of entries) qs.set(k, v);
  qs.set('hash', hash);
  return qs.toString();
}

function makeMemoryStore(): MontiboxDataStore {
  const users = new Map<string, UserRow>();
  const appDocs = new Map<string, unknown>();
  const activity: unknown[] = [];

  const clone = <T,>(val: T): T => JSON.parse(JSON.stringify(val));

  const store = {
    appConfig: { referralCodes: [] },
    emptyUser(username: string): UserRow {
      return {
        id: crypto.randomUUID(),
        username,
        profile: { username, publicUsername: username, displayName: username, createdAt: Date.now() },
        playlists: [],
        favorites: [],
        favoritePlaylists: [],
        listeningHistory: [],
        listeningStats: { daily: {} },
        profileFiles: {},
      };
    },
    async userExists(username: string) {
      return users.has(username);
    },
    async listUsernames() {
      return [...users.keys()];
    },
    async getUserRow(username: string) {
      const row = users.get(username);
      return row ? clone(row) : null;
    },
    async getUserRowById(id: string) {
      for (const row of users.values()) {
        if (row.id === id) return clone(row);
      }
      return null;
    },
    async saveUserRow(row: UserRow) {
      if (!row.id) row.id = crypto.randomUUID();
      users.set(row.username, clone(row));
    },
    async renameUserRecord(oldUsername: string, newUsername: string, nextRow: UserRow) {
      users.delete(oldUsername);
      users.set(newUsername, clone(nextRow));
    },
    async findUsernameByPhoneFast() {
      return null;
    },
    async loadAppDocument<T>(docId: string): Promise<T | null> {
      const val = appDocs.get(docId);
      return val !== undefined ? (clone(val) as T) : null;
    },
    async saveAppDocument(docId: string, doc: unknown) {
      appDocs.set(docId, clone(doc));
    },
    async appendActivity(entry: unknown) {
      activity.push(clone(entry));
    },
  };

  return store as unknown as MontiboxDataStore;
}

async function runTest(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL: ${name}`);
    console.error(err);
  }
}

async function main() {
  const prevToken = process.env.EITAA_BOT_TOKEN;
  const prevApp = process.env.EITAA_APP_USERNAME;
  const prevSupport = process.env.EITAA_SUPPORT_ID;

  // --- Unit Tests: verifyEitaaInitData ---
  await runTest('V01 valid official HMAC-SHA256 initData parses all fields safely', () => {
    const now = Math.floor(Date.now() / 1000);
    const raw = signEitaaInitData({
      auth_date: String(now),
      query_id: 'AAEAA123',
      start_param: 'track_demo1',
      chat_type: 'channel',
      chat_instance: '998877',
      user: JSON.stringify({
        id: 123456,
        first_name: 'علی',
        last_name: 'رضایی',
        username: 'alireza',
        language_code: 'fa',
        photo_url: 'https://eitaa.com/avatar/123.jpg',
        allows_write_to_pm: true,
      }),
    });
    const res = verifyEitaaInitData(raw, TEST_BOT_TOKEN);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.user.id, 123456);
      assert.equal(res.data.user.firstName, 'علی');
      assert.equal(res.data.user.lastName, 'رضایی');
      assert.equal(res.data.user.allowsWriteToPm, true);
      assert.equal(res.data.user.photoUrl, 'https://eitaa.com/avatar/123.jpg');
      assert.equal(res.data.startParam, 'track_demo1');
      assert.equal(res.data.chatType, 'channel');
    }
  });

  await runTest('V02 tampered user payload is rejected with invalid_signature', () => {
    const now = Math.floor(Date.now() / 1000);
    const raw = signEitaaInitData({
      auth_date: String(now),
      user: JSON.stringify({ id: 100, first_name: 'Test' }),
    });
    const tampered = raw.replace('100', '999');
    const res = verifyEitaaInitData(tampered, TEST_BOT_TOKEN);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, 'invalid_signature');
  });

  await runTest('V03 duplicate critical query keys are rejected with duplicate_param', () => {
    const now = Math.floor(Date.now() / 1000);
    const raw = signEitaaInitData({
      auth_date: String(now),
      user: JSON.stringify({ id: 100, first_name: 'Test' }),
    });
    const polluted = `${raw}&user=${encodeURIComponent(JSON.stringify({ id: 999, first_name: 'Evil' }))}`;
    const res = verifyEitaaInitData(polluted, TEST_BOT_TOKEN);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, 'duplicate_param');
  });

  await runTest('V04 expired and future auth_date values are rejected', () => {
    const expired = signEitaaInitData({
      auth_date: String(Math.floor(Date.now() / 1000) - 48 * 3600),
      user: JSON.stringify({ id: 100, first_name: 'Old' }),
    });
    const r1 = verifyEitaaInitData(expired, TEST_BOT_TOKEN, 24 * 3600);
    assert.equal(r1.ok, false);
    if (!r1.ok) assert.equal(r1.code, 'expired_auth_date');

    const future = signEitaaInitData({
      auth_date: String(Math.floor(Date.now() / 1000) + 3600),
      user: JSON.stringify({ id: 100, first_name: 'Future' }),
    });
    const r2 = verifyEitaaInitData(future, TEST_BOT_TOKEN);
    assert.equal(r2.ok, false);
    if (!r2.ok) assert.equal(r2.code, 'future_auth_date');
  });

  await runTest('V05 unsafe non-HTTPS photo_url is stripped', () => {
    const now = Math.floor(Date.now() / 1000);
    const raw = signEitaaInitData({
      auth_date: String(now),
      user: JSON.stringify({
        id: 202,
        first_name: 'Safe',
        photo_url: 'javascript:alert(1)',
      }),
    });
    const res = verifyEitaaInitData(raw, TEST_BOT_TOKEN);
    assert.equal(res.ok, true);
    if (res.ok) assert.equal(res.data.user.photoUrl, undefined);
  });

  await runTest('V06 unconfigured bot token fails closed', () => {
    const now = Math.floor(Date.now() / 1000);
    const raw = signEitaaInitData({
      auth_date: String(now),
      user: JSON.stringify({ id: 202, first_name: 'Safe' }),
    });
    const res = verifyEitaaInitData(raw, '');
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, 'bot_token_unconfigured');
  });

  // --- Integration Tests: Express Eitaa Routes ---
  const store = makeMemoryStore();
  const app = express();
  app.use(express.json());
  app.use(
    session({
      secret: crypto.randomBytes(24).toString('hex'),
      resave: false,
      saveUninitialized: false,
    }),
  );
  // Mirror Bearer token resolution middleware from server.ts
  app.use(async (req, _res, next) => {
    const auth = String(req.headers.authorization || '');
    if (auth.startsWith('Bearer ')) {
      const token = auth.slice(7).trim();
      const resolved = await resolveAccessToken(store, token);
      if (resolved?.username) {
        (req as unknown as { authUser?: { username: string; displayName: string }; authMethod?: string }).authUser = {
          username: resolved.username,
          displayName: resolved.username,
        };
        (req as unknown as { authMethod?: string }).authMethod = 'bearer_token';
      }
    }
    next();
  });

  registerEitaaRoutes(app, store);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('failed to bind test port');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const reqJson = async (
    method: string,
    path: string,
    body?: unknown,
    token?: string,
  ): Promise<{ status: number; text: string; data: Record<string, any> }> => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data: Record<string, any> = {};
    try {
      data = JSON.parse(text);
    } catch {
      /* ignore */
    }
    return { status: res.status, text, data };
  };

  try {
    await runTest('R01 unconfigured EITAA_BOT_TOKEN returns 503 and leaks no secrets', async () => {
      delete process.env.EITAA_BOT_TOKEN;
      process.env.EITAA_APP_USERNAME = 'khime_app';
      process.env.EITAA_SUPPORT_ID = 'khime_support';
      const cfg = await reqJson('GET', '/api/eitaa/config');
      assert.equal(cfg.status, 200);
      assert.equal(cfg.data.configured, false);
      assert.equal(cfg.data.appUrl, 'https://eitaa.com/khime_app');
      assert.equal(cfg.data.supportUrl, 'https://eitaa.com/khime_support');
      assert.equal(cfg.text.includes('TESTONLY'), false);

      const auth = await reqJson('POST', '/api/auth/eitaa', { initData: 'hash=abc' });
      assert.equal(auth.status, 503);
      assert.equal(auth.data.code, 'bot_token_unconfigured');
    });

    process.env.EITAA_BOT_TOKEN = TEST_BOT_TOKEN;
    let firstToken = '';
    let initialUsername = '';
    const eitaaUserId = 555001;

    await runTest('R02 first-time login auto-registers user with needsOnboarding=false and zero secret leakage', async () => {
      const compliance = await reqJson('GET', '/api/eitaa/compliance');
      assert.equal(compliance.status, 200);
      assert.equal(compliance.data.autoRegistration, true);
      assert.equal(compliance.data.trustsInitDataUnsafe, false);
      assert.equal(compliance.data.authMethod, 'initData_hmac_sha256');

      const initData = signEitaaInitData({
        auth_date: String(Math.floor(Date.now() / 1000)),
        start_param: 'artist_sadegh',
        user: JSON.stringify({
          id: eitaaUserId,
          first_name: 'محمد',
          last_name: 'امیری',
          username: 'm_amiri',
          allows_write_to_pm: false,
        }),
      });
      const res = await reqJson('POST', '/api/auth/eitaa', { initData });
      assert.equal(res.status, 200);
      assert.equal(res.data.success, true);
      assert.equal(res.data.isNew, true);
      assert.equal(res.data.autoRegistered, true);
      assert.equal(res.data.needsOnboarding, false);
      assert.equal(res.data.startParam, 'artist_sadegh');
      assert.ok(res.data.accessToken);
      assert.ok(res.data.refreshToken);
      assert.equal(res.text.includes(TEST_BOT_TOKEN), false);
      assert.equal(res.text.includes(initData), false);

      firstToken = res.data.accessToken;
      initialUsername = res.data.user.username;
      assert.ok(initialUsername);
    });

    await runTest('R03 complete-profile updates displayName, renames handle, and clears needsOnboarding', async () => {
      const checkRes = await reqJson('GET', '/api/eitaa/check-username?username=mohammad_amiri', undefined, firstToken);
      assert.equal(checkRes.status, 200);
      assert.equal(checkRes.data.available, true);

      const badName = await reqJson('POST', '/api/eitaa/complete-profile', { displayName: 'ا' }, firstToken);
      assert.equal(badName.status, 400);
      assert.equal(badName.data.code, 'invalid_display_name');

      const completeRes = await reqJson(
        'POST',
        '/api/eitaa/complete-profile',
        { displayName: 'محمد امیری خیمه', username: 'mohammad_amiri' },
        firstToken,
      );
      assert.equal(completeRes.status, 200);
      assert.equal(completeRes.data.success, true);
      assert.equal(completeRes.data.renamed, true);
      assert.equal(completeRes.data.user.username, 'mohammad_amiri');
      assert.equal(completeRes.data.user.displayName, 'محمد امیری خیمه');

      // Repeat Eitaa login must resolve to renamed user and NOT re-trigger onboarding or overwrite displayName
      const repeatInitData = signEitaaInitData({
        auth_date: String(Math.floor(Date.now() / 1000)),
        user: JSON.stringify({
          id: eitaaUserId,
          first_name: 'اسم دیگر',
          username: 'm_amiri',
        }),
      });
      const repeatRes = await reqJson('POST', '/api/auth/eitaa', { initData: repeatInitData });
      assert.equal(repeatRes.status, 200);
      assert.equal(repeatRes.data.isNew, false);
      assert.equal(repeatRes.data.needsOnboarding, false);
      assert.equal(repeatRes.data.user.username, 'mohammad_amiri');
      assert.equal(repeatRes.data.user.displayName, 'محمد امیری خیمه');
      firstToken = repeatRes.data.accessToken;
    });

    await runTest('R04 suspended Eitaa user is blocked with 403 account_suspended', async () => {
      const row = await findUserRowByEitaaId(store, eitaaUserId);
      assert.ok(row);
      row!.profile = { ...(row!.profile as Record<string, unknown>), isSuspended: true };
      await store.saveUserRow(row!);

      const initData = signEitaaInitData({
        auth_date: String(Math.floor(Date.now() / 1000)),
        user: JSON.stringify({ id: eitaaUserId, first_name: 'محمد' }),
      });
      const res = await reqJson('POST', '/api/auth/eitaa', { initData });
      assert.equal(res.status, 403);
      assert.equal(res.data.code, 'account_suspended');
      assert.equal(res.data.accessToken, undefined);

      // Unsuspend for subsequent tests
      const restored = await findUserRowByEitaaId(store, eitaaUserId);
      delete (restored!.profile as Record<string, unknown>).isSuspended;
      await store.saveUserRow(restored!);
    });

    await runTest('R05 write-access toggle updates opt-in state cleanly', async () => {
      const onRes = await reqJson('POST', '/api/eitaa/write-access', { granted: true }, firstToken);
      assert.equal(onRes.status, 200);
      assert.equal(onRes.data.writeAccess, true);

      const offRes = await reqJson('POST', '/api/eitaa/write-access', { granted: false }, firstToken);
      assert.equal(offRes.status, 200);
      assert.equal(offRes.data.writeAccess, false);
    });

    await runTest('R06 link-code prevents replay and concurrent parallel double-redeem', async () => {
      const eitaaRow = await findUserRowByEitaaId(store, eitaaUserId);
      assert.ok(eitaaRow);
      eitaaRow!.playlists = [{ id: 'pl_1', name: 'نواهای شب', tracks: [] }] as UserRow['playlists'];
      eitaaRow!.favorites = ['track_a'] as unknown as UserRow['favorites'];
      await store.saveUserRow(eitaaRow!);

      // Seed standalone OTP destination account
      const otpRow = store.emptyUser('otp_user_1');
      otpRow.profile = {
        username: 'otp_user_1',
        publicUsername: 'otp_user_1',
        displayName: 'کاربر موبایل',
        phone: '09121234567',
        signupSource: 'app',
      };
      await store.saveUserRow(otpRow);

      const codeRes = await createEitaaLinkCode(store, eitaaRow!.username);
      assert.equal(codeRes.ok, true);
      if (!codeRes.ok) return;

      // Fire two concurrent redemptions for the exact same single-use code
      const [r1, r2] = await Promise.all([
        redeemEitaaLinkCode(store, codeRes.code, 'otp_user_1'),
        redeemEitaaLinkCode(store, codeRes.code, 'otp_user_1'),
      ]);
      const successes = [r1, r2].filter((r) => r.ok);
      const failures = [r1, r2].filter((r) => !r.ok);
      assert.equal(successes.length, 1);
      assert.equal(failures.length, 1);

      const winner = successes[0];
      if (winner.ok) {
        assert.equal(winner.mergedPlaylists, 1);
        assert.equal(winner.mergedFavorites, 1);
      }

      // Replay must also fail
      const replay = await redeemEitaaLinkCode(store, codeRes.code, 'otp_user_1');
      assert.equal(replay.ok, false);
    });

    await runTest('R07 logout revokes Bearer token cleanly', async () => {
      const issued = await issueAccessToken(store, 'otp_user_1');
      const logoutRes = await reqJson('POST', '/api/eitaa/logout', {}, issued.token);
      assert.equal(logoutRes.status, 200);
      assert.equal(logoutRes.data.success, true);

      const resolvedAfter = await resolveAccessToken(store, issued.token);
      assert.equal(resolvedAfter, null);
    });

    await runTest('R08 personal Khime code is unique, permanent, immutable, never leaked publicly, and preserved after linking', async () => {
      const { row: secondEitaa } = await findOrCreateEitaaUser(store, {
        id: 777002,
        firstName: 'رضا',
        username: 'reza_eitaa',
        allowsWriteToPm: false,
      });
      const issuedToken = await issueAccessToken(store, secondEitaa.username);
      const getCode = await reqJson('GET', '/api/eitaa/khime-code', undefined, issuedToken.token);
      assert.equal(getCode.status, 200);
      assert.equal(getCode.data.eligible, true);
      assert.equal(getCode.data.claimed, false);
      const permanentCode = String(getCode.data.code || '');
      assert.match(permanentCode, /^KH-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

      // Public sanitization must never expose khimeCode or hash
      const storedRow = await store.getUserRow(secondEitaa.username);
      assert.ok(storedRow);
      const sanitized = sanitizePublicProfile(storedRow!.profile as Record<string, unknown>);
      assert.equal(sanitized.khimeCode, undefined);
      assert.equal(sanitized.khimeCodeHash, undefined);
      assert.equal(sanitized.khimeCodeIssuedAt, undefined);
      assert.equal(sanitized.khimeCodeClaimedAt, undefined);

      // Rotate endpoint must fail closed (code is permanent & immutable like National ID)
      const rot = await reqJson('POST', '/api/eitaa/khime-code/rotate', {}, issuedToken.token);
      assert.equal(rot.status, 403);
      assert.equal(rot.data.code, 'immutable_code');

      // Seed fresh OTP user 2
      const otp2 = store.emptyUser('otp_user_2');
      otp2.profile = {
        username: 'otp_user_2',
        publicUsername: 'otp_user_2',
        displayName: 'کاربر دوم',
        phone: '09120000002',
        signupSource: 'app',
      };
      await store.saveUserRow(otp2);

      // Already-linked otp_user_1 MUST NOT claim another user's valid code!
      const alreadyLinkedClaim = await redeemEitaaLinkCode(store, permanentCode, 'otp_user_1', {
        ipKey: '10.0.0.11',
      });
      assert.equal(alreadyLinkedClaim.ok, false);
      if (!alreadyLinkedClaim.ok) {
        assert.equal(alreadyLinkedClaim.code, 'already_linked_to_eitaa');
        assert.equal(alreadyLinkedClaim.status, 409);
      }

      // Now otp_user_2 redeems the permanent code validly
      const otp2Token = await issueAccessToken(store, 'otp_user_2');
      const linkRes = await reqJson(
        'POST',
        '/api/eitaa/link-account',
        { code: permanentCode },
        otp2Token.token,
      );
      assert.equal(linkRes.status, 200);
      assert.equal(linkRes.data.transitionalFromEitaa, true);
      assert.equal(linkRes.data.khimeCode, permanentCode);

      // Permanent code stays visible to the owner after claim (never cancelled!), while claimed is true
      const afterClaimStatus = await ensureOwnEitaaKhimeCode(store, secondEitaa);
      assert.equal(afterClaimStatus.claimed, true);
      assert.equal(afterClaimStatus.code, permanentCode);

      // Third user otp_user_3 CANNOT hijack or re-claim that permanent code
      const otp3 = store.emptyUser('otp_user_3');
      otp3.profile = {
        username: 'otp_user_3',
        publicUsername: 'otp_user_3',
        displayName: 'کاربر سوم',
        phone: '09120000003',
        signupSource: 'app',
      };
      await store.saveUserRow(otp3);
      const stealAttempt = await redeemEitaaLinkCode(store, permanentCode, 'otp_user_3', {
        ipKey: '10.0.0.13',
      });
      assert.equal(stealAttempt.ok, false);
      if (!stealAttempt.ok) {
        assert.equal(stealAttempt.code, 'code_already_claimed');
        assert.equal(stealAttempt.status, 409);
      }
    });

    await runTest('R09 brute-force guessing locks out attacker after 5 failed attempts (HTTP 429)', async () => {
      const attacker = store.emptyUser('otp_attacker');
      attacker.profile = {
        username: 'otp_attacker',
        publicUsername: 'otp_attacker',
        displayName: 'تلاشگر',
        phone: '09120000009',
        signupSource: 'app',
      };
      await store.saveUserRow(attacker);
      const attackerToken = await issueAccessToken(store, 'otp_attacker');

      for (let i = 0; i < 5; i++) {
        const res = await reqJson(
          'POST',
          '/api/eitaa/link-account',
          { code: `KH-ABCD-EFGH-123${i}` },
          attackerToken.token,
        );
        assert.equal(res.status, 400);
      }

      const lockedRes = await reqJson(
        'POST',
        '/api/eitaa/link-account',
        { code: 'KH-ABCD-EFGH-9999' },
        attackerToken.token,
      );
      assert.equal(lockedRes.status, 429);
      assert.equal(lockedRes.data.code, 'too_many_attempts');
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevToken === undefined) delete process.env.EITAA_BOT_TOKEN;
    else process.env.EITAA_BOT_TOKEN = prevToken;
    if (prevApp === undefined) delete process.env.EITAA_APP_USERNAME;
    else process.env.EITAA_APP_USERNAME = prevApp;
    if (prevSupport === undefined) delete process.env.EITAA_SUPPORT_ID;
    else process.env.EITAA_SUPPORT_ID = prevSupport;
  }

  console.log(`\nEitaa Auth Test Summary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

void main();
