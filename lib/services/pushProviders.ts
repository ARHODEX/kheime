import crypto from 'crypto';
import * as webpushNs from 'web-push';
import { ensureVapidKeys, type PushSubscriptionRecord } from './webPush.ts';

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
 */
export type DeliveryStatus =
  | 'queued'
  | 'submitted'
  | 'accepted'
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
  // Enforce safe FCM data size ceiling by trimming custom keys first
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
    message: body, // backward-compatibility for existing service worker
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
  // Web Push safe payload ceiling ~3.5KB for broad browser compatibility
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

function redactSensitive(raw: string): string {
  return String(raw || '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/-----BEGIN[^-]+-----[\s\S]*?-----END[^-]+-----/g, '[PRIVATE_KEY_REDACTED]')
    .slice(0, 200);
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
    source: 'env' | 'persisted_auto' | 'missing';
    subject: string;
    receiptCapability: 'provider_accept_only';
  };
  fcm: {
    configured: boolean;
    projectIdConfigured: boolean;
    missingEnv: string[];
    supportsPlatforms: PushPlatform[];
    receiptCapability: 'provider_accept_only';
    note: string;
  };
  apns: {
    configured: boolean;
    mode: 'via_fcm_http_v1' | 'unconfigured';
    note: string;
  };
}> {
  const envVapid = Boolean(process.env.VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim());
  let vapidSource: 'env' | 'persisted_auto' | 'missing' = envVapid ? 'env' : 'missing';
  if (!envVapid) {
    try {
      const saved = await store.loadAppDocument<{ publicKey?: string; privateKey?: string }>('web_push_vapid');
      if (saved?.publicKey && saved?.privateKey) vapidSource = 'persisted_auto';
    } catch {
      /* ignore */
    }
  }
  const fcmCfg = loadFcmConfig();
  const missingEnv: string[] = [];
  if (!process.env.FCM_SERVICE_ACCOUNT_JSON?.trim()) missingEnv.push('FCM_SERVICE_ACCOUNT_JSON');
  if (!fcmCfg && !process.env.FCM_PROJECT_ID?.trim()) missingEnv.push('FCM_PROJECT_ID');

  return {
    webpush: {
      configured: vapidSource !== 'missing',
      source: vapidSource,
      subject: process.env.VAPID_SUBJECT?.trim() || 'mailto:push@khime.app',
      receiptCapability: 'provider_accept_only',
    },
    fcm: {
      configured: Boolean(fcmCfg),
      projectIdConfigured: Boolean(fcmCfg?.projectId),
      missingEnv,
      supportsPlatforms: ['android', 'ios'],
      receiptCapability: 'provider_accept_only',
      note: fcmCfg
        ? 'FCM HTTP v1 آماده است (پذیرش توسط سرویس‌دهنده برابر تحویل قطعی روی دستگاه نیست).'
        : 'برای ارسال واقعی Android/iOS، متغیرهای FCM_PROJECT_ID و FCM_SERVICE_ACCOUNT_JSON را تنظیم کنید.',
    },
    apns: {
      configured: Boolean(fcmCfg),
      mode: fcmCfg ? 'via_fcm_http_v1' : 'unconfigured',
      note: fcmCfg
        ? 'ارسال iOS از طریق APNs-over-FCM با payload اختصاصی apns انجام می‌شود (نیازمند APNs Auth Key در پروژه Firebase).'
        : 'کلید APNs/FCM پیکربندی نشده است.',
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
      errorCode: 'MISSING_SUBSCRIPTION',
      errorMessage: 'Web Push subscription missing endpoint or keys',
      receiptNote: 'invalid_before_submit',
    };
  }
  const vapid = await ensureVapidKeys(store);
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT?.trim() || 'mailto:push@khime.app',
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
      receiptNote: 'Provider accepted Web Push message; final device display is not guaranteed.',
    };
  } catch (err) {
    const statusCode = (err as { statusCode?: number }).statusCode;
    const message = redactSensitive(err instanceof Error ? err.message : String(err));
    if (statusCode === 404 || statusCode === 410) {
      return {
        status: 'invalid_registration',
        provider: 'webpush',
        platform: device.platform,
        statusCode,
        retryable: false,
        errorCode: `HTTP_${statusCode}`,
        errorMessage: message,
        receiptNote: 'Subscription expired or unsubscribed (404/410).',
      };
    }
    const retryable =
      statusCode === 429 ||
      (typeof statusCode === 'number' && statusCode >= 500) ||
      !statusCode;
    return {
      status: 'failed',
      provider: 'webpush',
      platform: device.platform,
      statusCode,
      retryable: statusCode === 413 ? false : retryable,
      errorCode: statusCode ? `HTTP_${statusCode}` : 'NETWORK_ERROR',
      errorMessage: message,
      receiptNote: statusCode === 413
        ? 'Payload exceeded Web Push size limit (413); non-retryable.'
        : retryable
          ? 'Transient Web Push failure; eligible for retry.'
          : 'Non-retryable Web Push failure.',
    };
  }
}

export async function defaultSendFcm(
  device: PushDeviceTarget,
  fcmMessage: FcmV1Message,
): Promise<ProviderSendResult> {
  const cfg = loadFcmConfig();
  if (!cfg) {
    return {
      status: 'skipped_unconfigured',
      provider: device.provider === 'apns' ? 'apns' : 'fcm',
      platform: device.platform,
      retryable: false,
      errorCode: 'FCM_NOT_CONFIGURED',
      errorMessage: 'FCM_SERVICE_ACCOUNT_JSON / FCM_PROJECT_ID not configured',
      receiptNote: 'Skipped because FCM credentials are not configured in this environment.',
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
        provider: device.provider === 'apns' ? 'apns' : 'fcm',
        platform: device.platform,
        providerMessageId: json.name,
        statusCode: res.status,
        retryable: false,
        receiptNote: 'FCM HTTP v1 accepted request; final device delivery cannot be confirmed without client receipt.',
      };
    }
    const fcmErrorCode = json.error?.details?.[0]?.errorCode || json.error?.status || `HTTP_${res.status}`;
    const safeErrorMsg = redactSensitive(json.error?.message || text);
    const isInvalidToken =
      fcmErrorCode === 'UNREGISTERED' ||
      (fcmErrorCode === 'INVALID_ARGUMENT' && /token/i.test(json.error?.message || '')) ||
      res.status === 404;
    if (isInvalidToken) {
      return {
        status: 'invalid_registration',
        provider: device.provider === 'apns' ? 'apns' : 'fcm',
        platform: device.platform,
        statusCode: res.status,
        retryable: false,
        errorCode: fcmErrorCode,
        errorMessage: safeErrorMsg,
        receiptNote: 'Provider reported invalid or unregistered device token.',
      };
    }
    const isConfigMismatch = fcmErrorCode === 'SENDER_ID_MISMATCH' || fcmErrorCode === 'THIRD_PARTY_AUTH_ERROR';
    const retryable =
      !isConfigMismatch &&
      (res.status === 429 || res.status >= 500 || fcmErrorCode === 'UNAVAILABLE' || fcmErrorCode === 'INTERNAL');
    return {
      status: 'failed',
      provider: device.provider === 'apns' ? 'apns' : 'fcm',
      platform: device.platform,
      statusCode: res.status,
      retryable,
      errorCode: fcmErrorCode,
      errorMessage: safeErrorMsg,
      receiptNote: isConfigMismatch
        ? 'Provider rejected credentials/sender configuration (non-retryable).'
        : retryable
          ? 'Transient FCM failure; eligible for retry.'
          : 'Non-retryable FCM failure.',
    };
  } catch (err) {
    const message = redactSensitive(err instanceof Error ? err.message : String(err));
    return {
      status: 'failed',
      provider: device.provider === 'apns' ? 'apns' : 'fcm',
      platform: device.platform,
      retryable: true,
      errorCode: 'NETWORK_ERROR',
      errorMessage: message,
      receiptNote: 'Network failure while contacting FCM HTTP v1; eligible for retry.',
    };
  }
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
      provider: device.provider,
      platform: device.platform,
      retryable: false,
      errorCode: 'NOTIFICATION_EXPIRED',
      errorMessage: 'Notification expired before submission to provider',
      receiptNote: 'Expired prior to send.',
    };
  }

  if (device.platform === 'web' || device.platform === 'pwa' || device.provider === 'webpush') {
    const transformed = transformPayloadForWeb(payload);
    const fn = adapters?.sendWebPush || defaultSendWebPush;
    return fn(device, transformed, store);
  }

  if (!device.token || device.token.length < 16) {
    return {
      status: 'invalid_registration',
      provider: device.provider,
      platform: device.platform,
      retryable: false,
      errorCode: 'INVALID_TOKEN',
      errorMessage: 'Push token missing or too short',
      receiptNote: 'invalid_before_submit',
    };
  }

  const transformed =
    device.platform === 'ios'
      ? transformPayloadForIosApnsViaFcm(payload, device.token)
      : transformPayloadForAndroidFcm(payload, device.token);

  const fn = adapters?.sendFcm || defaultSendFcm;
  return fn(device, transformed);
}
