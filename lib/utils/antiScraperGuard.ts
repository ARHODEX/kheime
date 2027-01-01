import type { Request, Response, NextFunction } from 'express';

/**
 * Smart Anti-Scraper Guard (zero false positives for real browsers, Eitaa WebView, and Khime native apps).
 * Blocks known automated scraping / CLI download libraries on media & catalog API endpoints while
 * leaving HTML pages, updates, health checks, admin APIs, static assets, and social preview OG routes untouched.
 */

export type AntiScraperConfig = {
  enabled: boolean;
  blockEmptyUaOnStream: boolean;
  rateLimitBurstMax: number;
};

export type AntiScraperStats = {
  totalBlocked: number;
  lastBlockedAt: number | null;
  byReason: Record<string, number>;
  recentSamples: Array<{ at: number; reason: string; path: string; ua: string }>;
};

const DEFAULT_CONFIG: AntiScraperConfig = {
  enabled: true,
  blockEmptyUaOnStream: true,
  rateLimitBurstMax: 90,
};

let guardConfig: AntiScraperConfig = { ...DEFAULT_CONFIG };
const guardStats: AntiScraperStats = {
  totalBlocked: 0,
  lastBlockedAt: null,
  byReason: {},
  recentSamples: [],
};

// Known CLI / Python / scraping / headless / media-ripping user-agent signatures (never matches real browsers or Khime apps)
const BLOCKED_SCRAPER_UA_RE =
  /(?:^|[\s/;,(-])(python-requests|python-urllib|python-httpx|python\/|pycurl|aiohttp|httpx\/|scrapy|urllib3|curl\/|libcurl|wget\/|yt-dlp|youtube-dl|ffmpeg|ffprobe|aria2|axel\/|libwww-perl|lwp-trivial|go-http-client|httpie\/|postmanruntime|insomnia\/|colly|mechanize|zgrab|masscan|nmap|nikto|sqlmap|dirbuster|gobuster|ffuf|feroxbuster|httrack|webcopier|teleport|offline explorer|jdownloader|idman|internet download manager|headlesschrome|puppeteer|playwright|selenium|phantomjs|slimerjs|node-fetch|undici|axios\/|jsdom|cheerio|deno\/|bun\/|ruby\/|php\/)(?:[\s/;,)_-]|$)/i;

// Legitimate native mobile app / WebView / browser signals
const LEGIT_APP_OR_BROWSER_RE =
  /(khime|montibox|okhttp|cfnetwork|exoplayer|avplayer|dart\/|flutter|eitaa|chrome\/|safari\/|firefox\/|edg\/|opr\/|samsungbrowser|ucbrowser|mozilla\/5\.0)/i;

// Social preview crawlers allowed on HTML/OG routes ONLY (never audio streams)
const SOCIAL_PREVIEW_BOT_RE =
  /(telegrambot|whatsapp|twitterbot|facebookexternalhit|facebot|discordbot|slackbot|googlebot|bingbot|linkedinbot|eitaabot|applebot|pinterest|yandexbot)/i;

// Paths strictly exempted from blocking (site health, updates, auth, admin, static, OG cards)
const EXEMPT_PREFIXES = [
  '/.well-known/',
  '/api/health',
  '/api/ready',
  '/api/app/version',
  '/api/admin/',
  '/api/manager/',
  '/api/auth/',
  '/api/eitaa/',
  '/api/behavior/',
  '/api/share/og/',
  '/api/share/story',
  '/api/share/qr/',
  '/api/cover',
  '/assets/',
  '/fonts/',
  '/icons/',
];

const STATIC_EXT_RE = /\.(?:js|mjs|css|map|png|jpg|jpeg|webp|gif|svg|ico|woff|woff2|ttf|eot|json|webmanifest|txt|xml)$/i;

// Protected routes where scrapers & bulk downloaders are actively blocked
const PROTECTED_SCRAPE_PREFIXES = [
  '/api/stream',
  '/api/share/stream',
  '/api/namayeh/media',
  '/api/download',
  '/api/tracks',
  '/api/browse',
  '/api/search',
  '/api/lyrics',
  '/api/artists',
  '/api/share/',
];

const AUDIO_STREAM_PREFIXES = ['/api/stream', '/api/share/stream', '/api/namayeh/media', '/api/download'];

// Lightweight sliding-window burst guard per IP for automated scraping (very generous for real users)
const burstWindows = new Map<string, { count: number; resetAt: number }>();

function recordBlock(reason: string, reqPath: string, ua: string): void {
  guardStats.totalBlocked += 1;
  guardStats.lastBlockedAt = Date.now();
  guardStats.byReason[reason] = (guardStats.byReason[reason] || 0) + 1;
  guardStats.recentSamples.unshift({
    at: Date.now(),
    reason,
    path: reqPath.slice(0, 120),
    ua: ua.slice(0, 120),
  });
  if (guardStats.recentSamples.length > 30) {
    guardStats.recentSamples.length = 30;
  }
}

export function recordAntiScraperBlock(reason: string, reqPath: string, ua: string): void {
  recordBlock(reason, reqPath, ua || '(empty)');
}

export function getAntiScraperConfig(): AntiScraperConfig {
  return { ...guardConfig };
}

export function updateAntiScraperConfig(patch: Partial<AntiScraperConfig>): AntiScraperConfig {
  if (typeof patch.enabled === 'boolean') guardConfig.enabled = patch.enabled;
  if (typeof patch.blockEmptyUaOnStream === 'boolean') {
    guardConfig.blockEmptyUaOnStream = patch.blockEmptyUaOnStream;
  }
  if (typeof patch.rateLimitBurstMax === 'number' && Number.isFinite(patch.rateLimitBurstMax)) {
    guardConfig.rateLimitBurstMax = Math.max(30, Math.min(600, Math.round(patch.rateLimitBurstMax)));
  }
  return getAntiScraperConfig();
}

export function getAntiScraperStats(): AntiScraperStats {
  return {
    totalBlocked: guardStats.totalBlocked,
    lastBlockedAt: guardStats.lastBlockedAt,
    byReason: { ...guardStats.byReason },
    recentSamples: [...guardStats.recentSamples],
  };
}

export function createAntiScraperGuardMiddleware(options?: {
  resolveIp?: (req: Request) => string;
}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!guardConfig.enabled) {
      next();
      return;
    }

    const reqPath = (req.originalUrl || req.path || '').split('?')[0];
    // Never touch non-API page loads, Vite updates, or static assets
    if (!reqPath.startsWith('/api/') || STATIC_EXT_RE.test(reqPath)) {
      next();
      return;
    }
    if (EXEMPT_PREFIXES.some((prefix) => reqPath.startsWith(prefix))) {
      next();
      return;
    }

    const isProtected = PROTECTED_SCRAPE_PREFIXES.some((prefix) => reqPath.startsWith(prefix));
    if (!isProtected) {
      next();
      return;
    }

    const ua = String(req.headers['user-agent'] || '').trim();
    const isAudioStream = AUDIO_STREAM_PREFIXES.some((prefix) => reqPath.startsWith(prefix));

    // Allow authenticated admin/owner sessions without interference
    const session = (req as Request & { session?: { adminRole?: string; user?: { username?: string } } }).session;
    if (session?.adminRole) {
      next();
      return;
    }

    // Allow social preview bots on non-stream metadata routes (e.g. /api/share/:code)
    if (!isAudioStream && SOCIAL_PREVIEW_BOT_RE.test(ua)) {
      next();
      return;
    }

    // Block social preview bots from hitting raw audio streams
    if (isAudioStream && SOCIAL_PREVIEW_BOT_RE.test(ua)) {
      recordBlock('crawler_stream_denied', reqPath, ua);
      res.status(403).json({ error: 'access_denied', message: 'دسترسی مستقیم به استریم صوتی مجاز نیست.' });
      return;
    }

    // Explicitly block known CLI / Python / ripping tools
    if (ua && BLOCKED_SCRAPER_UA_RE.test(ua)) {
      recordBlock('scraper_ua_blocked', reqPath, ua);
      res.status(403).json({ error: 'automated_client_blocked', message: 'درخواست خودکار یا ابزار استخراج مجاز نیست.' });
      return;
    }

    // Block empty user-agent strictly on direct audio stream endpoints
    if (isAudioStream && guardConfig.blockEmptyUaOnStream && !ua) {
      recordBlock('empty_ua_stream_blocked', reqPath, '(empty)');
      res.status(403).json({ error: 'client_identification_required', message: 'دسترسی نیازمند مرورگر یا اپلیکیشن معتبر خیمه است.' });
      return;
    }

    // Detect non-browser/non-app raw HTTP clients on media streams (X-Khime-Client alone cannot bypass UA check)
    if (isAudioStream && ua) {
      const hasTrustedAuth = Boolean(req.headers.authorization || session?.user?.username);
      if (!hasTrustedAuth && !LEGIT_APP_OR_BROWSER_RE.test(ua)) {
        recordBlock('unknown_stream_client', reqPath, ua);
        res.status(403).json({ error: 'client_not_allowed', message: 'پخش فقط از طریق وب‌اپ یا اپلیکیشن خیمه مجاز است.' });
        return;
      }
    }

    // Anti-scrape burst guard strictly for non-authenticated catalog/stream scraping
    if (!session?.user?.username && !req.headers.authorization && options?.resolveIp) {
      const ip = options.resolveIp(req);
      if (ip && ip !== '127.0.0.1' && ip !== '::1') {
        const now = Date.now();
        const win = burstWindows.get(ip);
        if (!win || now >= win.resetAt) {
          burstWindows.set(ip, { count: 1, resetAt: now + 60_000 });
          if (burstWindows.size > 5000) {
            for (const [k, v] of burstWindows) {
              if (now >= v.resetAt) burstWindows.delete(k);
            }
          }
        } else {
          win.count += 1;
          if (win.count > guardConfig.rateLimitBurstMax) {
            recordBlock('burst_rate_exceeded', reqPath, ua);
            res.status(429).json({ error: 'scrape_rate_limited', message: 'تعداد درخواست‌ها بیش از حد مجاز است.' });
            return;
          }
        }
      }
    }

    next();
  };
}
