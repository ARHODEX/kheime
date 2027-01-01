import crypto from 'crypto';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { DEFAULT_ANDROID_PACKAGE, getCachedDeepLinksConfig } from './appDeepLinks';

export { DEFAULT_ANDROID_PACKAGE };

export type UniversalShareKind = 'track' | 'playlist' | 'album' | 'artist' | 'namayeh';

export type UniversalSharePlatform = 'web' | 'android' | 'ios' | 'telegram' | 'api';

export type UniversalShareRecord = {
  code: string;
  targetKey: string;
  kind: UniversalShareKind;
  // Track identity (opaque IDs + internal path; share URLs NEVER expose .mp3 or trackPath)
  trackId?: string;
  mediaAssetId?: string;
  trackPath?: string;
  slug?: string;
  // Playlist / album identity
  playlistOwner?: string;
  playlistId?: string;
  playlistScope?: 'public' | 'album' | 'user';
  playlistName?: string;
  albumName?: string;
  // Artist / Namayeh identity
  artistUsername?: string;
  namayehId?: string;
  // Preview metadata
  title?: string;
  subtitle?: string;
  hasCover?: boolean;
  coverUrl?: string;
  curatorId?: string;
  trackCount?: number;
  duration?: number;
  // Audit & analytics
  createdAt: number;
  createdBy?: string;
  sourcePlatform?: UniversalSharePlatform;
  clicks?: number;
  lastAccessedAt?: number;
};

export type UniversalShareLinksBundle = {
  shareUrl: string;
  trackIdUrl?: string;
  canonicalUrl: string;
  appDeepLink: string;
  entityDeepLink: string;
  androidIntentUri: string;
  streamUrl?: string;
  coverUrl?: string;
  ogImageUrl: string;
  storyCardUrl: string;
  storyCardSquareUrl: string;
  storyCardLandscapeUrl: string;
  qrCodeUrl: string;
};

const SHARE_DOC_ID = 'universal_share_links';
const SHARE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_SHARE_RECORDS = 25_000;

export function getAndroidPackageName(): string {
  const pkg = getCachedDeepLinksConfig().androidPackageName;
  return pkg || DEFAULT_ANDROID_PACKAGE;
}

export function getAndroidSha256Fingerprints(): string[] {
  return getCachedDeepLinksConfig().androidSha256Fingerprints || [];
}

export function generateUniversalShareCode(length = 8): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += SHARE_CODE_ALPHABET[crypto.randomInt(0, SHARE_CODE_ALPHABET.length)];
  }
  return out;
}

export function isShareCodeFormat(raw: string): boolean {
  return /^[A-HJ-NP-Z2-9]{6,12}$/i.test(String(raw || '').trim());
}

export function buildCanonicalTargetKey(input: {
  kind: UniversalShareKind;
  trackId?: string;
  trackPath?: string;
  playlistOwner?: string;
  playlistId?: string;
  playlistScope?: string;
  albumName?: string;
  artistUsername?: string;
  namayehId?: string;
}): string {
  switch (input.kind) {
    case 'track':
      return `track:${input.trackId || input.trackPath || ''}`;
    case 'playlist':
      return `playlist:${input.playlistScope || 'public'}:${input.playlistOwner || 'public'}:${input.playlistId || ''}`;
    case 'album':
      return `album:${input.albumName || ''}`;
    case 'artist':
      return `artist:${String(input.artistUsername || '').toLowerCase()}`;
    case 'namayeh':
      return `namayeh:${input.namayehId || ''}`;
  }
}

export type UniversalShareMap = Record<string, UniversalShareRecord>;

// Fast in-memory index so SEO, sitemaps, and SSR can resolve /s/<code> in O(1)
let shareCache: {
  map: UniversalShareMap;
  byTargetKey: Map<string, UniversalShareRecord>;
  byTrackPath: Map<string, UniversalShareRecord>;
  byTrackId: Map<string, UniversalShareRecord>;
  loadedAt: number;
} | null = null;
const SHARE_CACHE_TTL_MS = 60_000;

function indexShareMap(map: UniversalShareMap) {
  const byTargetKey = new Map<string, UniversalShareRecord>();
  const byTrackPath = new Map<string, UniversalShareRecord>();
  const byTrackId = new Map<string, UniversalShareRecord>();
  for (const rec of Object.values(map)) {
    if (!rec?.code) continue;
    if (rec.targetKey) byTargetKey.set(rec.targetKey, rec);
    if (rec.kind === 'track') {
      if (rec.trackPath) byTrackPath.set(rec.trackPath, rec);
      if (rec.trackId) byTrackId.set(rec.trackId, rec);
    }
  }
  shareCache = { map, byTargetKey, byTrackPath, byTrackId, loadedAt: Date.now() };
  return shareCache;
}

export function invalidateUniversalShareCache(): void {
  shareCache = null;
}

export async function loadUniversalShareMap(store: MontiboxDataStore): Promise<UniversalShareMap> {
  const doc = await store.loadAppDocument<UniversalShareMap>(SHARE_DOC_ID).catch(() => null);
  const map = doc && typeof doc === 'object' ? doc : {};
  indexShareMap(map);
  return map;
}

export async function saveUniversalShareMap(
  store: MontiboxDataStore,
  map: UniversalShareMap,
): Promise<void> {
  const keys = Object.keys(map);
  if (keys.length > MAX_SHARE_RECORDS) {
    const sorted = keys.sort(
      (a, b) =>
        Math.max(map[b]?.lastAccessedAt || 0, map[b]?.createdAt || 0) -
        Math.max(map[a]?.lastAccessedAt || 0, map[a]?.createdAt || 0),
    );
    for (const k of sorted.slice(MAX_SHARE_RECORDS)) {
      delete map[k];
    }
  }
  await store.saveAppDocument(SHARE_DOC_ID, map);
  indexShareMap(map);
}

/** Deterministic fallback short code (used only if store write hasn't flushed yet). */
export function deterministicShareCodeForTrack(trackKey: string): string {
  const hash = crypto.createHash('sha256').update(String(trackKey || '')).digest();
  let code = '';
  for (let i = 0; i < 8; i += 1) {
    code += SHARE_CODE_ALPHABET[hash[i] % SHARE_CODE_ALPHABET.length];
  }
  return code;
}

export async function warmUniversalShareCache(store: MontiboxDataStore): Promise<UniversalShareMap> {
  if (shareCache && Date.now() - shareCache.loadedAt < SHARE_CACHE_TTL_MS) {
    return shareCache.map;
  }
  return loadUniversalShareMap(store);
}

/** O(1) lookup for a track's short share code from warm cache (never exposes .mp3/path). */
export function getTrackShareCodeSync(track: { path?: string; trackId?: string }): string | null {
  if (!shareCache) return null;
  const tid = String(track.trackId || '').trim();
  const tp = String(track.path || '').trim();
  const found =
    (tid && shareCache.byTrackId.get(tid)) ||
    (tid && shareCache.byTargetKey.get(`track:${tid}`)) ||
    (tp && shareCache.byTrackPath.get(tp)) ||
    (tp && shareCache.byTargetKey.get(`track:${tp}`));
  return found?.code || null;
}

export function getShareRecordByCodeSync(code: string): UniversalShareRecord | null {
  if (!shareCache) return null;
  const clean = String(code || '').trim().toUpperCase();
  return shareCache.map[clean] || shareCache.map[String(code || '').trim()] || null;
}

/** Ensures a persistent `/s/<code>` share record exists for the given track and returns its code. */
export async function ensureTrackShareCode(
  store: MontiboxDataStore,
  track: {
    path?: string;
    trackId?: string;
    mediaAssetId?: string;
    slug?: string;
    title?: string;
    name?: string;
    artist?: string;
    hasCover?: boolean;
    duration?: number;
  },
  existingMap?: UniversalShareMap,
): Promise<string> {
  const map = existingMap || (await warmUniversalShareCache(store));
  const tid = String(track.trackId || '').trim();
  const tp = String(track.path || '').trim();
  const keyPrimary = buildCanonicalTargetKey({ kind: 'track', trackId: tid || undefined, trackPath: tp || undefined });
  const keyByPath = tp ? buildCanonicalTargetKey({ kind: 'track', trackPath: tp }) : '';

  const hit =
    (tid && shareCache?.byTrackId.get(tid)) ||
    (tp && shareCache?.byTrackPath.get(tp)) ||
    findShareByTargetKey(map, keyPrimary) ||
    (keyByPath ? findShareByTargetKey(map, keyByPath) : null);

  if (hit?.code) return hit.code;

  let code = deterministicShareCodeForTrack(tid || tp);
  while (map[code] && map[code].targetKey !== keyPrimary) {
    code = generateUniversalShareCode(8);
  }
  const title = String(track.title || track.name || '').replace(/\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i, '').trim();
  map[code] = {
    code,
    targetKey: keyPrimary,
    kind: 'track',
    ...(tid ? { trackId: tid } : {}),
    ...(track.mediaAssetId ? { mediaAssetId: String(track.mediaAssetId) } : {}),
    ...(tp ? { trackPath: tp } : {}),
    ...(track.slug ? { slug: String(track.slug) } : {}),
    ...(title ? { title } : {}),
    ...(track.artist ? { subtitle: String(track.artist).trim() } : {}),
    ...(typeof track.hasCover === 'boolean' ? { hasCover: track.hasCover } : {}),
    ...(typeof track.duration === 'number' && Number.isFinite(track.duration) ? { duration: track.duration } : {}),
    createdAt: Date.now(),
    sourcePlatform: 'api',
  };
  indexShareMap(map);
  if (!existingMap) {
    await saveUniversalShareMap(store, map);
  }
  return code;
}

export function findShareByTargetKey(
  map: UniversalShareMap,
  targetKey: string,
): UniversalShareRecord | null {
  if (!targetKey) return null;
  for (const code of Object.keys(map)) {
    const rec = map[code];
    if (rec && rec.targetKey === targetKey) return rec;
  }
  return null;
}

export function normalizeSharePlatform(raw: unknown): UniversalSharePlatform {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'android') return 'android';
  if (v === 'ios') return 'ios';
  if (v === 'telegram') return 'telegram';
  if (v === 'web') return 'web';
  return 'api';
}

export function buildUniversalShareLinks(params: {
  origin: string;
  record: UniversalShareRecord;
  autoplay?: boolean;
}): UniversalShareLinksBundle {
  const configuredOrigin = getCachedDeepLinksConfig().canonicalShareOrigin;
  const origin = (configuredOrigin || params.origin).replace(/\/+$/, '');
  const rec = params.record;
  const querySuffix = params.autoplay ? '?autoplay=1' : '';
  const shareUrl = `${origin}/s/${encodeURIComponent(rec.code)}${querySuffix}`;

  let host = 'web.khime.app';
  try {
    host = new URL(origin).host || host;
  } catch {
    // keep default host
  }

  let canonicalPath = `/s/${encodeURIComponent(rec.code)}`;
  let entityDeepLink = `khime://share/${encodeURIComponent(rec.code)}`;
  let trackIdUrl: string | undefined;
  let streamUrl: string | undefined;
  let coverUrl: string | undefined;

  if (rec.kind === 'track') {
    const safeTrackRef = rec.code || rec.trackId || '';
    // Unified canonical URL across the entire platform: /s/<shareCode>
    canonicalPath = `/s/${encodeURIComponent(rec.code)}${querySuffix}`;
    if (rec.trackId) {
      trackIdUrl = `${origin}/s/${encodeURIComponent(rec.code)}${querySuffix}`;
      entityDeepLink = `khime://track/${encodeURIComponent(rec.trackId)}${querySuffix}`;
    } else {
      entityDeepLink = `khime://share/${encodeURIComponent(rec.code)}${querySuffix}`;
    }
    streamUrl = undefined;
    coverUrl = `${origin}/api/share/cover/${encodeURIComponent(safeTrackRef)}`;
  } else if (rec.kind === 'playlist') {
    const owner = rec.playlistOwner || 'public';
    const pid = rec.playlistId || rec.playlistName || rec.code;
    canonicalPath = `/playlist/${encodeURIComponent(owner)}/${encodeURIComponent(pid)}`;
    entityDeepLink = `khime://playlist/${encodeURIComponent(owner)}/${encodeURIComponent(pid)}`;
    if (rec.coverUrl) {
      coverUrl = rec.coverUrl.startsWith('http') ? rec.coverUrl : `${origin}${rec.coverUrl.startsWith('/') ? '' : '/'}${rec.coverUrl}`;
    } else if (rec.curatorId) {
      coverUrl = `${origin}/api/playlist/cover/curated/${encodeURIComponent(rec.curatorId)}`;
    } else {
      coverUrl = `${origin}/api/playlist/cover/${encodeURIComponent(owner)}/${encodeURIComponent(pid)}`;
    }
  } else if (rec.kind === 'album') {
    const alb = rec.albumName || rec.playlistName || rec.code;
    canonicalPath = `/album/${encodeURIComponent(alb)}`;
    entityDeepLink = `khime://album/${encodeURIComponent(alb)}`;
    if (rec.coverUrl) {
      coverUrl = rec.coverUrl.startsWith('http') ? rec.coverUrl : `${origin}${rec.coverUrl.startsWith('/') ? '' : '/'}${rec.coverUrl}`;
    } else {
      coverUrl = `${origin}/api/playlist/cover/public-album/${encodeURIComponent(alb)}`;
    }
  } else if (rec.kind === 'artist') {
    const uname = rec.artistUsername || rec.code;
    canonicalPath = `/artist/${encodeURIComponent(uname)}`;
    entityDeepLink = `khime://artist/${encodeURIComponent(uname)}`;
  } else if (rec.kind === 'namayeh') {
    const vid = rec.namayehId || rec.code;
    canonicalPath = `/namayeh?v=${encodeURIComponent(vid)}`;
    entityDeepLink = `khime://namayeh/${encodeURIComponent(vid)}`;
  }

  const pkg = getAndroidPackageName();
  const androidIntentUri = `intent://s/${encodeURIComponent(rec.code)}${querySuffix}#Intent;scheme=https;host=${host};package=${pkg};S.browser_fallback_url=${encodeURIComponent(shareUrl)};end`;
  const shareRefEncoded = encodeURIComponent(rec.code);
  const ogRefEncoded = encodeURIComponent(rec.kind === 'track' ? (rec.code || rec.trackId || '') : rec.code);
  const ogImageUrl = `${origin}/api/share/og/${ogRefEncoded}.png?v=4`;
  const storyCardUrl = `${origin}/api/share/story/${shareRefEncoded}.png?v=4`;
  const storyCardSquareUrl = `${origin}/api/share/story/${shareRefEncoded}.png?format=square&v=4`;
  const storyCardLandscapeUrl = `${origin}/api/share/story/${shareRefEncoded}.png?format=landscape&v=4`;
  const qrCodeUrl = `${origin}/api/share/qr/${shareRefEncoded}.png?v=4`;

  return {
    shareUrl,
    ...(trackIdUrl ? { trackIdUrl } : {}),
    canonicalUrl: `${origin}${canonicalPath}`,
    appDeepLink: `khime://share/${encodeURIComponent(rec.code)}${querySuffix}`,
    entityDeepLink,
    androidIntentUri,
    ...(streamUrl ? { streamUrl } : {}),
    ...(coverUrl ? { coverUrl } : {}),
    ogImageUrl,
    storyCardUrl,
    storyCardSquareUrl,
    storyCardLandscapeUrl,
    qrCodeUrl,
  };
}

export function formatUniversalShareText(
  rec: UniversalShareRecord,
  shareUrl: string,
  siteName = 'خیمه',
): string {
  const title = String(rec.title || '').trim();
  const subtitle = String(rec.subtitle || '').trim();
  const headline = title && subtitle ? `${title} · ${subtitle}` : title || subtitle || siteName;
  if (rec.kind === 'track') {
    return `${headline}\nشنیدن در ${siteName}:\n${shareUrl}`;
  }
  if (rec.kind === 'playlist') {
    return `پلی‌لیست «${title || headline}» در ${siteName}:\n${shareUrl}`;
  }
  if (rec.kind === 'album') {
    return `آلبوم «${title || headline}» در ${siteName}:\n${shareUrl}`;
  }
  if (rec.kind === 'artist') {
    return `${title || headline} در ${siteName}:\n${shareUrl}`;
  }
  return `تماشای نمایه «${headline}» در ${siteName}:\n${shareUrl}`;
}
