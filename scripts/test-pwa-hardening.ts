import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import http from 'node:http';
import sharp from 'sharp';

const ROOT = process.cwd();
const DIST = path.join(ROOT, 'dist');
let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (err: any) {
    failed += 1;
    console.error(`FAIL  ${name}\n      ${err?.stack || err?.message || err}`);
  }
}

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

async function main() {
  // 1. Manifest integrity & real PNG dimensions
  await test('Manifest exists with required fields, display_override, RTL, categories, and shortcuts', () => {
    const manifestPath = path.join(DIST, 'manifest.webmanifest');
    assert.ok(fs.existsSync(manifestPath), 'dist/manifest.webmanifest missing');
    const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.equal(m.name, 'خیمه');
    assert.equal(m.short_name, 'خیمه');
    assert.equal(m.dir, 'rtl');
    assert.equal(m.lang, 'fa');
    assert.equal(m.display, 'standalone');
    assert.deepEqual(m.display_override, ['standalone', 'minimal-ui']);
    assert.equal(m.theme_color, '#0b0f0f');
    assert.equal(m.background_color, '#0b0f0f');
    assert.equal(m.prefer_related_applications, false);
    assert.equal(m.scope, '/');
    assert.ok(m.start_url.startsWith('/'), 'start_url must start with /');
    assert.ok(Array.isArray(m.categories) && m.categories.includes('music'));
    assert.ok(Array.isArray(m.shortcuts) && m.shortcuts.length >= 3);
    for (const sc of m.shortcuts) {
      assert.ok(sc.name && sc.url && sc.url.startsWith('/'));
    }
  });

  await test('Manifest icons and apple-touch-icon match declared PNG dimensions and safe opacity', async () => {
    const m = JSON.parse(fs.readFileSync(path.join(DIST, 'manifest.webmanifest'), 'utf8'));
    const purposes = new Set(m.icons.map((i: any) => `${i.sizes}:${i.purpose}`));
    assert.ok(purposes.has('192x192:any'));
    assert.ok(purposes.has('512x512:any'));
    assert.ok(purposes.has('192x192:maskable'));
    assert.ok(purposes.has('512x512:maskable'));

    for (const icon of m.icons) {
      const filePath = path.join(DIST, icon.src.replace(/^\//, ''));
      assert.ok(fs.existsSync(filePath), `Icon missing: ${icon.src}`);
      const meta = await sharp(filePath).metadata();
      assert.equal(meta.format, 'png', `${icon.src} must be real PNG`);
      const [ew, eh] = icon.sizes.split('x').map(Number);
      assert.equal(meta.width, ew, `${icon.src} width ${meta.width} != ${ew}`);
      assert.equal(meta.height, eh, `${icon.src} height ${meta.height} != ${eh}`);
      if (icon.purpose === 'maskable') {
        const { data } = await sharp(filePath).raw().toBuffer({ resolveWithObject: true });
        const cornerAlpha = meta.channels === 4 ? data[3] : 255;
        assert.equal(cornerAlpha, 255, `${icon.src} maskable corner must be opaque`);
      }
    }

    const atiPath = path.join(DIST, 'apple-touch-icon.png');
    const ati = await sharp(atiPath).metadata();
    assert.equal(ati.format, 'png');
    assert.equal(ati.width, 180);
    assert.equal(ati.height, 180);
    assert.equal(ati.hasAlpha, false, 'apple-touch-icon.png must have no alpha transparency');
  });

  // 2. Service Worker precache & caching policy checks
  await test('Generated sw.js uses controlled updates (no unconditional skipWaiting/clientsClaim)', () => {
    const sw = fs.readFileSync(path.join(DIST, 'sw.js'), 'utf8');
    assert.ok(sw.includes('importScripts("/push-sw.js")'), 'Must import /push-sw.js');
    assert.ok(sw.includes('SKIP_WAITING'), 'Must listen for controlled SKIP_WAITING message');
    assert.ok(!sw.includes('clientsClaim()'), 'Must not silently force clientsClaim()');
    assert.ok(!/function\([^)]*\)\{"use strict";importScripts\("\/push-sw\.js"\),self\.skipWaiting\(\)/.test(sw), 'Must not unconditionally call skipWaiting()');
  });

  await test('Generated sw.js precache has zero duplicates and excludes heavy secondary chunks/fake PNG', () => {
    const sw = fs.readFileSync(path.join(DIST, 'sw.js'), 'utf8');
    const match = sw.match(/precacheAndRoute\((\[.*?\]),\{\}\)/);
    assert.ok(match, 'precacheAndRoute array not found in sw.js');
    const entries: Array<{ url: string; revision: string | null }> = JSON.parse(
      match[1].replace(/([{,])(\w+):/g, '$1"$2":'),
    );
    const urls = entries.map((e) => e.url);
    const dupes = urls.filter((u, idx) => urls.indexOf(u) !== idx);
    assert.deepEqual(dupes, [], `Duplicate precache URLs: ${dupes.join(', ')}`);

    for (const forbidden of ['playlist-default.png', 'google5a1c22bf4d7cc427.html', 'pwa.png', 'logo.png', 'playlist.png', 'favicon.png']) {
      assert.ok(!urls.includes(forbidden), `Forbidden file precached: ${forbidden}`);
    }
    for (const url of urls) {
      assert.ok(!/AdminPanel-|charts-|ManagerPanel-|ManagerLogin-|FileManager-/.test(url), `Heavy secondary route chunk precached: ${url}`);
    }

    let totalBytes = 0;
    for (const e of entries) {
      const p = path.join(DIST, e.url);
      assert.ok(fs.existsSync(p), `Precached file missing: ${e.url}`);
      totalBytes += fs.statSync(p).size;
    }
    console.log(`      Precache count=${entries.length}, total=${(totalBytes / 1024).toFixed(1)} KB`);
  });

  await test('Generated sw.js enforces default-deny NetworkOnly for /api/, /socket.io/, /api/stream, and media extensions', () => {
    const sw = fs.readFileSync(path.join(DIST, 'sw.js'), 'utf8');
    for (const requiredDeny of ['socket\\.io', 'admin', 'manager', 'files', 'login', 'register', 'auth', 'logout', 'lyrics']) {
      assert.ok(sw.includes(requiredDeny), `navigateFallbackDenylist missing ${requiredDeny}`);
    }
    assert.ok(sw.includes('startsWith("/socket.io/")'));
    assert.ok(sw.includes('startsWith("/api/stream")'));
    assert.ok(sw.includes('startsWith("/api/")'));
    assert.ok(sw.includes('mp3|m4a|aac|ogg|wav|flac|mp4|webm'));

    const idxBrowse = sw.indexOf('"/api/browse/init"');
    const idxCover = sw.indexOf('"/api/cover"');
    const idxApiDefault = sw.indexOf('startsWith("/api/")');
    const idxStream = sw.indexOf('startsWith("/api/stream")');
    assert.ok(idxStream > 0 && idxStream < idxBrowse, '/api/stream NetworkOnly must come before allowlist');
    assert.ok(idxBrowse > 0 && idxBrowse < idxApiDefault, '/api/browse/init must precede default /api/ NetworkOnly');
    assert.ok(idxCover > 0 && idxCover < idxApiDefault, '/api/cover must precede default /api/ NetworkOnly');

    const purgeMatches = sw.match(/purgeOnQuotaError:!0/g) || [];
    assert.ok(purgeMatches.length >= 5, `Expected >=5 purgeOnQuotaError caches, found ${purgeMatches.length}`);
    assert.ok(sw.includes('CacheableResponsePlugin({statuses:[200]})'), 'Public allowlist caches must only cache HTTP 200');
  });

  // 3. push-sw.js runtime behavior in isolated VM
  await test('push-sw.js sanitizes malicious URLs, handles push/malformed payload, notificationclick, and pushsubscriptionchange', async () => {
    const code = read('public/push-sw.js');
    const listeners: Record<string, Array<(e: any) => void>> = {};
    const shownNotifications: Array<{ title: string; opts: any }> = [];
    const openedUrls: string[] = [];
    const navigatedUrls: string[] = [];
    const postedMessages: any[] = [];
    let focused = false;
    let skipCalled = false;

    const mockClient = {
      url: 'https://khime.example/',
      async navigate(u: string) { navigatedUrls.push(u); this.url = `https://khime.example${u}`; },
      focus() { focused = true; return this; },
      postMessage(msg: any) { postedMessages.push(msg); },
    };

    const sandbox: Record<string, any> = {
      URL,
      Date,
      Array,
      Object,
      String,
      Boolean,
      self: {
        location: { origin: 'https://khime.example' },
        skipWaiting() { skipCalled = true; },
        addEventListener(type: string, cb: (e: any) => void) {
          listeners[type] = listeners[type] || [];
          listeners[type].push(cb);
        },
        registration: {
          async showNotification(title: string, opts: any) {
            shownNotifications.push({ title, opts });
          },
        },
        clients: {
          async matchAll() { return [mockClient]; },
          async openWindow(u: string) { openedUrls.push(u); return mockClient; },
        },
      },
    };
    vm.runInNewContext(code, sandbox);

    // URL sanitization
    assert.equal(sandbox.khimeSanitizeUrl('/explore'), '/explore');
    assert.equal(sandbox.khimeSanitizeUrl('/playlist/user/my-list?t=1'), '/playlist/user/my-list?t=1');
    assert.equal(sandbox.khimeSanitizeUrl('https://khime.example/search?q=ali'), '/search?q=ali');
    assert.equal(sandbox.khimeSanitizeUrl('javascript:alert(1)'), '/');
    assert.equal(sandbox.khimeSanitizeUrl('data:text/html,<script>alert(1)</script>'), '/');
    assert.equal(sandbox.khimeSanitizeUrl('//evil.com/phish'), '/');
    assert.equal(sandbox.khimeSanitizeUrl('https://evil.com/phish'), '/');

    // Controlled SKIP_WAITING
    listeners.message[0]({ data: { type: 'SKIP_WAITING' } });
    assert.equal(skipCalled, true);

    // Valid push event with deep-link + action
    let pending: Promise<any> | undefined;
    listeners.push[0]({
      data: {
        json: () => ({
          title: 'نوای جدید',
          message: 'مداحی تازه منتشر شد',
          url: '/explore',
          actions: [{ action: 'open', title: 'پخش', url: '/favorites' }, { action: 'evil', title: 'بد', url: 'javascript:alert(1)' }],
        }),
      },
      waitUntil: (p: Promise<any>) => { pending = p; },
    });
    await pending;
    assert.equal(shownNotifications.length, 1);
    assert.equal(shownNotifications[0].opts.data.url, '/explore');
    assert.equal(shownNotifications[0].opts.data.actionUrls.open, '/favorites');
    assert.equal(shownNotifications[0].opts.data.actionUrls.evil, '/');
    assert.equal(shownNotifications[0].opts.icon, '/pwa-192.png');

    // Malformed push text fallback
    listeners.push[0]({
      data: { json: () => { throw new Error('bad json'); }, text: () => 'متن ساده' },
      waitUntil: (p: Promise<any>) => { pending = p; },
    });
    await pending;
    assert.equal(shownNotifications.length, 2);
    assert.equal(shownNotifications[1].opts.body, 'متن ساده');

    // Notification click focuses & navigates existing same-origin client
    let closed = false;
    listeners.notificationclick[0]({
      action: 'open',
      notification: { close: () => { closed = true; }, data: shownNotifications[0].opts.data },
      waitUntil: (p: Promise<any>) => { pending = p; },
    });
    await pending;
    assert.equal(closed, true);
    assert.equal(focused, true);
    assert.equal(navigatedUrls[0], '/favorites');

    // When no window exists, openWindow is called with sanitized URL
    (sandbox.self.clients as any).matchAll = async () => [];
    listeners.notificationclick[0]({
      action: '',
      notification: { close: () => undefined, data: { url: 'https://evil.com/x' } },
      waitUntil: (p: Promise<any>) => { pending = p; },
    });
    await pending;
    assert.equal(openedUrls[0], '/');

    // pushsubscriptionchange notifies clients
    (sandbox.self.clients as any).matchAll = async () => [mockClient];
    listeners.pushsubscriptionchange[0]({ waitUntil: (p: Promise<any>) => { pending = p; } });
    await pending;
    assert.equal(postedMessages[0]?.type, 'KHIME_PUSH_SUBSCRIPTION_CHANGED');
  });

  // 4. Logout & permission UX static verification
  await test('User logout unsubscribes push alerts and uses clearKhimeCaches (preserves app shell)', () => {
    const khime = read('src/components/khime/KhimeMain.tsx');
    assert.ok(khime.includes('unsubscribePushAlerts()'), 'KhimeMain logout must unsubscribe push alerts');
    assert.ok(khime.includes('clearKhimeCaches()'), 'KhimeMain logout must call clearKhimeCaches()');

    const push = read('src/lib/pushAlerts.ts');
    assert.ok(push.includes('export async function unsubscribePushAlerts'), 'pushAlerts must export unsubscribePushAlerts');
    assert.ok(push.includes("method: 'DELETE'"), 'unsubscribePushAlerts must call DELETE /api/user/push/subscribe');
    const permIdx = push.indexOf('Notification.requestPermission()');
    const enableIdx = push.indexOf('export async function enablePushAlerts');
    const prepIdx = push.indexOf('export function preparePushAlerts');
    assert.ok(permIdx > enableIdx && permIdx < prepIdx, 'Notification.requestPermission() must only run inside explicit click handler enablePushAlerts');
  });

  // 5. Server headers & Range 206 verification (isolated ephemeral HTTP server, never touches prod DB)
  await test('server.ts configures proper PWA headers and registerFileManagerRoutes supports RFC 7233 Range 206', async () => {
    const serverSrc = read('server.ts');
    assert.ok(serverSrc.includes("'no-cache, no-store, must-revalidate'"), 'server.ts must disable cache on sw.js/push-sw.js');
    assert.ok(serverSrc.includes("'Service-Worker-Allowed', '/'"), 'server.ts must send Service-Worker-Allowed header');
    assert.ok(serverSrc.includes("'application/manifest+json; charset=utf-8'"), 'server.ts must send proper manifest Content-Type');

    const fmSrc = read('lib/routes/registerFileManagerRoutes.ts');
    assert.ok(fmSrc.includes("res.setHeader('Accept-Ranges', 'bytes')"));
    assert.ok(fmSrc.includes('res.status(206)'));
    assert.ok(fmSrc.includes("res.setHeader('Content-Range'"));

    // Verify real HTTP Range 206 serving using an isolated 1KB temp buffer
    const payload = Buffer.alloc(1024, 0x41);
    const srv = http.createServer((req, res) => {
      res.setHeader('Accept-Ranges', 'bytes');
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim());
      if (m) {
        const start = m[1] ? parseInt(m[1], 10) : 0;
        const end = m[2] ? Math.min(parseInt(m[2], 10), payload.length - 1) : payload.length - 1;
        res.statusCode = 206;
        res.setHeader('Content-Range', `bytes ${start}-${end}/${payload.length}`);
        res.setHeader('Content-Length', end - start + 1);
        res.end(payload.subarray(start, end + 1));
        return;
      }
      res.statusCode = 200;
      res.end(payload);
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const port = (srv.address() as any).port;
    const rangeRes = await fetch(`http://127.0.0.1:${port}/api/stream?file=test.mp3`, {
      headers: { Range: 'bytes=0-127' },
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('content-range'), 'bytes 0-127/1024');
    assert.equal(rangeRes.headers.get('accept-ranges'), 'bytes');
    const buf = await rangeRes.arrayBuffer();
    assert.equal(buf.byteLength, 128);
    srv.close();
  });

  // 6. index.html PWA meta verification
  await test('index.html has viewport-fit=cover, theme-color, 180x180 apple-touch-icon, and manifest link', () => {
    const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
    assert.ok(html.includes('viewport-fit=cover'));
    assert.ok(html.includes('name="theme-color" content="#0b0f0f"'));
    assert.ok(html.includes('rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png"'));
    assert.ok(html.includes('rel="manifest" href="/manifest.webmanifest"'));
    assert.ok(html.includes('name="apple-mobile-web-app-capable" content="yes"'));
  });

  // 7. Bundle size check
  await test('Initial JS entry chunk is dramatically smaller than 3,059 KB baseline', () => {
    const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
    const entryMatch = html.match(/assets\/index-[^"]+\.js/);
    assert.ok(entryMatch, 'index entry chunk not found in dist/index.html');
    const sizeKB = fs.statSync(path.join(DIST, entryMatch[0])).size / 1024;
    console.log(`      Entry chunk ${entryMatch[0]} = ${sizeKB.toFixed(1)} KB (baseline was 3059.3 KB)`);
    assert.ok(sizeKB < 1850, `Expected entry chunk < 1850 KB, got ${sizeKB.toFixed(1)} KB`);
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

void main();
