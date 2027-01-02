/**
 * Full remediation verification suite for Khime auth, security boundaries,
 * actor attribution, File Manager, Share/Namayeh, and mocked Xray VPN integration.
 * Runs completely isolated against /tmp/khime-remed-* with MONGO_URI="" and
 * TELPAT_STORE=memory. Never touches dev/production services, DBs, or Xray configs.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { MontiboxDataStore } from '../lib/persistence/montiboxDataStore';
import { issueAccessToken } from '../lib/utils/accessToken';
import { issueAdminAccessToken } from '../lib/utils/adminAccessToken';
import { addVpnProfile, connectVpnProfile, disconnectVpn } from '../lib/services/vpnProxyManager';

const OWNER_USER = 'remed_owner';
const OWNER_PASS = 'RemedOwner!2027';
const ACTOR_ADMIN_USER = 'remed_actor_admin';
const ACTOR_ADMIN_PASS = 'RemedActor!2027';
const REVOKED_ADMIN_USER = 'remed_revoked_admin';
const REVOKED_ADMIN_PASS = 'RemedRevoked!2027';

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

function fromBase32(base32: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = base32.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function generateTotp(secretBase32: string, timestampMs = Date.now()): string {
  const key = fromBase32(secretBase32);
  const counter = Math.floor(timestampMs / 30_000);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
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
  throw new Error('Timed out waiting for isolated remediation server');
}

async function main() {
  const port = await pickFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-remed-'));
  const usersDir = path.join(tmpDir, 'users');
  const storageDir = path.join(tmpDir, 'storage');
  const mockBinDir = path.join(tmpDir, 'mock-bin');
  fs.mkdirSync(usersDir, { recursive: true });
  fs.mkdirSync(storageDir, { recursive: true });
  fs.mkdirSync(mockBinDir, { recursive: true });

  const mockXrayPath = path.join(mockBinDir, 'xray');
  fs.writeFileSync(
    mockXrayPath,
    `#!/bin/sh
if [ "$1" = "version" ]; then
  echo "Xray 1.8.24-mock (Mocked)"
  exit 0
fi
if [ "$1" = "run" ]; then
  echo "mock xray startup crash: invalid outbound" >&2
  exit 2
fi
exit 1
`,
    { mode: 0o755 },
  );

  process.env.MONGO_URI = '';
  const store = new MontiboxDataStore(tmpDir);
  await store.init();

  const seedUser = async (username: string, displayName: string, extraProfile: Record<string, unknown> = {}) => {
    await store.saveUserRow({
      id: username,
      username,
      profile: {
        username,
        displayName,
        publicProfileEnabled: false,
        role: 'user',
        createdAt: Date.now(),
        ...extraProfile,
      },
      playlists: [
        {
          id: `${username}-priv-pl`,
          name: `${username} Private`,
          isPublic: false,
          tracks: [],
        },
      ],
      favorites: [],
      favoritePlaylists: [],
      listeningHistory: [],
      listeningStats: { daily: {} },
    });
    return issueAccessToken(store, username);
  };

  const aliceToken = (await seedUser('alice_remed', 'Alice')).token;
  const bobToken = (await seedUser('bob_remed', 'Bob')).token;
  const fakeAdminToken = (await seedUser('admin', 'Fake Admin User')).token;
  await seedUser('artist_remed', 'Remed Artist', {
    role: 'artist',
    isArtist: true,
    artistVerification: { verifiedAt: Date.now(), verifiedBy: OWNER_USER },
    artistProfile: { stageName: 'Remed Artist' },
  });

  await store.saveAppDocument('namayeh_catalog', {
    version: 1,
    updatedAt: Date.now(),
    items: [
      {
        id: 'nm_draft_01',
        title: 'Draft Clip',
        description: 'Unpublished test clip',
        artistUsername: 'artist_remed',
        artistDisplayName: 'Remed Artist',
        status: 'pending',
        createdAt: Date.now(),
      },
    ],
  });

  const actorHash = await bcrypt.hash(ACTOR_ADMIN_PASS, 10);
  const revokedHash = await bcrypt.hash(REVOKED_ADMIN_PASS, 10);
  const adminUsers = [
    {
      username: ACTOR_ADMIN_USER,
      passwordHash: actorHash,
      role: 'owner',
      twoFactorEnabled: false,
      createdAt: Date.now(),
    },
    {
      username: REVOKED_ADMIN_USER,
      passwordHash: revokedHash,
      role: 'limited',
      permissions: {
        users: true,
        security: false,
        catalog: true,
        lyrics: true,
        notifications: true,
        settings: false,
      },
      twoFactorEnabled: false,
      createdAt: Date.now(),
    },
  ];
  await store.saveAppDocument('admin_users', { admins: adminUsers });

  const actorIssued = await issueAdminAccessToken(store, {
    username: ACTOR_ADMIN_USER,
    displayName: 'Actor Admin',
    role: 'owner',
    authSource: 'db',
    issuedAt: Date.now(),
  });
  const revokedIssued = await issueAdminAccessToken(store, {
    username: REVOKED_ADMIN_USER,
    displayName: 'Revoked Admin',
    role: 'limited',
    authSource: 'db',
    issuedAt: Date.now(),
  });

  store.appConfig.fmPassword = 'FmTestPassword!2027';
  await store.saveAppConfigAsync();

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
      SESSION_SECRET: 'remediation-test-secret-0123456789abcdef',
      STORAGE_DIR: storageDir,
      USERS_DIR: usersDir,
      PUBLIC_DIR: path.join(tmpDir, 'public'),
      SERVE_STATIC_DIST: '0',
      MONTIBOX_SERVE_WEB: '0',
      DISABLE_HMR: 'true',
      PATH: `${mockBinDir}:${process.env.PATH || ''}`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let serverLogs = '';
  child.stdout?.on('data', (d) => {
    serverLogs += String(d);
  });
  child.stderr?.on('data', (d) => {
    serverLogs += String(d);
  });

  try {
    await waitForServer(baseUrl);

    const adminHeaders = (token: string, extra: Record<string, string> = {}) => ({
      ...CSRF_HEADERS,
      'X-Admin-Token': token,
      ...extra,
    });
    const userHeaders = (token: string, extra: Record<string, string> = {}) => ({
      Authorization: `Bearer ${token}`,
      ...extra,
    });

    await runTest('X-Admin-Token cannot impersonate ordinary user on /api/user/* and user routes', async () => {
      for (const [method, url, body] of [
        ['GET', '/api/user/playlists', undefined],
        ['GET', '/api/user/library/folders', undefined],
        ['PUT', '/api/user/library/folders', JSON.stringify({ folders: [] })],
        ['POST', '/api/playlists/play-count', JSON.stringify({ owner: 'alice_remed', playlistId: 'alice_remed-priv-pl' })],
        ['POST', '/api/browse/artist/RemedArtist/follow', JSON.stringify({ follow: true })],
        ['POST', '/api/namayeh/items/nm_draft_01/like', JSON.stringify({})],
      ] as const) {
        const res = await fetch(`${baseUrl}${url}`, {
          method,
          headers: adminHeaders(actorIssued.token, body ? { 'Content-Type': 'application/json' } : {}),
          body,
        });
        assert.equal(res.status, 401, `${method} ${url} should reject X-Admin-Token with 401, got ${res.status}`);
      }
    });

    await runTest('X-Admin-Token gets admin status on /api/auth/session?issueToken=0 without ordinary session', async () => {
      const res = await fetch(`${baseUrl}/api/auth/session?issueToken=0`, {
        headers: adminHeaders(actorIssued.token),
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.authenticated, true);
      assert.equal(data.authMethod, 'admin_token');
      assert.equal(data.adminRole, 'owner');
      assert.equal(data.user?.username, ACTOR_ADMIN_USER);
      assert.equal(data.accessToken, undefined);
    });

    await runTest('Ordinary user named "admin" gets zero admin privileges across all fixed routes', async () => {
      const sessRes = await fetch(`${baseUrl}/api/auth/session`, { headers: userHeaders(fakeAdminToken) });
      assert.equal(sessRes.status, 200);
      const sessData = await sessRes.json();
      assert.equal(sessData.adminRole, null);
      assert.equal(sessData.user?.isAdmin, false);

      const meRes = await fetch(`${baseUrl}/api/auth/me`, { headers: userHeaders(fakeAdminToken) });
      assert.equal(meRes.status, 200);
      const meData = await meRes.json();
      assert.equal(meData.user?.isAdmin, false);

      assert.equal((await fetch(`${baseUrl}/api/users/alice_remed`, { headers: userHeaders(fakeAdminToken) })).status, 404);
      assert.equal(
        (await fetch(`${baseUrl}/api/users/alice_remed/playlists/alice_remed-priv-pl`, { headers: userHeaders(fakeAdminToken) })).status,
        404,
      );
      assert.equal((await fetch(`${baseUrl}/api/artists/artist_remed/analytics`, { headers: userHeaders(fakeAdminToken) })).status, 403);
      assert.equal((await fetch(`${baseUrl}/api/studio/track-options`, { headers: userHeaders(fakeAdminToken) })).status, 403);
      assert.equal((await (await fetch(`${baseUrl}/api/file-manager/status`, { headers: userHeaders(fakeAdminToken) })).json()).unlocked, false);
      assert.equal((await fetch(`${baseUrl}/api/list`, { headers: userHeaders(fakeAdminToken) })).status, 401);
      assert.equal(
        (
          await fetch(`${baseUrl}/api/delete`, {
            method: 'POST',
            headers: userHeaders(fakeAdminToken, { 'Content-Type': 'application/json' }),
            body: JSON.stringify({ dir: '', name: '__remed_nonexistent_check__.txt' }),
          })
        ).status,
        403,
      );
      const shareDraft = await fetch(`${baseUrl}/api/share`, {
        method: 'POST',
        headers: userHeaders(fakeAdminToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ kind: 'namayeh', namayehId: 'nm_draft_01' }),
      });
      assert.ok(shareDraft.status === 404 || shareDraft.status === 403);
    });

    await runTest('Token-only admin 2FA lifecycle works end-to-end and enforces TOTP on login', async () => {
      const setupRes = await fetch(`${baseUrl}/api/admin/security/2fa/setup`, {
        method: 'POST',
        headers: adminHeaders(actorIssued.token),
      });
      assert.equal(setupRes.status, 200);
      const setupData = await setupRes.json();
      assert.ok(setupData.secret && setupData.otpauthUri?.startsWith('otpauth://totp/'));

      const badEnable = await fetch(`${baseUrl}/api/admin/security/2fa/enable`, {
        method: 'POST',
        headers: adminHeaders(actorIssued.token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ code: '000000' }),
      });
      assert.equal(badEnable.status, 400);

      const enableRes = await fetch(`${baseUrl}/api/admin/security/2fa/enable`, {
        method: 'POST',
        headers: adminHeaders(actorIssued.token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ code: generateTotp(setupData.secret) }),
      });
      assert.equal(enableRes.status, 200);
      assert.equal((await enableRes.json()).twoFactorEnabled, true);

      const noOtpLogin = await fetch(`${baseUrl}/api/admin/login`, {
        method: 'POST',
        headers: { ...CSRF_HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: ACTOR_ADMIN_USER, password: ACTOR_ADMIN_PASS }),
      });
      assert.equal(noOtpLogin.status, 401);

      const okOtpLogin = await fetch(`${baseUrl}/api/admin/login`, {
        method: 'POST',
        headers: { ...CSRF_HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: ACTOR_ADMIN_USER, password: ACTOR_ADMIN_PASS, otpCode: generateTotp(setupData.secret) }),
      });
      assert.equal(okOtpLogin.status, 200);

      const badDisable = await fetch(`${baseUrl}/api/admin/security/2fa/disable`, {
        method: 'POST',
        headers: adminHeaders(actorIssued.token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ currentPassword: ACTOR_ADMIN_PASS, code: '000000' }),
      });
      assert.equal(badDisable.status, 400);

      const disableRes = await fetch(`${baseUrl}/api/admin/security/2fa/disable`, {
        method: 'POST',
        headers: adminHeaders(actorIssued.token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ currentPassword: ACTOR_ADMIN_PASS, code: generateTotp(setupData.secret) }),
      });
      assert.equal(disableRes.status, 200);
      assert.equal((await disableRes.json()).twoFactorEnabled, false);
    });

    await runTest('Share routes authorize token-only admin for unpublished namayeh and block ordinary user', async () => {
      const userRes = await fetch(`${baseUrl}/api/share`, {
        method: 'POST',
        headers: userHeaders(aliceToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ kind: 'namayeh', namayehId: 'nm_draft_01' }),
      });
      assert.ok(userRes.status === 404 || userRes.status === 403);

      const adminRes = await fetch(`${baseUrl}/api/share`, {
        method: 'POST',
        headers: adminHeaders(actorIssued.token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ kind: 'namayeh', namayehId: 'nm_draft_01' }),
      });
      assert.equal(adminRes.status, 200);
    });

    await runTest('Namayeh artist analytics allows token-only admin and blocks unrelated user', async () => {
      assert.equal((await fetch(`${baseUrl}/api/artists/artist_remed/analytics`, { headers: userHeaders(bobToken) })).status, 403);
      assert.equal((await fetch(`${baseUrl}/api/artists/artist_remed/analytics`, { headers: adminHeaders(actorIssued.token) })).status, 200);
    });

    await runTest('File Manager allows token-only admin, respects unlock/lock, and blocks unauth', async () => {
      assert.equal((await fetch(`${baseUrl}/api/list`)).status, 401);
      assert.equal((await fetch(`${baseUrl}/api/storage-info`)).status, 401);
      assert.equal((await (await fetch(`${baseUrl}/api/file-manager/status`, { headers: adminHeaders(actorIssued.token) })).json()).unlocked, true);
      assert.equal((await fetch(`${baseUrl}/api/list`, { headers: adminHeaders(actorIssued.token) })).status, 200);
      assert.equal((await fetch(`${baseUrl}/api/storage-info`, { headers: adminHeaders(actorIssued.token) })).status, 200);

      const adminDel = await fetch(`${baseUrl}/api/delete`, {
        method: 'POST',
        headers: adminHeaders(actorIssued.token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ dir: '', name: '__remed_nonexistent_check__.txt' }),
      });
      assert.equal(adminDel.status, 200);
      assert.equal((await adminDel.json()).message, 'Not found');

      const unlockRes = await fetch(`${baseUrl}/api/file-manager/unlock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'FmTestPassword!2027' }),
      });
      assert.equal(unlockRes.status, 200);
      const cookiePair = (unlockRes.headers.get('set-cookie') || '').split(';')[0];
      assert.ok(cookiePair.includes('connect.sid='));
      assert.equal((await fetch(`${baseUrl}/api/list`, { headers: { Cookie: cookiePair } })).status, 200);
      await fetch(`${baseUrl}/api/file-manager/lock`, { method: 'POST', headers: { Cookie: cookiePair } });
      assert.equal((await fetch(`${baseUrl}/api/list`, { headers: { Cookie: cookiePair } })).status, 401);
    });

    await runTest('User library folders strictly isolated per authenticated Bearer user', async () => {
      const saveRes = await fetch(`${baseUrl}/api/user/library/folders`, {
        method: 'PUT',
        headers: userHeaders(aliceToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ folders: [{ id: 'f_alice', name: 'Alice Folder', playlistIds: [], tracks: [] }] }),
      });
      assert.equal(saveRes.status, 200);
      assert.equal((await (await fetch(`${baseUrl}/api/user/library/folders`, { headers: userHeaders(aliceToken) })).json()).folders?.[0]?.id, 'f_alice');
      assert.equal((await (await fetch(`${baseUrl}/api/user/library/folders`, { headers: userHeaders(bobToken) })).json()).folders?.length ?? 0, 0);
    });

    await runTest('Actor attribution records real token-only admin username (never fake "admin")', async () => {
      const dlRes = await fetch(`${baseUrl}/api/admin/app-deep-links`, {
        method: 'PUT',
        headers: adminHeaders(actorIssued.token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ androidPackageName: 'app.khime.test', androidSha256Fingerprints: [] }),
      });
      assert.equal(dlRes.status, 200);
      assert.equal((await dlRes.json()).config?.updatedBy, ACTOR_ADMIN_USER);

      const mgrRes = await fetch(`${baseUrl}/api/admin/managers`, {
        method: 'POST',
        headers: adminHeaders(actorIssued.token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          username: 'mgr_remed_01',
          displayName: 'Mgr One',
          password: 'MgrPassword!2027',
          artistUsername: 'artist_remed',
        }),
      });
      assert.equal(mgrRes.status, 201);
      const mgrList = await (await fetch(`${baseUrl}/api/admin/managers`, { headers: adminHeaders(actorIssued.token) })).json();
      assert.equal((mgrList.managers || []).find((m: any) => m.username === 'mgr_remed_01')?.assignedBy, ACTOR_ADMIN_USER);

      const notifRes = await fetch(`${baseUrl}/api/admin/notifications`, {
        method: 'POST',
        headers: adminHeaders(actorIssued.token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ title: 'Test Notice', body: 'Hello attribution', channels: ['in_app'] }),
      });
      assert.equal(notifRes.status, 200);
      assert.equal((await notifRes.json()).notification?.createdBy, ACTOR_ADMIN_USER);

      assert.equal((await fetch(`${baseUrl}/api/admin/track-identity/confirm-health`, { method: 'POST', headers: adminHeaders(actorIssued.token) })).status, 200);
      const tiStatus = await (await fetch(`${baseUrl}/api/admin/track-identity`, { headers: adminHeaders(actorIssued.token) })).json();
      assert.equal(tiStatus.recentAudit?.[tiStatus.recentAudit.length - 1]?.actor, `admin:${ACTOR_ADMIN_USER}`);
    });

    await runTest('Revoking or invalidating limited admin immediately rejects X-Admin-Token', async () => {
      assert.equal((await fetch(`${baseUrl}/api/admin/security/profile`, { headers: adminHeaders(revokedIssued.token) })).status, 200);
      const doc = (await store.loadAppDocument<{ admins: any[] }>('admin_users')) || { admins: [] };
      const target = doc.admins.find((a) => a.username === REVOKED_ADMIN_USER);
      assert.ok(target);
      target.sessionInvalidatedAfter = Date.now() + 5000;
      await store.saveAppDocument('admin_users', doc);
      assert.equal((await fetch(`${baseUrl}/api/admin/security/profile`, { headers: adminHeaders(revokedIssued.token) })).status, 403);
    });

    await runTest('Xray VPN handles malformed JSON, CSRF, non-owner denial, and mocked binary crash cleanly', async () => {
      const noCsrf = await fetch(`${baseUrl}/api/admin/vpn/connect`, {
        method: 'POST',
        headers: { 'X-Admin-Token': actorIssued.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId: 'vpn_0123456789ab' }),
      });
      assert.equal(noCsrf.status, 403);

      const badJson = await fetch(`${baseUrl}/api/admin/vpn/connect`, {
        method: 'POST',
        headers: adminHeaders(actorIssued.token, { 'Content-Type': 'application/json' }),
        body: '{invalid-json',
      });
      assert.equal(badJson.status, 400);
      assert.ok((badJson.headers.get('content-type') || '').includes('application/json'));
      assert.equal((await badJson.json()).ok, false);

      const vlessUri = 'vless://11111111-1111-4111-8111-111111111111@node.example.com:443?encryption=none&security=none&type=tcp#MockNode';
      const addRes = await fetch(`${baseUrl}/api/admin/vpn/profiles`, {
        method: 'POST',
        headers: adminHeaders(actorIssued.token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ config: vlessUri, name: 'MockNode' }),
      });
      const addData = await addRes.json();
      assert.equal(addRes.status, 200);
      const profileId = addData.profile?.id;
      assert.match(profileId, /^vpn_[a-f0-9]{12}$/);

      const prevPath = process.env.PATH;
      process.env.PATH = `${mockBinDir}:${prevPath || ''}`;
      try {
        const directProfile = await addVpnProfile(store, vlessUri, 'MockDirect', ACTOR_ADMIN_USER);
        await assert.rejects(
          () => connectVpnProfile(store, directProfile.id, path.join(tmpDir, 'vpn-runtime')),
          (err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err);
            return msg.includes('2') || msg.includes('invalid outbound') || msg.includes('نصب نیست');
          },
        );
        const confinedFile = path.join(tmpDir, 'vpn-runtime', 'vpn', 'xray-active.json');
        if (fs.existsSync(confinedFile)) {
          assert.ok(fs.readFileSync(confinedFile, 'utf8').includes('node.example.com'));
        }
        fs.chmodSync(mockXrayPath, 0o644);
        await assert.rejects(() => connectVpnProfile(store, directProfile.id, path.join(tmpDir, 'vpn-runtime')));
        await disconnectVpn(store);
      } finally {
        process.env.PATH = prevPath;
      }

      const statusRes = await fetch(`${baseUrl}/api/admin/vpn/status`, { headers: adminHeaders(actorIssued.token) });
      assert.equal(statusRes.status, 200);
      assert.ok((statusRes.headers.get('content-type') || '').includes('application/json'));
      assert.equal((await statusRes.json()).status?.xrayRunning, false);

      const limitedTok = await issueAdminAccessToken(store, {
        username: 'remed_limited_vpn',
        displayName: 'Limited VPN',
        role: 'limited',
        authSource: 'db',
        issuedAt: Date.now(),
      });
      const adminsDoc = (await store.loadAppDocument<{ admins: any[] }>('admin_users')) || { admins: [] };
      adminsDoc.admins.push({
        username: 'remed_limited_vpn',
        passwordHash: actorHash,
        role: 'limited',
        permissions: { users: false, security: false, catalog: false, lyrics: false, notifications: false, settings: false },
        twoFactorEnabled: false,
        createdAt: Date.now(),
      });
      await store.saveAppDocument('admin_users', adminsDoc);
      const deniedRes = await fetch(`${baseUrl}/api/admin/vpn/connect`, {
        method: 'POST',
        headers: adminHeaders(limitedTok.token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ profileId }),
      });
      assert.equal(deniedRes.status, 403);
      assert.ok((deniedRes.headers.get('content-type') || '').includes('application/json'));
    });

    const failed = results.filter((r) => !r.ok);
    console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`);
    if (failed.length > 0) {
      console.error('Failed tests:', failed);
      process.exitCode = 1;
    }
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 300));
    if (child.exitCode === null) child.kill('SIGKILL');
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
    if (process.exitCode === 1 && serverLogs) {
      console.error('\n--- Isolated server tail ---\n' + serverLogs.slice(-2000));
    }
  }
  process.exit(process.exitCode === 1 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
