import crypto from 'crypto';
import type { MontiboxDataStore, UserRow } from '../persistence/montiboxDataStore.ts';
import {
  dispatchToDevice,
  redactSensitive,
  resolveEffectiveProvider,
  sanitizeDeepLink,
  sanitizeHttpOrRelativeUrl,
  sanitizeImageUrl,
  type DeliveryStatus,
  type NormalizedPushPayload,
  type NotificationPriority,
  type PushDeviceTarget,
  type PushPlatform,
  type PushProviderAdapters,
  type PushProviderName,
} from './pushProviders.ts';
import { validateSafePushEndpoint } from './webPush.ts';
import {
  evaluateUserSegmentMatch,
  type AudienceSegmentCriteria,
  type TrackMeta,
} from './listeningIntelligence.ts';

const DEVICES_DOC_ID = 'push_devices';
const LEGACY_WEB_SUBS_DOC_ID = 'push_subscriptions';
const DELIVERIES_DOC_ID = 'notification_deliveries';
const MAX_DEVICES = 30_000;
const MAX_DELIVERY_RECORDS = 5_000;
const MAX_RETRY_ATTEMPTS = 3;
const DISPATCH_CONCURRENCY = 10;
const DISPATCH_CHUNK_SIZE = 100;
const STUCK_PROCESSING_MS = 2 * 60_000;

export type NotificationCategory =
  | 'announcement'
  | 'release'
  | 'recommendation'
  | 'marketing'
  | 'system'
  | 'telpat';

export type NotificationTargetMode = 'all' | 'users' | 'segment' | 'platforms' | 'device';

export type NotificationTarget = {
  mode: NotificationTargetMode;
  usernames?: string[];
  excludeUsernames?: string[];
  platforms?: PushPlatform[];
  providers?: PushProviderName[];
  deviceIds?: string[];
  segment?: AudienceSegmentCriteria;
};

export type NotificationChannels = {
  inApp: boolean;
  push: boolean;
};

export type NotificationLifecycleStatus =
  | 'draft'
  | 'scheduled'
  | 'queued'
  | 'sending'
  | 'sent'
  | 'partially_failed'
  | 'failed'
  | 'cancelled';

export type PushDeliverySummary = {
  targetedDevices: number;
  queued: number;
  processing: number;
  submitted: number;
  accepted: number;
  delivered: number;
  opened: number;
  failed: number;
  expired: number;
  invalidRegistration: number;
  skippedUnconfigured: number;
  skippedOptOut: number;
  skippedFrequencyCap: number;
  receiptNote: string;
};

export type RichNotificationRecord = {
  id: string;
  title: string;
  /** Legacy field preserved for backward compatibility with older clients. */
  message: string;
  body: string;
  type: string;
  category: NotificationCategory;
  priority: NotificationPriority;
  imageUrl?: string;
  image?: string;
  actionUrl?: string;
  deepLink?: string;
  relatedNawaId?: string;
  relatedArtistId?: string;
  relatedCollectionId?: string;
  metadata?: Record<string, unknown>;
  timestamp: number;
  createdAt: number;
  updatedAt?: number;
  expiresAt?: number;
  scheduledAt?: number;
  sentAt?: number;
  cancelledAt?: number;
  isTest?: boolean;
  channels: NotificationChannels;
  target: NotificationTarget;
  status: NotificationLifecycleStatus;
  idempotencyKey?: string;
  createdBy?: string;
  inAppStatus: 'skipped' | 'queued' | 'active' | 'expired' | 'cancelled';
  pushSummary: PushDeliverySummary;
};

export type PushDeviceRecord = {
  deviceId: string;
  username: string;
  platform: PushPlatform;
  provider: PushProviderName;
  token?: string;
  subscription?: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  };
  appVersion?: string;
  osVersion?: string;
  deviceName?: string;
  active: boolean;
  createdAt: number;
  lastSeenAt: number;
  updatedAt: number;
  invalidReason?: string;
  invalidatedAt?: number;
};

export type DeliveryLogRecord = {
  deliveryId: string;
  notificationId: string;
  channel: 'in_app' | 'push';
  username: string;
  deviceId?: string;
  endpointHash?: string;
  platform?: PushPlatform;
  provider?: PushProviderName;
  status: DeliveryStatus;
  attempts: number;
  maxAttempts: number;
  nextRetryAt?: number;
  providerMessageId?: string;
  statusCode?: number;
  errorCode?: string;
  errorMessage?: string;
  receiptNote: string;
  createdAt: number;
  updatedAt: number;
  submittedAt?: number;
  acceptedAt?: number;
  deliveredAt?: number;
  openedAt?: number;
};

export type UserNotificationPreferences = {
  inAppEnabled: boolean;
  pushEnabled: boolean;
  marketingEnabled: boolean;
  recommendationsEnabled: boolean;
  releasesEnabled: boolean;
  announcementsEnabled: boolean;
  telpatEnabled: boolean;
  maxPushesPerDay: number;
  quietHours: {
    enabled: boolean;
    startHour: number;
    endHour: number;
    tzOffsetMinutes: number;
  };
  updatedAt: number;
};

export type UserNotificationState = {
  readIds: string[];
  dismissedIds: string[];
  readAllBefore?: number;
};

export const DEFAULT_NOTIFICATION_PREFERENCES = (): UserNotificationPreferences => ({
  inAppEnabled: true,
  pushEnabled: true,
  marketingEnabled: true,
  recommendationsEnabled: true,
  releasesEnabled: true,
  announcementsEnabled: true,
  telpatEnabled: true,
  maxPushesPerDay: 5,
  quietHours: {
    enabled: false,
    startHour: 23,
    endHour: 8,
    tzOffsetMinutes: 210, // Asia/Tehran +3:30
  },
  updatedAt: Date.now(),
});

let deviceChain: Promise<unknown> = Promise.resolve();
function serialDevices<T>(fn: () => Promise<T>): Promise<T> {
  const run = deviceChain.then(fn, fn);
  deviceChain = run.then(() => undefined, () => undefined);
  return run;
}

let deliveryChain: Promise<unknown> = Promise.resolve();
function serialDeliveries<T>(fn: () => Promise<T>): Promise<T> {
  const run = deliveryChain.then(fn, fn);
  deliveryChain = run.then(() => undefined, () => undefined);
  return run;
}

export function emptyPushSummary(): PushDeliverySummary {
  return {
    targetedDevices: 0,
    queued: 0,
    processing: 0,
    submitted: 0,
    accepted: 0,
    delivered: 0,
    opened: 0,
    failed: 0,
    expired: 0,
    invalidRegistration: 0,
    skippedUnconfigured: 0,
    skippedOptOut: 0,
    skippedFrequencyCap: 0,
    receiptNote: 'پذیرش پیام توسط سرویس‌دهنده (Web Push / FCM / APNs) به معنای تحویل قطعی روی دستگاه نیست؛ وضعیت‌های delivered و opened تنها با تأیید واقعی کلاینت ثبت می‌شوند.',
  };
}

export function normalizePlatform(raw: unknown): PushPlatform {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'android' || v === 'ios' || v === 'web' || v === 'pwa') return v;
  return 'other';
}

function normalizeProvider(
  platform: PushPlatform,
  raw: unknown,
  hasWebPushSubscription = false,
): PushProviderName {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'webpush' || v === 'unifiedpush') return 'webpush';
  if (v === 'fcm') return 'fcm';
  if (v === 'apns') return 'apns';
  if (platform === 'web' || platform === 'pwa') return 'webpush';
  if (platform === 'android' && hasWebPushSubscription) return 'webpush';
  if (platform === 'ios') return hasWebPushSubscription ? 'webpush' : 'apns';
  return hasWebPushSubscription ? 'webpush' : 'fcm';
}

export function hashEndpointId(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 16);
}

function computeRetryBackoffMs(attempt: number, retryAfterMs?: number, baseDelayMs = 1500): number {
  if (retryAfterMs && Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    const jitter = Math.floor(Math.random() * Math.min(500, baseDelayMs));
    return Math.min(120_000, retryAfterMs + jitter);
  }
  const exp = baseDelayMs * Math.pow(2, Math.max(0, attempt - 1));
  const jitter = Math.floor(Math.random() * Math.max(10, Math.round(exp * 0.25)));
  return Math.min(60_000, exp + jitter);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

export async function readAllDevices(store: MontiboxDataStore): Promise<PushDeviceRecord[]> {
  const saved = await store.loadAppDocument<PushDeviceRecord[]>(DEVICES_DOC_ID);
  const devices: PushDeviceRecord[] = Array.isArray(saved)
    ? saved.filter((d) => d && d.deviceId && d.username).map((d) => ({
        ...d,
        provider: resolveEffectiveProvider(d),
      }))
    : [];

  // Merge legacy Web Push subscriptions only if not already tracked in unified push_devices
  const legacy = await store.loadAppDocument<Array<{ endpoint: string; keys: { p256dh: string; auth: string }; username: string; updatedAt: number }>>(LEGACY_WEB_SUBS_DOC_ID);
  if (Array.isArray(legacy) && legacy.length > 0) {
    const existingEndpoints = new Set(devices.map((d) => d.subscription?.endpoint).filter(Boolean));
    for (const sub of legacy) {
      if (!sub?.endpoint || !sub?.username || !validateSafePushEndpoint(sub.endpoint).ok) continue;
      if (existingEndpoints.has(sub.endpoint)) continue;
      existingEndpoints.add(sub.endpoint);
      devices.push({
        deviceId: `web_${hashEndpointId(sub.endpoint)}`,
        username: sub.username,
        platform: 'web',
        provider: 'webpush',
        subscription: { endpoint: sub.endpoint, keys: sub.keys },
        active: true,
        createdAt: sub.updatedAt || Date.now(),
        lastSeenAt: sub.updatedAt || Date.now(),
        updatedAt: sub.updatedAt || Date.now(),
      });
    }
  }
  return devices;
}

export async function registerPushDevice(
  store: MontiboxDataStore,
  username: string,
  body: Record<string, unknown>,
): Promise<{ ok: true; device: PushDeviceRecord } | { ok: false; error: string }> {
  const cleanUser = username.trim();
  if (!cleanUser) return { ok: false, error: 'کاربر احراز هویت نشده است.' };

  const rawSubCandidate = (body.subscription && typeof body.subscription === 'object' ? body.subscription : body) as {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
  };
  const hasSubShape = Boolean(
    typeof rawSubCandidate?.endpoint === 'string' &&
    rawSubCandidate.endpoint.trim().length > 0,
  );

  const platform = normalizePlatform(body.platform);
  const provider = normalizeProvider(platform, body.provider, hasSubShape);
  const appVersion = typeof body.appVersion === 'string' ? body.appVersion.trim().slice(0, 48) : undefined;
  const osVersion = typeof body.osVersion === 'string' ? body.osVersion.trim().slice(0, 48) : undefined;
  const deviceName = typeof body.deviceName === 'string' ? body.deviceName.trim().slice(0, 80) : undefined;
  const now = Date.now();

  let token: string | undefined;
  let subscription: PushDeviceRecord['subscription'] | undefined;
  let derivedDeviceId = typeof body.deviceId === 'string' ? body.deviceId.trim().replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, 120) : '';

  if (provider === 'webpush') {
    const endpoint = typeof rawSubCandidate.endpoint === 'string' ? rawSubCandidate.endpoint.trim() : '';
    const p256dh = typeof rawSubCandidate.keys?.p256dh === 'string' ? rawSubCandidate.keys.p256dh.trim() : '';
    const auth = typeof rawSubCandidate.keys?.auth === 'string' ? rawSubCandidate.keys.auth.trim() : '';
    const endpointCheck = validateSafePushEndpoint(endpoint);
    if (endpointCheck.ok === false) {
      return { ok: false, error: endpointCheck.reason };
    }
    if (p256dh.length < 8 || p256dh.length > 256 || auth.length < 8 || auth.length > 256) {
      return { ok: false, error: 'اطلاعات کلید اشتراک Web Push نامعتبر است.' };
    }
    subscription = { endpoint, keys: { p256dh, auth } };
    if (!derivedDeviceId) {
      derivedDeviceId = `${platform === 'other' ? 'web' : platform}_wp_${hashEndpointId(endpoint)}`;
    }
  } else {
    const rawToken = typeof body.token === 'string' ? body.token.trim() : '';
    if (rawToken.length < 16 || rawToken.length > 4096) {
      return { ok: false, error: 'توکن اعلان نامعتبر است.' };
    }
    token = rawToken;
    if (!derivedDeviceId) derivedDeviceId = `${platform}_${hashEndpointId(rawToken)}`;
  }

  return serialDevices(async () => {
    const current = await readAllDevices(store);
    const existingIdx = current.findIndex((d) =>
      (d.deviceId === derivedDeviceId && d.username === cleanUser) ||
      (token && d.token === token) ||
      (subscription && d.subscription?.endpoint === subscription.endpoint),
    );
    const existingSameUser =
      existingIdx >= 0 && current[existingIdx].username === cleanUser ? current[existingIdx] : null;
    // Never carry over another user's device metadata or keep prior owner's binding on reassignment
    const preservedDeviceId = existingSameUser?.deviceId || derivedDeviceId;
    const record: PushDeviceRecord = {
      deviceId: preservedDeviceId,
      username: cleanUser,
      platform,
      provider,
      ...(token ? { token } : {}),
      ...(subscription ? { subscription } : {}),
      appVersion: appVersion ?? existingSameUser?.appVersion,
      osVersion: osVersion ?? existingSameUser?.osVersion,
      deviceName: deviceName ?? existingSameUser?.deviceName,
      active: true,
      createdAt: existingSameUser?.createdAt ?? now,
      lastSeenAt: now,
      updatedAt: now,
    };

    const filtered = current.filter((d) =>
      !(d.deviceId === derivedDeviceId && d.username === cleanUser) &&
      !(d.deviceId === preservedDeviceId && d.username === cleanUser) &&
      !(token && d.token === token) &&
      !(subscription && d.subscription?.endpoint === subscription.endpoint),
    );
    const next = [record, ...filtered].slice(0, MAX_DEVICES);
    await store.saveAppDocument(DEVICES_DOC_ID, next);

    // Prevent legacy push_subscriptions from holding a stale entry for another username with this endpoint
    if (subscription?.endpoint) {
      const legacy = await store.loadAppDocument<Array<{ endpoint: string; username: string }>>(LEGACY_WEB_SUBS_DOC_ID);
      if (Array.isArray(legacy) && legacy.some((s) => s?.endpoint === subscription!.endpoint && s.username !== cleanUser)) {
        await store.saveAppDocument(
          LEGACY_WEB_SUBS_DOC_ID,
          legacy.filter((s) => s?.endpoint !== subscription!.endpoint),
        );
      }
    }

    return { ok: true as const, device: record };
  });
}

export async function rotatePushDeviceToken(
  store: MontiboxDataStore,
  username: string,
  params: { deviceId?: string; oldToken?: string; newToken?: string; subscription?: PushDeviceRecord['subscription'] },
): Promise<{ ok: true; device: PushDeviceRecord } | { ok: false; error: string }> {
  const cleanUser = username.trim();
  const now = Date.now();
  return serialDevices(async () => {
    const current = await readAllDevices(store);
    const idx = current.findIndex((d) =>
      d.username === cleanUser &&
      ((params.deviceId && d.deviceId === params.deviceId) ||
        (params.oldToken && d.token === params.oldToken)),
    );
    if (idx === -1) return { ok: false as const, error: 'دستگاه یافت نشد.' };
    const device = { ...current[idx] };
    let newToken: string | undefined;
    let newSubEndpoint: string | undefined;
    if (resolveEffectiveProvider(device) === 'webpush') {
      const endpoint = typeof params.subscription?.endpoint === 'string' ? params.subscription.endpoint.trim() : '';
      const p256dh = typeof params.subscription?.keys?.p256dh === 'string' ? params.subscription.keys.p256dh.trim() : '';
      const auth = typeof params.subscription?.keys?.auth === 'string' ? params.subscription.keys.auth.trim() : '';
      const urlCheck = validateSafePushEndpoint(endpoint);
      if (urlCheck.ok === false || p256dh.length < 8 || p256dh.length > 256 || auth.length < 8 || auth.length > 256) {
        return { ok: false as const, error: urlCheck.ok === false ? urlCheck.reason : 'اشتراک جدید نامعتبر است.' };
      }
      newSubEndpoint = endpoint;
      device.subscription = { endpoint: newSubEndpoint, keys: { p256dh, auth } };
    } else {
      const nt = String(params.newToken || '').trim();
      if (nt.length < 16 || nt.length > 4096) {
        return { ok: false as const, error: 'توکن جدید نامعتبر است.' };
      }
      newToken = nt;
      device.token = nt;
    }
    device.active = true;
    device.invalidReason = undefined;
    device.invalidatedAt = undefined;
    device.lastSeenAt = now;
    device.updatedAt = now;
    const next = current.filter((d, i) => {
      if (i === idx) return true;
      if (newToken && d.token === newToken) return false;
      if (newSubEndpoint && d.subscription?.endpoint === newSubEndpoint) return false;
      return true;
    });
    const replacedIdx = next.findIndex((d) => d.deviceId === device.deviceId && d.username === cleanUser);
    if (replacedIdx >= 0) next[replacedIdx] = device;
    else next.unshift(device);
    await store.saveAppDocument(DEVICES_DOC_ID, next);
    return { ok: true as const, device };
  });
}

export async function deactivatePushDevice(
  store: MontiboxDataStore,
  username: string,
  selector: { deviceId?: string; token?: string; endpoint?: string; reason?: string; allForUser?: boolean },
): Promise<boolean> {
  const cleanUser = username.trim();
  if (!cleanUser) return false;
  return serialDevices(async () => {
    const current = await readAllDevices(store);
    let changed = false;
    const now = Date.now();
    const deactivatedEndpoints = new Set<string>();
    const next = current.map((d) => {
      if (d.username !== cleanUser) return d;
      const matches =
        selector.allForUser === true ||
        Boolean(selector.deviceId && d.deviceId === selector.deviceId) ||
        Boolean(selector.token && d.token === selector.token) ||
        Boolean(selector.endpoint && d.subscription?.endpoint === selector.endpoint);
      if (!matches) return d;
      if (d.subscription?.endpoint) deactivatedEndpoints.add(d.subscription.endpoint);
      if (!d.active) return d;
      changed = true;
      return {
        ...d,
        active: false,
        invalidReason: selector.reason || 'user_logout',
        invalidatedAt: now,
        updatedAt: now,
      };
    });
    if (changed) {
      await store.saveAppDocument(DEVICES_DOC_ID, next);
    }
    if (selector.endpoint || deactivatedEndpoints.size > 0) {
      const legacy = await store.loadAppDocument<Array<{ endpoint: string; username: string }>>(LEGACY_WEB_SUBS_DOC_ID);
      if (Array.isArray(legacy)) {
        const filteredLegacy = legacy.filter((s) => {
          if (s.username !== cleanUser) return true;
          if (selector.allForUser) return false;
          if (selector.endpoint && s.endpoint === selector.endpoint) return false;
          if (deactivatedEndpoints.has(s.endpoint)) return false;
          return true;
        });
        if (filteredLegacy.length !== legacy.length) {
          await store.saveAppDocument(LEGACY_WEB_SUBS_DOC_ID, filteredLegacy);
        }
      }
    }
    return changed;
  });
}

export async function listUserDevicesSanitized(
  store: MontiboxDataStore,
  username: string,
): Promise<Array<Omit<PushDeviceRecord, 'token' | 'subscription'> & { hasToken: boolean }>> {
  const devices = await readAllDevices(store);
  return devices
    .filter((d) => d.username === username)
    .map(({ token, subscription, ...rest }) => ({
      ...rest,
      hasToken: Boolean(token || subscription?.endpoint),
    }));
}

export async function listAllDevicesSanitizedForAdmin(
  store: MontiboxDataStore,
  limit = 200,
): Promise<Array<Omit<PushDeviceRecord, 'token' | 'subscription'> & { hasToken: boolean }>> {
  const devices = await readAllDevices(store);
  return devices
    .filter((d) => d.active)
    .sort((a, b) => (b.lastSeenAt || b.updatedAt) - (a.lastSeenAt || a.updatedAt))
    .slice(0, Math.max(1, Math.min(500, limit)))
    .map(({ token, subscription, ...rest }) => ({
      ...rest,
      hasToken: Boolean(token || subscription?.endpoint),
    }));
}

async function markDevicesInvalid(
  store: MontiboxDataStore,
  invalidations: Array<{ deviceId: string; reason: string }>,
): Promise<void> {
  if (invalidations.length === 0) return;
  const map = new Map(invalidations.map((i) => [i.deviceId, i.reason]));
  await serialDevices(async () => {
    const current = await readAllDevices(store);
    const now = Date.now();
    const removedEndpoints = new Set<string>();
    const next = current.map((d) => {
      const reason = map.get(d.deviceId);
      if (!reason) return d;
      if (d.subscription?.endpoint) removedEndpoints.add(d.subscription.endpoint);
      return { ...d, active: false, invalidReason: reason, invalidatedAt: now, updatedAt: now };
    });
    await store.saveAppDocument(DEVICES_DOC_ID, next);
    if (removedEndpoints.size > 0) {
      const legacy = await store.loadAppDocument<Array<{ endpoint: string }>>(LEGACY_WEB_SUBS_DOC_ID);
      if (Array.isArray(legacy)) {
        await store.saveAppDocument(
          LEGACY_WEB_SUBS_DOC_ID,
          legacy.filter((s) => !removedEndpoints.has(s.endpoint)),
        );
      }
    }
  });
}

export function getUserNotificationPreferences(row: UserRow): UserNotificationPreferences {
  const saved = (row as UserRow & { notificationPreferences?: Partial<UserNotificationPreferences> }).notificationPreferences;
  const base = DEFAULT_NOTIFICATION_PREFERENCES();
  if (!saved || typeof saved !== 'object') return base;
  return {
    inAppEnabled: saved.inAppEnabled !== false,
    pushEnabled: saved.pushEnabled !== false,
    marketingEnabled: saved.marketingEnabled !== false,
    recommendationsEnabled: saved.recommendationsEnabled !== false,
    releasesEnabled: saved.releasesEnabled !== false,
    announcementsEnabled: saved.announcementsEnabled !== false,
    telpatEnabled: saved.telpatEnabled !== false,
    maxPushesPerDay: Math.max(0, Math.min(20, Number.isFinite(saved.maxPushesPerDay) ? Number(saved.maxPushesPerDay) : base.maxPushesPerDay)),
    quietHours: {
      enabled: Boolean(saved.quietHours?.enabled),
      startHour: Math.max(0, Math.min(23, Number(saved.quietHours?.startHour ?? base.quietHours.startHour))),
      endHour: Math.max(0, Math.min(23, Number(saved.quietHours?.endHour ?? base.quietHours.endHour))),
      tzOffsetMinutes: Number.isFinite(saved.quietHours?.tzOffsetMinutes) ? Number(saved.quietHours?.tzOffsetMinutes) : base.quietHours.tzOffsetMinutes,
    },
    updatedAt: saved.updatedAt || base.updatedAt,
  };
}

export function sanitizePreferencePatch(patch: unknown, current: UserNotificationPreferences): UserNotificationPreferences {
  const p = (patch && typeof patch === 'object' ? patch : {}) as Record<string, unknown>;
  const bool = (key: string, fallback: boolean) => (typeof p[key] === 'boolean' ? (p[key] as boolean) : fallback);
  const qh = (p.quietHours && typeof p.quietHours === 'object' ? p.quietHours : {}) as Record<string, unknown>;
  return {
    inAppEnabled: bool('inAppEnabled', current.inAppEnabled),
    pushEnabled: bool('pushEnabled', current.pushEnabled),
    marketingEnabled: bool('marketingEnabled', current.marketingEnabled),
    recommendationsEnabled: bool('recommendationsEnabled', current.recommendationsEnabled),
    releasesEnabled: bool('releasesEnabled', current.releasesEnabled),
    announcementsEnabled: bool('announcementsEnabled', current.announcementsEnabled),
    telpatEnabled: bool('telpatEnabled', current.telpatEnabled),
    maxPushesPerDay: Math.max(
      0,
      Math.min(20, typeof p.maxPushesPerDay === 'number' && Number.isFinite(p.maxPushesPerDay) ? Math.floor(p.maxPushesPerDay) : current.maxPushesPerDay),
    ),
    quietHours: {
      enabled: typeof qh.enabled === 'boolean' ? qh.enabled : current.quietHours.enabled,
      startHour: typeof qh.startHour === 'number' && Number.isFinite(qh.startHour) ? Math.max(0, Math.min(23, Math.floor(qh.startHour))) : current.quietHours.startHour,
      endHour: typeof qh.endHour === 'number' && Number.isFinite(qh.endHour) ? Math.max(0, Math.min(23, Math.floor(qh.endHour))) : current.quietHours.endHour,
      tzOffsetMinutes: typeof qh.tzOffsetMinutes === 'number' && Number.isFinite(qh.tzOffsetMinutes) ? Math.max(-720, Math.min(840, Math.floor(qh.tzOffsetMinutes))) : current.quietHours.tzOffsetMinutes,
    },
    updatedAt: Date.now(),
  };
}

export function getUserNotificationState(row: UserRow): UserNotificationState {
  const s = (row as UserRow & { notificationState?: Partial<UserNotificationState> }).notificationState;
  return {
    readIds: Array.isArray(s?.readIds) ? s.readIds.filter((x) => typeof x === 'string').slice(-500) : [],
    dismissedIds: Array.isArray(s?.dismissedIds) ? s.dismissedIds.filter((x) => typeof x === 'string').slice(-500) : [],
    readAllBefore: typeof s?.readAllBefore === 'number' ? s.readAllBefore : undefined,
  };
}

export function isNotificationReadForUser(note: Partial<RichNotificationRecord>, state: UserNotificationState): boolean {
  if (!note.id) return false;
  if (state.readIds.includes(note.id)) return true;
  const ts = note.createdAt || note.timestamp || 0;
  if (state.readAllBefore && ts > 0 && ts <= state.readAllBefore) return true;
  return false;
}

export function isNotificationVisibleForUser(
  note: Partial<RichNotificationRecord>,
  row: UserRow,
  musicIndex: TrackMeta[],
  userPlatforms?: Set<PushPlatform>,
  now = Date.now(),
): boolean {
  const status = note.status || 'sent';
  if (status === 'draft' || status === 'scheduled' || status === 'cancelled') return false;
  if (note.isTest) return false;
  if (note.channels && note.channels.inApp === false) return false;
  if (note.expiresAt && Number.isFinite(note.expiresAt) && note.expiresAt <= now) return false;
  const state = getUserNotificationState(row);
  if (note.id && state.dismissedIds.includes(note.id)) return false;

  const target = note.target;
  if (!target || target.mode === 'all') return true;
  if (target.excludeUsernames?.includes(row.username)) return false;
  if (target.mode === 'users') return Boolean(target.usernames?.includes(row.username));
  if (target.mode === 'platforms') {
    if (!target.platforms?.length || !userPlatforms) return false;
    return target.platforms.some((p) => userPlatforms.has(p));
  }
  if (target.mode === 'segment' && target.segment) {
    return evaluateUserSegmentMatch(row, { ...target.segment, category: note.category }, musicIndex, userPlatforms).matched;
  }
  return true;
}

export async function readDeliveryLogs(store: MontiboxDataStore): Promise<DeliveryLogRecord[]> {
  const saved = await store.loadAppDocument<DeliveryLogRecord[]>(DELIVERIES_DOC_ID);
  return Array.isArray(saved) ? saved : [];
}

async function appendDeliveryLogs(store: MontiboxDataStore, logs: DeliveryLogRecord[]): Promise<void> {
  if (logs.length === 0) return;
  await serialDeliveries(async () => {
    const current = await readDeliveryLogs(store);
    const byId = new Map<string, DeliveryLogRecord>();
    for (const item of current) byId.set(item.deliveryId, item);
    for (const item of logs) {
      // Mask sensitive errorMessage before storage
      byId.set(item.deliveryId, {
        ...item,
        ...(item.errorMessage ? { errorMessage: redactSensitive(item.errorMessage) } : {}),
      });
    }
    const merged = [...byId.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, MAX_DELIVERY_RECORDS);
    await store.saveAppDocument(DELIVERIES_DOC_ID, merged);
  });
}

function isCategoryAllowed(prefs: UserNotificationPreferences, category: NotificationCategory): boolean {
  if (category === 'system') return true;
  if (!prefs.pushEnabled) return false;
  if (category === 'marketing') return prefs.marketingEnabled;
  if (category === 'recommendation') return prefs.recommendationsEnabled;
  if (category === 'release') return prefs.releasesEnabled;
  if (category === 'announcement') return prefs.announcementsEnabled;
  if (category === 'telpat') return prefs.telpatEnabled;
  return true;
}

function isWithinQuietHours(prefs: UserNotificationPreferences, nowMs: number): boolean {
  if (!prefs.quietHours.enabled) return false;
  const localMs = nowMs + prefs.quietHours.tzOffsetMinutes * 60_000;
  const hour = new Date(localMs).getUTCHours();
  const { startHour, endHour } = prefs.quietHours;
  if (startHour === endHour) return false;
  if (startHour < endHour) return hour >= startHour && hour < endHour;
  return hour >= startHour || hour < endHour;
}

export type CreateNotificationInput = {
  title: string;
  body?: string;
  message?: string;
  type?: string;
  category?: NotificationCategory;
  priority?: NotificationPriority;
  imageUrl?: string;
  image?: string;
  actionUrl?: string;
  deepLink?: string;
  relatedNawaId?: string;
  relatedArtistId?: string;
  relatedCollectionId?: string;
  metadata?: Record<string, unknown>;
  expiresAt?: number;
  scheduledAt?: number;
  channels?: Partial<NotificationChannels>;
  target?: Partial<NotificationTarget>;
  idempotencyKey?: string;
  createdBy?: string;
  isTest?: boolean;
  dryRun?: boolean;
};

export function buildRichNotification(input: CreateNotificationInput): RichNotificationRecord {
  const now = Date.now();
  const body = String(input.body ?? input.message ?? '').trim();
  const title = String(input.title || '').trim();
  const imageUrl = sanitizeImageUrl(input.imageUrl || input.image);
  const actionUrl = sanitizeHttpOrRelativeUrl(input.actionUrl);
  const deepLink = sanitizeDeepLink(input.deepLink);
  const validCategories = new Set<NotificationCategory>(['announcement', 'release', 'recommendation', 'marketing', 'system', 'telpat']);
  const category: NotificationCategory = input.category && validCategories.has(input.category) ? input.category : 'announcement';
  const validPriorities = new Set<NotificationPriority>(['low', 'normal', 'high', 'urgent']);
  const priority: NotificationPriority = input.priority && validPriorities.has(input.priority) ? input.priority : 'normal';
  const channels: NotificationChannels = {
    inApp: input.channels?.inApp !== false,
    push: input.channels?.push !== false,
  };
  const validModes = new Set<NotificationTargetMode>(['all', 'users', 'segment', 'platforms', 'device']);
  const mode: NotificationTargetMode = input.target?.mode && validModes.has(input.target.mode) ? input.target.mode : 'all';
  const validProviders = new Set<PushProviderName>(['webpush', 'fcm', 'apns']);
  const providers = Array.isArray(input.target?.providers)
    ? input.target!.providers!
        .map((p) => String(p || '').trim().toLowerCase() as PushProviderName)
        .filter((p) => validProviders.has(p))
    : undefined;

  const target: NotificationTarget = {
    mode,
    ...(Array.isArray(input.target?.usernames) ? { usernames: input.target!.usernames!.map((u) => String(u).trim()).filter(Boolean) } : {}),
    ...(Array.isArray(input.target?.excludeUsernames) ? { excludeUsernames: input.target!.excludeUsernames!.map((u) => String(u).trim()).filter(Boolean) } : {}),
    ...(Array.isArray(input.target?.platforms) ? { platforms: input.target!.platforms!.map(normalizePlatform) } : {}),
    ...(providers && providers.length > 0 ? { providers } : {}),
    ...(Array.isArray(input.target?.deviceIds) ? { deviceIds: input.target!.deviceIds!.map((d) => String(d).trim()).filter(Boolean) } : {}),
    ...(input.target?.segment ? { segment: input.target.segment } : {}),
  };

  const scheduledAt = input.scheduledAt && Number.isFinite(input.scheduledAt) && input.scheduledAt > now + 5_000
    ? Number(input.scheduledAt)
    : undefined;
  const expiresAt = input.expiresAt && Number.isFinite(input.expiresAt) ? Number(input.expiresAt) : undefined;
  const id = `${now}_${crypto.randomBytes(4).toString('hex')}`;

  return {
    id,
    title: title.slice(0, 160),
    body: body.slice(0, 2000),
    message: body.slice(0, 2000),
    type: String(input.type || 'info').slice(0, 32),
    category,
    priority,
    ...(imageUrl ? { imageUrl, image: imageUrl } : {}),
    ...(actionUrl ? { actionUrl } : {}),
    ...(deepLink ? { deepLink } : {}),
    ...(input.relatedNawaId ? { relatedNawaId: String(input.relatedNawaId).slice(0, 240) } : {}),
    ...(input.relatedArtistId ? { relatedArtistId: String(input.relatedArtistId).slice(0, 240) } : {}),
    ...(input.relatedCollectionId ? { relatedCollectionId: String(input.relatedCollectionId).slice(0, 240) } : {}),
    ...(input.metadata && typeof input.metadata === 'object' ? { metadata: input.metadata } : {}),
    timestamp: now,
    createdAt: now,
    ...(expiresAt ? { expiresAt } : {}),
    ...(scheduledAt ? { scheduledAt } : {}),
    ...(input.isTest ? { isTest: true } : {}),
    channels,
    target,
    status: scheduledAt ? 'scheduled' : 'queued',
    ...(input.idempotencyKey ? { idempotencyKey: String(input.idempotencyKey).trim().slice(0, 128) } : {}),
    ...(input.createdBy ? { createdBy: input.createdBy } : {}),
    inAppStatus: channels.inApp ? (scheduledAt ? 'queued' : 'active') : 'skipped',
    pushSummary: emptyPushSummary(),
  };
}

export type OrchestrationContext = {
  store: MontiboxDataStore;
  getMusicIndex: () => TrackMeta[];
  emitSync?: (event: { type: 'sync' | 'new'; notification?: RichNotificationRecord; usernames?: string[] }) => void;
  adapters?: PushProviderAdapters;
  retryBaseDelayMs?: number;
};

/**
 * Resolve target devices + eligible usernames for a notification,
 * deduplicated strictly so one physical subscription/device is never sent twice.
 */
async function resolveTargetDevices(
  ctx: OrchestrationContext,
  note: RichNotificationRecord,
): Promise<{
  devices: PushDeviceRecord[];
  matchedUsernames: Set<string>;
}> {
  const allDevices = (await readAllDevices(ctx.store)).filter((d) => d.active);
  const exclude = new Set(note.target.excludeUsernames || []);
  const matchedUsernames = new Set<string>();

  let candidateDevices = allDevices.filter((d) => !exclude.has(d.username));

  if (note.target.mode === 'device') {
    const ids = new Set(note.target.deviceIds || []);
    candidateDevices = candidateDevices.filter((d) => ids.has(d.deviceId));
  } else if (note.target.mode === 'users') {
    const users = new Set((note.target.usernames || []).filter((u) => !exclude.has(u)));
    candidateDevices = candidateDevices.filter((d) => users.has(d.username));
    for (const u of users) matchedUsernames.add(u);
  } else if (note.target.mode === 'segment' && note.target.segment) {
    const platformMap = new Map<string, Set<PushPlatform>>();
    for (const d of candidateDevices) {
      const s = platformMap.get(d.username) || new Set<PushPlatform>();
      s.add(d.platform);
      platformMap.set(d.username, s);
    }
    const usernames = await ctx.store.listUsernames();
    const index = ctx.getMusicIndex();
    for (const u of usernames) {
      if (exclude.has(u)) continue;
      const row = await ctx.store.getUserRow(u);
      if (!row) continue;
      const res = evaluateUserSegmentMatch(
        row,
        { ...note.target.segment, category: note.category },
        index,
        platformMap.get(u),
      );
      if (res.matched) matchedUsernames.add(u);
    }
    candidateDevices = candidateDevices.filter((d) => matchedUsernames.has(d.username));
  } else {
    for (const d of candidateDevices) matchedUsernames.add(d.username);
  }

  if (note.target.platforms && note.target.platforms.length > 0) {
    const allowedPlatforms = new Set(note.target.platforms);
    candidateDevices = candidateDevices.filter((d) => allowedPlatforms.has(d.platform));
  }

  if (note.target.providers && note.target.providers.length > 0) {
    const allowedProviders = new Set(note.target.providers);
    candidateDevices = candidateDevices.filter((d) => allowedProviders.has(resolveEffectiveProvider(d)));
  }

  // Strict deduplication by deviceId, endpoint, and token across all providers/paths
  const seenDeviceIds = new Set<string>();
  const seenEndpoints = new Set<string>();
  const seenTokens = new Set<string>();
  const deduped: PushDeviceRecord[] = [];
  for (const d of candidateDevices) {
    if (seenDeviceIds.has(d.deviceId)) continue;
    if (d.subscription?.endpoint && seenEndpoints.has(d.subscription.endpoint)) continue;
    if (d.token && seenTokens.has(d.token)) continue;
    seenDeviceIds.add(d.deviceId);
    if (d.subscription?.endpoint) seenEndpoints.add(d.subscription.endpoint);
    if (d.token) seenTokens.add(d.token);
    deduped.push(d);
    matchedUsernames.add(d.username);
  }

  return { devices: deduped, matchedUsernames };
}

function buildNormalizedPayload(note: RichNotificationRecord): NormalizedPushPayload {
  return {
    notificationId: note.id,
    title: note.title,
    body: note.body || note.message,
    message: note.message,
    notificationType: note.type,
    category: note.category,
    priority: note.priority,
    imageUrl: note.imageUrl || note.image,
    actionUrl: note.actionUrl,
    deepLink: note.deepLink,
    relatedNawaId: note.relatedNawaId,
    relatedArtistId: note.relatedArtistId,
    relatedCollectionId: note.relatedCollectionId,
    customData: note.metadata as Record<string, string | number | boolean | null> | undefined,
    expiresAt: note.expiresAt,
  };
}

export function summarizeLogsForNotification(logs: DeliveryLogRecord[], targetedFallback = 0): PushDeliverySummary {
  const s = emptyPushSummary();
  s.targetedDevices = Math.max(targetedFallback, logs.length);
  for (const l of logs) {
    if (l.status === 'queued') s.queued += 1;
    else if (l.status === 'processing' || l.status === 'submitted') {
      s.processing += 1;
      s.submitted += 1;
    } else if (l.status === 'accepted') {
      s.accepted += 1;
      s.submitted += 1;
    } else if (l.status === 'delivered') {
      s.accepted += 1;
      s.delivered += 1;
      s.submitted += 1;
    } else if (l.status === 'opened') {
      s.accepted += 1;
      s.delivered += 1;
      s.opened += 1;
      s.submitted += 1;
    } else if (l.status === 'failed') {
      s.failed += 1;
      s.submitted += 1;
    } else if (l.status === 'expired') {
      s.expired += 1;
      if (l.errorCode === 'HTTP_410_EXPIRED') s.submitted += 1;
    } else if (l.status === 'invalid_registration') {
      s.invalidRegistration += 1;
      s.submitted += 1;
    } else if (l.status === 'skipped_unconfigured') {
      s.skippedUnconfigured += 1;
    } else if (l.status === 'skipped_opt_out') {
      s.skippedOptOut += 1;
    } else if (l.status === 'skipped_frequency_cap') {
      s.skippedFrequencyCap += 1;
    }
  }
  return s;
}

async function runBoundedPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  let cursor = 0;
  const count = Math.min(concurrency, items.length);
  const runners = Array.from({ length: count }, async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      await worker(items[idx]);
    }
  });
  await Promise.all(runners);
}

function finalizeLifecycleStatus(note: RichNotificationRecord, summary: PushDeliverySummary): NotificationLifecycleStatus {
  if (note.status === 'cancelled') return 'cancelled';
  if (summary.queued > 0 || summary.processing > 0) return 'sending';
  if (summary.failed > 0 && summary.accepted > 0) return 'partially_failed';
  if (summary.failed > 0 && summary.accepted === 0 && note.inAppStatus !== 'active') return 'failed';
  return 'sent';
}

/**
 * Execute delivery orchestration for a single notification with bounded concurrency,
 * persistent queue state, deduplication against already-accepted devices, and crash safety.
 */
export async function executeNotificationDelivery(
  ctx: OrchestrationContext,
  notificationId: string,
  options?: { ignoreFrequencyCap?: boolean; persistTestLogs?: boolean },
): Promise<RichNotificationRecord | null> {
  const noteIdx = ctx.store.notifications.findIndex((n) => n?.id === notificationId);
  if (noteIdx === -1) return null;
  const note = ctx.store.notifications[noteIdx] as RichNotificationRecord;
  if (note.status === 'cancelled') return note;

  const now = Date.now();
  if (note.expiresAt && note.expiresAt <= now) {
    note.status = 'failed';
    note.inAppStatus = note.channels?.inApp ? 'expired' : 'skipped';
    note.pushSummary = { ...emptyPushSummary(), receiptNote: 'زمان اعتبار اعلان پیش از اجرا به پایان رسید.' };
    note.updatedAt = now;
    await ctx.store.saveNotifications();
    return note;
  }

  note.status = 'sending';
  note.updatedAt = now;
  await ctx.store.saveNotifications();

  const { devices, matchedUsernames } = await resolveTargetDevices(ctx, note);

  // Channel A: In-App emission (independent of push)
  if (note.channels?.inApp !== false && !note.isTest) {
    note.inAppStatus = 'active';
    ctx.emitSync?.({
      type: 'new',
      notification: sanitizeNotificationForUser(note) as unknown as RichNotificationRecord,
      usernames: note.target.mode === 'all' ? undefined : [...matchedUsernames],
    });
  } else {
    note.inAppStatus = 'skipped';
  }

  const allUpdatedLogs: DeliveryLogRecord[] = [];
  const invalidations: Array<{ deviceId: string; reason: string }> = [];

  if (note.channels?.push) {
    const existingLogs = await readDeliveryLogs(ctx.store);
    const dayAgo = now - 24 * 60 * 60 * 1000;
    const pushesSentLast24hByUser = new Map<string, number>();
    const alreadyHandledDevices = new Set<string>();
    const alreadyHandledEndpoints = new Set<string>();

    for (const log of existingLogs) {
      if (
        log.channel === 'push' &&
        (log.status === 'accepted' || log.status === 'delivered' || log.status === 'opened') &&
        log.createdAt >= dayAgo
      ) {
        pushesSentLast24hByUser.set(log.username, (pushesSentLast24hByUser.get(log.username) || 0) + 1);
      }
      if (
        log.notificationId === note.id &&
        (log.status === 'accepted' ||
          log.status === 'delivered' ||
          log.status === 'opened' ||
          log.status === 'invalid_registration' ||
          log.status === 'expired')
      ) {
        if (log.deviceId) alreadyHandledDevices.add(log.deviceId);
        if (log.endpointHash) alreadyHandledEndpoints.add(log.endpointHash);
      }
    }

    const normalizedPayload = buildNormalizedPayload(note);
    const prefsCache = new Map<string, UserNotificationPreferences>();
    const baseDelayMs = ctx.retryBaseDelayMs ?? (ctx.adapters ? 15 : 1500);
    const immediateRetryLimitMs = ctx.adapters ? 500 : 2_000;

    // Persist queued state before dispatch so crashes/restarts never drop remaining deliveries
    for (let offset = 0; offset < devices.length; offset += DISPATCH_CHUNK_SIZE) {
      const chunk = devices.slice(offset, offset + DISPATCH_CHUNK_SIZE);
      if ((ctx.store.notifications.find((n) => n?.id === notificationId) as RichNotificationRecord | undefined)?.status === 'cancelled') {
        break;
      }
      if (note.expiresAt && note.expiresAt <= Date.now()) {
        break;
      }

      const queuedBatch: DeliveryLogRecord[] = [];
      const toSend: Array<{ device: PushDeviceRecord; log: DeliveryLogRecord }> = [];

      for (const device of chunk) {
        const epHash = device.subscription?.endpoint ? hashEndpointId(device.subscription.endpoint) : undefined;
        if (alreadyHandledDevices.has(device.deviceId) || (epHash && alreadyHandledEndpoints.has(epHash))) {
          continue;
        }
        alreadyHandledDevices.add(device.deviceId);
        if (epHash) alreadyHandledEndpoints.add(epHash);

        let prefs = prefsCache.get(device.username);
        if (!prefs) {
          const row = await ctx.store.getUserRow(device.username);
          prefs = row ? getUserNotificationPreferences(row) : DEFAULT_NOTIFICATION_PREFERENCES();
          prefsCache.set(device.username, prefs);
        }

        const deliveryId = `${note.id}:${device.deviceId}`;
        const provider = resolveEffectiveProvider(device);
        const baseLog: DeliveryLogRecord = {
          deliveryId,
          notificationId: note.id,
          channel: 'push',
          username: device.username,
          deviceId: device.deviceId,
          ...(epHash ? { endpointHash: epHash } : {}),
          platform: device.platform,
          provider,
          status: 'queued',
          attempts: 0,
          maxAttempts: MAX_RETRY_ATTEMPTS,
          receiptNote: 'در صف ارسال قرار گرفت.',
          createdAt: now,
          updatedAt: now,
        };

        if (!isCategoryAllowed(prefs, note.category) && !options?.ignoreFrequencyCap) {
          const skipped: DeliveryLogRecord = {
            ...baseLog,
            status: 'skipped_opt_out',
            receiptNote: `ارسال نشد: کاربر دریافت اعلان دسته ${note.category} را غیرفعال کرده است.`,
          };
          queuedBatch.push(skipped);
          allUpdatedLogs.push(skipped);
          continue;
        }

        if (!options?.ignoreFrequencyCap && note.priority !== 'urgent' && note.category !== 'system') {
          const usedToday = pushesSentLast24hByUser.get(device.username) || 0;
          if (usedToday >= prefs.maxPushesPerDay || isWithinQuietHours(prefs, now)) {
            const capped: DeliveryLogRecord = {
              ...baseLog,
              status: 'skipped_frequency_cap',
              receiptNote: isWithinQuietHours(prefs, now)
                ? 'ارسال نشد: در بازه ساعات سکوت کاربر قرار دارد.'
                : `ارسال نشد: سقف روزانه (${prefs.maxPushesPerDay}) پر شده است.`,
            };
            queuedBatch.push(capped);
            allUpdatedLogs.push(capped);
            continue;
          }
        }

        queuedBatch.push(baseLog);
        toSend.push({ device, log: baseLog });
      }

      // Persist queued entries ahead of outbound calls for crash/restart durability
      if (queuedBatch.length > 0) {
        await appendDeliveryLogs(ctx.store, queuedBatch);
      }

      // Snapshot active device ownership once per chunk to guard against mid-batch logout/account switch
      const liveDevicesSnapshot = new Map(
        (await readAllDevices(ctx.store)).map((d) => [d.deviceId, d]),
      );

      await runBoundedPool(toSend, DISPATCH_CONCURRENCY, async ({ device, log }) => {
        if ((ctx.store.notifications.find((n) => n?.id === notificationId) as RichNotificationRecord | undefined)?.status === 'cancelled') {
          allUpdatedLogs.push({ ...log, status: 'failed', errorCode: 'CANCELLED', errorMessage: 'اعلان لغو شد.', updatedAt: Date.now() });
          return;
        }

        const liveDev = liveDevicesSnapshot.get(device.deviceId);
        if (!liveDev || !liveDev.active || liveDev.username !== device.username) {
          allUpdatedLogs.push({
            ...log,
            status: 'skipped_opt_out',
            receiptNote: 'ارسال متوقف شد: کاربر از حساب خارج شده یا دستگاه تغییر یافته است.',
            updatedAt: Date.now(),
          });
          return;
        }

        const targetDevice: PushDeviceTarget = {
          deviceId: liveDev.deviceId,
          username: liveDev.username,
          platform: liveDev.platform,
          provider: resolveEffectiveProvider(liveDev),
          token: liveDev.token,
          subscription: liveDev.subscription,
        };

        let result = null;
        let attempts = log.attempts;
        let deferredRetry = false;
        let nextRetryAt: number | undefined;

        while (attempts < MAX_RETRY_ATTEMPTS) {
          // Verify expiry and live active ownership before every attempt
          if (note.expiresAt && note.expiresAt <= Date.now()) {
            result = {
              status: 'expired' as DeliveryStatus,
              provider: targetDevice.provider,
              platform: targetDevice.platform,
              retryable: false,
              errorCode: 'NOTIFICATION_EXPIRED',
              errorMessage: 'زمان اعتبار اعلان منقضی شد.',
              receiptNote: 'Expired during dispatch.',
            };
            break;
          }

          attempts += 1;
          result = await dispatchToDevice(targetDevice, normalizedPayload, ctx.store, ctx.adapters);
          if (!result.retryable || attempts >= MAX_RETRY_ATTEMPTS) break;

          const backoffMs = computeRetryBackoffMs(attempts, result.retryAfterMs, baseDelayMs);
          if (backoffMs > immediateRetryLimitMs) {
            deferredRetry = true;
            nextRetryAt = Date.now() + backoffMs;
            break;
          }
          await sleep(backoffMs);
        }

        if (!result) return;

        if (deferredRetry && nextRetryAt) {
          allUpdatedLogs.push({
            ...log,
            status: 'queued',
            attempts,
            nextRetryAt,
            statusCode: result.statusCode,
            errorCode: result.errorCode,
            errorMessage: result.errorMessage,
            receiptNote: `در صف تلاش مجدد (${attempts}/${MAX_RETRY_ATTEMPTS}) با رعایت زمان انتظار.`,
            submittedAt: Date.now(),
            updatedAt: Date.now(),
          });
          return;
        }

        if (result.status === 'accepted') {
          pushesSentLast24hByUser.set(device.username, (pushesSentLast24hByUser.get(device.username) || 0) + 1);
        } else if (
          result.status === 'invalid_registration' ||
          (result.status === 'expired' && result.shouldDeactivateDevice)
        ) {
          invalidations.push({
            deviceId: device.deviceId,
            reason: result.errorCode || result.status,
          });
        }

        allUpdatedLogs.push({
          ...log,
          status: result.status,
          attempts,
          nextRetryAt: undefined,
          providerMessageId: result.providerMessageId,
          statusCode: result.statusCode,
          errorCode: result.errorCode,
          errorMessage: result.errorMessage,
          receiptNote: result.receiptNote,
          submittedAt: result.status === 'skipped_unconfigured' ? undefined : Date.now(),
          acceptedAt: result.status === 'accepted' ? Date.now() : undefined,
          updatedAt: Date.now(),
        });
      });

      // Persist chunk progress continuously for low RAM + crash resilience
      await markDevicesInvalid(ctx.store, invalidations.splice(0, invalidations.length));
      await appendDeliveryLogs(ctx.store, allUpdatedLogs.splice(0, allUpdatedLogs.length));
    }
  }

  const noteLogs = (await readDeliveryLogs(ctx.store)).filter(
    (l) => l.notificationId === note.id && l.channel === 'push',
  );
  const summary = note.channels?.push
    ? summarizeLogsForNotification(noteLogs, devices.length)
    : emptyPushSummary();

  note.pushSummary = summary;
  note.sentAt = Date.now();
  note.updatedAt = Date.now();
  const liveStatus = (ctx.store.notifications.find((n) => n?.id === notificationId) as RichNotificationRecord | undefined)?.status;
  if (liveStatus !== 'cancelled') {
    note.status = finalizeLifecycleStatus(note, summary);
  }
  await ctx.store.saveNotifications();
  return note;
}

/**
 * Processes due queued retries (e.g. from 429 Retry-After or 5xx backoff) and stuck `processing` rows after restart.
 */
export async function processDuePushRetries(ctx: OrchestrationContext): Promise<number> {
  const now = Date.now();
  const allLogs = await readDeliveryLogs(ctx.store);
  const dueLogs = allLogs.filter((l) => {
    if (l.channel !== 'push') return false;
    if (l.status === 'queued') {
      return !l.nextRetryAt || l.nextRetryAt <= now;
    }
    if ((l.status === 'processing' || l.status === 'submitted') && now - (l.updatedAt || l.createdAt) >= STUCK_PROCESSING_MS) {
      return true;
    }
    return false;
  });
  if (dueLogs.length === 0) return 0;

  const notesById = new Map((ctx.store.notifications as RichNotificationRecord[]).map((n) => [n?.id, n]));
  const devicesById = new Map((await readAllDevices(ctx.store)).map((d) => [d.deviceId, d]));
  const updates: DeliveryLogRecord[] = [];
  const invalidations: Array<{ deviceId: string; reason: string }> = [];
  const touchedNotifications = new Set<string>();
  const baseDelayMs = ctx.retryBaseDelayMs ?? (ctx.adapters ? 15 : 1500);

  await runBoundedPool(dueLogs.slice(0, 100), DISPATCH_CONCURRENCY, async (log) => {
    const note = notesById.get(log.notificationId);
    if (!note || note.status === 'cancelled') {
      updates.push({ ...log, status: 'failed', nextRetryAt: undefined, errorCode: 'CANCELLED', updatedAt: Date.now() });
      if (note) touchedNotifications.add(note.id);
      return;
    }
    if (note.expiresAt && note.expiresAt <= Date.now()) {
      updates.push({ ...log, status: 'expired', nextRetryAt: undefined, errorCode: 'NOTIFICATION_EXPIRED', receiptNote: 'زمان اعتبار اعلان پیش از تلاش مجدد به پایان رسید.', updatedAt: Date.now() });
      touchedNotifications.add(note.id);
      return;
    }
    const dev = log.deviceId ? devicesById.get(log.deviceId) : undefined;
    if (!dev || !dev.active || dev.username !== log.username) {
      updates.push({ ...log, status: 'skipped_opt_out', nextRetryAt: undefined, receiptNote: 'ارسال متوقف شد: دستگاه غیرفعال یا کاربر تغییر کرده است.', updatedAt: Date.now() });
      touchedNotifications.add(note.id);
      return;
    }

    const attempts = log.attempts + 1;
    const payload = buildNormalizedPayload(note);
    const res = await dispatchToDevice(
      {
        deviceId: dev.deviceId,
        username: dev.username,
        platform: dev.platform,
        provider: resolveEffectiveProvider(dev),
        token: dev.token,
        subscription: dev.subscription,
      },
      payload,
      ctx.store,
      ctx.adapters,
    );

    touchedNotifications.add(note.id);
    if (res.retryable && attempts < (log.maxAttempts || MAX_RETRY_ATTEMPTS)) {
      const backoffMs = computeRetryBackoffMs(attempts, res.retryAfterMs, baseDelayMs);
      updates.push({
        ...log,
        status: 'queued',
        attempts,
        nextRetryAt: Date.now() + backoffMs,
        statusCode: res.statusCode,
        errorCode: res.errorCode,
        errorMessage: res.errorMessage,
        receiptNote: `در صف تلاش مجدد (${attempts}/${log.maxAttempts || MAX_RETRY_ATTEMPTS}).`,
        updatedAt: Date.now(),
      });
      return;
    }

    if (res.status === 'invalid_registration' || (res.status === 'expired' && res.shouldDeactivateDevice)) {
      invalidations.push({ deviceId: dev.deviceId, reason: res.errorCode || res.status });
    }
    updates.push({
      ...log,
      status: res.status,
      attempts,
      nextRetryAt: undefined,
      providerMessageId: res.providerMessageId,
      statusCode: res.statusCode,
      errorCode: res.errorCode,
      errorMessage: res.errorMessage,
      receiptNote: res.receiptNote,
      acceptedAt: res.status === 'accepted' ? Date.now() : log.acceptedAt,
      updatedAt: Date.now(),
    });
  });

  await markDevicesInvalid(ctx.store, invalidations);
  await appendDeliveryLogs(ctx.store, updates);

  if (touchedNotifications.size > 0) {
    const freshLogs = await readDeliveryLogs(ctx.store);
    for (const nid of touchedNotifications) {
      const note = notesById.get(nid);
      if (!note) continue;
      const noteLogs = freshLogs.filter((l) => l.notificationId === nid && l.channel === 'push');
      note.pushSummary = summarizeLogsForNotification(noteLogs, note.pushSummary?.targetedDevices || noteLogs.length);
      note.status = finalizeLifecycleStatus(note, note.pushSummary);
      note.updatedAt = Date.now();
    }
    await ctx.store.saveNotifications();
  }

  return updates.length;
}

export async function retryFailedNotificationDeliveries(
  ctx: OrchestrationContext,
  notificationId: string,
): Promise<{ retried: number; accepted: number; failed: number; invalidRegistration: number; expired: number } | null> {
  const note = ctx.store.notifications.find((n) => n?.id === notificationId) as RichNotificationRecord | undefined;
  if (!note) return null;
  if (note.status === 'cancelled') return { retried: 0, accepted: 0, failed: 0, invalidRegistration: 0, expired: 0 };
  if (note.expiresAt && note.expiresAt <= Date.now()) {
    return { retried: 0, accepted: 0, failed: 0, invalidRegistration: 0, expired: 0 };
  }

  const allLogs = await readDeliveryLogs(ctx.store);
  const failedLogs = allLogs.filter(
    (l) => l.notificationId === notificationId && l.channel === 'push' && (l.status === 'failed' || l.status === 'queued'),
  );
  if (failedLogs.length === 0) return { retried: 0, accepted: 0, failed: 0, invalidRegistration: 0, expired: 0 };

  const devicesById = new Map((await readAllDevices(ctx.store)).map((d) => [d.deviceId, d]));
  const updatedLogs: DeliveryLogRecord[] = [];
  const invalidations: Array<{ deviceId: string; reason: string }> = [];
  let accepted = 0;
  let failed = 0;
  let invalidRegistration = 0;
  let expired = 0;

  const payload = buildNormalizedPayload(note);

  await runBoundedPool(failedLogs, DISPATCH_CONCURRENCY, async (log) => {
    const dev = log.deviceId ? devicesById.get(log.deviceId) : undefined;
    if (!dev || !dev.active || dev.username !== log.username) return;
    const res = await dispatchToDevice(
      {
        deviceId: dev.deviceId,
        username: dev.username,
        platform: dev.platform,
        provider: resolveEffectiveProvider(dev),
        token: dev.token,
        subscription: dev.subscription,
      },
      payload,
      ctx.store,
      ctx.adapters,
    );
    if (res.status === 'accepted') accepted += 1;
    else if (res.status === 'invalid_registration') {
      invalidRegistration += 1;
      invalidations.push({ deviceId: dev.deviceId, reason: res.errorCode || 'invalid_registration' });
    } else if (res.status === 'expired') {
      expired += 1;
      if (res.shouldDeactivateDevice) {
        invalidations.push({ deviceId: dev.deviceId, reason: res.errorCode || 'HTTP_410_EXPIRED' });
      }
    } else {
      failed += 1;
    }
    updatedLogs.push({
      ...log,
      status: res.status,
      attempts: log.attempts + 1,
      nextRetryAt: undefined,
      statusCode: res.statusCode,
      errorCode: res.errorCode,
      errorMessage: res.errorMessage,
      providerMessageId: res.providerMessageId,
      receiptNote: res.receiptNote,
      acceptedAt: res.status === 'accepted' ? Date.now() : log.acceptedAt,
      updatedAt: Date.now(),
    });
  });

  await markDevicesInvalid(ctx.store, invalidations);
  await appendDeliveryLogs(ctx.store, updatedLogs);

  const freshLogs = await readDeliveryLogs(ctx.store);
  const noteLogs = freshLogs.filter((l) => l.notificationId === notificationId && l.channel === 'push');
  if (noteLogs.length > 0) {
    note.pushSummary = summarizeLogsForNotification(noteLogs, note.pushSummary?.targetedDevices || noteLogs.length);
  }
  note.status = finalizeLifecycleStatus(note, note.pushSummary);
  note.updatedAt = Date.now();
  await ctx.store.saveNotifications();
  return { retried: updatedLogs.length, accepted, failed, invalidRegistration, expired };
}

/**
 * Records authentic client-side delivery/open receipts without ever fabricating synthetic metrics.
 */
export async function recordClientPushReceipt(
  store: MontiboxDataStore,
  params: {
    username: string;
    notificationId: string;
    event: 'delivered' | 'opened';
    deviceId?: string;
    endpoint?: string;
  },
): Promise<{ ok: true; status: 'delivered' | 'opened' } | { ok: false; error: string }> {
  const cleanUser = params.username.trim();
  const notifId = params.notificationId.trim();
  if (!cleanUser || !notifId) return { ok: false, error: 'شناسه اعلان یا کاربر نامعتبر است.' };
  const epHash = params.endpoint ? hashEndpointId(params.endpoint.trim()) : undefined;

  let finalEvent: 'delivered' | 'opened' | null = null;
  await serialDeliveries(async () => {
    const allLogs = await readDeliveryLogs(store);
    const matches = allLogs.filter((l) => {
      if (l.notificationId !== notifId || l.username !== cleanUser || l.channel !== 'push') return false;
      if (params.deviceId && l.deviceId === params.deviceId) return true;
      if (epHash && l.endpointHash === epHash) return true;
      return !params.deviceId && !epHash;
    });
    if (matches.length === 0) return;

    const now = Date.now();
    for (const log of matches) {
      if (params.event === 'delivered') {
        if (log.status === 'opened' || log.status === 'delivered') {
          finalEvent = log.status === 'opened' ? 'opened' : 'delivered';
          continue;
        }
        log.status = 'delivered';
        log.deliveredAt = log.deliveredAt || now;
        log.receiptNote = 'دریافت پیام توسط اپلیکیشن کلاینت تأیید شد.';
        log.updatedAt = now;
        finalEvent = 'delivered';
      } else {
        log.status = 'opened';
        log.deliveredAt = log.deliveredAt || now;
        log.openedAt = log.openedAt || now;
        log.receiptNote = 'اعلان توسط کاربر باز شد.';
        log.updatedAt = now;
        finalEvent = 'opened';
      }
    }
    await store.saveAppDocument(DELIVERIES_DOC_ID, allLogs);

    const note = store.notifications.find((n) => n?.id === notifId) as RichNotificationRecord | undefined;
    if (note) {
      const noteLogs = allLogs.filter((l) => l.notificationId === notifId && l.channel === 'push');
      note.pushSummary = summarizeLogsForNotification(noteLogs, note.pushSummary?.targetedDevices || noteLogs.length);
      note.updatedAt = now;
      await store.saveNotifications();
    }
  });

  if (!finalEvent) {
    return { ok: false, error: 'رکورد ارسال منطبق با این کاربر و اعلان یافت نشد.' };
  }
  return { ok: true, status: finalEvent };
}

export type AdminTestPushMode =
  | 'user'
  | 'device'
  | 'android_all'
  | 'android_webpush'
  | 'web_pwa'
  | 'all_active';

export type AdminTestPushResult = {
  ok: true;
  notificationId: string;
  mode: AdminTestPushMode;
  targetedDevices: number;
  accepted: number;
  failed: number;
  invalidRegistration: number;
  expired: number;
  skippedUnconfigured: number;
  skippedOptOut: number;
  errors: Array<{
    deviceId: string;
    username: string;
    platform: string;
    provider: string;
    status: string;
    errorCode?: string;
    errorMessage: string;
  }>;
};

export async function sendAdminTestPush(
  ctx: OrchestrationContext,
  input: {
    mode: AdminTestPushMode;
    username?: string;
    deviceId?: string;
    title?: string;
    body?: string;
    createdBy?: string;
  },
): Promise<AdminTestPushResult | { ok: false; error: string }> {
  const mode = input.mode;
  let target: Partial<NotificationTarget>;
  if (mode === 'user') {
    const uname = String(input.username || '').trim();
    if (!uname) return { ok: false, error: 'نام کاربری مقصد را وارد کنید.' };
    target = { mode: 'users', usernames: [uname] };
  } else if (mode === 'device') {
    const did = String(input.deviceId || '').trim();
    if (!did) return { ok: false, error: 'شناسه دستگاه مقصد را انتخاب یا وارد کنید.' };
    target = { mode: 'device', deviceIds: [did] };
  } else if (mode === 'android_all') {
    target = { mode: 'platforms', platforms: ['android'] };
  } else if (mode === 'android_webpush') {
    target = { mode: 'platforms', platforms: ['android'], providers: ['webpush'] };
  } else if (mode === 'web_pwa') {
    target = { mode: 'platforms', platforms: ['web', 'pwa'], providers: ['webpush'] };
  } else if (mode === 'all_active') {
    target = { mode: 'all' };
  } else {
    return { ok: false, error: 'حالت تست انتخاب‌شده معتبر نیست.' };
  }

  const title = String(input.title || '').trim() || 'تست سیستم اعلان خیمه';
  const body = String(input.body || '').trim() || 'این یک اعلان آزمایشی برای بررسی صحت اتصال و ارسال است.';

  const note = buildRichNotification({
    title,
    body,
    type: 'info',
    category: 'system',
    priority: 'high',
    channels: { inApp: false, push: true },
    target,
    isTest: true,
    createdBy: input.createdBy || 'admin',
  });

  ctx.store.notifications.unshift(note);
  await ctx.store.saveNotifications();

  const executed = await executeNotificationDelivery(ctx, note.id, { ignoreFrequencyCap: true });
  const logs = (await readDeliveryLogs(ctx.store)).filter((l) => l.notificationId === note.id && l.channel === 'push');

  const errors = logs
    .filter((l) => l.status !== 'accepted' && l.status !== 'delivered' && l.status !== 'opened')
    .map((l) => ({
      deviceId: l.deviceId || '-',
      username: l.username,
      platform: String(l.platform || '-'),
      provider: String(l.provider || '-'),
      status: l.status,
      ...(l.errorCode ? { errorCode: l.errorCode } : {}),
      errorMessage: redactSensitive(l.errorMessage || l.receiptNote),
    }));

  const summary = executed?.pushSummary || note.pushSummary;
  return {
    ok: true,
    notificationId: note.id,
    mode,
    targetedDevices: summary.targetedDevices,
    accepted: summary.accepted,
    failed: summary.failed,
    invalidRegistration: summary.invalidRegistration,
    expired: summary.expired,
    skippedUnconfigured: summary.skippedUnconfigured,
    skippedOptOut: summary.skippedOptOut,
    errors,
  };
}

const inflightNotifications = new Set<string>();
let schedulerRunning = false;

/**
 * Strip internal admin/targeting metadata before exposing a notification to end users or Socket.IO.
 */
export function sanitizeNotificationForUser(
  note: Partial<RichNotificationRecord>,
  extras?: { read?: boolean },
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: note.id,
    title: note.title,
    body: note.body ?? note.message ?? '',
    message: note.message ?? note.body ?? '',
    type: note.type || 'info',
    category: note.category || 'announcement',
    priority: note.priority || 'normal',
    timestamp: note.timestamp ?? note.createdAt ?? 0,
    createdAt: note.createdAt ?? note.timestamp ?? 0,
  };
  if (note.imageUrl || note.image) {
    out.imageUrl = note.imageUrl || note.image;
    out.image = note.image || note.imageUrl;
  }
  if (note.actionUrl) out.actionUrl = note.actionUrl;
  if (note.deepLink) out.deepLink = note.deepLink;
  if (note.relatedNawaId) out.relatedNawaId = note.relatedNawaId;
  if (note.relatedArtistId) out.relatedArtistId = note.relatedArtistId;
  if (note.relatedCollectionId) out.relatedCollectionId = note.relatedCollectionId;
  if (note.expiresAt) out.expiresAt = note.expiresAt;
  if (typeof extras?.read === 'boolean') out.read = extras.read;
  return out;
}

export async function processDueScheduledNotifications(ctx: OrchestrationContext): Promise<number> {
  if (schedulerRunning) return 0;
  schedulerRunning = true;
  try {
    const now = Date.now();
    const due = (ctx.store.notifications as RichNotificationRecord[]).filter((n) => {
      if (!n || n.status === 'cancelled') return false;
      if (n.status === 'scheduled' && n.scheduledAt && n.scheduledAt <= now) return true;
      if ((n.status === 'queued' || n.status === 'sending') && !inflightNotifications.has(n.id)) {
        const age = now - (n.updatedAt || n.createdAt || n.timestamp || 0);
        return age >= STUCK_PROCESSING_MS;
      }
      return false;
    });
    let executed = 0;
    for (const n of due) {
      if (inflightNotifications.has(n.id)) continue;
      inflightNotifications.add(n.id);
      try {
        await executeNotificationDelivery(ctx, n.id);
        executed += 1;
      } finally {
        inflightNotifications.delete(n.id);
      }
    }

    // Also advance any deferred queue retries (e.g. 429 Retry-After or post-restart queue recovery)
    const retriedCount = await processDuePushRetries(ctx);
    return executed + (retriedCount > 0 ? 1 : 0);
  } finally {
    schedulerRunning = false;
  }
}

export async function getDeviceStatsSummary(store: MontiboxDataStore): Promise<{
  total: number;
  active: number;
  inactive: number;
  uniqueUsers: number;
  activeUniqueUsers: number;
  byPlatform: Record<string, number>;
  byProvider: Record<string, number>;
  byPlatformProvider: Record<string, Record<string, number>>;
}> {
  const devices = await readAllDevices(store);
  const byPlatform: Record<string, number> = {};
  const byProvider: Record<string, number> = {};
  const byPlatformProvider: Record<string, Record<string, number>> = {
    android: { webpush: 0, fcm: 0 },
    web: { webpush: 0 },
    pwa: { webpush: 0 },
    ios: { apns: 0 },
  };
  const allUsers = new Set<string>();
  const activeUsers = new Set<string>();
  let active = 0;
  let inactive = 0;

  for (const d of devices) {
    if (d.username) allUsers.add(d.username);
    if (d.active) {
      active += 1;
      if (d.username) activeUsers.add(d.username);
      const prov = resolveEffectiveProvider(d);
      byPlatform[d.platform] = (byPlatform[d.platform] || 0) + 1;
      byProvider[prov] = (byProvider[prov] || 0) + 1;
      if (!byPlatformProvider[d.platform]) byPlatformProvider[d.platform] = {};
      byPlatformProvider[d.platform][prov] = (byPlatformProvider[d.platform][prov] || 0) + 1;
    } else {
      inactive += 1;
    }
  }

  return {
    total: devices.length,
    active,
    inactive,
    uniqueUsers: allUsers.size,
    activeUniqueUsers: activeUsers.size,
    byPlatform,
    byProvider,
    byPlatformProvider,
  };
}
