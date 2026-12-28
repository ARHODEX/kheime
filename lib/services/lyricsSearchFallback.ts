import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { catalogPathFromLyricsClientInput } from '../../src/shared/lyricsPath';
import type { LyricsDoc, LyricsEntry } from './lyricsStore';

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

const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const LRC_TIMESTAMP_RE = /\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g;

export function normalizePersianSearchText(raw: string): string {
  return String(raw || '')
    .replace(ARABIC_DIACRITICS_RE, '')
    .replace(/[\u064A\u0649]/g, 'ی')
    .replace(/\u0643/g, 'ک')
    .replace(/[\u0629\u06C0]/g, 'ه')
    .replace(/[\u0622\u0623\u0625\u0671]/g, 'ا')
    .replace(/\u0624/g, 'و')
    .replace(/\u200c/g, ' ')
    .replace(/[.,،؛:!?؟«»"'`()[\]{}\-_/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlightLineSnippet(line: string, tokens: string[]): string {
  const cleanLine = line.replace(LRC_TIMESTAMP_RE, '').trim();
  if (!cleanLine) return '';
  if (!tokens.length) return cleanLine;

  // Build fuzzy Persian char patterns for each query token so original text highlights cleanly
  const tokenPatterns = tokens
    .filter((t) => t.length >= 2)
    .slice(0, 6)
    .map((t) =>
      escapeRegExp(t)
        .replace(/ی/g, '[یي]')
        .replace(/ک/g, '[کك]')
        .replace(/ه/g, '[هة]')
        .replace(/ا/g, '[اآأإ]')
        .replace(/ /g, '[\\s\\u200c]+'),
    );

  if (!tokenPatterns.length) return cleanLine;
  try {
    const re = new RegExp(`(${tokenPatterns.join('|')})`, 'gi');
    return cleanLine.replace(re, '<mark>$1</mark>');
  } catch {
    return cleanLine;
  }
}

type PreparedLyricsLine = {
  raw: string;
  norm: string;
  timeSec: number | null;
};

type PreparedLyricsRecord = {
  path: string;
  title: string;
  titleNorm: string;
  artist: string;
  artistNorm: string;
  coverUrl: string;
  fullLyricsNorm: string;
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
      const raw = String(ln?.text || '').trim();
      if (!raw) continue;
      const norm = normalizePersianSearchText(raw);
      if (!norm) continue;
      out.push({
        raw,
        norm,
        timeSec: typeof ln.time === 'number' && Number.isFinite(ln.time) ? Math.max(0, ln.time) : null,
      });
    }
  }

  if (out.length === 0 && typeof entry.text === 'string' && entry.text.trim()) {
    for (const rawLine of entry.text.split(/\r?\n/)) {
      const raw = rawLine.replace(LRC_TIMESTAMP_RE, '').trim();
      if (!raw) continue;
      const norm = normalizePersianSearchText(raw);
      if (!norm) continue;
      out.push({ raw, norm, timeSec: null });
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
  const seenPaths = new Set<string>();

  for (const track of musicIndex) {
    const rawPath = String(track.path || '').trim();
    if (!rawPath) continue;
    const canonPath = catalogPathFromLyricsClientInput(rawPath) || rawPath;
    const entry = entries[canonPath] || entries[rawPath];
    const lines = extractLines(entry);
    if (lines.length === 0) continue;

    seenPaths.add(canonPath);
    const title = String(track.title || track.name || '');
    const artist = String(track.artist || '');
    next.push({
      path: rawPath,
      title,
      titleNorm: normalizePersianSearchText(title),
      artist,
      artistNorm: normalizePersianSearchText(artist),
      coverUrl: String(track.coverUrl || `/api/cover?file=${encodeURIComponent(rawPath)}`),
      fullLyricsNorm: lines.map((l) => l.norm).join(' '),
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
  const normQuery = normalizePersianSearchText(params.query);
  if (!normQuery || normQuery.length < 2) {
    return { hits: [], total: 0 };
  }

  const tokens = Array.from(new Set(normQuery.split(' ').filter((t) => t.length >= 2)));
  if (tokens.length === 0) {
    return { hits: [], total: 0 };
  }

  const records = await getPreparedRecords(params.store, params.musicIndex, params.loadLyricsDoc);
  const scored: LocalLyricsSearchHit[] = [];

  for (const rec of records) {
    const fullHaystack = `${rec.titleNorm} ${rec.artistNorm} ${rec.fullLyricsNorm}`;
    const matchedTokens = tokens.filter((tok) => fullHaystack.includes(tok));
    if (matchedTokens.length === 0) continue;

    // For multi-word queries, require all tokens OR at least the exact query in lyrics/title
    const hasExactPhraseInLyrics = rec.fullLyricsNorm.includes(normQuery);
    const allTokensPresent = matchedTokens.length === tokens.length;
    if (!hasExactPhraseInLyrics && !allTokensPresent) continue;

    let bestLineIdx = -1;
    let bestLineScore = -1;

    for (let i = 0; i < rec.lines.length; i += 1) {
      const ln = rec.lines[i];
      let lineScore = 0;
      if (ln.norm.includes(normQuery)) {
        lineScore += 100;
      } else {
        let hitsInLine = 0;
        for (const tok of tokens) {
          if (ln.norm.includes(tok)) hitsInLine += 1;
        }
        if (hitsInLine > 0) {
          lineScore += hitsInLine * 18 + (hitsInLine === tokens.length ? 35 : 0);
        }
      }
      if (lineScore > bestLineScore) {
        bestLineScore = lineScore;
        bestLineIdx = i;
      }
    }

    // Must match at least one token inside lyrics lines if the query has >= 2 tokens or didn't match title
    if (bestLineScore <= 0 && !rec.titleNorm.includes(normQuery)) {
      continue;
    }

    let score = bestLineScore;
    if (hasExactPhraseInLyrics) score += 60;
    if (rec.titleNorm.includes(normQuery)) score += 25;
    if (rec.artistNorm.includes(normQuery)) score += 10;

    // Build readable 1-2 line context snippet around the matching verse
    const targetIdx = bestLineIdx >= 0 ? bestLineIdx : 0;
    const prevLine = targetIdx > 0 ? rec.lines[targetIdx - 1] : null;
    const mainLine = rec.lines[targetIdx];
    const nextLine = targetIdx + 1 < rec.lines.length ? rec.lines[targetIdx + 1] : null;

    const snippetParts: string[] = [];
    if (mainLine) {
      snippetParts.push(highlightLineSnippet(mainLine.raw, tokens));
    }
    if (nextLine && snippetParts[0].length < 55) {
      snippetParts.push(highlightLineSnippet(nextLine.raw, tokens));
    } else if (prevLine && snippetParts[0].length < 40) {
      snippetParts.unshift(highlightLineSnippet(prevLine.raw, tokens));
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
