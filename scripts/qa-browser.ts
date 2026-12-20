import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import express from 'express';
import session from 'express-session';
import { Server as SocketIOServer } from 'socket.io';
import { resetTelpatMemoryStore } from '../lib/persistence/telpatStore';
import { buildSocketServerOptions } from '../lib/realtime/socketConfig';
import { registerSocketHandlers } from '../lib/realtime/socketHandlers';
import { registerTelpatRoutes } from '../lib/routes/registerTelpatRoutes';

const require = createRequire(import.meta.url);
const { chromium } = require('/usr/local/share/bun-global/node_modules/playwright');

const CHROMIUM_PATH = '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';
const SHOT_DIR = path.resolve('.aistudio/artifacts/brain/76b5e585-1059-4d8c-99e2-dba783bca3c4');
const LIVE_URL = 'http://127.0.0.1:3000';

type AuditResult = {
  screen: string;
  viewport: string;
  overflow: boolean;
  scrollWidth: number;
  innerWidth: number;
  consoleErrors: string[];
  pageErrors: string[];
  shot?: string;
};

async function auditPage(page: any, screen: string, vpLabel: string, shotName?: string): Promise<AuditResult> {
  await page.waitForTimeout(450);
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    dir: document.documentElement.dir,
    title: document.title,
  }));
  const res: AuditResult = {
    screen,
    viewport: vpLabel,
    overflow: metrics.scrollWidth > metrics.innerWidth + 1,
    scrollWidth: metrics.scrollWidth,
    innerWidth: metrics.innerWidth,
    consoleErrors: [],
    pageErrors: [],
  };
  if (shotName) {
    const file = path.join(SHOT_DIR, shotName);
    await page.screenshot({ path: file, fullPage: false });
    res.shot = shotName;
  }
  return res;
}

function startIsolatedTelpatServer() {
  process.env.TELPAT_STORE = 'memory';
  process.env.SOCKET_RATE_LIMIT_MS = '15';
  resetTelpatMemoryStore();

  const store = {
    appConfig: {
      telpatMaxOpenRooms: 10,
      publicTelpatDiscoveryEnabled: true,
      bannerEnabled: false,
    },
    saveAppConfig: async () => {},
    saveAppConfigAsync: async () => {},
    incrementListeningDuration: async () => {},
    getAppDocument: async () => null,
    saveAppDocument: async () => {},
  } as any;

  const app = express();
  app.use(express.json());
  const sess = session({
    secret: 'isolated-browser-qa-secret',
    resave: false,
    saveUninitialized: false,
  });
  app.use(sess);

  app.post('/__qa/login', (req, res) => {
    const u = req.body || {};
    (req.session as any).user = {
      username: u.username,
      displayName: u.displayName,
      role: u.isAdmin ? 'owner' : 'user',
      isAdmin: Boolean(u.isAdmin),
      profilePic: null,
    };
    if (u.isAdmin) {
      (req.session as any).admin = true;
      (req.session as any).adminUsername = u.username;
      (req.session as any).adminRole = 'owner';
    }
    req.session.save(() => res.json({ ok: true }));
  });

  app.get('/api/auth/session', (req, res) => {
    const s = req.session as any;
    if (s?.user?.username) {
      res.json({
        authenticated: true,
        user: s.user,
        adminRole: s.admin ? s.adminRole || 'owner' : undefined,
      });
      return;
    }
    res.json({ authenticated: false, user: null });
  });
  app.get('/api/auth/me', (req, res) => {
    const s = req.session as any;
    if (s?.user?.username) {
      res.json({ authenticated: true, user: s.user });
      return;
    }
    res.status(401).json({ authenticated: false });
  });
  app.get('/api/system/loading', (_req, res) => {
    res.json({ progress: 100, stage: 'آماده' });
  });
  app.get('/api/browse/init', (_req, res) => {
    res.json({ ok: true, items: [], folders: [], songs: [], stats: { totalSongs: 0, totalArtists: 0 } });
  });
  app.get('/api/config', (_req, res) => res.json({ ok: true, appConfig: store.appConfig }));
  app.get('/api/app-config', (_req, res) => res.json({ ok: true, ...store.appConfig }));
  app.get('/api/announcements', (_req, res) => res.json([]));
  app.get('/api/notifications', (_req, res) => res.json({ items: [], unreadCount: 0 }));
  app.get('/api/favorites', (_req, res) => res.json([]));
  app.get('/api/playlists', (_req, res) => res.json([]));
  app.get('/api/albums', (_req, res) => res.json([]));
  app.get('/api/public-playlists', (_req, res) => res.json([]));
  app.get('/api/users', (_req, res) => res.json([]));
  app.get('/api/admin/config', (_req, res) => res.json(store.appConfig));
  app.get('/api/admin/storage-info', (_req, res) => res.json({ ok: true, total: 0, used: 0 }));
  app.get('/api/admin/feedback', (_req, res) => res.json([]));
  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  const adminAuth: express.RequestHandler = (req, res, next) => {
    if ((req.session as any)?.admin) return next();
    res.status(403).json({ message: 'Forbidden' });
  };

  const server = http.createServer(app);
  const io = new SocketIOServer(server, buildSocketServerOptions(['localhost', '127.0.0.1']));
  io.engine.use((req: any, res: any, next: any) => sess(req, res, next));
  const telpat = registerSocketHandlers(io, { store, getMusicIndex: () => [] });
  registerTelpatRoutes(app, { store, adminAuthenticate: adminAuth, ownerAuthenticate: adminAuth, telpat });

  const distDir = path.resolve('dist');
  app.use(express.static(distDir));
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io')) return next();
    res.sendFile(path.join(distDir, 'index.html'));
  });

  return new Promise<{ baseUrl: string; close: () => Promise<void> }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const a = server.address() as any;
      resolve({
        baseUrl: `http://127.0.0.1:${a.port}`,
        close: async () => {
          telpat.cleanupTimers();
          io.close();
          await new Promise<void>((r) => server.close(() => r()));
        },
      });
    });
  });
}

async function main() {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const browser = await chromium.launch({
    headless: true,
    executablePath: CHROMIUM_PATH,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });

  const results: AuditResult[] = [];
  const interactions: Array<{ step: string; ok: boolean; detail?: string }> = [];
  const record = (step: string, ok: boolean, detail?: string) => {
    interactions.push({ step, ok, detail });
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${step}${detail ? ` — ${detail}` : ''}`);
  };

  let iso: Awaited<ReturnType<typeof startIsolatedTelpatServer>> | null = null;

  try {
    console.log('=== PART A: Live Khime Dev Server (http://127.0.0.1:3000) ===');
    const liveViewports = [
      { label: 'desktop', width: 1440, height: 900 },
      { label: 'tablet', width: 768, height: 1024 },
      { label: 'mobile', width: 390, height: 844 },
    ];

    for (const vp of liveViewports) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      const page = await ctx.newPage();
      const cErrs: string[] = [];
      const pErrs: string[] = [];
      page.on('console', (m: any) => {
        if (m.type() === 'error') cErrs.push(m.text());
      });
      page.on('pageerror', (e: any) => pErrs.push(e.message));

      await page.goto(LIVE_URL, { waitUntil: 'domcontentloaded', timeout: 15000 });
      await page.waitForTimeout(1500);
      const rHome = await auditPage(page, 'home', vp.label, `qa_${vp.label}_home.png`);
      rHome.consoleErrors = cErrs.slice(0, 5);
      rHome.pageErrors = pErrs.slice(0, 5);
      results.push(rHome);

      if (vp.label === 'desktop') {
        const dirOk = await page.evaluate(() => document.documentElement.dir === 'rtl');
        const manifestHref = await page.evaluate(
          () => document.querySelector('link[rel="manifest"]')?.getAttribute('href') || '',
        );
        record('Live Home RTL dir="rtl"', dirOk, dirOk ? 'rtl' : 'not rtl');
        record('Live PWA manifest linked', Boolean(manifestHref), manifestHref || 'missing');

        await page.goto(`${LIVE_URL}/search`, { waitUntil: 'domcontentloaded', timeout: 15000 });
        await page.waitForTimeout(900);
        results.push(await auditPage(page, 'search', vp.label, 'qa_desktop_search.png'));

        await page.goto(`${LIVE_URL}/admin`, { waitUntil: 'domcontentloaded', timeout: 15000 });
        await page.waitForTimeout(900);
        results.push(await auditPage(page, 'admin_gate', vp.label, 'qa_desktop_admin_gate.png'));
        const adminGateVisible = await page.locator('input[type="password"]').first().isVisible().catch(() => false);
        record('Live /admin shows login gate when unauthenticated', adminGateVisible);
      }

      if (vp.label === 'desktop' || vp.label === 'mobile') {
        await page.goto(`${LIVE_URL}/telpat`, { waitUntil: 'domcontentloaded', timeout: 15000 });
        await page.waitForTimeout(900);
        results.push(await auditPage(page, 'telpat_guest', vp.label, `qa_${vp.label}_telpat_guest.png`));
      }

      await ctx.close();
    }

    console.log('\n=== PART B: Interactive Multi-User Telpat QA (isolated real dist/ server) ===');
    iso = await startIsolatedTelpatServer();
    console.log(`Isolated QA server running at ${iso.baseUrl}`);

    const loginCtx = async (
      user: { username: string; displayName: string; isAdmin?: boolean },
      viewport: { width: number; height: number },
    ) => {
      const ctx = await browser.newContext({ viewport });
      const page = await ctx.newPage();
      const cErrs: string[] = [];
      const pErrs: string[] = [];
      page.on('console', (m: any) => {
        if (m.type() === 'error') {
          const txt = m.text();
          // Ignore harmless missing optional assets on isolated stub server
          if (!txt.includes('404 (Not Found)') && !txt.includes('Failed to load resource: the server responded with a status of 404')) {
            cErrs.push(txt);
          }
        }
      });
      page.on('pageerror', (e: any) => pErrs.push(e.message));
      await page.goto(`${iso!.baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 15000 });
      await page.evaluate(async (u) => {
        await fetch('/__qa/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(u),
        });
      }, user);
      return { ctx, page, cErrs, pErrs };
    };

    const host = await loginCtx({ username: 'ali', displayName: 'علی میزبان' }, { width: 1440, height: 900 });
    const guest = await loginCtx({ username: 'reza', displayName: 'رضا شنونده' }, { width: 1440, height: 900 });
    const admin = await loginCtx({ username: 'mod', displayName: 'مدیر کل', isAdmin: true }, { width: 1440, height: 900 });

    // Host opens Telpat lobby
    await host.page.goto(`${iso.baseUrl}/telpat`, { waitUntil: 'domcontentloaded' });
    await host.page.waitForFunction(() => !document.body.innerText.includes('در حال آماده‌سازی'), null, { timeout: 12000 }).catch(() => {});
    await host.page.waitForTimeout(900);
    // Open Telpat lobby modal if not already open
    const startBtn = host.page.getByRole('button', { name: /شروع تِلپَت جدید/ }).first();
    if (!(await startBtn.isVisible().catch(() => false))) {
      const openLobbyBtn = host.page.getByRole('button', { name: /باز کردن تِلپَت|تِلپَت/ }).first();
      if (await openLobbyBtn.isVisible().catch(() => false)) {
        await openLobbyBtn.click();
        await host.page.waitForTimeout(700);
      }
    }
    const lobbyVisible = await host.page.locator('#telpat-lobby-title').isVisible().catch(() => false);
    record('Host opens Telpat lobby modal (empty state)', lobbyVisible);
    results.push(await auditPage(host.page, 'telpat_lobby', 'desktop', 'qa_telpat_lobby.png'));

    // Test invalid invite code error state inside lobby
    const codeInput = host.page.locator('input[aria-label="کد اتاق تِلپَت"]');
    if (await codeInput.isVisible().catch(() => false)) {
      await codeInput.fill('BADCODE123');
      const joinCodeBtn = host.page.getByRole('button', { name: /بررسی و ورود|ورود با کد|پیوستن/ }).first();
      if (await joinCodeBtn.isVisible().catch(() => false)) {
        await joinCodeBtn.click();
        await host.page.waitForTimeout(600);
      }
      await codeInput.fill('');
    }

    // Create public room as Host
    let roomCode = '';
    if (await startBtn.isVisible().catch(() => false)) {
      await startBtn.click();
      await host.page.waitForTimeout(1200);
    }
    const bodyTextHost = await host.page.locator('body').innerText();
    const codeMatch = bodyTextHost.match(/\b[0-9A-F]{12}\b/);
    roomCode = codeMatch ? codeMatch[0] : '';
    record('Host creates active public Telpat room (12-char code)', Boolean(roomCode), roomCode || 'not found');
    results.push(await auditPage(host.page, 'telpat_host_room', 'desktop', 'qa_telpat_host_desktop.png'));

    // Tablet & Mobile screenshots of active Host room
    await host.page.setViewportSize({ width: 768, height: 1024 });
    results.push(await auditPage(host.page, 'telpat_host_room', 'tablet', 'qa_telpat_host_tablet.png'));
    await host.page.setViewportSize({ width: 390, height: 844 });
    results.push(await auditPage(host.page, 'telpat_host_room', 'mobile', 'qa_telpat_host_mobile.png'));
    await host.page.setViewportSize({ width: 1440, height: 900 });

    // Guest joins via invite code preview
    if (roomCode) {
      await guest.page.goto(`${iso.baseUrl}/telpat`, { waitUntil: 'domcontentloaded' });
      await guest.page.waitForFunction(() => !document.body.innerText.includes('در حال آماده‌سازی'), null, { timeout: 12000 }).catch(() => {});
      await guest.page.waitForTimeout(900);
      const guestStart = guest.page.getByRole('button', { name: /شروع تِلپَت جدید/ }).first();
      if (!(await guestStart.isVisible().catch(() => false))) {
        const openBtn = guest.page.getByRole('button', { name: /باز کردن تِلپَت|تِلپَت/ }).first();
        if (await openBtn.isVisible().catch(() => false)) {
          await openBtn.click();
          await guest.page.waitForTimeout(700);
        }
      }
      const gInput = guest.page.locator('input[aria-label="کد اتاق تِلپَت"]');
      if (await gInput.isVisible().catch(() => false)) {
        await gInput.fill(roomCode);
        await guest.page.waitForTimeout(300);
        // Click join button inside code form
        const submitJoin = guest.page.locator('form').filter({ has: gInput }).locator('button[type="submit"]').first();
        if (await submitJoin.isVisible().catch(() => false)) {
          await submitJoin.click();
          await guest.page.waitForTimeout(1200);
        }
      }
      const guestBody = await guest.page.locator('body').innerText();
      const guestInRoom = guestBody.includes(roomCode);
      record('Participant joins room via 12-char invite code', guestInRoom, roomCode);
      results.push(await auditPage(guest.page, 'telpat_participant_room', 'desktop', 'qa_telpat_participant_desktop.png'));

      // Chat test from participant -> visible in host
      const chatInputGuest = guest.page.locator('input[placeholder*="پیام"], textarea[placeholder*="پیام"]').first();
      if (await chatInputGuest.isVisible().catch(() => false)) {
        await chatInputGuest.fill('سلام علی، صدای تِلپَت عالیه!');
        await chatInputGuest.press('Enter');
        await host.page.waitForTimeout(900);
        const hostSawMsg = (await host.page.locator('body').innerText()).includes('سلام علی، صدای تِلپَت عالیه!');
        record('Real-time chat message syncs from participant to host', hostSawMsg);
        if (hostSawMsg) {
          results.push(await auditPage(host.page, 'telpat_chat_active', 'desktop', 'qa_telpat_chat_desktop.png'));
        }
      } else {
        record('Real-time chat input located on participant room', false, 'chat input not visible');
      }

      // Admin Telpat panel check (nested under گزارش‌ها و ارتباطات group)
      await admin.page.goto(`${iso.baseUrl}/admin`, { waitUntil: 'domcontentloaded' });
      await admin.page.waitForFunction(() => !document.body.innerText.includes('در حال آماده‌سازی'), null, { timeout: 12000 }).catch(() => {});
      await admin.page.waitForTimeout(1000);
      const navGroup = admin.page.locator('button:has-text("گزارش‌ها و ارتباطات"):visible').first();
      if (await navGroup.isVisible().catch(() => false)) {
        await navGroup.click();
        await admin.page.waitForTimeout(500);
      }
      const telpatTab = admin.page.locator('button:has-text("تِلپَت زنده"):visible').first();
      await telpatTab.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
      if (await telpatTab.isVisible().catch(() => false)) {
        await telpatTab.click();
        await admin.page.waitForTimeout(1200);
      }
      const adminBody = await admin.page.locator('body').innerText();
      const adminSeesRoom = adminBody.includes(roomCode);
      record('Admin Telpat panel lists live active room', adminSeesRoom, roomCode);
      results.push(await auditPage(admin.page, 'admin_telpat', 'desktop', 'qa_admin_telpat_desktop.png'));

      await admin.page.setViewportSize({ width: 390, height: 844 });
      results.push(await auditPage(admin.page, 'admin_telpat', 'mobile', 'qa_admin_telpat_mobile.png'));
      await admin.page.setViewportSize({ width: 1440, height: 900 });

      // Force-close room via Admin API and confirm BOTH host and participant exit cleanly
      const closeResp = await admin.page.evaluate(async (code) => {
        const r = await fetch(`/api/admin/spotify-jams/rooms/${code}/close`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Khime-Client': 'web', 'X-Requested-With': 'XMLHttpRequest' },
          body: JSON.stringify({ reason: 'پایان بررسی خودکار مرورگر' }),
        });
        return r.status;
      }, roomCode);
      await host.page.waitForTimeout(1000);
      await guest.page.waitForTimeout(500);
      const hostClosed = (await host.page.locator('body').innerText()).includes('در اتاق تِلپَت فعالی نیستید');
      const guestClosed = (await guest.page.locator('body').innerText()).includes('در اتاق تِلپَت فعالی نیستید');
      record('Admin force-close returns 200 and exits host + participant cleanly', closeResp === 200 && hostClosed && guestClosed, `status=${closeResp} host=${hostClosed} guest=${guestClosed}`);
    }

    if (host.pErrs.length > 0 || guest.pErrs.length > 0 || admin.pErrs.length > 0) {
      console.log('\nPage errors during interactive QA:', { host: host.pErrs, guest: guest.pErrs, admin: admin.pErrs });
    }
    if (host.cErrs.length > 0 || guest.cErrs.length > 0 || admin.cErrs.length > 0) {
      console.log('\nConsole errors during interactive QA:', {
        host: host.cErrs.slice(0, 5),
        guest: guest.cErrs.slice(0, 5),
        admin: admin.cErrs.slice(0, 5),
      });
    }

    await host.ctx.close();
    await guest.ctx.close();
    await admin.ctx.close();

    console.log('\n=== SUMMARY ===');
    const overflows = results.filter((r) => r.overflow);
    console.log(`Screens captured: ${results.filter((r) => r.shot).length}`);
    console.log(`Horizontal overflows: ${overflows.length}`);
    for (const r of overflows) {
      console.log(`  OVERFLOW  ${r.screen} [${r.viewport}] scrollWidth=${r.scrollWidth} > innerWidth=${r.innerWidth}`);
    }
    const failedPageErrs = results.filter((r) => r.pageErrors.length > 0);
    console.log(`Screens with pageErrors: ${failedPageErrs.length}`);
    for (const r of failedPageErrs) {
      console.log(`  PAGEERROR ${r.screen} [${r.viewport}]:`, r.pageErrors);
    }
    fs.writeFileSync(path.join(SHOT_DIR, 'qa_report.json'), JSON.stringify({ results, interactions }, null, 2));
  } finally {
    if (iso) await iso.close();
    await browser.close();
  }
}

main().catch((err) => {
  console.error('[qa-browser] FAILED:', err);
  process.exit(1);
});
