import crypto from 'node:crypto';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  buildTrackSeoSlug,
  slugifyLyricPhraseUnicode,
  slugifySeoSegment,
  type SeoTrackLike,
} from '../../src/shared/seoSlug';
import { polishPersianOrthography } from '../../src/shared/persianOrthography';
import {
  executeGeminiInteractionWithFallback,
  extractInteractionJson,
} from './geminiTextExecutor';
import { getTrackShareCodeSync } from './universalShare';

export type FocusLyricIndexStatus = 'index_self' | 'canonical_parent' | 'noindex';
export type FocusLyricSource = 'flash_lite' | 'deterministic' | 'manual';

export interface FocusLyricEntry {
  id: string;
  trackKey: string;
  trackSlug: string;
  lyricSlug: string;
  phrase: string;
  contextSnippet: string;
  startSec?: number;
  seoTitle: string;
  seoDescription: string;
  status: FocusLyricIndexStatus;
  source: FocusLyricSource;
  score: number;
  manualLocked: boolean;
  updatedAt: number;
}

export interface TrackFocusLyricGroup {
  trackKey: string;
  trackId?: string;
  shareCode?: string;
  trackSlug: string;
  trackTitle: string;
  artistName: string;
  language?: string;
  updatedAt: number;
  entries: FocusLyricEntry[];
}

export interface FocusLyricSeoDoc {
  version: 1;
  updatedAt: number;
  groups: Record<string, TrackFocusLyricGroup>;
}

export interface FocusLyricLookupHit {
  group: TrackFocusLyricGroup;
  entry: FocusLyricEntry;
}

export const FOCUS_LYRIC_SEO_DOC_ID = 'focus_lyric_seo';
const FULL_VERSION_TAG = '(نسخه کامل)';
const MAX_FOCUS_PER_TRACK = 6;
const MIN_PHRASE_LEN = 16;
const MAX_PHRASE_LEN = 96;

let docCache: {
  doc: FocusLyricSeoDoc;
  expiresAt: number;
  byCompositeSlug: Map<string, FocusLyricLookupHit>;
  byLyricSlugOnly: Map<string, FocusLyricLookupHit>;
} | null = null;
const CACHE_TTL_MS = 60_000;

export function invalidateFocusLyricSeoCache(): void {
  docCache = null;
}

function normalizeLookupKey(raw: string): string {
  let decoded = String(raw || '');
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep raw
  }
  return decoded
    .normalize('NFC')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .trim()
    .toLowerCase()
    .replace(/^\/+|\/+$/g, '');
}

function buildLookupMaps(doc: FocusLyricSeoDoc) {
  const byCompositeSlug = new Map<string, FocusLyricLookupHit>();
  const byLyricSlugOnly = new Map<string, FocusLyricLookupHit>();

  for (const group of Object.values(doc.groups || {})) {
    const tKeys = [
      normalizeLookupKey(group.trackSlug),
      group.trackId ? normalizeLookupKey(group.trackId) : '',
      group.shareCode ? normalizeLookupKey(group.shareCode) : '',
    ].filter(Boolean);
    for (const entry of group.entries || []) {
      const lSlug = normalizeLookupKey(entry.lyricSlug);
      const lUnicode = normalizeLookupKey(slugifyLyricPhraseUnicode(entry.phrase, 84));
      const lLatin = normalizeLookupKey(slugifySeoSegment(entry.phrase, 48));
      const lyricVariants = [...new Set([lSlug, lUnicode, lLatin].filter(Boolean))];
      if (lyricVariants.length === 0) continue;
      const hit: FocusLyricLookupHit = { group, entry };
      for (const tk of tKeys) {
        for (const lv of lyricVariants) {
          byCompositeSlug.set(`${tk}::${lv}`, hit);
        }
      }
      if (lSlug && !byLyricSlugOnly.has(lSlug)) {
        byLyricSlugOnly.set(lSlug, hit);
      }
    }
  }
  return { byCompositeSlug, byLyricSlugOnly };
}

export async function loadFocusLyricSeoDoc(store: MontiboxDataStore): Promise<FocusLyricSeoDoc> {
  const now = Date.now();
  if (docCache && now < docCache.expiresAt) {
    return docCache.doc;
  }
  const raw = await store
    .loadAppDocument<Partial<FocusLyricSeoDoc> | null>(FOCUS_LYRIC_SEO_DOC_ID)
    .catch(() => null);
  const doc: FocusLyricSeoDoc = {
    version: 1,
    updatedAt: Number(raw?.updatedAt || 0),
    groups: raw?.groups && typeof raw.groups === 'object' ? raw.groups : {},
  };
  const maps = buildLookupMaps(doc);
  docCache = {
    doc,
    expiresAt: now + CACHE_TTL_MS,
    ...maps,
  };
  return doc;
}

export async function saveFocusLyricSeoDoc(
  store: MontiboxDataStore,
  doc: FocusLyricSeoDoc,
): Promise<FocusLyricSeoDoc> {
  const next: FocusLyricSeoDoc = {
    version: 1,
    updatedAt: Date.now(),
    groups: doc.groups || {},
  };
  await store.saveAppDocument(FOCUS_LYRIC_SEO_DOC_ID, next);
  const maps = buildLookupMaps(next);
  docCache = {
    doc: next,
    expiresAt: Date.now() + CACHE_TTL_MS,
    ...maps,
  };
  return next;
}

/** O(1) lookup for SSR /track/:trackSlug/:lyricSlug, /s/:code/:lyricSlug, and /lyrics/:trackSlug/:lyricSlug */
export function lookupFocusLyricSync(
  trackSlugOrId: string,
  lyricSlug: string,
): FocusLyricLookupHit | null {
  if (!docCache) return null;
  const tKey = normalizeLookupKey(trackSlugOrId);
  const lKey = normalizeLookupKey(lyricSlug);
  if (!lKey) return null;
  return (
    docCache.byCompositeSlug.get(`${tKey}::${lKey}`) ||
    null
  );
}

/**
 * Deterministically appends `(نسخه کامل)` to any SEO title without duplicating it.
 * Works cleanly with optional ` | {siteName}` suffix.
 */
export function ensureCompleteVersionLabel(rawTitle: string): string {
  const clean = String(rawTitle || '').replace(/\s+/g, ' ').trim();
  if (!clean) return FULL_VERSION_TAG;
  if (clean.includes('نسخه کامل')) return clean;

  const pipeIdx = clean.lastIndexOf('|');
  if (pipeIdx > 0) {
    const left = clean.slice(0, pipeIdx).trim();
    const right = clean.slice(pipeIdx + 1).trim();
    if (!left) return `${FULL_VERSION_TAG} | ${right}`;
    return `${left} ${FULL_VERSION_TAG} | ${right}`;
  }
  return `${clean} ${FULL_VERSION_TAG}`;
}

export function cleanLyricPhrase(raw: string): string {
  return String(raw || '')
    .normalize('NFC')
    .replace(/\[\d{1,2}:\d{2}(?:[.,]\d{1,3})?\]/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/["'«»“”`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Extracts usable plain lyrics text from any stored lyrics entry shape (`text`, `rawLrc`, or `syncedLines`). */
export function extractPlainLyricsFromEntry(entry: unknown): {
  lyricsText: string;
  syncedLines?: Array<{ time?: number; text?: string }>;
} {
  if (!entry || typeof entry !== 'object') return { lyricsText: '' };
  const rec = entry as {
    text?: unknown;
    plainText?: unknown;
    rawLrc?: unknown;
    lrc?: unknown;
    syncedLines?: Array<{ time?: number; text?: string }>;
  };
  const syncedLines = Array.isArray(rec.syncedLines) ? rec.syncedLines : undefined;
  const directText = String(rec.text || rec.plainText || '').trim();
  if (directText) {
    return { lyricsText: directText, syncedLines };
  }
  if (syncedLines && syncedLines.length > 0) {
    const joined = syncedLines
      .map((l) => String(l?.text || '').trim())
      .filter(Boolean)
      .join('\n');
    if (joined) return { lyricsText: joined, syncedLines };
  }
  const rawLrc = String(rec.rawLrc || rec.lrc || '').trim();
  if (rawLrc) {
    const cleaned = rawLrc
      .split(/\r?\n/)
      .map((l) => l.replace(/\[\d{1,2}:\d{2}(?:[.,]\d{1,3})?\]/g, '').trim())
      .filter((l) => l && !/^\[(?:ar|ti|al|by|offset|re|ve):/i.test(l))
      .join('\n');
    return { lyricsText: cleaned, syncedLines };
  }
  return { lyricsText: '', syncedLines };
}

function buildSafePhraseSlug(phrase: string, index: number): string {
  // Preserve original Persian/Arabic/Turkish/Azerbaijani/English script in URLs (NO Finglish!)
  const unicodeSlug = slugifyLyricPhraseUnicode(phrase, 84);
  if (unicodeSlug && unicodeSlug.length >= 4) return unicodeSlug;
  const fallback = slugifySeoSegment(phrase, 48);
  if (fallback && fallback.length >= 4) return fallback;
  const hash = crypto.createHash('sha1').update(phrase).digest('hex').slice(0, 6);
  return `بیت-${index + 1}-${hash}`;
}

function normalizeForDedup(line: string): string {
  return cleanLyricPhrase(line)
    .toLowerCase()
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u064B-\u065F\u0670\u200C\s\p{P}]+/gu, '');
}

function looksLikeArabicLine(line: string): boolean {
  const hasArabicDiacritics = /[\u064B-\u0652\u0670]/.test(line);
  const hasArabicSpecific = /[ةأإؤءك]/.test(line);
  return hasArabicDiacritics || hasArabicSpecific;
}

const GENERIC_CHANT_ONLY_RE =
  /^(?:یا\s+حسین|یا\s+زهرا|یا\s+علی|یا\s+عباس|یا\s+ابوالفضل|یا\s+مهدی|آه|وای|حسین|عباس|مولا|جانم|ای\s+وای|دم\s+دم|لا\s+حول)(\s+(?:یا\s+حسین|حسین|وای|جانم|آه|عباس))*$/i;

function scoreCandidateLine(line: string, countInSong: number): number {
  const clean = cleanLyricPhrase(line);
  const displayLen = clean.replace(/[\u064B-\u065F\u0670]/g, '').length;
  if (displayLen < MIN_PHRASE_LEN || clean.length > MAX_PHRASE_LEN + 32) return -100;
  if (GENERIC_CHANT_ONLY_RE.test(clean)) return -50;
  const words = clean.split(' ').filter(Boolean);
  if (words.length < 3 || words.length > 16) return -50;

  let score = 40;
  // Sweet spot for Google search queries: 4–10 words
  if (words.length >= 4 && words.length <= 10) score += 25;
  if (displayLen >= 24 && displayLen <= 68) score += 18;
  // Lines repeated 2-3 times are often memorable refrains people actually search in Google!
  if (countInSong >= 2 && countInSong <= 4) score += 15;
  if (countInSong > 8) score -= 20;
  // Slight bonus for rich vocabulary / unique words
  const uniqueRatio = new Set(words.map((w) => w.toLowerCase())).size / words.length;
  score += Math.round(uniqueRatio * 15);
  return score;
}

export function buildLyricSeoTitle(params: {
  phrase: string;
  artistName?: string;
  siteName?: string;
}): string {
  const phrase = cleanLyricPhrase(params.phrase).slice(0, 56);
  const artist = String(params.artistName || '').trim();
  const site = String(params.siteName || 'خیمه').trim() || 'خیمه';
  const base = artist ? `«${phrase}» — ${artist} | ${site}` : `«${phrase}» | ${site}`;
  return ensureCompleteVersionLabel(base);
}

export function buildLyricSeoDescription(params: {
  phrase: string;
  trackTitle: string;
  artistName?: string;
  contextSnippet?: string;
  siteName?: string;
}): string {
  const phrase = cleanLyricPhrase(params.phrase);
  const trackTitle = String(params.trackTitle || '').replace(/\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i, '').trim();
  const artist = String(params.artistName || '').trim();
  const site = String(params.siteName || 'خیمه').trim() || 'خیمه';
  const ctx = cleanLyricPhrase(params.contextSnippet || '').slice(0, 90);
  const parts = [
    `پخش آنلاین و متن کامل «${phrase}»`,
    trackTitle ? `از نوای «${trackTitle}»` : '',
    artist ? `با صدای ${artist}` : '',
    `در ${site}.`,
    ctx && ctx !== phrase ? ctx : '',
  ].filter(Boolean);
  const full = parts.join(' ').replace(/\s+/g, ' ').trim();
  return full.length > 165 ? `${full.slice(0, 162).trim()}…` : full;
}

/**
 * Zero-AI deterministic Focus Lyric extractor.
 * Used as the instant fault-tolerant fallback whenever Gemini Flash Lite is unavailable,
 * rate-limited, or disabled — guarantees zero SEO regressions or blank metadata in production.
 */
export function extractDeterministicFocusLyrics(params: {
  track: SeoTrackLike & Record<string, unknown>;
  lyricsText: string;
  syncedLines?: Array<{ time?: number; text?: string }>;
  siteName?: string;
  maxEntries?: number;
}): TrackFocusLyricGroup {
  const { track, lyricsText, syncedLines = [], siteName = 'خیمه' } = params;
  const maxEntries = Math.max(1, Math.min(8, params.maxEntries ?? MAX_FOCUS_PER_TRACK));
  const trackKey = String(track.trackId || track.path || '').trim();
  const trackSlug = buildTrackSeoSlug(track);
  const trackTitle = String(track.title || track.name || trackSlug)
    .replace(/\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i, '')
    .trim();
  const artistName = String(track.artist || '').trim();

  const sourceLines: Array<{ text: string; startSec?: number }> = [];
  if (Array.isArray(syncedLines) && syncedLines.length > 0) {
    for (const row of syncedLines) {
      const cleaned = cleanLyricPhrase(String(row?.text || ''));
      if (cleaned) {
        const sec = Number(row?.time);
        sourceLines.push({
          text: cleaned,
          ...(Number.isFinite(sec) && sec >= 0 ? { startSec: Number(sec.toFixed(2)) } : {}),
        });
      }
    }
  } else {
    for (const raw of String(lyricsText || '').split(/\r?\n/)) {
      const cleaned = cleanLyricPhrase(raw);
      if (cleaned) sourceLines.push({ text: cleaned });
    }
  }

  const freqMap = new Map<string, number>();
  for (const row of sourceLines) {
    const norm = normalizeForDedup(row.text);
    if (norm) freqMap.set(norm, (freqMap.get(norm) || 0) + 1);
  }

  const seenNorms = new Set<string>();
  const scored: Array<{
    text: string;
    startSec?: number;
    score: number;
    contextSnippet: string;
    orderIdx: number;
  }> = [];

  for (let i = 0; i < sourceLines.length; i += 1) {
    const row = sourceLines[i];
    const norm = normalizeForDedup(row.text);
    if (!norm || seenNorms.has(norm)) continue;
    const score = scoreCandidateLine(row.text, freqMap.get(norm) || 1);
    if (score < 35) continue;
    seenNorms.add(norm);

    const neighbors = [
      sourceLines[i - 1]?.text,
      row.text,
      sourceLines[i + 1]?.text,
    ]
      .filter(Boolean)
      .join(' / ');

    scored.push({
      text: looksLikeArabicLine(row.text) ? row.text : polishPersianOrthography(row.text),
      startSec: row.startSec,
      score,
      contextSnippet: neighbors.slice(0, 140),
      orderIdx: i,
    });
  }

  scored.sort((a, b) => b.score - a.score || a.orderIdx - b.orderIdx);

  const usedSlugs = new Set<string>();
  const entries: FocusLyricEntry[] = [];
  const now = Date.now();

  for (let i = 0; i < scored.length && entries.length < maxEntries; i += 1) {
    const item = scored[i];
    let lyricSlug = buildSafePhraseSlug(item.text, i);
    if (usedSlugs.has(lyricSlug)) {
      lyricSlug = `${lyricSlug}-${i + 1}`;
    }
    usedSlugs.add(lyricSlug);

    const id = `fl_${crypto.createHash('sha1').update(`${trackKey}:${lyricSlug}`).digest('hex').slice(0, 12)}`;
    entries.push({
      id,
      trackKey,
      trackSlug,
      lyricSlug,
      phrase: item.text,
      contextSnippet: item.contextSnippet,
      ...(item.startSec !== undefined ? { startSec: item.startSec } : {}),
      seoTitle: buildLyricSeoTitle({ phrase: item.text, artistName, siteName }),
      seoDescription: buildLyricSeoDescription({
        phrase: item.text,
        trackTitle,
        artistName,
        contextSnippet: item.contextSnippet,
        siteName,
      }),
      status: entries.length < 5 ? 'index_self' : 'canonical_parent',
      source: 'deterministic',
      score: item.score,
      manualLocked: false,
      updatedAt: now,
    });
  }

  const shareCode =
    (typeof track.shareCode === 'string' && track.shareCode.trim()) ||
    getTrackShareCodeSync({ path: track.path, trackId: track.trackId }) ||
    undefined;

  return {
    trackKey,
    trackId: typeof track.trackId === 'string' ? track.trackId : undefined,
    ...(shareCode ? { shareCode } : {}),
    trackSlug,
    trackTitle,
    artistName,
    updatedAt: now,
    entries,
  };
}

const FOCUS_LYRIC_SEO_SYSTEM_INSTRUCTION = `You are a Senior Persian/Arabic/Turkish/Azerbaijani SEO Director for Khime (خیمه), a religious audio & madahi platform.
Given a track title, artist, and its lyrics, select the TOP 3 to 6 most memorable, distinct, searchable lyric lines/couplets that real Iranian/Arabic/Turkish listeners type into Google (e.g. "تمام دنیا رو باید فراموش کرد" or "هرمله دنبال منه").

STRICT ANTI-DUPLICATE-CONTENT & QUALITY RULES:
1. NEVER pick filler chants ("یا حسین یا حسین"), timestamps, or two near-identical lines.
2. Every selected line MUST be genuinely unique and 18–90 characters.
3. For Persian lines: use Persian \`ی\` and \`ک\` and proper ZWNJ (\`می‌آیم\`, \`شب‌های\`). Never put Arabic tashkeel on Persian words.
4. For Arabic dua/prayer lines: keep complete Arabic diacritics/tashkeel intact (\`اللَّهُمَّ رَبَّ النُّورِ الْعَظِيمِ\`).
5. Every \`seoTitle\` MUST be natural, spam-free, under 65 chars when possible, and MUST include \`(نسخه کامل)\`.
6. Every \`seoDescription\` MUST be unique (120–160 chars), natural Persian describing the track, artist, and that exact verse.
7. Mark the strongest 3–5 distinct verses as \`"index_self"\` and weaker/borderline ones as \`"canonical_parent"\`.
8. Return strictly valid JSON matching the requested schema.`;

/**
 * Generates unique Focus Lyric SEO metadata with `gemini-3.5-flash-lite` (high thinking)
 * and automatically falls back to `extractDeterministicFocusLyrics` on ANY error, timeout,
 * 429 rate limit, or unconfigured API key.
 */
export async function generateFocusLyricsWithFallback(params: {
  store: MontiboxDataStore;
  track: SeoTrackLike & Record<string, unknown>;
  lyricsText: string;
  syncedLines?: Array<{ time?: number; text?: string }>;
  siteName?: string;
  mode?: 'auto' | 'ai' | 'deterministic';
}): Promise<{ group: TrackFocusLyricGroup; usedFallback: boolean; errorNote?: string }> {
  const baseline = extractDeterministicFocusLyrics({
    track: params.track,
    lyricsText: params.lyricsText,
    syncedLines: params.syncedLines,
    siteName: params.siteName,
  });

  if (params.mode === 'deterministic' || !String(params.lyricsText || '').trim()) {
    return { group: baseline, usedFallback: params.mode !== 'deterministic' };
  }

  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return {
      group: baseline,
      usedFallback: true,
      errorNote: 'کلید Gemini تنظیم نشده است — تولید با موتور قاعده‌محور بدون AI انجام شد.',
    };
  }

  try {
    const snippetLines = String(params.lyricsText || '')
      .split(/\r?\n/)
      .map((l) => cleanLyricPhrase(l))
      .filter(Boolean)
      .slice(0, 80)
      .join('\n');

    const promptPayload = JSON.stringify({
      trackTitle: baseline.trackTitle,
      artistName: baseline.artistName,
      siteName: params.siteName || 'خیمه',
      lyrics: snippetLines,
    });

    const exec = await executeGeminiInteractionWithFallback({
      apiKey,
      requestedModel: 'gemini-3.5-flash-lite',
      requestedThinking: 'high',
      timeoutMs: 45_000,
      systemInstruction: FOCUS_LYRIC_SEO_SYSTEM_INSTRUCTION,
      input: promptPayload,
      taskKind: 'assistant',
      responseFormat: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            entries: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  phrase: { type: 'string' },
                  seoTitle: { type: 'string' },
                  seoDescription: { type: 'string' },
                  status: { type: 'string', enum: ['index_self', 'canonical_parent'] },
                  score: { type: 'number' },
                },
                required: ['phrase', 'seoTitle', 'seoDescription', 'status', 'score'],
              },
            },
          },
          required: ['entries'],
        },
      },
    });

    const parsed = extractInteractionJson<{ entries?: Array<Record<string, unknown>> }>(exec.interaction);
    const aiRows = Array.isArray(parsed.entries) ? parsed.entries : [];
    if (aiRows.length === 0) {
      return { group: baseline, usedFallback: true, errorNote: 'خروجی خالی از مدل — جایگزین قاعده‌محور اعمال شد.' };
    }

    const syncedTimeByNorm = new Map<string, number>();
    for (const row of params.syncedLines || []) {
      const n = normalizeForDedup(String(row?.text || ''));
      const t = Number(row?.time);
      if (n && Number.isFinite(t) && t >= 0 && !syncedTimeByNorm.has(n)) {
        syncedTimeByNorm.set(n, Number(t.toFixed(2)));
      }
    }

    const usedSlugs = new Set<string>();
    const entries: FocusLyricEntry[] = [];
    const now = Date.now();
    const siteName = params.siteName || 'خیمه';

    for (let i = 0; i < aiRows.length && entries.length < MAX_FOCUS_PER_TRACK; i += 1) {
      const r = aiRows[i];
      const phrase = cleanLyricPhrase(String(r.phrase || ''));
      if (phrase.length < MIN_PHRASE_LEN || phrase.length > MAX_PHRASE_LEN) continue;
      let lyricSlug = buildSafePhraseSlug(phrase, i);
      if (usedSlugs.has(lyricSlug)) lyricSlug = `${lyricSlug}-${i + 1}`;
      usedSlugs.add(lyricSlug);

      const safeTitle = ensureCompleteVersionLabel(
        String(r.seoTitle || buildLyricSeoTitle({ phrase, artistName: baseline.artistName, siteName })),
      );
      const safeDescRaw = cleanLyricPhrase(String(r.seoDescription || ''));
      const safeDesc =
        safeDescRaw.length >= 60
          ? safeDescRaw.slice(0, 165)
          : buildLyricSeoDescription({
              phrase,
              trackTitle: baseline.trackTitle,
              artistName: baseline.artistName,
              siteName,
            });
      const startSec = syncedTimeByNorm.get(normalizeForDedup(phrase));
      const status: FocusLyricIndexStatus =
        r.status === 'canonical_parent' ? 'canonical_parent' : 'index_self';
      const id = `fl_${crypto.createHash('sha1').update(`${baseline.trackKey}:${lyricSlug}`).digest('hex').slice(0, 12)}`;

      entries.push({
        id,
        trackKey: baseline.trackKey,
        trackSlug: baseline.trackSlug,
        lyricSlug,
        phrase,
        contextSnippet: phrase,
        ...(startSec !== undefined ? { startSec } : {}),
        seoTitle: safeTitle,
        seoDescription: safeDesc,
        status,
        source: 'flash_lite',
        score: Math.max(1, Math.min(100, Math.round(Number(r.score) || 80))),
        manualLocked: false,
        updatedAt: now,
      });
    }

    if (entries.length === 0) {
      return { group: baseline, usedFallback: true, errorNote: 'عبارات معتبر از مدل یافت نشد — جایگزین قاعده‌محور اعمال شد.' };
    }

    return {
      group: { ...baseline, entries, updatedAt: now },
      usedFallback: false,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      group: baseline,
      usedFallback: true,
      errorNote: `ارتباط با Gemini ناموفق بود (${msg.slice(0, 100)}) — تولید با موتور قاعده‌محور بدون AI انجام شد.`,
    };
  }
}

/** Merge newly generated entries while strictly preserving any manualLocked entries edited by admins. */
export function mergePreservingLockedEntries(
  existing: TrackFocusLyricGroup | undefined,
  generated: TrackFocusLyricGroup,
): TrackFocusLyricGroup {
  if (!existing) return generated;
  const locked = existing.entries.filter((e) => e.manualLocked);
  if (locked.length === 0) return generated;

  const lockedSlugs = new Set(locked.map((e) => normalizeLookupKey(e.lyricSlug)));
  const fresh = generated.entries.filter((e) => !lockedSlugs.has(normalizeLookupKey(e.lyricSlug)));
  return {
    ...generated,
    entries: [...locked, ...fresh].slice(0, 10),
    updatedAt: Date.now(),
  };
}

/** True when a Persian/Arabic lyric phrase still uses an old Latin/Finglish slug. */
export function isLegacyLatinLyricEntry(entry: Pick<FocusLyricEntry, 'phrase' | 'lyricSlug'>): boolean {
  const phrase = String(entry?.phrase || '');
  const slug = String(entry?.lyricSlug || '').trim();
  if (!phrase || !slug) return false;
  const hasArabicOrPersian = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(phrase);
  if (!hasArabicOrPersian) return false;
  return /^[a-z0-9-]+$/i.test(slug);
}

