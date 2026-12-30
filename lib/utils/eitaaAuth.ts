import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';

export interface VerifiedEitaaUser {
  id: number;
  firstName: string;
  lastName?: string;
  username?: string;
  languageCode?: string;
  photoUrl?: string;
  allowsWriteToPm?: boolean;
}

export interface VerifiedEitaaInitData {
  user: VerifiedEitaaUser;
  authDate: number;
  queryId?: string;
  startParam?: string;
  chatType?: string;
  chatInstance?: string;
  rawHash: string;
}

export type EitaaVerifyResult =
  | { ok: true; data: VerifiedEitaaInitData }
  | {
      ok: false;
      code:
        | 'missing_init_data'
        | 'bot_token_unconfigured'
        | 'missing_hash'
        | 'duplicate_param'
        | 'invalid_signature'
        | 'expired_auth_date'
        | 'future_auth_date'
        | 'missing_user'
        | 'invalid_user';
      message: string;
    };

const DEFAULT_MAX_AUTH_AGE_SEC = 24 * 60 * 60;
const FUTURE_SKEW_TOLERANCE_SEC = 5 * 60;
const UNIQUE_INIT_DATA_KEYS = new Set(['hash', 'auth_date', 'user', 'query_id', 'signature', 'start_param']);

export interface EitaaRuntimeConfigOverrides {
  enabled?: boolean;
  botToken?: string;
  appUsername?: string;
  supportId?: string;
  channelId?: string;
  authMaxAgeSeconds?: number;
  autoRegistrationEnabled?: boolean;
  writeAccessPromptEnabled?: boolean;
  miniAppUrl?: string;
}

let runtimeConfigProvider: (() => EitaaRuntimeConfigOverrides | null) | null = null;

export function setEitaaRuntimeConfigProvider(
  provider: (() => EitaaRuntimeConfigOverrides | null) | null,
): void {
  runtimeConfigProvider = provider;
}

function getRuntimeOverrides(): EitaaRuntimeConfigOverrides | null {
  try {
    return runtimeConfigProvider ? runtimeConfigProvider() : null;
  } catch {
    return null;
  }
}

export function isEitaaFeatureEnabled(): boolean {
  const ov = getRuntimeOverrides();
  if (ov && typeof ov.enabled === 'boolean') return ov.enabled;
  return true;
}

export function getEitaaBotToken(): string {
  const ov = getRuntimeOverrides();
  const fromAdmin = typeof ov?.botToken === 'string' ? ov.botToken.trim() : '';
  if (fromAdmin) return fromAdmin;
  return String(process.env.EITAA_BOT_TOKEN || '').trim();
}

export function getEitaaAppUsername(): string {
  const ov = getRuntimeOverrides();
  const fromAdmin = typeof ov?.appUsername === 'string' ? ov.appUsername.trim().replace(/^@+/, '') : '';
  if (fromAdmin) return fromAdmin;
  return String(process.env.EITAA_APP_USERNAME || '').trim().replace(/^@+/, '');
}

export function getEitaaSupportId(): string {
  const ov = getRuntimeOverrides();
  const fromAdmin = typeof ov?.supportId === 'string' ? ov.supportId.trim().replace(/^@+/, '') : '';
  if (fromAdmin) return fromAdmin;
  return String(process.env.EITAA_SUPPORT_ID || '').trim().replace(/^@+/, '');
}

export function getEitaaChannelId(): string {
  const ov = getRuntimeOverrides();
  const fromAdmin = typeof ov?.channelId === 'string' ? ov.channelId.trim().replace(/^@+/, '') : '';
  if (fromAdmin) return fromAdmin;
  return String(process.env.EITAA_CHANNEL_ID || '').trim().replace(/^@+/, '');
}

export function getEitaaAuthMaxAgeSeconds(): number {
  const ov = getRuntimeOverrides();
  const ovAge = Number(ov?.authMaxAgeSeconds);
  if (Number.isFinite(ovAge) && ovAge >= 60 && ovAge <= 7 * 24 * 60 * 60) {
    return Math.floor(ovAge);
  }
  const parsed = Number(process.env.EITAA_AUTH_MAX_AGE_SECONDS);
  if (Number.isFinite(parsed) && parsed >= 60 && parsed <= 7 * 24 * 60 * 60) {
    return Math.floor(parsed);
  }
  return DEFAULT_MAX_AUTH_AGE_SEC;
}

export function isEitaaAutoRegistrationEnabled(): boolean {
  const ov = getRuntimeOverrides();
  if (ov && typeof ov.autoRegistrationEnabled === 'boolean') return ov.autoRegistrationEnabled;
  return true;
}

export function isEitaaWriteAccessPromptEnabled(): boolean {
  const ov = getRuntimeOverrides();
  if (ov && typeof ov.writeAccessPromptEnabled === 'boolean') return ov.writeAccessPromptEnabled;
  return true;
}

export function getEitaaMiniAppUrl(): string {
  const ov = getRuntimeOverrides();
  if (typeof ov?.miniAppUrl === 'string' && ov.miniAppUrl.trim()) {
    return ov.miniAppUrl.trim();
  }
  const publicBase = String(process.env.PUBLIC_APP_URL || process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (publicBase) return `${publicBase}/eitaa`;
  return 'https://web.khime.app/eitaa';
}

export function redactEitaaSecrets(input: unknown, extraToken?: string | null): string {
  let out = input instanceof Error ? input.message : String(input ?? '');
  const token = String(extraToken ?? getEitaaBotToken()).trim();
  if (token && token.length >= 6) {
    out = out.split(token).join('[REDACTED_EITAA_TOKEN]');
  }
  out = out.replace(/bot\d{4,14}:[A-Za-z0-9_-]{12,}/gi, '[REDACTED_EITAA_TOKEN]');
  out = out.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[REDACTED_EITAA_TOKEN]');
  return out;
}

function isSafeHttpsUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

/**
 * Verifies Eitaa Mini-App `initData` using the official two-step HMAC-SHA256 algorithm:
 *   secret_key = HMAC_SHA256(key="WebAppData", data=bot_token)
 *   signature  = HMAC_SHA256(key=secret_key, data=sorted_kv_joined_by_newline)
 * Never trust `initDataUnsafe` for authentication.
 */
export function verifyEitaaInitData(
  initDataRaw: string,
  botTokenRaw?: string,
  maxAgeSecondsRaw?: number,
): EitaaVerifyResult {
  const botToken = String(botTokenRaw ?? getEitaaBotToken()).trim();
  if (!botToken) {
    return {
      ok: false,
      code: 'bot_token_unconfigured',
      message: 'توکن بات ایتا روی سرور تنظیم نشده است.',
    };
  }

  if (typeof initDataRaw !== 'string') {
    return {
      ok: false,
      code: 'missing_init_data',
      message: 'داده احراز هویت ایتا ارسال نشده یا نامعتبر است.',
    };
  }

  const raw = initDataRaw.trim();
  if (!raw || raw.length > 8192) {
    return {
      ok: false,
      code: 'missing_init_data',
      message: 'داده احراز هویت ایتا ارسال نشده یا نامعتبر است.',
    };
  }

  const params = new URLSearchParams(raw);
  const seenKeys = new Set<string>();
  let hasDuplicateCriticalKey = false;
  params.forEach((_value, key) => {
    if (UNIQUE_INIT_DATA_KEYS.has(key)) {
      if (seenKeys.has(key)) {
        hasDuplicateCriticalKey = true;
      }
      seenKeys.add(key);
    }
  });
  if (hasDuplicateCriticalKey) {
    return {
      ok: false,
      code: 'duplicate_param',
      message: 'داده احراز هویت ایتا دارای پارامتر تکراری و نامعتبر است.',
    };
  }

  const providedHash = String(params.get('hash') || '').trim().toLowerCase();
  if (!providedHash || !/^[a-f0-9]{64}$/.test(providedHash)) {
    return {
      ok: false,
      code: 'missing_hash',
      message: 'امضای دیجیتال داده ایتا نامعتبر است.',
    };
  }

  const pairs: string[] = [];
  params.forEach((value, key) => {
    if (key === 'hash') return;
    pairs.push(`${key}=${value}`);
  });
  pairs.sort();
  const dataCheckString = pairs.join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const computedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  const providedBuf = Buffer.from(providedHash, 'hex');
  const computedBuf = Buffer.from(computedHash, 'hex');
  if (providedBuf.length !== computedBuf.length || !crypto.timingSafeEqual(providedBuf, computedBuf)) {
    return {
      ok: false,
      code: 'invalid_signature',
      message: 'امضای احراز هویت ایتا تأیید نشد.',
    };
  }

  const authDate = Number(params.get('auth_date'));
  const nowSec = Math.floor(Date.now() / 1000);
  const maxAge = Number.isFinite(maxAgeSecondsRaw) && (maxAgeSecondsRaw as number) > 0
    ? Number(maxAgeSecondsRaw)
    : getEitaaAuthMaxAgeSeconds();

  if (!Number.isSafeInteger(authDate) || authDate <= 0) {
    return {
      ok: false,
      code: 'expired_auth_date',
      message: 'زمان صدور نشست ایتا نامعتبر است.',
    };
  }
  if (authDate - nowSec > FUTURE_SKEW_TOLERANCE_SEC) {
    return {
      ok: false,
      code: 'future_auth_date',
      message: 'ساعت داده ایتا نامعتبر است.',
    };
  }
  if (nowSec - authDate > maxAge) {
    return {
      ok: false,
      code: 'expired_auth_date',
      message: 'نشست ایتا منقضی شده است؛ لطفاً برنامک را مجدداً باز کنید.',
    };
  }

  const userJsonRaw = params.get('user');
  if (!userJsonRaw) {
    return {
      ok: false,
      code: 'missing_user',
      message: 'اطلاعات کاربر در داده ایتا موجود نیست.',
    };
  }

  let parsedUser: Record<string, unknown>;
  try {
    const obj = JSON.parse(userJsonRaw);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      throw new Error('not object');
    }
    parsedUser = obj as Record<string, unknown>;
  } catch {
    return {
      ok: false,
      code: 'invalid_user',
      message: 'ساختار اطلاعات کاربر ایتا نامعتبر است.',
    };
  }

  const numericId = Number(parsedUser.id);
  if (!Number.isSafeInteger(numericId) || numericId <= 0) {
    return {
      ok: false,
      code: 'invalid_user',
      message: 'شناسه کاربر ایتا نامعتبر است.',
    };
  }

  const sanitizeShort = (v: unknown, maxLen: number): string | undefined => {
    if (typeof v !== 'string') return undefined;
    // Strip control characters except regular spaces
    const clean = v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLen);
    return clean || undefined;
  };

  const photoUrlRaw = sanitizeShort(parsedUser.photo_url, 500);
  const safePhotoUrl = isSafeHttpsUrl(photoUrlRaw);

  const user: VerifiedEitaaUser = {
    id: numericId,
    firstName: sanitizeShort(parsedUser.first_name, 80) || 'کاربر ایتا',
    lastName: sanitizeShort(parsedUser.last_name, 80),
    username: sanitizeShort(parsedUser.username, 64),
    languageCode: sanitizeShort(parsedUser.language_code, 16),
    photoUrl: safePhotoUrl,
    allowsWriteToPm: parsedUser.allows_write_to_pm === true,
  };

  return {
    ok: true,
    data: {
      user,
      authDate,
      queryId: sanitizeShort(params.get('query_id'), 120),
      startParam: sanitizeShort(params.get('start_param'), 200),
      chatType: sanitizeShort(params.get('chat_type'), 32),
      chatInstance: sanitizeShort(params.get('chat_instance'), 120),
      rawHash: providedHash,
    },
  };
}

export function isEitaaRequestPath(pathname: string): boolean {
  const clean = String(pathname || '').split('?')[0];
  return clean === '/eitaa' || clean.startsWith('/eitaa/');
}

/**
 * Allows Web Eitaa iframe embedding and the official Eitaa SDK script
 * strictly for `/eitaa` routes while keeping the rest of Khime locked down.
 */
export function applyEitaaFrameHeaders(req: Request, res: Response, next: NextFunction): void {
  if (isEitaaRequestPath(req.path)) {
    res.removeHeader('X-Frame-Options');
    if (process.env.NODE_ENV === 'production') {
      res.setHeader(
        'Content-Security-Policy',
        [
          "default-src 'self'",
          "script-src 'self' https://developer.eitaa.com",
          "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
          "img-src 'self' data: blob: https:",
          "media-src 'self' blob:",
          "connect-src 'self' https://eitaayar.ir https://*.eitaa.com",
          "font-src 'self' data: https://fonts.gstatic.com",
          "worker-src 'self' blob:",
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
          "frame-ancestors 'self' https://web.eitaa.com https://*.eitaa.com https://eitaa.com",
          'upgrade-insecure-requests',
        ].join('; '),
      );
    }
  }
  next();
}

/**
 * Injects the official Eitaa Mini-App SDK and mode marker exclusively into HTML
 * responses served for `/eitaa` so regular Khime visitors never load Eitaa's script.
 */
export function injectEitaaIntoHtml(html: string): string {
  if (html.includes('developer.eitaa.com/eitaa-web-app.js')) return html;
  const snippet = [
    '  <meta name="khime-eitaa-mode" content="1" />',
    '  <script src="https://developer.eitaa.com/eitaa-web-app.js"></script>',
  ].join('\n');
  if (html.includes('</head>')) {
    return html.replace('</head>', `${snippet}\n</head>`);
  }
  return `${snippet}\n${html}`;
}

export function isEitaaClientHeader(req: Request): boolean {
  const clientHeader = String(req.headers['x-khime-client'] || '').trim().toLowerCase();
  if (clientHeader === 'eitaa') return true;
  const referer = String(req.headers.referer || '');
  try {
    if (referer) {
      const refUrl = new URL(referer);
      if (isEitaaRequestPath(refUrl.pathname)) return true;
    }
  } catch {
    /* ignore invalid referer */
  }
  return false;
}

/**
 * Optional server-side Eitaa Bot message sender for users who explicitly opted in
 * via `requestWriteAccess()` (Clause 10 compliant).
 */
export async function sendEitaaUserMessage(params: {
  chatId: number | string;
  text: string;
  botToken?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const token = String(params.botToken ?? getEitaaBotToken()).trim();
  if (!token) return { ok: false, error: 'bot_token_unconfigured' };
  const chatId = String(params.chatId || '').trim().replace(/^@+/, '');
  const text = String(params.text || '').trim().slice(0, 4096);
  if (!chatId || !text) return { ok: false, error: 'invalid_params' };

  const attempt = async (url: string, body: Record<string, unknown>) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const payload = (await response.json().catch(() => null)) as
        | { ok?: boolean; description?: string; error_code?: number }
        | null;
      if (response.ok && payload?.ok !== false) {
        return { ok: true as const, status: response.status };
      }
      const rawErr = payload?.description || `http_${response.status}`;
      return { ok: false as const, status: response.status, error: redactEitaaSecrets(rawErr, token) };
    } catch (err) {
      return {
        ok: false as const,
        status: 0,
        error: redactEitaaSecrets(err instanceof Error ? err.message : 'network_error', token),
      };
    } finally {
      clearTimeout(timeout);
    }
  };

  // Channel/handle targets commonly use EitaaYar's /api/{token}/sendMessage endpoint;
  // numeric user IDs from Mini-App also work via /api/app/sendMessage.
  const isNumericTarget = /^\d+$/.test(chatId);
  const attempts: Array<() => ReturnType<typeof attempt>> = isNumericTarget
    ? [
        () => attempt('https://eitaayar.ir/api/app/sendMessage', { token, chat_id: chatId, text }),
        () =>
          attempt(`https://eitaayar.ir/api/${encodeURIComponent(token)}/sendMessage`, {
            chat_id: chatId,
            text,
          }),
      ]
    : [
        () =>
          attempt(`https://eitaayar.ir/api/${encodeURIComponent(token)}/sendMessage`, {
            chat_id: chatId,
            text,
          }),
        () => attempt('https://eitaayar.ir/api/app/sendMessage', { token, chat_id: chatId, text }),
      ];

  let lastError = 'eitaa_api_rejected';
  for (const run of attempts) {
    const res = await run();
    if (res.ok) return { ok: true };
    lastError = res.error || lastError;
    // Network abort/DNS failure won't succeed on the second URL on the same host.
    if (res.status === 0) break;
  }
  return { ok: false, error: redactEitaaSecrets(lastError, token) };
}
