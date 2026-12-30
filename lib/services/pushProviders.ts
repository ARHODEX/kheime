import crypto from 'crypto';
import * as webpushNs from 'web-push';
import {
  ensureVapidKeys,
  getVapidHealthSnapshot,
  normalizeVapidSubject,
  validateSafePushEndpoint,
  validateVapidKeyPair,
  verifyEndpointDnsIsPublic,
  type PushSubscriptionRecord,
} from './webPush.ts';

const webpush: typeof webpushNs = (
  (webpushNs as unknown as { default?: typeof webpushNs }).default ?? webpushNs
);

type DocStore = {
  loadAppDocument<T = unknown>(id: string): Promise<T | null>;
  saveAppDocument(id: string, payload: unknown): Promise<void>;
};

export type PushPlatform = 'android' | 'ios' | 'web' | 'pwa' | 'other';
export type PushProviderName = 'fcm' | 'apns' | 'webpush';

/**
 * Explicit delivery state machine.
 * Note: HTTP 2xx from FCM / APNs / Web Push means the provider *accepted* the request —
 * it does NOT guarantee final delivery onto the physical device screen.
 * `delivered` and `opened` are ONLY recorded from genuine client receipts.
 */
export type DeliveryStatus =
  | 'queued'
  | 'processing'
  | 'submitted'
  | 'accepted'
  | 'delivered'
  | 'opened'
  | 'failed'
  | 'expired'
  | 'invalid_registration'
  | 'skipped_unconfigured'
  | 'skipped_opt_out'
  | 'skipped_frequency_cap';

export type NotificationPriority = 'low' | 'normal' | 'high' | 'urgent';

export type NormalizedPushPayload = {
  notificationId: string;
  title: string;
  body: string;
  /** Legacy alias for body (backward compatibility). */
  message?: string;
  notificationType: string;
  category?: string;
  priority: NotificationPriority;
  imageUrl?: string;
  actionUrl?: string;
  deepLink?: string;
  relatedNawaId?: string;
  relatedArtistId?: string;
  relatedCollectionId?: string;
  customData?: Record<string, string | number | boolean | null>;
  expiresAt?: number;
  ttlSeconds?: number;
};

export type WebPushTransformedPayload = {
  payloadJson: string;
  options: {
    TTL: number;
    urgency: 'very-low' | 'low' | 'normal' | 'high';
  };
  parsed: Record<string, unknown>;
};

export type FcmV1Message = {
  message: {
    token: string;
    notification: {
      title: string;
      body: string;
      image?: string;
    };
    data: Record<string, string>;
    android?: {
      priority: 'NORMAL' | 'HIGH';
      ttl: string;
      notification?: {
        channel_id?: string;
        image?: string;
        click_action?: string;
        sound?: string;
      };
    };
    apns?: {
      headers: Record<string, string>;
      payload: {
        aps: {
          alert: { title: string; body: string };
          sound: string;
          badge?: number;
          'mutable-content'?: number;
          category?: string;
        };
      };
      fcm_options?: {
        image?: string;
      };
    };
  };
};

export type ProviderSendResult = {
  status: DeliveryStatus;
  provider: PushProviderName;
  platform: PushPlatform;
  providerMessageId?: string;
  statusCode?: number;
  retryable: boolean;
  retryAfterMs?: number;
  shouldDeactivateDevice?: boolean;
  errorCode?: string;
  errorMessage?: string;
  receiptNote: string;
};

export type PushDeviceTarget = {
  deviceId: string;
  username: string;
  platform: PushPlatform;
  provider: PushProviderName;
  token?: string;
  subscription?: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  };
};

export type PushProviderAdapters = {
  sendWebPush?: (
    device: PushDeviceTarget,
    transformed: WebPushTransformedPayload,
    store: DocStore,
  ) => Promise<ProviderSendResult>;
  sendFcm?: (
    device: PushDeviceTarget,
    message: FcmV1Message,
  ) => Promise<ProviderSendResult>;
};

export const WEB_PUSH_MAX_TITLE = 120;
export const WEB_PUSH_MAX_BODY = 280;
export const FCM_MAX_TITLE = 120;
export const FCM_MAX_BODY = 500;
export const FCM_MAX_DATA_BYTES = 3800;
export const DEFAULT_TTL_SECONDS = 12 * 60 * 60;

export function sanitizeHttpOrRelativeUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1200) return undefined;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
  } catch {
    return undefined;
  }
  return undefined;
}

export function sanitizeImageUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1200) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
  } catch {
    return undefined;
  }
  return undefined;
}

export function sanitizeDeepLink(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 600) return undefined;
  if (/^(javascript|data|vbscript):/i.test(trimmed)) return undefined;
  if (trimmed.startsWith('/') || /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed;
  return undefined;
}

function truncateUtf8(input: string, maxChars: number): string {
  const s = String(input || '').trim();
  if (s.length <= maxChars) return s;
  return `${s.slice(0, Math.max(0, maxChars - 1))}…`;
}

function computeTtlSeconds(payload: NormalizedPushPayload): number {
  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.expiresAt && Number.isFinite(payload.expiresAt)) {
    const remaining = Math.floor(payload.expiresAt / 1000) - nowSec;
    if (remaining <= 0) return 0;
    return Math.min(28 * 24 * 60 * 60, remaining);
  }
  if (payload.ttlSeconds && Number.isFinite(payload.ttlSeconds)) {
    return Math.max(60, Math.min(28 * 24 * 60 * 60, Math.floor(payload.ttlSeconds)));
  }
  return DEFAULT_TTL_SECONDS;
}

function buildCompactDataMap(payload: NormalizedPushPayload): Record<string, string> {
  const map: Record<string, string> = {
    notificationId: String(payload.notificationId || ''),
    notificationType: String(payload.notificationType || 'info'),
  };
  if (payload.category) map.category = String(payload.category).slice(0, 60);
  if (payload.actionUrl) {
    const url = sanitizeHttpOrRelativeUrl(payload.actionUrl);
    if (url) map.actionUrl = url;
  }
  if (payload.deepLink) {
    const link = sanitizeDeepLink(payload.deepLink);
    if (link) map.deepLink = link;
  }
  if (payload.relatedNawaId) map.relatedNawaId = String(payload.relatedNawaId).slice(0, 240);
  if (payload.relatedArtistId) map.relatedArtistId = String(payload.relatedArtistId).slice(0, 240);
  if (payload.relatedCollectionId) map.relatedCollectionId = String(payload.relatedCollectionId).slice(0, 240);
  if (payload.imageUrl) {
    const img = sanitizeImageUrl(payload.imageUrl);
    if (img) map.imageUrl = img;
  }
  if (payload.customData && typeof payload.customData === 'object') {
    for (const [key, value] of Object.entries(payload.customData)) {
      if (value === undefined || value === null || value === '') continue;
      const safeKey = key.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 48);
      if (!safeKey || safeKey in map || safeKey.startsWith('gcm') || safeKey.startsWith('google')) continue;
      map[safeKey] = String(value).slice(0, 300);
    }
  }
  const coreKeys = new Set([
    'notificationId',
    'notificationType',
    'actionUrl',
    'deepLink',
    'relatedNawaId',
    'relatedArtistId',
    'relatedCollectionId',
  ]);
  while (Buffer.byteLength(JSON.stringify(map), 'utf8') > FCM_MAX_DATA_BYTES) {
    const removable = Object.keys(map).find((k) => !coreKeys.has(k));
    if (!removable) break;
    delete map[removable];
  }
  return map;
}

export function transformPayloadForWeb(payload: NormalizedPushPayload): WebPushTransformedPayload {
  const ttl = computeTtlSeconds(payload);
  const title = truncateUtf8(payload.title || 'خیمه', WEB_PUSH_MAX_TITLE);
  const body = truncateUtf8(payload.body || payload.message || '', WEB_PUSH_MAX_BODY);
  const parsed: Record<string, unknown> = {
    id: String(payload.notificationId || Date.now()),
    notificationId: String(payload.notificationId || Date.now()),
    title,
    body,
    message: body,
    type: payload.notificationType || 'info',
  };
  const img = sanitizeImageUrl(payload.imageUrl);
  if (img) parsed.image = img;
  const actionUrl = sanitizeHttpOrRelativeUrl(payload.actionUrl);
  if (actionUrl) parsed.actionUrl = actionUrl;
  const deepLink = sanitizeDeepLink(payload.deepLink);
  if (deepLink) parsed.deepLink = deepLink;
  if (payload.relatedNawaId) parsed.relatedNawaId = payload.relatedNawaId;
  if (payload.relatedArtistId) parsed.relatedArtistId = payload.relatedArtistId;
  if (payload.relatedCollectionId) parsed.relatedCollectionId = payload.relatedCollectionId;
  if (payload.customData && typeof payload.customData === 'object') {
    const cleanMeta: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(payload.customData)) {
      if (v === undefined || v === null || v === '') continue;
      cleanMeta[k] = typeof v === 'string' ? v.slice(0, 200) : v;
    }
    if (Object.keys(cleanMeta).length > 0) parsed.data = cleanMeta;
  }

  let payloadJson = JSON.stringify(parsed);
  if (Buffer.byteLength(payloadJson, 'utf8') > 3500 && 'data' in parsed) {
    delete parsed.data;
    payloadJson = JSON.stringify(parsed);
  }
  const urgencyMap: Record<NotificationPriority, 'very-low' | 'low' | 'normal' | 'high'> = {
    low: 'low',
    normal: 'normal',
    high: 'high',
    urgent: 'high',
  };
  return {
    payloadJson,
    options: {
      TTL: ttl > 0 ? ttl : 60,
      urgency: urgencyMap[payload.priority] || 'normal',
    },
    parsed,
  };
}

export function transformPayloadForAndroidFcm(
  payload: NormalizedPushPayload,
  token: string,
): FcmV1Message {
  const ttl = computeTtlSeconds(payload);
  const title = truncateUtf8(payload.title || 'خیمه', FCM_MAX_TITLE);
  const body = truncateUtf8(payload.body || payload.message || '', FCM_MAX_BODY);
  const image = sanitizeImageUrl(payload.imageUrl);
  const data = buildCompactDataMap(payload);
  const highPriority = payload.priority === 'high' || payload.priority === 'urgent';

  const message: FcmV1Message['message'] = {
    token,
    notification: {
      title,
      body,
      ...(image ? { image } : {}),
    },
    data,
    android: {
      priority: highPriority ? 'HIGH' : 'NORMAL',
      ttl: `${Math.max(60, ttl)}s`,
      notification: {
        channel_id: payload.category === 'marketing' ? 'khime_announcements' : 'khime_general',
        ...(image ? { image } : {}),
        sound: 'default',
      },
    },
  };
  return { message };
}

export function transformPayloadForIosApnsViaFcm(
  payload: NormalizedPushPayload,
  token: string,
): FcmV1Message {
  const ttl = computeTtlSeconds(payload);
  const title = truncateUtf8(payload.title || 'خیمه', FCM_MAX_TITLE);
  const body = truncateUtf8(payload.body || payload.message || '', FCM_MAX_BODY);
  const image = sanitizeImageUrl(payload.imageUrl);
  const data = buildCompactDataMap(payload);
  const highPriority = payload.priority === 'high' || payload.priority === 'urgent';
  const apnsExpiration = Math.floor(Date.now() / 1000) + Math.max(60, ttl);

  const aps: NonNullable<FcmV1Message['message']['apns']>['payload']['aps'] = {
    alert: { title, body },
    sound: 'default',
    ...(image ? { 'mutable-content': 1 } : {}),
    ...(payload.category ? { category: payload.category.slice(0, 60) } : {}),
  };

  return {
    message: {
      token,
      notification: {
        title,
        body,
        ...(image ? { image } : {}),
      },
      data,
      apns: {
        headers: {
          'apns-priority': highPriority ? '10' : '5',
          'apns-expiration': String(apnsExpiration),
        },
        payload: { aps },
        ...(image ? { fcm_options: { image } } : {}),
      },
    },
  };
}

type FcmServiceAccount = {
  project_id?: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
};

let cachedFcmToken: { accessToken: string; expiresAt: number } | null = null;

export function redactSensitive(raw: string): string {
  return String(raw || '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/-----BEGIN[^-]+-----[\s\S]*?-----END[^-]+-----/g, '[PRIVATE_KEY_REDACTED]')
    // Mask full push endpoint path/token in logs and error reports while retaining hostname
    .replace(/https?:\/\/([^/\s]+)\/[^\s"'<>]+/gi, 'https://$1/[ENDPOINT_REDACTED]')
    .replace(/khm_[A-Za-z0-9_-]{8,}/g, 'khm_[REDACTED]')
    .slice(0, 220);
}

function parseRetryAfterMs(rawHeader: unknown): number | undefined {
  if (typeof rawHeader !== 'string' && typeof rawHeader !== 'number') return undefined;
  const val = String(rawHeader).trim();
  if (!val) return undefined;
  if (/^\d+$/.test(val)) {
    const sec = Number(val);
    if (Number.isFinite(sec) && sec >= 0) {
      return Math.max(1_000, Math.min(120_000, sec * 1000));
    }
  }
  const dateMs = Date.parse(val);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    return Math.max(1_000, Math.min(120_000, delta));
  }
  return undefined;
}

function isTimeoutError(err: unknown, message: string): boolean {
  const name = (err as { name?: string })?.name || '';
  const code = (err as { code?: string })?.code || '';
  return (
    name === 'AbortError' ||
    code === 'ETIMEDOUT' ||
    code === 'ESOCKETTIMEDOUT' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    /timeout|timed out|aborted/i.test(message)
  );
}

function loadFcmConfig(): { projectId: string; serviceAccount: FcmServiceAccount } | null {
  const rawJson = process.env.FCM_SERVICE_ACCOUNT_JSON?.trim();
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson) as FcmServiceAccount;
    const projectId = process.env.FCM_PROJECT_ID?.trim() || parsed.project_id?.trim() || '';
    const keyNormalized = typeof parsed.private_key === 'string' ? parsed.private_key.replace(/\\n/g, '\n') : '';
    const hasPemHeader = /-----BEGIN (RSA )?PRIVATE KEY-----/.test(keyNormalized);
    if (!projectId || !parsed.client_email || !hasPemHeader) return null;
    return { projectId, serviceAccount: { ...parsed, private_key: keyNormalized } };
  } catch {
    return null;
  }
}

export async function getPushProvidersStatus(store: DocStore): Promise<{
  webpush: {
    configured: boolean;
    keyValid: boolean;
    keyPairMatched: boolean;
    source: 'env' | 'persisted_auto' | 'missing';
    publicKeyFingerprint: string | null;
    backupPresent: boolean;
    backupEncrypted: boolean;
    subject: string;
    receiptCapability: 'provider_accept_only';
    warning?: string;
    note: string;
  };
  androidWebPush: {
    configured: boolean;
    ready: boolean;
    optional: false;
    note: string;
  };
  fcm: {
    configured: boolean;
    optional: true;
    projectIdConfigured: boolean;
    missingEnv: string[];
    supportsPlatforms: PushPlatform[];
    receiptCapability: 'provider_accept_only';
    statusLabel: string;
    note: string;
  };
  apns: {
    configured: boolean;
    mode: 'via_fcm_http_v1' | 'unconfigured';
    statusLabel: string;
    note: string;
  };
}> {
  const vapid = await getVapidHealthSnapshot(store);
  const fcmCfg = loadFcmConfig();
  const missingEnv: string[] = [];
  if (!process.env.FCM_SERVICE_ACCOUNT_JSON?.trim()) missingEnv.push('FCM_SERVICE_ACCOUNT_JSON');
  if (!fcmCfg && !process.env.FCM_PROJECT_ID?.trim()) missingEnv.push('FCM_PROJECT_ID');

  const webpushReady = vapid.configured && vapid.keyPairMatched;

  return {
    webpush: {
      configured: vapid.configured,
      keyValid: vapid.keyValid,
      keyPairMatched: vapid.keyPairMatched,
      source: vapid.source,
      publicKeyFingerprint: vapid.publicKeyFingerprint,
      backupPresent: vapid.backupPresent,
      backupEncrypted: vapid.backupEncrypted,
      subject: vapid.subject,
      receiptCapability: 'provider_accept_only',
      ...(vapid.warning ? { warning: vapid.warning } : {}),
      note: webpushReady
        ? 'Web Push + VAPID آماده ارسال برای اندروید (UnifiedPush)، وب و PWA است.'
        : 'کلیدهای VAPID هنوز مقداردهی یا تأیید نشده‌اند.',
    },
    androidWebPush: {
      configured: webpushReady,
      ready: webpushReady,
      optional: false,
      note: webpushReady
        ? 'ارسال پوش اندروید از طریق UnifiedPush + Web Push بدون نیاز به Firebase آماده است.'
        : 'برای ارسال Android Web Push، وضعیت کلیدهای VAPID را بررسی کنید.',
    },
    fcm: {
      configured: Boolean(fcmCfg),
      optional: true,
      projectIdConfigured: Boolean(fcmCfg?.projectId),
      missingEnv,
      supportsPlatforms: ['android', 'ios'],
      receiptCapability: 'provider_accept_only',
      statusLabel: fcmCfg ? 'آماده' : 'اختیاری، تنظیم‌نشده',
      note: fcmCfg
        ? 'FCM HTTP v1 آماده است (پذیرش توسط سرویس‌دهنده برابر تحویل قطعی روی دستگاه نیست).'
        : 'FCM HTTP v1 اختیاری است؛ ارسال پوش اندروید بدون Firebase از مسیر UnifiedPush + Web Push انجام می‌شود. در صورت نیاز به توکن‌های مستقیم FCM یا iOS، متغیرهای FCM_PROJECT_ID و FCM_SERVICE_ACCOUNT_JSON را تنظیم کنید.',
    },
    apns: {
      configured: Boolean(fcmCfg),
      mode: fcmCfg ? 'via_fcm_http_v1' : 'unconfigured',
      statusLabel: fcmCfg ? 'آماده' : 'نیازمند تنظیم',
      note: fcmCfg
        ? 'ارسال iOS از طریق APNs-over-FCM با payload اختصاصی apns انجام می‌شود (نیازمند APNs Auth Key در پروژه Firebase).'
        : 'برای ارسال به iOS (APNs via FCM)، تنظیمات Firebase و کلید APNs لازم است.',
    },
  };
}

function base64Url(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function getFcmAccessToken(sa: FcmServiceAccount): Promise<string> {
  if (cachedFcmToken && cachedFcmToken.expiresAt > Date.now() + 60_000) {
    return cachedFcmToken.accessToken;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const tokenUri = sa.token_uri || 'https://oauth2.googleapis.com/token';
  const claims = base64Url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: tokenUri,
    iat: nowSec,
    exp: nowSec + 3600,
  }));
  const signingInput = `${header}.${claims}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  const signature = base64Url(signer.sign(sa.private_key.replace(/\\n/g, '\n')));
  const jwt = `${signingInput}.${signature}`;

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 10_000);
  let res: Response;
  try {
    res = await fetch(tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: jwt,
      }),
      signal: ac.signal,
    });
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`FCM OAuth token exchange failed (${res.status}): ${redactSensitive(text)}`);
  }
  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) throw new Error('FCM OAuth response missing access_token');
  cachedFcmToken = {
    accessToken: data.access_token,
    expiresAt: Date.now() + Math.max(300, Number(data.expires_in || 3600)) * 1000,
  };
  return data.access_token;
}

export async function defaultSendWebPush(
  device: PushDeviceTarget,
  transformed: WebPushTransformedPayload,
  store: DocStore,
): Promise<ProviderSendResult> {
  if (!device.subscription?.endpoint || !device.subscription?.keys) {
    return {
      status: 'invalid_registration',
      provider: 'webpush',
      platform: device.platform,
      retryable: false,
      shouldDeactivateDevice: true,
      errorCode: 'MISSING_SUBSCRIPTION',
      errorMessage: 'اطلاعات اشتراک Web Push ناقص است.',
      receiptNote: 'invalid_before_submit',
    };
  }

  const urlGuard = validateSafePushEndpoint(device.subscription.endpoint);
  if (urlGuard.ok === false) {
    return {
      status: 'invalid_registration',
      provider: 'webpush',
      platform: device.platform,
      retryable: false,
      shouldDeactivateDevice: true,
      errorCode: 'UNSAFE_ENDPOINT',
      errorMessage: urlGuard.reason,
      receiptNote: 'Blocked disallowed push endpoint destination.',
    };
  }

  const dnsGuard = await verifyEndpointDnsIsPublic(device.subscription.endpoint);
  if (dnsGuard.ok === false) {
    return {
      status: 'failed',
      provider: 'webpush',
      platform: device.platform,
      retryable: false,
      errorCode: 'ENDPOINT_DNS_BLOCKED',
      errorMessage: dnsGuard.reason,
      receiptNote: 'Blocked non-public or unresolvable endpoint host.',
    };
  }

  const vapid = await ensureVapidKeys(store);
  const vapidCheck = validateVapidKeyPair(vapid.publicKey, vapid.privateKey);
  if (!vapidCheck.valid) {
    return {
      status: 'failed',
      provider: 'webpush',
      platform: device.platform,
      retryable: false,
      errorCode: 'VAPID_CONFIG_ERROR',
      errorMessage: `تنظیمات VAPID معتبر نیست: ${vapidCheck.reason || 'عدم تطابق کلیدها'}`,
      receiptNote: 'Invalid or mismatched VAPID key pair; check environment/database configuration.',
    };
  }

  webpush.setVapidDetails(
    normalizeVapidSubject(process.env.VAPID_SUBJECT),
    vapid.publicKey,
    vapid.privateKey,
  );

  try {
    const result = await webpush.sendNotification(
      device.subscription as PushSubscriptionRecord,
      transformed.payloadJson,
      { ...transformed.options, timeout: 10_000 },
    );
    return {
      status: 'accepted',
      provider: 'webpush',
      platform: device.platform,
      statusCode: result?.statusCode,
      retryable: false,
      receiptNote: 'پذیرفته‌شده توسط سرویس پوش (Web Push)؛ تحویل نهایی پس از تأیید دستگاه ثبت می‌شود.',
    };
  } catch (err) {
    const wpErr = err as { statusCode?: number; headers?: Record<string, string | string[]> };
    const statusCode = wpErr.statusCode;
    const rawMsg = err instanceof Error ? err.message : String(err);
    const message = redactSensitive(rawMsg);

    if (statusCode === 410) {
      return {
        status: 'expired',
        provider: 'webpush',
        platform: device.platform,
        statusCode,
        retryable: false,
        shouldDeactivateDevice: true,
        errorCode: 'HTTP_410_EXPIRED',
        errorMessage: 'اشتراک منقضی شده و توسط سرویس‌دهنده لغو گردید (410).',
        receiptNote: 'Subscription expired (410 Gone); device deactivated.',
      };
    }
    if (statusCode === 404) {
      return {
        status: 'invalid_registration',
        provider: 'webpush',
        platform: device.platform,
        statusCode,
        retryable: false,
        shouldDeactivateDevice: true,
        errorCode: 'HTTP_404',
        errorMessage: 'اشتراک روی سرویس‌دهنده یافت نشد (404).',
        receiptNote: 'Subscription not found (404); device deactivated.',
      };
    }
    if (statusCode === 401 || statusCode === 403) {
      return {
        status: 'failed',
        provider: 'webpush',
        platform: device.platform,
        statusCode,
        retryable: false,
        errorCode: 'AUTH_ERROR',
        errorMessage: `خطای احراز هویت VAPID (${statusCode})؛ کلیدهای عمومی/خصوصی یا موضوع VAPID را بررسی کنید.`,
        receiptNote: 'VAPID authentication failed (401/403); verify key pair configuration.',
      };
    }
    if (statusCode === 413) {
      return {
        status: 'failed',
        provider: 'webpush',
        platform: device.platform,
        statusCode,
        retryable: false,
        errorCode: 'PAYLOAD_TOO_LARGE',
        errorMessage: 'حجم محتوای اعلان بیش از سقف مجاز سرویس Web Push است (413).',
        receiptNote: 'Payload exceeded Web Push size limit (413); non-retryable.',
      };
    }
    if (statusCode === 429) {
      const retryAfterHeader = wpErr.headers?.['retry-after'];
      const retryAfterMs = parseRetryAfterMs(Array.isArray(retryAfterHeader) ? retryAfterHeader[0] : retryAfterHeader);
      return {
        status: 'failed',
        provider: 'webpush',
        platform: device.platform,
        statusCode,
        retryable: true,
        retryAfterMs,
        errorCode: 'RATE_LIMITED',
        errorMessage: 'محدودیت نرخ درخواست از سمت سرویس پوش (429)؛ در صف تلاش مجدد قرار گرفت.',
        receiptNote: 'Provider rate limit (429); retrying after backoff/Retry-After.',
      };
    }
    if (typeof statusCode === 'number' && statusCode >= 500) {
      return {
        status: 'failed',
        provider: 'webpush',
        platform: device.platform,
        statusCode,
        retryable: true,
        errorCode: `HTTP_${statusCode}`,
        errorMessage: `خطای موقت سرویس پوش (${statusCode}): ${message}`,
        receiptNote: 'Transient 5xx Web Push failure; eligible for exponential backoff retry.',
      };
    }
    if (isTimeoutError(err, rawMsg)) {
      return {
        status: 'failed',
        provider: 'webpush',
        platform: device.platform,
        retryable: true,
        errorCode: 'TIMEOUT',
        errorMessage: 'اتمام زمان انتظار در ارتباط با سرویس پوش (Timeout).',
        receiptNote: 'Request timed out; eligible for bounded retry.',
      };
    }
    const retryable = !statusCode;
    return {
      status: 'failed',
      provider: 'webpush',
      platform: device.platform,
      statusCode,
      retryable,
      errorCode: statusCode ? `HTTP_${statusCode}` : 'NETWORK_ERROR',
      errorMessage: message,
      receiptNote: retryable
        ? 'Transient network Web Push failure; eligible for retry.'
        : 'Non-retryable Web Push failure.',
    };
  }
}

export async function defaultSendFcm(
  device: PushDeviceTarget,
  fcmMessage: FcmV1Message,
): Promise<ProviderSendResult> {
  const providerOut: PushProviderName = device.provider === 'apns' ? 'apns' : 'fcm';
  const cfg = loadFcmConfig();
  if (!cfg) {
    return {
      status: 'skipped_unconfigured',
      provider: providerOut,
      platform: device.platform,
      retryable: false,
      errorCode: 'FCM_NOT_CONFIGURED',
      errorMessage: 'FCM_SERVICE_ACCOUNT_JSON / FCM_PROJECT_ID تنظیم نشده است.',
      receiptNote: 'Skipped because optional FCM credentials are not configured in this environment.',
    };
  }
  try {
    const accessToken = await getFcmAccessToken(cfg.serviceAccount);
    const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/messages:send`;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 10_000);
    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(fcmMessage),
        signal: ac.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    const text = await res.text().catch(() => '');
    let json: { name?: string; error?: { status?: string; message?: string; details?: Array<{ errorCode?: string }> } } = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      /* ignore */
    }
    if (res.ok) {
      return {
        status: 'accepted',
        provider: providerOut,
        platform: device.platform,
        providerMessageId: json.name,
        statusCode: res.status,
        retryable: false,
        receiptNote: 'FCM HTTP v1 accepted request; final device delivery cannot be confirmed without client receipt.',
      };
    }
    const fcmErrorCode = json.error?.details?.[0]?.errorCode || json.error?.status || `HTTP_${res.status}`;
    const safeErrorMsg = redactSensitive(json.error?.message || text);

    if (res.status === 410) {
      return {
        status: 'expired',
        provider: providerOut,
        platform: device.platform,
        statusCode: res.status,
        retryable: false,
        shouldDeactivateDevice: true,
        errorCode: 'HTTP_410_EXPIRED',
        errorMessage: safeErrorMsg || 'توکن منقضی شده است (410).',
        receiptNote: 'Provider reported expired token (410).',
      };
    }

    const isInvalidToken =
      fcmErrorCode === 'UNREGISTERED' ||
      (fcmErrorCode === 'INVALID_ARGUMENT' && /token/i.test(json.error?.message || '')) ||
      res.status === 404;
    if (isInvalidToken) {
      return {
        status: 'invalid_registration',
        provider: providerOut,
        platform: device.platform,
        statusCode: res.status,
        retryable: false,
        shouldDeactivateDevice: true,
        errorCode: fcmErrorCode,
        errorMessage: safeErrorMsg,
        receiptNote: 'Provider reported invalid or unregistered device token.',
      };
    }

    if (res.status === 401 || res.status === 403 || fcmErrorCode === 'THIRD_PARTY_AUTH_ERROR' || fcmErrorCode === 'SENDER_ID_MISMATCH') {
      return {
        status: 'failed',
        provider: providerOut,
        platform: device.platform,
        statusCode: res.status,
        retryable: false,
        errorCode: 'AUTH_ERROR',
        errorMessage: `خطای احراز هویت/تنظیمات FCM (${res.status}): ${safeErrorMsg}`,
        receiptNote: 'Provider rejected credentials/sender configuration (401/403); check settings.',
      };
    }

    if (res.status === 413) {
      return {
        status: 'failed',
        provider: providerOut,
        platform: device.platform,
        statusCode: res.status,
        retryable: false,
        errorCode: 'PAYLOAD_TOO_LARGE',
        errorMessage: 'حجم پیام از سقف مجاز FCM بیشتر است (413).',
        receiptNote: 'Payload exceeded FCM size limit (413).',
      };
    }

    if (res.status === 429) {
      const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
      return {
        status: 'failed',
        provider: providerOut,
        platform: device.platform,
        statusCode: res.status,
        retryable: true,
        retryAfterMs,
        errorCode: 'RATE_LIMITED',
        errorMessage: safeErrorMsg || 'محدودیت نرخ درخواست FCM (429)',
        receiptNote: 'FCM rate limit (429); retrying after Retry-After.',
      };
    }

    const retryable = res.status >= 500 || fcmErrorCode === 'UNAVAILABLE' || fcmErrorCode === 'INTERNAL';
    return {
      status: 'failed',
      provider: providerOut,
      platform: device.platform,
      statusCode: res.status,
      retryable,
      errorCode: fcmErrorCode,
      errorMessage: safeErrorMsg,
      receiptNote: retryable
        ? 'Transient FCM failure; eligible for retry.'
        : 'Non-retryable FCM failure.',
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const message = redactSensitive(rawMsg);
    const timeout = isTimeoutError(err, rawMsg);
    return {
      status: 'failed',
      provider: providerOut,
      platform: device.platform,
      retryable: true,
      errorCode: timeout ? 'TIMEOUT' : 'NETWORK_ERROR',
      errorMessage: timeout ? 'اتمام زمان انتظار در ارتباط با FCM (Timeout).' : message,
      receiptNote: 'Network/timeout failure while contacting FCM HTTP v1; eligible for retry.',
    };
  }
}

export function resolveEffectiveProvider(
  deviceOrPlatform: Pick<PushDeviceTarget, 'platform' | 'provider'> | PushPlatform,
  explicitProvider?: PushProviderName,
): PushProviderName {
  let platform: PushPlatform;
  let provider: PushProviderName | undefined;

  if (typeof deviceOrPlatform === 'string') {
    platform = deviceOrPlatform;
    provider = explicitProvider;
  } else if (deviceOrPlatform && typeof deviceOrPlatform === 'object') {
    platform = deviceOrPlatform.platform;
    provider = deviceOrPlatform.provider;
  } else {
    return 'webpush';
  }

  if (provider === 'webpush' || provider === 'fcm' || provider === 'apns') {
    return provider;
  }
  if (platform === 'web' || platform === 'pwa') return 'webpush';
  if (platform === 'ios') return 'apns';
  return 'fcm';
}

export async function dispatchToDevice(
  device: PushDeviceTarget,
  payload: NormalizedPushPayload,
  store: DocStore,
  adapters?: PushProviderAdapters,
): Promise<ProviderSendResult> {
  if (payload.expiresAt && Number.isFinite(payload.expiresAt) && payload.expiresAt <= Date.now()) {
    return {
      status: 'expired',
      provider: resolveEffectiveProvider(device),
      platform: device.platform,
      retryable: false,
      errorCode: 'NOTIFICATION_EXPIRED',
      errorMessage: 'زمان اعتبار اعلان پیش از ارسال به پایان رسیده است.',
      receiptNote: 'Expired prior to send.',
    };
  }

  const provider = resolveEffectiveProvider(device);

  try {
    if (provider === 'webpush') {
      const transformed = transformPayloadForWeb(payload);
      const fn = adapters?.sendWebPush || defaultSendWebPush;
      return await fn(device, transformed, store);
    }

    if (!device.token || device.token.length < 16) {
      return {
        status: 'invalid_registration',
        provider,
        platform: device.platform,
        retryable: false,
        shouldDeactivateDevice: true,
        errorCode: 'INVALID_TOKEN',
        errorMessage: 'توکن اعلان نامعتبر یا خالی است.',
        receiptNote: 'invalid_before_submit',
      };
    }

    const transformed =
      provider === 'apns' || device.platform === 'ios'
        ? transformPayloadForIosApnsViaFcm(payload, device.token)
        : transformPayloadForAndroidFcm(payload, device.token);

    const fn = adapters?.sendFcm || defaultSendFcm;
    return await fn(device, transformed);
  } catch (err) {
    // Isolate unexpected provider exceptions so one service failure never aborts others
    const rawMsg = err instanceof Error ? err.message : String(err);
    return {
      status: 'failed',
      provider,
      platform: device.platform,
      retryable: true,
      errorCode: 'PROVIDER_EXCEPTION',
      errorMessage: redactSensitive(rawMsg),
      receiptNote: 'Unexpected provider dispatch error; isolated from other providers.',
    };
  }
}
