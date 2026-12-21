import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('/usr/local/share/bun-global/node_modules/playwright');
const EXECUTABLE = '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';
const ARTIFACTS = '/.aistudio/artifacts/brain/8b00dbce-3edd-4768-8937-3a3c2500e4a0';
const DIST = path.resolve(process.cwd(), 'dist');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function startStaticServer(): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];

      // Minimal read-only mock endpoints so isolated QA never touches production DB
      if (urlPath === '/api/system/loading') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ progress: 100, stage: 'آماده' }));
        return;
      }
      if (urlPath === '/api/auth/me' || urlPath === '/api/user/me') {
        res.writeHead(401, { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      if (urlPath === '/api/browse/init') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' });
        res.end(JSON.stringify({ ok: true, playlists: [], curated: [], tracks: [], artists: [], genres: [], homeSections: [] }));
        return;
      }
      if (urlPath.startsWith('/api/')) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' });
        res.end(JSON.stringify({ ok: true, items: [], tracks: [], playlists: [] }));
        return;
      }

      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      let filePath = path.join(DIST, rel);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(DIST, 'index.html');
      }

      const base = path.basename(filePath);
      const ext = path.extname(filePath).toLowerCase();
      res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
      if (base === 'sw.js' || base === 'push-sw.js' || /^workbox-.*\.js$/.test(base)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Service-Worker-Allowed', '/');
      } else if (base === 'manifest.webmanifest') {
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
      } else if (base === 'index.html') {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
      }
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as any;
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

async function main() {
  const srv = await startStaticServer();
  const browser = await chromium.launch({ executablePath: EXECUTABLE, headless: true });
  const consoleErrors: string[] = [];
  const offlineNetworkErrors: string[] = [];
  let offlinePhase = false;
  const overflows: Array<{ width: number; scrollWidth: number; clientWidth: number }> = [];

  try {
    // Track initial cold load transferred bytes + SW registration
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('console', (msg: any) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (text.includes('401') || text.includes('fonts.g')) return;
        if (offlinePhase && (text.includes('ERR_FAILED') || text.includes('ERR_INTERNET_DISCONNECTED') || text.includes('Failed to fetch'))) {
          offlineNetworkErrors.push(text.slice(0, 80));
          return;
        }
        consoleErrors.push(text);
      }
    });
    page.on('pageerror', (err: any) => consoleErrors.push(err.message));

    let coldBytes = 0;
    let coldRequests = 0;
    let coldJsBytes = 0;
    page.on('response', async (res: any) => {
      try {
        const u = res.url();
        if (!u.startsWith(srv.url)) return;
        const body = await res.body().catch(() => null);
        if (!body) return;
        coldRequests += 1;
        coldBytes += body.length;
        if (u.endsWith('.js')) coldJsBytes += body.length;
      } catch {}
    });

    await page.goto(srv.url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(900);

    // Wait for SW registration & activation + verify active CacheStorage keys
    const swInfo = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return { supported: false };
      const reg = await navigator.serviceWorker.ready;
      const cacheKeys = 'caches' in window ? await caches.keys() : [];
      return {
        supported: true,
        scope: reg.scope,
        active: Boolean(reg.active),
        state: reg.active?.state || null,
        cacheKeys,
        hasManifest: Boolean(document.querySelector('link[rel="manifest"]')),
        hasThemeColor: Boolean(document.querySelector('meta[name="theme-color"]')),
        hasAppleIcon: Boolean(document.querySelector('link[rel="apple-touch-icon"][sizes="180x180"]')),
      };
    });

    console.log('SW_INFO:', JSON.stringify(swInfo));
    console.log(`COLD_LOAD: requests=${coldRequests}, total=${(coldBytes / 1024).toFixed(1)} KB, js=${(coldJsBytes / 1024).toFixed(1)} KB`);

    // Viewport matrix: 320, 390, 768, 1024, 1440, 1920
    const viewports = [
      { width: 320, height: 640, save: 'pwa_mobile_320.png' },
      { width: 390, height: 844, save: 'pwa_mobile_390.png' },
      { width: 768, height: 1024, save: 'pwa_tablet_768.png' },
      { width: 1024, height: 768, save: '' },
      { width: 1440, height: 900, save: 'pwa_desktop_1440.png' },
      { width: 1920, height: 1080, save: 'pwa_wide_1920.png' },
    ];
    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.waitForTimeout(250);
      const dims = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      if (dims.scrollWidth > dims.clientWidth + 1) {
        overflows.push({ width: vp.width, ...dims });
      }
      if (vp.save) {
        await page.screenshot({ path: path.join(ARTIFACTS, vp.save), fullPage: false });
      }
    }

    // Offline reload test (cached app shell + Persian OfflineIndicator + retry button)
    await page.setViewportSize({ width: 390, height: 844 });
    offlinePhase = true;
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    const offlineText = await page.evaluate(() => document.body.innerText);
    const offlineBannerVisible = offlineText.includes('حالت آفلاین');
    const retryBtnVisible = offlineText.includes('تلاش مجدد');
    await page.screenshot({ path: path.join(ARTIFACTS, 'pwa_offline_390.png'), fullPage: false });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(ARTIFACTS, 'pwa_offline_1440.png'), fullPage: false });

    // Reconnect recovery test
    offlinePhase = false;
    await context.setOffline(false);
    await page.waitForTimeout(600);
    const recoveredText = await page.evaluate(() => document.body.innerText);
    const recoveryVisible = recoveredText.includes('اتصال اینترنت برقرار شد');

    console.log('OFFLINE_CHECK:', JSON.stringify({ offlineBannerVisible, retryBtnVisible, recoveryVisible, blockedOfflineApiRequests: offlineNetworkErrors.length }));
    console.log('OVERFLOWS:', JSON.stringify(overflows));
    console.log('ONLINE_CONSOLE_ERRORS:', JSON.stringify(consoleErrors));

    if (!swInfo.active) throw new Error('Service Worker did not activate');
    if (!offlineBannerVisible) throw new Error('Offline banner did not appear after offline reload');
    if (!retryBtnVisible) throw new Error('Retry button missing from offline banner');
    if (!recoveryVisible) throw new Error('Reconnect recovery notice did not appear');
    if (overflows.length > 0) throw new Error(`Horizontal overflows detected: ${JSON.stringify(overflows)}`);
    if (consoleErrors.length > 0) throw new Error(`Console errors detected: ${JSON.stringify(consoleErrors)}`);
  } finally {
    await browser.close();
    await srv.close();
  }
}

void main();
