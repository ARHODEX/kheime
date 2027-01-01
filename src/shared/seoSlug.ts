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
 * Unicode-safe lyric phrase slug builder for SEO URLs like
 * `/s/ABCD1234/تمام-دنیا-رو-باید-فراموش-کرد`.
 * Preserves original script (Persian, Arabic, Turkish, Azerbaijani, English) —
 * NEVER transliterates Persian lyrics into Finglish.
 */
export function slugifyLyricPhraseUnicode(input: string, maxLen = 84): string {
  const cleaned = String(input || '')
    .normalize('NFC')
    .replace(/\[\d{1,2}:\d{2}(?:[.,]\d{1,3})?\]/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    // Keep ZWNJ (\u200C) inside Persian words, drop unsafe punctuation/symbols
    .replace(/["'«»“”`؟?!.,،؛:()[\]{}\\/|@#$%^&*+=~<>_]/g, ' ')
    .replace(/[^\p{L}\p{N}\p{M}\u200C\s-]+/gu, ' ')
    .replace(/\s+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .trim();

  if (!cleaned) return '';
  if (cleaned.length <= maxLen) return cleaned;

  // Prefer breaking cleanly on a hyphen word boundary
  const slice = cleaned.slice(0, maxLen);
  const lastHyphen = slice.lastIndexOf('-');
  const out = (lastHyphen >= Math.floor(maxLen * 0.5) ? slice.slice(0, lastHyphen) : slice).replace(/-+$/g, '');
  return out || slice;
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

const RAW_AUDIO_EXT_RE = /\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i;

export function matchTrackBySlugOrRef<T extends SeoTrackLike>(
  tracks: T[],
  rawSlugOrRef: string,
  opts?: { allowRawPath?: boolean },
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
  const allowRawPath = opts?.allowRawPath === true;
  if (!allowRawPath && (/[\\/]/.test(clean) || RAW_AUDIO_EXT_RE.test(clean))) {
    return null;
  }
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

  // 3. Direct path match ONLY when explicitly allowed for internal server-stored records
  if (allowRawPath) {
    const exactPath = tracks.find((t) => t.path === clean);
    if (exactPath) return exactPath;
  }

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

  // 6. Match by clean filename stem if unambiguous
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
