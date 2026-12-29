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

export async function loadUniversalShareMap(store: MontiboxDataStore): Promise<UniversalShareMap> {
  const doc = await store.loadAppDocument<UniversalShareMap>(SHARE_DOC_ID).catch(() => null);
  return doc && typeof doc === 'object' ? doc : {};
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
    const safeTrackRef = rec.trackId || rec.code;
    canonicalPath = rec.slug
      ? `/track/${encodeURIComponent(rec.slug)}${querySuffix}`
      : `/s/${encodeURIComponent(safeTrackRef)}${querySuffix}`;
    if (rec.trackId) {
      trackIdUrl = `${origin}/s/${encodeURIComponent(rec.trackId)}${querySuffix}`;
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
  const ogImageUrl = `${origin}/api/share/og/${ogRefEncoded}.png?v=2`;
  const storyCardUrl = `${origin}/api/share/story/${shareRefEncoded}.png?v=2`;
  const storyCardSquareUrl = `${origin}/api/share/story/${shareRefEncoded}.png?format=square&v=2`;
  const storyCardLandscapeUrl = `${origin}/api/share/story/${shareRefEncoded}.png?format=landscape&v=2`;
  const qrCodeUrl = `${origin}/api/share/qr/${shareRefEncoded}.png?v=2`;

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
