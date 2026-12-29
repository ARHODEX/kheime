import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { hasValidPlaybackCookie } from './audioStreamGuard';

/**
 * Anti-Scraper & Anti-Downloader-Bot Guard
 * --------------------------------------------------------------------------
 * Protects Khime's public catalog metadata, share resolvers, artist track
 * lists, playlist catalogs, and SSR OpenGraph/JSON-LD pages from automated
 * downloader bots (e.g. Telegram downloader bots using python-httpx, aiohttp,
 * requests, curl, yt-dlp, headless browsers) WITHOUT breaking:
 *   1. Legitimate web browsers visiting Khime (same-origin Sec-Fetch-Site / Origin / Referer)
 *   2. Khime official Android / iOS / Flutter mobile apps (X-Khime-Client / Bearer auth)
 *   3. Legitimate social-preview & search crawlers (TelegramBot, WhatsApp, Googlebot, etc.)
 *      on SSR HTML pages and /api/share/og|story|qr|cover image endpoints.
 */

// HTTP scraper / downloader libraries & automation tools
const SCRAPER_CLIENT_UA_RE =
  /curl\/|wget\/|python|requests|httpx|aiohttp|urllib|scrapy|yt-dlp|youtube-dl|ffmpeg|ffprobe|aria2|axel|httpie|go-http-client|java\/|perl|libwww|headlesschrome|phantomjs|slimerjs|playwright|puppeteer|node-fetch|axios\/|undici|\bgot\/|insomnia|postman|bytespider|claudebot|gptbot|ccbot|anthropic|perplexitybot|mj12bot|ahrefs|semrush|dotbot/i;

// Search & Social Media Preview Bots (allowed on HTML SSR pages for OG cards, blocked on JSON APIs)
const SOCIAL_OR_SEARCH_BOT_RE =
  /telegrambot|whatsapp|facebookexternalhit|facebot|twitterbot|discordbot|slackbot|linkedinbot|pinterest|googlebot|bingbot|yandex|baiduspider|duckduckbot|applebot|vkshare/i;

const OFFICIAL_CLIENT_HEADER_RE = /^(web|android|ios)$/i;

export function isScraperToolUserAgent(uaRaw: unknown): boolean {
  const ua = String(uaRaw || '').trim();
  if (!ua || ua.length < 12) return true;
  return SCRAPER_CLIENT_UA_RE.test(ua);
}

export function isSocialOrSearchCrawlerUa(uaRaw: unknown): boolean {
  const ua = String(uaRaw || '').trim();
  if (!ua) return false;
  return SOCIAL_OR_SEARCH_BOT_RE.test(ua);
}

function getRequestHosts(req: Request): Set<string> {
  const hosts = new Set<string>();
  const add = (val: unknown) => {
    const s = String(val || '').trim().toLowerCase();
    if (!s) return;
    for (const part of s.split(',')) {
      const clean = part.trim().replace(/^https?:\/\//i, '').split('/')[0];
      if (clean) hosts.add(clean);
    }
  };
  add(req.headers.host);
  add(req.headers['x-forwarded-host']);
  return hosts;
}

export function isSameOriginBrowserRequest(req: Request): boolean {
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (secFetchSite === 'same-origin') return true;

  const allowedHosts = getRequestHosts(req);
  const matchesHost = (rawUrl: unknown): boolean => {
    const s = String(rawUrl || '').trim();
    if (!s) return false;
    try {
      const parsed = new URL(s);
      const h = parsed.host.toLowerCase();
      if (allowedHosts.has(h)) return true;
      if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') return true;
      return false;
    } catch {
      return false;
    }
  };

  if (req.headers.origin && matchesHost(req.headers.origin)) return true;
  if (req.headers.referer && matchesHost(req.headers.referer)) return true;
  return false;
}

function hasAuthenticatedContext(req: Request): boolean {
  const sessionUser = (req as any).session?.user?.username;
  if (sessionUser) return true;
  const authHdr = String(req.headers.authorization || '').trim();
  if (/^bearer\s+\S+/i.test(authHdr)) return true;
  return false;
}

function isOfficialMobileOrWebClient(req: Request): boolean {
  const clientHdr = String(req.get('X-Khime-Client') || '').trim();
  return OFFICIAL_CLIENT_HEADER_RE.test(clientHdr);
}

/**
 * Evaluates whether a request to a JSON metadata/catalog/share-resolver endpoint
 * comes from a legitimate Khime Web/Mobile client rather than a scraper bot.
 */
export function evaluateMetadataApiRequest(req: Request): { allowed: boolean; reason?: string } {
  const ua = String(req.headers['user-agent'] || '').trim();

  // 1. Block known scraper tools & HTTP automation libraries outright
  if (isScraperToolUserAgent(ua)) {
    return { allowed: false, reason: 'scraper_ua_blocked' };
  }

  // 2. Social link-preview crawlers & search bots only need SSR HTML & OG images, never JSON APIs
  if (isSocialOrSearchCrawlerUa(ua)) {
    return { allowed: false, reason: 'crawler_api_blocked' };
  }

  // 3. Block bare OkHttp/mobile library calls that do not identify as Khime app or hold auth
  if (/okhttp/i.test(ua) && !isOfficialMobileOrWebClient(req) && !hasAuthenticatedContext(req)) {
    return { allowed: false, reason: 'unverified_client_blocked' };
  }

  // 4. Direct browser address-bar navigation (`Accept: text/html`, `Sec-Fetch-Mode: navigate`)
  //    to internal JSON endpoints is typically manual extraction/bot probing, unless authenticated
  const secMode = String(req.headers['sec-fetch-mode'] || '').toLowerCase();
  const secDest = String(req.headers['sec-fetch-dest'] || '').toLowerCase();
  if ((secMode === 'navigate' || secDest === 'document') && !hasAuthenticatedContext(req)) {
    return { allowed: false, reason: 'direct_navigation_blocked' };
  }

  // 5. Require at least one legitimate client proof:
  //    - Authenticated session / Bearer token
  //    - Valid HttpOnly playback cookie (kh_play_tok)
  //    - Same-origin browser fetch (Sec-Fetch-Site / Origin / Referer matching our host)
  //    - Explicit X-Khime-Client: web | android | ios (for official mobile/web clients)
  if (
    hasAuthenticatedContext(req) ||
    hasValidPlaybackCookie(req) ||
    isSameOriginBrowserRequest(req) ||
    isOfficialMobileOrWebClient(req)
  ) {
    return { allowed: true };
  }

  return { allowed: false, reason: 'client_context_required' };
}

/** Express middleware protecting public metadata / catalog / share-resolver JSON endpoints. */
export function requireKhimeClientForMetadataApi(req: Request, res: Response, next: NextFunction): void {
  const verdict = evaluateMetadataApiRequest(req);
  if (!verdict.allowed) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, noarchive, noai');
    res.status(403).json({
      error: {
        code: 'forbidden',
        message: 'دسترسی مستقیم به این سرویس مجاز نیست.',
      },
    });
    return;
  }
  res.setHeader('X-Robots-Tag', 'noindex, noarchive, noai');
  next();
}

/** Tight rate limiter for catalog / artist track pagination / share resolution to block bulk rips. */
export function createMetadataScrapeRateLimiter() {
  return rateLimit({
    windowMs: 60_000,
    max: (req) => {
      if (hasAuthenticatedContext(req)) return 180;
      if (hasValidPlaybackCookie(req)) return 90;
      return 30;
    },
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

/**
 * Checks whether an incoming SSR HTML request comes from a scraping/HTTP automation tool
 * (e.g. python-httpx, aiohttp, requests, curl, yt-dlp).
 * Social/search bots (TelegramBot, WhatsApp, Googlebot, etc.) are intentionally ALLOWED
 * on HTML pages so OpenGraph cards and SEO work normally.
 */
export function isBlockedHtmlScraperRequest(req: Request): boolean {
  const ua = String(req.headers['user-agent'] || '').trim();
  if (isSocialOrSearchCrawlerUa(ua)) return false;
  if (isScraperToolUserAgent(ua)) return true;
  if (/okhttp/i.test(ua) && !isOfficialMobileOrWebClient(req) && !hasAuthenticatedContext(req)) return true;
  return false;
}
