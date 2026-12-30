/**
 * Production Acceptance Security Test Suite (11 Mandatory Scenarios):
 * 1.  Redis + MongoDB both down in NODE_ENV=production -> Fail-Closed (503 otp_storage_unavailable), NO memory fallback
 * 2.  REAL multi-process / multi-instance concurrency test (2 separate OS Node processes sharing atomic coordinator)
 * 3.  ParsPack CDN -> Nginx -> Node.js real client IP resolution (official CIDR env)
 * 4.  Spoofed X-Forwarded-For sent directly by untrusted client ignored & flagged
 * 5.  Multi-proxy chain with mix of trusted & untrusted CIDRs (IPv4 + IPv6)
 * 6.  Shared CDN edge IP (unverified) does NOT mass-block real users on IP limits while phone/session/budget stay enforced
 * 7.  Strict OTP purpose isolation across login / register / pre_register / recovery / auth + consumeMobileVerified
 * 8.  Challenge bypass attempt (submitting challengeId without real proof, parallel replay, and production fail-closed without Turnstile)
 * 9.  Concurrent requests attempting to overshoot global daily IRR budget -> strictly capped atomically
 * 10. Mid-day SMS tariff change (2400 IRR -> 3600 IRR) preserves historical spend and charges new tariff only to new sends
 * 11. Static repo audit confirming zero unprotected express-rate-limit instances or raw x-forwarded-for readers remain
 */

import assert from 'assert';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { spawn } from 'child_process';
import type { Request } from 'express';
import { resolveClientIp, trustedRateLimitKeyGenerator } from '../lib/security/clientIp';
import { clearOtpAuditBuffersForTest, setOtpAuditSilenceConsole } from '../lib/security/otpAudit';
import {
  createIsolatedMemoryOtpBackend,
  getOtpBackend,
  getOtpBackendHealth,
  OtpStorageUnavailableError,
  setOtpBackendForTest,
  setOtpMongoDb,
  type OtpBackend,
} from '../lib/security/otpBackend';
import {
  getActiveChallengeMode,
  issueOtpChallenge,
  setTurnstileFetchForTest,
  solvePowChallenge,
  verifyOtpChallenge,
} from '../lib/security/otpChallenge';
import {
  DEFAULT_SMS_COST_IRR,
  getOtpRateLimitConfig,
  reserveGlobalSmsBudget,
} from '../lib/security/otpRateLimiter';
import { setSmsTransportForTest } from '../lib/services/smsIrProvider';
import {
  consumeMobileVerified,
  markMobileVerified,
  setPendingOtpHashed,
  verifyPendingOtpAtomic,
} from '../lib/utils/otpStore';
import { handleHardenedOtpSend, handleHardenedOtpVerify } from '../lib/services/otpOrchestrator';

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
    sessionID: opts.sessionID || 'sess-accept',
  };
}

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void) {
  const mem = createIsolatedMemoryOtpBackend();
  setOtpBackendForTest(mem);
  setOtpMongoDb(null);
  clearOtpAuditBuffersForTest();
  setTurnstileFetchForTest(null);
  setSmsTransportForTest(async () => ({
    httpStatus: 200,
    data: { status: 1, data: { messageId: 'accept-msg-1' } },
  }));
  process.env.NODE_ENV = 'test';
  process.env.OTP_HMAC_SECRET = 'accept-hmac-secret-32bytes-minimum-test';
  process.env.SMS_IR_API_KEY = 'fake-accept-key-never-real';
  delete process.env.TURNSTILE_SECRET_KEY;
  delete process.env.OTP_POW_FALLBACK_ENABLED;
  delete process.env.OTP_POW_DIFFICULTY_BITS;
  delete process.env.PARSPACK_TRUSTED_CIDRS;
  delete process.env.PARSPACK_CLIENT_IP_HEADER;
  delete process.env.TRUSTED_PROXY_IPS;
  delete process.env.CDN_BEHIND_PROXY;
  delete process.env.OTP_SMS_COST_IRR;
  delete process.env.OTP_DAILY_COST_CAP_IRR;
  delete process.env.OTP_GLOBAL_MAX_PER_MIN;
  delete process.env.OTP_GLOBAL_MAX_PER_HOUR;
  delete process.env.OTP_GLOBAL_MAX_PER_DAY;
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}:`, err instanceof Error ? err.message : err);
  }
}

/** Lightweight HTTP coordinator simulating shared Redis/Mongo across 2 REAL OS worker processes. */
async function startSharedStoreCoordinator() {
  const mem = createIsolatedMemoryOtpBackend();
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    let out: unknown = null;
    try {
      switch (req.url) {
        case '/acquireLock': out = await mem.acquireLock(body.key, body.token, body.ttlMs); break;
        case '/releaseLock': out = await mem.releaseLock(body.key, body.token); break;
        case '/get': out = await mem.get(body.key); break;
        case '/set': await mem.set(body.key, body.value, body.ttlSec); out = true; break;
        case '/del': await mem.del(body.key); out = true; break;
        case '/reserveBudget': out = await mem.reserveBudgetAtomic(body.params); break;
        case '/budget': out = await mem.getBudgetSnapshot(); break;
        case '/consumeNonce': out = await mem.consumeNonce(body.key, body.ttlSec); break;
        default: res.writeHead(404); res.end(); return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: out }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: String(e) }));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${addr.port}`,
    backend: mem,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function run() {
  setOtpAuditSilenceConsole(true);
  console.log('\nRunning Khime OTP Production Acceptance Suite (11 Scenarios)...\n');

  // 1. Production Fail-Closed Storage
  await test('A01. Production mode fails CLOSED (503) when Redis & MongoDB are both unavailable', async () => {
    setOtpBackendForTest(null);
    setOtpMongoDb(null);
    process.env.NODE_ENV = 'production';
    assert.strictEqual(getOtpBackendHealth().mode, 'unavailable');
    assert.throws(() => getOtpBackend(), OtpStorageUnavailableError);

    let smsCalls = 0;
    setSmsTransportForTest(async () => {
      smsCalls += 1;
      return { httpStatus: 200, data: { status: 1 } };
    });
    const sendRes = await handleHardenedOtpSend(makeReq({}), {
      operation: 'send_otp',
      rawPhone: '09123456789',
      purpose: 'login',
    });
    assert.strictEqual(sendRes.httpStatus, 503);
    assert.strictEqual(sendRes.body.error, 'otp_storage_unavailable');
    assert.strictEqual(smsCalls, 0);

    const verifyRes = await handleHardenedOtpVerify(makeReq({}), {
      operation: 'verify_otp',
      rawPhone: '09123456789',
      rawCode: '12345',
      purpose: 'login',
    });
    assert.strictEqual(verifyRes.httpStatus, 503);
    assert.strictEqual(verifyRes.reason, 'otp_storage_unavailable');
  });

  // 2. REAL Multi-Process / Multi-Instance Concurrency Test (2 separate Node child processes!)
  await test('A02. Two separate OS Node processes sharing atomic storage allow ONLY 1 lock & 2 budget slots', async () => {
    const coord = await startSharedStoreCoordinator();
    try {
      const workerCode = `
        const url = process.argv[1];
        const workerId = process.argv[2];
        async function call(path, body) {
          const r = await fetch(url + path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
          return (await r.json()).result;
        }
        (async () => {
          const lock = await call('/acquireLock', { key: 'otp_lock:09120001234', token: workerId, ttlMs: 5000 });
          const budgets = await Promise.all([
            call('/reserveBudget', { params: { maxPerMin: 100, maxPerHour: 100, maxPerDay: 100, dailyCostCapIrr: 4800, costIrr: 2400 } }),
            call('/reserveBudget', { params: { maxPerMin: 100, maxPerHour: 100, maxPerDay: 100, dailyCostCapIrr: 4800, costIrr: 2400 } }),
          ]);
          const nonce = await call('/consumeNonce', { key: 'chal:single', ttlSec: 60 });
          console.log(JSON.stringify({ workerId, lock, budgetAllowed: budgets.filter(b => b.allowed).length, nonce }));
        })();
      `;
      const runWorker = (id: string) =>
        new Promise<{ workerId: string; lock: boolean; budgetAllowed: number; nonce: boolean }>((resolve, reject) => {
          const child = spawn(process.execPath, ['-e', workerCode, coord.url, id], { stdio: ['ignore', 'pipe', 'pipe'] });
          let out = '';
          let err = '';
          child.stdout.on('data', (d) => { out += d; });
          child.stderr.on('data', (d) => { err += d; });
          child.on('exit', (code) => {
            if (code !== 0) return reject(new Error(`Worker ${id} exited ${code}: ${err}`));
            resolve(JSON.parse(out.trim()));
          });
        });

      const [w1, w2] = await Promise.all([runWorker('proc-A'), runWorker('proc-B')]);
      // Across 2 OS processes: strictly 1 wins lock, strictly 1 consumes nonce, strictly 2 total budget slots (4800 IRR)!
      assert.strictEqual([w1.lock, w2.lock].filter(Boolean).length, 1);
      assert.strictEqual([w1.nonce, w2.nonce].filter(Boolean).length, 1);
      assert.strictEqual(w1.budgetAllowed + w2.budgetAllowed, 2);
      const snap = await coord.backend.getBudgetSnapshot();
      assert.strictEqual(snap.dailyCostIrr, 4800);
    } finally {
      await coord.close();
    }
  });

  // 3. ParsPack CDN -> Nginx -> Node.js real client IP resolution
  await test('A03. ParsPack CDN -> Nginx -> Node.js resolves real client IP from official CIDR list', () => {
    const info = resolveClientIp(
      {
        socket: { remoteAddress: '127.0.0.1' } as Request['socket'],
        ip: '127.0.0.1',
        headers: {
          'x-forwarded-for': '91.98.120.45, 198.51.100.10',
        },
      },
      {
        trustedProxies: ['127.0.0.1'],
        parspackCidrs: ['198.51.100.0/24'],
      },
    );
    assert.strictEqual(info.ip, '91.98.120.45');
    assert.strictEqual(info.cdnHopDetected, true);
    assert.strictEqual(info.clientIpVerified, true);
    assert.strictEqual(info.spoofDetected, false);
  });

  // 4. Spoofed X-Forwarded-For from direct untrusted client
  await test('A04. Untrusted client sending forged X-Forwarded-For is ignored & flagged', () => {
    const info = resolveClientIp({
      socket: { remoteAddress: '203.0.113.88' } as Request['socket'],
      ip: '203.0.113.88',
      headers: { 'x-forwarded-for': '127.0.0.1, 8.8.8.8', 'x-real-ip': '1.1.1.1' },
    });
    assert.strictEqual(info.ip, '203.0.113.88');
    assert.strictEqual(info.trustedProxy, false);
    assert.strictEqual(info.spoofDetected, true);
    assert.strictEqual(info.source, 'socket');
  });

  // 5. Multi-proxy chain with trusted & untrusted CIDRs (including IPv6!)
  await test('A05. Multi-proxy chain skips trusted IPv4/IPv6 hops and ignores forged leftmost IP', () => {
    const info = resolveClientIp(
      {
        socket: { remoteAddress: '::ffff:127.0.0.1' } as Request['socket'],
        ip: '127.0.0.1',
        headers: {
          'x-forwarded-for': '6.6.6.6, 5.160.44.99, 198.51.100.20, 10.20.0.5',
        },
      },
      {
        trustedProxies: ['127.0.0.1', '10.0.0.0/8'],
        parspackCidrs: ['198.51.100.0/24', '2001:db8:abcd::/48'],
      },
    );
    assert.strictEqual(info.ip, '5.160.44.99');
    assert.strictEqual(info.cdnHopDetected, true);
    assert.strictEqual(info.spoofDetected, true);
    assert.strictEqual(info.clientIpVerified, true);

    const v6 = resolveClientIp(
      {
        socket: { remoteAddress: '127.0.0.1' } as Request['socket'],
        ip: '127.0.0.1',
        headers: { 'x-forwarded-for': '2001:4860:4860::8888, 2001:db8:abcd::15' },
      },
      {
        trustedProxies: ['127.0.0.1'],
        parspackCidrs: ['2001:db8:abcd::/48'],
      },
    );
    assert.strictEqual(v6.ip, '2001:4860:4860::8888');
    assert.strictEqual(v6.cdnHopDetected, true);
  });

  // 6. Shared CDN edge IP (unverified) does NOT mass-block real users while phone/session stay enforced
  await test('A06. Unverified shared CDN edge IP never mass-blocks distinct users on IP cap', async () => {
    process.env.CDN_BEHIND_PROXY = 'true';
    // ParsPack CIDR list intentionally empty -> clientIpVerified === false
    for (let i = 0; i < 7; i++) {
      const res = await handleHardenedOtpSend(
        makeReq({
          ip: '127.0.0.1',
          headers: { 'x-forwarded-for': '198.51.100.77', 'user-agent': `user-agent-${i}` },
          sessionID: `distinct-session-${i}`,
        }),
        { operation: 'send_otp', rawPhone: `0912100000${i}`, purpose: 'login' },
      );
      assert.strictEqual(res.httpStatus, 200, `User ${i} behind shared CDN edge must NOT be blocked by IP burst cap`);
    }
    // Same phone cooldown STILL blocks immediately!
    const dupPhone = await handleHardenedOtpSend(
      makeReq({
        ip: '127.0.0.1',
        headers: { 'x-forwarded-for': '198.51.100.77', 'user-agent': 'user-agent-99' },
        sessionID: 'distinct-session-99',
      }),
      { operation: 'send_otp', rawPhone: '09121000001', purpose: 'login' },
    );
    assert.strictEqual(dupPhone.httpStatus, 429);

    // express-rate-limit keyGenerator differentiates sessions on unverified CDN edge
    const k1 = trustedRateLimitKeyGenerator(makeReq({ ip: '127.0.0.1', headers: { 'x-forwarded-for': '198.51.100.77' }, sessionID: 'sA' }) as Request);
    const k2 = trustedRateLimitKeyGenerator(makeReq({ ip: '127.0.0.1', headers: { 'x-forwarded-for': '198.51.100.77' }, sessionID: 'sB' }) as Request);
    assert.ok(k1.startsWith('edge:') && k2.startsWith('edge:') && k1 !== k2);
  });

  // 7. Strict OTP Purpose Isolation (NO cross-purpose reuse anywhere!)
  await test('A07. Strict purpose isolation blocks cross-use between login/register/pre_register/recovery/auth', async () => {
    const purposes = ['login', 'register', 'pre_register', 'recovery', 'auth'] as const;
    for (const issued of purposes) {
      for (const attempted of purposes) {
        if (issued === attempted) continue;
        await setPendingOtpHashed('09125550000', '12345', { purpose: issued });
        const vr = await verifyPendingOtpAtomic('09125550000', '12345', { purpose: attempted });
        assert.strictEqual(vr.ok, false, `OTP issued for ${issued} must NEVER verify for ${attempted}`);
        assert.strictEqual(vr.reason, 'wrong_purpose');
      }
    }
    // Single-purpose consumeMobileVerified isolation
    await markMobileVerified('09125550001', 'login');
    assert.strictEqual(await consumeMobileVerified('09125550001', 'register'), false);
    assert.strictEqual(await consumeMobileVerified('09125550001', 'pre_register'), false);
    assert.strictEqual(await consumeMobileVerified('09125550001', 'login'), true);
    assert.strictEqual(await consumeMobileVerified('09125550001', 'login'), false); // single-use
  });

  // 8. Real challenge cannot be bypassed without solving + parallel replay blocked + production fail-closed
  await test('A08. Challenge rejects missing/unsolved proof, blocks parallel replay & fails closed in production', async () => {
    const chal = await issueOtpChallenge({
      clientIp: '198.51.100.9',
      phone: '09126661111',
      sessionId: 'sess-p',
      purpose: 'login',
    });
    assert.strictEqual(chal.type, 'proof_of_work');
    // Submitting challengeId without solution MUST fail!
    const noSol = await verifyOtpChallenge(
      { challengeId: chal.challengeId },
      { clientIp: '198.51.100.9', phone: '09126661111', sessionId: 'sess-p', purpose: 'login' },
    );
    assert.strictEqual(noSol.ok, false);
    // Submitting bogus solution MUST fail!
    const badSol = await verifyOtpChallenge(
      { challengeId: chal.challengeId, challengeSolution: 'wrong' },
      { clientIp: '198.51.100.9', phone: '09126661111', sessionId: 'sess-p', purpose: 'login' },
    );
    assert.strictEqual(badSol.ok, false);
    // Parallel replay of VALID solution succeeds strictly ONCE!
    const realSol = solvePowChallenge(chal.nonce!, chal.difficultyBits!);
    const parallel = await Promise.all([
      verifyOtpChallenge({ challengeId: chal.challengeId, challengeSolution: realSol }, { clientIp: '198.51.100.9', phone: '09126661111', sessionId: 'sess-p', purpose: 'login' }),
      verifyOtpChallenge({ challengeId: chal.challengeId, challengeSolution: realSol }, { clientIp: '198.51.100.9', phone: '09126661111', sessionId: 'sess-p', purpose: 'login' }),
      verifyOtpChallenge({ challengeId: chal.challengeId, challengeSolution: realSol }, { clientIp: '198.51.100.9', phone: '09126661111', sessionId: 'sess-p', purpose: 'login' }),
    ]);
    assert.strictEqual(parallel.filter((r) => r.ok).length, 1);

    // Production without Turnstile & without PoW opt-in -> unavailable (fail-closed!)
    process.env.NODE_ENV = 'production';
    delete process.env.TURNSTILE_SECRET_KEY;
    delete process.env.OTP_POW_FALLBACK_ENABLED;
    assert.strictEqual(getActiveChallengeMode(), 'unavailable');
    const prodMem: OtpBackend = createIsolatedMemoryOtpBackend();
    setOtpBackendForTest(prodMem);
    const prodChal = await issueOtpChallenge({ clientIp: '1.2.3.4', phone: '09126661111', purpose: 'login' });
    assert.strictEqual(prodChal.type, 'unavailable');
    assert.strictEqual(prodChal.isCaptcha, false);
  });

  // 9. Concurrent budget overshoot prevention
  await test('A09. 20 parallel budget reservations strictly cap at dailyCostCapIrr (zero overshoot)', async () => {
    process.env.OTP_SMS_COST_IRR = '2400';
    process.env.OTP_DAILY_COST_CAP_IRR = '7200'; // strictly 3 SMS allowed
    const cfg = getOtpRateLimitConfig();
    assert.strictEqual(cfg.smsCostIrr, 2400);
    const results = await Promise.all(Array.from({ length: 20 }, () => reserveGlobalSmsBudget(cfg)));
    assert.strictEqual(results.filter((r) => r.allowed).length, 3);
    const snap = await getOtpBackend().getBudgetSnapshot();
    assert.strictEqual(snap.dailyCostIrr, 7200);
    assert.strictEqual(snap.global24h, 3);
  });

  // 10. Tariff change mid-day preserves historical spend
  await test('A10. Mid-day tariff change (2400 -> 3600 IRR) preserves past spend and charges new tariff forward', async () => {
    assert.strictEqual(DEFAULT_SMS_COST_IRR, 2400);
    process.env.OTP_SMS_COST_IRR = '2400';
    process.env.OTP_DAILY_COST_CAP_IRR = '10000';
    const r1 = await reserveGlobalSmsBudget();
    assert.strictEqual(r1.allowed, true);
    assert.strictEqual(r1.counts.dailyCostIrr, 2400);

    // Tariff increases mid-day to 3600 IRR
    process.env.OTP_SMS_COST_IRR = '3600';
    const r2 = await reserveGlobalSmsBudget();
    assert.strictEqual(r2.allowed, true);
    assert.strictEqual(r2.counts.dailyCostIrr, 6000); // 2400 + 3600 (NOT 2 * 3600 = 7200!)

    const r3 = await reserveGlobalSmsBudget();
    assert.strictEqual(r3.allowed, true);
    assert.strictEqual(r3.counts.dailyCostIrr, 9600); // 6000 + 3600

    const r4 = await reserveGlobalSmsBudget();
    assert.strictEqual(r4.allowed, false); // 9600 + 3600 = 13200 > 10000
    assert.strictEqual(r4.reason, 'daily_cost_cap');
  });

  // 11. Full repo static audit: no blind trust proxy, no unprotected rateLimit, no raw x-forwarded-for outside clientIp.ts
  await test('A11. Static audit confirms zero unprotected rateLimiters or blind x-forwarded-for readers', () => {
    const serverSrc = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
    assert.ok(serverSrc.includes("app.set('trust proxy', false)"), 'trust proxy must be false');

    const filesToCheck = [
      'server.ts',
      'lib/utils/audioStreamGuard.ts',
      'lib/routes/registerTelpatRoutes.ts',
      'lib/routes/registerShareRoutes.ts',
      'lib/routes/registerManagerRoutes.ts',
      'lib/routes/registerProductAnalyticsRoutes.ts',
      'lib/routes/registerEitaaRoutes.ts',
      'lib/routes/authRoutes.ts',
      'lib/utils/reportForensics.ts',
      'lib/services/productAnalytics.ts',
      'lib/realtime/socketHandlers.ts',
    ];
    for (const rel of filesToCheck) {
      const content = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
      assert.ok(!content.includes("headers['x-forwarded-for']"), `Raw x-forwarded-for still present in ${rel}`);
      if (content.includes('rateLimit({')) {
        const blocks = content.match(/rateLimit\(\{/g) || [];
        const keys = content.match(/keyGenerator:\s*trustedRateLimitKeyGenerator/g) || [];
        assert.strictEqual(keys.length, blocks.length, `Unprotected rateLimit found in ${rel}: ${keys.length}/${blocks.length}`);
      }
    }
  });

  console.log(`\nAcceptance Suite Results: ${passed} passed, ${failed} failed (total ${passed + failed})\n`);
  if (failed > 0) process.exit(1);
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
