/**
 * Isolated security regression suite for Khime Admin remediation.
 * Spawns server.ts against a temporary working directory (/tmp/khime-sec-*)
 * with MONGO_URI="" and TELPAT_STORE=memory — never touches dev/production data.
 */

import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { getProjectRoot, readMongoUriFromEnv } from '../lib/services/mongoBackup';
import { isBcryptHash, verifyFmPassword } from '../lib/utils/fmPassword';

let TEST_PORT = 13199;
let BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

async function pickFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      srv.close(() => (port ? resolve(port) : reject(new Error('No free port'))));
    });
  });
}
const ENV_OWNER_USER = 'env_owner_sec';
const ENV_OWNER_PASS = 'EnvOwnerSec!2026';
const LEGACY_FM_PASS = 'LegacyPlainFm88';
const NEW_FM_PASS = 'NewStrongFm!2026';

type TestResult = { name: string; ok: boolean; detail?: string };
const results: TestResult[] = [];

async function runTest(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    results.push({ name, ok: false, detail });
    console.error(`FAIL  ${name}: ${detail}`);
  }
}

function extractSidCookie(res: Response): string | null {
  const getSetCookie = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  const cookies = typeof getSetCookie === 'function'
    ? getSetCookie.call(res.headers)
    : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')!] : []);
  for (const raw of cookies) {
    const m = /^connect\.sid=([^;]+)/.exec(raw.trim());
    if (m) return `connect.sid=${m[1]}`;
  }
  return null;
}

function cookieSidValue(cookie: string | null): string {
  if (!cookie) return '';
  return cookie.replace(/^connect\.sid=/, '');
}

async function waitForServer(url: string, timeoutMs = 30_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/public/config`);
      if (res.ok) return;
    } catch {
      /* waiting */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server did not become ready within ${timeoutMs}ms`);
}

async function adminLogin(
  username: string,
  password: string,
  priorCookie?: string | null,
): Promise<{ status: number; cookie: string | null; body: any }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Khime-Client': 'web',
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (priorCookie) headers.Cookie = priorCookie;
  const res = await fetch(`${BASE_URL}/api/admin/login`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ username, password }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, cookie: extractSidCookie(res) || priorCookie || null, body };
}

async function reqWithHeaders(
  method: string,
  urlPath: string,
  opts: { cookie?: string | null; headers?: Record<string, string>; body?: any; rawBody?: BodyInit } = {},
): Promise<Response> {
  const headers: Record<string, string> = { ...(opts.headers || {}) };
  if (opts.cookie) headers.Cookie = opts.cookie;
  let body: BodyInit | undefined = opts.rawBody;
  if (opts.body !== undefined) {
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
    body = JSON.stringify(opts.body);
  }
  return fetch(`${BASE_URL}${urlPath}`, { method, headers, body });
}

const csrfHeaders = {
  'X-Khime-Client': 'web',
  'X-Requested-With': 'XMLHttpRequest',
};

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-sec-'));
  const usersDir = path.join(tmpDir, 'users');
  const storageDir = path.join(tmpDir, 'storage');
  fs.mkdirSync(usersDir, { recursive: true });
  fs.mkdirSync(storageDir, { recursive: true });

  // Pre-seed legacy plaintext FM password in isolated temp config.json
  fs.writeFileSync(
    path.join(usersDir, 'config.json'),
    JSON.stringify(
      {
        fmPassword: LEGACY_FM_PASS,
        referralCodes: ['Monty'],
        expiredReferralCodes: [],
        publicTelpatDiscoveryEnabled: true,
        telpatMaxOpenRooms: 10,
      },
      null,
      2,
    ),
  );

  // Unit tests before spawning server
  await runTest('mongoBackup projectRoot resolves to repo root (not lib/)', () => {
    const root = getProjectRoot();
    assert.ok(!root.endsWith(`${path.sep}lib`), `projectRoot should not end in /lib, got: ${root}`);
    assert.ok(fs.existsSync(path.join(root, 'package.json')), `package.json not found at ${root}`);
    const tempEnv = path.join(tmpDir, '.env.test');
    fs.writeFileSync(tempEnv, 'MONGO_URI="mongodb://127.0.0.1:27017/test_isolated"\n');
    assert.equal(readMongoUriFromEnv(tempEnv), 'mongodb://127.0.0.1:27017/test_isolated');
  });

  await runTest('verifyFmPassword supports bcrypt and flags legacy plaintext for migration', async () => {
    const plainRes = await verifyFmPassword('MyLegacyPass', 'MyLegacyPass');
    assert.deepEqual(plainRes, { ok: true, needsMigration: true });
    const badPlain = await verifyFmPassword('WrongPass', 'MyLegacyPass');
    assert.deepEqual(badPlain, { ok: false, needsMigration: false });
    const hash = await bcrypt.hash('HashedPass123', 10);
    assert.equal(isBcryptHash(hash), true);
    assert.deepEqual(await verifyFmPassword('HashedPass123', hash), { ok: true, needsMigration: false });
    assert.deepEqual(await verifyFmPassword('WrongPass', hash), { ok: false, needsMigration: false });
  });

  let proc: ChildProcess | null = null;
  let serverLogs = '';
  try {
    TEST_PORT = await pickFreePort();
    BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
    proc = spawn('npx', ['tsx', path.join(process.cwd(), 'server.ts')], {
      cwd: tmpDir,
      env: {
        ...process.env,
        NODE_ENV: 'development',
        PORT: String(TEST_PORT),
        MONGO_URI: '',
        REDIS_URL: '',
        TELPAT_STORE: 'memory',
        MONTIBOX_SKIP_MUSIC_INDEX: '1',
        QUEUE_ENABLED: '0',
        SESSION_SECRET: 'isolated-test-session-secret-only',
        ADMIN_USERNAME: ENV_OWNER_USER,
        ADMIN_PASSWORD: ENV_OWNER_PASS,
        DELETE_PASSWORD: LEGACY_FM_PASS,
        MONTIBOX_ALLOWED_HOSTS: '127.0.0.1,localhost',
        API_RATE_LIMIT: '5000',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
    proc.stdout?.on('data', (d) => {
      serverLogs += d.toString();
    });
    proc.stderr?.on('data', (d) => {
      serverLogs += d.toString();
    });

    await waitForServer(BASE_URL);

    // 1. Legacy plaintext FM password auto-migration on boot
    await runTest('Legacy plaintext fmPassword is auto-migrated to bcrypt on startup', async () => {
      const cfgOnDisk = JSON.parse(fs.readFileSync(path.join(usersDir, 'config.json'), 'utf8'));
      assert.equal(isBcryptHash(cfgOnDisk.fmPassword), true, 'Expected bcrypt hash on disk');
      assert.ok(!JSON.stringify(cfgOnDisk).includes(LEGACY_FM_PASS), 'Plaintext FM password leaked on disk');
      assert.equal(await bcrypt.compare(LEGACY_FM_PASS, cfgOnDisk.fmPassword), true);
    });

    await runTest('File Manager unlock accepts migrated legacy password and rejects wrong password', async () => {
      const bad = await reqWithHeaders('POST', '/api/file-manager/unlock', {
        body: { password: 'WrongPassword123' },
      });
      assert.equal(bad.status, 401);
      const ok = await reqWithHeaders('POST', '/api/file-manager/unlock', {
        body: { password: LEGACY_FM_PASS },
      });
      assert.equal(ok.status, 200);
      assert.equal((await ok.json()).ok, true);
    });

    // 2. CSRF checks before login (login CSRF defense)
    await runTest('CSRF rejects /api/admin/login without Origin, Referer, or custom header', async () => {
      const res = await reqWithHeaders('POST', '/api/admin/login', {
        body: { username: ENV_OWNER_USER, password: ENV_OWNER_PASS },
      });
      assert.equal(res.status, 403);
      assert.equal((await res.json()).error, 'csrf_header_required');
    });

    await runTest('CSRF rejects forged Origin, null Origin, evil Referer, and cross-site Sec-Fetch-Site', async () => {
      const forged = await reqWithHeaders('POST', '/api/admin/login', {
        headers: { Origin: 'https://evil.example', ...csrfHeaders },
        body: { username: ENV_OWNER_USER, password: ENV_OWNER_PASS },
      });
      assert.equal(forged.status, 403);
      assert.equal((await forged.json()).error, 'csrf_origin_denied');

      const forgedFwd = await reqWithHeaders('POST', '/api/admin/login', {
        headers: { Origin: 'https://evil.example', 'X-Forwarded-Host': 'evil.example', ...csrfHeaders },
        body: { username: ENV_OWNER_USER, password: ENV_OWNER_PASS },
      });
      assert.equal(forgedFwd.status, 403);

      const nullOrigin = await reqWithHeaders('POST', '/api/admin/login', {
        headers: { Origin: 'null', ...csrfHeaders },
        body: { username: ENV_OWNER_USER, password: ENV_OWNER_PASS },
      });
      assert.equal(nullOrigin.status, 403);

      const badRef = await reqWithHeaders('POST', '/api/admin/login', {
        headers: { Referer: 'https://evil.example/phish', ...csrfHeaders },
        body: { username: ENV_OWNER_USER, password: ENV_OWNER_PASS },
      });
      assert.equal(badRef.status, 403);
      assert.equal((await badRef.json()).error, 'csrf_referer_denied');

      const crossSite = await reqWithHeaders('POST', '/api/admin/login', {
        headers: { Origin: BASE_URL, 'Sec-Fetch-Site': 'cross-site', ...csrfHeaders },
        body: { username: ENV_OWNER_USER, password: ENV_OWNER_PASS },
      });
      assert.equal(crossSite.status, 403);
      assert.equal((await crossSite.json()).error, 'csrf_cross_site_denied');
    });

    // 3. Env Owner login + session regeneration + profile check
    const ownerLogin1 = await adminLogin(ENV_OWNER_USER, ENV_OWNER_PASS);
    assert.equal(ownerLogin1.status, 200, `Env owner login failed: ${JSON.stringify(ownerLogin1.body)}`);
    assert.ok(ownerLogin1.cookie, 'Expected session cookie from env owner login');

    let ownerCookie = ownerLogin1.cookie!;

    await runTest('Session ID regenerates on admin login (prevents session fixation)', async () => {
      const login2 = await adminLogin(ENV_OWNER_USER, ENV_OWNER_PASS, ownerCookie);
      assert.equal(login2.status, 200);
      assert.ok(login2.cookie, 'Expected new session cookie');
      assert.notEqual(
        cookieSidValue(login2.cookie),
        cookieSidValue(ownerCookie),
        'Session ID must change on successful login',
      );
      ownerCookie = login2.cookie!;
    });

    await runTest('CSRF allows valid same-Origin and custom X-Requested-With headers', async () => {
      const byOrigin = await reqWithHeaders('POST', '/api/admin/telpat-capacity', {
        cookie: ownerCookie,
        headers: { Origin: BASE_URL },
        body: { maxRooms: 20 },
      });
      assert.equal(byOrigin.status, 200);

      const byHeader = await reqWithHeaders('POST', '/api/admin/telpat-capacity', {
        cookie: ownerCookie,
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        body: { maxRooms: 22 },
      });
      assert.equal(byHeader.status, 200);
    });

    await runTest('CSRF blocks authenticated mutating admin routes without Origin/Referer/custom header or with forged Origin', async () => {
      const routes = [
        { method: 'POST', path: '/api/admin/telpat-capacity', body: { maxRooms: 99 } },
        { method: 'POST', path: '/api/admin/telpat-discovery', body: { enabled: false } },
        { method: 'POST', path: '/api/admin/update-fm-password', body: { newPassword: 'ShouldNotChange1' } },
        { method: 'POST', path: '/api/admin/referral-codes', body: { referralCodes: ['Bad'] } },
        { method: 'POST', path: '/api/admin/trust-page', body: { title: 'Bad', sections: [{ title: 't', body: 'b' }] } },
        { method: 'POST', path: '/api/admin/database/import', body: { json: '{}' } },
      ];
      for (const r of routes) {
        const noHdr = await reqWithHeaders(r.method, r.path, { cookie: ownerCookie, body: r.body });
        assert.equal(noHdr.status, 403, `Expected 403 without CSRF header on ${r.path}`);
        const evilOrigin = await reqWithHeaders(r.method, r.path, {
          cookie: ownerCookie,
          headers: { Origin: 'https://evil.example', ...csrfHeaders },
          body: r.body,
        });
        assert.equal(evilOrigin.status, 403, `Expected 403 with forged Origin on ${r.path}`);
      }
    });

    await runTest('Env-owner GET /api/admin/security/profile returns 200 without leaking secrets', async () => {
      const res = await reqWithHeaders('GET', '/api/admin/security/profile', { cookie: ownerCookie });
      assert.equal(res.status, 200);
      const raw = await res.text();
      assert.ok(!raw.includes(ENV_OWNER_PASS), 'Response leaked ENV_OWNER_PASS');
      const data = JSON.parse(raw);
      assert.equal(data.username, ENV_OWNER_USER);
      assert.equal(data.role, 'owner');
      assert.equal(data.twoFactorEnabled, false);
      assert.equal(data.source, 'env');
    });

    // 4. FM password update hashes with bcrypt, never exposed in config/export, import preserves/hashes
    await runTest('FM password update stores bcrypt hash, never exposes password/hash in config or DB export', async () => {
      const upd = await reqWithHeaders('POST', '/api/admin/update-fm-password', {
        cookie: ownerCookie,
        headers: csrfHeaders,
        body: { newPassword: NEW_FM_PASS },
      });
      assert.equal(upd.status, 200);

      const cfgOnDisk = JSON.parse(fs.readFileSync(path.join(usersDir, 'config.json'), 'utf8'));
      assert.equal(isBcryptHash(cfgOnDisk.fmPassword), true, 'Updated FM password must be bcrypt hashed');
      assert.ok(!JSON.stringify(cfgOnDisk).includes(NEW_FM_PASS), 'Plaintext FM password written to disk');
      assert.equal(await bcrypt.compare(NEW_FM_PASS, cfgOnDisk.fmPassword), true);

      // Admin config API
      const cfgRes = await reqWithHeaders('GET', '/api/admin/config', { cookie: ownerCookie });
      assert.equal(cfgRes.status, 200);
      const cfgText = await cfgRes.text();
      assert.ok(!cfgText.includes(NEW_FM_PASS));
      assert.ok(!cfgText.includes(cfgOnDisk.fmPassword));
      const cfgJson = JSON.parse(cfgText);
      assert.equal(cfgJson.fmPasswordConfigured, true);
      assert.equal('fmPassword' in cfgJson, false);

      // Unlock with new works, old fails
      const oldTry = await reqWithHeaders('POST', '/api/file-manager/unlock', { body: { password: LEGACY_FM_PASS } });
      assert.equal(oldTry.status, 401);
      const newTry = await reqWithHeaders('POST', '/api/file-manager/unlock', { body: { password: NEW_FM_PASS } });
      assert.equal(newTry.status, 200);

      // Database export redacts secrets
      const exp = await reqWithHeaders('GET', '/api/admin/database/export', { cookie: ownerCookie });
      assert.equal(exp.status, 200);
      const expText = await exp.text();
      assert.ok(!expText.includes(NEW_FM_PASS), 'Export leaked plaintext FM password');
      assert.ok(!expText.includes(cfgOnDisk.fmPassword), 'Export leaked FM bcrypt hash');
      assert.ok(!expText.includes('"fmPassword":'), 'Export must not include fmPassword key');
      const expJson = JSON.parse(expText);
      assert.equal(expJson.appConfig.fmPasswordConfigured, true);
      for (const u of expJson.users || []) {
        assert.equal('password' in (u.profile || {}), false, `Export leaked password for ${u.username}`);
        assert.equal('twoFactorSecret' in (u.profile || {}), false, `Export leaked 2FA secret for ${u.username}`);
      }

      // Import sanitized export preserves existing FM password
      const imp = await reqWithHeaders('POST', '/api/admin/database/import', {
        cookie: ownerCookie,
        headers: csrfHeaders,
        body: { json: expText },
      });
      assert.equal(imp.status, 200);
      const stillOk = await reqWithHeaders('POST', '/api/file-manager/unlock', { body: { password: NEW_FM_PASS } });
      assert.equal(stillOk.status, 200);

      // Import explicit plaintext FM password hashes it with bcrypt
      const impPlain = await reqWithHeaders('POST', '/api/admin/database/import', {
        cookie: ownerCookie,
        headers: csrfHeaders,
        body: { json: JSON.stringify({ appConfig: { fmPassword: 'ImportedPlain!2026' } }) },
      });
      assert.equal(impPlain.status, 200);
      const cfgAfter = JSON.parse(fs.readFileSync(path.join(usersDir, 'config.json'), 'utf8'));
      assert.equal(isBcryptHash(cfgAfter.fmPassword), true, 'Imported plaintext FM password must be hashed');
      assert.ok(!JSON.stringify(cfgAfter).includes('ImportedPlain!2026'));
      assert.equal(await bcrypt.compare('ImportedPlain!2026', cfgAfter.fmPassword), true);
    });

    // 5. Unauthenticated RBAC matrix
    await runTest('Unauthenticated requests receive 403 on all protected admin routes', async () => {
      const checks = [
        ['GET', '/api/admin/database/export'],
        ['POST', '/api/admin/database/import'],
        ['POST', '/api/admin/telpat-capacity'],
        ['POST', '/api/admin/telpat-discovery'],
        ['POST', '/api/admin/backups/run'],
        ['GET', '/api/admin/backups/mongodump-test.archive.gz/download'],
        ['POST', '/api/admin/update-fm-password'],
        ['POST', '/api/admin/referral-codes'],
        ['POST', '/api/admin/trust-page'],
        ['GET', '/api/admin/security/profile'],
      ] as const;
      for (const [m, p] of checks) {
        const res = await reqWithHeaders(m, p, { headers: csrfHeaders, body: m === 'POST' ? {} : undefined });
        assert.equal(res.status, 403, `Expected 403 for unauthenticated ${m} ${p}, got ${res.status}`);
      }
    });

    // 6. Limited Admin RBAC matrix
    const createMod = await reqWithHeaders('POST', '/api/admin/admins', {
      cookie: ownerCookie,
      headers: csrfHeaders,
      body: { username: 'mod_sec_test', password: 'ModSecPassword1', role: 'limited' },
    });
    assert.equal(createMod.status, 200);
    const modLogin = await adminLogin('mod_sec_test', 'ModSecPassword1');
    assert.equal(modLogin.status, 200);
    const modCookie = modLogin.cookie!;

    await runTest('Limited Admin receives 403 on Owner-only endpoints and 200 on allowed endpoints', async () => {
      assert.equal((await reqWithHeaders('GET', '/api/admin/config', { cookie: modCookie })).status, 200);
      const modProf = await reqWithHeaders('GET', '/api/admin/security/profile', { cookie: modCookie });
      assert.equal(modProf.status, 200);
      assert.equal((await modProf.json()).role, 'limited');

      const denied = [
        ['GET', '/api/admin/database/export'],
        ['GET', '/api/admin/database/export?download=1'],
        ['POST', '/api/admin/database/import'],
        ['POST', '/api/admin/telpat-capacity'],
        ['POST', '/api/admin/telpat-discovery'],
        ['POST', '/api/admin/backups/run'],
        ['GET', '/api/admin/backups/mongodump-test.archive.gz/download'],
        ['POST', '/api/admin/update-fm-password'],
        ['POST', '/api/admin/referral-codes'],
        ['POST', '/api/admin/trust-page'],
        ['POST', `/api/admin/users/${ENV_OWNER_USER}/revoke-sessions`],
      ] as const;
      for (const [m, p] of denied) {
        const res = await reqWithHeaders(m, p, {
          cookie: modCookie,
          headers: csrfHeaders,
          body: m === 'POST' ? { maxRooms: 50, enabled: false, json: '{}', newPassword: 'XyzPassword1' } : undefined,
        });
        assert.equal(res.status, 403, `Expected 403 for limited admin on ${m} ${p}, got ${res.status}`);
      }

      const selfSuspend = await reqWithHeaders('POST', '/api/admin/users/mod_sec_test/update', {
        cookie: modCookie,
        headers: csrfHeaders,
        body: { isSuspended: true },
      });
      assert.equal(selfSuspend.status, 403);

      const ownerSuspend = await reqWithHeaders('POST', `/api/admin/users/${ENV_OWNER_USER}/update`, {
        cookie: modCookie,
        headers: csrfHeaders,
        body: { isSuspended: true },
      });
      assert.equal(ownerSuspend.status, 403);
    });

    await runTest('Sessions endpoint guards against path traversal in sid delete', async () => {
      const trav = await reqWithHeaders('DELETE', '/api/admin/security/sessions/..%2Fconfig', {
        cookie: ownerCookie,
        headers: csrfHeaders,
      });
      assert.ok(trav.status === 400 || trav.status === 404, `Expected 400/404, got ${trav.status}`);
    });

    // 7. Immediate revocation on password reset & deletion while Owner session remains valid
    await runTest('Resetting admin password immediately revokes existing session', async () => {
      const c = await reqWithHeaders('POST', '/api/admin/admins', {
        cookie: ownerCookie,
        headers: csrfHeaders,
        body: { username: 'mod_pw_rev', password: 'ModPwRevPass1', role: 'limited' },
      });
      assert.equal(c.status, 200);
      const l = await adminLogin('mod_pw_rev', 'ModPwRevPass1');
      assert.equal(l.status, 200);
      assert.equal((await reqWithHeaders('GET', '/api/admin/config', { cookie: l.cookie })).status, 200);

      const reset = await reqWithHeaders('PUT', '/api/admin/admins/mod_pw_rev/password', {
        cookie: ownerCookie,
        headers: csrfHeaders,
        body: { password: 'ModPwRevPass2' },
      });
      assert.equal(reset.status, 200);

      const after = await reqWithHeaders('GET', '/api/admin/config', { cookie: l.cookie });
      assert.equal(after.status, 403, `Expected 403 after password reset, got ${after.status}`);
    });

    await runTest('Deleting a limited admin immediately revokes their session while Owner session stays valid', async () => {
      assert.equal((await reqWithHeaders('GET', '/api/admin/config', { cookie: modCookie })).status, 200);
      const del = await reqWithHeaders('DELETE', '/api/admin/admins/mod_sec_test', {
        cookie: ownerCookie,
        headers: csrfHeaders,
      });
      assert.equal(del.status, 200);

      const revoked = await reqWithHeaders('GET', '/api/admin/config', { cookie: modCookie });
      assert.equal(revoked.status, 403, `Deleted admin session must be rejected with 403, got ${revoked.status}`);

      // Owner session stays valid
      assert.equal((await reqWithHeaders('GET', '/api/admin/config', { cookie: ownerCookie })).status, 200);
      assert.equal((await reqWithHeaders('GET', '/api/admin/security/profile', { cookie: ownerCookie })).status, 200);
    });

    await runTest('Demoted admin role change in persisted store immediately revokes stale elevated session', async () => {
      const adminDocPath = path.join(usersDir, 'app_docs', 'admin_users.json');
      // Login as a temporary DB admin and verify role mismatch revokes session
      const createTmp = await reqWithHeaders('POST', '/api/admin/admins', {
        cookie: ownerCookie,
        headers: csrfHeaders,
        body: { username: 'mod_role_test', password: 'ModRolePass1', role: 'limited' },
      });
      assert.equal(createTmp.status, 200);
      const l = await adminLogin('mod_role_test', 'ModRolePass1');
      assert.equal(l.status, 200);
      // Locate admin_users.json under usersDir and simulate role change
      const findAdminUsers = (dir: string): string | null => {
        if (!fs.existsSync(dir)) return null;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            const nested = findAdminUsers(full);
            if (nested) return nested;
          } else if (entry.name.includes('admin_users') && entry.name.endsWith('.json')) {
            return full;
          }
        }
        return null;
      };
      const file = fs.existsSync(adminDocPath) ? adminDocPath : findAdminUsers(usersDir);
      assert.ok(file, 'Could not locate persisted admin_users.json in isolated tmpDir');
      const doc = JSON.parse(fs.readFileSync(file!, 'utf8'));
      const list = Array.isArray(doc?.admins) ? doc.admins : doc?.payload?.admins;
      assert.ok(Array.isArray(list), 'Unexpected admin_users.json structure');
      const target = list.find((a: any) => a.username === 'mod_role_test');
      assert.ok(target, 'mod_role_test not found in admin_users.json');
      target.role = 'owner'; // role mismatch vs session ('limited')
      fs.writeFileSync(file!, JSON.stringify(doc, null, 2));

      const afterRoleChange = await reqWithHeaders('GET', '/api/admin/config', { cookie: l.cookie });
      assert.equal(afterRoleChange.status, 403, `Role mismatch must revoke session immediately, got ${afterRoleChange.status}`);
    });

    await runTest('Logout invalidates session immediately', async () => {
      const c = await reqWithHeaders('POST', '/api/admin/admins', {
        cookie: ownerCookie,
        headers: csrfHeaders,
        body: { username: 'mod_logout_test', password: 'ModLogoutPass1', role: 'limited' },
      });
      assert.equal(c.status, 200);
      const l = await adminLogin('mod_logout_test', 'ModLogoutPass1');
      assert.equal(l.status, 200);
      assert.equal((await reqWithHeaders('GET', '/api/admin/config', { cookie: l.cookie })).status, 200);

      const out = await reqWithHeaders('POST', '/api/auth/logout', { cookie: l.cookie, headers: csrfHeaders });
      assert.equal(out.status, 200);

      const after = await reqWithHeaders('GET', '/api/admin/config', { cookie: l.cookie });
      assert.equal(after.status, 403);
    });

    await runTest('Server logs do not contain plaintext FM password or env owner password', () => {
      assert.ok(!serverLogs.includes(LEGACY_FM_PASS), 'Server logs leaked legacy FM password');
      assert.ok(!serverLogs.includes(NEW_FM_PASS), 'Server logs leaked new FM password');
      assert.ok(!serverLogs.includes(ENV_OWNER_PASS), 'Server logs leaked env owner password');
    });
  } finally {
    if (proc && proc.pid) {
      try {
        process.kill(-proc.pid, 'SIGTERM');
      } catch {
        proc.kill('SIGTERM');
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            if (proc?.pid) process.kill(-proc.pid, 'SIGKILL');
          } catch {
            proc?.kill('SIGKILL');
          }
          resolve();
        }, 1500);
        timer.unref();
        proc?.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nSecurity Regression Summary: ${passed}/${results.length} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

void main();
