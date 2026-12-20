import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('/usr/local/share/bun-global/node_modules/playwright');

const DIST_DIR = path.resolve('dist');
const ARTIFACTS_DIR = path.resolve('.aistudio/artifacts/brain/008d6ddb-518a-43e8-b829-1ab2da96622b');
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
const EXEC_PATH = '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

const now = Date.now();
const samplePolicy = {
  enabled: true,
  allowCreate: true,
  allowJoin: true,
  maintenanceMode: false,
  unavailableMessage: 'سرویس تِلپَت موقتاً در دسترس نیست.',
  shutdownPolicy: 'graceful',
  accessMode: 'everyone',
  allowlist: ['ali_qa'],
  denylist: [],
  userExpiry: {},
  maxRoomParticipants: 50,
  maxQueueSize: 100,
  roomTtlMinutes: 1440,
  inactivityTimeoutMinutes: 120,
  reconnectGraceSeconds: 60,
  defaultIsPublic: false,
  chatEnabled: true,
  chatMaxLength: 700,
  joinFailMaxPerMinute: 10,
  accessAudit: [
    { id: 'a1', at: now - 300_000, actor: 'owner', action: 'access.allow', target: 'ali_qa', reason: 'beta' },
  ],
};

function handleMockApi(req: http.IncomingMessage, res: http.ServerResponse): boolean {
  const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
  const p = urlObj.pathname;
  if (!p.startsWith('/api/')) return false;
  const json = (status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  if (p === '/api/system/loading') return json(200, { progress: 100, ready: true, stage: 'آماده' }), true;
  if (p === '/api/auth/session' || p === '/api/admin/status' || p === '/api/admin/me' || p === '/api/admin/session') {
    return json(200, { authenticated: true, loggedIn: true, role: 'owner', adminRole: 'owner', username: 'qa_owner' }), true;
  }
  if (p === '/api/admin/security/profile') {
    return json(200, { role: 'owner', username: 'qa_owner', envOwner: true, twoFactorEnabled: false }), true;
  }
  if (p === '/api/admin/stats') return json(200, { totalUsers: 124, activeToday: 18, songsCount: 412, uploadsCount: 12 }), true;
  if (p === '/api/admin/feedback/unseen-count') return json(200, { count: 3, unseen: 3 }), true;

  if (p === '/api/admin/backup-platform/overview') {
    return json(200, {
      encryption: { configured: true, keyId: 'key-2026-01', fingerprint: 'a1b2c3d4e5f67890', previousKeysCount: 1, algorithm: 'aes-256-gcm', keySource: 'env_key' },
      mongoUriConfigured: false,
      tools: { mongodump: false, mongorestore: false, tar: true, gzip: true },
      policy: { scheduleEnabled: true, cadence: 'daily', defaultKind: 'full', retainCount: 14, retainDays: 30, autoDeleteExpired: false, autoVerify: true, hourUtc: 2, nextScheduledAt: now + 3600_000, lastScheduledRunAt: now - 82_000_000 },
      activeJob: null,
      maintenanceState: { active: false, reason: null, startedAt: null },
      stats: { totalBackups: 2, verifiedCount: 2, encryptedCount: 2, failedCount: 0, legacyUnencryptedCount: 0, totalSizeBytes: 18_420_000, lastSuccessAt: now - 3600_000, lastVerifiedAt: now - 3500_000 },
      destinations: [
        { id: 'local', label: 'ذخیره‌سازی محلی محافظت‌شده', kind: 'local', path: '/var/backups/khime', configured: true, writable: true, safeOutsideWebRoot: true, freeBytes: 42_000_000_000, note: 'خارج از وب‌روت' },
        { id: 's3', label: 'فضای ابری سازگار با S3', kind: 's3', path: null, configured: false, writable: false, safeOutsideWebRoot: true, freeBytes: null, note: 'پیکربندی نشده' },
      ],
      dependencyMap: [
        { component: 'Database', source: 'users / app_documents', backupType: 'database / full', included: true, note: 'ذخیره‌سازی کاربران و تنظیمات' },
        { component: 'Media Storage', source: 'storage/', backupType: 'media / media_incremental', included: true, note: 'فایل‌های صوتی و کاورها' },
      ],
    }), true;
  }
  if (p === '/api/admin/backup-platform/backups') {
    return json(200, {
      backups: [
        {
          id: 'khime-bk-full-2026-12-20T01-00-00-a1b2c3',
          kind: 'full',
          filename: 'khime-bk-full-2026-12-20T01-00-00-a1b2c3.tar.gz.enc',
          destinationId: 'local',
          status: 'verified',
          reason: 'scheduled:daily',
          createdAt: now - 3600_000,
          completedAt: now - 3590_000,
          durationMs: 10_000,
          sizeBytes: 15_200_000,
          payloadSizeBytes: 15_199_900,
          payloadSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
          encryptedSha256: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
          encrypted: true,
          encryptionKeyId: 'key-2026-01',
          encryptionKeyFingerprint: 'a1b2c3d4e5f67890',
          parentBackupId: null,
          components: { database: true, media: true, config: true, incrementalMedia: false },
          dbMode: 'filesystem',
          dbDumpFormat: 'store_json_snapshot',
          appVersion: '1.0.0',
          mediaFileCount: 142,
          mediaTotalBytes: 14_000_000,
          deletedMediaCount: 0,
          verifiedAt: now - 3500_000,
          verificationNote: 'GCM auth tag + SHA-256 + tar OK',
          error: null,
          lastRestoredAt: null,
          expiredAt: null,
          actor: 'scheduler',
          keyAvailable: true,
          archiveState: 'encrypted',
        },
        {
          id: 'khime-bk-media_incremental-2026-12-20T01-30-00-d4e5f6',
          kind: 'media_incremental',
          filename: 'khime-bk-media_incremental-2026-12-20T01-30-00-d4e5f6.tar.gz.enc',
          destinationId: 'local',
          status: 'verified',
          reason: 'manual',
          createdAt: now - 1800_000,
          completedAt: now - 1795_000,
          durationMs: 5_000,
          sizeBytes: 3_220_000,
          payloadSizeBytes: 3_219_900,
          payloadSha256: '1111c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
          encryptedSha256: '2222d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
          encrypted: true,
          encryptionKeyId: 'key-2026-01',
          encryptionKeyFingerprint: 'a1b2c3d4e5f67890',
          parentBackupId: 'khime-bk-full-2026-12-20T01-00-00-a1b2c3',
          components: { database: false, media: false, config: false, incrementalMedia: true },
          dbMode: 'filesystem',
          dbDumpFormat: 'none',
          appVersion: '1.0.0',
          mediaFileCount: 5,
          mediaTotalBytes: 3_100_000,
          deletedMediaCount: 1,
          verifiedAt: now - 1700_000,
          verificationNote: 'GCM auth tag + SHA-256 + chain OK',
          error: null,
          lastRestoredAt: null,
          expiredAt: null,
          actor: 'qa_owner',
          keyAvailable: true,
          archiveState: 'encrypted',
        },
      ],
    }), true;
  }
  if (p === '/api/admin/backup-platform/audit') {
    return json(200, { audit: [{ id: 'au1', at: now - 1800_000, actor: 'qa_owner', action: 'backup.create', target: 'khime-bk-media_incremental', result: 'success', detail: 'kind=media_incremental' }] }), true;
  }
  if (p === '/api/admin/spotify-jams/rooms') {
    return json(200, {
      rooms: [
        {
          id: 'A1B2C3D4E5F6',
          leader: 'علی رضایی',
          leaderUserId: 'ali_qa',
          participantCount: 4,
          connectedCount: 4,
          createdAt: now - 1800_000,
          lastActiveAt: now - 5_000,
          idleTimeMs: 5_000,
          status: 'active',
          effectiveStatus: 'active',
          locked: false,
          isPublic: true,
          currentTrack: 'شب جمعه کربلا',
          currentArtist: 'محمود کریمی',
          isPlaying: true,
          queueLength: 6,
          hostConnected: true,
          members: [{ username: 'ali_qa', displayName: 'علی رضایی', connected: true }],
          chatActive: true,
        },
      ],
      capacity: { maxRooms: 10, activeRooms: 1, openSlots: 9 },
      storageMode: 'memory',
    }), true;
  }
  if (p === '/api/admin/telpat/metrics') {
    return json(200, {
      totalActive: 1,
      activeUsers: 4,
      roomsCreatedToday: 7,
      byStatus: { active: 1, waiting: 0, empty: 0, idle: 0, locked: 0, closing: 0 },
      maxRooms: 10,
      openSlots: 9,
      policy: samplePolicy,
      storageMode: 'memory',
    }), true;
  }
  if (p === '/api/admin/telpat/policy') {
    return json(200, { policy: samplePolicy, publicTelpatDiscoveryEnabled: true, telpatMaxOpenRooms: 10 }), true;
  }
  if (p === '/api/admin/telpat/access') {
    return json(200, { accessMode: 'everyone', allowlist: ['ali_qa'], denylist: [], userExpiry: {}, accessAudit: samplePolicy.accessAudit }), true;
  }
  if (p === '/api/admin/spotify-jams/audit') {
    return json(200, { auditLogs: [{ id: 't1', action: 'spotify_jam.create', metadata: { jamId: 'A1B2C3D4E5F6' }, createdAt: now - 1800_000 }] }), true;
  }

  return json(200, { ok: true, items: [], users: [], logs: [], data: [] }), true;
}

async function main() {
  const server = http.createServer((req, res) => {
    if (handleMockApi(req, res)) return;
    const urlPath = (req.url || '/').split('?')[0];
    let filePath = path.join(DIST_DIR, urlPath === '/' ? 'index.html' : urlPath);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(DIST_DIR, 'index.html');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch({ executablePath: EXEC_PATH, headless: true, args: ['--no-sandbox'] });
  const errors: string[] = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', (e: any) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (msg: any) => {
      if (msg.type() === 'error') {
        const txt = msg.text();
        if (!txt.includes('WebSocket') && !txt.includes('socket.io')) errors.push(`console.error: ${txt}`);
      }
    });

    // 1. Backup Overview & History at 1440px
    await page.goto(`${baseUrl}/admin/backup`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'admin_backup_overview_1440.png') });
    await page.getByRole('button', { name: /تاریخچه و تأیید/ }).click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'admin_backup_history_1440.png') });

    // 2. Telpat Control Center Overview & Rooms at 1440px
    await page.goto(`${baseUrl}/admin/telpat`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'admin_telpat_overview_1440.png') });
    await page.getByRole('button', { name: /اتاق‌های زنده/ }).click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'admin_telpat_rooms_1440.png') });

    // 3. Multi-viewport horizontal overflow sweep on /admin/backup and /admin/telpat
    const widths = [320, 360, 375, 390, 430, 768, 1024, 1280, 1440, 1920];
    const overflows: string[] = [];
    for (const w of widths) {
      await page.setViewportSize({ width: w, height: 844 });
      await page.goto(`${baseUrl}/admin/backup`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(200);
      const ov1 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (ov1 > 1) overflows.push(`/admin/backup @ ${w}px: +${ov1}px`);

      await page.goto(`${baseUrl}/admin/telpat`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(200);
      const ov2 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (ov2 > 1) overflows.push(`/admin/telpat @ ${w}px: +${ov2}px`);
    }

    // 4. Mobile 390px Drawer & Backup screenshot
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseUrl}/admin/backup`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'admin_mobile_backup_390.png') });
    const menuBtn = page.getByRole('button', { name: 'باز کردن منوی مدیریت' });
    if (await menuBtn.isVisible()) {
      await menuBtn.click();
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'admin_mobile_nav_390.png') });
    }

    console.log(`QA_SUMMARY errors=${errors.length} overflows=${overflows.length}`);
    if (errors.length) console.log('ERRORS:', errors);
    if (overflows.length) console.log('OVERFLOWS:', overflows);
    if (errors.length > 0 || overflows.length > 0) process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('QA FAILED:', err);
  process.exit(1);
});
