/**
 * Adaptive, word-boundary-aware smart Persian search & scoring engine.
 * Shared across /api/search, /api/search/meili, /api/search/lyrics, and artist search.
 *
 * Key guarantees:
 * 1. Normalizes Arabic/Persian character variants, diacritics, punctuation, and ZWNJ.
 * 2. Merges split Persian affixes ("می زنی" / "می‌زنی" -> "میزنی") and detects
 *    adjacent-token mis-spaces ("یاحسین" <-> "یا حسین") without arbitrary mid-word matches.
 * 3. Recognizes optional media descriptor words ("نماهنگ", "مداحی", "نوحه", "کلیپ", ...)
 *    so "نماهنگ بزن که خوب می‌زنی" finds "بزن که خوب می‌زنی" effortlessly.
 * 4. Strictly enforces token/word boundaries (e.g. "ایران" never matches "آی" or "ای آی",
 *    "یار" never matches "بسیار" or "ای آر").
 * 5. Filters out irrelevant low-score hits and ranks exact phrase / full-token matches first.
 */

const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;

/** Media / type descriptor words that users often prepend or append to a track title */
export const MEDIA_DESCRIPTOR_WORDS = new Set([
  'نماهنگ',
  'موزیک',
  'ویدیو',
  'ویدئو',
  'موزیکویدیو',
  'موزیکویدئو',
  'کلیپ',
  'مداحی',
  'نوحه',
  'روضه',
  'نوا',
  'آهنگ',
  'اهنگ',
  'صوتی',
  'تصویری',
  'جدید',
  'دانلود',
  'پخش',
  'کامل',
  'اصلی',
  'زنده',
  'مراسم',
  'هیئت',
  'هییت',
  'هیت',
  'فایل',
  'ترک',
  'تراک',
  'شعر',
  'متن',
  'لیریکس',
  'مناجات',
  'شور',
  'واحد',
  'زمینه',
  'سنگین',
  'تک',
  'دمام',
  'سینهزنی',
  'mp3',
  'video',
  'audio',
  'clip',
  'track',
  'live',
  'new',
  'download',
  'lyrics',
]);

/** Common Persian function/stop words (kept for phrase matching, weighted lightly) */
export const PERSIAN_STOP_WORDS = new Set([
  'و', 'که', 'از', 'به', 'در', 'با', 'را', 'تا', 'بر', 'بی', 'هم', 'این', 'آن', 'اون',
  'من', 'تو', 'ما', 'شما', 'او', 'آنها', 'اونا', 'چه', 'کی', 'هر', 'یک', 'یه', 'شد',
  'است', 'بود', 'هست', 'شدن', 'شود', 'کند', 'کن', 'اگر', 'اگه', 'ولی', 'اما', 'برای',
  'روی', 'توی', 'پیش', 'پس', 'اگرچه', 'چون', 'the', 'of', 'and', 'in', 'to', 'a',
]);

/** Persian verbal/nominal prefixes that often get separated by space/ZWNJ */
const PERSIAN_MERGE_PREFIXES = new Set([
  'می', 'نمی', 'بی', 'هم', 'نا', 'یا', 'ابا', 'ابو', 'اهل', 'ای',
]);

/** Persian plural/possessive suffixes that often get separated by space/ZWNJ */
const PERSIAN_MERGE_SUFFIXES = new Set([
  'ها', 'های', 'هایم', 'هایت', 'هایش', 'هایمان', 'هایتان', 'هایشان',
  'تر', 'ترین', 'ام', 'ات', 'اش', 'یم', 'ید', 'ند', 'ای', 'امان', 'اتان', 'اشان',
  'مان', 'تان', 'شان', 'را', 'ان',
]);

/** Short safe inflectional endings allowed on Persian whole words (>= 3 chars root) */
const ALLOWED_PERSIAN_SUFFIXES = [
  'هایمان', 'هایتان', 'هایشان', 'هایم', 'هایت', 'هایش',
  'ترین', 'های', 'ها', 'ان', 'یان', 'ام', 'ات', 'اش', 'یم', 'ید', 'ند', 'تر', 'ای', 'م', 'ت', 'ش', 'ی',
];

export function normalizeSmartText(raw: string): string {
  return String(raw || '')
    .replace(ARABIC_DIACRITICS_RE, '')
    .replace(/[\u064A\u0649\u06D2]/g, 'ی') // Arabic yeh variants -> Persian ی
    .replace(/\u0643/g, 'ک') // Arabic kaf -> Persian ک
    .replace(/[\u0629\u06C0]/g, 'ه') // teh marbuta / heh with yeh -> ه
    .replace(/[\u0622\u0623\u0625\u0671]/g, 'ا') // alef variants -> ا (safe because we use word boundaries)
    .replace(/\u0624/g, 'و')
    .replace(/\u0626/g, 'ی')
    .replace(/[\u200C-\u200F\uFEFF]/g, ' ') // ZWNJ & bidi marks -> space
    .replace(/[.,،؛:!?؟«»"'`()[\]{}\-–—_/\\|+*=~@#$%^&<>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .trim();
}

/** Merge separated Persian prefix/suffix tokens: ["می", "زنی"] -> ["میزنی"] */
export function mergePersianAffixes(rawTokens: string[]): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < rawTokens.length) {
    const cur = rawTokens[i];
    const next = rawTokens[i + 1];

    // e.g. "می" + "زنی" => "میزنی", "نمی" + "شه" => "نمیشه"
    if (next && PERSIAN_MERGE_PREFIXES.has(cur) && next.length >= 2) {
      out.push(cur + next);
      i += 2;
      continue;
    }

    // e.g. "گل" + "های" => "گلهای", "شب" + "ها" => "شبها"
    if (next && cur.length >= 2 && PERSIAN_MERGE_SUFFIXES.has(next) && !PERSIAN_STOP_WORDS.has(cur)) {
      // Only attach nominal suffixes to nouns/verbs when not "را" or standalone particle
      if (next !== 'را' && next !== 'ای') {
        out.push(cur + next);
        i += 2;
        continue;
      }
    }

    out.push(cur);
    i += 1;
  }
  return out;
}

export function tokenizeSmartText(raw: string): {
  norm: string;
  rawTokens: string[];
  mergedTokens: string[];
  compact: string;
} {
  const norm = normalizeSmartText(raw);
  if (!norm) return { norm: '', rawTokens: [], mergedTokens: [], compact: '' };
  const rawTokens = norm.split(' ').filter(Boolean);
  const mergedTokens = mergePersianAffixes(rawTokens);
  const compact = norm.replace(/\s+/g, '');
  return { norm, rawTokens, mergedTokens, compact };
}

export type ParsedSmartQuery = {
  raw: string;
  norm: string;
  rawTokens: string[];
  mergedTokens: string[];
  /** Descriptor words stripped from query (e.g. "نماهنگ") */
  descriptors: string[];
  /** Core query words excluding optional descriptors (falls back to all tokens if query was only descriptors) */
  coreTokens: string[];
  /** Significant (non-stopword) core tokens */
  significantTokens: string[];
  /** Normalized phrase of core tokens */
  corePhrase: string;
  /** Compact (space-free) core phrase for mis-space detection */
  coreCompact: string;
  /** Normalized full phrase */
  fullCompact: string;
  /** Whether descriptors were stripped from the original query */
  strippedDescriptors: boolean;
};

export function parseSmartQuery(rawQuery: string): ParsedSmartQuery {
  const { norm, rawTokens, mergedTokens, compact } = tokenizeSmartText(rawQuery);
  if (!norm || rawTokens.length === 0) {
    return {
      raw: rawQuery,
      norm: '',
      rawTokens: [],
      mergedTokens: [],
      descriptors: [],
      coreTokens: [],
      significantTokens: [],
      corePhrase: '',
      coreCompact: '',
      fullCompact: '',
      strippedDescriptors: false,
    };
  }

  // Detect optional leading/trailing or standalone media descriptors when core content remains
  const descriptors: string[] = [];
  const candidateCore: string[] = [];

  for (const tok of mergedTokens) {
    if (MEDIA_DESCRIPTOR_WORDS.has(tok)) {
      descriptors.push(tok);
    } else {
      candidateCore.push(tok);
    }
  }

  // Also check 2-word descriptor "موزیک ویدیو" / "سینه زنی"
  const filteredCore: string[] = [];
  for (let i = 0; i < candidateCore.length; i += 1) {
    const a = candidateCore[i];
    const b = candidateCore[i + 1];
    if (a === 'سینه' && b === 'زنی') {
      descriptors.push('سینه زنی');
      i += 1;
      continue;
    }
    filteredCore.push(a);
  }

  const useCore = filteredCore.length > 0 && descriptors.length > 0;
  const coreTokens = useCore ? filteredCore : mergedTokens;
  const sig = coreTokens.filter((t) => !PERSIAN_STOP_WORDS.has(t) && t.length >= 2);
  const significantTokens = sig.length > 0 ? sig : coreTokens.filter((t) => t.length >= 2);

  // Also construct corePhrase from raw tokens (minus descriptor words) so exact phrase matching works with original spacing
  const rawCore = useCore
    ? rawTokens.filter((t) => !MEDIA_DESCRIPTOR_WORDS.has(t))
    : rawTokens;
  const corePhrase = (rawCore.length > 0 ? rawCore : coreTokens).join(' ');
  const coreCompact = coreTokens.join('');

  return {
    raw: rawQuery,
    norm,
    rawTokens,
    mergedTokens,
    descriptors: useCore ? descriptors : [],
    coreTokens,
    significantTokens: significantTokens.length > 0 ? significantTokens : coreTokens,
    corePhrase,
    coreCompact,
    fullCompact: compact,
    strippedDescriptors: useCore,
  };
}

/**
 * Checks whether a single query token matches a single candidate word strictly by whole-word
 * or valid Persian inflection (never random substring like "یار" inside "بسیار" or "ایران" inside "آی").
 */
export function matchTokenToWord(queryTok: string, word: string): number {
  if (!queryTok || !word) return 0;
  if (queryTok === word) return 1.0;

  // Short tokens (<= 2 chars): exact word match only!
  if (queryTok.length <= 2) return 0;

  // 3-char tokens (e.g. "یار", "عشق", "دلـ"): exact OR very short valid possessive/plural suffix
  if (queryTok.length === 3) {
    if (word.startsWith(queryTok)) {
      const rest = word.slice(queryTok.length);
      if (rest === 'م' || rest === 'ت' || rest === 'ش' || rest === 'ی' || rest === 'ان' || rest === 'ها' || rest === 'های' || rest === 'ام' || rest === 'ات' || rest === 'اش') {
        return 0.85;
      }
    }
    return 0;
  }

  // Tokens >= 4 chars (e.g. "ایران", "حسین", "کربلا"):
  // Allow valid Persian inflectional suffixes (e.g. "ایرانی", "ایرانیان", "ایرانم", "کربلایی")
  if (word.startsWith(queryTok)) {
    const rest = word.slice(queryTok.length);
    if (ALLOWED_PERSIAN_SUFFIXES.includes(rest) || (rest.length <= 3 && /^(ی|م|ت|ش|ان|ها|ام|ات|اش|یم|ید|ند|یه|یی|ین)$/.test(rest))) {
      return 0.88;
    }
    return 0;
  }

  // Reverse inflection check: user typed inflected form ("ایرانی" vs "ایران") only if root >= 4
  if (queryTok.startsWith(word) && word.length >= 4) {
    const rest = queryTok.slice(word.length);
    if (ALLOWED_PERSIAN_SUFFIXES.includes(rest)) {
      return 0.8;
    }
  }

  return 0;
}

/**
 * Checks whether a single query token appears as a valid word OR exact concatenation
 * of 2-3 consecutive words in candidate (e.g. query "یاحسین" matches ["یا", "حسین"]).
 */
export function matchTokenInWords(
  queryTok: string,
  words: string[],
  mergedWords: string[],
): { matched: boolean; quality: number; wordIndex: number } {
  let bestQuality = 0;
  let bestIdx = -1;

  for (let i = 0; i < mergedWords.length; i += 1) {
    const q = matchTokenToWord(queryTok, mergedWords[i]);
    if (q > bestQuality) {
      bestQuality = q;
      bestIdx = i;
      if (q === 1.0) return { matched: true, quality: 1.0, wordIndex: i };
    }
  }

  for (let i = 0; i < words.length; i += 1) {
    const q = matchTokenToWord(queryTok, words[i]);
    if (q > bestQuality) {
      bestQuality = q;
      bestIdx = i;
      if (q === 1.0) return { matched: true, quality: 1.0, wordIndex: i };
    }
  }

  // Mis-space detection: adjacent 2 or 3 words concatenated equal queryTok
  // e.g. query "میزنی" matches ["می", "زنی"], query "یاحسین" matches ["یا", "حسین"]
  if (queryTok.length >= 4) {
    for (let i = 0; i < words.length; i += 1) {
      let joined = words[i];
      for (let span = 1; span <= 2 && i + span < words.length; span += 1) {
        joined += words[i + span];
        if (joined === queryTok) {
          return { matched: true, quality: 0.96, wordIndex: i };
        }
        if (joined.length > queryTok.length + 2) break;
      }
    }
  }

  if (bestQuality > 0) {
    return { matched: true, quality: bestQuality, wordIndex: bestIdx };
  }
  return { matched: false, quality: 0, wordIndex: -1 };
}

/**
 * Checks whether a sequence of query tokens matches as an exact contiguous phrase inside
 * the candidate word sequence (also allowing merged ZWNJ / adjacent mis-space).
 */
export function hasWholePhraseMatch(
  phraseNorm: string,
  phraseCompact: string,
  candNorm: string,
  candWords: string[],
  candMerged: string[],
): boolean {
  if (!phraseNorm || !candNorm) return false;

  // Exact word-bounded substring match on normalized text
  const paddedCand = ` ${candNorm} `;
  const paddedPhrase = ` ${phraseNorm} `;
  if (paddedCand.includes(paddedPhrase)) return true;

  // Exact match on merged-affix representation ("می زنی" == "می‌زنی" == "میزنی")
  const mergedStr = ` ${candMerged.join(' ')} `;
  const queryMergedStr = ` ${mergePersianAffixes(phraseNorm.split(' ')).join(' ')} `;
  if (queryMergedStr.trim().length >= 2 && mergedStr.includes(queryMergedStr)) return true;

  // Sliding window compact match for mis-spaces (e.g. "بزنکه خوب میزنی" vs "بزن که خوب میزنی")
  if (phraseCompact.length >= 4) {
    for (let i = 0; i < candWords.length; i += 1) {
      let buf = '';
      for (let j = i; j < candWords.length && buf.length < phraseCompact.length + 4; j += 1) {
        buf += candWords[j];
        if (buf === phraseCompact) return true;
      }
    }
  }

  return false;
}

/**
 * Tiny bounded Levenshtein distance for forgiving genuine 1-char typos on LONG words (>= 5 chars)
 * ONLY when word length is similar (prevents "ایران" ever matching "آی" or "یار" matching "بر").
 */
export function isCloseTypo(a: string, b: string): boolean {
  if (a.length < 5 || b.length < 5) return false;
  if (Math.abs(a.length - b.length) > 1) return false;
  const maxDist = a.length >= 7 ? 2 : 1;
  const m = a.length;
  const n = b.length;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;
  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDist) return false;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n] <= maxDist;
}

export type FieldScoreResult = {
  score: number;
  exactPhrase: boolean;
  matchedCoreCount: number;
  matchedSignificantCount: number;
  typoUsed: boolean;
};

/**
 * Scores a single text field (e.g., title, artist, album, lyric line) against a ParsedSmartQuery.
 */
export function scoreFieldAgainstQuery(
  rawText: string,
  parsed: ParsedSmartQuery,
  options?: { allowTypo?: boolean },
): FieldScoreResult {
  const zero: FieldScoreResult = {
    score: 0,
    exactPhrase: false,
    matchedCoreCount: 0,
    matchedSignificantCount: 0,
    typoUsed: false,
  };
  if (!parsed.norm || !rawText) return zero;

  const cand = tokenizeSmartText(rawText);
  if (!cand.norm) return zero;

  // 1. Exact full match
  if (cand.norm === parsed.norm || cand.compact === parsed.fullCompact) {
    return {
      score: 400,
      exactPhrase: true,
      matchedCoreCount: parsed.coreTokens.length,
      matchedSignificantCount: parsed.significantTokens.length,
      typoUsed: false,
    };
  }

  // 2. Exact core match (handles "نماهنگ بزن که خوب می‌زنی" == "بزن که خوب میزنی")
  if (
    parsed.coreCompact.length >= 2 &&
    (cand.norm === parsed.corePhrase || cand.compact === parsed.coreCompact)
  ) {
    return {
      score: 360,
      exactPhrase: true,
      matchedCoreCount: parsed.coreTokens.length,
      matchedSignificantCount: parsed.significantTokens.length,
      typoUsed: false,
    };
  }

  // 3. Whole-phrase match inside field
  const exactPhrase =
    hasWholePhraseMatch(parsed.norm, parsed.fullCompact, cand.norm, cand.rawTokens, cand.mergedTokens) ||
    (parsed.strippedDescriptors &&
      hasWholePhraseMatch(parsed.corePhrase, parsed.coreCompact, cand.norm, cand.rawTokens, cand.mergedTokens));

  // 4. Token-by-token whole-word matching
  let matchedCoreCount = 0;
  let qualitySum = 0;
  let matchedSignificantCount = 0;
  let typoUsed = false;
  const positions: number[] = [];

  for (const tok of parsed.coreTokens) {
    const m = matchTokenInWords(tok, cand.rawTokens, cand.mergedTokens);
    if (m.matched) {
      matchedCoreCount += 1;
      qualitySum += m.quality;
      if (parsed.significantTokens.includes(tok)) matchedSignificantCount += 1;
      if (m.wordIndex >= 0) positions.push(m.wordIndex);
    } else if (options?.allowTypo !== false && tok.length >= 5) {
      // Strictly bounded typo fallback for genuinely long misspelled Persian words
      const typoHit = cand.mergedTokens.find((w) => isCloseTypo(tok, w)) || cand.rawTokens.find((w) => isCloseTypo(tok, w));
      if (typoHit) {
        matchedCoreCount += 1;
        qualitySum += 0.65;
        if (parsed.significantTokens.includes(tok)) matchedSignificantCount += 1;
        typoUsed = true;
      }
    }
  }

  if (matchedCoreCount === 0 && !exactPhrase) return zero;

  const coreRatio = parsed.coreTokens.length > 0 ? matchedCoreCount / parsed.coreTokens.length : 0;
  const sigRatio =
    parsed.significantTokens.length > 0
      ? matchedSignificantCount / parsed.significantTokens.length
      : coreRatio;

  let score = 0;
  if (exactPhrase) {
    score += 240;
  }

  // Order bonus when matched words appear in query order
  let inOrderBonus = 0;
  if (positions.length >= 2) {
    let ordered = true;
    for (let i = 1; i < positions.length; i += 1) {
      if (positions[i] < positions[i - 1]) {
        ordered = false;
        break;
      }
    }
    if (ordered) inOrderBonus = 28;
  }

  score += qualitySum * 32 + inOrderBonus;
  if (coreRatio === 1) score += 90;
  else if (sigRatio === 1) score += 65;
  else if (sigRatio >= 0.75) score += 35;

  // Penalize typo-only matches so exact word matches always rank far above them
  if (typoUsed && !exactPhrase) score -= 35;

  return {
    score: Math.max(0, Math.round(score)),
    exactPhrase,
    matchedCoreCount,
    matchedSignificantCount,
    typoUsed,
  };
}

export type TrackSearchMatch = {
  score: number;
  exactPhrase: boolean;
  matchedCoreTokens: number;
  totalCoreTokens: number;
  isStrong: boolean;
};

/**
 * Evaluates a track (title, titleEn, artist, album, category, genres, name) against a parsed query.
 * Returns score = 0 if irrelevant (so irrelevant items are NEVER returned!).
 */
export function scoreTrackAgainstQuery(
  track: Record<string, unknown>,
  parsed: ParsedSmartQuery,
): TrackSearchMatch {
  const zero: TrackSearchMatch = {
    score: 0,
    exactPhrase: false,
    matchedCoreTokens: 0,
    totalCoreTokens: parsed.coreTokens.length,
    isStrong: false,
  };
  if (!parsed.norm) return zero;

  const title = String(track.title || '');
  const name = String(track.name || '');
  const titleEn = String(track.titleEn || '');
  const artist = String(track.artist || '');
  const album = String(track.album || '');
  const category = String(track.category || '');
  const genres = Array.isArray(track.genres) ? track.genres.map(String).join(' ') : '';

  const sTitle = scoreFieldAgainstQuery(title, parsed);
  const sName = name && name !== title ? scoreFieldAgainstQuery(name, parsed) : { ...sTitle, score: 0 };
  const sTitleEn = titleEn ? scoreFieldAgainstQuery(titleEn, parsed) : { score: 0, exactPhrase: false, matchedCoreCount: 0, matchedSignificantCount: 0, typoUsed: false };
  const sArtist = scoreFieldAgainstQuery(artist, parsed);
  const sAlbum = scoreFieldAgainstQuery(album, parsed);

  // Combined metadata check (e.g. user types "کربلایی نریمان حسین جان" = artist + title!)
  const combinedRaw = [title, titleEn, artist, album].filter(Boolean).join(' ');
  const combinedCand = tokenizeSmartText(combinedRaw);

  let combinedMatchedCore = 0;
  let combinedMatchedSig = 0;
  let combinedQuality = 0;
  for (const tok of parsed.coreTokens) {
    const m = matchTokenInWords(tok, combinedCand.rawTokens, combinedCand.mergedTokens);
    if (m.matched) {
      combinedMatchedCore += 1;
      combinedQuality += m.quality;
      if (parsed.significantTokens.includes(tok)) combinedMatchedSig += 1;
    } else if (tok.length >= 5) {
      const typoHit =
        combinedCand.mergedTokens.find((w) => isCloseTypo(tok, w)) ||
        combinedCand.rawTokens.find((w) => isCloseTypo(tok, w));
      if (typoHit) {
        combinedMatchedCore += 1;
        combinedQuality += 0.6;
        if (parsed.significantTokens.includes(tok)) combinedMatchedSig += 1;
      }
    }
  }

  const sigCount = parsed.significantTokens.length;
  const coreCount = parsed.coreTokens.length;

  // Relevance gate: avoid returning unrelated tracks!
  const bestSingleExact = sTitle.exactPhrase || sName.exactPhrase || sTitleEn.exactPhrase || sArtist.exactPhrase || sAlbum.exactPhrase;
  const allSigMatched = sigCount > 0 && combinedMatchedSig === sigCount;
  const strongSigCoverage = sigCount >= 3 && combinedMatchedSig >= Math.ceil(sigCount * 0.67);
  const twoWordPartialAllowed = false; // For 2-word queries, require BOTH significant words or exact phrase

  if (!bestSingleExact && !allSigMatched && !strongSigCoverage && !twoWordPartialAllowed) {
    // Allow single-word exact title/artist/album match even if 1 descriptor was extra
    if (sigCount === 1 && combinedMatchedSig === 1) {
      // pass
    } else {
      return zero;
    }
  }

  // Weight field scores
  let score =
    Math.max(sTitle.score, sName.score) * 1.4 +
    sTitleEn.score * 1.15 +
    sArtist.score * 1.1 +
    sAlbum.score * 0.85;

  // Combined cross-field score (when query spans artist + title)
  if (score === 0 || (allSigMatched && Math.max(sTitle.score, sArtist.score, sAlbum.score) < 120)) {
    score = Math.max(score, Math.round(combinedQuality * 45 + (combinedMatchedCore === coreCount ? 110 : 50)));
  }

  // Slight bonus if stripped descriptor (e.g. "نماهنگ" / "مداحی" / "نوحه") actually matches category/genre/title
  if (parsed.descriptors.length > 0) {
    const metaDescNorm = normalizeSmartText(`${title} ${name} ${category} ${genres}`);
    for (const d of parsed.descriptors) {
      if (metaDescNorm.includes(d)) score += 12;
    }
  }

  // Require a sensible minimum score so noise never sneaks in
  if (score < 32) return zero;

  return {
    score: Math.round(score),
    exactPhrase: bestSingleExact,
    matchedCoreTokens: combinedMatchedCore,
    totalCoreTokens: coreCount,
    isStrong: bestSingleExact || allSigMatched,
  };
}

/**
 * Highlights whole matched query tokens inside original Persian text without breaking characters
 * or highlighting arbitrary mid-word fragments (e.g. "ایران" highlights only "ایران", never "ای" or "آی").
 */
export function highlightWholeTokensPersian(text: string, tokens: string[]): string {
  const clean = String(text || '').trim();
  if (!clean) return '';
  const validTokens = Array.from(new Set(tokens.filter((t) => t.length >= 2))).slice(0, 8);
  if (validTokens.length === 0) return clean;

  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const buildFuzzy = (tok: string) =>
    esc(tok)
      .replace(/ی/g, '[یيئ]')
      .replace(/ک/g, '[کك]')
      .replace(/ه/g, '[هةۀ]')
      .replace(/ا/g, '[اآأإٱ]');

  // Match whole word boundaries using Unicode letter/number lookarounds
  // Allow optional short Persian suffix for tokens >= 3 chars so "ایران" highlights "ایرانی" cleanly
  const patterns = validTokens
    .sort((a, b) => b.length - a.length)
    .map((tok) => {
      const base = buildFuzzy(tok);
      // If token could be split by space/ZWNJ (e.g. "میزنی" -> "می‌زنی")
      let pattern = base;
      for (const prefix of PERSIAN_MERGE_PREFIXES) {
        if (tok.startsWith(prefix) && tok.length > prefix.length + 1) {
          const rest = tok.slice(prefix.length);
          pattern = `(?:${buildFuzzy(prefix)}[\\s\\u200c]*${buildFuzzy(rest)}|${base})`;
          break;
        }
      }
      const suffix =
        tok.length >= 4
          ? '(?:هایمان|هایتان|هایشان|هایم|هایت|هایش|ترین|های|ها|ان|یان|ام|ات|اش|یم|ید|ند|تر|ای|یی|یه|م|ت|ش|ی)?'
          : tok.length === 3
            ? '(?:ان|ها|های|ام|ات|اش|م|ت|ش|ی)?'
            : '';
      return `(?<![\\p{L}\\p{N}])(${pattern}${suffix})(?![\\p{L}\\p{N}])`;
    });

  try {
    const re = new RegExp(patterns.join('|'), 'giu');
    return clean.replace(re, (match) => `<mark>${match}</mark>`);
  } catch {
    return clean;
  }
}
