/**
 * Comprehensive isolated regression & security audit test suite for Khime.
 * Spawns server.ts against a temporary working directory (/tmp/khime-audit-*)
 * with MONGO_URI="" and TELPAT_STORE=memory — never touches dev/production data.
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { issueAccessToken } from '../lib/utils/accessToken';
import { MontiboxDataStore } from '../lib/persistence/montiboxDataStore';
import { sanitizeHighlightHtml } from '../src/shared/highlightHtml';

const ENV_OWNER_USER = 'audit_owner';
const ENV_OWNER_PASS = 'AuditOwner!2027';
const STUDIO_MOD_USER = 'audit_studio_mod';
const STUDIO_MOD_PASS = 'StudioMod!2027';
const NO_STUDIO_USER = 'audit_no_studio';
const NO_STUDIO_PASS = 'NoStudio!2027';

const CSRF_HEADERS: Record<string, string> = {
  'X-Khime-Client': 'web',
  'X-Requested-With': 'XMLHttpRequest',
};

type TestResult = { name: string; ok: boolean; detail?: string };
const results: TestResult[] = [];

async function runTest(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ name, ok: false, detail: msg });
    console.error(`FAIL  ${name}: ${msg}`);
  }
}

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

async function waitForServer(baseUrl: string, timeoutMs = 40000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/public/config`);
      if (res.ok) return;
    } catch {
      /* waiting */
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new Error('Timed out waiting for isolated audit server');
}

function getSetCookies(res: Response): string[] {
  const h = res.headers as unknown as { getSetCookie?: () => string[] };
  if (typeof h.getSetCookie === 'function') return h.getSetCookie();
  const single = res.headers.get('set-cookie');
  return single ? [single] : [];
}

async function main() {
  const port = await pickFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-audit-'));
  const usersDir = path.join(tmpDir, 'users');
  const storageDir = path.join(tmpDir, 'storage');
  fs.mkdirSync(usersDir, { recursive: true });
  fs.mkdirSync(storageDir, { recursive: true });
  fs.mkdirSync(path.join(storageDir, 'Artists', 'TestArtist'), { recursive: true });

  // Seed two independent regular users and Bearer tokens directly into the isolated temp store
  const prevCwd = process.cwd();
  process.env.MONGO_URI = '';
  const store = new MontiboxDataStore(tmpDir);
  await store.init();

  const makeUser = async (username: string, displayName: string) => {
    await store.saveUserRow({
      id: username,
      username,
      profile: {
        username,
        displayName,
        publicProfileEnabled: false,
        role: 'user',
        createdAt: Date.now(),
      },
      playlists: [],
      favorites: [],
      favoritePlaylists: [],
      listeningHistory: [],
      listeningStats: { daily: {} },
      profileFiles: {},
    });
    const issued = await issueAccessToken(store, username);
    return issued.token;
  };

  const tokenA = await makeUser('user_alpha', 'کاربر آلفا');
  const tokenB = await makeUser('user_beta', 'کاربر بتا');

  const serverPath = path.join(prevCwd, 'server.ts');
  const child: ChildProcess = spawn('npx', ['tsx', serverPath], {
    cwd: tmpDir,
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'development',
      MONGO_URI: '',
      TELPAT_STORE: 'memory',
      SESSION_SECRET: 'audit-regression-session-secret-0123456789abcdef',
      ADMIN_USERNAME: ENV_OWNER_USER,
      ADMIN_PASSWORD: ENV_OWNER_PASS,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderrBuf = '';
  child.stderr?.on('data', (chunk) => {
    stderrBuf += String(chunk);
  });

  try {
    await waitForServer(baseUrl);

    // 1. Default hardcoded password must be rejected
    await runTest('default hardcoded admin password is rejected (401)', async () => {
      const res = await fetch(`${baseUrl}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...CSRF_HEADERS },
        body: JSON.stringify({ username: 'admin', password: 'kheime2026' }),
      });
      assert.equal(res.status, 401);
    });

    // 2. Admin login over HTTPS proxy preserves SameSite=None; Secure; Partitioned & issues adminToken
    let ownerToken = '';
    await runTest('admin login over HTTPS proxy sets cross-site iframe cookie & issues adminToken', async () => {
      const res = await fetch(`${baseUrl}/api/admin/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-Proto': 'https',
          ...CSRF_HEADERS,
        },
        body: JSON.stringify({ username: ENV_OWNER_USER, password: ENV_OWNER_PASS }),
      });
      assert.equal(res.status, 200, `Expected 200, got ${res.status}`);
      const cookies = getSetCookies(res).join('; ').toLowerCase();
      assert.ok(cookies.includes('secure'), `Expected Secure cookie, got: ${cookies}`);
      assert.ok(cookies.includes('samesite=none'), `Expected SameSite=None cookie, got: ${cookies}`);
      assert.ok(cookies.includes('partitioned'), `Expected Partitioned cookie, got: ${cookies}`);
      const body = (await res.json()) as { success?: boolean; adminToken?: string };
      assert.equal(body.success, true);
      assert.ok(body.adminToken && body.adminToken.startsWith('khm_adm_'));
      ownerToken = body.adminToken!;
    });

    // 3. Token-only admin requests (NO cookies) inside & outside /api/admin
    const adminHeaders = () => ({
      'Content-Type': 'application/json',
      'X-Admin-Token': ownerToken,
      ...CSRF_HEADERS,
    });

    await runTest('token-only PUT /api/admin/suggestions-config succeeds', async () => {
      const res = await fetch(`${baseUrl}/api/admin/suggestions-config`, {
        method: 'PUT',
        headers: adminHeaders(),
        body: JSON.stringify({}),
      });
      assert.notEqual(res.status, 401);
      assert.notEqual(res.status, 403);
      assert.ok(res.status < 500, `Unexpected ${res.status}`);
    });

    await runTest('token-only POST /api/admin/catalog/folder succeeds', async () => {
      const res = await fetch(`${baseUrl}/api/admin/catalog/folder`, {
        method: 'POST',
        headers: adminHeaders(),
        body: JSON.stringify({ name: 'AuditFolder', targetType: 'playlist' }),
      });
      assert.notEqual(res.status, 401);
      assert.notEqual(res.status, 403);
      assert.ok(res.status < 500, `Unexpected ${res.status}`);
    });

    await runTest('token-only GET /api/admin/telpat/settings succeeds', async () => {
      const res = await fetch(`${baseUrl}/api/admin/telpat/settings`, {
        headers: adminHeaders(),
      });
      assert.equal(res.status, 200);
    });

    await runTest('token-only POST /api/admin/monitoring/disk-rescan does not 403', async () => {
      const res = await fetch(`${baseUrl}/api/admin/monitoring/disk-rescan`, {
        method: 'POST',
        headers: adminHeaders(),
      });
      assert.notEqual(res.status, 401);
      assert.notEqual(res.status, 403);
    });

    await runTest('token-only PUT /api/lyrics (outside /api/admin) succeeds without 403/500', async () => {
      const res = await fetch(`${baseUrl}/api/lyrics`, {
        method: 'PUT',
        headers: adminHeaders(),
        body: JSON.stringify({
          path: 'Artists/TestArtist/sample.mp3',
          text: 'سلام بر حسین',
          source: 'manual',
        }),
      });
      assert.equal(res.status, 200, `Expected 200, got ${res.status}`);
    });

    await runTest('method-override POST + X-HTTP-Method-Override: PUT on /api/lyrics succeeds', async () => {
      const res = await fetch(`${baseUrl}/api/lyrics`, {
        method: 'POST',
        headers: { ...adminHeaders(), 'X-HTTP-Method-Override': 'PUT' },
        body: JSON.stringify({
          path: 'Artists/TestArtist/sample.mp3',
          text: 'لبیک یا حسین',
          source: 'manual',
        }),
      });
      assert.equal(res.status, 200, `Expected 200, got ${res.status}`);
    });

    // 4. CSRF protections remain strictly active
    await runTest('CSRF denies forged Origin on /api/admin and /api/lyrics', async () => {
      const r1 = await fetch(`${baseUrl}/api/admin/suggestions-config`, {
        method: 'PUT',
        headers: { ...adminHeaders(), Origin: 'https://evil.example' },
        body: JSON.stringify({}),
      });
      assert.equal(r1.status, 403);
      assert.equal(((await r1.json()) as { error?: string }).error, 'csrf_origin_denied');

      const r2 = await fetch(`${baseUrl}/api/lyrics`, {
        method: 'PUT',
        headers: { ...adminHeaders(), Origin: 'https://evil.example' },
        body: JSON.stringify({ path: 'Artists/TestArtist/sample.mp3', text: 'x' }),
      });
      assert.equal(r2.status, 403);
      assert.equal(((await r2.json()) as { error?: string }).error, 'csrf_origin_denied');
    });

    await runTest('CSRF denies Sec-Fetch-Site: cross-site and missing custom header', async () => {
      const r1 = await fetch(`${baseUrl}/api/admin/suggestions-config`, {
        method: 'PUT',
        headers: { ...adminHeaders(), 'Sec-Fetch-Site': 'cross-site' },
        body: JSON.stringify({}),
      });
      assert.equal(r1.status, 403);
      assert.equal(((await r1.json()) as { error?: string }).error, 'csrf_cross_site_denied');

      const r2 = await fetch(`${baseUrl}/api/admin/suggestions-config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Token': ownerToken },
        body: JSON.stringify({}),
      });
      assert.equal(r2.status, 403);
      assert.equal(((await r2.json()) as { error?: string }).error, 'csrf_header_required');
    });

    // 5. Limited admin live permissions over X-Admin-Token
    await runTest('limited admin with panel.lyrics=true accesses AI studio via X-Admin-Token', async () => {
      const createRes = await fetch(`${baseUrl}/api/admin/admins`, {
        method: 'POST',
        headers: adminHeaders(),
        body: JSON.stringify({
          username: STUDIO_MOD_USER,
          password: STUDIO_MOD_PASS,
          role: 'limited',
          permissions: { panel: { lyrics: true, ai: false } },
        }),
      });
      assert.ok(createRes.ok, `Create subadmin failed: ${createRes.status}`);

      const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...CSRF_HEADERS },
        body: JSON.stringify({ username: STUDIO_MOD_USER, password: STUDIO_MOD_PASS }),
      });
      assert.equal(loginRes.status, 200);
      const { adminToken } = (await loginRes.json()) as { adminToken: string };
      assert.ok(adminToken);

      const dashRes = await fetch(`${baseUrl}/api/admin/lyrics-studio/dashboard`, {
        headers: { 'X-Admin-Token': adminToken, ...CSRF_HEADERS },
      });
      assert.equal(dashRes.status, 200, `Expected 200, got ${dashRes.status}`);
    });

    await runTest('limited admin without studio permissions is denied (403) via X-Admin-Token', async () => {
      const createRes = await fetch(`${baseUrl}/api/admin/admins`, {
        method: 'POST',
        headers: adminHeaders(),
        body: JSON.stringify({
          username: NO_STUDIO_USER,
          password: NO_STUDIO_PASS,
          role: 'limited',
          permissions: { panel: { lyrics: false, ai: false } },
        }),
      });
      assert.ok(createRes.ok, `Create subadmin2 failed: ${createRes.status}`);

      const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...CSRF_HEADERS },
        body: JSON.stringify({ username: NO_STUDIO_USER, password: NO_STUDIO_PASS }),
      });
      assert.equal(loginRes.status, 200);
      const { adminToken } = (await loginRes.json()) as { adminToken: string };

      const dashRes = await fetch(`${baseUrl}/api/admin/lyrics-studio/dashboard`, {
        headers: { 'X-Admin-Token': adminToken, ...CSRF_HEADERS },
      });
      assert.equal(dashRes.status, 403);
    });

    // 6. Regular users: Bearer-only auth, playlists CRUD, validation, IDOR isolation
    const userHeaders = (tok: string) => ({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${tok}`,
      ...CSRF_HEADERS,
    });

    await runTest('unauthenticated and invalid Bearer requests to playlists return 401', async () => {
      const r1 = await fetch(`${baseUrl}/api/user/playlists`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...CSRF_HEADERS },
        body: JSON.stringify({ name: 'NoAuth' }),
      });
      assert.equal(r1.status, 401);

      const r2 = await fetch(`${baseUrl}/api/user/playlists`, {
        method: 'POST',
        headers: userHeaders('invalid_fake_token'),
        body: JSON.stringify({ name: 'BadToken' }),
      });
      assert.equal(r2.status, 401);
    });

    await runTest('playlist input validation rejects empty, whitespace, oversized name, and bad track path', async () => {
      const empty = await fetch(`${baseUrl}/api/user/playlists`, {
        method: 'POST',
        headers: userHeaders(tokenA),
        body: JSON.stringify({ name: '   ' }),
      });
      assert.equal(empty.status, 400);

      const longName = await fetch(`${baseUrl}/api/user/playlists`, {
        method: 'POST',
        headers: userHeaders(tokenA),
        body: JSON.stringify({ name: 'x'.repeat(125) }),
      });
      assert.equal(longName.status, 400);
    });

    let plAId = '';
    await runTest('rapid parallel playlist creation produces distinct non-colliding IDs', async () => {
      const [r1, r2] = await Promise.all([
        fetch(`${baseUrl}/api/user/playlists`, {
          method: 'POST',
          headers: userHeaders(tokenA),
          body: JSON.stringify({ name: 'پلی‌لیست اول', isPublic: false }),
        }),
        fetch(`${baseUrl}/api/user/playlists`, {
          method: 'POST',
          headers: userHeaders(tokenA),
          body: JSON.stringify({ name: 'پلی‌لیست دوم', isPublic: false }),
        }),
      ]);
      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
      const b1 = (await r1.json()) as { playlist: { id: string } };
      const b2 = (await r2.json()) as { playlist: { id: string } };
      assert.ok(b1.playlist.id && b2.playlist.id);
      assert.notEqual(b1.playlist.id, b2.playlist.id);
      plAId = b1.playlist.id;
    });

    await runTest('User A adds valid track, invalid/traversal track rejected, User B cannot mutate (IDOR)', async () => {
      const badTrack = await fetch(`${baseUrl}/api/user/playlists/${encodeURIComponent(plAId)}/add`, {
        method: 'POST',
        headers: userHeaders(tokenA),
        body: JSON.stringify({ track: { path: '../../etc/passwd', title: 'Bad' } }),
      });
      assert.equal(badTrack.status, 400);

      const missingTrack = await fetch(`${baseUrl}/api/user/playlists/${encodeURIComponent(plAId)}/add`, {
        method: 'POST',
        headers: userHeaders(tokenA),
        body: JSON.stringify({}),
      });
      assert.equal(missingTrack.status, 400);

      const addOk = await fetch(`${baseUrl}/api/user/playlists/${encodeURIComponent(plAId)}/add`, {
        method: 'POST',
        headers: userHeaders(tokenA),
        body: JSON.stringify({
          track: { path: 'Artists/TestArtist/sample.mp3', title: 'Sample Track', artist: 'TestArtist' },
        }),
      });
      assert.equal(addOk.status, 200);

      // IDOR: User B tries to mutate User A's playlist
      const idorAdd = await fetch(`${baseUrl}/api/user/playlists/${encodeURIComponent(plAId)}/add`, {
        method: 'POST',
        headers: userHeaders(tokenB),
        body: JSON.stringify({ track: { path: 'Artists/TestArtist/hack.mp3', title: 'Hack' } }),
      });
      assert.equal(idorAdd.status, 404);

      const idorVis = await fetch(`${baseUrl}/api/user/playlists/${encodeURIComponent(plAId)}/visibility`, {
        method: 'POST',
        headers: userHeaders(tokenB),
        body: JSON.stringify({ isPublic: true }),
      });
      assert.equal(idorVis.status, 404);

      // IDOR privacy: User B cannot read User A's private playlist, User A (Bearer-only!) can
      const bRead = await fetch(`${baseUrl}/api/users/user_alpha/playlists/${encodeURIComponent(plAId)}`, {
        headers: userHeaders(tokenB),
      });
      assert.equal(bRead.status, 404);

      const aRead = await fetch(`${baseUrl}/api/users/user_alpha/playlists/${encodeURIComponent(plAId)}`, {
        headers: userHeaders(tokenA),
      });
      assert.equal(aRead.status, 200);

      // User A removes track cleanly
      const remOk = await fetch(`${baseUrl}/api/user/playlists/${encodeURIComponent(plAId)}/remove`, {
        method: 'POST',
        headers: userHeaders(tokenA),
        body: JSON.stringify({ trackPath: 'Artists/TestArtist/sample.mp3' }),
      });
      assert.equal(remOk.status, 200);
    });

    await runTest('Bearer-only favorites, preferences, and feedback work cleanly without 500 crashes', async () => {
      const badFav = await fetch(`${baseUrl}/api/user/favorites/toggle`, {
        method: 'POST',
        headers: userHeaders(tokenA),
        body: JSON.stringify({}),
      });
      assert.equal(badFav.status, 400);

      const okFav = await fetch(`${baseUrl}/api/user/favorites/toggle`, {
        method: 'POST',
        headers: userHeaders(tokenA),
        body: JSON.stringify({ track: { path: 'Artists/TestArtist/sample.mp3', title: 'Sample' } }),
      });
      assert.equal(okFav.status, 200);

      const pref = await fetch(`${baseUrl}/api/user/preferences`, {
        method: 'PUT',
        headers: userHeaders(tokenA),
        body: JSON.stringify({ theme: 'dark', genres: ['مداحی'] }),
      });
      assert.equal(pref.status, 200);

      const fb = await fetch(`${baseUrl}/api/feedback`, {
        method: 'POST',
        headers: userHeaders(tokenA),
        body: JSON.stringify({ message: 'تست بازخورد', reasonCode: 'tech_bug' }),
      });
      assert.equal(fb.status, 200);
    });

    // 7. Logout revokes adminToken everywhere (both inside and outside /api/admin)
    await runTest('logout revokes adminToken for both /api/admin and /api/lyrics', async () => {
      const outRes = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: adminHeaders(),
      });
      assert.equal(outRes.status, 200);

      const afterAdmin = await fetch(`${baseUrl}/api/admin/suggestions-config`, {
        method: 'PUT',
        headers: adminHeaders(),
        body: JSON.stringify({}),
      });
      assert.equal(afterAdmin.status, 403);

      const afterLyrics = await fetch(`${baseUrl}/api/lyrics`, {
        method: 'PUT',
        headers: adminHeaders(),
        body: JSON.stringify({ path: 'Artists/TestArtist/sample.mp3', text: 'after logout' }),
      });
      assert.equal(afterLyrics.status, 403);
    });

    // 8. Highlight HTML sanitizer blocks XSS payloads
    await runTest('sanitizeHighlightHtml blocks script/img XSS and preserves only bare mark/em', () => {
      const dirty = '<mark>حسین</mark><script>alert(1)</script><img src=x onerror="alert(2)">';
      const clean = sanitizeHighlightHtml(dirty);
      assert.equal(clean, '<mark>حسین</mark>&lt;script&gt;alert(1)&lt;/script&gt;&lt;img src=x onerror=&quot;alert(2)&quot;&gt;');
      const attrMark = sanitizeHighlightHtml('<mark onclick="evil()">hi</mark>');
      assert.equal(attrMark, '<mark>hi</mark>');
    });
  } finally {
    try {
      child.kill('SIGKILL');
    } catch {
      /* already exited */
    }
    await new Promise((r) => setTimeout(r, 200));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nAudit Regression Summary: ${passed}/${results.length} passed, ${failed} failed`);
  if (failed > 0) {
    if (stderrBuf) console.error('Server stderr tail:\n', stderrBuf.slice(-1500));
    process.exit(1);
  }
  process.exit(0);
}

void main();
