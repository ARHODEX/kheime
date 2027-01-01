import crypto from 'node:crypto';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

const DOC_ID = 'behavior_analytics_v1';

export type BehaviorPlatform = 'web' | 'pwa' | 'eitaa' | 'android' | 'ios' | 'unknown';
export type BehaviorEventType = 'play' | 'progress' | 'complete' | 'playlist' | 'search' | 'like' | 'follow' | 'visit';
export type IdentityConfidence = 'high' | 'medium' | 'low';

export type DeviceInfo = {
  deviceModel: string;
  deviceFamily: string;
  osName: string;
  osVersion: string;
  browserName: string;
  browserVersion: string;
  isMobile: boolean;
  isTablet: boolean;
  isWebView: boolean;
};

export type ScreenInfo = {
  width: number;
  height: number;
  viewportWidth?: number;
  viewportHeight?: number;
  pixelRatio: number;
  colorDepth?: number;
};

export type NetworkInfo = {
  effectiveType?: string;
  downlinkMbps?: number;
  rttMs?: number;
  saveData?: boolean;
};

export type GeoInfo = {
  country?: string;
  region?: string;
  city?: string;
  source?: string;
};

export type ClientTelemetry = {
  screen?: ScreenInfo;
  timezone?: string;
  language?: string;
  languages?: string[];
  network?: NetworkInfo;
  referrer?: string;
  entryPath?: string;
  pwaInstalled?: boolean;
  hardwareConcurrency?: number;
  deviceMemory?: number;
  touchPoints?: number;
  colorScheme?: 'dark' | 'light' | 'no-preference';
  platformHint?: string;
  deviceModelHint?: string;
  osVersionHint?: string;
};

export type TrackStatEntry = {
  path: string;
  title: string;
  artist: string;
  plays: number;
  listenSec: number;
  lastAt: number;
};

export type PlaylistStatEntry = {
  id: string;
  name: string;
  plays: number;
  lastAt: number;
};

export type SearchStatEntry = {
  query: string;
  count: number;
  lastAt: number;
};

export type BehaviorProfile = {
  id: string;
  isGuest: boolean;
  linkedUsername: string | null;
  platform: BehaviorPlatform;
  platformsSeen: string[];
  firstSeenAt: number;
  lastSeenAt: number;
  sessionCount: number;
  lastSessionAt: number;
  totalPlays: number;
  totalListenSec: number;
  totalLikes: number;
  totalFollows: number;
  genres: Record<string, number>;
  artists: Record<string, number>;
  playlists: Record<string, PlaylistStatEntry>;
  tracks: Record<string, TrackStatEntry>;
  searches: SearchStatEntry[];
  userAgentSample?: string;
  deviceInfo?: DeviceInfo;
  screen?: ScreenInfo;
  timezone?: string;
  language?: string;
  languages?: string[];
  network?: NetworkInfo;
  geo?: GeoInfo;
  referrer?: string;
  entryPath?: string;
  pwaInstalled?: boolean;
  hardwareConcurrency?: number;
  deviceMemory?: number;
  touchPoints?: number;
  colorScheme?: 'dark' | 'light' | 'no-preference';
  deviceSignature?: string;
  ipPrefixHash?: string;
  ipPrefixHashes?: string[];
  recoveryCount?: number;
  recoveredFromIds?: string[];
  lastRecoveredAt?: number;
  storageLayersSeen?: string[];
  identityConfidence?: IdentityConfidence;
};

export type BehaviorAnalyticsDoc = {
  version: 1;
  updatedAt: number;
  guests: Record<string, BehaviorProfile>;
  users: Record<string, BehaviorProfile>;
};

export type BehaviorEventInput = {
  eventType: BehaviorEventType;
  guestId?: string | null;
  cookieGuestId?: string | null;
  username?: string | null;
  platform?: BehaviorPlatform;
  trackPath?: string;
  title?: string;
  artist?: string;
  genres?: string[];
  playlistId?: string;
  playlistName?: string;
  query?: string;
  listenSec?: number;
  userAgent?: string;
  geo?: GeoInfo;
  ipPrefixHash?: string;
  telemetry?: ClientTelemetry;
  storageLayers?: string[];
};

const MAX_GUESTS = 8000;
const MAX_TRACKS_PER_PROFILE = 80;
const MAX_PLAYLISTS_PER_PROFILE = 40;
const MAX_SEARCHES_PER_PROFILE = 40;
const MAX_RECOVERED_IDS = 12;
const MAX_IP_HASHES = 6;
const SESSION_GAP_MS = 30 * 60 * 1000;

let cachedDoc: BehaviorAnalyticsDoc | null = null;
let loadPromise: Promise<BehaviorAnalyticsDoc> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function now(): number {
  return Date.now();
}

function getHashSalt(): string {
  return process.env.BEHAVIOR_HASH_SALT || process.env.SESSION_SECRET || 'khime_behavior_salt_v1';
}

function cleanStr(v: unknown, maxLen = 140): string {
  return String(v ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, maxLen);
}

function safeNum(v: unknown, min: number, max: number): number | undefined {
  const n = Number(v);
  if (!Number.isFinite(n)) return undefined;
  return Math.max(min, Math.min(max, n));
}

export function normalizePlatform(raw: unknown): BehaviorPlatform {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'android' || s === 'ios' || s === 'eitaa' || s === 'pwa' || s === 'web') return s;
  return 'unknown';
}

export function sanitizeGuestId(raw: unknown): string | null {
  const s = String(raw || '').trim();
  if (!s || s.length < 6 || s.length > 80) return null;
  if (!/^[a-zA-Z0-9_-]+$/.test(s)) return null;
  return s;
}

export function sanitizeClientTelemetry(raw: unknown): ClientTelemetry | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const out: ClientTelemetry = {};

  if (r.screen && typeof r.screen === 'object') {
    const s = r.screen as Record<string, unknown>;
    const w = safeNum(s.width, 100, 10000);
    const h = safeNum(s.height, 100, 10000);
    const pr = safeNum(s.pixelRatio, 0.5, 6);
    if (w && h) {
      out.screen = {
        width: Math.round(w),
        height: Math.round(h),
        viewportWidth: safeNum(s.viewportWidth, 100, 10000),
        viewportHeight: safeNum(s.viewportHeight, 100, 10000),
        pixelRatio: pr ? Math.round(pr * 100) / 100 : 1,
        colorDepth: safeNum(s.colorDepth, 1, 64),
      };
    }
  }

  if (r.network && typeof r.network === 'object') {
    const n = r.network as Record<string, unknown>;
    const effectiveType = cleanStr(n.effectiveType, 20);
    const downlinkMbps = safeNum(n.downlinkMbps, 0, 10000);
    const rttMs = safeNum(n.rttMs, 0, 30000);
    if (effectiveType || downlinkMbps !== undefined || rttMs !== undefined || typeof n.saveData === 'boolean') {
      out.network = {
        effectiveType: effectiveType || undefined,
        downlinkMbps: downlinkMbps !== undefined ? Math.round(downlinkMbps * 10) / 10 : undefined,
        rttMs: rttMs !== undefined ? Math.round(rttMs) : undefined,
        saveData: typeof n.saveData === 'boolean' ? n.saveData : undefined,
      };
    }
  }

  const tz = cleanStr(r.timezone, 64);
  if (tz) out.timezone = tz;

  const lang = cleanStr(r.language, 24);
  if (lang) out.language = lang;

  if (Array.isArray(r.languages)) {
    const langs = r.languages.map((x) => cleanStr(x, 24)).filter(Boolean).slice(0, 5);
    if (langs.length) out.languages = langs;
  }

  const ref = cleanStr(r.referrer, 260);
  if (ref) {
    try {
      const u = new URL(ref);
      out.referrer = `${u.origin}${u.pathname}`.slice(0, 200);
    } catch {
      out.referrer = ref.slice(0, 140);
    }
  }

  const entryPath = cleanStr(r.entryPath, 160);
  if (entryPath && entryPath.startsWith('/')) out.entryPath = entryPath;

  if (typeof r.pwaInstalled === 'boolean') out.pwaInstalled = r.pwaInstalled;

  const hc = safeNum(r.hardwareConcurrency, 1, 256);
  if (hc) out.hardwareConcurrency = Math.round(hc);

  const dm = safeNum(r.deviceMemory, 0.25, 256);
  if (dm) out.deviceMemory = Math.round(dm * 10) / 10;

  const tp = safeNum(r.touchPoints, 0, 30);
  if (tp !== undefined) out.touchPoints = Math.round(tp);

  if (r.colorScheme === 'dark' || r.colorScheme === 'light' || r.colorScheme === 'no-preference') {
    out.colorScheme = r.colorScheme;
  }

  const pHint = cleanStr(r.platformHint, 40);
  if (pHint) out.platformHint = pHint;

  const dmHint = cleanStr(r.deviceModelHint, 60);
  if (dmHint) out.deviceModelHint = dmHint;

  const ovHint = cleanStr(r.osVersionHint, 32);
  if (ovHint) out.osVersionHint = ovHint;

  return Object.keys(out).length ? out : undefined;
}

/**
 * Extracts a structured, readable device/OS/browser profile from User-Agent + Client Hints.
 */
export function parseUserAgentRich(uaRaw: string, telemetry?: ClientTelemetry): DeviceInfo {
  const ua = String(uaRaw || '');
  const low = ua.toLowerCase();

  let osName = 'نامشخص';
  let osVersion = '';
  let deviceFamily = 'دسکتاپ';
  let deviceModel = '';
  let isMobile = false;
  let isTablet = false;
  const isWebView = /; wv\)|\bwebview\b|eitaa|telegram|instagram|whatsapp/i.test(ua);

  // OS detection
  if (/android\s+([\d.]+)/i.test(ua)) {
    osName = 'Android';
    osVersion = RegExp.$1;
    isMobile = /mobile/i.test(ua);
    isTablet = !isMobile;
    deviceFamily = isTablet ? 'تبلت اندروید' : 'موبایل اندروید';
  } else if (/iphone\s+os\s+([\d_]+)/i.test(ua)) {
    osName = 'iOS';
    osVersion = RegExp.$1.replace(/_/g, '.');
    isMobile = true;
    deviceFamily = 'آیفون';
    deviceModel = 'iPhone';
  } else if (/ipad.*os\s+([\d_]+)/i.test(ua)) {
    osName = 'iPadOS';
    osVersion = RegExp.$1.replace(/_/g, '.');
    isTablet = true;
    deviceFamily = 'آیپد';
    deviceModel = 'iPad';
  } else if (/windows nt\s+([\d.]+)/i.test(ua)) {
    osName = 'Windows';
    const nt = RegExp.$1;
    osVersion = nt === '10.0' ? '10/11' : nt === '6.3' ? '8.1' : nt === '6.2' ? '8' : nt === '6.1' ? '7' : nt;
    deviceFamily = 'کامپیوتر ویندوز';
  } else if (/mac os x\s+([\d_]+)/i.test(ua)) {
    osName = 'macOS';
    osVersion = RegExp.$1.replace(/_/g, '.');
    deviceFamily = 'مک';
  } else if (/cros\b/i.test(ua)) {
    osName = 'ChromeOS';
    deviceFamily = 'کروم‌بوک';
  } else if (/linux/i.test(ua)) {
    osName = 'Linux';
    deviceFamily = 'لینوکس';
  }

  // Android device model extraction
  if (!deviceModel && osName === 'Android') {
    const buildMatch = ua.match(/Android\s+[\d.]+;\s*([^;)]+?)\s*(?:Build\/|\))/i);
    if (buildMatch && buildMatch[1]) {
      const candidate = cleanStr(buildMatch[1], 60);
      if (candidate && candidate.toUpperCase() !== 'K' && !/^wv$/i.test(candidate)) {
        deviceModel = candidate;
      }
    }
  }

  // Prefer high-entropy Client Hint model/version if available
  if (telemetry?.deviceModelHint) {
    deviceModel = telemetry.deviceModelHint;
  }
  if (telemetry?.osVersionHint && !osVersion) {
    osVersion = telemetry.osVersionHint;
  }

  // Humanize popular Android prefixes
  if (deviceModel) {
    if (/^SM-[A-Z0-9]+/i.test(deviceModel)) {
      deviceModel = `Samsung ${deviceModel}`;
    } else if (/^(M2\d|2[12345]\d{5}|Redmi|POCO)/i.test(deviceModel) && !/^Xiaomi/i.test(deviceModel)) {
      deviceModel = `Xiaomi ${deviceModel}`;
    } else if (/^Pixel/i.test(deviceModel)) {
      deviceModel = `Google ${deviceModel}`;
    }
  }

  if (!deviceModel) {
    if (low.includes('eitaa')) deviceModel = 'Eitaa WebView';
    else if (isTablet) deviceModel = `${osName} Tablet`;
    else if (isMobile) deviceModel = `${osName} Phone`;
    else deviceModel = telemetry?.platformHint || osName;
  }

  // Browser detection
  let browserName = 'نامشخص';
  let browserVersion = '';
  if (/eitaa\/?([\d.]*)/i.test(ua)) {
    browserName = 'Eitaa';
    browserVersion = RegExp.$1 || '';
  } else if (/edg(?:a|ios)?\/([\d.]+)/i.test(ua)) {
    browserName = 'Edge';
    browserVersion = RegExp.$1;
  } else if (/opr\/([\d.]+)/i.test(ua)) {
    browserName = 'Opera';
    browserVersion = RegExp.$1;
  } else if (/samsungbrowser\/([\d.]+)/i.test(ua)) {
    browserName = 'Samsung Internet';
    browserVersion = RegExp.$1;
  } else if (/firefox\/([\d.]+)/i.test(ua) || /fxios\/([\d.]+)/i.test(ua)) {
    browserName = 'Firefox';
    browserVersion = RegExp.$1;
  } else if (/crios\/([\d.]+)/i.test(ua)) {
    browserName = 'Chrome (iOS)';
    browserVersion = RegExp.$1;
  } else if (/chrome\/([\d.]+)/i.test(ua)) {
    browserName = isWebView ? 'Android WebView' : 'Chrome';
    browserVersion = RegExp.$1;
  } else if (/version\/([\d.]+).*safari/i.test(ua)) {
    browserName = 'Safari';
    browserVersion = RegExp.$1;
  } else if (/khime/i.test(ua) || /okhttp/i.test(ua)) {
    browserName = 'Khime App';
  }

  return {
    deviceModel: cleanStr(deviceModel, 64) || 'نامشخص',
    deviceFamily,
    osName,
    osVersion: cleanStr(osVersion, 24),
    browserName,
    browserVersion: cleanStr(browserVersion.split('.').slice(0, 2).join('.'), 20),
    isMobile,
    isTablet,
    isWebView,
  };
}

/**
 * Computes a salted SHA-256 hash of a coarse IP prefix (/24 for IPv4, /48 for IPv6)
 * so we never store raw IP addresses while still assisting guest recovery after cache wipes.
 */
export function computeIpPrefixHash(rawIp: string | undefined | null): string | undefined {
  const ip = cleanStr(rawIp, 80).split(',')[0].trim();
  if (!ip) return undefined;
  let prefix = '';
  const v4 = ip.replace(/^::ffff:/i, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v4)) {
    const parts = v4.split('.');
    prefix = `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
  } else if (ip.includes(':')) {
    const parts = ip.toLowerCase().split(':').slice(0, 3);
    prefix = `${parts.join(':')}::/48`;
  } else {
    return undefined;
  }
  return crypto.createHash('sha256').update(`${getHashSalt()}:ip:${prefix}`).digest('hex').slice(0, 24);
}

/**
 * Computes a salted SHA-256 signature from stable non-invasive hardware/OS/display attributes.
 */
export function computeDeviceSignature(device?: DeviceInfo, telemetry?: ClientTelemetry): string | undefined {
  if (!device && !telemetry) return undefined;
  const parts = [
    device?.osName || '',
    device?.osVersion ? device.osVersion.split('.')[0] : '',
    device?.deviceModel || '',
    device?.isMobile ? 'm' : device?.isTablet ? 't' : 'd',
    telemetry?.screen ? `${telemetry.screen.width}x${telemetry.screen.height}@${Math.round(telemetry.screen.pixelRatio * 10)}` : '',
    telemetry?.timezone || '',
    telemetry?.language ? telemetry.language.split('-')[0].toLowerCase() : '',
    telemetry?.hardwareConcurrency ? `c${telemetry.hardwareConcurrency}` : '',
    telemetry?.deviceMemory ? `r${telemetry.deviceMemory}` : '',
    telemetry?.touchPoints !== undefined ? `tp${telemetry.touchPoints}` : '',
  ];
  const meaningfulCount = parts.filter((p) => p && p !== 'd' && p !== 'نامشخص').length;
  if (meaningfulCount < 4) return undefined;
  return crypto.createHash('sha256').update(`${getHashSalt()}:dev:${parts.join('|')}`).digest('hex').slice(0, 28);
}

function createEmptyProfile(id: string, isGuest: boolean, platform: BehaviorPlatform): BehaviorProfile {
  const t = now();
  return {
    id,
    isGuest,
    linkedUsername: null,
    platform,
    platformsSeen: platform !== 'unknown' ? [platform] : [],
    firstSeenAt: t,
    lastSeenAt: t,
    sessionCount: 1,
    lastSessionAt: t,
    totalPlays: 0,
    totalListenSec: 0,
    totalLikes: 0,
    totalFollows: 0,
    genres: {},
    artists: {},
    playlists: {},
    tracks: {},
    searches: [],
    recoveryCount: 0,
    recoveredFromIds: [],
    ipPrefixHashes: [],
    storageLayersSeen: [],
    identityConfidence: 'low',
  };
}

export async function loadBehaviorDoc(store: MontiboxDataStore): Promise<BehaviorAnalyticsDoc> {
  if (cachedDoc) return cachedDoc;
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const raw = await store.loadAppDocument(DOC_ID);
    if (raw && typeof raw === 'object' && (raw as BehaviorAnalyticsDoc).guests && (raw as BehaviorAnalyticsDoc).users) {
      cachedDoc = raw as BehaviorAnalyticsDoc;
    } else {
      cachedDoc = { version: 1, updatedAt: now(), guests: {}, users: {} };
    }
    loadPromise = null;
    return cachedDoc;
  })();
  return loadPromise;
}

function scheduleSave(store: MontiboxDataStore): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (!cachedDoc) return;
    cachedDoc.updatedAt = now();
    const guestKeys = Object.keys(cachedDoc.guests);
    if (guestKeys.length > MAX_GUESTS) {
      guestKeys
        .sort((a, b) => (cachedDoc!.guests[a]?.lastSeenAt || 0) - (cachedDoc!.guests[b]?.lastSeenAt || 0))
        .slice(0, guestKeys.length - MAX_GUESTS)
        .forEach((k) => delete cachedDoc!.guests[k]);
    }
    void store.saveAppDocument(DOC_ID, cachedDoc).catch((err) => {
      console.error('[behaviorAnalytics] save failed:', err);
    });
  }, 1500);
}

function bumpMapScore(map: Record<string, number>, key: string, delta: number): void {
  const clean = key.trim();
  if (!clean) return;
  map[clean] = Math.round(((map[clean] || 0) + delta) * 100) / 100;
  const keys = Object.keys(map);
  if (keys.length > 60) {
    keys.sort((a, b) => (map[a] || 0) - (map[b] || 0)).slice(0, keys.length - 60).forEach((k) => delete map[k]);
  }
}

function computeIdentityConfidence(p: BehaviorProfile): IdentityConfidence {
  let score = 0;
  if (p.deviceInfo?.deviceModel && p.deviceInfo.deviceModel !== 'نامشخص') score += 2;
  if (p.deviceInfo?.osName && p.deviceInfo.osName !== 'نامشخص') score += 1;
  if (p.deviceSignature) score += 2;
  if (p.ipPrefixHash) score += 1;
  if (p.screen?.width) score += 1;
  if (p.timezone) score += 1;
  if (p.geo?.country) score += 1;
  if (p.storageLayersSeen && p.storageLayersSeen.length >= 2) score += 1;
  if (score >= 6) return 'high';
  if (score >= 3) return 'medium';
  return 'low';
}

function applyMetadataToProfile(profile: BehaviorProfile, ev: BehaviorEventInput): void {
  if (ev.platform && ev.platform !== 'unknown') {
    profile.platform = ev.platform;
    if (!profile.platformsSeen.includes(ev.platform)) {
      profile.platformsSeen.push(ev.platform);
    }
  }
  if (ev.userAgent) {
    profile.userAgentSample = ev.userAgent.slice(0, 200);
    const parsed = parseUserAgentRich(ev.userAgent, ev.telemetry);
    if (!profile.deviceInfo || parsed.deviceModel !== 'نامشخص' || profile.deviceInfo.deviceModel === 'نامشخص') {
      profile.deviceInfo = parsed;
    }
  } else if (ev.telemetry && profile.userAgentSample) {
    profile.deviceInfo = parseUserAgentRich(profile.userAgentSample, ev.telemetry);
  }

  if (ev.telemetry) {
    const tel = ev.telemetry;
    if (tel.screen) profile.screen = tel.screen;
    if (tel.timezone) profile.timezone = tel.timezone;
    if (tel.language) profile.language = tel.language;
    if (tel.languages?.length) profile.languages = tel.languages;
    if (tel.network) profile.network = tel.network;
    if (tel.referrer && !profile.referrer) profile.referrer = tel.referrer;
    if (tel.entryPath && !profile.entryPath) profile.entryPath = tel.entryPath;
    if (typeof tel.pwaInstalled === 'boolean') profile.pwaInstalled = tel.pwaInstalled;
    if (tel.hardwareConcurrency) profile.hardwareConcurrency = tel.hardwareConcurrency;
    if (tel.deviceMemory) profile.deviceMemory = tel.deviceMemory;
    if (tel.touchPoints !== undefined) profile.touchPoints = tel.touchPoints;
    if (tel.colorScheme) profile.colorScheme = tel.colorScheme;
  }

  if (ev.geo && (ev.geo.country || ev.geo.region || ev.geo.city)) {
    profile.geo = {
      country: ev.geo.country || profile.geo?.country,
      region: ev.geo.region || profile.geo?.region,
      city: ev.geo.city || profile.geo?.city,
      source: ev.geo.source || profile.geo?.source,
    };
  }

  if (ev.ipPrefixHash) {
    profile.ipPrefixHash = ev.ipPrefixHash;
    const list = profile.ipPrefixHashes || [];
    if (!list.includes(ev.ipPrefixHash)) {
      list.unshift(ev.ipPrefixHash);
      if (list.length > MAX_IP_HASHES) list.length = MAX_IP_HASHES;
      profile.ipPrefixHashes = list;
    }
  }

  const sig = computeDeviceSignature(profile.deviceInfo, ev.telemetry ?? {
    screen: profile.screen,
    timezone: profile.timezone,
    language: profile.language,
    hardwareConcurrency: profile.hardwareConcurrency,
    deviceMemory: profile.deviceMemory,
    touchPoints: profile.touchPoints,
  });
  if (sig) profile.deviceSignature = sig;

  if (ev.storageLayers?.length) {
    const layers = new Set(profile.storageLayersSeen || []);
    for (const l of ev.storageLayers) {
      const c = cleanStr(l, 20);
      if (c) layers.add(c);
    }
    profile.storageLayersSeen = [...layers].slice(0, 6);
  }

  profile.identityConfidence = computeIdentityConfidence(profile);
}

/**
 * Resolves a guest profile across cache clears by checking:
 * 1) HttpOnly server cookie guestId
 * 2) Client-sent guestId (localStorage / IndexedDB)
 * 3) Stable device signature + matching IP prefix hash (high-confidence recovery)
 * 4) Unique recent device signature match on the same platform (within 30 days)
 */
export function resolveOrRecoverGuestProfile(
  doc: BehaviorAnalyticsDoc,
  input: {
    guestId?: string | null;
    cookieGuestId?: string | null;
    platform: BehaviorPlatform;
    deviceSignature?: string;
    ipPrefixHash?: string;
    createIfMissing?: boolean;
  },
): { profile: BehaviorProfile | null; recovered: boolean; canonicalId: string | null } {
  const clientId = sanitizeGuestId(input.guestId);
  const cookieId = sanitizeGuestId(input.cookieGuestId);

  // 1) If server cookie points to a known profile, prefer it (strongest anti-wipe anchor).
  if (cookieId && doc.guests[cookieId]) {
    const profile = doc.guests[cookieId];
    let recovered = false;
    if (clientId && clientId !== cookieId) {
      recovered = true;
      profile.recoveryCount = (profile.recoveryCount || 0) + 1;
      profile.lastRecoveredAt = now();
      const prev = profile.recoveredFromIds || [];
      if (!prev.includes(clientId)) {
        prev.unshift(clientId);
        if (prev.length > MAX_RECOVERED_IDS) prev.length = MAX_RECOVERED_IDS;
        profile.recoveredFromIds = prev;
      }
    }
    return { profile, recovered, canonicalId: profile.id };
  }

  // 2) Client-supplied guestId exists in store.
  if (clientId && doc.guests[clientId]) {
    return { profile: doc.guests[clientId], recovered: false, canonicalId: clientId };
  }

  // 3) Cross-wipe recovery using deviceSignature + ipPrefixHash (or unique strong signature).
  if (input.deviceSignature) {
    const thirtyDaysAgo = now() - 30 * 24 * 60 * 60 * 1000;
    const candidates = Object.values(doc.guests).filter(
      (g) => g.deviceSignature === input.deviceSignature && (g.lastSeenAt || 0) >= thirtyDaysAgo,
    );
    if (candidates.length > 0) {
      let best: BehaviorProfile | null = null;
      if (input.ipPrefixHash) {
        const ipMatches = candidates
          .filter((g) => g.ipPrefixHash === input.ipPrefixHash || g.ipPrefixHashes?.includes(input.ipPrefixHash!))
          .sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0));
        if (ipMatches.length > 0) best = ipMatches[0];
      }
      // If no IP match, only recover when there is a single unambiguous same-platform match
      if (!best && candidates.length === 1 && candidates[0].platform === input.platform) {
        best = candidates[0];
      }
      if (best) {
        best.recoveryCount = (best.recoveryCount || 0) + 1;
        best.lastRecoveredAt = now();
        if (clientId && clientId !== best.id) {
          const prev = best.recoveredFromIds || [];
          if (!prev.includes(clientId)) {
            prev.unshift(clientId);
            if (prev.length > MAX_RECOVERED_IDS) prev.length = MAX_RECOVERED_IDS;
            best.recoveredFromIds = prev;
          }
        }
        return { profile: best, recovered: true, canonicalId: best.id };
      }
    }
  }

  if (input.createIfMissing === false) {
    return { profile: null, recovered: false, canonicalId: cookieId || clientId || null };
  }

  const newId = cookieId || clientId;
  if (!newId) return { profile: null, recovered: false, canonicalId: null };

  const created = createEmptyProfile(newId, true, input.platform);
  doc.guests[newId] = created;
  return { profile: created, recovered: false, canonicalId: newId };
}

function applyEventToProfile(profile: BehaviorProfile, ev: BehaviorEventInput): void {
  const t = now();
  if (t - (profile.lastSessionAt || 0) > SESSION_GAP_MS) {
    profile.sessionCount = (profile.sessionCount || 0) + 1;
  }
  profile.lastSessionAt = t;
  profile.lastSeenAt = t;

  applyMetadataToProfile(profile, ev);

  const listenSec = Math.max(0, Math.min(7200, Math.round(Number(ev.listenSec) || 0)));
  const artist = cleanStr(ev.artist, 100);
  const title = cleanStr(ev.title, 140);
  const trackPath = cleanStr(ev.trackPath, 260);
  const genres = Array.isArray(ev.genres) ? ev.genres.map((g) => cleanStr(g, 60)).filter(Boolean) : [];

  if (ev.eventType === 'play' || ev.eventType === 'complete') {
    if (ev.eventType === 'play') profile.totalPlays += 1;
    if (listenSec > 0) profile.totalListenSec += listenSec;
    const weight = ev.eventType === 'complete' ? 2.5 : 1.5;
    if (artist) bumpMapScore(profile.artists, artist, weight);
    for (const g of genres) bumpMapScore(profile.genres, g, weight);
    if (trackPath || title) {
      const key = trackPath || `${artist}::${title}`;
      const existing = profile.tracks[key];
      profile.tracks[key] = {
        path: trackPath || key,
        title: title || existing?.title || key,
        artist: artist || existing?.artist || '',
        plays: (existing?.plays || 0) + (ev.eventType === 'play' ? 1 : 0),
        listenSec: (existing?.listenSec || 0) + listenSec,
        lastAt: t,
      };
      const tKeys = Object.keys(profile.tracks);
      if (tKeys.length > MAX_TRACKS_PER_PROFILE) {
        tKeys
          .sort((a, b) => (profile.tracks[a]?.lastAt || 0) - (profile.tracks[b]?.lastAt || 0))
          .slice(0, tKeys.length - MAX_TRACKS_PER_PROFILE)
          .forEach((k) => delete profile.tracks[k]);
      }
    }
  } else if (ev.eventType === 'progress') {
    if (listenSec > 0) {
      profile.totalListenSec += listenSec;
      const weight = Math.min(2, listenSec / 60);
      if (artist) bumpMapScore(profile.artists, artist, weight);
      for (const g of genres) bumpMapScore(profile.genres, g, weight);
      if (trackPath && profile.tracks[trackPath]) {
        profile.tracks[trackPath].listenSec += listenSec;
        profile.tracks[trackPath].lastAt = t;
      }
    }
  } else if (ev.eventType === 'like') {
    profile.totalLikes += 1;
    if (artist) bumpMapScore(profile.artists, artist, 3);
    for (const g of genres) bumpMapScore(profile.genres, g, 3);
  } else if (ev.eventType === 'follow') {
    profile.totalFollows += 1;
    if (artist) bumpMapScore(profile.artists, artist, 4);
  } else if (ev.eventType === 'playlist') {
    const pid = cleanStr(ev.playlistId, 100);
    const pname = cleanStr(ev.playlistName, 140) || pid;
    if (pid) {
      const existing = profile.playlists[pid];
      profile.playlists[pid] = {
        id: pid,
        name: pname,
        plays: (existing?.plays || 0) + 1,
        lastAt: t,
      };
      const pKeys = Object.keys(profile.playlists);
      if (pKeys.length > MAX_PLAYLISTS_PER_PROFILE) {
        pKeys
          .sort((a, b) => (profile.playlists[a]?.lastAt || 0) - (profile.playlists[b]?.lastAt || 0))
          .slice(0, pKeys.length - MAX_PLAYLISTS_PER_PROFILE)
          .forEach((k) => delete profile.playlists[k]);
      }
    }
  } else if (ev.eventType === 'search') {
    const q = cleanStr(ev.query, 100);
    if (q.length >= 2) {
      const low = q.toLowerCase();
      const idx = profile.searches.findIndex((s) => s.query.toLowerCase() === low);
      if (idx >= 0) {
        profile.searches[idx].count += 1;
        profile.searches[idx].lastAt = t;
      } else {
        profile.searches.unshift({ query: q, count: 1, lastAt: t });
      }
      profile.searches.sort((a, b) => b.lastAt - a.lastAt);
      if (profile.searches.length > MAX_SEARCHES_PER_PROFILE) {
        profile.searches.length = MAX_SEARCHES_PER_PROFILE;
      }
    }
  }
}

export async function recordBehaviorEvent(
  store: MontiboxDataStore,
  ev: BehaviorEventInput,
): Promise<{ guestId: string | null; recovered: boolean }> {
  const doc = await loadBehaviorDoc(store);
  const username = ev.username ? cleanStr(ev.username, 80) : '';
  const guestId = sanitizeGuestId(ev.guestId);
  const cookieGuestId = sanitizeGuestId(ev.cookieGuestId);
  const platform = normalizePlatform(ev.platform);
  const parsedUa = ev.userAgent ? parseUserAgentRich(ev.userAgent, ev.telemetry) : undefined;
  const deviceSignature = computeDeviceSignature(parsedUa, ev.telemetry);

  if (username) {
    if (!doc.users[username]) {
      doc.users[username] = createEmptyProfile(username, false, platform);
    }
    applyEventToProfile(doc.users[username], { ...ev, platform });
    const resolvedGuest = resolveOrRecoverGuestProfile(doc, {
      guestId,
      cookieGuestId,
      platform,
      deviceSignature,
      ipPrefixHash: ev.ipPrefixHash,
      createIfMissing: false,
    });
    if (resolvedGuest.profile) {
      resolvedGuest.profile.linkedUsername = username;
      resolvedGuest.profile.lastSeenAt = now();
      applyMetadataToProfile(resolvedGuest.profile, { ...ev, platform });
    }
    scheduleSave(store);
    return { guestId: resolvedGuest.canonicalId, recovered: resolvedGuest.recovered };
  }

  const resolved = resolveOrRecoverGuestProfile(doc, {
    guestId,
    cookieGuestId,
    platform,
    deviceSignature,
    ipPrefixHash: ev.ipPrefixHash,
    createIfMissing: true,
  });
  if (resolved.profile) {
    applyEventToProfile(resolved.profile, { ...ev, platform });
    scheduleSave(store);
    return { guestId: resolved.canonicalId, recovered: resolved.recovered };
  }
  return { guestId: null, recovered: false };
}

function buildReadableDeviceLabel(p: BehaviorProfile): string {
  const d = p.deviceInfo;
  if (!d) return p.userAgentSample ? p.userAgentSample.slice(0, 40) : 'دستگاه نامشخص';
  const model = d.deviceModel && d.deviceModel !== 'نامشخص' ? d.deviceModel : d.deviceFamily;
  const os = d.osName && d.osName !== 'نامشخص' ? `${d.osName}${d.osVersion ? ` ${d.osVersion}` : ''}` : '';
  return [model, os].filter(Boolean).join(' • ') || 'دستگاه نامشخص';
}

function buildReadableLocationLabel(p: BehaviorProfile): string {
  const parts = [p.geo?.city, p.geo?.region, p.geo?.country].filter(Boolean);
  if (parts.length) return parts.join('، ');
  if (p.timezone) return p.timezone;
  return 'نامشخص';
}

function computeCompletenessScore(p: BehaviorProfile): number {
  let filled = 0;
  const total = 10;
  if (p.deviceInfo?.deviceModel && p.deviceInfo.deviceModel !== 'نامشخص') filled++;
  if (p.deviceInfo?.osName && p.deviceInfo.osName !== 'نامشخص') filled++;
  if (p.deviceInfo?.browserName && p.deviceInfo.browserName !== 'نامشخص') filled++;
  if (p.screen?.width) filled++;
  if (p.timezone) filled++;
  if (p.language) filled++;
  if (p.network?.effectiveType || p.geo?.country) filled++;
  if (p.deviceSignature) filled++;
  if ((p.totalPlays || 0) > 0 || (p.totalListenSec || 0) > 0) filled++;
  if (Object.keys(p.genres || {}).length > 0 || (p.searches || []).length > 0) filled++;
  return Math.round((filled / total) * 100);
}

export function buildBehaviorSummary(profile: BehaviorProfile) {
  const topGenres = Object.entries(profile.genres || {})
    .map(([name, score]) => ({ name, score: Math.round(score * 10) / 10 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);

  const topArtists = Object.entries(profile.artists || {})
    .map(([name, score]) => ({ name, score: Math.round(score * 10) / 10 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);

  const topPlaylists = Object.values(profile.playlists || {})
    .sort((a, b) => b.plays - a.plays || b.lastAt - a.lastAt)
    .slice(0, 10);

  const topTracks = Object.values(profile.tracks || {})
    .sort((a, b) => b.plays - a.plays || b.listenSec - a.listenSec)
    .slice(0, 12);

  const recentSearches = [...(profile.searches || [])]
    .sort((a, b) => b.lastAt - a.lastAt)
    .slice(0, 15);

  const segments: string[] = [];
  if (profile.totalListenSec >= 3600) segments.push('شنونده وفادار');
  else if (profile.totalPlays >= 5) segments.push('شنونده فعال');
  else segments.push('تازه‌وارد / کشف');
  if (topGenres[0]) segments.push(`علاقه‌مند به ${topGenres[0].name}`);
  if (topArtists[0]) segments.push(`هوادار ${topArtists[0].name}`);
  if (profile.isGuest) {
    segments.push(profile.linkedUsername ? 'مهمان تبدیل‌شده' : 'مهمان ناشناس');
    if ((profile.recoveryCount || 0) > 0) segments.push('بازیابی‌شده پس از پاکسازی کش');
  }
  if (profile.platform === 'eitaa' || profile.platformsSeen.includes('eitaa')) segments.push('مخاطب ایتا');
  if (profile.platform === 'pwa' || profile.pwaInstalled) segments.push('نصب‌شده (PWA)');
  if (profile.platform === 'android' || profile.platform === 'ios') segments.push('کاربر اپلیکیشن');

  return {
    id: profile.id,
    isGuest: profile.isGuest,
    linkedUsername: profile.linkedUsername,
    platform: profile.platform,
    platformsSeen: profile.platformsSeen || [],
    firstSeenAt: profile.firstSeenAt,
    lastSeenAt: profile.lastSeenAt,
    sessionCount: profile.sessionCount || 1,
    totalPlays: profile.totalPlays || 0,
    totalListenSec: profile.totalListenSec || 0,
    totalLikes: profile.totalLikes || 0,
    totalFollows: profile.totalFollows || 0,
    topGenres,
    topArtists,
    topPlaylists,
    topTracks,
    recentSearches,
    segments,
    userAgentSample: profile.userAgentSample || null,
    deviceInfo: profile.deviceInfo || null,
    deviceLabel: buildReadableDeviceLabel(profile),
    screen: profile.screen || null,
    timezone: profile.timezone || null,
    language: profile.language || null,
    languages: profile.languages || [],
    network: profile.network || null,
    geo: profile.geo || null,
    locationLabel: buildReadableLocationLabel(profile),
    referrer: profile.referrer || null,
    entryPath: profile.entryPath || null,
    pwaInstalled: Boolean(profile.pwaInstalled),
    hardwareConcurrency: profile.hardwareConcurrency || null,
    deviceMemory: profile.deviceMemory || null,
    touchPoints: profile.touchPoints ?? null,
    colorScheme: profile.colorScheme || null,
    deviceSignatureShort: profile.deviceSignature ? profile.deviceSignature.slice(0, 10) : null,
    recoveryCount: profile.recoveryCount || 0,
    lastRecoveredAt: profile.lastRecoveredAt || null,
    recoveredFromCount: profile.recoveredFromIds?.length || 0,
    storageLayersSeen: profile.storageLayersSeen || [],
    identityConfidence: profile.identityConfidence || computeIdentityConfidence(profile),
    completenessScore: computeCompletenessScore(profile),
  };
}

export function computePersonalizedRecommendations(
  profile: BehaviorProfile | null,
  musicIndex: Array<Record<string, unknown>>,
  limit = 16,
) {
  const genreWeights = profile?.genres || {};
  const artistWeights = profile?.artists || {};
  const searchTerms = (profile?.searches || []).slice(0, 6).map((s) => s.query.toLowerCase());
  const alreadyHeard = new Set(Object.keys(profile?.tracks || {}));

  const scored: Array<{
    path: string;
    title: string;
    artist: string;
    album: string;
    genres: string[];
    score: number;
    reason: string;
    hasCover: boolean;
  }> = [];

  for (const t of musicIndex) {
    const p = String(t.path || '').trim();
    if (!p) continue;
    const title = String(t.title || t.name || '').trim();
    const artist = String(t.artist || '').trim();
    const album = String(t.album || '').trim();
    const genres = Array.isArray(t.genres) ? (t.genres as unknown[]).map((g) => String(g).trim()).filter(Boolean) : [];
    const plays = Number(t.playCount || 0);

    let score = Math.log10(Math.max(1, plays + 1)) * 2;
    let reason = 'محبوب در خیمه';

    if (artist && artistWeights[artist]) {
      score += artistWeights[artist] * 3;
      reason = `بر اساس علاقه به ${artist}`;
    }
    let bestGenre = '';
    let bestGenreScore = 0;
    for (const g of genres) {
      const w = genreWeights[g] || 0;
      if (w > bestGenreScore) {
        bestGenreScore = w;
        bestGenre = g;
      }
      score += w * 2;
    }
    if (bestGenre && score < 50 && (!artist || !artistWeights[artist])) {
      reason = `بر اساس سبک محبوب: ${bestGenre}`;
    }
    const hay = `${title} ${artist} ${album}`.toLowerCase();
    for (const term of searchTerms) {
      if (term.length >= 2 && hay.includes(term)) {
        score += 4;
        reason = `مرتبط با جستجوی «${term}»`;
        break;
      }
    }
    // Gently boost fresh tracks the user hasn't overplayed yet
    if (!alreadyHeard.has(p) && profile && profile.totalPlays > 2) {
      score += 1.5;
    }

    scored.push({
      path: p,
      title: title || p,
      artist,
      album,
      genres,
      score: Math.round(score * 10) / 10,
      reason,
      hasCover: Boolean(t.hasCover),
    });
  }

  scored.sort((a, b) => b.score - a.score);
  const topTracks = scored.slice(0, limit);

  const recommendedArtists = [...new Set(topTracks.map((t) => t.artist).filter(Boolean))].slice(0, 6);
  const recommendedGenres = [...new Set(topTracks.flatMap((t) => t.genres))].slice(0, 6);

  return {
    tracks: topTracks,
    artists: recommendedArtists,
    genres: recommendedGenres,
    basedOn: profile ? buildBehaviorSummary(profile).segments : ['پیشنهاد عمومی'],
  };
}
