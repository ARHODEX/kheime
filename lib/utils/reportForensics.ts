import { createHash } from 'crypto';
import type { Request } from 'express';
import { detectClientDevice, type ClientDevice } from '../services/analyticsDevice';

export type ReportForensics = {
  device: ClientDevice;
  platform: string;
  browser: string;
  os: string;
  userAgent: string;
  appVersion: string;
  sourceView: string;
  ipHash: string;
  reporterRole: string;
  language: string;
};

function normalizeLanguageTag(raw: unknown, acceptLangHeader?: unknown): string {
  const primary = String(raw || '').trim();
  const headerStr = Array.isArray(acceptLangHeader) ? acceptLangHeader[0] : acceptLangHeader;
  const fromHeader = String(headerStr || '')
    .split(',')[0]
    ?.split(';')[0]
    ?.trim();
  const candidate = (primary || fromHeader || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16);
  return candidate.toLowerCase();
}

function detectBrowser(uaRaw: string): string {
  const ua = uaRaw.toLowerCase();
  if (!ua) return 'نامشخص';
  if (ua.includes('edg/') || ua.includes('edga/') || ua.includes('edgios/')) return 'Edge';
  if (ua.includes('opr/') || ua.includes('opera')) return 'Opera';
  if (ua.includes('firefox/') || ua.includes('fxios/')) return 'Firefox';
  if (ua.includes('samsungbrowser/')) return 'Samsung Internet';
  if (ua.includes('chrome/') || ua.includes('crios/')) return 'Chrome';
  if (ua.includes('safari/')) return 'Safari';
  if (ua.includes('dart/') || ua.includes('flutter')) return 'اپلیکیشن موبایل';
  return 'سایر';
}

function detectOs(uaRaw: string): string {
  const ua = uaRaw.toLowerCase();
  if (!ua) return 'نامشخص';
  if (ua.includes('iphone') || ua.includes('ipad') || ua.includes('ipod')) return 'iOS';
  if (ua.includes('android')) return 'Android';
  if (ua.includes('windows')) return 'Windows';
  if (ua.includes('mac os') || ua.includes('macintosh')) return 'macOS';
  if (ua.includes('linux')) return 'Linux';
  return 'نامشخص';
}

function extractClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  const raw = Array.isArray(xff) ? xff[0] : typeof xff === 'string' ? xff.split(',')[0] : '';
  return String(raw || req.ip || req.socket?.remoteAddress || '').trim();
}

export function extractReportForensics(req: Request, roleFallback = 'user'): ReportForensics {
  const ua = String(req.headers['user-agent'] || '').trim().slice(0, 320);
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const device = detectClientDevice(req, body.device);
  const platformHeader =
    req.headers['x-client-platform'] ||
    req.headers['x-khime-client'] ||
    req.headers['x-platform'];
  const rawPlatform = String(
    body.platform || (Array.isArray(platformHeader) ? platformHeader[0] : platformHeader) || device,
  )
    .trim()
    .slice(0, 48);

  const appVersion = String(
    body.appVersion ||
      (Array.isArray(req.headers['x-app-version'])
        ? req.headers['x-app-version'][0]
        : req.headers['x-app-version']) ||
      '',
  )
    .trim()
    .slice(0, 40);

  const sourceView = String(body.sourceView || body.source || '').trim().slice(0, 64);

  const rawIp = extractClientIp(req);
  const ipHash = rawIp
    ? createHash('sha256').update(`khime-report:${rawIp}`).digest('hex').slice(0, 14)
    : '';

  const sessionUser = req.session?.user as { role?: string } | undefined;
  const reporterRole = String(sessionUser?.role || roleFallback || 'user').trim().slice(0, 32);
  const language = normalizeLanguageTag(
    body.language || body.lang || req.headers['x-app-language'],
    req.headers['accept-language'],
  );

  return {
    device,
    platform: rawPlatform || device,
    browser: detectBrowser(ua),
    os: detectOs(ua),
    userAgent: ua,
    appVersion,
    sourceView,
    ipHash,
    reporterRole,
    language,
  };
}
