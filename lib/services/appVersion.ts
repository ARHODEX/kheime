import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

export type Platform = 'android' | 'ios';

export type AppVersionDoc = {
  version: 1;
  updatedAt: number;
  /** Clients running below this version on the given platform must force-update. */
  minVersion: Record<Platform, string>;
  /** Newest published version (informational — used for "update available" prompts). */
  latestVersion: Record<Platform, string>;
  /** Store / download link the client opens when an update is required. */
  updateUrl: Record<Platform, string>;
  /** Optional message shown in the force-update dialog (mobile renders it). */
  message: string;
};

export type PublicAppVersion = {
  minVersion: Record<Platform, string>;
  latestVersion: Record<Platform, string>;
  updateUrl: Record<Platform, string>;
  message: string;
  /** Present only when the client passes ?platform=&version= — convenience for the app. */
  platform?: Platform;
  clientVersion?: string;
  /** true when clientVersion < minVersion[platform] (force update). */
  updateRequired?: boolean;
  /** true when clientVersion < latestVersion[platform] (soft update available). */
  updateAvailable?: boolean;
};

const DOC_ID = 'app_version';

const emptyPlatformMap = (): Record<Platform, string> => ({ android: '', ios: '' });

const emptyDoc = (): AppVersionDoc => ({
  version: 1,
  updatedAt: 0,
  minVersion: emptyPlatformMap(),
  latestVersion: emptyPlatformMap(),
  updateUrl: emptyPlatformMap(),
  message: '',
});

/** Sanitize a version string to digits and dots, e.g. "v1.2.3-beta" → "1.2.3". */
export function cleanVersion(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/^v/i, '')
    .replace(/[^0-9.].*$/, '') // drop pre-release/build suffixes
    .replace(/\.+/g, '.')
    .replace(/^\.|\.$/g, '')
    .slice(0, 32);
}

/**
 * Compare two dotted numeric versions. Returns -1 if a<b, 0 if equal, 1 if a>b.
 * Missing segments are treated as 0 ("1.2" === "1.2.0").
 */
export function compareVersions(a: string, b: string): number {
  const pa = cleanVersion(a).split('.').map((n) => Number(n) || 0);
  const pb = cleanVersion(b).split('.').map((n) => Number(n) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

function normalizeUrl(raw: unknown): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.toString();
  } catch {
    return '';
  }
}

function normalizePlatformMap(raw: unknown, mapper: (v: unknown) => string): Record<Platform, string> {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return { android: mapper(obj.android), ios: mapper(obj.ios) };
}

export async function loadAppVersion(store: MontiboxDataStore): Promise<AppVersionDoc> {
  const raw = await store.loadAppDocument<AppVersionDoc | null>(DOC_ID);
  if (!raw || raw.version !== 1) return emptyDoc();
  return {
    version: 1,
    updatedAt: Number(raw.updatedAt) || 0,
    minVersion: normalizePlatformMap(raw.minVersion, cleanVersion),
    latestVersion: normalizePlatformMap(raw.latestVersion, cleanVersion),
    updateUrl: normalizePlatformMap(raw.updateUrl, normalizeUrl),
    message: String(raw.message || '').trim().slice(0, 500),
  };
}

export async function saveAppVersion(store: MontiboxDataStore, body: Record<string, unknown>): Promise<AppVersionDoc> {
  const prev = await loadAppVersion(store);
  const next: AppVersionDoc = {
    version: 1,
    updatedAt: Date.now(),
    minVersion: normalizePlatformMap(body.minVersion ?? prev.minVersion, cleanVersion),
    latestVersion: normalizePlatformMap(body.latestVersion ?? prev.latestVersion, cleanVersion),
    updateUrl: normalizePlatformMap(body.updateUrl ?? prev.updateUrl, normalizeUrl),
    message: String(body.message ?? prev.message ?? '').trim().slice(0, 500),
  };
  await store.saveAppDocument(DOC_ID, next);
  return next;
}

/** Build the public payload, optionally evaluating force/soft update for a given client. */
export function publicAppVersionPayload(
  doc: AppVersionDoc,
  client?: { platform?: string; version?: string },
): PublicAppVersion {
  const payload: PublicAppVersion = {
    minVersion: doc.minVersion,
    latestVersion: doc.latestVersion,
    updateUrl: doc.updateUrl,
    message: doc.message,
  };
  const platform = client?.platform === 'ios' ? 'ios' : client?.platform === 'android' ? 'android' : undefined;
  const clientVersion = client?.version ? cleanVersion(client.version) : '';
  if (platform && clientVersion) {
    const min = doc.minVersion[platform];
    const latest = doc.latestVersion[platform];
    payload.platform = platform;
    payload.clientVersion = clientVersion;
    payload.updateRequired = !!min && compareVersions(clientVersion, min) < 0;
    payload.updateAvailable = !!latest && compareVersions(clientVersion, latest) < 0;
  }
  return payload;
}
