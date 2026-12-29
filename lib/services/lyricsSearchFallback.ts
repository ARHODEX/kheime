import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { catalogPathFromLyricsClientInput } from '../../src/shared/lyricsPath';
import type { LyricsDoc, LyricsEntry } from './lyricsStore';
import {
  hasWholePhraseMatch,
  highlightWholeTokensPersian,
  isCloseTypo,
  matchTokenInWords,
  normalizeSmartText,
  parseSmartQuery,
  tokenizeSmartText,
} from './smartPersianSearch';

export type LocalLyricsSearchHit = {
  id: string;
  path: string;
  title: string;
  artist: string;
  coverUrl: string;
  matchedTimeSec: number | null;
  _formatted: {
    lyrics: string;
    title?: string;
  };
  score: number;
};

const LRC_TIMESTAMP_RE = /\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g;

export function normalizePersianSearchText(raw: string): string {
  return normalizeSmartText(raw);
}

type PreparedLyricsLine = {
  raw: string;
  norm: string;
  rawTokens: string[];
  mergedTokens: string[];
  timeSec: number | null;
};

type PreparedLyricsRecord = {
  path: string;
  title: string;
  titleNorm: string;
  titleRawTokens: string[];
  titleMergedTokens: string[];
  artist: string;
  artistNorm: string;
  artistRawTokens: string[];
  artistMergedTokens: string[];
  coverUrl: string;
  fullLyricsNorm: string;
  fullLyricsRawTokens: string[];
  fullLyricsMergedTokens: string[];
  lines: PreparedLyricsLine[];
};

let cachedSignature = '';
let cachedAt = 0;
let preparedRecords: PreparedLyricsRecord[] = [];
const PREPARE_TTL_MS = 15_000;

function extractLines(entry: LyricsEntry | undefined): PreparedLyricsLine[] {
  if (!entry) return [];
  const out: PreparedLyricsLine[] = [];

  if (Array.isArray(entry.syncedLines) && entry.syncedLines.length > 0) {
    for (const ln of entry.syncedLines) {
      const raw = String(ln?.text || '').replace(LRC_TIMESTAMP_RE, '').trim();
      if (!raw) continue;
      const tok = tokenizeSmartText(raw);
      if (!tok.norm) continue;
      out.push({
        raw,
        norm: tok.norm,
        rawTokens: tok.rawTokens,
        mergedTokens: tok.mergedTokens,
        timeSec: typeof ln.time === 'number' && Number.isFinite(ln.time) ? Math.max(0, ln.time) : null,
      });
    }
  }

  if (out.length === 0 && typeof entry.text === 'string' && entry.text.trim()) {
    for (const rawLine of entry.text.split(/\r?\n/)) {
      const raw = rawLine.replace(LRC_TIMESTAMP_RE, '').trim();
      if (!raw) continue;
      const tok = tokenizeSmartText(raw);
      if (!tok.norm) continue;
      out.push({
        raw,
        norm: tok.norm,
        rawTokens: tok.rawTokens,
        mergedTokens: tok.mergedTokens,
        timeSec: null,
      });
    }
  }
  return out;
}

async function getPreparedRecords(
  store: MontiboxDataStore,
  musicIndex: Record<string, unknown>[],
  loadLyricsDocFn?: () => Promise<LyricsDoc>,
): Promise<PreparedLyricsRecord[]> {
  const doc = loadLyricsDocFn
    ? await loadLyricsDocFn()
    : ((await store.loadAppDocument<LyricsDoc>('lyrics')) || { entries: {} });
  const entries = doc?.entries || {};
  const entryCount = Object.keys(entries).length;
  const sig = `${musicIndex.length}:${entryCount}`;
  const now = Date.now();
  if (preparedRecords.length > 0 && cachedSignature === sig && now - cachedAt < PREPARE_TTL_MS) {
    return preparedRecords;
  }

  const next: PreparedLyricsRecord[] = [];
  for (const track of musicIndex) {
    const rawPath = String(track.path || '').trim();
    if (!rawPath) continue;
    const canonPath = catalogPathFromLyricsClientInput(rawPath) || rawPath;
    const entry = entries[canonPath] || entries[rawPath];
    const lines = extractLines(entry);
    if (lines.length === 0) continue;

    const title = String(track.title || track.name || '');
    const artist = String(track.artist || '');
    const tTok = tokenizeSmartText(title);
    const aTok = tokenizeSmartText(artist);
    const fullLyricsRawTokens: string[] = [];
    const fullLyricsMergedTokens: string[] = [];
    for (const ln of lines) {
      fullLyricsRawTokens.push(...ln.rawTokens);
      fullLyricsMergedTokens.push(...ln.mergedTokens);
    }

    next.push({
      path: rawPath,
      title,
      titleNorm: tTok.norm,
      titleRawTokens: tTok.rawTokens,
      titleMergedTokens: tTok.mergedTokens,
      artist,
      artistNorm: aTok.norm,
      artistRawTokens: aTok.rawTokens,
      artistMergedTokens: aTok.mergedTokens,
      coverUrl: String(track.coverUrl || `/api/cover?file=${encodeURIComponent(rawPath)}`),
      fullLyricsNorm: lines.map((l) => l.norm).join(' '),
      fullLyricsRawTokens,
      fullLyricsMergedTokens,
      lines,
    });
  }

  cachedSignature = sig;
  cachedAt = now;
  preparedRecords = next;
  return preparedRecords;
}

export async function searchLyricsLocally(params: {
  query: string;
  limit?: number;
  offset?: number;
  store: MontiboxDataStore;
  musicIndex: Record<string, unknown>[];
  loadLyricsDoc?: () => Promise<LyricsDoc>;
}): Promise<{ hits: LocalLyricsSearchHit[]; total: number }> {
  const parsed = parseSmartQuery(params.query);
  if (!parsed.norm || parsed.coreTokens.length === 0) {
    return { hits: [], total: 0 };
  }

  const coreTokens = parsed.coreTokens;
  const sigTokens = parsed.significantTokens;
  const highlightTokens = Array.from(new Set([...parsed.rawTokens.filter((t) => t.length >= 2), ...coreTokens]));

  const records = await getPreparedRecords(params.store, params.musicIndex, params.loadLyricsDoc);
  const scored: LocalLyricsSearchHit[] = [];

  for (const rec of records) {
    // 1. Check whole-phrase match in lyrics (strict word boundaries + ZWNJ/mis-space merging)
    const hasExactPhraseInLyrics =
      hasWholePhraseMatch(
        parsed.corePhrase,
        parsed.coreCompact,
        rec.fullLyricsNorm,
        rec.fullLyricsRawTokens,
        rec.fullLyricsMergedTokens,
      ) ||
      (parsed.norm !== parsed.corePhrase &&
        hasWholePhraseMatch(
          parsed.norm,
          parsed.fullCompact,
          rec.fullLyricsNorm,
          rec.fullLyricsRawTokens,
          rec.fullLyricsMergedTokens,
        ));

    const hasExactPhraseInTitle =
      hasWholePhraseMatch(
        parsed.corePhrase,
        parsed.coreCompact,
        rec.titleNorm,
        rec.titleRawTokens,
        rec.titleMergedTokens,
      );

    // 2. Score every lyric line strictly by WHOLE WORDS (never arbitrary character substrings!)
    let bestLineIdx = -1;
    let bestLineScore = -1;
    let bestLineMatchedSig = 0;

    for (let i = 0; i < rec.lines.length; i += 1) {
      const ln = rec.lines[i];
      let lineScore = 0;
      let lineExact = false;

      if (
        hasWholePhraseMatch(
          parsed.corePhrase,
          parsed.coreCompact,
          ln.norm,
          ln.rawTokens,
          ln.mergedTokens,
        )
      ) {
        lineScore += 220;
        lineExact = true;
      }

      let hitsInLine = 0;
      let sigHitsInLine = 0;
      let qualitySum = 0;
      for (const tok of coreTokens) {
        const m = matchTokenInWords(tok, ln.rawTokens, ln.mergedTokens);
        if (m.matched) {
          hitsInLine += 1;
          qualitySum += m.quality;
          if (sigTokens.includes(tok)) sigHitsInLine += 1;
        }
      }

      if (!lineExact && hitsInLine === 0) continue;

      if (!lineExact) {
        lineScore += Math.round(qualitySum * 28);
        if (hitsInLine === coreTokens.length) lineScore += 65;
        else if (sigHitsInLine === sigTokens.length && sigTokens.length > 0) lineScore += 45;
      }

      if (lineScore > bestLineScore) {
        bestLineScore = lineScore;
        bestLineIdx = i;
        bestLineMatchedSig = sigHitsInLine;
      }
    }

    // 3. Check whole-word coverage across full track (title + artist + lyrics)
    const combinedRaw = [...rec.titleRawTokens, ...rec.artistRawTokens, ...rec.fullLyricsRawTokens];
    const combinedMerged = [...rec.titleMergedTokens, ...rec.artistMergedTokens, ...rec.fullLyricsMergedTokens];

    let matchedCoreInLyrics = 0;
    let matchedSigInLyrics = 0;
    let matchedSigAll = 0;
    let typoFallbackUsed = false;

    for (const tok of coreTokens) {
      const inLyrics = matchTokenInWords(tok, rec.fullLyricsRawTokens, rec.fullLyricsMergedTokens);
      const inAll = inLyrics.matched ? inLyrics : matchTokenInWords(tok, combinedRaw, combinedMerged);

      if (inLyrics.matched) {
        matchedCoreInLyrics += 1;
        if (sigTokens.includes(tok)) matchedSigInLyrics += 1;
      }
      if (inAll.matched) {
        if (sigTokens.includes(tok)) matchedSigAll += 1;
      } else if (tok.length >= 5) {
        // Strict typo fallback ONLY for long (>=5 chars) misspelled words
        const typoLineIdx = rec.lines.findIndex(
          (ln) => ln.mergedTokens.some((w) => isCloseTypo(tok, w)) || ln.rawTokens.some((w) => isCloseTypo(tok, w)),
        );
        if (typoLineIdx >= 0) {
          typoFallbackUsed = true;
          matchedCoreInLyrics += 1;
          if (sigTokens.includes(tok)) {
            matchedSigInLyrics += 1;
            matchedSigAll += 1;
          }
          if (bestLineIdx === -1) {
            bestLineIdx = typoLineIdx;
            bestLineScore = 18;
          }
        }
      }
    }

    // 4. STRICT relevance gate — NO unrelated hits!
    const allSigInLyrics = sigTokens.length > 0 && matchedSigInLyrics === sigTokens.length;
    const allSigAcrossTrack = sigTokens.length > 0 && matchedSigAll === sigTokens.length;
    const strongMultiWordInSingleLine =
      sigTokens.length >= 3 && bestLineMatchedSig >= Math.ceil(sigTokens.length * 0.67);

    if (
      !hasExactPhraseInLyrics &&
      !hasExactPhraseInTitle &&
      !allSigInLyrics &&
      !allSigAcrossTrack &&
      !strongMultiWordInSingleLine
    ) {
      continue;
    }

    // Must actually match inside lyrics (unless the title matched exactly as a whole phrase)
    if (matchedCoreInLyrics === 0 && !hasExactPhraseInTitle) {
      continue;
    }

    let score = Math.max(bestLineScore, 0);
    if (hasExactPhraseInLyrics) score += 160;
    if (allSigInLyrics) score += 80;
    if (hasExactPhraseInTitle) score += 110;
    if (matchedCoreInLyrics === coreTokens.length) score += 35;
    if (typoFallbackUsed && !hasExactPhraseInLyrics && !hasExactPhraseInTitle) score -= 35;

    if (score < 24) continue;

    // 5. Build readable 1-2 line context snippet around the best matching verse
    const targetIdx = bestLineIdx >= 0 ? bestLineIdx : 0;
    const prevLine = targetIdx > 0 ? rec.lines[targetIdx - 1] : null;
    const mainLine = rec.lines[targetIdx];
    const nextLine = targetIdx + 1 < rec.lines.length ? rec.lines[targetIdx + 1] : null;

    const snippetParts: string[] = [];
    if (mainLine) {
      snippetParts.push(highlightWholeTokensPersian(mainLine.raw, highlightTokens));
    }
    if (nextLine && snippetParts[0].length < 58) {
      snippetParts.push(highlightWholeTokensPersian(nextLine.raw, highlightTokens));
    } else if (prevLine && snippetParts[0].length < 42) {
      snippetParts.unshift(highlightWholeTokensPersian(prevLine.raw, highlightTokens));
    }

    const snippet = snippetParts.filter(Boolean).join(' / ');
    if (!snippet) continue;

    scored.push({
      id: Buffer.from(rec.path).toString('base64').replace(/[^a-zA-Z0-9]/g, ''),
      path: rec.path,
      title: rec.title,
      artist: rec.artist,
      coverUrl: rec.coverUrl,
      matchedTimeSec: mainLine?.timeSec ?? null,
      _formatted: {
        lyrics: snippet,
        title: rec.title,
      },
      score,
    });
  }

  scored.sort((a, b) => b.score - a.score);
  const limit = Math.min(Math.max(Number(params.limit) || 10, 1), 50);
  const offset = Math.max(Number(params.offset) || 0, 0);
  return {
    hits: scored.slice(offset, offset + limit),
    total: scored.length,
  };
}
