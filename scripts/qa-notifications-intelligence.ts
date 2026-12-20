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
  if (p === '/api/admin/feedback/unseen-count') return json(200, { count: 0, unseen: 0 }), true;

  if (p === '/api/admin/notifications/providers/status') {
    return json(200, {
      ok: true,
      providers: {
        webpush: { configured: true, source: 'persisted_auto', receiptCapability: 'provider_accept_only' },
        fcm: { configured: false, missingEnv: ['FCM_SERVICE_ACCOUNT_JSON', 'FCM_PROJECT_ID'], note: 'تنظیم نشده' },
        apns: { configured: false, mode: 'unconfigured', note: 'تنظیم نشده' },
      },
      devices: {
        total: 46,
        active: 41,
        inactive: 5,
        byPlatform: { android: 18, ios: 9, web: 11, pwa: 3 },
      },
    }), true;
  }

  if (p === '/api/admin/notifications' && req.method === 'GET') {
    return json(200, {
      notifications: [
        {
          id: 'n1',
          title: 'مجموعه جدید شب اول محرم',
          body: 'نواهای منتخب شب اول محرم با کیفیت اصلی منتشر شد.',
          message: 'نواهای منتخب شب اول محرم با کیفیت اصلی منتشر شد.',
          type: 'success',
          category: 'release',
          priority: 'high',
          status: 'partially_failed',
          channels: { inApp: true, push: true },
          timestamp: now - 1800_000,
          pushSummary: {
            targetedDevices: 41,
            submitted: 39,
            accepted: 36,
            failed: 2,
            expired: 0,
            invalidRegistration: 1,
            skippedUnconfigured: 2,
            skippedOptOut: 0,
            skippedFrequencyCap: 0,
          },
        },
        {
          id: 'n2',
          title: 'یادآوری همنوایی تِلپَت',
          body: 'جلسه امشب ساعت ۲۱ برگزار می‌شود.',
          message: 'جلسه امشب ساعت ۲۱ برگزار می‌شود.',
          type: 'info',
          category: 'telpat',
          priority: 'normal',
          status: 'scheduled',
          scheduledAt: now + 7200_000,
          channels: { inApp: true, push: true },
          timestamp: now - 600_000,
        },
      ],
      total: 2,
    }), true;
  }

  if (p === '/api/admin/notifications/deliveries') {
    return json(200, {
      deliveries: [
        {
          deliveryId: 'd1',
          notificationId: 'n1',
          username: 'ali_qa',
          platform: 'android',
          provider: 'fcm',
          status: 'accepted',
          attempts: 1,
          receiptNote: 'پذیرش توسط FCM (نه تایید نمایش قطعی روی دستگاه)',
          createdAt: now - 1800_000,
        },
        {
          deliveryId: 'd2',
          notificationId: 'n1',
          username: 'reza_qa',
          platform: 'ios',
          provider: 'apns',
          status: 'invalid_registration',
          attempts: 1,
          errorMessage: 'UNREGISTERED',
          receiptNote: 'توکن نامعتبر غیرفعال شد',
          createdAt: now - 1800_000,
        },
      ],
      total: 2,
    }), true;
  }

  if (p === '/api/admin/notifications/segments/estimate') {
    return json(200, { ok: true, estimatedCount: 28, totalUsersScanned: 124, excludedBreakdown: { marketing_opt_out: 6 } }), true;
  }

  if (p === '/api/admin/analytics/intelligence/overview') {
    return json(200, {
      ok: true,
      summary: {
        totalUsers: 124,
        profiledUsers: 87,
        avgConfidence: 0.72,
        totalListenHours: 486.4,
        totalCompleted: 1430,
        totalSkips: 215,
      },
      topStyles: [
        { label: 'شور', score: 312.4, users: 64, playCount: 820, totalSeconds: 42000 },
        { label: 'واحد', score: 248.1, users: 51, playCount: 610, totalSeconds: 38000 },
        { label: 'روضه', score: 194.8, users: 43, playCount: 410, totalSeconds: 51000 },
        { label: 'زمینه', score: 142.3, users: 36, playCount: 305, totalSeconds: 29000 },
      ],
      topArtists: [
        { label: 'مداح نمونه الف', score: 274.5, users: 58, playCount: 730, totalSeconds: 46000 },
        { label: 'مداح نمونه ب', score: 215.2, users: 46, playCount: 540, totalSeconds: 35000 },
        { label: 'مداح نمونه ج', score: 162.0, users: 32, playCount: 380, totalSeconds: 24000 },
      ],
      topCollections: [],
      topNawa: [],
      topUsers: [],
      recommendations: {
        totals: { impression: 1240, play: 418, complete: 312, skip: 41, dismiss: 19 },
        clickThroughRatePct: 33.7,
        completionRatePct: 74.6,
        skipRatePct: 9.8,
      },
      recalculation: { bulkRecalcRunning: false, lastBulkRecalcAt: now - 3600_000 },
    }), true;
  }

  if (p.startsWith('/api/admin/analytics/intelligence/users/')) {
    const uname = decodeURIComponent(p.split('/').pop() || '');
    return json(200, {
      ok: true,
      username: uname,
      privacyNote: 'پروفایل صرفاً بر اساس رفتار شنیداری در خیمه محاسبه می‌شود و هیچ ویژگی حساس شخصی استنباط نمی‌شود.',
      profile: {
        confidence: 0.84,
        historyCount: 28,
        totalListenSeconds: 7400,
        totalCompleted: 21,
        totalSkips: 3,
        repeatRatio: 0.43,
        recentInterests: ['شور', 'واحد'],
        emergingInterests: ['زمینه'],
        explanations: [
          'علاقه به سبک «شور» بر اساس ۱۴ اثر (۳۲ پخش، ۷۵ دقیقه شنیدن، ۱۱ تکمیل) — روند رو به رشد.',
          'علاقه به مداح/هنرمند «مداح نمونه الف» بر اساس ۹ اثر (۲۴ پخش، ۵۲ دقیقه شنیدن).',
        ],
        topStyles: [
          { label: 'شور', normalizedScore: 100, trend: 'rising', explanation: '۱۴ اثر · ۳۲ پخش · ۱۱ تکمیل' },
          { label: 'واحد', normalizedScore: 76, trend: 'steady', explanation: '۸ اثر · ۱۶ پخش · ۷ تکمیل' },
        ],
        topArtists: [
          { label: 'مداح نمونه الف', normalizedScore: 100, trend: 'rising', explanation: '۹ اثر · ۲۴ پخش' },
        ],
      },
    }), true;
  }

  if (p === '/api/admin/analytics/intelligence/segments/preview') {
    return json(200, { ok: true, estimatedCount: 64, totalUsersScanned: 124 }), true;
  }

  if (p === '/api/admin/analytics/overview') {
    return json(200, {
      range: { from: '2026-12-01', to: '2026-12-20', days: 20 },
      device: 'all',
      generatedAt: now,
      live: { activeNow: 5, playingNow: 3, activeWindowMinutes: 15, byDevice: { web: 3, android: 2 }, activeUsers: [], playingUsers: [] },
      activityWindow: { windowMs: 3600000, uniqueUsers: 12, eventCount: 42, byDevice: { web: 22, android: 20 }, users: [] },
      catalog: { totalTracks: 412, totalCatalogPlays: 3200, totalNamayehs: 12, namayehViews: 500, namayehLikes: 80, namayehSaves: 20 },
      users: { totalUsers: 124, totalArtists: 18, totalFavorites: 300, totalPlaylists: 45, newInRange: 14, listenHoursLifetime: 486 },
      period: { registrations: 14, logins: 88, dau: 22, plays: 520, listenSeconds: 86400, listenHours: 24, likesAdded: 45, namayehViews: 120 },
      series: [{ date: '2026-12-20', plays: 40, dau: 12, registrations: 2, likesAdded: 5, listenSeconds: 3600, namayehViews: 10 }],
      topTracks: [],
      topNamayehs: [],
      notes: [],
    }), true;
  }

  if (p === '/api/admin/analytics/product/overview') return json(404, { error: 'mocked_absent' }), true;
  if (p.startsWith('/api/admin/analytics/')) return json(200, { series: [], items: [], total: 0, users: [], rows: [] }), true;
  return json(200, { ok: true }), true;
}

const server = http.createServer((req, res) => {
  if (handleMockApi(req, res)) return;
  const reqPath = (req.url || '/').split('?')[0];
  let filePath = path.join(DIST_DIR, reqPath === '/' ? 'index.html' : reqPath);
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_DIR, 'index.html');
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

async function run() {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const browser = await chromium.launch({ executablePath: EXEC_PATH, headless: true, args: ['--no-sandbox'] });

  const consoleErrors: string[] = [];
  const overflows: Array<{ page: string; width: number; scrollWidth: number; innerWidth: number }> = [];

  try {
    for (const [label, width, height] of [['1440', 1440, 900], ['390', 390, 844]] as const) {
      const ctx = await browser.newContext({ viewport: { width, height } });
      const page = await ctx.newPage();
      page.on('console', (m: { type: () => string; text: () => string }) => {
        if (m.type() === 'error') {
          const txt = m.text();
          if (!txt.includes('WebSocket') && !txt.includes('socket.io')) {
            consoleErrors.push(`[${label}] ${txt}`);
          }
        }
      });
      page.on('pageerror', (err: Error) => consoleErrors.push(`[${label}] pageerror: ${err.message}`));

      await page.goto(`${baseUrl}/admin/notifications`, { waitUntil: 'networkidle' });
      await page.waitForSelector('text=اعلان‌ها و پوش چندپلتفرمه', { timeout: 10_000 });
      await page.waitForTimeout(400);

      if (label === '1440') {
        // Test interactive preview + delivery report drawer
        await page.fill('input[placeholder*="محرم"]', 'اعلان آزمایشی پذیرش');
        await page.fill('textarea', 'این متن پیش‌نمایش زنده اعلان است.');
        await page.getByRole('button', { name: 'پیش‌نمایش' }).click();
        await page.getByTitle('گزارش جزئی ارسال').first().click();
        await page.waitForSelector('text=گزارش جزئی تحویل پوش', { timeout: 5_000 });
      }
      await page.screenshot({ path: path.join(ARTIFACTS_DIR, `admin_notifications_${label}.png`), fullPage: true });

      const ovNotif = await page.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        iw: window.innerWidth,
      }));
      if (ovNotif.sw > ovNotif.iw + 2) {
        overflows.push({ page: 'notifications', width, scrollWidth: ovNotif.sw, innerWidth: ovNotif.iw });
      }

      await page.goto(`${baseUrl}/admin/analytics`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(800);
      if (consoleErrors.length) console.log('ANALYTICS_PRE_ERRORS:', consoleErrors);
      await page.waitForSelector('text=هوش شنیداری و علایق', { timeout: 10_000 });
      await page.getByRole('tab', { name: 'هوش شنیداری و علایق' }).click();
      await page.waitForSelector('text=محبوب‌ترین سبک‌ها', { timeout: 5_000 });
      await page.waitForTimeout(300);

      if (label === '1440') {
        await page.fill('input[placeholder*="نام کاربری"]', 'ali_qa');
        await page.getByRole('button', { name: 'بررسی پروفایل' }).click();
        await page.waitForSelector('text=روند رو به رشد', { timeout: 5_000 });
      }
      await page.screenshot({ path: path.join(ARTIFACTS_DIR, `admin_intelligence_${label}.png`), fullPage: true });

      const ovIntel = await page.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        iw: window.innerWidth,
      }));
      if (ovIntel.sw > ovIntel.iw + 2) {
        overflows.push({ page: 'intelligence', width, scrollWidth: ovIntel.sw, innerWidth: ovIntel.iw });
      }

      await ctx.close();
    }

    console.log(JSON.stringify({ consoleErrors, overflows }, null, 2));
    if (consoleErrors.length > 0 || overflows.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error('QA FAILED:', err);
  server.close();
  process.exit(1);
});
