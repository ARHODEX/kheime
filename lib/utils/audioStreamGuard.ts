import crypto from 'crypto';
import net from 'net';
import type { Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { resolveClientIp, trustedRateLimitKeyGenerator } from '../security/clientIp';
import { recordAntiScraperBlock } from './antiScraperGuard';

/**
 * Hardened anti-bot and anti-extraction guard for audio & video streaming endpoints.
 * Ensures media streams are only served inline to real browsers/PWAs/apps
 * during active playback — never to scrapers, download managers, link-preview
 * bots, cross-site hotlinkers, or replay/URL-extractor services.
 */

const EPHEMERAL_FALLBACK = crypto.randomBytes(32).toString('hex');
const STREAM_COOKIE_NAME = 'kh_play_tok';
const COOKIE_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours
const SIGNED_URL_TTL_SEC = 10 * 60; // 10 minutes
export const UNAUTH_MAX_RANGE_BYTES = 1_572_864; // 1.5 MiB per 206 chunk for unauthenticated streams

// Track distinct refs streamed per unauthenticated IP to stop catalog/share-link ripping
const DISTINCT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const MAX_DISTINCT_TRACKS_UNAUTH = 10;
const distinctTracksByIp = new Map<string, { resetAt: number; refs: Set<string> }>();

function getSecret(): string {
  return process.env.AUDIO_STREAM_SECRET || process.env.SESSION_SECRET || EPHEMERAL_FALLBACK;
}

function hmacHex(payload: string): string {
  return crypto.createHmac('sha256', getSecret()).update(payload).digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  try {
    const ba = Buffer.from(a, 'utf8');
    const bb = Buffer.from(b, 'utf8');
    if (ba.length !== bb.length) return false;
    return crypto.timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

const BOT_UA_PATTERN =
  /curl\/|libcurl|wget\/|python|requests|httpx|aiohttp|scrapy|pycurl|yt-dlp|youtube-dl|ffmpeg|ffprobe|aria2|axel|httpie|go-http-client|java\/|perl|ruby\/|php\/|libwww|telegrambot|whatsapp|facebookexternalhit|facebot|twitterbot|discordbot|slackbot|linkedinbot|pinterest|googlebot|bingbot|yandex|baiduspider|duckduckbot|applebot|eitaabot|ahrefs|semrush|mj12bot|dotbot|bytespider|claudebot|gptbot|ccbot|anthropic|perplexitybot|headlesschrome|puppeteer|playwright|selenium|phantomjs|slimerjs|node-fetch|axios\/|undici|jsdom|cheerio|deno\/|bun\/|\bgot\/|insomnia|postman|jdownloader|idman|httrack|webcopier|zgrab|scraper|crawler|spider/i;

export function isBotOrScraperUserAgent(uaRaw: unknown): boolean {
  const ua = String(uaRaw || '').trim();
  if (!ua || ua.length < 12) return true;
  return BOT_UA_PATTERN.test(ua);
}

function computeClientBindingHash(req: Request): string {
  const ipInfo = resolveClientIp(req);
  let ipPart = 'any';
  if (ipInfo.clientIpVerified && ipInfo.ip && ipInfo.ip !== 'unknown') {
    if (net.isIPv4(ipInfo.ip)) {
      const p = ipInfo.ip.split('.');
      ipPart = `${p[0]}.${p[1]}.${p[2]}.0`;
    } else {
      ipPart = ipInfo.ip.split(':').slice(0, 4).join(':');
    }
  }
  const ua = String(req.headers['user-agent'] || '').trim().toLowerCase().slice(0, 120);
  return hmacHex(`bind:${ipPart}:${ua}`).slice(0, 16);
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

export function isSameOriginRequest(req: Request): boolean {
  const allowedHosts = getRequestHosts(req);
  const checkUrl = (raw: unknown): boolean => {
    const s = String(raw || '').trim();
    if (!s) return false;
    try {
      const u = new URL(s);
      const h = u.host.toLowerCase();
      if (allowedHosts.has(h)) return true;
      if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return true;
      return false;
    } catch {
      return false;
    }
  };
  if (req.headers.origin && checkUrl(req.headers.origin)) return true;
  if (req.headers.referer && checkUrl(req.headers.referer)) return true;
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (secFetchSite === 'same-origin') return true;
  return false;
}

function hasStrongBrowserSameOrigin(req: Request): boolean {
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  const secDest = String(req.headers['sec-fetch-dest'] || '').toLowerCase();
  // Real modern browsers attach Sec-Fetch-* forbidden headers that scrapers rarely match consistently
  if (secFetchSite === 'same-origin' && ['audio', 'video', 'empty', 'track', ''].includes(secDest)) {
    return true;
  }
  return false;
}

function isRecognizedKhimeClientHeader(req: Request): boolean {
  const h = String(req.headers['x-khime-client'] || '').trim().toLowerCase();
  return h === 'web' || h === 'android' || h === 'ios' || h === 'eitaa' || h === 'flutter' || h === 'app';
}

function hasRealBrowserNavSignals(req: Request): boolean {
  const acceptLang = String(req.headers['accept-language'] || '').trim();
  const secMode = String(req.headers['sec-fetch-mode'] || '').toLowerCase();
  const secChUa = String(req.headers['sec-ch-ua'] || '').trim();
  return Boolean(acceptLang || secMode === 'navigate' || secMode === 'cors' || secMode === 'same-origin' || secChUa);
}

/**
 * Only mint short-lived stream URLs when caller is authenticated, same-origin,
 * or a recognized non-bot Khime client — never to external scrapers/crawlers.
 */
export function canMintStreamToken(req: Request, isAuthenticated = false): boolean {
  if (isBotOrScraperUserAgent(req.headers['user-agent'])) return false;
  if (isAuthenticated || Boolean((req as any).session?.user?.username)) return true;
  if (hasStrongBrowserSameOrigin(req)) return true;
  if (isSameOriginRequest(req) && hasRealBrowserNavSignals(req)) return true;
  if (isRecognizedKhimeClientHeader(req) && hasValidPlaybackCookie(req)) return true;
  return false;
}

/** Issue a short-lived HttpOnly playback cookie for legitimate interactive browser/PWA visitors. */
export function issuePlaybackCookie(req: Request, res: Response, opts?: { force?: boolean }): void {
  if (isBotOrScraperUserAgent(req.headers['user-agent'])) return;
  if (!opts?.force && !hasRealBrowserNavSignals(req) && !isRecognizedKhimeClientHeader(req)) return;
  const exp = Math.floor((Date.now() + COOKIE_TTL_MS) / 1000);
  const nonce = crypto.randomBytes(6).toString('hex');
  const bind = computeClientBindingHash(req);
  const payload = `p.${exp}.${nonce}.${bind}`;
  const sig = hmacHex(payload).slice(0, 32);
  const value = `${payload}.${sig}`;
  const parts = [
    `${STREAM_COOKIE_NAME}=${value}`,
    'Path=/',
    `Max-Age=${Math.floor(COOKIE_TTL_MS / 1000)}`,
    'HttpOnly',
    'SameSite=None',
    'Secure',
    'Partitioned',
  ];
  res.append('Set-Cookie', parts.join('; '));
}

function readCookieValue(req: Request, name: string): string {
  const raw = String(req.headers.cookie || '');
  if (!raw) return '';
  for (const seg of raw.split(';')) {
    const idx = seg.indexOf('=');
    if (idx === -1) continue;
    if (seg.slice(0, idx).trim() === name) {
      return seg.slice(idx + 1).trim();
    }
  }
  return '';
}

export function hasValidPlaybackCookie(req: Request): boolean {
  const val = readCookieValue(req, STREAM_COOKIE_NAME);
  if (!val) return false;
  const parts = val.split('.');
  // Support new bound format (p.exp.nonce.bind.sig) and reject expired/tampered cookies
  if (parts.length === 5 && parts[0] === 'p') {
    const exp = Number(parts[1]);
    if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
    const expectedBind = computeClientBindingHash(req);
    if (!safeEqualHex(parts[3], expectedBind)) return false;
    const payload = `${parts[0]}.${parts[1]}.${parts[2]}.${parts[3]}`;
    const expected = hmacHex(payload).slice(0, 32);
    return safeEqualHex(parts[4], expected);
  }
  return false;
}

/** Generate a short-lived HMAC-signed token bound to a specific track ref (and optionally client IP/UA). */
export function signStreamToken(ref: string, ttlSec = SIGNED_URL_TTL_SEC, req?: Request): string {
  const cleanRef = String(ref || '').trim();
  const exp = Math.floor(Date.now() / 1000) + Math.max(60, Math.min(ttlSec, 1800));
  if (req) {
    const bind = computeClientBindingHash(req);
    const payload = `sb.${exp}.${bind}.${cleanRef}`;
    const sig = hmacHex(payload).slice(0, 32);
    return `b.${exp}.${bind}.${sig}`;
  }
  const payload = `s.${exp}.${cleanRef}`;
  const sig = hmacHex(payload).slice(0, 32);
  return `${exp}.${sig}`;
}

export function verifyStreamToken(ref: string, rawToken: unknown, req?: Request): boolean {
  const token = String(rawToken || '').trim();
  if (!token) return false;

  // Bound token format: b.<exp>.<bind16>.<sig32>
  if (token.startsWith('b.')) {
    const parts = token.split('.');
    if (parts.length !== 4) return false;
    const exp = Number(parts[1]);
    const bind = parts[2];
    const sig = parts[3];
    if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
    if (!bind || bind.length !== 16 || !sig || sig.length !== 32) return false;
    if (req) {
      const expectedBind = computeClientBindingHash(req);
      if (!safeEqualHex(bind, expectedBind)) return false;
    }
    const expected = hmacHex(`sb.${exp}.${bind}.${String(ref || '').trim()}`).slice(0, 32);
    return safeEqualHex(sig, expected);
  }

  // Legacy unbound token (only accepted when no req context enforces binding)
  if (req) return false;
  const dot = token.indexOf('.');
  if (dot <= 0) return false;
  const exp = Number(token.slice(0, dot));
  const sig = token.slice(dot + 1);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  if (!sig || sig.length !== 32) return false;
  const expected = hmacHex(`s.${exp}.${String(ref || '').trim()}`).slice(0, 32);
  return safeEqualHex(sig, expected);
}

/**
 * Prevents automated bulk extraction of distinct tracks via share links or direct streams
 * from unauthenticated clients.
 */
export function checkDistinctTrackStreamLimit(
  req: Request,
  ref: string,
  isAuthenticated = false,
): { allowed: boolean; status: number; reason?: string } {
  if (isAuthenticated || Boolean((req as any).session?.user?.username)) {
    return { allowed: true, status: 200 };
  }
  const ipInfo = resolveClientIp(req);
  if (!ipInfo.clientIpVerified || !ipInfo.ip || ipInfo.ip === '127.0.0.1' || ipInfo.ip === '::1') {
    return { allowed: true, status: 200 };
  }
  const now = Date.now();
  const key = ipInfo.ip;
  let bucket = distinctTracksByIp.get(key);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { resetAt: now + DISTINCT_WINDOW_MS, refs: new Set<string>() };
    distinctTracksByIp.set(key, bucket);
    if (distinctTracksByIp.size > 4000) {
      for (const [k, v] of distinctTracksByIp) {
        if (now >= v.resetAt) distinctTracksByIp.delete(k);
      }
    }
  }
  const cleanRef = String(ref || '').trim().toLowerCase().slice(0, 200);
  if (!cleanRef) return { allowed: true, status: 200 };
  if (!bucket.refs.has(cleanRef)) {
    if (bucket.refs.size >= MAX_DISTINCT_TRACKS_UNAUTH) {
      recordAntiScraperBlock('bulk_distinct_tracks_blocked', req.originalUrl || req.path || '', String(req.headers['user-agent'] || ''));
      return { allowed: false, status: 429, reason: 'bulk_extraction_blocked' };
    }
    bucket.refs.add(cleanRef);
  }
  return { allowed: true, status: 200 };
}

/**
 * Caps a single HTTP 206 byte range for unauthenticated callers so HTML5/native players
 * keep streaming smoothly while single-shot rippers are forced into slow chunked loops.
 */
export function capUnauthenticatedRangeEnd(
  start: number,
  end: number,
  fileSize: number,
  isAuthenticated = false,
): number {
  const safeEnd = Math.min(end, Math.max(0, fileSize - 1));
  if (isAuthenticated) return safeEnd;
  const maxEnd = start + UNAUTH_MAX_RANGE_BYTES - 1;
  return Math.min(safeEnd, maxEnd, Math.max(0, fileSize - 1));
}

export function applyProtectedAudioHeaders(res: Response): void {
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('X-Robots-Tag', 'noindex, noarchive, nosnippet, noimageindex, noai');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Cache-Control', 'private, no-store, no-transform');
  res.setHeader('Pragma', 'no-cache');
}

export interface StreamGuardResult {
  allowed: boolean;
  status: number;
  reason?: string;
}

/**
 * Validates that an incoming audio/video stream request originates from a legitimate
 * listener in our app rather than a bot, scraper, hotlinker, or direct download.
 */
export function validateAudioStreamRequest(
  req: Request,
  opts: { ref?: string; isAuthenticated?: boolean; strictShare?: boolean } = {},
): StreamGuardResult {
  const reqPath = (req.originalUrl || req.path || '').split('?')[0];
  const ua = String(req.headers['user-agent'] || '');

  // 1. Always block known bots, scrapers, headless browsers, download managers, and preview crawlers
  if (isBotOrScraperUserAgent(ua)) {
    recordAntiScraperBlock('stream_bot_ua_blocked', reqPath, ua);
    return { allowed: false, status: 403, reason: 'bot_blocked' };
  }

  // 2. Block direct address-bar / browser "Save As" document navigations
  const secDest = String(req.headers['sec-fetch-dest'] || '').toLowerCase();
  const secMode = String(req.headers['sec-fetch-mode'] || '').toLowerCase();
  if (secDest === 'document' || secMode === 'navigate') {
    recordAntiScraperBlock('direct_download_nav_blocked', reqPath, ua);
    return { allowed: false, status: 403, reason: 'direct_download_blocked' };
  }

  // 3. Always block explicit cross-site hotlinking (even if carrying a leaked token!)
  const secSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (secSite === 'cross-site') {
    recordAntiScraperBlock('cross_site_stream_blocked', reqPath, ua);
    return { allowed: false, status: 403, reason: 'cross_site_blocked' };
  }

  const ref = opts.ref ? String(opts.ref) : '';
  const authenticated = Boolean(opts.isAuthenticated || (req as any).session?.user?.username);
  const hasBoundToken = Boolean(ref && verifyStreamToken(ref, req.query.st, req));
  const validCookie = hasValidPlaybackCookie(req);
  const sameOrigin = isSameOriginRequest(req);
  const strongBrowserSameOrigin = hasStrongBrowserSameOrigin(req);

  // 4. Never trust a spoofed Referer header alone!
  //    Require:
  //    - authenticated session, OR
  //    - IP+UA-bound short-lived signed token (?st=b....), OR
  //    - IP+UA-bound HttpOnly playback cookie + same-origin (or Khime client header), OR
  //    - genuine modern browser Sec-Fetch-Site: same-origin on audio/video/empty fetch
  const cookieWithContext = validCookie && (sameOrigin || isRecognizedKhimeClientHeader(req));
  const allowedByProof = authenticated || hasBoundToken || cookieWithContext || strongBrowserSameOrigin;

  if (!allowedByProof) {
    recordAntiScraperBlock('playback_context_missing', reqPath, ua);
    return { allowed: false, status: 403, reason: 'playback_context_required' };
  }

  // 5. On share stream endpoints, block unauthenticated full-file Range-less grabs from non-browser clients
  if (opts.strictShare && !authenticated && !req.headers.range && !strongBrowserSameOrigin && !validCookie) {
    recordAntiScraperBlock('full_file_dump_blocked', reqPath, ua);
    return { allowed: false, status: 403, reason: 'range_playback_required' };
  }

  // 6. Enforce per-IP distinct-track anti-extraction limit for unauthenticated callers
  if (ref && !authenticated) {
    const distinctCheck = checkDistinctTrackStreamLimit(req, ref, authenticated);
    if (!distinctCheck.allowed) {
      return distinctCheck;
    }
  }

  return { allowed: true, status: 200 };
}

/** Per-IP rate limiter tuned to allow normal streaming/seeking while stopping bulk rips. */
export function createAudioStreamRateLimiter() {
  return rateLimit({
    windowMs: 60_000,
    max: (req) => {
      const authed = Boolean((req as any).session?.user?.username);
      if (authed) return 180;
      if (hasValidPlaybackCookie(req)) return 100;
      return 20;
    },
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: trustedRateLimitKeyGenerator,
    validate: { keyGeneratorIpFallback: false },
    message: { error: 'درخواست بیش از حد مجاز است.' },
  });
}

/** Per-IP rate limiter for share link resolver APIs to stop /s/<code> enumeration bots. */
export function createShareResolveRateLimiter() {
  return rateLimit({
    windowMs: 60_000,
    max: (req) => ((req as any).session?.user?.username ? 120 : 40),
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: trustedRateLimitKeyGenerator,
    validate: { keyGeneratorIpFallback: false },
    message: { error: 'تعداد درخواست‌های بازیابی لینک بیش از حد مجاز است.' },
  });
}
