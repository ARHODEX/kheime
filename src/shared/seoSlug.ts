// Shared SEO slug, transliteration, and canonical track-reference matching utilities.
// Safe for both browser (React/Vite) and Node.js (Express/SSR) with zero Node-only imports.

export interface SeoTrackLike {
  path: string;
  trackId?: string;
  mediaAssetId?: string;
  name?: string;
  title?: string;
  artist?: string;
  lyricsSlug?: string;
}

const PERSIAN_ARABIC_MAP: Record<string, string> = {
  ا: 'a',
  آ: 'a',
  أ: 'a',
  إ: 'e',
  ب: 'b',
  پ: 'p',
  ت: 't',
  ط: 't',
  ث: 's',
  س: 's',
  ص: 's',
  ج: 'j',
  چ: 'ch',
  ح: 'h',
  ه: 'h',
  ة: 'h',
  خ: 'kh',
  د: 'd',
  ذ: 'z',
  ز: 'z',
  ض: 'z',
  ظ: 'z',
  ر: 'r',
  ژ: 'zh',
  ش: 'sh',
  ع: 'a',
  غ: 'gh',
  ف: 'f',
  ق: 'gh',
  ک: 'k',
  ك: 'k',
  گ: 'g',
  ل: 'l',
  م: 'm',
  ن: 'n',
  و: 'v',
  ؤ: 'o',
  ی: 'y',
  ي: 'y',
  ئ: 'y',
  ء: '',
  // Persian/Arabic digits
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
};

const VALID_CUSTOM_SLUG_RE = /^[a-z0-9][a-z0-9-]{2,79}$/;
const PHONE_HANDLE_RE = /^(?:\+?98|0)?9\d{9}$|^\+\d{7,15}$/;

export function isPhoneLikeHandle(value: unknown): boolean {
  const s = String(value || '').trim().replace(/[\s\-()]/g, '');
  if (!s) return false;
  return PHONE_HANDLE_RE.test(s);
}

export function safeSeoHandle(username: unknown): string {
  const s = String(username || '').trim().replace(/^@+/, '');
  if (!s || isPhoneLikeHandle(s)) return '';
  // Disallow path separators or query/hash characters
  if (/[/?#\\]/.test(s)) return '';
  return s;
}

export function transliteratePersianToLatin(input: string): string {
  const cleaned = String(input || '')
    .normalize('NFKC')
    // Strip Arabic diacritics / zero-width joiners
    .replace(/[\u064B-\u065F\u0670\u200C\u200D\uFEFF]/g, '');
  let out = '';
  for (const ch of cleaned) {
    if (ch in PERSIAN_ARABIC_MAP) {
      out += PERSIAN_ARABIC_MAP[ch];
    } else {
      out += ch;
    }
  }
  return out;
}

export function slugifySeoSegment(input: string, maxLen = 56): string {
  const latin = transliteratePersianToLatin(input).toLowerCase();
  const collapsed = latin
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
  if (!collapsed) return '';
  if (collapsed.length <= maxLen) return collapsed;
  const sliced = collapsed.slice(0, maxLen).replace(/-+$/g, '');
  return sliced || collapsed.slice(0, maxLen);
}

/**
 * Deterministic 6-char base36 hash of track path — identical in browser and Node.
 */
export function trackPathHash(trackPath: string): string {
  const str = String(trackPath || '');
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const combined = ((h1 >>> 0) % 2176782336) + ((h2 >>> 0) % 1679616);
  const raw = Math.abs(combined >>> 0).toString(36);
  return raw.padStart(6, '0').slice(-6);
}

function extractTitlePart(track: SeoTrackLike): string {
  const raw = String(track.title || track.name || '').trim();
  return raw.replace(/\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i, '').trim();
}

export function isValidCustomSlug(slug: unknown): boolean {
  const s = String(slug || '').trim().toLowerCase();
  return VALID_CUSTOM_SLUG_RE.test(s);
}

export function buildTrackSeoSlug(track: SeoTrackLike): string {
  const custom = String(track.lyricsSlug || '').trim().toLowerCase();
  if (isValidCustomSlug(custom)) {
    return custom;
  }
  const artistPart = slugifySeoSegment(String(track.artist || ''), 24);
  const titlePart = slugifySeoSegment(extractTitlePart(track), 40);
  const joined = [artistPart, titlePart]
    .filter(Boolean)
    .join('-')
    .slice(0, 56)
    .replace(/-+$/g, '');
  const hash = trackPathHash(track.path);
  return joined ? `${joined}-${hash}` : `track-${hash}`;
}

export function buildLyricsSeoSlug(track: SeoTrackLike): string {
  return buildTrackSeoSlug(track);
}

function legacyFolderSlug(track: SeoTrackLike): string {
  const parts = String(track.path || '').split('/').filter(Boolean);
  const folder = parts.length > 1 ? parts[0] : 'track';
  const fSlug = slugifySeoSegment(folder, 24) || 'track';
  const id8 = trackPathHash(track.path);
  return `${fSlug}-${id8}`;
}

export function tryDecodeBase64UrlToUtf8(token: string): string | null {
  const raw = String(token || '').trim();
  if (!raw || raw.length < 4 || !/^[A-Za-z0-9+/_=-]+$/.test(raw)) {
    return null;
  }
  try {
    const b64 = raw.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (b64.length % 4)) % 4;
    const padded = b64 + '='.repeat(padLen);
    if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
      const decoded = Buffer.from(padded, 'base64').toString('utf8');
      if (decoded && !/\uFFFD/.test(decoded)) return decoded;
    } else if (typeof atob === 'function') {
      const bin = atob(padded);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      if (decoded && !/\uFFFD/.test(decoded)) return decoded;
    }
  } catch {
    return null;
  }
  return null;
}

export function encodeTrackBase64Ref(trackPath: string): string {
  const s = String(trackPath || '');
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(s, 'utf8')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
  }
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function matchTrackBySlugOrRef<T extends SeoTrackLike>(
  tracks: T[],
  rawSlugOrRef: string,
): T | null {
  if (!Array.isArray(tracks) || tracks.length === 0) return null;
  let clean = String(rawSlugOrRef || '').trim();
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // keep raw
  }
  clean = clean.replace(/\.html$/i, '').trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();

  // 0. Exact canonical trackId (trk_...) or mediaAssetId (med_...) match
  if (lower.startsWith('trk_')) {
    const exactTrackId = tracks.find(
      (t) => t.trackId && t.trackId.trim().toLowerCase() === lower,
    );
    if (exactTrackId) return exactTrackId;
  }
  if (lower.startsWith('med_')) {
    const exactMediaId = tracks.find(
      (t) => t.mediaAssetId && t.mediaAssetId.trim().toLowerCase() === lower,
    );
    if (exactMediaId) return exactMediaId;
  }

  // 1. Exact custom lyricsSlug match
  const exactCustom = tracks.find(
    (t) => t.lyricsSlug && t.lyricsSlug.trim().toLowerCase() === lower,
  );
  if (exactCustom) return exactCustom;

  // 2. Exact generated SEO slug match
  const exactGenerated = tracks.find(
    (t) => buildTrackSeoSlug(t).toLowerCase() === lower,
  );
  if (exactGenerated) return exactGenerated;

  // 3. Direct path match (if passed directly)
  const exactPath = tracks.find((t) => t.path === clean);
  if (exactPath) return exactPath;

  // 4. Trailing deterministic hash match (-xxxxxx) or pure 6-char hash
  const hashMatch = lower.match(/(?:^|-)([0-9a-z]{6})$/);
  if (hashMatch) {
    const h = hashMatch[1];
    const byHash = tracks.find((t) => trackPathHash(t.path) === h);
    if (byHash) return byHash;
  }

  // 5. Legacy folder+hash pattern
  const byLegacyFolder = tracks.find((t) => legacyFolderSlug(t) === lower);
  if (byLegacyFolder) return byLegacyFolder;

  // 6. Legacy base64 / base64url track path encoding
  const decodedPath = tryDecodeBase64UrlToUtf8(clean);
  if (decodedPath) {
    const byDecoded = tracks.find((t) => t.path === decodedPath);
    if (byDecoded) return byDecoded;
  }

  // 7. Match by clean filename stem if unambiguous
  const byStem = tracks.find(
    (t) => slugifySeoSegment(extractTitlePart(t), 56) === lower,
  );
  if (byStem) return byStem;

  return null;
}

/** Safe public track reference for URLs/deep-links (prefers trk_... trackId, else SEO slug; never raw .mp3 path). */
export function trackPublicRef(track: SeoTrackLike): string {
  const tid = String(track.trackId || '').trim();
  if (tid) return tid;
  return buildTrackSeoSlug(track);
}
