import crypto from 'crypto';
import type { Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { trustedRateLimitKeyGenerator } from '../security/clientIp';

/**
 * Anti-bot and anti-extraction guard for audio streaming endpoints.
 * Ensures audio streams are only served inline to real browsers/PWAs/apps
 * during active playback — never to scrapers, download managers, link-preview
 * bots, or direct URL downloads.
 */

const EPHEMERAL_FALLBACK = crypto.randomBytes(32).toString('hex');
const STREAM_COOKIE_NAME = 'kh_play_tok';
const COOKIE_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours
const SIGNED_URL_TTL_SEC = 30 * 60; // 30 minutes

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
  /curl\/|wget\/|python|requests|httpx|aiohttp|scrapy|yt-dlp|youtube-dl|ffmpeg|ffprobe|aria2|axel|httpie|go-http-client|java\/|perl|libwww|telegrambot|whatsapp|facebookexternalhit|facebot|twitterbot|discordbot|slackbot|linkedinbot|pinterest|googlebot|bingbot|yandex|baiduspider|duckduckbot|applebot|ahrefs|semrush|mj12bot|dotbot|bytespider|claudebot|gptbot|ccbot|anthropic|perplexitybot|headlesschrome|phantomjs|slimerjs|node-fetch|axios\/|undici|\bgot\/|okhttp|insomnia|postman/i;

export function isBotOrScraperUserAgent(uaRaw: unknown): boolean {
  const ua = String(uaRaw || '').trim();
  if (!ua || ua.length < 12) return true;
  return BOT_UA_PATTERN.test(ua);
}

/** Issue a short-lived HttpOnly playback cookie for legitimate browser/PWA visitors. */
export function issuePlaybackCookie(req: Request, res: Response): void {
  if (isBotOrScraperUserAgent(req.headers['user-agent'])) return;
  const exp = Math.floor((Date.now() + COOKIE_TTL_MS) / 1000);
  const nonce = crypto.randomBytes(6).toString('hex');
  const payload = `p.${exp}.${nonce}`;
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
  if (parts.length !== 4 || parts[0] !== 'p') return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const payload = `${parts[0]}.${parts[1]}.${parts[2]}`;
  const expected = hmacHex(payload).slice(0, 32);
  return safeEqualHex(parts[3], expected);
}

/** Generate a short-lived HMAC-signed token bound to a specific track ref. */
export function signStreamToken(ref: string, ttlSec = SIGNED_URL_TTL_SEC): string {
  const cleanRef = String(ref || '').trim();
  const exp = Math.floor(Date.now() / 1000) + Math.max(60, Math.min(ttlSec, 3600));
  const payload = `s.${exp}.${cleanRef}`;
  const sig = hmacHex(payload).slice(0, 32);
  return `${exp}.${sig}`;
}

export function verifyStreamToken(ref: string, rawToken: unknown): boolean {
  const token = String(rawToken || '').trim();
  if (!token) return false;
  const dot = token.indexOf('.');
  if (dot <= 0) return false;
  const exp = Number(token.slice(0, dot));
  const sig = token.slice(dot + 1);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  if (!sig || sig.length !== 32) return false;
  const expected = hmacHex(`s.${exp}.${String(ref || '').trim()}`).slice(0, 32);
  return safeEqualHex(sig, expected);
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

function isSameOriginOrLocal(req: Request): boolean {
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
 * Validates that an incoming audio stream request originates from a legitimate
 * listener in our app rather than a bot, scraper, hotlinker, or direct download.
 */
export function validateAudioStreamRequest(
  req: Request,
  opts: { ref?: string; isAuthenticated?: boolean } = {},
): StreamGuardResult {
  // 1. Always block known bots, scrapers, download managers, and preview crawlers
  if (isBotOrScraperUserAgent(req.headers['user-agent'])) {
    return { allowed: false, status: 403, reason: 'bot_blocked' };
  }

  // 2. Block direct address-bar / browser "Save As" document navigations
  const secDest = String(req.headers['sec-fetch-dest'] || '').toLowerCase();
  const secMode = String(req.headers['sec-fetch-mode'] || '').toLowerCase();
  if (secDest === 'document' || secMode === 'navigate') {
    return { allowed: false, status: 403, reason: 'direct_download_blocked' };
  }

  // 3. Block explicit cross-site hotlinking unless holding a valid signed token
  const secSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  const ref = opts.ref ? String(opts.ref) : '';
  const hasSignedToken = Boolean(ref && verifyStreamToken(ref, req.query.st));

  if (secSite === 'cross-site' && !hasSignedToken) {
    return { allowed: false, status: 403, reason: 'cross_site_blocked' };
  }

  // 4. Require at least one legitimate playback proof:
  //    - authenticated session
  //    - valid short-lived signed stream token (?st=...)
  //    - valid HttpOnly playback cookie issued by our app
  //    - same-origin browser audio/fetch request (Origin/Referer/Sec-Fetch-Site)
  const authenticated = Boolean(opts.isAuthenticated || (req as any).session?.user?.username);
  const validCookie = hasValidPlaybackCookie(req);
  const sameOrigin = isSameOriginOrLocal(req);

  if (!authenticated && !hasSignedToken && !validCookie && !sameOrigin) {
    return { allowed: false, status: 403, reason: 'playback_context_required' };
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
      if (hasValidPlaybackCookie(req)) return 120;
      return 30;
    },
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: trustedRateLimitKeyGenerator,
    validate: { keyGeneratorIpFallback: false },
    message: { error: 'درخواست بیش از حد مجاز است.' },
  });
}
