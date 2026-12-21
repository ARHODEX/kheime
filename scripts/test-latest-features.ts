import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  CLEAR_SECRET_SENTINEL,
  getPublicIntegrationsPayload,
  invalidateIntegrationsCache,
  resolveIntegrationSecret,
  updateIntegrations,
} from '../lib/services/platformIntegrations';
import {
  injectSeoIntoHtml,
  invalidateSeoSettingsCache,
  loadSeoSettings,
} from '../lib/services/seoService';
import {
  createSignedBackupDownloadUrl,
  verifySignedBackupToken,
} from '../lib/services/backupDownloadLinks';
import { buildFeaturedArtistsList } from '../lib/routes/registerHomeExploreAdminRoutes';
import { trackStatsKey } from '../lib/services/trackPlayStats';
import { registerMahfelApiRoutes } from '../lib/routes/registerMahfelApiRoutes';
import { resetTelpatMemoryStore } from '../lib/persistence/telpatStore';
import { TelegramBotService } from '../lib/services/telegramBot';

function makeFakeStore() {
  const docs = new Map<string, any>();
  const users = new Map<string, any>();
  return {
    docs,
    users,
    async loadAppDocument(id: string) {
      return docs.has(id) ? JSON.parse(JSON.stringify(docs.get(id))) : null;
    },
    async saveAppDocument(id: string, doc: any) {
      docs.set(id, JSON.parse(JSON.stringify(doc)));
    },
    async listUsernames() {
      return Array.from(users.keys());
    },
    async userExists(username: string) {
      return users.has(username);
    },
    async getUserRow(username: string) {
      const p = users.get(username);
      return p ? { username, profile: p } : null;
    },
    async getUser(username: string) {
      return users.get(username) || null;
    },
  } as any;
}

async function run() {
  // Ensure test encryption key is set for AES-256-GCM tests (in-process only, random ephemeral key)
  process.env.TELEGRAM_TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
  process.env.BACKUP_LINK_SECRET = crypto.randomBytes(32).toString('hex');

  const store = makeFakeStore();

  // 1) Platform Integrations write-only encrypted secrets & SEO wiring
  invalidateIntegrationsCache();
  invalidateSeoSettingsCache();
  const sampleSecret = 'TEST_ONLY_SECRET_VAL_998877';
  const saved = await updateIntegrations(
    store,
    {
      config: {
        siteName: 'خیمه تست',
        siteUrl: 'https://khime.example',
        googleSiteVerification: 'gsc-token-123',
        bingSiteVerification: 'bing-token-456',
        yandexSiteVerification: 'yandex-token-789',
      },
      secrets: {
        smtpPass: sampleSecret,
      },
    },
    'owner',
  );
  assert.equal(saved.secrets.smtpPass.configured, true);
  assert.equal(saved.secrets.smtpPass.source, 'admin');
  assert.ok(!JSON.stringify(saved).includes(sampleSecret), 'Secret leaked in public payload!');
  const resolved = await resolveIntegrationSecret(store, 'smtpPass');
  assert.equal(resolved, sampleSecret);

  // Reject unsafe javascript: URL
  await assert.rejects(
    () => updateIntegrations(store, { config: { donationGatewayUrl: 'javascript:alert(1)' } }, 'owner'),
    /http/,
  );

  // Clear secret sentinel
  const cleared = await updateIntegrations(
    store,
    { secrets: { smtpPass: CLEAR_SECRET_SENTINEL } },
    'owner',
  );
  assert.equal(cleared.secrets.smtpPass.configured, false);

  // SEO verification tags injected from integrations fallback
  invalidateSeoSettingsCache();
  const seo = await loadSeoSettings(store);
  assert.equal(seo.googleSiteVerification, 'gsc-token-123');
  assert.equal(seo.bingSiteVerification, 'bing-token-456');
  assert.equal(seo.yandexSiteVerification, 'yandex-token-789');
  const html = injectSeoIntoHtml('<html><head><title>x</title></head><body></body></html>', {
    title: 't',
    description: 'd',
    keywords: 'k',
    canonicalUrl: 'https://khime.example/',
    robots: 'index,follow',
    ogType: 'website',
    ogImage: 'https://khime.example/khime.png',
    siteName: 'خیمه',
    googleSiteVerification: seo.googleSiteVerification,
    bingSiteVerification: seo.bingSiteVerification,
    yandexSiteVerification: seo.yandexSiteVerification,
    jsonLd: [],
  });
  assert.ok(html.includes('name="google-site-verification" content="gsc-token-123"'));
  assert.ok(html.includes('name="msvalidate.01" content="bing-token-456"'));
  assert.ok(html.includes('name="yandex-verification" content="yandex-token-789"'));
  console.log('PASS 1: Platform integrations write-only AES-256-GCM + SEO verification tags');

  // 2) Signed backup download links
  const link = createSignedBackupDownloadUrl('bk-2026-01', 'https://khime.example', 24);
  const parsed = new URL(link.url);
  const validCheck = verifySignedBackupToken(
    'bk-2026-01',
    parsed.searchParams.get('exp'),
    parsed.searchParams.get('sig'),
  );
  assert.equal(validCheck.ok, true);
  assert.equal(
    verifySignedBackupToken('bk-2026-01', parsed.searchParams.get('exp'), '0'.repeat(64)).ok,
    false,
  );
  assert.equal(
    verifySignedBackupToken('bk-2026-01', Math.floor(Date.now() / 1000) - 60, parsed.searchParams.get('sig')).ok,
    false,
  );
  console.log('PASS 2: Signed backup download link generation & timing-safe verification');

  // 3) Telegram backup disk reuse & oversized signed link delivery
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-bk-test-'));
  const bigFile = path.join(tmpDir, 'khime-full.enc');
  fs.writeFileSync(bigFile, 'x');
  fs.truncateSync(bigFile, 50 * 1024 * 1024); // 50MB sparse file (>48MB Telegram threshold)
  const createdKinds: string[] = [];
  const sentMessages: string[] = [];
  const fakeBackupPlatform = {
    listBackups: () => [
      {
        id: 'bk-recent-full',
        kind: 'full',
        filename: 'khime-full.enc',
        status: 'verified',
        createdAt: Date.now() - 5 * 60_000,
        expiredAt: null,
        sizeBytes: 50 * 1024 * 1024,
      },
    ],
    resolveDownloadPath: (id: string) =>
      id === 'bk-recent-full' ? { path: bigFile, filename: 'khime-full.enc' } : null,
    createBackup: async (args: { kind: string }) => {
      createdKinds.push(args.kind);
      throw new Error('compact db skipped in unit test');
    },
  } as any;

  const bot = new TelegramBotService({
    store,
    storageDir: tmpDir,
    backupPlatform: fakeBackupPlatform,
    getMusicIndex: () => [],
    indexSingleTrackFromFile: async () => null,
    onTrackIndexed: async () => {},
  });
  (bot as any).config.enabled = true;
  (bot as any).config.channelId = '-1001234567890';
  (bot as any).getEffectiveToken = () => '123456:TEST_FAKE_TOKEN_ABCDEF123456789';
  (bot as any).callWithChatFallback = async (_tok: string, method: string, _cid: string, payloadFn: any) => {
    if (method === 'sendMessage') sentMessages.push(payloadFn('-1001234567890').text);
    return { ok: true, result: { message_id: 1 } };
  };
  (bot as any).sendDocumentWithChatFallback = async () => ({ resolvedChatId: '-1001234567890' });

  const bkRes = await bot.runBackupToChannel({ kind: 'full', actor: 'test' });
  assert.equal(bkRes.ok, true);
  assert.equal(bkRes.reusedExisting, true);
  assert.ok(!createdKinds.includes('full'), 'Must reuse existing healthy full backup on disk');
  assert.ok(bkRes.downloadUrl?.includes('/api/backup-platform/signed/bk-recent-full?exp='));
  assert.ok(sentMessages.some((m) => m.includes('/api/backup-platform/signed/bk-recent-full')));
  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log('PASS 3: Telegram backup reuses healthy disk backup & delivers signed link for >50MB');

  // 4) Featured Artists auto-ranked strictly by total plays
  store.users.set('artist_low', {
    username: 'artist_low',
    role: 'artist',
    isArtist: true,
    stageName: 'مداح الف',
    artistVerification: { verifiedAt: Date.now(), verifiedBy: 'admin' },
    displayName: 'مداح الف',
  });
  store.users.set('artist_high', {
    username: 'artist_high',
    role: 'artist',
    isArtist: true,
    stageName: 'مداح ب',
    artistVerification: { verifiedAt: Date.now(), verifiedBy: 'admin' },
    displayName: 'مداح ب',
  });
  // Save play stats
  store.docs.set('track_play_stats', {
    version: 1,
    tracks: {
      [trackStatsKey('a/1.mp3')]: { playCount: 5 },
      [trackStatsKey('b/1.mp3')]: { playCount: 40 },
      [trackStatsKey('b/2.mp3')]: { playCount: 60 },
    },
  });
  const ranked = await buildFeaturedArtistsList(
    store,
    [
      { path: 'a/1.mp3', artist: 'مداح الف', artists: ['مداح الف'] },
      { path: 'b/1.mp3', artist: 'مداح ب', artists: ['مداح ب'] },
      { path: 'b/2.mp3', artist: 'مداح ب', artists: ['مداح ب'] },
    ],
    { featuredArtists: [], newReleases: [], catalogArtistAliases: {} } as any,
  );
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].username, 'artist_high');
  assert.equal(ranked[0].playCount, 100);
  assert.equal(ranked[1].username, 'artist_low');
  assert.equal(ranked[1].playCount, 5);
  console.log('PASS 4: Featured Artists strictly auto-ranked by total playCount descending');

  // 5) Mahfel REST + Socket.IO API lifecycle
  resetTelpatMemoryStore();
  const emitted: Array<{ room: string; event: string; payload: any }> = [];
  const fakeIo = {
    to: (room: string) => ({
      emit: (event: string, payload: any) => emitted.push({ room, event, payload }),
    }),
  } as any;
  const fakeTelpat = {
    getPolicy: () => ({
      enabled: true,
      allowCreate: true,
      allowJoin: true,
      maintenanceMode: false,
      unavailableMessage: 'در دسترس نیست',
      shutdownPolicy: 'graceful',
      accessMode: 'everyone',
      allowlist: [],
      denylist: [],
      userExpiry: {},
      chatEnabled: true,
    }),
    getPublicJamList: async () => [],
    countOpenJamRooms: async () => 0,
    getTelpatMaxOpenRooms: () => 50,
    broadcastPublicJamList: async () => {},
    emitSpotifyJamAdminUpdate: async () => {},
    findActiveRoomForUsername: async () => null,
    finalizeJamClose: async () => true,
    transferHost: async () => ({ ok: true }),
    kickMember: async () => ({ ok: true }),
  } as any;

  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    const hdr = req.headers['x-test-user'];
    if (hdr) req.user = { username: String(hdr), displayName: String(hdr), role: 'user' };
    next();
  });
  registerMahfelApiRoutes(app, { store, io: fakeIo, telpat: fakeTelpat });

  const srv = app.listen(0);
  const addr = srv.address() as { port: number };
  const base = `http://127.0.0.1:${addr.port}`;
  try {
    const docsRes = await fetch(`${base}/api/mahfel/docs`);
    assert.equal(docsRes.status, 200);
    const docsJson = await docsRes.json();
    assert.equal(docsJson.basePath, '/api/mahfel');

    const createRes = await fetch(`${base}/api/mahfel/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': 'ali' },
      body: JSON.stringify({ title: 'محفل شب جمعه', isPublic: true }),
    });
    assert.equal(createRes.status, 201);
    const { room } = await createRes.json();
    assert.equal(room.title, 'محفل شب جمعه');

    const chatRes = await fetch(`${base}/api/mahfel/rooms/${room.id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': 'ali' },
      body: JSON.stringify({ text: 'سلام بر همه' }),
    });
    assert.equal(chatRes.status, 201);
    assert.ok(emitted.some((e) => e.event === 'jam:chat_message'));
    assert.ok(emitted.some((e) => e.event === 'mahfel:chat_message'));

    const playRes = await fetch(`${base}/api/mahfel/rooms/${room.id}/playback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': 'ali' },
      body: JSON.stringify({ action: 'play', progress: 12 }),
    });
    assert.equal(playRes.status, 200);
    assert.ok(emitted.some((e) => e.event === 'mahfel:state_updated'));

    const queueRes = await fetch(`${base}/api/mahfel/rooms/${room.id}/queue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': 'ali' },
      body: JSON.stringify({ track: { path: 'x/y.mp3', name: 'نوای تست', artist: 'مداح' } }),
    });
    assert.equal(queueRes.status, 201);
    const delRes = await fetch(`${base}/api/mahfel/rooms/${room.id}/queue/0`, {
      method: 'DELETE',
      headers: { 'x-test-user': 'ali' },
    });
    assert.equal(delRes.status, 200);
    console.log('PASS 5: Mahfel REST + Socket.IO API full lifecycle');
  } finally {
    srv.close();
  }

  console.log('\nALL 5/5 VERIFICATION CHECKS PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
