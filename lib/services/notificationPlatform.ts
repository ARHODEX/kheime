import crypto from 'crypto';
import type { MontiboxDataStore, UserRow } from '../persistence/montiboxDataStore.ts';
import {
  dispatchToDevice,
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

export type RichNotificationRecord = {
  id: string;
  title: string;
  /** Legacy field preserved for backward compatibility with older clients. */
  message: string;
  body: string;
  type: string; // 'info' | 'success' | 'warning' | 'error' | custom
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
  channels: NotificationChannels;
  target: NotificationTarget;
  status: NotificationLifecycleStatus;
  idempotencyKey?: string;
  createdBy?: string;
  inAppStatus: 'skipped' | 'queued' | 'active' | 'expired' | 'cancelled';
  pushSummary: {
    targetedDevices: number;
    queued: number;
    submitted: number;
    accepted: number;
    failed: number;
    expired: number;
    invalidRegistration: number;
    skippedUnconfigured: number;
    skippedOptOut: number;
    skippedFrequencyCap: number;
    receiptNote: string;
  };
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
    startHour: number; // 0-23
    endHour: number; // 0-23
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

function emptyPushSummary() {
  return {
    targetedDevices: 0,
    queued: 0,
    submitted: 0,
    accepted: 0,
    failed: 0,
    expired: 0,
    invalidRegistration: 0,
    skippedUnconfigured: 0,
    skippedOptOut: 0,
    skippedFrequencyCap: 0,
    receiptNote: 'Provider acceptance indicates submission to FCM/APNs/Web Push, not confirmed display on device.',
  };
}

function normalizePlatform(raw: unknown): PushPlatform {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'android' || v === 'ios' || v === 'web' || v === 'pwa') return v;
  return 'other';
}

function normalizeProvider(platform: PushPlatform, raw: unknown): PushProviderName {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'fcm' || v === 'apns' || v === 'webpush') return v;
  if (platform === 'web' || platform === 'pwa') return 'webpush';
  if (platform === 'ios') return 'fcm';
  return 'fcm';
}

function hashId(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 16);
}

function isValidHttpsEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.length > 0 && value.length <= 2000;
  } catch {
    return false;
  }
}

export async function readAllDevices(store: MontiboxDataStore): Promise<PushDeviceRecord[]> {
  const saved = await store.loadAppDocument<PushDeviceRecord[]>(DEVICES_DOC_ID);
  const devices: PushDeviceRecord[] = Array.isArray(saved) ? saved.filter((d) => d && d.deviceId && d.username) : [];

  // Seamlessly merge legacy Web Push subscriptions if not yet present in unified registry
  const legacy = await store.loadAppDocument<Array<{ endpoint: string; keys: { p256dh: string; auth: string }; username: string; updatedAt: number }>>(LEGACY_WEB_SUBS_DOC_ID);
  if (Array.isArray(legacy) && legacy.length > 0) {
    const existingEndpoints = new Set(devices.map((d) => d.subscription?.endpoint).filter(Boolean));
    for (const sub of legacy) {
      if (!sub?.endpoint || !sub?.username || !isValidHttpsEndpoint(sub.endpoint)) continue;
      if (existingEndpoints.has(sub.endpoint)) continue;
      devices.push({
        deviceId: `web_${hashId(sub.endpoint)}`,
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

  const platform = normalizePlatform(body.platform);
  const provider = normalizeProvider(platform, body.provider);
  const appVersion = typeof body.appVersion === 'string' ? body.appVersion.trim().slice(0, 48) : undefined;
  const osVersion = typeof body.osVersion === 'string' ? body.osVersion.trim().slice(0, 48) : undefined;
  const deviceName = typeof body.deviceName === 'string' ? body.deviceName.trim().slice(0, 80) : undefined;
  const now = Date.now();

  let token: string | undefined;
  let subscription: PushDeviceRecord['subscription'] | undefined;
  let derivedDeviceId = typeof body.deviceId === 'string' ? body.deviceId.trim().replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, 120) : '';

  if (platform === 'web' || platform === 'pwa' || provider === 'webpush') {
    const rawSub = (body.subscription && typeof body.subscription === 'object' ? body.subscription : body) as {
      endpoint?: unknown;
      keys?: { p256dh?: unknown; auth?: unknown };
    };
    const endpoint = typeof rawSub.endpoint === 'string' ? rawSub.endpoint.trim() : '';
    const p256dh = typeof rawSub.keys?.p256dh === 'string' ? rawSub.keys.p256dh : '';
    const auth = typeof rawSub.keys?.auth === 'string' ? rawSub.keys.auth : '';
    if (!isValidHttpsEndpoint(endpoint) || p256dh.length < 8 || auth.length < 8) {
      return { ok: false, error: 'اطلاعات اشتراک Web Push نامعتبر است.' };
    }
    subscription = { endpoint, keys: { p256dh, auth } };
    if (!derivedDeviceId) derivedDeviceId = `web_${hashId(endpoint)}`;
  } else {
    const rawToken = typeof body.token === 'string' ? body.token.trim() : '';
    if (rawToken.length < 16 || rawToken.length > 4096) {
      return { ok: false, error: 'توکن اعلان نامعتبر است.' };
    }
    token = rawToken;
    if (!derivedDeviceId) derivedDeviceId = `${platform}_${hashId(rawToken)}`;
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
    // Never carry over another user's device metadata (createdAt/appVersion/osVersion/deviceName) on token reassignment
    const record: PushDeviceRecord = {
      deviceId: derivedDeviceId,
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
      !(token && d.token === token) &&
      !(subscription && d.subscription?.endpoint === subscription.endpoint),
    );
    const next = [record, ...filtered].slice(0, MAX_DEVICES);
    await store.saveAppDocument(DEVICES_DOC_ID, next);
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
    if (device.provider === 'webpush') {
      const p256dh = typeof params.subscription?.keys?.p256dh === 'string' ? params.subscription.keys.p256dh : '';
      const auth = typeof params.subscription?.keys?.auth === 'string' ? params.subscription.keys.auth : '';
      if (!params.subscription?.endpoint || !isValidHttpsEndpoint(params.subscription.endpoint) || p256dh.length < 8 || auth.length < 8) {
        return { ok: false as const, error: 'اشتراک جدید نامعتبر است.' };
      }
      newSubEndpoint = params.subscription.endpoint;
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
    // Deduplicate any stale record holding the rotated token/endpoint (prevents duplicate delivery)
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
  selector: { deviceId?: string; token?: string; endpoint?: string; reason?: string },
): Promise<boolean> {
  const cleanUser = username.trim();
  return serialDevices(async () => {
    const current = await readAllDevices(store);
    let changed = false;
    const now = Date.now();
    const next = current.map((d) => {
      if (d.username !== cleanUser) return d;
      const matches =
        (selector.deviceId && d.deviceId === selector.deviceId) ||
        (selector.token && d.token === selector.token) ||
        (selector.endpoint && d.subscription?.endpoint === selector.endpoint);
      if (!matches || !d.active) return d;
      changed = true;
      return { ...d, active: false, invalidReason: selector.reason || 'user_logout', invalidatedAt: now, updatedAt: now };
    });
    if (changed) {
      await store.saveAppDocument(DEVICES_DOC_ID, next);
      if (selector.endpoint) {
        const legacy = await store.loadAppDocument<Array<{ endpoint: string; username: string }>>(LEGACY_WEB_SUBS_DOC_ID);
        if (Array.isArray(legacy)) {
          await store.saveAppDocument(
            LEGACY_WEB_SUBS_DOC_ID,
            legacy.filter((s) => !(s.endpoint === selector.endpoint && s.username === cleanUser)),
          );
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
  // Legacy records without status/channels are always visible in-app
  const status = note.status || 'sent';
  if (status === 'draft' || status === 'scheduled' || status === 'cancelled') return false;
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
    for (const item of logs) byId.set(item.deliveryId, item);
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
  const target: NotificationTarget = {
    mode,
    ...(Array.isArray(input.target?.usernames) ? { usernames: input.target!.usernames!.map((u) => String(u).trim()).filter(Boolean) } : {}),
    ...(Array.isArray(input.target?.excludeUsernames) ? { excludeUsernames: input.target!.excludeUsernames!.map((u) => String(u).trim()).filter(Boolean) } : {}),
    ...(Array.isArray(input.target?.platforms) ? { platforms: input.target!.platforms!.map(normalizePlatform) } : {}),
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
};

/**
 * Resolve target devices + eligible usernames for a notification.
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
    for (const d of candidateDevices) matchedUsernames.add(d.username);
    return { devices: candidateDevices, matchedUsernames };
  }

  if (note.target.mode === 'users') {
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
    const allowed = new Set(note.target.platforms);
    candidateDevices = candidateDevices.filter((d) => allowed.has(d.platform));
  }

  return { devices: candidateDevices, matchedUsernames };
}

/**
 * Execute delivery orchestration for a single notification (independent in-app and push channels).
 */
export async function executeNotificationDelivery(
  ctx: OrchestrationContext,
  notificationId: string,
): Promise<RichNotificationRecord | null> {
  const noteIdx = ctx.store.notifications.findIndex((n) => n?.id === notificationId);
  if (noteIdx === -1) return null;
  const note = ctx.store.notifications[noteIdx] as RichNotificationRecord;
  if (note.status === 'cancelled') return note;

  const now = Date.now();
  if (note.expiresAt && note.expiresAt <= now) {
    note.status = 'failed';
    note.inAppStatus = note.channels?.inApp ? 'expired' : 'skipped';
    note.pushSummary = { ...emptyPushSummary(), receiptNote: 'Notification expired before execution.' };
    await ctx.store.saveNotifications();
    return note;
  }

  note.status = 'sending';
  await ctx.store.saveNotifications();

  const summary = emptyPushSummary();
  const logs: DeliveryLogRecord[] = [];
  const invalidations: Array<{ deviceId: string; reason: string }> = [];

  const { devices, matchedUsernames } = await resolveTargetDevices(ctx, note);

  // Channel A: In-App emission (independent of push!)
  if (note.channels?.inApp !== false) {
    note.inAppStatus = 'active';
    ctx.emitSync?.({
      type: 'new',
      notification: sanitizeNotificationForUser(note) as unknown as RichNotificationRecord,
      usernames: note.target.mode === 'all' ? undefined : [...matchedUsernames],
    });
  } else {
    note.inAppStatus = 'skipped';
  }

  // Channel B: OS Push delivery across Android / iOS / Web/PWA
  if (note.channels?.push) {
    const existingLogs = await readDeliveryLogs(ctx.store);
    const dayAgo = now - 24 * 60 * 60 * 1000;
    const pushesSentLast24hByUser = new Map<string, number>();
    for (const log of existingLogs) {
      if (log.channel === 'push' && log.status === 'accepted' && log.createdAt >= dayAgo) {
        pushesSentLast24hByUser.set(log.username, (pushesSentLast24hByUser.get(log.username) || 0) + 1);
      }
    }

    const normalizedPayload: NormalizedPushPayload = {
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

    summary.targetedDevices = devices.length;
    const prefsCache = new Map<string, UserNotificationPreferences>();

    for (const device of devices) {
      // Re-check cancellation between batches
      if ((ctx.store.notifications.find((n) => n?.id === notificationId) as RichNotificationRecord | undefined)?.status === 'cancelled') {
        break;
      }

      let prefs = prefsCache.get(device.username);
      if (!prefs) {
        const row = await ctx.store.getUserRow(device.username);
        prefs = row ? getUserNotificationPreferences(row) : DEFAULT_NOTIFICATION_PREFERENCES();
        prefsCache.set(device.username, prefs);
      }

      const deliveryId = `${note.id}:${device.deviceId}`;
      const baseLog: DeliveryLogRecord = {
        deliveryId,
        notificationId: note.id,
        channel: 'push',
        username: device.username,
        deviceId: device.deviceId,
        platform: device.platform,
        provider: device.provider,
        status: 'queued',
        attempts: 0,
        maxAttempts: MAX_RETRY_ATTEMPTS,
        receiptNote: 'Queued for dispatch.',
        createdAt: now,
        updatedAt: now,
      };

      if (!isCategoryAllowed(prefs, note.category)) {
        summary.skippedOptOut += 1;
        logs.push({
          ...baseLog,
          status: 'skipped_opt_out',
          receiptNote: `Skipped: user opted out of ${note.category} push notifications.`,
        });
        continue;
      }

      if (note.priority !== 'urgent' && note.category !== 'system') {
        const usedToday = pushesSentLast24hByUser.get(device.username) || 0;
        if (usedToday >= prefs.maxPushesPerDay || isWithinQuietHours(prefs, now)) {
          summary.skippedFrequencyCap += 1;
          logs.push({
            ...baseLog,
            status: 'skipped_frequency_cap',
            receiptNote: isWithinQuietHours(prefs, now)
              ? 'Skipped: within user quiet hours.'
              : `Skipped: daily push cap (${prefs.maxPushesPerDay}) reached.`,
          });
          continue;
        }
      }

      const targetDevice: PushDeviceTarget = {
        deviceId: device.deviceId,
        username: device.username,
        platform: device.platform,
        provider: device.provider,
        token: device.token,
        subscription: device.subscription,
      };

      // Dispatch with bounded retry for transient errors
      let result = null;
      let attempts = 0;
      while (attempts < MAX_RETRY_ATTEMPTS) {
        attempts += 1;
        result = await dispatchToDevice(targetDevice, normalizedPayload, ctx.store, ctx.adapters);
        if (!result.retryable || attempts >= MAX_RETRY_ATTEMPTS) break;
        await new Promise<void>((r) => setTimeout(r, 15 * attempts));
      }
      if (!result) continue;

      summary.submitted += result.status === 'skipped_unconfigured' || result.status === 'expired' ? 0 : 1;
      if (result.status === 'accepted') {
        summary.accepted += 1;
        pushesSentLast24hByUser.set(device.username, (pushesSentLast24hByUser.get(device.username) || 0) + 1);
      } else if (result.status === 'failed') {
        summary.failed += 1;
      } else if (result.status === 'expired') {
        summary.expired += 1;
      } else if (result.status === 'invalid_registration') {
        summary.invalidRegistration += 1;
        invalidations.push({ deviceId: device.deviceId, reason: result.errorCode || 'invalid_registration' });
      } else if (result.status === 'skipped_unconfigured') {
        summary.skippedUnconfigured += 1;
      }

      logs.push({
        ...baseLog,
        status: result.status,
        attempts,
        providerMessageId: result.providerMessageId,
        statusCode: result.statusCode,
        errorCode: result.errorCode,
        errorMessage: result.errorMessage,
        receiptNote: result.receiptNote,
        submittedAt: Date.now(),
        acceptedAt: result.status === 'accepted' ? Date.now() : undefined,
        updatedAt: Date.now(),
      });
    }
  }

  await markDevicesInvalid(ctx.store, invalidations);
  await appendDeliveryLogs(ctx.store, logs);

  note.pushSummary = summary;
  note.sentAt = Date.now();
  const liveStatus = (ctx.store.notifications.find((n) => n?.id === notificationId) as RichNotificationRecord | undefined)?.status;
  if (liveStatus !== 'cancelled') {
    if (summary.failed > 0 && summary.accepted > 0) note.status = 'partially_failed';
    else if (summary.failed > 0 && summary.accepted === 0 && note.inAppStatus !== 'active') note.status = 'failed';
    else note.status = 'sent';
  }
  await ctx.store.saveNotifications();
  return note;
}

export async function retryFailedNotificationDeliveries(
  ctx: OrchestrationContext,
  notificationId: string,
): Promise<{ retried: number; accepted: number; failed: number; invalidRegistration: number } | null> {
  const note = ctx.store.notifications.find((n) => n?.id === notificationId) as RichNotificationRecord | undefined;
  if (!note) return null;
  if (note.status === 'cancelled') return { retried: 0, accepted: 0, failed: 0, invalidRegistration: 0 };
  if (note.expiresAt && note.expiresAt <= Date.now()) {
    return { retried: 0, accepted: 0, failed: 0, invalidRegistration: 0 };
  }

  const allLogs = await readDeliveryLogs(ctx.store);
  const failedLogs = allLogs.filter((l) => l.notificationId === notificationId && l.channel === 'push' && l.status === 'failed');
  if (failedLogs.length === 0) return { retried: 0, accepted: 0, failed: 0, invalidRegistration: 0 };

  const devicesById = new Map((await readAllDevices(ctx.store)).map((d) => [d.deviceId, d]));
  const updatedLogs: DeliveryLogRecord[] = [];
  const invalidations: Array<{ deviceId: string; reason: string }> = [];
  let accepted = 0;
  let failed = 0;
  let invalidRegistration = 0;

  const payload: NormalizedPushPayload = {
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
    expiresAt: note.expiresAt,
  };

  for (const log of failedLogs) {
    const dev = log.deviceId ? devicesById.get(log.deviceId) : undefined;
    if (!dev || !dev.active) continue;
    const res = await dispatchToDevice(
      { deviceId: dev.deviceId, username: dev.username, platform: dev.platform, provider: dev.provider, token: dev.token, subscription: dev.subscription },
      payload,
      ctx.store,
      ctx.adapters,
    );
    if (res.status === 'accepted') accepted += 1;
    else if (res.status === 'invalid_registration') {
      invalidRegistration += 1;
      invalidations.push({ deviceId: dev.deviceId, reason: res.errorCode || 'invalid_registration' });
    } else {
      failed += 1;
    }
    updatedLogs.push({
      ...log,
      status: res.status,
      attempts: log.attempts + 1,
      statusCode: res.statusCode,
      errorCode: res.errorCode,
      errorMessage: res.errorMessage,
      providerMessageId: res.providerMessageId,
      receiptNote: res.receiptNote,
      acceptedAt: res.status === 'accepted' ? Date.now() : log.acceptedAt,
      updatedAt: Date.now(),
    });
  }

  await markDevicesInvalid(ctx.store, invalidations);
  await appendDeliveryLogs(ctx.store, updatedLogs);
  if (note.pushSummary) {
    note.pushSummary.accepted += accepted;
    note.pushSummary.failed = Math.max(0, note.pushSummary.failed - accepted - invalidRegistration);
    note.pushSummary.invalidRegistration += invalidRegistration;
    if (note.pushSummary.failed === 0 && (note.status === 'partially_failed' || note.status === 'failed')) {
      note.status = 'sent';
    }
  }
  await ctx.store.saveNotifications();
  return { retried: updatedLogs.length, accepted, failed, invalidRegistration };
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
    const STUCK_MS = 2 * 60_000;
    const due = (ctx.store.notifications as RichNotificationRecord[]).filter((n) => {
      if (!n || n.status === 'cancelled') return false;
      if (n.status === 'scheduled' && n.scheduledAt && n.scheduledAt <= now) return true;
      // Crash/restart recovery: pick up orphaned queued/sending jobs older than 2 minutes
      if ((n.status === 'queued' || n.status === 'sending') && !inflightNotifications.has(n.id)) {
        const age = now - (n.updatedAt || n.createdAt || n.timestamp || 0);
        return age >= STUCK_MS;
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
    return executed;
  } finally {
    schedulerRunning = false;
  }
}

export async function getDeviceStatsSummary(store: MontiboxDataStore): Promise<{
  total: number;
  active: number;
  inactive: number;
  byPlatform: Record<string, number>;
  byProvider: Record<string, number>;
}> {
  const devices = await readAllDevices(store);
  const byPlatform: Record<string, number> = {};
  const byProvider: Record<string, number> = {};
  let active = 0;
  let inactive = 0;
  for (const d of devices) {
    if (d.active) active += 1;
    else inactive += 1;
    if (d.active) {
      byPlatform[d.platform] = (byPlatform[d.platform] || 0) + 1;
      byProvider[d.provider] = (byProvider[d.provider] || 0) + 1;
    }
  }
  return { total: devices.length, active, inactive, byPlatform, byProvider };
}
