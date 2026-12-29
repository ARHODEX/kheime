import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { hasValidPlaybackCookie } from './audioStreamGuard';

/**
 * Anti-Scraper & Bot Protection Guard (Safe & Non-Breaking)
 * --------------------------------------------------------------------------
 * Protects Khime's catalog and metadata endpoints against automated downloader
 * bots (e.g. Telegram downloader bots using python-httpx, aiohttp, requests, yt-dlp)
 * WITHOUT EVER breaking:
 *   1. Local health checks (curl 127.0.0.1:3000, Docker / deployment health pings)
 *   2. /api/health and /health endpoints
 *   3. Regular web browsers (Mozilla/5.0 desktop, mobile, guest, in-app webviews)
 *   4. Official Khime Android / iOS / Web apps (X-Khime-Client)
 *   5. Social link preview bots (TelegramBot, WhatsApp, Googlebot) on HTML & image routes
 */

// Automated HTTP scraper / downloader libraries
const AUTOMATED_SCRAPER_UA_RE =
  /\b(python|requests|httpx|aiohttp|urllib|scrapy|yt-dlp|youtube-dl|aria2|axel|phantomjs|playwright|puppeteer)\b/i;

const SOCIAL_OR_SEARCH_BOT_RE =
  /telegrambot|whatsapp|facebookexternalhit|facebot|twitterbot|discordbot|slackbot|linkedinbot|pinterest|googlebot|bingbot|yandex|baiduspider|duckduckbot|applebot|vkshare/i;

const OFFICIAL_CLIENT_HEADER_RE = /^(web|android|ios)$/i;

/**
 * Checks if a request originates from local loopback (127.0.0.1, ::1, localhost)
 * used by Docker health checks, container probes, and local maintenance scripts.
 */
export function isLoopbackRequest(req: Request): boolean {
  const ip = String(req.ip || req.socket?.remoteAddress || '').trim();
  if (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1') return true;
  const host = String(req.headers.host || '').toLowerCase();
  if (host.startsWith('127.0.0.1') || host.startsWith('localhost')) return true;
  return false;
}

export function isSocialOrSearchCrawlerUa(uaRaw: unknown): boolean {
  const ua = String(uaRaw || '').trim();
  if (!ua) return false;
  return SOCIAL_OR_SEARCH_BOT_RE.test(ua);
}

export function isAutomatedScraperUa(uaRaw: unknown): boolean {
  const ua = String(uaRaw || '').trim();
  if (!ua) return true; // Empty User-Agent on API calls is typically raw automation
  return AUTOMATED_SCRAPER_UA_RE.test(ua);
}

function hasAuthenticatedContext(req: Request): boolean {
  const sessionUser = (req as any).session?.user?.username;
  if (sessionUser) return true;
  const authHdr = String(req.headers.authorization || '').trim();
  if (/^bearer\s+\S+/i.test(authHdr)) return true;
  return false;
}

function isOfficialClient(req: Request): boolean {
  const clientHdr = String(req.get('X-Khime-Client') || '').trim();
  return OFFICIAL_CLIENT_HEADER_RE.test(clientHdr);
}

/**
 * Evaluates whether an incoming API request is a scraper bot that should be blocked.
 * ALWAYS allows:
 *   - Local loopback / health checks (curl 127.0.0.1, localhost)
 *   - /api/health and /health endpoints
 *   - Authenticated sessions / Bearer tokens
 *   - Valid playback cookies (kh_play_tok)
 *   - Official mobile / web clients (X-Khime-Client)
 *   - Standard web browsers (Mozilla/5.0 ...)
 *
 * ONLY blocks:
 *   - Explicit automated scraping tools (python-httpx, requests, aiohttp, yt-dlp, etc.)
 */
export function evaluateMetadataApiRequest(req: Request): { allowed: boolean; reason?: string } {
  // 1. Loopback / internal health checks always pass
  if (isLoopbackRequest(req)) {
    return { allowed: true };
  }

  // 2. Health endpoints always pass
  const p = req.path || '';
  if (p === '/api/health' || p === '/health' || p === '/') {
    return { allowed: true };
  }

  // 3. Authenticated or verified official clients always pass
  if (hasAuthenticatedContext(req) || isOfficialClient(req) || hasValidPlaybackCookie(req)) {
    return { allowed: true };
  }

  const ua = String(req.headers['user-agent'] || '').trim();

  // 4. Block explicit automated scraper libraries (python-httpx, aiohttp, yt-dlp, requests, etc.)
  if (isAutomatedScraperUa(ua)) {
    return { allowed: false, reason: 'scraper_ua_blocked' };
  }

  // 5. Social preview bots should only fetch SSR HTML / OG images, not bulk scrape JSON APIs
  if (isSocialOrSearchCrawlerUa(ua)) {
    return { allowed: false, reason: 'crawler_api_blocked' };
  }

  // 6. Regular browsers and standard mobile traffic pass through freely
  return { allowed: true };
}

/** Express middleware for protecting specific share resolution and artist catalog endpoints. */
export function requireKhimeClientForMetadataApi(req: Request, res: Response, next: NextFunction): void {
  const verdict = evaluateMetadataApiRequest(req);
  if (!verdict.allowed) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, noarchive, noai');
    res.status(403).json({
      error: {
        code: 'forbidden',
        message: 'دسترسی خودکار به این سرویس مجاز نیست.',
      },
    });
    return;
  }
  next();
}

/** Rate limiter for metadata APIs (gentle so legitimate users are never throttled). */
export function createMetadataScrapeRateLimiter() {
  return rateLimit({
    windowMs: 60_000,
    max: (req) => {
      if (isLoopbackRequest(req)) return 1000;
      if (hasAuthenticatedContext(req)) return 300;
      if (isOfficialClient(req)) return 240;
      return 120;
    },
    skip: (req) => isLoopbackRequest(req) || req.path === '/api/health' || req.path === '/health',
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: {
        code: 'rate_limited',
        message: 'تعداد درخواست‌ها بیش از حد مجاز است. لطفاً کمی صبر کنید.',
      },
    },
  });
}
