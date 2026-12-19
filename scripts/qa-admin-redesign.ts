import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('/usr/local/share/bun-global/node_modules/playwright');

const DIST_DIR = path.resolve('dist');
const ARTIFACTS_DIR = path.resolve('.aistudio/artifacts/brain/76b5e585-1059-4d8c-99e2-dba783bca3c4');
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
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

const now = Date.now();
let isAuthed = false;

// Ephemeral QA-only read fixtures (NEVER bundled into app source)
function handleMockApi(req: http.IncomingMessage, res: http.ServerResponse): boolean {
  const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
  const p = urlObj.pathname;
  if (!p.startsWith('/api/')) return false;

  const json = (status: number, body: unknown) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(body));
  };

  if (p === '/api/system/loading') {
    json(200, { progress: 100, ready: true, stage: 'آماده' });
    return true;
  }

  if (p === '/api/admin/login' && req.method === 'POST') {
    isAuthed = true;
    json(200, { ok: true, role: 'owner', username: 'qa_owner' });
    return true;
  }
  if (p === '/api/auth/session' || p === '/api/admin/status' || p === '/api/admin/me' || p === '/api/admin/session') {
    if (!isAuthed) json(200, { authenticated: false });
    else json(200, { authenticated: true, loggedIn: true, role: 'owner', adminRole: 'owner', username: 'qa_owner' });
    return true;
  }
  if (p === '/api/auth/logout' && req.method === 'POST') {
    isAuthed = false;
    json(200, { ok: true });
    return true;
  }
  if (p === '/api/admin/stats') {
    json(200, {
      totalUsers: 14820,
      totalArtists: 142,
      preRegisteredCount: 86,
      onlineNowCount: 38,
      suspendedCount: 4,
      totalPlaylists: 612,
      totalLikes: 94210,
      totalListenHours: 18420,
      totalStorage: 500 * 1024 ** 3,
      freeStorage: 210 * 1024 ** 3,
    });
    return true;
  }
  if (p === '/api/admin/users/stats') {
    json(200, {
      totalUsers: 14820,
      totalArtists: 142,
      preRegisteredCount: 86,
      onlineNowCount: 38,
      suspendedCount: 4,
      totalPlaylists: 612,
      totalLikes: 94210,
      totalListenHours: 18420,
    });
    return true;
  }
  if (p === '/api/admin/users/leaderboard') {
    json(200, {
      topByListenTime: [
        { username: 'ali_rezaei', displayName: 'علی رضایی', totalListenMs: 980 * 60000, listenMinutes: 980, playCount: 418 },
        { username: 'fatemeh_m', displayName: 'فاطمه محمدی', totalListenMs: 510 * 60000, listenMinutes: 510, playCount: 214 },
      ],
      topByPlays: [
        { username: 'ali_rezaei', displayName: 'علی رضایی', totalListenMs: 980 * 60000, listenMinutes: 980, playCount: 418 },
        { username: 'fatemeh_m', displayName: 'فاطمه محمدی', totalListenMs: 510 * 60000, listenMinutes: 510, playCount: 214 },
      ],
    });
    return true;
  }
  if (p === '/api/admin/users') {
    json(200, {
      users: [
        { username: 'ali_rezaei', displayName: 'علی رضایی', mobile: '09123456789', createdAt: now - 86400e3 * 45, lastActiveAt: now - 120000, status: 'active', playCount: 418, likedCount: 39, playlistCount: 6, isOnline: true, listenMinutes: 980 },
        { username: 'fatemeh_m', displayName: 'فاطمه محمدی', mobile: '09121112233', createdAt: now - 86400e3 * 12, lastActiveAt: now - 3600e3 * 4, status: 'active', playCount: 214, likedCount: 18, playlistCount: 3, isOnline: false, listenMinutes: 510 },
        { username: 'mahdi_h', displayName: 'مهدی حسینی', mobile: '09351110022', createdAt: now - 86400e3 * 3, lastActiveAt: now - 86400e3, status: 'suspended', playCount: 12, likedCount: 2, playlistCount: 0, isOnline: false, listenMinutes: 28 },
      ],
      counts: { all: 3, active: 2, suspended: 1, online: 1, preRegistered: 0 },
      total: 3,
      page: 1,
      hasMore: false,
      totalPages: 1,
    });
    return true;
  }
  if (p === '/api/admin/admins') {
    json(200, {
      admins: [
        { username: 'qa_owner', role: 'owner', createdAt: now - 86400e3 * 300 },
        { username: 'editor_ali', role: 'limited', createdAt: now - 86400e3 * 40 },
      ],
    });
    return true;
  }
  if (p === '/api/admin/security/profile') {
    json(200, { username: 'qa_owner', role: 'owner', twoFactorEnabled: false });
    return true;
  }
  if (p === '/api/admin/security/sessions') {
    json(200, {
      sessions: [
        { sid: 'cur-1', username: 'qa_owner', role: 'owner', current: true, lastSeenAt: now - 10000, expiresAt: now + 86400e3 },
        { sid: 'oth-2', username: 'editor_ali', role: 'limited', current: false, lastSeenAt: now - 3600e3 * 5, expiresAt: now + 86400e3 },
      ],
    });
    return true;
  }
  if (p === '/api/admin/capacity' || p === '/api/admin/online-users' || p === '/api/admin/system-stats' || p === '/api/admin/health-timeline') {
    const samples = [
      { t: now - 60000, rss: 410 * 1024 * 1024, heapUsed: 180 * 1024 * 1024, onlineSockets: 38, activeRooms: 4, rssVsMachine: 0.1 },
      { t: now - 30000, rss: 412 * 1024 * 1024, heapUsed: 182 * 1024 * 1024, onlineSockets: 41, activeRooms: 5, rssVsMachine: 0.101 },
    ];
    json(200, {
      onlineUsers: [
        { socketId: 's1', username: 'ali_rezaei', displayName: 'علی رضایی', status: 'playing', song: { title: 'یا حسین', artist: 'محمود کریمی' }, ip: '185.120.4.12' },
        { socketId: 's2', username: 'hossein_n', displayName: 'حسین نوری', status: 'idle', song: null, ip: '5.112.90.4' },
      ],
      users: [
        { socketId: 's1', username: 'ali_rezaei', displayName: 'علی رضایی', status: 'playing', song: { title: 'یا حسین', artist: 'محمود کریمی' }, ip: '185.120.4.12' },
      ],
      memory: { used: 412 * 1024 * 1024, total: 4096 * 1024 * 1024, usagePercent: 10.1 },
      cpu: { usagePercent: 18 },
      healthSamples: samples,
      samples,
      node: { rss: 412 * 1024 * 1024, heapUsed: 182 * 1024 * 1024, heapTotal: 256 * 1024 * 1024, uptimeSec: 86400 * 3 },
      process: { rssBytes: 412 * 1024 * 1024, heapUsedBytes: 182 * 1024 * 1024, uptimeSec: 86400 * 3 },
      host: { totalMemBytes: 4096 * 1024 * 1024, freeMemBytes: 2200 * 1024 * 1024, cpus: 4, loadAvg: [0.42, 0.38, 0.35] },
      sockets: { online: 38, activeRooms: 4 },
      telpat: { activeRooms: 4, participants: 19 },
    });
    return true;
  }
  if (p === '/api/admin/lyrics-count') {
    json(200, { totalEntries: 318 });
    return true;
  }
  if (p === '/api/admin/monitoring') {
    json(200, {
      cpu: { currentLoad: 24 },
      mem: { active: 1.8 * 1024 ** 3, used: 1.8 * 1024 ** 3, total: 4 * 1024 ** 3 },
      fsSize: [{ use: 58 }],
      network: [{ rx_sec: 420 * 1024 }],
      topMemProcesses: [
        { name: 'node server.ts', port: 3000, mem: 18.4 },
        { name: 'mongod', port: 27017, mem: 22.1 },
        { name: 'redis-server', port: 6379, mem: 2.3 },
      ],
    });
    return true;
  }
  if (p === '/api/admin/request-metrics') {
    json(200, {
      totals: {
        total: 128450,
        byCategory: { music: 54200, cover: 31200, playlist: 18400, auth: 6100, user: 9200, namayeh: 5100, lyrics: 3250, admin: 1000 },
      },
      topPathsAll: [
        { path: '/api/music', category: 'music', count: 38100 },
        { path: '/api/cover', category: 'cover', count: 31200 },
        { path: '/api/suggestions', category: 'playlist', count: 14900 },
      ],
      days: [
        { date: '2026-12-18', row: { total: 10420, byCategory: { music: 4410, cover: 2510, playlist: 1520, namayeh: 410, user: 780 } } },
        { date: '2026-12-17', row: { total: 9810, byCategory: { music: 4120, cover: 2380, playlist: 1410, namayeh: 390, user: 710 } } },
      ],
    });
    return true;
  }
  if (p === '/api/admin/readiness') {
    json(200, {
      score: { passed: 7, total: 8 },
      items: [
        { id: 'jwt_secret', ok: true, label: 'JWT Secret configured', hint: 'Strong secret active' },
        { id: 'mongo_tls', ok: true, label: 'MongoDB connected', hint: 'Replica healthy' },
        { id: 'redis_cache', ok: false, label: 'Redis fallback mode', hint: 'Configure REDIS_URL for multi-instance' },
      ],
    });
    return true;
  }
  if (p === '/api/admin/feedback') {
    json(200, {
      entries: [
        { id: 'fb1', username: 'ali_rezaei', displayName: 'علی رضایی', message: 'سرعت پخش و ظاهر جدید بسیار عالی شده است.', createdAt: now - 3600e3, seen: false },
        { id: 'fb2', username: 'fatemeh_m', displayName: 'فاطمه محمدی', message: 'لطفاً آرشیو شب‌های قدر را کامل‌تر کنید.', createdAt: now - 86400e3, seen: true },
      ],
    });
    return true;
  }
  if (p === '/api/admin/notifications') {
    json(200, {
      notifications: [
        { id: 'n1', title: 'آرشیو جدید محرم', message: 'مجموعه کامل نواهای منتخب محرم اضافه شد.', type: 'success', timestamp: now - 7200e3 },
        { id: 'n2', title: 'به‌روزرسانی سرویس', message: 'سرویس هم‌شنوی تِلپَت با پایداری بیشتر فعال است.', type: 'info', timestamp: now - 86400e3 },
      ],
    });
    return true;
  }
  if (p === '/api/admin/spotify-jams/rooms') {
    json(200, {
      rooms: [
        {
          id: 'room-1',
          code: 'KHM123456789',
          title: 'روضه شب جمعه',
          hostName: 'علی رضایی',
          hostUsername: 'ali_rezaei',
          visibility: 'public',
          controlPolicy: 'host_only',
          participantsCount: 4,
          participantCount: 4,
          connectedCount: 4,
          idleTimeMs: 42000,
          queueLength: 3,
          status: 'playing',
          currentTrack: 'یا حسین',
          currentArtist: 'محمود کریمی',
          currentTrackTitle: 'یا حسین',
          currentTrackArtist: 'محمود کریمی',
          createdAt: now - 1800e3,
        },
        {
          id: 'room-2',
          code: 'TEL987654321',
          title: 'مناجات شعبانیه',
          hostName: 'مهدی حسینی',
          hostUsername: 'mahdi_h',
          visibility: 'private',
          controlPolicy: 'everyone',
          participantsCount: 3,
          participantCount: 3,
          connectedCount: 2,
          queueLength: 1,
          status: 'paused',
          currentTrack: 'مناجات امیرالمومنین',
          currentArtist: 'سعید حدادیان',
          currentTrackTitle: 'مناجات امیرالمومنین',
          currentTrackArtist: 'سعید حدادیان',
          createdAt: now - 900e3,
        },
      ],
      capacity: { maxRooms: 10, activeRooms: 2, openSlots: 8 },
      discoveryEnabled: true,
      storageMode: 'memory',
    });
    return true;
  }
  if (p === '/api/admin/spotify-jams/audit') {
    json(200, {
      auditLogs: [
        { action: 'spotify_jam.admin_notify', at: now - 300000, actor: 'qa_owner', roomId: 'room-1', note: 'خوش آمدید' },
      ],
      storageMode: 'memory',
    });
    return true;
  }
  if (p === '/api/admin/telpat/settings' || p === '/api/admin/telpat/overview' || p === '/api/admin/telpat/stats') {
    json(200, {
      ok: true,
      enabled: true,
      publicTelpatDiscoveryEnabled: true,
      maxRooms: 10,
      storageMode: 'memory',
      redisConnected: false,
      activeRoomsCount: 2,
      activeListenersCount: 7,
      rooms: [],
    });
    return true;
  }
  if (p === '/api/admin/logs') {
    json(200, {
      logs: [
        { timestamp: now - 120000, username: 'qa_owner', ip: '127.0.0.1', action: 'upload', details: 'moharam-1405.mp3', userAgent: 'Chrome/131' },
        { timestamp: now - 540000, username: 'editor_ali', ip: '10.0.0.8', action: 'delete', details: 'old-draft.mp3', userAgent: 'Safari/18' },
      ],
    });
    return true;
  }
  if (p === '/api/admin/uploads') {
    json(200, {
      uploads: [
        { fileName: 'user-noheh-01.mp3', title: 'شب عاشورا', artist: 'سعید حدادیان', username: 'ali_rezaei', displayName: 'علی رضایی', sizeBytes: 5.4 * 1024 * 1024, duration: 312, uploadedAt: now - 4000e3 },
      ],
      byDate: { '2026-12-18': { ali_rezaei: 3 }, '2026-12-17': { fatemeh_m: 1 } },
    });
    return true;
  }
  if (p === '/api/admin/donate-link') {
    json(200, { enabled: true, url: 'https://zarinp.al/khime', label: 'حمایت از خیمه' });
    return true;
  }
  if (p === '/api/admin/app-version') {
    json(200, { config: { minVersion: { android: '1.2.0', ios: '1.2.0' }, latestVersion: { android: '1.4.0', ios: '1.4.0' }, updateUrl: { android: '', ios: '' }, message: '' } });
    return true;
  }
  if (p === '/api/admin/fm-password-status') {
    json(200, { configured: true });
    return true;
  }
  if (p === '/api/admin/incidents') {
    json(200, { incidents: [] });
    return true;
  }
  if (p === '/api/admin/analytics' || p.startsWith('/api/admin/analytics/')) {
    const series = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(now - (6 - i) * 86400e3).toISOString().slice(0, 10);
      return {
        date: d,
        label: d.slice(5),
        plays: 6100 + i * 420,
        listenHours: 490 + i * 34,
        dau: 1850 + i * 110,
        registrations: 52 + i * 6,
        logins: 910 + i * 45,
        likes: 340 + i * 28,
        likesAdded: 340 + i * 28,
        namayehViews: 780 + i * 50,
        namayehLikes: 95 + i * 8,
        follows: 62 + i * 5,
        playlistsCreated: 24 + i * 3,
      };
    });
    if (p.endsWith('/series')) {
      json(200, { granularity: 'day', points: series, series });
      return true;
    }
    if (p.endsWith('/signups')) {
      json(200, {
        range: { from: '2026-12-12', to: '2026-12-19', days: 7 },
        total: 2,
        byDay: [
          { date: '2026-12-17', count: 1 },
          { date: '2026-12-18', count: 1 },
        ],
        users: [
          { username: 'ali_rezaei', displayName: 'علی رضایی', createdAt: now - 86400e3 * 2, device: 'android', lastSeenAt: now - 120000 },
          { username: 'fatemeh_m', displayName: 'فاطمه محمدی', createdAt: now - 86400e3, device: 'web', lastSeenAt: now - 3600e3 },
        ],
      });
      return true;
    }
    if (p.endsWith('/product')) {
      json(200, { ok: true, funnels: [], retention: [], topSearches: [], deviceBreakdown: [], summary: { activeListeners: 3910, repeatRate: 62, avgSessionSec: 284 } });
      return true;
    }
    json(200, {
      range: { from: '2026-12-12', to: '2026-12-19', days: 7 },
      device: 'all',
      generatedAt: now,
      live: {
        activeNow: 38,
        playingNow: 19,
        activeWindowMinutes: 5,
        byDevice: { android: 21, ios: 9, web: 8 },
        activeUsers: [
          { username: 'ali_rezaei', displayName: 'علی رضایی', lastSeenAt: now - 15000, device: 'android', isPlaying: true, trackTitle: 'یا حسین', trackArtist: 'محمود کریمی' },
        ],
        playingUsers: [
          { username: 'ali_rezaei', displayName: 'علی رضایی', device: 'android', trackTitle: 'یا حسین', trackArtist: 'محمود کریمی', lastSeenAt: now - 15000 },
        ],
      },
      activityWindow: {
        windowMs: 3600e3,
        uniqueUsers: 142,
        eventCount: 980,
        byKind: { play: 520, like: 110, heartbeat: 180, listen: 120, login: 25, namayeh: 15, follow: 8, other: 2 },
        byDevice: { android: 78, ios: 34, web: 30 },
        users: [],
      },
      catalog: {
        totalTracks: 1842,
        totalTracksWithPlays: 1490,
        totalCatalogPlays: 482100,
        totalNamayehs: 96,
        namayehViews: 41200,
        namayehLikes: 3820,
        namayehSaves: 1240,
      },
      users: {
        totalUsers: 14820,
        totalArtists: 142,
        totalFavorites: 94210,
        totalPlaylists: 612,
        newInRange: 412,
        followerEdges: 12400,
        listenHoursLifetime: 18420,
      },
      period: {
        registrations: 412,
        logins: 6420,
        dau: 3910,
        plays: 48210,
        playUsers: 3120,
        listenSeconds: 3810 * 3600,
        listenHours: 3810,
        likesAdded: 2940,
        playlistsCreated: 184,
        namayehViews: 6120,
        namayehLikes: 740,
        namayehSaves: 210,
        follows: 480,
        pageViews: 84200,
        playsByDevice: { web: 9640, ios: 10610, android: 27960, unknown: 0 },
        likesByDevice: { web: 620, ios: 640, android: 1680, unknown: 0 },
        loginsByDevice: { web: 1400, ios: 1420, android: 3600, unknown: 0 },
      },
      previousPeriod: {
        from: '2026-12-05',
        to: '2026-12-12',
        plays: 42100,
        listenHours: 3340,
        dau: 3420,
        registrations: 368,
        likesAdded: 2610,
        namayehViews: 5400,
        namayehLikes: 680,
        logins: 5910,
        follows: 410,
        playlistsCreated: 160,
      },
      series,
      topTracks: [
        { path: '/music/ya-hossein.mp3', title: 'یا حسین', artist: 'محمود کریمی', playCount: 4120, playsByDevice: { android: 2400, ios: 920, web: 800 } },
        { path: '/music/shab-e-ashoora.mp3', title: 'شب عاشورا', artist: 'سعید حدادیان', playCount: 3180, playsByDevice: { android: 1800, ios: 740, web: 640 } },
      ],
      topNamayehs: [
        { id: 'nm-1', title: 'نمایه محرم ۱۴۰۵', artistUsername: 'karimi', artistDisplayName: 'محمود کریمی', views: 2400, likes: 380, saves: 120 },
      ],
      notes: [],
    });
    return true;
  }
  if (p === '/api/admin/backups') {
    json(200, { backups: [], configured: true });
    return true;
  }
  if (p === '/api/admin/suggestions' || p === '/api/admin/catalog' || p.startsWith('/api/admin/catalog/') || p === '/api/admin/artists' || p === '/api/admin/namayeh' || p === '/api/admin/seo' || p === '/api/admin/home-explore' || p === '/api/admin/promo-slides' || p === '/api/admin/user-reports' || p === '/api/admin/lyrics') {
    json(200, { ok: true, trackCount: 0, lyricsWithCount: 0, version: 1, items: [], tracks: [], artists: [], slides: [], reports: [], playlists: [], genres: [], customDailyPlaylists: [], entries: [], settings: { siteTitle: 'خیمه', siteDescription: 'پلتفرم شنیدن نوحه و مناجات' }, stats: { totalPages: 42, indexedPages: 38, missingMeta: 2, sitemapUrls: 40 } });
    return true;
  }

  json(200, { ok: true, items: [], data: [], entries: [] });
  return true;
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
  await new Promise<void>((resolve) => server.listen(13099, '127.0.0.1', () => resolve()));
  const baseUrl = 'http://127.0.0.1:13099';
  const browser = await chromium.launch({ executablePath: EXEC_PATH, headless: true });
  const errors: string[] = [];
  const overflows: Array<{ route: string; width: number; scrollWidth: number; innerWidth: number }> = [];

  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    page.on("pageerror", (e: Error) => { console.error("PAGEERROR:", e.message); errors.push("PAGEERROR: " + e.message); });

    // 1. Login gate
    await page.goto(`${baseUrl}/admin`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#admin-username', { timeout: 10000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'adm_qa_login_desktop.png') });

    // Perform login via QA mock API
    await page.fill('#admin-username', 'qa_owner');
    await page.fill('#admin-password', 'qa_pass');
    await page.click('button[type="submit"]');
    await page.waitForSelector('aside[aria-label="ناوبری پنل مدیریت"]', { timeout: 10000 });
    await page.waitForTimeout(700);

    // 2. Capture desktop views of key tabs across ALL 8 workspaces
    const tabsToCapture = [
      'users',
      'admins',
      'artists',
      'namayeh',
      'music-catalog',
      'uploads',
      'lyrics',
      'suggestions',
      'home-explore',
      'home-promo',
      'seo',
      'donate',
      'feedback',
      'user-reports',
      'notifications',
      'telpat',
      'analytics',
      'capacity',
      'requests',
      'monitoring',
      'incidents',
      'activity',
      'readiness',
      'settings',
      'backup',
      'referrals',
    ];

    const keyScreenshots = new Set([
      'users',
      'admins',
      'capacity',
      'monitoring',
      'requests',
      'notifications',
      'uploads',
      'feedback',
      'settings',
      'telpat',
      'suggestions',
      'seo',
      'analytics',
    ]);

    for (const tab of tabsToCapture) {
      await page.goto(`${baseUrl}/admin/${tab}`, { waitUntil: 'domcontentloaded' });
      try {
        await page.waitForSelector('aside[aria-label="ناوبری پنل مدیریت"]', { timeout: 8000 });
      } catch (e) {
        const snap = await page.evaluate(() => ({ url: location.href, text: document.body.innerText.slice(0, 300), html: document.body.innerHTML.slice(0, 300) }));
        console.error('TIMEOUT on tab', tab, JSON.stringify(snap));
        throw e;
      }
      await page.waitForTimeout(450);
      const ov = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        h1: document.querySelector('h1')?.textContent?.trim() || '',
      }));
      if (ov.scrollWidth > ov.innerWidth + 1) {
        overflows.push({ route: tab, width: 1440, scrollWidth: ov.scrollWidth, innerWidth: ov.innerWidth });
      }
      if (keyScreenshots.has(tab)) {
        await page.screenshot({ path: path.join(ARTIFACTS_DIR, `adm_qa_${tab}_desktop.png`) });
        console.log(`SHOT ${tab}: h1="${ov.h1}"`);
      }
    }

    // 3. Command palette Ctrl+K
    await page.goto(`${baseUrl}/admin/users`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('aside[aria-label="ناوبری پنل مدیریت"]', { timeout: 8000 });
    await page.waitForTimeout(350);
    await page.keyboard.press('Control+k');
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'adm_qa_palette_desktop.png') });
    await page.keyboard.press('Escape');

    // 4. Multi-viewport overflow sweep on /admin/users, /admin/admins, /admin/capacity, /admin/settings
    const widths = [320, 360, 375, 390, 430, 768, 1024, 1280, 1440, 1920];
    for (const w of widths) {
      const h = w < 768 ? 844 : 900;
      await page.setViewportSize({ width: w, height: h });
      for (const route of ['users', 'capacity', 'settings', 'admins']) {
        await page.goto(`${baseUrl}/admin/${route}`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('aside[aria-label="ناوبری پنل مدیریت"]', { timeout: 8000 });
        await page.waitForTimeout(250);
        const ov = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        if (ov.scrollWidth > ov.innerWidth + 1) {
          overflows.push({ route, width: w, ...ov });
        }
      }
    }

    // 5. Mobile screenshots + drawer
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseUrl}/admin/users`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('aside[aria-label="ناوبری پنل مدیریت"]', { timeout: 8000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'adm_qa_users_mobile.png') });

    await page.click('button[aria-label="باز کردن منوی مدیریت"]');
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'adm_qa_drawer_mobile.png') });
    await page.keyboard.press('Escape');

    await page.goto(`${baseUrl}/admin/capacity`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('aside[aria-label="ناوبری پنل مدیریت"]', { timeout: 8000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'adm_qa_capacity_mobile.png') });

    // 6. Tablet screenshot
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto(`${baseUrl}/admin/admins`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('aside[aria-label="ناوبری پنل مدیریت"]', { timeout: 8000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'adm_qa_admins_tablet.png') });

    console.log(JSON.stringify({ tabsTested: tabsToCapture.length, viewportsTested: widths, errors, overflows }, null, 2));
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  server.close();
  process.exit(1);
});
