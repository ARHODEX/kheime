import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import { parseFile, type IAudioMetadata } from 'music-metadata';
import {
  artistCandidateKeys,
  isIgnoredArtistName,
  normalizeArtistBaseKey,
  normalizeArtistExactKey,
  normalizePersianText,
  stripPersianHonorificsDisplay,
} from './artistIndex';
import {
  getEffectiveGeminiConfig,
  normalizeThinkingLevelForModel,
  recordGeminiTranslationUsage,
  type GeminiAiConfig,
} from './geminiSettings';
import {
  isOpenAiModel,
  getOpenAiApiKey,
  callOpenAiChatCompletion,
} from './openAiClient';
import {
  executeGeminiInteractionWithFallback,
  extractInteractionText,
} from './geminiTextExecutor';

export interface UnifiedTrackDates {
  created_date: string | null;
  createdDate: number;
  createdAt: number;
  year: number | null;
}

export interface RichAudioMetadata {
  format: string;
  codec: string | null;
  sizeBytes: number;
  sizeFormatted: string;
  durationSec: number | null;
  duration?: number | null;
  durationFormatted: string;
  durationShort: string;
  bitrateBps: number | null;
  bitrateKbps: number | null;
  bitrate?: number | null;
  sampleRate: number | null;
  channels: number | null;
  channelsLabel: string;
  trackNo: number | null;
  trackTotal: number | null;
  trackLabel: string | null;
  discNo: number | null;
  id3Title: string | null;
  title?: string | null;
  id3Artist: string | null;
  artist?: string | null;
  id3Artists: string[];
  album: string | null;
  genres: string[];
  hasCover: boolean;
  year: number | null;
  created_date: string | null;
  createdDate: number;
  createdAt: number;
  publisher: string | null;
  synopsis: string | null;
  lyricsHint: string | null;
  hashtags: string[];
}

export interface ExtractedBilingualTitles {
  titleFa: string;
  titleEn?: string;
  /** Cleaned English/Latin title extracted specifically from the filename when present. */
  filenameTitleEn?: string;
  /** True when the filename title contains Latin text and zero Persian characters. */
  isFilenameEnglishOnly?: boolean;
  needsPersianTitle: boolean;
  detectedPersianArtist?: string;
  synopsisTitleHint?: string;
}

export type SmartTitleTranslationResult =
  | { ok: true; titleFa: string; source: 'gemini' | 'openai' | 'cache'; model?: string; durationMs?: number }
  | {
      ok: false;
      reason: 'missing_key' | 'disabled' | 'empty_or_persian' | 'timeout' | 'api_error' | 'invalid_output';
      error?: string;
    };

export interface CrossScriptMatchCandidate {
  display: string;
  username?: string;
  aliases?: string[];
  count?: number;
}

export interface CrossScriptMatchResult {
  candidate: CrossScriptMatchCandidate;
  score: number;
  matchedVia: 'exact' | 'honorific_base' | 'stem' | 'phonetic' | 'alias';
}

const PERSIAN_DIGIT_MAP: Record<string, string> = {
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
};

const LATIN_HONORIFICS = new Set([
  'haj', 'haji', 'alhaj', 'karbalaei', 'karbalai', 'karbalaee', 'karbalayi',
  'mashhadi', 'mashadi', 'sheikh', 'shaykh', 'ostad', 'ustad', 'maddah',
  'zaker', 'agha', 'aghaye', 'seyed', 'seyyed', 'sayed', 'sayyed', 'mir',
  'dr', 'doktor', 'marhoom', 'marhum', 'shahid', 'janab',
]);

const FILENAME_NOISE_TOKENS = new Set([
  'en', 'ar', 'fa', 'su', 'sub', 'hq', 'hd', 'sd', 'mp3', 'm4a', 'wav',
  'flac', 'ogg', 'aac', 'wma', '320', '256', '192', '128', '96', '64',
  'kbps', '44100', '48000', 'hz', 'stereo', 'mono', 'official', 'audio',
  'music', 'video', 'lyric', 'lyrics', 'subtitle', 'subtitles', 'clip',
  'full', 'new', 'master', 'remastered', 'live',
]);

export function toAsciiDigits(input: string): string {
  return String(input || '').replace(/[۰-۹٠-٩]/g, (ch) => PERSIAN_DIGIT_MAP[ch] ?? ch);
}

export function containsPersianScript(text: string): boolean {
  return /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(String(text || ''));
}

export function containsLatinScript(text: string): boolean {
  return /[A-Za-z]/.test(String(text || ''));
}

export interface ParsedTrackPosition {
  trackNo: number | null;
  trackTotal: number | null;
  trackLabel: string | null;
  discNo: number | null;
}

/**
 * Normalizes track/disc position from numeric metadata fields or label strings
 * such as "14/17", "Track: 14/17", "ترک ۱۴/۱۷", or "14".
 */
export function parseTrackPosition(input?: {
  trackNo?: number | string | null;
  trackTotal?: number | string | null;
  trackLabel?: string | null;
  discNo?: number | string | null;
} | null): ParsedTrackPosition {
  if (!input) return { trackNo: null, trackTotal: null, trackLabel: null, discNo: null };

  const toPosInt = (val: unknown): number | null => {
    if (val == null || val === '') return null;
    const n = Number(toAsciiDigits(String(val)).trim());
    return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
  };

  let trackNo = toPosInt(input.trackNo);
  let trackTotal = toPosInt(input.trackTotal);
  const discNo = toPosInt(input.discNo);

  const rawLabel = toAsciiDigits(String(input.trackLabel ?? '')).trim();
  if (rawLabel) {
    const pairMatch = rawLabel.match(/(\d{1,4})\s*(?:\/|of|\\)\s*(\d{1,4})/i);
    if (pairMatch) {
      if (trackNo == null) trackNo = toPosInt(pairMatch[1]);
      if (trackTotal == null) trackTotal = toPosInt(pairMatch[2]);
    } else if (trackNo == null) {
      const singleMatch = rawLabel.match(/(\d{1,4})/);
      if (singleMatch) trackNo = toPosInt(singleMatch[1]);
    }
  }

  const trackLabel =
    trackNo != null && trackTotal != null
      ? `${trackNo}/${trackTotal}`
      : trackNo != null
        ? String(trackNo)
        : rawLabel || null;

  return { trackNo, trackTotal, trackLabel, discNo };
}

export interface TrackOrderable {
  trackNo?: number | string | null;
  trackTotal?: number | string | null;
  trackLabel?: string | null;
  discNo?: number | string | null;
  title?: string | null;
  name?: string | null;
  originalName?: string | null;
  path?: string | null;
}

/**
 * Compares two tracks by disc number, then numeric track number (numbered before unnumbered),
 * falling back to natural Persian/numeric title/filename comparison.
 */
export function compareByTrackOrder(a: TrackOrderable, b: TrackOrderable): number {
  const posA = parseTrackPosition(a);
  const posB = parseTrackPosition(b);
  const hasNumA = posA.trackNo != null && posA.trackNo > 0;
  const hasNumB = posB.trackNo != null && posB.trackNo > 0;
  if (hasNumA !== hasNumB) return hasNumA ? -1 : 1;
  if (hasNumA && hasNumB) {
    const da = posA.discNo != null && posA.discNo > 0 ? posA.discNo : 1;
    const db = posB.discNo != null && posB.discNo > 0 ? posB.discNo : 1;
    if (da !== db) return da - db;
    if (posA.trackNo! !== posB.trackNo!) return posA.trackNo! - posB.trackNo!;
  }
  const labelA = String(a.title || a.name || a.originalName || a.path || '');
  const labelB = String(b.title || b.name || b.originalName || b.path || '');
  return labelA.localeCompare(labelB, 'fa', { numeric: true, sensitivity: 'base' });
}

function normalizeAlbumKey(raw: unknown): string {
  const norm = normalizePersianText(String(raw ?? '')).toLowerCase().replace(/\s+/g, ' ').trim();
  if (!norm || norm === 'unknown album' || norm === 'نامشخص') return '';
  return norm;
}

/**
 * Returns true when two tracks belong to the same artist (ignoring honorifics/script spacing)
 * and share a non-empty Persian or English album name.
 */
export function sameArtistAlbumGroup(
  a: { artist?: unknown; album?: unknown; albumEn?: unknown },
  b: { artist?: unknown; album?: unknown; albumEn?: unknown },
): boolean {
  const artistA = normalizeArtistBaseKey(String(a.artist ?? ''));
  const artistB = normalizeArtistBaseKey(String(b.artist ?? ''));
  if (!artistA || !artistB || artistA !== artistB || isIgnoredArtistName(String(a.artist ?? '')) || isIgnoredArtistName(String(b.artist ?? ''))) {
    return false;
  }
  const keysA = [normalizeAlbumKey(a.album), normalizeAlbumKey(a.albumEn)].filter(Boolean);
  const keysB = new Set([normalizeAlbumKey(b.album), normalizeAlbumKey(b.albumEn)].filter(Boolean));
  if (keysA.length === 0 || keysB.size === 0) return false;
  return keysA.some((k) => keysB.has(k));
}

/**
 * Sorts only the elements matching `predicate` in-place within their existing array slots,
 * leaving all unrelated elements at their exact original indices.
 */
export function sortGroupSlotsInPlace<T>(
  items: T[],
  predicate: (item: T) => boolean,
  compareFn: (a: T, b: T) => number,
): boolean {
  const indices: number[] = [];
  const matched: T[] = [];
  for (let i = 0; i < items.length; i += 1) {
    if (predicate(items[i])) {
      indices.push(i);
      matched.push(items[i]);
    }
  }
  if (matched.length < 2) return false;
  const sorted = [...matched].sort(compareFn);
  let changed = false;
  for (let j = 0; j < indices.length; j += 1) {
    if (items[indices[j]] !== sorted[j]) {
      items[indices[j]] = sorted[j];
      changed = true;
    }
  }
  return changed;
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDurationDetailed(sec: number | null | undefined): string {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0) return '0:00';
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  const wholeSecs = Math.floor(rem);
  const centis = Math.round((rem - wholeSecs) * 100);
  const secsStr = String(wholeSecs).padStart(2, '0');
  if (centis > 0 && centis < 100) {
    return `${mins}:${secsStr}.${String(centis).padStart(2, '0')}`;
  }
  return `${mins}:${secsStr}`;
}

export function formatDurationShort(sec: number | null | undefined): string {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0) return '0:00';
  const rounded = Math.round(sec);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function normalizeIsoDateString(raw: unknown): string | null {
  if (raw == null) return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    if (raw >= 1900 && raw <= 2100) return `${Math.trunc(raw)}-01-01`;
    const d = new Date(raw);
    if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
    return null;
  }
  const s = toAsciiDigits(String(raw)).trim();
  if (!s) return null;

  const isoFull = s.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (isoFull) {
    const y = Number(isoFull[1]);
    const m = Number(isoFull[2]);
    const d = Number(isoFull[3]);
    if (y >= 1900 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  const ym = s.match(/^(\d{4})[-/.](\d{1,2})$/);
  if (ym) {
    const y = Number(ym[1]);
    const m = Number(ym[2]);
    if (y >= 1900 && y <= 2100 && m >= 1 && m <= 12) {
      return `${y}-${String(m).padStart(2, '0')}-01`;
    }
  }

  const yOnly = s.match(/^(\d{4})$/);
  if (yOnly) {
    const y = Number(yOnly[1]);
    if (y >= 1900 && y <= 2100) {
      return `${y}-01-01`;
    }
  }

  const parsed = Date.parse(s);
  if (Number.isFinite(parsed) && parsed > 0) {
    const d = new Date(parsed);
    const y = d.getUTCFullYear();
    if (y >= 1900 && y <= 2100) {
      return d.toISOString().slice(0, 10);
    }
  }
  return null;
}

export function isoDateToTimestamp(iso: string | null | undefined): number | null {
  const norm = normalizeIsoDateString(iso);
  if (!norm) return null;
  const ts = Date.parse(norm);
  return Number.isFinite(ts) && ts > 0 ? ts : null;
}

export function timestampToIsoDate(ms: number | null | undefined): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return null;
  const d = new Date(ms);
  if (isNaN(d.getTime())) return null;
  const y = d.getUTCFullYear();
  if (y < 1900 || y > 2100) return null;
  return d.toISOString().slice(0, 10);
}

function getNativeTagString(
  native: IAudioMetadata['native'] | Record<string, Array<{ id: string; value: unknown }>> | null | undefined,
  ids: string[],
): string | null {
  if (!native || typeof native !== 'object') return null;
  const want = new Set(ids.map((id) => id.toUpperCase()));
  for (const entries of Object.values(native)) {
    if (!Array.isArray(entries)) continue;
    for (const tag of entries) {
      if (!tag || !want.has(String(tag.id || '').toUpperCase())) continue;
      const val = tag.value;
      if (typeof val === 'string' && val.trim()) return val.trim();
      if (val && typeof val === 'object' && 'text' in val && typeof (val as { text?: unknown }).text === 'string') {
        const txt = String((val as { text: string }).text).trim();
        if (txt) return txt;
      }
    }
  }
  return null;
}

/**
 * Extracts best ISO release date from music-metadata native + common frames.
 * Properly combines ID3v2.3 `TYER` ("2026") + `TDAT` ("1307" -> DDMM -> "2026-07-13").
 */
export function extractId3ReleaseDate(meta: Partial<IAudioMetadata> | null | undefined): {
  created_date: string | null;
  year: number | null;
} {
  if (!meta) return { created_date: null, year: null };
  const native = meta.native;
  const common = meta.common;

  // 1. Check full date tags (TDRC, TDRL, TDOR, m.common.date)
  const rawDateCandidates = [
    common?.date,
    getNativeTagString(native, ['TDRC', 'TDRL', 'TDOR', '©day', 'DATE']),
    common?.originaldate,
  ];
  for (const cand of rawDateCandidates) {
    const iso = normalizeIsoDateString(cand);
    // Prefer candidates that have full YYYY-MM-DD specificity first
    if (iso && !iso.endsWith('-01-01')) {
      return { created_date: iso, year: Number(iso.slice(0, 4)) };
    }
  }

  // 2. Check ID3v2.3 TYER + TDAT (DDMM)
  const tyerRaw = getNativeTagString(native, ['TYER']) || (common?.year ? String(common.year) : null);
  const tdatRaw = getNativeTagString(native, ['TDAT']);
  const yearMatch = tyerRaw ? toAsciiDigits(tyerRaw).match(/\b(19\d{2}|20\d{2}|2100)\b/) : null;
  const yearNum = yearMatch ? Number(yearMatch[1]) : (
    typeof common?.year === 'number' && common.year >= 1900 && common.year <= 2100 ? common.year : null
  );

  if (yearNum && tdatRaw) {
    const digits = toAsciiDigits(tdatRaw).replace(/\D+/g, '');
    if (digits.length === 4) {
      let dd = Number(digits.slice(0, 2));
      let mm = Number(digits.slice(2, 4));
      // Fallback only if author encoded MMDD instead of spec DDMM
      if (mm > 12 && dd >= 1 && dd <= 12) {
        const tmp = dd;
        dd = mm;
        mm = tmp;
      }
      if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
        const iso = `${yearNum}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
        return { created_date: iso, year: yearNum };
      }
    }
  }

  // 3. Fallback to any YYYY-01-01 from candidate or common.year
  for (const cand of rawDateCandidates) {
    const iso = normalizeIsoDateString(cand);
    if (iso) return { created_date: iso, year: Number(iso.slice(0, 4)) };
  }
  if (yearNum) {
    return { created_date: `${yearNum}-01-01`, year: yearNum };
  }

  return { created_date: null, year: common?.year ?? null };
}

export function resolveUnifiedTrackDates(opts: {
  explicitDate?: string | null;
  explicitTimestamp?: number | null;
  existingCreated_date?: string | null;
  existingCreatedDate?: number | null;
  existingCreatedAt?: number | null;
  id3Date?: string | null;
  id3Year?: number | null;
  birthtimeMs?: number | null;
  mtimeMs?: number | null;
}): UnifiedTrackDates {
  const now = Date.now();
  const explicitIso = normalizeIsoDateString(opts.explicitDate);
  if (explicitIso) {
    const ts = isoDateToTimestamp(explicitIso) || now;
    return {
      created_date: explicitIso,
      createdDate: ts,
      createdAt: ts,
      year: opts.id3Year ?? Number(explicitIso.slice(0, 4)),
    };
  }
  if (typeof opts.explicitTimestamp === 'number' && Number.isFinite(opts.explicitTimestamp) && opts.explicitTimestamp > 0) {
    const iso = timestampToIsoDate(opts.explicitTimestamp);
    return {
      created_date: iso,
      createdDate: opts.explicitTimestamp,
      createdAt: opts.explicitTimestamp,
      year: opts.id3Year ?? (iso ? Number(iso.slice(0, 4)) : null),
    };
  }

  const existingIso = normalizeIsoDateString(opts.existingCreated_date);
  const existingTs = Number(opts.existingCreatedAt || opts.existingCreatedDate || 0);
  if (existingIso) {
    const ts = existingTs > 0 ? existingTs : (isoDateToTimestamp(existingIso) || now);
    return {
      created_date: existingIso,
      createdDate: ts,
      createdAt: ts,
      year: opts.id3Year ?? Number(existingIso.slice(0, 4)),
    };
  }

  const id3Iso = normalizeIsoDateString(opts.id3Date);
  if (id3Iso) {
    const ts = isoDateToTimestamp(id3Iso) || (existingTs > 0 ? existingTs : now);
    return {
      created_date: id3Iso,
      createdDate: ts,
      createdAt: ts,
      year: opts.id3Year ?? Number(id3Iso.slice(0, 4)),
    };
  }

  if (existingTs > 0) {
    const iso = timestampToIsoDate(existingTs);
    return {
      created_date: iso,
      createdDate: existingTs,
      createdAt: existingTs,
      year: opts.id3Year ?? (iso ? Number(iso.slice(0, 4)) : null),
    };
  }

  const fallbackTs =
    (typeof opts.birthtimeMs === 'number' && opts.birthtimeMs > 0 ? opts.birthtimeMs : 0) ||
    (typeof opts.mtimeMs === 'number' && opts.mtimeMs > 0 ? opts.mtimeMs : 0) ||
    now;
  const fallbackIso = timestampToIsoDate(fallbackTs);
  return {
    created_date: fallbackIso,
    createdDate: fallbackTs,
    createdAt: fallbackTs,
    year: opts.id3Year ?? (fallbackIso ? Number(fallbackIso.slice(0, 4)) : null),
  };
}

/** Keeps `created_date`, `createdDate`, and `createdAt` synchronized on any track object. */
export function syncUnifiedDatesOnTrack<T extends Record<string, unknown>>(track: T): T {
  const dates = resolveUnifiedTrackDates({
    existingCreated_date: typeof track.created_date === 'string' ? track.created_date : null,
    existingCreatedDate: typeof track.createdDate === 'number' ? track.createdDate : Number(track.createdDate || 0) || null,
    existingCreatedAt: typeof track.createdAt === 'number' ? track.createdAt : Number(track.createdAt || 0) || null,
    id3Year: typeof track.year === 'number' ? track.year : null,
    mtimeMs: typeof track.modified === 'number' ? track.modified : Number(track.modified || 0) || null,
  });
  return {
    ...track,
    created_date: dates.created_date,
    createdDate: dates.createdDate,
    createdAt: dates.createdAt,
  };
}

function normalizeAudioFormatLabel(meta: Partial<IAudioMetadata> | null, filePath: string): {
  format: string;
  codec: string | null;
} {
  const ext = path.extname(filePath).replace('.', '').toUpperCase();
  const container = String(meta?.format?.container || '').trim();
  const codec = String(meta?.format?.codec || '').trim() || null;

  if (ext === 'MP3' || /mpeg/i.test(container) || /mp3|layer 3/i.test(codec || '')) {
    return { format: 'MP3', codec: codec || container || 'MPEG 1 Layer 3' };
  }
  if (ext === 'M4A' || /aac|alac|m4a|mp4/i.test(container)) {
    return { format: ext || 'M4A', codec: codec || container || 'AAC' };
  }
  if (ext === 'FLAC' || /flac/i.test(container)) {
    return { format: 'FLAC', codec: codec || 'FLAC' };
  }
  if (ext === 'OGG' || /ogg|opus|vorbis/i.test(container)) {
    return { format: 'OGG', codec: codec || container || 'Vorbis' };
  }
  if (ext === 'WAV' || /wave|riff|pcm/i.test(container)) {
    return { format: 'WAV', codec: codec || 'PCM' };
  }
  if (ext === 'AAC' || /aac/i.test(container)) {
    return { format: 'AAC', codec: codec || 'AAC' };
  }
  return { format: ext || (container ? container.toUpperCase() : 'AUDIO'), codec };
}

function extractNativeTextDescriptions(meta: Partial<IAudioMetadata> | null): string[] {
  const texts: string[] = [];
  const seen = new Set<string>();
  const pushText = (raw: unknown) => {
    const s = String(raw || '').trim();
    if (!s || seen.has(s)) return;
    seen.add(s);
    texts.push(s);
  };

  if (Array.isArray(meta?.common?.comment)) {
    for (const c of meta!.common!.comment!) {
      if (typeof c === 'string') pushText(c);
      else if (c && typeof c === 'object' && 'text' in c) pushText((c as { text?: unknown }).text);
    }
  }

  const native = meta?.native;
  if (native && typeof native === 'object') {
    for (const entries of Object.values(native)) {
      if (!Array.isArray(entries)) continue;
      for (const tag of entries) {
        if (!tag) continue;
        const id = String(tag.id || '').toUpperCase();
        if (!id.startsWith('TXXX') && id !== 'COMM' && id !== 'DESCRIPTION' && id !== '©CMT' && id !== 'LYRICS' && id !== 'USLT') {
          continue;
        }
        const val = tag.value;
        if (typeof val === 'string') pushText(val);
        else if (val && typeof val === 'object') {
          const vObj = val as { text?: unknown; description?: unknown };
          if (typeof vObj.text === 'string') pushText(vObj.text);
        }
      }
    }
  }

  return texts;
}

function extractEmbeddedLyricsAndSynopsis(meta: Partial<IAudioMetadata> | null, originalName = ''): {
  synopsis: string | null;
  lyricsHint: string | null;
  hashtags: string[];
} {
  const rawLyrics: string[] = [];
  if (Array.isArray(meta?.common?.lyrics)) {
    for (const l of (meta!.common!.lyrics as unknown[])) {
      if (typeof l === 'string') {
        const s = l.trim();
        if (s) rawLyrics.push(s);
      } else if (l && typeof l === 'object' && typeof (l as { text?: unknown }).text === 'string') {
        const txt = String((l as { text: string }).text).trim();
        if (txt) rawLyrics.push(txt);
      }
    }
  }

  const descBlocks = extractNativeTextDescriptions(meta);
  const synopsis = descBlocks.length > 0 ? descBlocks.join('\n\n') : null;

  let lyricsHint: string | null = rawLyrics.length > 0 ? rawLyrics.join('\n\n') : null;
  if (!lyricsHint && synopsis) {
    // Parse Persian lyrics sections embedded in TXXX:description / TXXX:synopsis (e.g. "📝 متن شعر ...")
    const markerMatch = synopsis.match(/(?:📝\s*)?(?:متن شعر|متن نوحه|متن مداحی|متن اثر|شعر)\s*[:\-]?\s*\n+([\s\S]+)/i);
    if (markerMatch && markerMatch[1]) {
      const cleaned = markerMatch[1]
        .split(/\r?\n/)
        .filter((line) => !/^\s*(?:https?:\/\/|t\.me\/|@|#)/i.test(line.trim()))
        .join('\n')
        .trim();
      if (cleaned.length >= 20) lyricsHint = cleaned;
    }
  }

  const tagSource = [synopsis || '', originalName].join(' ');
  const hashtags = [...new Set(
    (tagSource.match(/#[\p{L}\p{N}_]+/gu) || []).map((h) => h.trim()),
  )];

  return { synopsis, lyricsHint, hashtags };
}

export async function extractRichAudioMetadata(
  fullPath: string,
  originalName?: string,
  opts?: {
    existingCreated_date?: string | null;
    existingCreatedDate?: number | null;
    existingCreatedAt?: number | null;
    explicitDate?: string | null;
    stats?: fs.Stats;
  },
): Promise<RichAudioMetadata> {
  const stats = opts?.stats || fs.statSync(fullPath);
  const displayFileName = originalName || path.basename(fullPath);

  let parsed: IAudioMetadata | null = null;
  try {
    parsed = await parseFile(fullPath, { skipCovers: false });
  } catch {
    parsed = null;
  }

  const { format, codec } = normalizeAudioFormatLabel(parsed, displayFileName);
  const durationSec =
    typeof parsed?.format?.duration === 'number' && Number.isFinite(parsed.format.duration)
      ? parsed.format.duration
      : null;
  const bitrateBps =
    typeof parsed?.format?.bitrate === 'number' && Number.isFinite(parsed.format.bitrate)
      ? Math.round(parsed.format.bitrate)
      : null;
  const bitrateKbps = bitrateBps ? Math.round(bitrateBps / 1000) : null;
  const sampleRate =
    typeof parsed?.format?.sampleRate === 'number' && Number.isFinite(parsed.format.sampleRate)
      ? parsed.format.sampleRate
      : null;
  const channels =
    typeof parsed?.format?.numberOfChannels === 'number' && Number.isFinite(parsed.format.numberOfChannels)
      ? parsed.format.numberOfChannels
      : null;
  const channelsLabel = channels === 1 ? 'Mono' : channels === 2 ? 'Stereo' : channels ? `${channels} ch` : '';

  const rawTrackTag = getNativeTagString(parsed?.native, ['TRCK', 'TRACKNUMBER', 'TRKN']);
  const rawDiscTag = getNativeTagString(parsed?.native, ['TPOS', 'DISCNUMBER', 'DISK']);
  const parsedPos = parseTrackPosition({
    trackNo: parsed?.common?.track?.no ?? null,
    trackTotal: parsed?.common?.track?.of ?? null,
    trackLabel: rawTrackTag,
    discNo: parsed?.common?.disk?.no ?? (rawDiscTag ? rawDiscTag.split('/')[0] : null),
  });
  const trackNo = parsedPos.trackNo;
  const trackTotal = parsedPos.trackTotal;
  const trackLabel = parsedPos.trackLabel;
  const discNo = parsedPos.discNo;

  const { created_date: id3IsoDate, year: id3Year } = extractId3ReleaseDate(parsed);
  const dates = resolveUnifiedTrackDates({
    explicitDate: opts?.explicitDate,
    existingCreated_date: opts?.existingCreated_date,
    existingCreatedDate: opts?.existingCreatedDate,
    existingCreatedAt: opts?.existingCreatedAt,
    id3Date: id3IsoDate,
    id3Year,
    birthtimeMs: stats.birthtimeMs,
    mtimeMs: stats.mtimeMs,
  });

  const rawArtist = String(parsed?.common?.artist || '').trim();
  const rawArtists = Array.isArray(parsed?.common?.artists)
    ? parsed!.common!.artists!.map((a) => String(a || '').trim()).filter(Boolean)
    : rawArtist
      ? [rawArtist]
      : [];

  const publisher =
    getNativeTagString(parsed?.native, ['TPUB', 'PUBLISHER']) ||
    (Array.isArray(parsed?.common?.label) ? parsed!.common!.label![0] || null : null);

  const { synopsis, lyricsHint, hashtags } = extractEmbeddedLyricsAndSynopsis(parsed, displayFileName);

  return {
    format,
    codec,
    sizeBytes: stats.size,
    sizeFormatted: formatBytesCompact(stats.size),
    durationSec,
    duration: durationSec,
    durationFormatted: formatDurationDetailed(durationSec),
    durationShort: formatDurationShort(durationSec),
    bitrateBps,
    bitrateKbps,
    bitrate: bitrateKbps,
    sampleRate,
    channels,
    channelsLabel,
    trackNo,
    trackTotal,
    trackLabel,
    discNo,
    id3Title: String(parsed?.common?.title || '').trim() || null,
    title: String(parsed?.common?.title || '').trim() || null,
    id3Artist: rawArtist || null,
    artist: rawArtist || null,
    id3Artists: rawArtists,
    album: String(parsed?.common?.album || '').trim() || null,
    genres: Array.isArray(parsed?.common?.genre)
      ? parsed!.common!.genre!.map((g) => String(g || '').trim()).filter(Boolean)
      : [],
    hasCover: Boolean(parsed?.common?.picture?.[0]),
    year: dates.year,
    created_date: dates.created_date,
    createdDate: dates.createdDate,
    createdAt: dates.createdAt,
    publisher,
    synopsis,
    lyricsHint,
    hashtags,
  };
}

// ---------------------------------------------------------------------------
// Generic Cross-Script Persian <-> Latin Phonetic Matching
// ---------------------------------------------------------------------------

function splitCamelTokens(s: string): string {
  return String(s || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Za-z])(\d)/g, '$1 $2')
    .replace(/(\d)([A-Za-z])/g, '$1 $2');
}

function stripLatinHonorificTokens(tokens: string[]): string[] {
  const work = [...tokens];
  while (work.length > 1 && LATIN_HONORIFICS.has(work[0])) {
    work.shift();
  }
  return work;
}

function latinWordToPhoneticSkeleton(word: string): string {
  let w = String(word || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  if (!w) return '';

  // Handle common final silent 'h' or '-eh'/'-ah' variants uniformly
  // Keep digraphs intact before consonant dedup
  let out = '';
  let i = 0;
  const isAtStart = () => i === 0;

  while (i < w.length) {
    const two = w.slice(i, i + 2);
    const ch = w[i];

    if (two === 'kh') { out += 'X'; i += 2; continue; }
    if (two === 'sh') { out += 'S'; i += 2; continue; }
    if (two === 'ch') { out += 'C'; i += 2; continue; }
    if (two === 'zh') { out += 'J'; i += 2; continue; }
    if (two === 'gh' || two === 'qh') { out += 'Q'; i += 2; continue; }
    if (two === 'ph') { out += 'F'; i += 2; continue; }
    if (two === 'th') { out += 's'; i += 2; continue; }
    if (two === 'ck') { out += 'K'; i += 2; continue; }
    if (two === 'oo' || two === 'ou') { out += 'U'; i += 2; continue; }
    if (two === 'ee' || two === 'ei' || two === 'ey' || two === 'iy') { out += 'Y'; i += 2; continue; }
    if (two === 'aa' || two === 'ae') {
      if (isAtStart()) out += 'A';
      i += 2;
      continue;
    }

    switch (ch) {
      case 'b': out += 'B'; break;
      case 'p': out += 'P'; break;
      case 't': out += 'T'; break;
      case 's': out += 's'; break;
      case 'j': out += 'J'; break;
      case 'h': out += 'H'; break;
      case 'd': out += 'D'; break;
      case 'r': out += 'R'; break;
      case 'z': out += 'Z'; break;
      case 'f': out += 'F'; break;
      case 'q': out += 'Q'; break;
      case 'k': out += 'K'; break;
      case 'g': out += 'G'; break;
      case 'l': out += 'L'; break;
      case 'm': out += 'M'; break;
      case 'n': out += 'N'; break;
      case 'v':
      case 'w':
      case 'u':
        out += 'U';
        break;
      case 'y':
      case 'i':
        out += 'Y';
        break;
      case 'c': {
        const next = w[i + 1] || '';
        out += /[eiy]/.test(next) ? 's' : 'K';
        break;
      }
      case 'x':
        out += 'Ks';
        break;
      case 'a':
      case 'e':
      case 'o':
        if (isAtStart()) out += 'A';
        break;
      default:
        break;
    }
    i += 1;
  }

  // Collapse double letters (e.g. Rasouli / Rassouli, Abbas / Abas, Hossein / Hosein)
  return out.replace(/(.)\1+/g, '$1');
}

function persianWordToPhoneticSkeleton(word: string): string {
  const norm = normalizePersianText(word).replace(/[^آابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهیءأإئؤ]/g, '');
  if (!norm) return '';
  let out = '';
  for (let i = 0; i < norm.length; i += 1) {
    const ch = norm[i];
    switch (ch) {
      case 'ا':
      case 'آ':
      case 'أ':
      case 'إ':
        if (i === 0) out += 'A';
        break;
      case 'ع':
        if (i === 0) out += 'A';
        break;
      case 'ء':
      case 'ئ':
      case 'ؤ':
        break;
      case 'ب': out += 'B'; break;
      case 'پ': out += 'P'; break;
      case 'ت':
      case 'ط':
        out += 'T';
        break;
      case 'ث':
      case 'س':
      case 'ص':
        out += 's';
        break;
      case 'ج': out += 'J'; break;
      case 'چ': out += 'C'; break;
      case 'ژ': out += 'J'; break;
      case 'ح':
      case 'ه':
        out += 'H';
        break;
      case 'خ': out += 'X'; break;
      case 'د': out += 'D'; break;
      case 'ذ':
      case 'ز':
      case 'ض':
      case 'ظ':
        out += 'Z';
        break;
      case 'ر': out += 'R'; break;
      case 'ش': out += 'S'; break;
      case 'غ':
      case 'ق':
        out += 'Q';
        break;
      case 'ف': out += 'F'; break;
      case 'ک': out += 'K'; break;
      case 'گ': out += 'G'; break;
      case 'ل': out += 'L'; break;
      case 'م': out += 'M'; break;
      case 'ن': out += 'N'; break;
      case 'و': out += 'U'; break;
      case 'ی': out += 'Y'; break;
      default: break;
    }
  }
  return out.replace(/(.)\1+/g, '$1');
}

function wordToPhoneticSkeleton(word: string): string {
  if (!word) return '';
  if (containsPersianScript(word)) return persianWordToPhoneticSkeleton(word);
  if (containsLatinScript(word)) return latinWordToPhoneticSkeleton(word);
  return '';
}

function canonicalizeWordVariants(skel: string): string[] {
  if (!skel) return [''];
  const variants = new Set<string>([skel]);
  // Final 'H' is often dropped/added in transliteration (Fatemeh <-> Fateme, Rezaieh)
  if (skel.length > 2 && skel.endsWith('H')) {
    variants.add(skel.slice(0, -1));
  }
  // Final Persian Alef-Maqsura 'ی' (Mostafa <-> مصطفی, Mojtaba <-> مجتبی, Morteza <-> مرتضی)
  if (skel.length > 2 && skel.endsWith('Y')) {
    variants.add(skel.slice(0, -1));
  }
  return [...variants];
}

export function toPhoneticTokenSkeletons(rawName: string): string[] {
  const cleaned = splitCamelTokens(toAsciiDigits(String(rawName || '').trim()));
  if (!cleaned) return [];

  if (containsPersianScript(cleaned) && !containsLatinScript(cleaned)) {
    const stripped = stripPersianHonorificsDisplay(cleaned);
    const words = stripped.split(/\s+/).filter(Boolean);
    return words.map(persianWordToPhoneticSkeleton).filter(Boolean);
  }

  const rawWords = normalizePersianText(cleaned)
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  // Strip both Latin and Persian honorifics when mixed
  const strippedWords = stripLatinHonorificTokens(rawWords);
  return strippedWords.map(wordToPhoneticSkeleton).filter(Boolean);
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j];
  }
  return prev[b.length];
}

function bestVariantSimilarity(skelA: string, skelB: string): number {
  const varsA = canonicalizeWordVariants(skelA);
  const varsB = canonicalizeWordVariants(skelB);
  let best = 0;
  for (const va of varsA) {
    for (const vb of varsB) {
      if (!va || !vb) continue;
      if (va === vb) return 1;
      const maxLen = Math.max(va.length, vb.length);
      const dist = levenshteinDistance(va, vb);
      const sim = (maxLen - dist) / maxLen;
      if (sim > best) best = sim;
    }
  }
  return best;
}

/**
 * Compares two artist names across Persian and Latin scripts generically without hardcoding.
 * Example: "Mahdi Rasouli" <-> "حاج مهدی رسولی" -> { match: true, score: 1.0 }
 */
export function doArtistNamesMatchCrossScript(
  rawA: string,
  rawB: string,
): { match: boolean; score: number } {
  const a = String(rawA || '').trim();
  const b = String(rawB || '').trim();
  if (!a || !b || isIgnoredArtistName(a) || isIgnoredArtistName(b)) {
    return { match: false, score: 0 };
  }

  const keysA = artistCandidateKeys(a);
  const keysB = artistCandidateKeys(b);
  if (keysA.exactKey && keysA.exactKey === keysB.exactKey) return { match: true, score: 1 };
  if (keysA.baseKey && keysA.baseKey === keysB.baseKey) return { match: true, score: 0.99 };
  if (keysA.stemKey && keysB.stemKey && keysA.stemKey === keysB.stemKey) return { match: true, score: 0.97 };

  const tokensA = toPhoneticTokenSkeletons(a);
  const tokensB = toPhoneticTokenSkeletons(b);
  if (!tokensA.length || !tokensB.length) return { match: false, score: 0 };

  // Also strip single-letter lineage token like سید ("sYD") if >= 3 tokens
  const trimLineage = (toks: string[]) => (toks.length >= 3 && toks[0] === 'sYD' ? toks.slice(1) : toks);
  const tA = trimLineage(tokensA);
  const tB = trimLineage(tokensB);

  // Compare joined phonetic forms (handles "Bani Fatemeh" <-> "بنی‌فاطمه" <-> "BaniFatemeh")
  const joinA = tA.join('');
  const joinB = tB.join('');
  const joinedSim = bestVariantSimilarity(joinA, joinB);

  if (joinedSim >= 0.9) {
    return { match: true, score: Number(joinedSim.toFixed(3)) };
  }

  // Compare same-length token pairs when token counts align
  if (tA.length === tB.length) {
    let sum = 0;
    let minTokenSim = 1;
    for (let i = 0; i < tA.length; i += 1) {
      const s = bestVariantSimilarity(tA[i], tB[i]);
      sum += s;
      if (s < minTokenSim) minTokenSim = s;
    }
    const avg = sum / tA.length;
    if (avg >= 0.85 && minTokenSim >= 0.72) {
      return { match: true, score: Number(avg.toFixed(3)) };
    }
  }

  // Require >= 2 aligned tokens if lengths differ (avoid accidental 1-word "Ali" match with multi-word names)
  if (tA.length >= 2 && tB.length >= 2 && joinedSim >= 0.84) {
    return { match: true, score: Number(joinedSim.toFixed(3)) };
  }

  return { match: false, score: Number(joinedSim.toFixed(3)) };
}

/**
 * Resolves a raw artist credit (including English transliterations like "Mahdi Rasouli")
 * to the canonical Persian artist profile from existing catalog/account candidates.
 */
export function resolveCanonicalArtistCrossScript(
  rawName: string,
  candidateNamesOrObjects: Array<string | CrossScriptMatchCandidate>,
): CrossScriptMatchResult | null {
  const input = String(rawName || '').trim();
  if (!input || isIgnoredArtistName(input)) return null;

  const candidates: CrossScriptMatchCandidate[] = candidateNamesOrObjects
    .map((c) => (typeof c === 'string' ? { display: String(c || '').trim() } : c))
    .filter((c) => c && c.display);

  const inKeys = artistCandidateKeys(input);
  let best: CrossScriptMatchResult | null = null;

  const consider = (
    candidate: CrossScriptMatchCandidate,
    score: number,
    matchedVia: CrossScriptMatchResult['matchedVia'],
  ) => {
    // Slightly prefer canonical Persian display names & higher track counts on ties
    const persianBonus = containsPersianScript(candidate.display) ? 0.02 : 0;
    const adjScore = score + persianBonus;
    if (
      !best ||
      adjScore > best.score + (containsPersianScript(best.candidate.display) ? 0.02 : 0) ||
      (Math.abs(adjScore - (best.score + (containsPersianScript(best.candidate.display) ? 0.02 : 0))) < 0.005 &&
        (candidate.count || 0) > (best.candidate.count || 0))
    ) {
      best = { candidate, score, matchedVia };
    }
  };

  for (const cand of candidates) {
    const names = [cand.display, ...(cand.aliases || [])].map((n) => String(n || '').trim()).filter(Boolean);
    for (let idx = 0; idx < names.length; idx += 1) {
      const name = names[idx];
      const isAlias = idx > 0;
      const cKeys = artistCandidateKeys(name);
      if (inKeys.exactKey && cKeys.exactKey === inKeys.exactKey) {
        consider(cand, 1.0, isAlias ? 'alias' : 'exact');
        continue;
      }
      if (inKeys.baseKey && cKeys.baseKey === inKeys.baseKey) {
        consider(cand, 0.98, isAlias ? 'alias' : 'honorific_base');
        continue;
      }
      if (inKeys.stemKey && cKeys.stemKey && cKeys.stemKey === inKeys.stemKey) {
        consider(cand, 0.95, isAlias ? 'alias' : 'stem');
        continue;
      }
      const phon = doArtistNamesMatchCrossScript(input, name);
      if (phon.match) {
        consider(cand, Math.min(0.94, phon.score), isAlias ? 'alias' : 'phonetic');
      }
    }
  }

  return best;
}

export function resolveCanonicalArtistName(
  rawName: string,
  candidateNamesOrObjects: Array<string | CrossScriptMatchCandidate>,
): string | null {
  const res = resolveCanonicalArtistCrossScript(rawName, candidateNamesOrObjects);
  return res ? res.candidate.display : null;
}

// ---------------------------------------------------------------------------
// Smart Filename Parsing & Mandatory Persian Title Extraction
// ---------------------------------------------------------------------------

function extractSynopsisTitleHint(synopsis: string | null | undefined): string | undefined {
  if (!synopsis) return undefined;
  const lines = synopsis
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    // Explicit emoji/prefix title lines common in Telegram / Serat metadata (e.g. "🎥 نماهنگ دختر ابوترابه")
    const prefMatch = line.match(/^(?:🎥|🎵|🎙️?|🎧|🎬|📌|عنوان\s*[:\-]?)\s*(.+)$/);
    if (prefMatch && prefMatch[1]) {
      const candidate = prefMatch[1].replace(/#[\p{L}\p{N}_]+/gu, '').trim();
      if (candidate && containsPersianScript(candidate) && candidate.length >= 2 && candidate.length <= 120) {
        return candidate;
      }
    }
  }
  return undefined;
}

function cleanFilenameTokens(rawFileName: string): string[] {
  const noExt = rawFileName.replace(/\.[a-zA-Z0-9]{2,5}$/, '');
  const noBrackets = noExt
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*(?:320|128|192|256|kbps|hq|hd|mp3|official|t\.me|http)[^)]*\)/gi, ' ')
    .replace(/@[\w.]+/g, ' ');

  const normalized = noBrackets
    .replace(/[_–—|]+/g, ' ')
    .replace(/\s+-\s+/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) return [];
  let tokens = normalized.split(' ').filter(Boolean);

  // Drop leading track number e.g. "01" / "14" if followed by more words
  if (tokens.length > 2 && /^\d{1,3}\.?$/.test(tokens[0])) {
    tokens = tokens.slice(1);
  }

  // Drop language / bitrate / technical noise tokens anywhere at trailing edge or as pure uppercase Latin tags
  while (tokens.length > 1 && FILENAME_NOISE_TOKENS.has(tokens[tokens.length - 1].toLowerCase())) {
    tokens.pop();
  }
  tokens = tokens.filter((tok, idx) => {
    const low = tok.toLowerCase();
    if (!FILENAME_NOISE_TOKENS.has(low)) return true;
    // Keep words like "Audio"/"Music" only if there's nothing else left
    return idx === 0 && tokens.length === 1;
  });

  return tokens;
}

function stripArtistSliceFromTokens(
  tokens: string[],
  knownArtistNames: string[],
  rawId3Artist: string,
): { remaining: string[]; detectedPersianArtist?: string } {
  let work = [...tokens];
  let detectedPersianArtist: string | undefined;

  // 1. Strip exact / base normalized Latin artist phrase occurrences
  const latinArtists = [...knownArtistNames, rawId3Artist]
    .map((a) => String(a || '').trim())
    .filter((a) => a && containsLatinScript(a) && !isIgnoredArtistName(a));

  if (latinArtists.length > 0) {
    for (let start = 0; start < work.length; start += 1) {
      for (let end = work.length; end > start; end -= 1) {
        const slice = work.slice(start, end);
        if (!slice.every((t) => !containsPersianScript(t))) continue;
        const phrase = slice.join(' ');
        if (latinArtists.some((la) => {
          const k1 = normalizeArtistExactKey(phrase);
          const k2 = normalizeArtistExactKey(la);
          return (k1 && k2 && k1 === k2) || doArtistNamesMatchCrossScript(phrase, la).match;
        })) {
          work.splice(start, end - start);
          start = Math.max(-1, start - 1);
          break;
        }
      }
    }
  }

  // 2. Strip Persian artist phrase occurrences matching any known Persian/Latin artist OR rawId3Artist cross-script!
  const matchRefs = [
    ...knownArtistNames,
    rawId3Artist,
  ].filter((a) => a && !isIgnoredArtistName(a));

  if (matchRefs.length > 0 && work.length > 1) {
    let bestSpan: { start: number; end: number; text: string; len: number; score: number } | null = null;
    for (let start = 0; start < work.length; start += 1) {
      const maxEnd = Math.min(work.length, start + 6);
      for (let end = maxEnd; end > start; end -= 1) {
        const slice = work.slice(start, end);
        if (!slice.some((t) => containsPersianScript(t))) continue;
        // Require at least 2 tokens unless exact full-name match so we don't strip single common words
        const sliceText = slice.join(' ');
        if (slice.length === 1 && !knownArtistNames.some((ka) => normalizeArtistExactKey(ka) === normalizeArtistExactKey(sliceText))) {
          continue;
        }
        for (const ref of matchRefs) {
          const m = doArtistNamesMatchCrossScript(sliceText, ref);
          if (!m.match) continue;
          const baseWords = stripPersianHonorificsDisplay(sliceText).split(/\s+/).filter(Boolean).length;
          if (baseWords < 1) continue;
          // Prefer matching longer Persian span (includes honorific e.g. "حاج مهدی رسولی") near the end
          const candLen = end - start;
          if (
            !bestSpan ||
            candLen > bestSpan.len ||
            (candLen === bestSpan.len && m.score > bestSpan.score)
          ) {
            bestSpan = { start, end, text: sliceText, len: candLen, score: m.score };
          }
        }
      }
    }
    if (bestSpan && bestSpan.len < work.length) {
      detectedPersianArtist = bestSpan.text;
      work.splice(bestSpan.start, bestSpan.len);
    }
  }

  return { remaining: work, detectedPersianArtist };
}

const TRANSLATION_CACHE_MAX_ENTRIES = 250;
const smartTitleTranslationCache = new Map<string, { titleFa: string; expiresAt: number }>();

export function clearSmartTitleTranslationCache(): number {
  const count = smartTitleTranslationCache.size;
  smartTitleTranslationCache.clear();
  return count;
}

export function getSmartTitleTranslationCacheSize(): number {
  const now = Date.now();
  for (const [k, v] of smartTitleTranslationCache.entries()) {
    if (v.expiresAt <= now) smartTitleTranslationCache.delete(k);
  }
  return smartTitleTranslationCache.size;
}

const SMART_TITLE_TRANSLATION_SYSTEM_INSTRUCTION = [
  'You are an expert Persian (Farsi), Arabic, Turkish, and Azerbaijani (Azeri) linguist, Finglish/transliteration restorer, and bilingual translator for Khime, a Persian audio archive featuring Shia/Islamic nohe, madahi, duas/prayers, poetry, and general music.',
  'Given a Latin-script audio track title (from a filename and/or metadata), produce the single most accurate, natural, and concise final title in Persian script (or fully vocalized Arabic script ONLY when the entire title is unmistakably an Arabic prayer/dua phrase).',
  '',
  'CRITICAL RULES:',
  '1. **DEFAULT ASSUMPTION — MOST inputs are FINGLISH / romanized PERSIAN, ARABIC, TURKISH, or AZERBAIJANI (Azeri), NOT English!** Check in this exact order before ever treating the text as English:',
  '   - **PERSIAN / ARABIC Finglish** (e.g., "Shab-e-Ashura" -> "شب عاشورا", "Ya Hossein" -> "یا حسین", "Biya Ke Mirim Karbala" -> "بیا که می‌ریم کربلا", "Delam Gerefteh" -> "دلم گرفته", "Alamdar" -> "علمدار", "Zeynab Zeynab" -> "زینب زینب", "Salam Bar Hossein" -> "سلام بر حسین", "Ey Sarban" -> "ای ساربان", "Roze" -> "روضه", "Agha" -> "آقا"): restore the exact original Persian/Arabic wording — NEVER translate Finglish words as English!',
  '   - **ARABIC DUAS / PRAYERS** (ONLY when the entire title is clearly a classical Arabic prayer/dua/ziyarat formula, e.g., "Allahumma Rabban Noor" -> "اللَّهُمَّ رَبَّ النُّورِ", "Bismillahir Rahmanir Rahim" -> "بِسْمِ اللَّهِ الرَّحْمٰنِ الرَّحِيمِ", "Ya Arhamar Rahimin" -> "يَا أَرْحَمَ الرَّاحِمِينَ"): keep Arabic script (`ي ك ة ى أ إ ؤ ئ ء`) WITH full accurate tashkeel (`َ ِ ُ ْ ّ ً ٍ ٌ ٰ` and combined shadda+vowel `َّ ِّ ُّ ّٰ`). NEVER put Arabic tashkeel on Persian titles!',
  '   - **TURKISH / AZERBAIJANI (Azeri) in Latin letters** (very common in Shia nohe/madahi): distinguish Azerbaijani (`ə/q/x`: "Mən", "Sən", "Qədər", "Ürək", "Qardaş", "Ağlaram", "Hüseyn", "Ebelfezl") from Turkish (`e/k/h`: "Ben", "Sen", "Kadar", "Yürek", "Ağlarım"). Restore accurately into natural **Persian script (خط فارسی)** preserving the original Turkish/Azeri poetic words and pronunciation: e.g., "Ya Huseyn" -> "یا حسین", "Ey Vay" -> "ای وای", "Gurban Olam" -> "قربان اولام", "Canim Feda" -> "جانیم فدا", "Kerbelaya" -> "کربلایا", "Qardaş" -> "قارداش", "Ağlaram" -> "آغلارام", "Salam Olsun" -> "سلام اولسون", "Zeyneb" -> "زینب", "Şam" -> "شام", "Gözyaşı" -> "گؤزیاشی", "Sensiz" -> "سنسیز". Map Latin diacritics accurately: `ş→ش، ç→چ، ğ→غ/گ، ı→ی، ö/ü→و/ؤ، ə→ا/ه، x→خ، q→ق، c→ج`. Never output Turkish/Azeri Latin letters.',
  '   - Handle romanization variations flexibly: omitted/swapped vowels (e/i/a/ə, o/u/oo), ezafe ("-e-", "-e", space), double letters (Abas/Abbas, Hosein/Hossein/Huseyn), digraphs ("kh/sh/ch/zh/gh/q/x"), and colloquial Persian/Azeri contractions ("mirim" -> "می‌ریم", "nemidunam" -> "نمی‌دونم", "mikham" -> "می‌خوام").',
  '   - **PURE ENGLISH titles** (ONLY when unmistakably genuine English, e.g., "The Night of Tears" -> "شب اشک‌ها", "Journey to Karbala" -> "سفر به کربلا", "Silent Prayer" -> "نیایش خاموش", "Rainy Evening" -> "عصر بارانی"): translate idiomatically and naturally into fluent Persian (never clumsy literal translation).',
  '   - **MIXED English + proper religious names** (e.g., "Lament of Zainab" -> "سوگ زینب", "Dawn of Mahdi" -> "طلوع مهدی", "Tears for Abbas" -> "اشک‌های عباس"): translate the English part to Persian and keep proper names in canonical Persian orthography (کربلا، حسین، زینب، عباس، ابوالفضل، مهدی، فاطمه، علی، عاشورا، اربعین، محرم، رمضان).',
  '2. Ignore technical filename noise (leading numbers like "01", "Track", "Final", "Master", "Audio", "Remix", channel tags) while keeping meaningful subtitles like "دمو" or "بخش دوم".',
  '3. For Persian titles, ALWAYS use Persian `ی` and `ک` (never Arabic `ي`/`ك`), standard half-space / ZWNJ (می‌روم، شب‌های، اشک‌های، بی‌قرار), and NO Arabic tashkeel.',
  '4. Do NOT leave stray Latin letters unless an unavoidable acronym.',
  '5. Output ONLY the single final title line — no quotes, no «», no markdown, no labels like "ترجمه:" or "عنوان:", no explanations.',
].join('\n');

function resolveGeminiTranslationTimeoutMs(): number {
  const raw = Number(process.env.GEMINI_TRANSLATE_TIMEOUT_MS);
  if (!Number.isFinite(raw) || raw <= 0) return 60_000;
  return Math.max(15_000, Math.min(120_000, Math.round(raw)));
}

let cachedGeminiClient: { apiKey: string; timeoutMs: number; client: GoogleGenAI } | null = null;

function getGeminiTranslationClient(apiKey: string, timeoutMs: number): GoogleGenAI {
  if (
    cachedGeminiClient &&
    cachedGeminiClient.apiKey === apiKey &&
    cachedGeminiClient.timeoutMs === timeoutMs
  ) {
    return cachedGeminiClient.client;
  }
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: timeoutMs,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  cachedGeminiClient = { apiKey, timeoutMs, client };
  return client;
}

function sanitizeTranslatedPersianTitle(raw: string): string {
  const firstLine = String(raw || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0) || '';

  return firstLine
    .replace(/^(?:عنوان\s*پیشنهادی|عنوان\s*فارسی|عنوان|ترجمه\s*فارسی|ترجمه)\s*[:：\-—]\s*/i, '')
    .replace(/^["'`«»“”*_\s]+|["'`«»“”*_\s]+$/g, '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Smart server-side English/Finglish -> Persian track title translator powered by
 * the @google/genai Interactions API with live admin-managed model, thinking level,
 * timeout, cache, and usage telemetry.
 */
export async function smartTranslateEnglishTitleToPersian(
  titleEn: string,
  opts?: {
    artistContext?: string;
    filenameHint?: string;
    bypassCache?: boolean;
    isTest?: boolean;
    overrideConfig?: GeminiAiConfig;
  },
): Promise<SmartTitleTranslationResult> {
  const cleanEn = String(titleEn || '').replace(/\s+/g, ' ').trim();
  if (!cleanEn || containsPersianScript(cleanEn) || !containsLatinScript(cleanEn)) {
    return { ok: false, reason: 'empty_or_persian' };
  }

  const config = opts?.overrideConfig || (await getEffectiveGeminiConfig());
  if (!config.enabled && !opts?.isTest) {
    return { ok: false, reason: 'disabled' };
  }

  const model = config.model || 'gemini-helium';
  const thinkingLevel = normalizeThinkingLevelForModel(model, config.thinkingLevel || 'low');
  const timeoutMs = Math.max(15_000, Math.min(120_000, Math.round(config.timeoutMs || resolveGeminiTranslationTimeoutMs())));
  const cacheTtlMs = Math.max(1, Math.min(72, config.cacheTtlHours || 6)) * 60 * 60 * 1000;

  const isOpenAi = isOpenAiModel(model);
  const apiKey = isOpenAi ? getOpenAiApiKey() : String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return {
      ok: false,
      reason: 'missing_key',
      error: isOpenAi
        ? 'کلید OPENAI_API_KEY در متغیرهای محیطی سرور تنظیم نشده است.'
        : 'کلید GEMINI_API_KEY در متغیرهای محیطی سرور تنظیم نشده است.',
    };
  }

  const artistContext = String(opts?.artistContext || '').trim();
  const safeArtistContext = artistContext && !isIgnoredArtistName(artistContext) ? artistContext : '';
  const cacheKey = `${model}::${thinkingLevel}::${safeArtistContext.toLowerCase()}::${cleanEn.toLowerCase()}`;

  if (config.cacheEnabled && !opts?.bypassCache) {
    const cached = smartTitleTranslationCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      recordGeminiTranslationUsage({
        model,
        thinkingLevel,
        sourceTitle: cleanEn,
        resultTitle: cached.titleFa,
        status: 'cache',
        durationMs: 0,
        isTest: opts?.isTest,
      });
      return { ok: true, titleFa: cached.titleFa, source: 'cache', model, durationMs: 0 };
    }
  }

  const inputParts = [
    `Source title: ${cleanEn}`,
    safeArtistContext ? `Artist/Reciter context: ${safeArtistContext}` : '',
    opts?.filenameHint && opts.filenameHint !== cleanEn ? `Raw filename context: ${opts.filenameHint}` : '',
  ].filter(Boolean);

  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | null = null;

  try {
    let cleaned = '';
    let durationMs = 0;

    if (isOpenAi) {
      const reasoningEffort =
        thinkingLevel === 'high' ? 'high' : thinkingLevel === 'medium' ? 'medium' : 'low';
      const completion = await callOpenAiChatCompletion({
        model,
        messages: [
          { role: 'system', content: SMART_TITLE_TRANSLATION_SYSTEM_INSTRUCTION },
          { role: 'user', content: inputParts.join('\n') },
        ],
        reasoningEffort,
        timeoutMs,
        customBaseUrl: config.openaiBaseUrl,
      });
      durationMs = completion.durationMs;
      cleaned = sanitizeTranslatedPersianTitle(completion.content);

      if (!cleaned || !containsPersianScript(cleaned) || cleaned.length > 160) {
        recordGeminiTranslationUsage({
          model,
          thinkingLevel,
          sourceTitle: cleanEn,
          status: 'error',
          durationMs,
          ...completion.usage,
          isTest: opts?.isTest,
          error: 'پاسخ معتبری به زبان فارسی از مدل OpenAI دریافت نشد.',
        });
        return { ok: false, reason: 'invalid_output', error: 'پاسخ معتبری به زبان فارسی از مدل OpenAI دریافت نشد.' };
      }

      if (config.cacheEnabled && !opts?.bypassCache) {
        if (smartTitleTranslationCache.size >= TRANSLATION_CACHE_MAX_ENTRIES) {
          const oldestKey = smartTitleTranslationCache.keys().next().value;
          if (oldestKey) smartTitleTranslationCache.delete(oldestKey);
        }
        smartTitleTranslationCache.set(cacheKey, {
          titleFa: cleaned,
          expiresAt: Date.now() + cacheTtlMs,
        });
      }

      recordGeminiTranslationUsage({
        model,
        thinkingLevel,
        sourceTitle: cleanEn,
        resultTitle: cleaned,
        status: 'ok',
        durationMs,
        inputTokens: completion.usage.inputTokens,
        outputTokens: completion.usage.outputTokens,
        totalTokens: completion.usage.totalTokens,
        isTest: opts?.isTest,
      });

      return { ok: true, titleFa: cleaned, source: 'openai', model, durationMs };
    }

    const execRes = await executeGeminiInteractionWithFallback({
      apiKey,
      requestedModel: model,
      requestedThinking: thinkingLevel,
      timeoutMs,
      systemInstruction: SMART_TITLE_TRANSLATION_SYSTEM_INSTRUCTION,
      input: inputParts.join('\n'),
      taskKind: 'translation',
    });
    const interaction = execRes.interaction;
    const effectiveModel = execRes.modelUsed;
    const effectiveThinking = execRes.thinkingLevelUsed;
    durationMs = execRes.durationMs;
    const rawOutput = extractInteractionText(interaction);
    cleaned = sanitizeTranslatedPersianTitle(rawOutput);

    if (!cleaned || !containsPersianScript(cleaned) || cleaned.length > 160) {
      const errDetail = !rawOutput
        ? 'پاسخ خالی از مدل دریافت شد.'
        : 'پاسخ معتبری به زبان فارسی از مدل دریافت نشد.';
      recordGeminiTranslationUsage({
        model: effectiveModel,
        thinkingLevel: effectiveThinking,
        sourceTitle: cleanEn,
        status: 'error',
        durationMs,
        isTest: opts?.isTest,
        error: errDetail,
      });
      return { ok: false, reason: 'invalid_output', error: errDetail };
    }

    if (config.cacheEnabled && !opts?.bypassCache) {
      if (smartTitleTranslationCache.size >= TRANSLATION_CACHE_MAX_ENTRIES) {
        const oldestKey = smartTitleTranslationCache.keys().next().value;
        if (oldestKey) smartTitleTranslationCache.delete(oldestKey);
      }
      smartTitleTranslationCache.set(cacheKey, {
        titleFa: cleaned,
        expiresAt: Date.now() + cacheTtlMs,
      });
    }

    recordGeminiTranslationUsage({
      model: effectiveModel,
      thinkingLevel: effectiveThinking,
      sourceTitle: cleanEn,
      resultTitle: execRes.fallbackFrom ? `${cleaned} (fallback:${execRes.fallbackFrom})` : cleaned,
      status: 'ok',
      durationMs,
      isTest: opts?.isTest,
    });

    return { ok: true, titleFa: cleaned, source: 'gemini', model: effectiveModel, durationMs };
  } catch (err) {
    const durationMs = Date.now() - started;
    const message = err instanceof Error ? err.message : String(err);
    const isTimeout = /timeout|timed out|abort/i.test(message);
    console.warn('[smartAudioMetadata] Smart title translation failed:', message);
    recordGeminiTranslationUsage({
      model,
      thinkingLevel,
      sourceTitle: cleanEn,
      status: isTimeout ? 'timeout' : 'error',
      durationMs,
      isTest: opts?.isTest,
      error: message,
    });
    return { ok: false, reason: isTimeout ? 'timeout' : 'api_error', error: message };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface SmartTranslationEligibilityResult {
  eligible: boolean;
  candidateEn?: string;
  reason?: 'has_persian_filename' | 'has_persian_metadata_title' | 'has_persian_title' | 'no_latin_candidate';
}

/**
 * Strict gate for Telegram bot smart Gemini title translation/Finglish restoration:
 * returns eligible=true ONLY when BOTH the raw filename AND the raw metadata title
 * (plus any fallback/extracted Persian title) contain zero Persian characters, and a
 * non-empty Latin-script candidate exists.
 */
export function evaluateSmartTranslationEligibility(opts: {
  filename?: string | null;
  metadataTitle?: string | null;
  fallbackTitle?: string | null;
  extractedTitleFa?: string | null;
  candidateEn?: string | null;
}): SmartTranslationEligibilityResult {
  const rawFilename = String(opts.filename || '').trim();
  const rawMetaTitle = String(opts.metadataTitle || '').trim();
  const rawFallbackTitle = String(opts.fallbackTitle || '').trim();
  const extractedFa = String(opts.extractedTitleFa || '').trim();

  if (extractedFa && containsPersianScript(extractedFa)) {
    return { eligible: false, reason: 'has_persian_title' };
  }
  if (rawFilename && containsPersianScript(rawFilename)) {
    return { eligible: false, reason: 'has_persian_filename' };
  }
  if (
    (rawMetaTitle && containsPersianScript(rawMetaTitle)) ||
    (rawFallbackTitle && containsPersianScript(rawFallbackTitle))
  ) {
    return { eligible: false, reason: 'has_persian_metadata_title' };
  }
  if (extractedFa) {
    return { eligible: false, reason: 'has_persian_title' };
  }

  const cand = String(opts.candidateEn || '').replace(/\s+/g, ' ').trim();
  if (!cand || containsPersianScript(cand) || !containsLatinScript(cand)) {
    return { eligible: false, reason: 'no_latin_candidate' };
  }
  return { eligible: true, candidateEn: cand };
}

/**
 * Convenience wrapper returning the translated Persian title or null.
 */
export async function translateTitleToPersianIfConfigured(
  titleEn: string,
  artistContext?: string,
): Promise<string | null> {
  const res = await smartTranslateEnglishTitleToPersian(titleEn, { artistContext });
  return res.ok ? res.titleFa : null;
}

export function extractBilingualTitles(opts: {
  originalName?: string;
  filename?: string;
  id3Title?: string | null;
  rawArtist?: string | null;
  knownArtistNames?: string[];
  synopsis?: string | null;
  caption?: string | null;
  hashtags?: string[];
}): ExtractedBilingualTitles {
  const originalName = String(opts.filename || opts.originalName || '').trim();
  const id3Title = String(opts.id3Title || '').trim();
  const rawArtist = String(opts.rawArtist || '').trim();
  const knownArtistNames = (opts.knownArtistNames || []).filter(Boolean);

  const synopsisText = opts.synopsis || opts.caption || undefined;
  const synopsisTitleHint = extractSynopsisTitleHint(synopsisText);

  // Also check hashtags for Persian artist equivalent of rawArtist
  let hashtagArtist: string | undefined;
  const tagList = Array.isArray(opts.hashtags) && opts.hashtags.length > 0
    ? opts.hashtags
    : [...new Set((String(opts.caption || '').match(/#[\p{L}\p{N}_]+/gu) || []).map((h) => h.trim()))];
  if (rawArtist && !containsPersianScript(rawArtist) && tagList.length > 0) {
    for (const tag of tagList) {
      const cleanTag = tag.replace(/^#/, '').replace(/_/g, ' ').trim();
      if (containsPersianScript(cleanTag) && doArtistNamesMatchCrossScript(cleanTag, rawArtist).match) {
        hashtagArtist = cleanTag;
        break;
      }
    }
  }

  const baseTokens = cleanFilenameTokens(originalName);
  const { remaining, detectedPersianArtist } = stripArtistSliceFromTokens(
    baseTokens,
    knownArtistNames,
    rawArtist,
  );

  const persianTokens = remaining.filter((t) => containsPersianScript(t));
  const latinTokens = remaining.filter((t) => containsLatinScript(t) && !containsPersianScript(t));

  const cleanedFilenameFa = persianTokens.join(' ').replace(/\s+/g, ' ').trim();
  const cleanedFilenameEn = latinTokens.join(' ').replace(/\s+/g, ' ').trim();
  const filenameMatchesArtistOnly =
    Boolean(cleanedFilenameEn) &&
    Boolean(rawArtist) &&
    doArtistNamesMatchCrossScript(cleanedFilenameEn, rawArtist).match;
  const filenameTitleEn =
    cleanedFilenameEn && !filenameMatchesArtistOnly ? cleanedFilenameEn : undefined;
  const hasPersianInFilename = containsPersianScript(originalName);
  const isFilenameEnglishOnly = Boolean(filenameTitleEn && !cleanedFilenameFa && !hasPersianInFilename);

  // Always preserve Latin/English ID3 title metadata for LRCLIB lyrics lookup
  const titleEn =
    id3Title && containsLatinScript(id3Title)
      ? id3Title.replace(/\s+/g, ' ').trim()
      : filenameTitleEn;

  // Priority for Persian title:
  // 1) Filename (user-requested source of truth for Persian title)
  // 2) Persian ID3 title tag
  // 3) Synopsis / caption title hint
  if (cleanedFilenameFa) {
    return {
      titleFa: cleanedFilenameFa,
      titleEn,
      filenameTitleEn,
      isFilenameEnglishOnly: false,
      needsPersianTitle: false,
      detectedPersianArtist: detectedPersianArtist || hashtagArtist,
      synopsisTitleHint,
    };
  }

  if (id3Title && containsPersianScript(id3Title)) {
    const cleanId3Fa = id3Title.replace(/\s+/g, ' ').trim();
    return {
      titleFa: cleanId3Fa,
      titleEn,
      filenameTitleEn,
      isFilenameEnglishOnly,
      needsPersianTitle: false,
      detectedPersianArtist: detectedPersianArtist || hashtagArtist,
      synopsisTitleHint,
    };
  }

  if (synopsisTitleHint) {
    return {
      titleFa: synopsisTitleHint,
      titleEn,
      filenameTitleEn,
      isFilenameEnglishOnly,
      needsPersianTitle: false,
      detectedPersianArtist: detectedPersianArtist || hashtagArtist,
      synopsisTitleHint,
    };
  }

  return {
    titleFa: '',
    titleEn,
    filenameTitleEn,
    isFilenameEnglishOnly,
    needsPersianTitle: true,
    detectedPersianArtist: detectedPersianArtist || hashtagArtist,
    synopsisTitleHint,
  };
}

/**
 * Split a bilingual album string (e.g. "نام فارسی | English Name" or single-script)
 * into Persian (`album`) and English (`albumEn`) fields.
 */
export function splitBilingualAlbum(raw?: string | null): { album?: string; albumEn?: string } {
  const cleaned = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return {};
  if (/^unknown\s+album$/i.test(cleaned)) return {};

  const parts = cleaned.split(/\s*[|\/]\s*|\s+-\s+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const faPart = parts.find((p) => containsPersianScript(p));
    const enPart = parts.find((p) => containsLatinScript(p) && !containsPersianScript(p));
    if (faPart || enPart) {
      return {
        ...(faPart ? { album: faPart } : {}),
        ...(enPart ? { albumEn: enPart } : {}),
      };
    }
  }

  if (containsPersianScript(cleaned)) {
    return { album: cleaned };
  }
  if (containsLatinScript(cleaned)) {
    return { albumEn: cleaned };
  }
  return { album: cleaned };
}

export function formatTelegramMetadataExtractedCard(opts: {
  fileName: string;
  meta: RichAudioMetadata;
  titleFa?: string;
  titleEn?: string;
  artistDisplay?: string;
  artistMatchedExisting?: boolean;
  genres?: string[];
  playlists?: string[];
}): string {
  const { fileName, meta, titleFa, titleEn, artistDisplay, artistMatchedExisting, genres, playlists } = opts;
  const lines: string[] = [
    '🔎 **متادیتا استخراج شد (Metadata Extracted)**',
    '',
    '📁 **اطلاعات فنی فایل:**',
    `• نام فایل: \`${fileName}\``,
    `• فرمت / حجم: ${meta.format}${meta.codec ? ` (${meta.codec})` : ''} · ${meta.sizeFormatted}`,
    `• مدت‌زمان: ${meta.durationFormatted}`,
    `• کیفیت صوتی: ${meta.bitrateKbps ? `${meta.bitrateKbps} kbps` : '—'} · ${meta.sampleRate ? `${meta.sampleRate} Hz` : '—'}${meta.channelsLabel ? ` · ${meta.channelsLabel}` : ''}`,
    '',
    '🏷 **برچسب‌های هوشمند و ID3:**',
    `• عنوان فارسی: ${titleFa ? `**${titleFa}**` : '⚠️ *نیازمند ورود عنوان فارسی*'}`,
  ];

  if (titleEn) {
    lines.push(`• عنوان انگلیسی: \`${titleEn}\``);
  }
  if (artistDisplay && !isIgnoredArtistName(artistDisplay)) {
    lines.push(`• هنرمند / مداح: **${artistDisplay}**${artistMatchedExisting ? ' ✅ _(متصل به هنرمند موجود)_' : ''}`);
  } else if (meta.id3Artist) {
    lines.push(`• هنرمند تگ فایل: \`${meta.id3Artist}\``);
  } else {
    lines.push('• هنرمند / مداح: ⚠️ *نامشخص*');
  }
  if (meta.album) lines.push(`• آلبوم: ${meta.album}`);
  if (meta.created_date) lines.push(`• تاریخ انتشار (Release): ${meta.created_date}`);
  else if (meta.year) lines.push(`• سال: ${meta.year}`);
  if (meta.trackLabel) lines.push(`• شماره قطعه: ${meta.trackLabel}`);
  lines.push(`• کاور: ${meta.hasCover ? '✅ موجود در فایل' : '⚠️ ندارد'}`);
  if (genres && genres.length > 0) lines.push(`• سبک (ژانر): ${genres.join('، ')}`);
  if (playlists && playlists.length > 0) lines.push(`• پلی‌لیست: ${playlists.join('، ')}`);
  if (meta.lyricsHint) lines.push('• متن شعر (Lyrics): ✅ استخراج‌شده از تگ فایل');

  return lines.join('\n');
}
