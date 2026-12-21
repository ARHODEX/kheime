import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  decryptTelegramBotToken,
  encryptTelegramBotToken,
  isEncryptedTokenEnvelope,
  resolveTelegramTokenKeyConfig,
} from './telegramTokenCrypto';

export const PLATFORM_INTEGRATIONS_DOC_ID = 'platform_integrations';
export const CLEAR_SECRET_SENTINEL = '__CLEAR__';

export interface PlatformIntegrationsPublicConfig {
  // SEO & Analytics
  siteName: string;
  siteUrl: string;
  defaultSeoDescription: string;
  googleSiteVerification: string;
  bingSiteVerification: string;
  yandexSiteVerification: string;
  ga4MeasurementId: string;
  robotsIndex: boolean;
  // Push & Notifications (non-secret identifiers)
  vapidPublicKey: string;
  vapidSubject: string;
  fcmProjectId: string;
  fcmClientEmail: string;
  apnsTopic: string;
  // Email / SMTP (non-secret)
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpFrom: string;
  // Payments / Donation
  donationEnabled: boolean;
  donationGatewayUrl: string;
  // OAuth (non-secret client ID)
  googleClientId: string;
  // Public backup download base URL override (optional; falls back to siteUrl / APP_URL)
  publicBackupBaseUrl: string;
}

export type SecretFieldKey =
  | 'vapidPrivateKey'
  | 'fcmPrivateKey'
  | 'smtpPass'
  | 'donationMerchantId'
  | 'smsIrApiKey'
  | 'googleClientSecret';

export interface SecretFieldMeta {
  key: SecretFieldKey;
  envNames: string[];
  label: string;
}

export const SECRET_FIELDS: SecretFieldMeta[] = [
  { key: 'vapidPrivateKey', envNames: ['VAPID_PRIVATE_KEY'], label: 'کلید خصوصی VAPID (Web Push)' },
  { key: 'fcmPrivateKey', envNames: ['FCM_PRIVATE_KEY'], label: 'کلید خصوصی Firebase FCM' },
  { key: 'smtpPass', envNames: ['SMTP_PASS', 'SMTP_PASSWORD'], label: 'رمز عبور سرور SMTP' },
  { key: 'donationMerchantId', envNames: ['DONATION_MERCHANT_ID', 'ZARINPAL_MERCHANT_ID'], label: 'کد درگاه / مرچنت حمایت مالی' },
  { key: 'smsIrApiKey', envNames: ['SMS_IR_API_KEY', 'SMS_API_KEY'], label: 'کلید API سامانه پیامک' },
  { key: 'googleClientSecret', envNames: ['GOOGLE_CLIENT_SECRET'], label: 'Google OAuth Client Secret' },
];

export const SECRET_FIELD_SET = new Set<string>(SECRET_FIELDS.map((f) => f.key));

interface StoredIntegrationsDoc {
  version: 1;
  updatedAt: number;
  updatedBy: string;
  config: Partial<PlatformIntegrationsPublicConfig>;
  encryptedSecrets: Partial<Record<SecretFieldKey, string>>;
}

export interface SecretStatusView {
  key: SecretFieldKey;
  label: string;
  configured: boolean;
  source: 'admin' | 'env' | 'none';
  masked: string;
  updatedAt: number | null;
}

export interface EnvReadinessItem {
  key: string;
  label: string;
  configured: boolean;
  category: 'database' | 'cache' | 'search' | 'security' | 'runtime';
}

export interface IntegrationsPublicPayload {
  version: 1;
  updatedAt: number;
  updatedBy: string;
  encryptionKeyReady: boolean;
  config: PlatformIntegrationsPublicConfig;
  secrets: Record<SecretFieldKey, SecretStatusView>;
  envReadiness: EnvReadinessItem[];
}

export const DEFAULT_INTEGRATIONS_CONFIG: PlatformIntegrationsPublicConfig = {
  siteName: 'خیمه',
  siteUrl: '',
  defaultSeoDescription: '',
  googleSiteVerification: '',
  bingSiteVerification: '',
  yandexSiteVerification: '',
  ga4MeasurementId: '',
  robotsIndex: true,
  vapidPublicKey: '',
  vapidSubject: '',
  fcmProjectId: '',
  fcmClientEmail: '',
  apnsTopic: '',
  smtpHost: '',
  smtpPort: 587,
  smtpUser: '',
  smtpFrom: '',
  donationEnabled: false,
  donationGatewayUrl: '',
  googleClientId: '',
  publicBackupBaseUrl: '',
};

let cache: { doc: StoredIntegrationsDoc; expiresAt: number } | null = null;
const CACHE_TTL_MS = 20_000;

export function invalidateIntegrationsCache(): void {
  cache = null;
}

function maskValue(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.length <= 6) return '••••••';
  return `${s.slice(0, 3)}••••••${s.slice(-3)}`;
}

function readEnvFirst(names: string[]): string {
  for (const name of names) {
    const val = String(process.env[name] || '').trim();
    if (val) return val;
  }
  return '';
}

function validateOptionalHttpUrl(raw: unknown, fieldLabel: string): string {
  const s = String(raw ?? '').trim().replace(/\/+$/, '');
  if (!s) return '';
  let parsed: URL;
  try {
    parsed = new URL(s);
  } catch {
    throw new Error(`نشانی «${fieldLabel}» نامعتبر است.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`نشانی «${fieldLabel}» باید با http:// یا https:// شروع شود.`);
  }
  return parsed.toString().replace(/\/+$/, '');
}

function clampString(raw: unknown, maxLen: number): string {
  return String(raw ?? '').trim().slice(0, maxLen);
}

async function loadStoredDoc(store: MontiboxDataStore): Promise<StoredIntegrationsDoc> {
  const now = Date.now();
  if (cache && now < cache.expiresAt) return cache.doc;
  const raw = await store
    .loadAppDocument<Partial<StoredIntegrationsDoc> | null>(PLATFORM_INTEGRATIONS_DOC_ID)
    .catch(() => null);
  const doc: StoredIntegrationsDoc = {
    version: 1,
    updatedAt: Number(raw?.updatedAt || 0),
    updatedBy: String(raw?.updatedBy || ''),
    config: raw?.config && typeof raw.config === 'object' ? { ...raw.config } : {},
    encryptedSecrets:
      raw?.encryptedSecrets && typeof raw.encryptedSecrets === 'object'
        ? { ...raw.encryptedSecrets }
        : {},
  };
  cache = { doc, expiresAt: now + CACHE_TTL_MS };
  return doc;
}

export function getEffectivePublicConfigFromDoc(
  stored: Partial<PlatformIntegrationsPublicConfig>,
): PlatformIntegrationsPublicConfig {
  return {
    siteName: clampString(stored.siteName || process.env.SITE_NAME || DEFAULT_INTEGRATIONS_CONFIG.siteName, 80) || 'خیمه',
    siteUrl: clampString(stored.siteUrl || process.env.PUBLIC_URL || process.env.APP_URL || '', 300).replace(/\/+$/, ''),
    defaultSeoDescription: clampString(stored.defaultSeoDescription || '', 320),
    googleSiteVerification: clampString(stored.googleSiteVerification || process.env.GOOGLE_SITE_VERIFICATION || '', 200),
    bingSiteVerification: clampString(stored.bingSiteVerification || process.env.BING_SITE_VERIFICATION || '', 200),
    yandexSiteVerification: clampString(stored.yandexSiteVerification || process.env.YANDEX_SITE_VERIFICATION || '', 200),
    ga4MeasurementId: clampString(stored.ga4MeasurementId || process.env.GA4_MEASUREMENT_ID || '', 64),
    robotsIndex: stored.robotsIndex !== undefined ? Boolean(stored.robotsIndex) : true,
    vapidPublicKey: clampString(stored.vapidPublicKey || process.env.VAPID_PUBLIC_KEY || '', 300),
    vapidSubject: clampString(stored.vapidSubject || process.env.VAPID_SUBJECT || '', 200),
    fcmProjectId: clampString(stored.fcmProjectId || process.env.FCM_PROJECT_ID || '', 120),
    fcmClientEmail: clampString(stored.fcmClientEmail || process.env.FCM_CLIENT_EMAIL || '', 200),
    apnsTopic: clampString(stored.apnsTopic || process.env.APNS_TOPIC || '', 160),
    smtpHost: clampString(stored.smtpHost || process.env.SMTP_HOST || '', 200),
    smtpPort: Math.max(1, Math.min(65535, Math.round(Number(stored.smtpPort ?? process.env.SMTP_PORT ?? 587)) || 587)),
    smtpUser: clampString(stored.smtpUser || process.env.SMTP_USER || '', 200),
    smtpFrom: clampString(stored.smtpFrom || process.env.SMTP_FROM || '', 200),
    donationEnabled: stored.donationEnabled !== undefined ? Boolean(stored.donationEnabled) : false,
    donationGatewayUrl: clampString(stored.donationGatewayUrl || process.env.DONATION_GATEWAY_URL || '', 400),
    googleClientId: clampString(stored.googleClientId || process.env.GOOGLE_CLIENT_ID || '', 240),
    publicBackupBaseUrl: clampString(stored.publicBackupBaseUrl || process.env.PUBLIC_BACKUP_BASE_URL || '', 300).replace(/\/+$/, ''),
  };
}

export async function getIntegrationsConfig(store: MontiboxDataStore): Promise<PlatformIntegrationsPublicConfig> {
  const doc = await loadStoredDoc(store);
  return getEffectivePublicConfigFromDoc(doc.config);
}

/** Resolve a secret server-side only (never expose over HTTP). */
export async function resolveIntegrationSecret(
  store: MontiboxDataStore,
  key: SecretFieldKey,
): Promise<string> {
  const doc = await loadStoredDoc(store);
  const envMeta = SECRET_FIELDS.find((f) => f.key === key);
  const envelope = doc.encryptedSecrets[key];
  if (envelope && isEncryptedTokenEnvelope(envelope)) {
    try {
      return decryptTelegramBotToken(envelope).token;
    } catch {
      /* fallback to env below */
    }
  }
  return envMeta ? readEnvFirst(envMeta.envNames) : '';
}

export async function getPublicIntegrationsPayload(
  store: MontiboxDataStore,
): Promise<IntegrationsPublicPayload> {
  const doc = await loadStoredDoc(store);
  const config = getEffectivePublicConfigFromDoc(doc.config);
  const encryptionKeyReady = Boolean(resolveTelegramTokenKeyConfig());

  const secrets = {} as Record<SecretFieldKey, SecretStatusView>;
  for (const field of SECRET_FIELDS) {
    const envelope = doc.encryptedSecrets[field.key];
    const envVal = readEnvFirst(field.envNames);
    if (envelope && isEncryptedTokenEnvelope(envelope)) {
      let masked = '••••••';
      try {
        masked = maskValue(decryptTelegramBotToken(envelope).token);
      } catch {
        masked = 'رمزنگاری‌شده (نیاز به کلید)';
      }
      secrets[field.key] = {
        key: field.key,
        label: field.label,
        configured: true,
        source: 'admin',
        masked,
        updatedAt: doc.updatedAt || null,
      };
    } else if (envVal) {
      secrets[field.key] = {
        key: field.key,
        label: field.label,
        configured: true,
        source: 'env',
        masked: maskValue(envVal),
        updatedAt: null,
      };
    } else {
      secrets[field.key] = {
        key: field.key,
        label: field.label,
        configured: false,
        source: 'none',
        masked: '',
        updatedAt: null,
      };
    }
  }

  const envReadiness: EnvReadinessItem[] = [
    { key: 'MONGO_URI', label: 'پایگاه داده MongoDB', configured: Boolean(process.env.MONGO_URI || process.env.MONGODB_URI), category: 'database' },
    { key: 'REDIS_URL', label: 'حافظه Redis (محفل و نشست‌ها)', configured: Boolean(process.env.REDIS_URL), category: 'cache' },
    { key: 'MEILI_HOST', label: 'موتور جستجوی Meilisearch', configured: Boolean(process.env.MEILI_HOST), category: 'search' },
    { key: 'TELEGRAM_TOKEN_ENCRYPTION_KEY', label: 'کلید رمزنگاری توکن‌ها و کلیدهای API', configured: encryptionKeyReady, category: 'security' },
    { key: 'BACKUP_ENCRYPTION_KEY', label: 'کلید رمزنگاری بکاپ‌ها', configured: Boolean(process.env.BACKUP_ENCRYPTION_KEY), category: 'security' },
    { key: 'SESSION_SECRET', label: 'کلید امضای نشست‌ها و لینک‌های بکاپ', configured: Boolean(process.env.SESSION_SECRET || process.env.BACKUP_LINK_SECRET), category: 'security' },
    { key: 'APP_URL', label: 'نشانی عمومی سرور (APP_URL / PUBLIC_URL)', configured: Boolean(process.env.APP_URL || process.env.PUBLIC_URL || config.siteUrl), category: 'runtime' },
  ];

  return {
    version: 1,
    updatedAt: doc.updatedAt,
    updatedBy: doc.updatedBy,
    encryptionKeyReady,
    config,
    secrets,
    envReadiness,
  };
}

export async function updateIntegrations(
  store: MontiboxDataStore,
  patch: {
    config?: Partial<PlatformIntegrationsPublicConfig>;
    secrets?: Partial<Record<SecretFieldKey, string>>;
  },
  actor: string,
): Promise<IntegrationsPublicPayload> {
  const doc = await loadStoredDoc(store);
  const nextConfig: Partial<PlatformIntegrationsPublicConfig> = { ...doc.config };

  if (patch.config && typeof patch.config === 'object') {
    const c = patch.config;
    if (c.siteName !== undefined) nextConfig.siteName = clampString(c.siteName, 80) || 'خیمه';
    if (c.siteUrl !== undefined) nextConfig.siteUrl = validateOptionalHttpUrl(c.siteUrl, 'نشانی سایت');
    if (c.defaultSeoDescription !== undefined) nextConfig.defaultSeoDescription = clampString(c.defaultSeoDescription, 320);
    if (c.googleSiteVerification !== undefined) nextConfig.googleSiteVerification = clampString(c.googleSiteVerification, 200);
    if (c.bingSiteVerification !== undefined) nextConfig.bingSiteVerification = clampString(c.bingSiteVerification, 200);
    if (c.yandexSiteVerification !== undefined) nextConfig.yandexSiteVerification = clampString(c.yandexSiteVerification, 200);
    if (c.ga4MeasurementId !== undefined) {
      const ga = clampString(c.ga4MeasurementId, 64);
      if (ga && !/^(G|GT|UA)-[A-Za-z0-9-]+$/i.test(ga)) {
        throw new Error('شناسه Google Analytics نامعتبر است (مثال: G-XXXXXXXXXX).');
      }
      nextConfig.ga4MeasurementId = ga;
    }
    if (c.robotsIndex !== undefined) nextConfig.robotsIndex = Boolean(c.robotsIndex);
    if (c.vapidPublicKey !== undefined) nextConfig.vapidPublicKey = clampString(c.vapidPublicKey, 300);
    if (c.vapidSubject !== undefined) {
      const sub = clampString(c.vapidSubject, 200);
      if (sub && !sub.startsWith('mailto:') && !sub.startsWith('https://') && !sub.startsWith('http://')) {
        throw new Error('مقدار VAPID Subject باید با mailto: یا https:// شروع شود.');
      }
      nextConfig.vapidSubject = sub;
    }
    if (c.fcmProjectId !== undefined) nextConfig.fcmProjectId = clampString(c.fcmProjectId, 120);
    if (c.fcmClientEmail !== undefined) nextConfig.fcmClientEmail = clampString(c.fcmClientEmail, 200);
    if (c.apnsTopic !== undefined) nextConfig.apnsTopic = clampString(c.apnsTopic, 160);
    if (c.smtpHost !== undefined) nextConfig.smtpHost = clampString(c.smtpHost, 200);
    if (c.smtpPort !== undefined) {
      nextConfig.smtpPort = Math.max(1, Math.min(65535, Math.round(Number(c.smtpPort) || 587)));
    }
    if (c.smtpUser !== undefined) nextConfig.smtpUser = clampString(c.smtpUser, 200);
    if (c.smtpFrom !== undefined) nextConfig.smtpFrom = clampString(c.smtpFrom, 200);
    if (c.donationEnabled !== undefined) nextConfig.donationEnabled = Boolean(c.donationEnabled);
    if (c.donationGatewayUrl !== undefined) {
      nextConfig.donationGatewayUrl = validateOptionalHttpUrl(c.donationGatewayUrl, 'نشانی درگاه حمایت');
    }
    if (c.googleClientId !== undefined) nextConfig.googleClientId = clampString(c.googleClientId, 240);
    if (c.publicBackupBaseUrl !== undefined) {
      nextConfig.publicBackupBaseUrl = validateOptionalHttpUrl(c.publicBackupBaseUrl, 'نشانی دانلود بکاپ');
    }
  }

  const nextSecrets: Partial<Record<SecretFieldKey, string>> = { ...doc.encryptedSecrets };
  if (patch.secrets && typeof patch.secrets === 'object') {
    for (const [k, rawVal] of Object.entries(patch.secrets)) {
      if (!SECRET_FIELD_SET.has(k)) continue;
      const secretKey = k as SecretFieldKey;
      const val = String(rawVal ?? '').trim();
      if (!val) continue; // Keep existing secret unchanged if blank
      if (val === CLEAR_SECRET_SENTINEL) {
        delete nextSecrets[secretKey];
        continue;
      }
      // Fail-closed encryption with AES-256-GCM
      const { envelope } = encryptTelegramBotToken(val);
      nextSecrets[secretKey] = envelope;
    }
  }

  const updatedDoc: StoredIntegrationsDoc = {
    version: 1,
    updatedAt: Date.now(),
    updatedBy: String(actor || 'owner').slice(0, 64),
    config: nextConfig,
    encryptedSecrets: nextSecrets,
  };
  await store.saveAppDocument(PLATFORM_INTEGRATIONS_DOC_ID, updatedDoc);
  cache = { doc: updatedDoc, expiresAt: Date.now() + CACHE_TTL_MS };
  return getPublicIntegrationsPayload(store);
}
