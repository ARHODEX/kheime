/**
 * Real Playwright/Chromium browser-level E2E authentication & CRUD test.
 * Launches server.ts against an isolated temp directory (/tmp/khime-e2e-*)
 * with MONGO_URI="" and TELPAT_STORE=memory — never touches dev or production.
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { MontiboxDataStore } from '../lib/persistence/montiboxDataStore';

const require = createRequire(import.meta.url);

const OWNER_USER = 'e2e_owner';
const OWNER_PASS = 'E2eOwner!2027';
const USER_A = 'e2e_alice';
const USER_A_PASS = 'E2eAlice!2027';
const USER_B = 'e2e_bob';
const USER_B_PASS = 'E2eBob!2027';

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

async function waitForServer(baseUrl: string, timeoutMs = 45000): Promise<void> {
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
  throw new Error('Timed out waiting for isolated E2E server');
}

function loadPlaywright(): any {
  try {
    return require('playwright');
  } catch {
    return require('/usr/local/share/bun-global/node_modules/playwright');
  }
}

function findChromiumExecutable(): string | undefined {
  const candidate = '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';
  return fs.existsSync(candidate) ? candidate : undefined;
}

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

async function main() {
  const playwright = loadPlaywright();
  const executablePath = findChromiumExecutable();
  const port = await pickFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-e2e-'));
  const usersDir = path.join(tmpDir, 'users');
  const storageDir = path.join(tmpDir, 'storage');
  fs.mkdirSync(usersDir, { recursive: true });
  fs.mkdirSync(storageDir, { recursive: true });

  process.env.MONGO_URI = '';
  const store = new MontiboxDataStore(tmpDir);
  await store.init();

  const aliceHash = await bcrypt.hash(USER_A_PASS, 10);
  const bobHash = await bcrypt.hash(USER_B_PASS, 10);
  await store.saveUserRow({
    id: USER_A,
    username: USER_A,
    profile: { username: USER_A, displayName: 'Alice E2E', password: aliceHash, role: 'user', publicProfileEnabled: true },
    playlists: [],
    favorites: [],
    favoritePlaylists: [],
    listeningHistory: [],
    listeningStats: { daily: {} },
  });
  await store.saveUserRow({
    id: USER_B,
    username: USER_B,
    profile: { username: USER_B, displayName: 'Bob E2E', password: bobHash, role: 'user', publicProfileEnabled: true },
    playlists: [{ id: 'bob-secret-pl', name: 'Bob Secret', isPublic: false, tracks: [] }],
    favorites: [],
    favoritePlaylists: [],
    listeningHistory: [],
    listeningStats: { daily: {} },
  });

  const serverPath = path.resolve(process.cwd(), 'server.ts');
  const child: ChildProcess = spawn('npx', ['tsx', serverPath], {
    cwd: tmpDir,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      MONGO_URI: '',
      TELPAT_STORE: 'memory',
      ADMIN_USERNAME: OWNER_USER,
      ADMIN_PASSWORD: OWNER_PASS,
      SESSION_SECRET: 'e2e-test-secret-0123456789abcdef',
      STORAGE_DIR: storageDir,
      USERS_DIR: usersDir,
      PUBLIC_DIR: path.join(tmpDir, 'public'),
      SERVE_STATIC_DIST: '0',
      MONTIBOX_SERVE_WEB: '0',
      DISABLE_HMR: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let browser: any;
  try {
    await waitForServer(baseUrl);
    browser = await playwright.chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
    });

    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${baseUrl}/api/public/config`, { waitUntil: 'domcontentloaded' });

    let preLoginSid = '';
    let postLoginSid = '';
    let issuedAdminToken = '';

    await runTest('Admin login regenerates session ID and persists cookie across page reload', async () => {
      const pre = await page.evaluate(async () => {
        const res = await fetch('/api/auth/session?issueToken=0', { credentials: 'include' });
        return res.json();
      });
      preLoginSid = String(pre.sessionId || '');

      const login = await page.evaluate(async ({ u, p }) => {
        const res = await fetch('/api/admin/login', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Khime-Client': 'web',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({ username: u, password: p }),
        });
        return { status: res.status, body: await res.json() };
      }, { u: OWNER_USER, p: OWNER_PASS });
      assert.equal(login.status, 200);
      assert.equal(login.body.success, true);
      issuedAdminToken = String(login.body.adminToken || '');

      await page.reload({ waitUntil: 'domcontentloaded' });
      const post = await page.evaluate(async () => {
        const res = await fetch('/api/auth/session?issueToken=0', { credentials: 'include' });
        return res.json();
      });
      postLoginSid = String(post.sessionId || '');
      assert.equal(post.authenticated, true);
      assert.equal(post.adminRole, 'owner');
      assert.ok(postLoginSid && postLoginSid !== preLoginSid);
    });

    await runTest('Authenticated browser admin calls succeed with cookie + CSRF', async () => {
      const res = await page.evaluate(async () => {
        const [prof, vpn] = await Promise.all([
          fetch('/api/admin/security/profile', {
            credentials: 'include',
            headers: { 'X-Khime-Client': 'web', 'X-Requested-With': 'XMLHttpRequest' },
          }),
          fetch('/api/admin/vpn/status', {
            credentials: 'include',
            headers: { 'X-Khime-Client': 'web', 'X-Requested-With': 'XMLHttpRequest' },
          }),
        ]);
        return { profStatus: prof.status, profBody: await prof.json(), vpnStatus: vpn.status };
      });
      assert.equal(res.profStatus, 200);
      assert.equal(res.profBody.username, OWNER_USER);
      assert.equal(res.vpnStatus, 200);
    });

    await runTest('Admin logout destroys cookie session and blocks subsequent admin calls', async () => {
      const logoutStatus = await page.evaluate(async () => {
        const res = await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
        return res.status;
      });
      assert.equal(logoutStatus, 200);
      await page.reload({ waitUntil: 'domcontentloaded' });
      const after = await page.evaluate(async () => {
        const res = await fetch('/api/admin/security/profile', {
          credentials: 'include',
          headers: { 'X-Khime-Client': 'web', 'X-Requested-With': 'XMLHttpRequest' },
        });
        return res.status;
      });
      assert.equal(after, 403);
    });

    await runTest('X-Admin-Token-only browser request cannot impersonate ordinary user on /api/user/playlists', async () => {
      assert.ok(issuedAdminToken);
      const status = await page.evaluate(async (tok) => {
        const res = await fetch('/api/user/playlists', {
          credentials: 'include',
          headers: {
            'X-Admin-Token': tok,
            'X-Khime-Client': 'web',
            'X-Requested-With': 'XMLHttpRequest',
          },
        });
        return res.status;
      }, issuedAdminToken);
      assert.equal(status, 401);
    });

    await runTest('Ordinary user browser flow: login, playlist CRUD, reload persistence, cross-user isolation, logout', async () => {
      const login = await page.evaluate(async ({ u, p }) => {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: u, password: p }),
        });
        return { status: res.status, body: await res.json() };
      }, { u: USER_A, p: USER_A_PASS });
      assert.equal(login.status, 200);

      const created = await page.evaluate(async () => {
        const res = await fetch('/api/user/playlists', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'E2E Mix', isPublic: false }),
        });
        return { status: res.status, body: await res.json() };
      });
      assert.ok(created.status === 200 || created.status === 201);
      const plId = created.body?.playlist?.id || created.body?.id;
      assert.ok(plId);

      const added = await page.evaluate(async (id) => {
        const res = await fetch(`/api/user/playlists/${encodeURIComponent(id)}/add`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ track: { path: 'Test/e2e-track.mp3', title: 'E2E Track' } }),
        });
        return res.status;
      }, plId);
      assert.equal(added, 200);

      const vis = await page.evaluate(async (id) => {
        const res = await fetch(`/api/user/playlists/${encodeURIComponent(id)}/visibility`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isPublic: true }),
        });
        return { status: res.status, body: await res.json() };
      }, plId);
      assert.equal(vis.status, 200);
      assert.equal(vis.body?.playlist?.isPublic, true);

      const rowAfterAdd = await store.getUserRow(USER_A);
      const storedPl = (rowAfterAdd?.playlists as any[] | undefined)?.find((p) => p.id === plId);
      assert.equal(storedPl?.tracks?.length, 1);

      await page.reload({ waitUntil: 'domcontentloaded' });
      const list = await page.evaluate(async () => {
        const res = await fetch('/api/user/playlists', { credentials: 'include' });
        return { status: res.status, body: await res.json() };
      });
      assert.equal(list.status, 200);
      const foundPl = (list.body.playlists || []).find((p: any) => p.id === plId);
      assert.ok(foundPl && foundPl.isPublic === true);

      const bobRead = await page.evaluate(async (bob) => {
        const res = await fetch(`/api/users/${bob}/playlists/bob-secret-pl`, { credentials: 'include' });
        return res.status;
      }, USER_B);
      assert.equal(bobRead, 404);

      const rem = await page.evaluate(async (id) => {
        const res = await fetch(`/api/user/playlists/${encodeURIComponent(id)}/remove`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ trackPath: 'Test/e2e-track.mp3' }),
        });
        return res.status;
      }, plId);
      assert.equal(rem, 200);

      await page.evaluate(async () => {
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
      });
      const postLogout = await page.evaluate(async () => {
        const res = await fetch('/api/user/playlists', { credentials: 'include' });
        return res.status;
      });
      assert.equal(postLogout, 401);
    });

    const failed = results.filter((r) => !r.ok);
    console.log(`\nBrowser E2E Summary: ${results.length - failed.length}/${results.length} passed`);
    if (failed.length > 0) {
      console.error('Failed E2E tests:', failed);
      process.exitCode = 1;
    }
  } finally {
    await browser?.close().catch(() => undefined);
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 300));
    if (child.exitCode === null) child.kill('SIGKILL');
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
  process.exit(process.exitCode === 1 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
