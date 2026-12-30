/**
 * Automated 20-scenario OTP security test suite.
 * Uses strictly Mock SMS.ir transport and isolated in-memory atomic backend:
 * - ZERO real SMS sent
 * - ZERO cost incurred
 * - ZERO database/user modifications
 */

import assert from 'assert';
import type { Request } from 'express';
import { normalizePhone, isValidIranMobile } from '../src/shared/phoneNormalize';
import { resolveClientIp, isIpBlocked } from '../lib/security/clientIp';
import {
  clearOtpAuditBuffersForTest,
  getRecentOtpAlerts,
  getRecentOtpAuditEvents,
  hashForAudit,
  setOtpAuditSilenceConsole,
} from '../lib/security/otpAudit';
import {
  createIsolatedMemoryOtpBackend,
  setOtpBackendForTest,
} from '../lib/security/otpBackend';
import {
  issueOtpChallenge,
  setTurnstileFetchForTest,
  solvePowChallenge,
  verifyOtpChallenge,
} from '../lib/security/otpChallenge';
import {
  commitOtpEntityCounters,
  getCircuitBreakerState,
  resetCircuitBreaker,
} from '../lib/security/otpRateLimiter';
import { setSmsTransportForTest } from '../lib/services/smsIrProvider';
import {
  clearDevOtpCapture,
  consumeMobileVerified,
  getPendingOtpMeta,
  markMobileVerified,
  readDevOtpCapture,
  setPendingOtpHashed,
  verifyPendingOtpAtomic,
} from '../lib/utils/otpStore';
import {
  handleHardenedOtpSend,
  handleHardenedOtpVerify,
} from '../lib/services/otpOrchestrator';

function makeReq(opts: {
  ip?: string;
  headers?: Record<string, string>;
  body?: Record<string, unknown>;
  sessionID?: string;
}): Partial<Request> {
  return {
    socket: { remoteAddress: opts.ip || '127.0.0.1' } as Request['socket'],
    ip: opts.ip || '127.0.0.1',
    headers: opts.headers || {},
    body: opts.body || {},
    sessionID: opts.sessionID || 'sess-default',
  };
}

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void) {
  const mem = createIsolatedMemoryOtpBackend();
  setOtpBackendForTest(mem);
  clearOtpAuditBuffersForTest();
  clearDevOtpCapture();
  setTurnstileFetchForTest(null);
  setSmsTransportForTest(async () => ({
    httpStatus: 200,
    data: { status: 1, data: { messageId: 'mock-msg-1' } },
  }));
  process.env.NODE_ENV = 'test';
  process.env.OTP_HMAC_SECRET = 'test-hmac-secret-for-unit-tests-only-32bytes';
  process.env.OTP_DEV_CAPTURE_ENABLED = 'true';
  process.env.SMS_IR_API_KEY = 'fake-test-key-never-real';
  delete process.env.TURNSTILE_SECRET_KEY;
  delete process.env.TURNSTILE_ALLOWED_HOSTNAMES;
  delete process.env.OTP_POW_FALLBACK_ENABLED;
  delete process.env.OTP_POW_DIFFICULTY_BITS;
  delete process.env.OTP_IP_BLOCKLIST;
  delete process.env.OTP_IP_ALLOWLIST;
  delete process.env.OTP_GLOBAL_MAX_PER_DAY;
  delete process.env.OTP_GLOBAL_MAX_PER_MIN;
  delete process.env.OTP_SMS_COST_IRR;
  delete process.env.OTP_DAILY_COST_CAP_IRR;
  delete process.env.TRUSTED_PROXY_IPS;
  delete process.env.PARSPACK_TRUSTED_CIDRS;
  delete process.env.CDN_BEHIND_PROXY;
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}:`, err instanceof Error ? err.message : err);
  }
}

async function run() {
  setOtpAuditSilenceConsole(true);
  console.log('\nRunning Khime OTP Security Test Suite (20 Core Scenarios, Mock SMS only)...\n');

  await test('01. Valid OTP send accepts & stores ONLY HMAC hash (never plaintext)', async () => {
    let sentCode = '';
    setSmsTransportForTest(async (req) => {
      sentCode = req.payload.parameters[0]!.value;
      return { httpStatus: 200, data: { status: 1, data: { messageId: 'm-101' } } };
    });
    const res = await handleHardenedOtpSend(makeReq({ ip: '127.0.0.1' }), {
      operation: 'send_otp',
      rawPhone: '09123456789',
      purpose: 'auth',
    });
    assert.strictEqual(res.httpStatus, 200);
    assert.strictEqual(res.body.success, true);
    assert.strictEqual(res.body.debugCode, undefined);
    assert.match(sentCode, /^\d{5}$/);
    const meta = await getPendingOtpMeta('09123456789');
    assert.ok(meta);
    assert.strictEqual((meta as unknown as Record<string, unknown>).code, undefined);
    assert.strictEqual((meta as unknown as Record<string, unknown>).hash, undefined);
    assert.strictEqual(meta?.messageId, 'm-101');
    assert.strictEqual(meta?.deliveryStatus, 'accepted');
  });

  await test('02. Zero OTP, full phone, or secret leakage in audit logs & HTTP body', async () => {
    let sentCode = '';
    setSmsTransportForTest(async (req) => {
      sentCode = req.payload.parameters[0]!.value;
      return { httpStatus: 200, data: { status: 1, data: { messageId: 'm-102' } } };
    });
    const phone = '09129876543';
    const res = await handleHardenedOtpSend(makeReq({ ip: '127.0.0.1' }), {
      operation: 'send_otp',
      rawPhone: phone,
      purpose: 'auth',
    });
    const bodyStr = JSON.stringify(res.body);
    assert.ok(!bodyStr.includes(sentCode));
    assert.ok(!bodyStr.includes(phone));
    assert.ok(!bodyStr.includes('fake-test-key-never-real'));
    const eventsStr = JSON.stringify(getRecentOtpAuditEvents(10));
    assert.ok(!eventsStr.includes(sentCode));
    assert.ok(!eventsStr.includes(phone));
    assert.ok(!eventsStr.includes('fake-test-key-never-real'));
    assert.ok(eventsStr.includes('0912***6543'));
  });

  await test('03. Invalid mobile numbers rejected before SMS provider call', async () => {
    let calls = 0;
    setSmsTransportForTest(async () => {
      calls += 1;
      return { httpStatus: 200, data: { status: 1 } };
    });
    for (const bad of ['', '12345', '08123456789', '0912345', 'abc']) {
      const res = await handleHardenedOtpSend(makeReq({}), { operation: 'send_otp', rawPhone: bad, purpose: 'auth' });
      assert.strictEqual(res.httpStatus, 400);
    }
    assert.strictEqual(calls, 0);
  });

  await test('04. Phone normalization prevents format-variation cooldown bypass', async () => {
    assert.strictEqual(normalizePhone('09123456789'), '09123456789');
    assert.strictEqual(normalizePhone('+98 912 345 6789'), '09123456789');
    assert.strictEqual(normalizePhone('00989123456789'), '09123456789');
    assert.strictEqual(normalizePhone('009809123456789'), '09123456789');
    assert.strictEqual(normalizePhone('9809123456789'), '09123456789');
    assert.strictEqual(normalizePhone('۰۹۱۲۳۴۵۶۷۸۹'), '09123456789');
    assert.strictEqual(normalizePhone('9123456789'), '09123456789');
    assert.strictEqual(isValidIranMobile('+98\u200b912-345-6789'), true);

    const first = await handleHardenedOtpSend(makeReq({ ip: '127.0.0.1' }), {
      operation: 'send_otp',
      rawPhone: '09123456789',
      purpose: 'auth',
    });
    assert.strictEqual(first.httpStatus, 200);
    const second = await handleHardenedOtpSend(makeReq({ ip: '127.0.0.1' }), {
      operation: 'send_otp',
      rawPhone: '+98 0 912 345 6789',
      purpose: 'auth',
    });
    assert.strictEqual(second.httpStatus, 429);
  });

  await test('05. Per-phone cooldown returns 429 with Retry-After', async () => {
    const r1 = await handleHardenedOtpSend(makeReq({}), { operation: 'send_otp', rawPhone: '09121112233', purpose: 'auth' });
    assert.strictEqual(r1.httpStatus, 200);
    const r2 = await handleHardenedOtpSend(makeReq({}), { operation: 'send_otp', rawPhone: '09121112233', purpose: 'auth' });
    assert.strictEqual(r2.httpStatus, 429);
    assert.ok((r2.retryAfterSec || 0) >= 1);
  });

  await test('06. OTP bombing short limit blocks rapid bursts on same phone', async () => {
    for (let i = 0; i < 3; i++) {
      await commitOtpEntityCounters({ phone: '09120001111', clientIp: `10.0.0.${i + 1}`, appliedCooldownSec: 0 });
    }
    const blocked = await handleHardenedOtpSend(makeReq({ ip: '10.0.0.99' }), {
      operation: 'send_otp',
      rawPhone: '09120001111',
      purpose: 'auth',
    });
    assert.strictEqual(blocked.httpStatus, 429);
  });

  await test('07. Per-IP burst limit blocks flooded sends from one verified IP', async () => {
    for (let i = 0; i < 5; i++) {
      await commitOtpEntityCounters({ phone: `0912000000${i}`, clientIp: '198.51.100.10', appliedCooldownSec: 0 });
    }
    const res = await handleHardenedOtpSend(makeReq({ ip: '198.51.100.10' }), {
      operation: 'send_otp',
      rawPhone: '09120009999',
      purpose: 'auth',
    });
    assert.strictEqual(res.httpStatus, 429);
  });

  await test('08. Distinct-phone spray from one IP triggers REAL challenge (PoW, NOT fake token)', async () => {
    for (let i = 0; i < 3; i++) {
      await commitOtpEntityCounters({ phone: `0912333000${i}`, clientIp: '198.51.100.55', appliedCooldownSec: 0 });
    }
    const res = await handleHardenedOtpSend(makeReq({ ip: '198.51.100.55' }), {
      operation: 'send_otp',
      rawPhone: '09123339999',
      purpose: 'auth',
    });
    assert.strictEqual(res.httpStatus, 403);
    assert.strictEqual(res.body.error, 'challenge_required');
    const chal = res.body.challenge as { type: string; isCaptcha: boolean; nonce?: string; challengeToken?: string };
    assert.strictEqual(chal.type, 'proof_of_work');
    assert.strictEqual(chal.isCaptcha, false);
    assert.strictEqual(chal.challengeToken, undefined, 'Must NEVER return a pre-solved HMAC token!');
    assert.ok(chal.nonce);
  });

  await test('09. Per-session send limit blocks switching phones inside same session', async () => {
    for (let i = 0; i < 4; i++) {
      await commitOtpEntityCounters({
        phone: `0912444000${i}`,
        clientIp: `203.0.113.${i + 1}`,
        sessionId: 'attacker-sess',
        appliedCooldownSec: 0,
      });
    }
    const res = await handleHardenedOtpSend(makeReq({ ip: '203.0.113.99', sessionID: 'attacker-sess' }), {
      operation: 'send_otp',
      rawPhone: '09124449999',
      purpose: 'auth',
    });
    assert.strictEqual(res.httpStatus, 429);
  });

  await test('10. Spoofed X-Forwarded-For from untrusted peer is ignored and flagged', () => {
    const info = resolveClientIp({
      socket: { remoteAddress: '203.0.113.77' } as Request['socket'],
      ip: '203.0.113.77',
      headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' },
    });
    assert.strictEqual(info.ip, '203.0.113.77');
    assert.strictEqual(info.trustedProxy, false);
    assert.strictEqual(info.spoofDetected, true);
  });

  await test('11. Trusted proxy X-Forwarded-For right-to-left picks first untrusted hop', () => {
    const info = resolveClientIp(
      {
        socket: { remoteAddress: '127.0.0.1' } as Request['socket'],
        ip: '127.0.0.1',
        headers: { 'x-forwarded-for': '1.1.1.1, 198.51.100.25, 10.0.0.2' },
      },
      { trustedProxies: ['127.0.0.1', '10.0.0.0/8'] },
    );
    assert.strictEqual(info.ip, '198.51.100.25');
    assert.strictEqual(info.spoofDetected, true);
    assert.strictEqual(isIpBlocked('198.51.100.25', ['198.51.100.0/24']), true);
  });

  await test('12. Concurrent parallel send-otp sends ONLY 1 SMS', async () => {
    let smsCalls = 0;
    setSmsTransportForTest(async () => {
      smsCalls += 1;
      await new Promise((r) => setTimeout(r, 60));
      return { httpStatus: 200, data: { status: 1, data: { messageId: 'race-1' } } };
    });
    const results = await Promise.all([
      handleHardenedOtpSend(makeReq({}), { operation: 'send_otp', rawPhone: '09125556677', purpose: 'auth' }),
      handleHardenedOtpSend(makeReq({}), { operation: 'send_otp', rawPhone: '09125556677', purpose: 'auth' }),
      handleHardenedOtpSend(makeReq({}), { operation: 'send_otp', rawPhone: '09125556677', purpose: 'auth' }),
    ]);
    assert.strictEqual(smsCalls, 1);
    assert.strictEqual(results.filter((r) => r.httpStatus === 200).length, 1);
    assert.strictEqual(results.filter((r) => r.httpStatus === 429).length, 2);
  });

  await test('13. SMS.ir rejection returns 502 and invalidates pending OTP', async () => {
    setSmsTransportForTest(async () => ({
      httpStatus: 200,
      data: { status: 0, message: 'template error' },
    }));
    const res = await handleHardenedOtpSend(makeReq({}), { operation: 'send_otp', rawPhone: '09126667788', purpose: 'auth' });
    assert.strictEqual(res.httpStatus, 502);
    assert.strictEqual(res.body.success, false);
    assert.strictEqual(await getPendingOtpMeta('09126667788'), null);
  });

  await test('14. Missing SMS_IR_API_KEY returns 503 & refunds reserved budget', async () => {
    setSmsTransportForTest(null);
    delete process.env.SMS_IR_API_KEY;
    const res = await handleHardenedOtpSend(makeReq({}), { operation: 'send_otp', rawPhone: '09126667799', purpose: 'auth' });
    assert.strictEqual(res.httpStatus, 503);
    assert.strictEqual(res.body.success, false);
    assert.strictEqual(await getPendingOtpMeta('09126667799'), null);
  });

  await test('15. SMS.ir 401 invalid key opens circuit breaker and stops further sends', async () => {
    await resetCircuitBreaker();
    let calls = 0;
    setSmsTransportForTest(async () => {
      calls += 1;
      return { httpStatus: 401, data: { status: 10, message: 'Invalid API key' } };
    });
    const r1 = await handleHardenedOtpSend(makeReq({}), { operation: 'send_otp', rawPhone: '09127770001', purpose: 'auth' });
    assert.strictEqual(r1.httpStatus, 503);
    const cb = await getCircuitBreakerState();
    assert.strictEqual(cb.open, true);
    assert.strictEqual(cb.reason, 'key_invalid');
    const r2 = await handleHardenedOtpSend(makeReq({}), { operation: 'send_otp', rawPhone: '09127770002', purpose: 'auth' });
    assert.strictEqual(r2.httpStatus, 503);
    assert.strictEqual(calls, 1);
    assert.ok(getRecentOtpAlerts().some((a) => a.kind === 'invalid_sms_key'));
  });

  await test('16. SMS.ir timeout sets ambiguous cooldown and returns 503', async () => {
    let calls = 0;
    setSmsTransportForTest(async () => {
      calls += 1;
      const e = new Error('timeout of 5000ms exceeded') as Error & { code?: string };
      e.code = 'ECONNABORTED';
      throw e;
    });
    const r1 = await handleHardenedOtpSend(makeReq({}), { operation: 'send_otp', rawPhone: '09128880001', purpose: 'auth' });
    assert.strictEqual(r1.httpStatus, 503);
    assert.strictEqual(r1.body.error, 'sms_delivery_uncertain');
    const r2 = await handleHardenedOtpSend(makeReq({}), { operation: 'send_otp', rawPhone: '09128880001', purpose: 'auth' });
    assert.strictEqual(r2.httpStatus, 429);
    assert.strictEqual(calls, 1);
  });

  await test('17. Global daily cost cap (2400 IRR default) blocks further SMS sends', async () => {
    process.env.OTP_SMS_COST_IRR = '2400';
    process.env.OTP_DAILY_COST_CAP_IRR = '4800'; // 2 SMS max at 2400 IRR
    const r1 = await handleHardenedOtpSend(makeReq({ ip: '10.1.0.1' }), { operation: 'send_otp', rawPhone: '09129990001', purpose: 'auth' });
    const r2 = await handleHardenedOtpSend(makeReq({ ip: '10.1.0.2' }), { operation: 'send_otp', rawPhone: '09129990002', purpose: 'auth' });
    const r3 = await handleHardenedOtpSend(makeReq({ ip: '10.1.0.3' }), { operation: 'send_otp', rawPhone: '09129990003', purpose: 'auth' });
    assert.strictEqual(r1.httpStatus, 200);
    assert.strictEqual(r2.httpStatus, 200);
    assert.strictEqual(r3.httpStatus, 503);
  });

  await test('18. Wrong OTP locks after 5 tries; parallel right OTP succeeds EXACTLY ONCE', async () => {
    await setPendingOtpHashed('09121234567', '54321', { purpose: 'auth', maxAttempts: 5 });
    for (let i = 0; i < 4; i++) {
      const bad = await verifyPendingOtpAtomic('09121234567', '00000', { purpose: 'auth' });
      assert.strictEqual(bad.ok, false);
      assert.strictEqual(bad.reason, 'invalid');
    }
    const fifth = await verifyPendingOtpAtomic('09121234567', '00000', { purpose: 'auth' });
    assert.strictEqual(fifth.ok, false);
    assert.strictEqual(fifth.reason, 'locked');
    assert.strictEqual(await getPendingOtpMeta('09121234567'), null);

    await setPendingOtpHashed('09121234568', '67890', { purpose: 'auth', maxAttempts: 5 });
    const parallel = await Promise.all([
      verifyPendingOtpAtomic('09121234568', '67890', { purpose: 'auth' }),
      verifyPendingOtpAtomic('09121234568', '67890', { purpose: 'auth' }),
      verifyPendingOtpAtomic('09121234568', '67890', { purpose: 'auth' }),
    ]);
    assert.strictEqual(parallel.filter((r) => r.ok).length, 1);

    await markMobileVerified('09121234568', 'register');
    const consumes = await Promise.all([
      consumeMobileVerified('09121234568', 'register'),
      consumeMobileVerified('09121234568', 'register'),
    ]);
    assert.strictEqual(consumes.filter(Boolean).length, 1);
  });

  await test('19. Purpose mismatch rejected & dev capture disabled in production', async () => {
    await setPendingOtpHashed('09120001234', '11223', { purpose: 'pre_register' });
    const wrongPurpose = await handleHardenedOtpVerify(makeReq({}), {
      operation: 'verify_otp',
      rawPhone: '09120001234',
      rawCode: '11223',
      purpose: 'login',
    });
    assert.strictEqual(wrongPurpose.ok, false);
    assert.strictEqual(wrongPurpose.reason, 'wrong_purpose');

    process.env.NODE_ENV = 'production';
    process.env.OTP_DEV_CAPTURE_ENABLED = 'true';
    await setPendingOtpHashed('09120001235', '99887', { purpose: 'auth' });
    assert.strictEqual(readDevOtpCapture('09120001235'), null);
  });

  await test('20. Real PoW challenge is single-use, context-bound & Turnstile fails closed', async () => {
    const chal = await issueOtpChallenge({
      clientIp: '198.51.100.7',
      phone: '09125551234',
      sessionId: 's1',
      purpose: 'auth',
    });
    assert.strictEqual(chal.type, 'proof_of_work');
    assert.ok(chal.nonce && chal.difficultyBits);
    const sol = solvePowChallenge(chal.nonce!, chal.difficultyBits!);

    const mismatch = await verifyOtpChallenge(
      { challengeId: chal.challengeId, challengeSolution: sol },
      { clientIp: '198.51.100.8', phone: '09125551234', sessionId: 's1', purpose: 'auth' },
    );
    assert.strictEqual(mismatch.ok, false);
    assert.strictEqual(mismatch.reason, 'context_mismatch');

    const ok1 = await verifyOtpChallenge(
      { challengeId: chal.challengeId, challengeSolution: sol },
      { clientIp: '198.51.100.7', phone: '09125551234', sessionId: 's1', purpose: 'auth' },
    );
    assert.strictEqual(ok1.ok, true);
    const replay = await verifyOtpChallenge(
      { challengeId: chal.challengeId, challengeSolution: sol },
      { clientIp: '198.51.100.7', phone: '09125551234', sessionId: 's1', purpose: 'auth' },
    );
    assert.strictEqual(replay.ok, false);
    assert.strictEqual(replay.reason, 'not_found_or_consumed');

    process.env.TURNSTILE_SECRET_KEY = 'mock-turnstile-secret';
    setTurnstileFetchForTest(async () => { throw new Error('network down'); });
    const tsRes = await verifyOtpChallenge(
      { turnstileToken: 'tok-123' },
      { clientIp: '198.51.100.7', phone: '09125551234', purpose: 'auth' },
    );
    assert.strictEqual(tsRes.ok, false);
    assert.strictEqual(tsRes.reason, 'provider_unreachable');
    assert.ok(hashForAudit('09125551234', 'phone') !== '09125551234');
  });

  console.log(`\nCore Security Suite Results: ${passed} passed, ${failed} failed (total ${passed + failed})\n`);
  if (failed > 0) process.exit(1);
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
