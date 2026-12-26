import fs from 'fs';
import path from 'path';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

export const APP_DEEP_LINKS_DOC_ID = 'app_deep_links';

export const DEFAULT_ANDROID_PACKAGE = 'com.khime.app';
export const DEFAULT_IOS_TEAM_ID = '7YM2XL68J7';
export const DEFAULT_IOS_BUNDLE_ID = 'com.khime.app';
export const DEFAULT_DEEP_LINK_PATHS = [
  '/s/*',
  '/track/*',
  '/playlist/*',
  '/album/*',
  '/artist/*',
] as const;

export type AppDeepLinksConfig = {
  version: 1;
  androidPackageName: string;
  androidSha256Fingerprints: string[];
  iosTeamId: string;
  iosBundleId: string;
  iosExtraAppIds: string[];
  linkPaths: string[];
  canonicalShareOrigin: string;
  updatedAt: number;
  updatedBy?: string;
};

const PACKAGE_RE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/;
const BUNDLE_RE = /^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/;
const TEAM_ID_RE = /^[A-Z0-9]{10}$/;
const APP_ID_RE = /^[A-Z0-9]{10}\.[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/;
const SHA256_COLON_RE = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;
const SHA256_RAW_RE = /^[0-9A-F]{64}$/;
const PATH_PATTERN_RE = /^\/[a-zA-Z0-9_/*-]*$/;

export function formatSha256Hex(raw: string): string | null {
  const cleaned = String(raw || '').trim().toUpperCase();
  if (!cleaned) return null;
  if (SHA256_COLON_RE.test(cleaned)) return cleaned;
  const stripped = cleaned.replace(/[:\s-]/g, '');
  if (SHA256_RAW_RE.test(stripped)) {
    const pairs: string[] = [];
    for (let i = 0; i < 64; i += 2) {
      pairs.push(stripped.slice(i, i + 2));
    }
    return pairs.join(':');
  }
  return null;
}

export function parseFingerprintsInput(raw: unknown): {
  valid: string[];
  invalid: string[];
} {
  const items = Array.isArray(raw)
    ? raw.map((x) => String(x || ''))
    : String(raw || '')
        .split(/[\r\n,;]+/)
        .map((x) => x.trim());

  const valid: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    // Strip comment lines if someone pastes from template
    if (trimmed.startsWith('#') || trimmed.startsWith('//')) continue;
    const formatted = formatSha256Hex(trimmed);
    if (!formatted) {
      invalid.push(trimmed);
      continue;
    }
    if (!seen.has(formatted)) {
      seen.add(formatted);
      valid.push(formatted);
    }
  }
  return { valid: valid.slice(0, 16), invalid };
}

export function parseLinkPathsInput(raw: unknown): {
  valid: string[];
  invalid: string[];
} {
  const items = Array.isArray(raw)
    ? raw.map((x) => String(x || ''))
    : String(raw || '')
        .split(/[\r\n,]+/)
        .map((x) => x.trim());

  const valid: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (!PATH_PATTERN_RE.test(trimmed) || trimmed.length > 120) {
      invalid.push(trimmed);
      continue;
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      valid.push(trimmed);
    }
  }
  return { valid: valid.slice(0, 24), invalid };
}

export function parseExtraAppIdsInput(raw: unknown): {
  valid: string[];
  invalid: string[];
} {
  const items = Array.isArray(raw)
    ? raw.map((x) => String(x || ''))
    : String(raw || '')
        .split(/[\r\n,;]+/)
        .map((x) => x.trim());

  const valid: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const dotIdx = trimmed.indexOf('.');
    const normalized =
      dotIdx > 0
        ? `${trimmed.slice(0, dotIdx).toUpperCase()}.${trimmed.slice(dotIdx + 1)}`
        : trimmed;
    if (!APP_ID_RE.test(normalized)) {
      invalid.push(trimmed);
      continue;
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      valid.push(normalized);
    }
  }
  return { valid: valid.slice(0, 12), invalid };
}

function getEnvDefaultConfig(): AppDeepLinksConfig {
  const envPkg = String(process.env.ANDROID_APP_PACKAGE || '').trim();
  const androidPackageName =
    envPkg && PACKAGE_RE.test(envPkg) ? envPkg : DEFAULT_ANDROID_PACKAGE;

  const { valid: androidSha256Fingerprints } = parseFingerprintsInput(
    process.env.ANDROID_SHA256_CERT_FINGERPRINTS || '',
  );

  const rawTeam = String(process.env.IOS_TEAM_ID || '').trim().toUpperCase();
  const envBundleRaw = String(process.env.IOS_APP_BUNDLE_ID || '').trim();

  // Support IOS_APP_BUNDLE_ID passed either as "com.khime.app" or "7YM2XL68J7.com.khime.app"
  let iosTeamId = TEAM_ID_RE.test(rawTeam) ? rawTeam : DEFAULT_IOS_TEAM_ID;
  let iosBundleId = DEFAULT_IOS_BUNDLE_ID;
  if (envBundleRaw) {
    if (APP_ID_RE.test(envBundleRaw)) {
      const dot = envBundleRaw.indexOf('.');
      if (!rawTeam) iosTeamId = envBundleRaw.slice(0, dot).toUpperCase();
      iosBundleId = envBundleRaw.slice(dot + 1);
    } else if (BUNDLE_RE.test(envBundleRaw)) {
      iosBundleId = envBundleRaw;
    }
  }

  const envPaths = parseLinkPathsInput(process.env.APP_DEEP_LINK_PATHS || '').valid;
  const linkPaths = envPaths.length > 0 ? envPaths : [...DEFAULT_DEEP_LINK_PATHS];

  const rawCanonical = String(process.env.CANONICAL_SHARE_ORIGIN || '').trim().replace(/\/+$/, '');
  const canonicalShareOrigin =
    rawCanonical && /^https?:\/\/[a-zA-Z0-9.-]+(:\d+)?$/i.test(rawCanonical)
      ? rawCanonical
      : '';

  return {
    version: 1,
    androidPackageName,
    androidSha256Fingerprints,
    iosTeamId,
    iosBundleId,
    iosExtraAppIds: [],
    linkPaths,
    canonicalShareOrigin,
    updatedAt: 0,
  };
}

export function normalizeConfigWithDefaults(
  raw: Partial<AppDeepLinksConfig> | null | undefined,
): AppDeepLinksConfig {
  const defaults = getEnvDefaultConfig();
  if (!raw || typeof raw !== 'object') return defaults;

  const pkg = String(raw.androidPackageName || '').trim();
  const androidPackageName = pkg && PACKAGE_RE.test(pkg) ? pkg : defaults.androidPackageName;

  const fpParsed = parseFingerprintsInput(raw.androidSha256Fingerprints);
  const androidSha256Fingerprints = Array.isArray(raw.androidSha256Fingerprints)
    ? fpParsed.valid
    : defaults.androidSha256Fingerprints;

  const rawTeam = String(raw.iosTeamId ?? defaults.iosTeamId).trim().toUpperCase();
  const iosTeamId = TEAM_ID_RE.test(rawTeam) ? rawTeam : defaults.iosTeamId;

  const rawBundle = String(raw.iosBundleId ?? defaults.iosBundleId).trim();
  const iosBundleId = BUNDLE_RE.test(rawBundle) ? rawBundle : defaults.iosBundleId;

  const extraParsed = parseExtraAppIdsInput(raw.iosExtraAppIds);
  const pathsParsed = parseLinkPathsInput(raw.linkPaths);
  const linkPaths =
    pathsParsed.valid.length > 0 ? pathsParsed.valid : [...DEFAULT_DEEP_LINK_PATHS];

  const rawCanonical = String(raw.canonicalShareOrigin ?? defaults.canonicalShareOrigin)
    .trim()
    .replace(/\/+$/, '');
  const canonicalShareOrigin =
    rawCanonical && /^https?:\/\/[a-zA-Z0-9.-]+(:\d+)?$/i.test(rawCanonical)
      ? rawCanonical
      : '';

  return {
    version: 1,
    androidPackageName,
    androidSha256Fingerprints,
    iosTeamId,
    iosBundleId,
    iosExtraAppIds: extraParsed.valid,
    linkPaths,
    canonicalShareOrigin,
    updatedAt: Number(raw.updatedAt || 0),
    ...(raw.updatedBy ? { updatedBy: String(raw.updatedBy) } : {}),
  };
}

export function buildAssetLinksPayload(cfg: AppDeepLinksConfig) {
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: cfg.androidPackageName || DEFAULT_ANDROID_PACKAGE,
        sha256_cert_fingerprints: cfg.androidSha256Fingerprints || [],
      },
    },
  ];
}

export function buildAasaPayload(cfg: AppDeepLinksConfig) {
  const appIds: string[] = [];
  const seen = new Set<string>();
  const primary =
    cfg.iosTeamId && cfg.iosBundleId
      ? `${cfg.iosTeamId}.${cfg.iosBundleId}`
      : cfg.iosBundleId || '';
  if (primary) {
    seen.add(primary);
    appIds.push(primary);
  }
  for (const extra of cfg.iosExtraAppIds || []) {
    if (extra && !seen.has(extra)) {
      seen.add(extra);
      appIds.push(extra);
    }
  }
  const components = (cfg.linkPaths.length ? cfg.linkPaths : [...DEFAULT_DEEP_LINK_PATHS]).map(
    (p) => ({ '/': p }),
  );
  return {
    applinks: {
      apps: [],
      details: appIds.length
        ? [
            {
              appIDs: appIds,
              components,
            },
          ]
        : [],
    },
  };
}

let cachedConfig: AppDeepLinksConfig = getEnvDefaultConfig();
let cachedAssetLinksJson = JSON.stringify(buildAssetLinksPayload(cachedConfig), null, 2);
let cachedAasaJson = JSON.stringify(buildAasaPayload(cachedConfig), null, 2);
let cachedRootDir = process.cwd();

function refreshSerializedCache(cfg: AppDeepLinksConfig) {
  cachedConfig = cfg;
  cachedAssetLinksJson = JSON.stringify(buildAssetLinksPayload(cfg), null, 2);
  cachedAasaJson = JSON.stringify(buildAasaPayload(cfg), null, 2);
}

export function syncWellKnownStaticFiles(rootDir = cachedRootDir): void {
  const dirs = [path.join(rootDir, 'public', '.well-known')];
  const distDir = path.join(rootDir, 'dist');
  if (fs.existsSync(distDir)) {
    dirs.push(path.join(distDir, '.well-known'));
  }
  for (const dir of dirs) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'assetlinks.json'), `${cachedAssetLinksJson}\n`, 'utf-8');
      fs.writeFileSync(
        path.join(dir, 'apple-app-site-association'),
        `${cachedAasaJson}\n`,
        'utf-8',
      );
    } catch (err) {
      console.warn('[AppDeepLinks] static .well-known sync skipped:', dir, err);
    }
  }
}

export async function initAppDeepLinksCache(
  store: MontiboxDataStore,
  rootDir = process.cwd(),
): Promise<AppDeepLinksConfig> {
  cachedRootDir = rootDir;
  const saved = await store
    .loadAppDocument<Partial<AppDeepLinksConfig> | null>(APP_DEEP_LINKS_DOC_ID)
    .catch(() => null);
  const cfg = normalizeConfigWithDefaults(saved);
  refreshSerializedCache(cfg);
  syncWellKnownStaticFiles(rootDir);
  return cfg;
}

export function getCachedDeepLinksConfig(): AppDeepLinksConfig {
  return cachedConfig;
}

export function getCachedAssetLinksJson(): string {
  return cachedAssetLinksJson;
}

export function getCachedAasaJson(): string {
  return cachedAasaJson;
}

export async function loadAppDeepLinksConfig(
  store: MontiboxDataStore,
): Promise<AppDeepLinksConfig> {
  const saved = await store
    .loadAppDocument<Partial<AppDeepLinksConfig> | null>(APP_DEEP_LINKS_DOC_ID)
    .catch(() => null);
  const cfg = normalizeConfigWithDefaults(saved);
  refreshSerializedCache(cfg);
  return cfg;
}

export class DeepLinksValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeepLinksValidationError';
  }
}

export async function saveAppDeepLinksConfig(
  store: MontiboxDataStore,
  patch: Record<string, unknown>,
  actor?: string,
  rootDir = cachedRootDir,
): Promise<AppDeepLinksConfig> {
  const current = await loadAppDeepLinksConfig(store);

  let androidPackageName = current.androidPackageName;
  if (patch.androidPackageName !== undefined) {
    const pkg = String(patch.androidPackageName || '').trim();
    if (!PACKAGE_RE.test(pkg)) {
      throw new DeepLinksValidationError(
        'نام پکیج اندروید معتبر نیست (نمونه: com.khime.app).',
      );
    }
    androidPackageName = pkg;
  }

  let androidSha256Fingerprints = current.androidSha256Fingerprints;
  if (patch.androidSha256Fingerprints !== undefined) {
    const parsed = parseFingerprintsInput(patch.androidSha256Fingerprints);
    if (parsed.invalid.length > 0) {
      throw new DeepLinksValidationError(
        `فرمت اثر انگشت SHA-256 نامعتبر است: ${parsed.invalid[0]} (باید ۶۴ کاراکتر هگز یا ۳۲ جفت با دو‌نقطه باشد).`,
      );
    }
    androidSha256Fingerprints = parsed.valid;
  }

  let iosTeamId = current.iosTeamId;
  if (patch.iosTeamId !== undefined) {
    const team = String(patch.iosTeamId || '').trim().toUpperCase();
    if (!TEAM_ID_RE.test(team)) {
      throw new DeepLinksValidationError(
        'شناسه Apple Team ID باید دقیقاً ۱۰ کاراکتر حروف بزرگ انگلیسی و عدد باشد (نمونه: 7YM2XL68J7).',
      );
    }
    iosTeamId = team;
  }

  let iosBundleId = current.iosBundleId;
  if (patch.iosBundleId !== undefined) {
    const bundle = String(patch.iosBundleId || '').trim();
    if (!BUNDLE_RE.test(bundle)) {
      throw new DeepLinksValidationError(
        'شناسه iOS Bundle ID معتبر نیست (نمونه: com.khime.app).',
      );
    }
    iosBundleId = bundle;
  }

  let iosExtraAppIds = current.iosExtraAppIds;
  if (patch.iosExtraAppIds !== undefined) {
    const parsed = parseExtraAppIdsInput(patch.iosExtraAppIds);
    if (parsed.invalid.length > 0) {
      throw new DeepLinksValidationError(
        `فرمت App ID اضافی iOS نامعتبر است: ${parsed.invalid[0]} (نمونه: TEAMID1234.com.khime.app).`,
      );
    }
    iosExtraAppIds = parsed.valid;
  }

  let linkPaths = current.linkPaths;
  if (patch.linkPaths !== undefined) {
    const parsed = parseLinkPathsInput(patch.linkPaths);
    if (parsed.invalid.length > 0) {
      throw new DeepLinksValidationError(
        `الگوی مسیر نامعتبر است: ${parsed.invalid[0]} (مسیر باید با / شروع شود، نمونه: /s/*).`,
      );
    }
    if (parsed.valid.length === 0) {
      throw new DeepLinksValidationError('حداقل یک مسیر لینک (مانند /s/*) الزامی است.');
    }
    linkPaths = parsed.valid;
  }

  let canonicalShareOrigin = current.canonicalShareOrigin;
  if (patch.canonicalShareOrigin !== undefined) {
    const rawOrigin = String(patch.canonicalShareOrigin || '').trim().replace(/\/+$/, '');
    if (rawOrigin) {
      let parsedUrl: URL | null = null;
      try {
        parsedUrl = new URL(rawOrigin);
      } catch {
        parsedUrl = null;
      }
      if (
        !parsedUrl ||
        (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') ||
        parsedUrl.pathname !== '/' ||
        parsedUrl.search ||
        parsedUrl.hash
      ) {
        throw new DeepLinksValidationError(
          'دامنه اصلی اشتراک باید فقط شامل پروتکل و دامنه باشد (نمونه: https://web.khime.app).',
        );
      }
      canonicalShareOrigin = parsedUrl.origin;
    } else {
      canonicalShareOrigin = '';
    }
  }

  const next: AppDeepLinksConfig = {
    version: 1,
    androidPackageName,
    androidSha256Fingerprints,
    iosTeamId,
    iosBundleId,
    iosExtraAppIds,
    linkPaths,
    canonicalShareOrigin,
    updatedAt: Date.now(),
    ...(actor ? { updatedBy: actor } : {}),
  };

  await store.saveAppDocument(APP_DEEP_LINKS_DOC_ID, next);
  refreshSerializedCache(next);
  syncWellKnownStaticFiles(rootDir);
  return next;
}
