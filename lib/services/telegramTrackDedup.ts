import { artistCandidateKeys, isIgnoredArtistName, normalizePersianText } from './artistIndex';
import { doArtistNamesMatchCrossScript } from './smartAudioMetadata';

export type TrackIndexLike = Record<string, unknown>;

export type StrictDuplicateMatch = {
  title: string;
  artist: string;
  path: string;
};

const PERSIAN_DIGIT_MAP: Record<string, string> = {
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

function toAsciiDigits(input: string): string {
  return String(input || '').replace(/[۰-۹٠-٩]/g, (ch) => PERSIAN_DIGIT_MAP[ch] ?? ch);
}

export function normalizeTrackTitleKey(raw: string): string {
  return normalizePersianText(toAsciiDigits(String(raw || '')))
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function artistsShareIdentity(inputArtist: string, existingArtist: string): boolean {
  if (isIgnoredArtistName(inputArtist) || isIgnoredArtistName(existingArtist)) return false;
  const a = artistCandidateKeys(inputArtist);
  const b = artistCandidateKeys(existingArtist);
  if (a.exactKey && a.exactKey === b.exactKey) return true;
  if (a.baseKey && a.baseKey === b.baseKey) return true;
  if (a.stemKey && b.stemKey && a.stemKey === b.stemKey) return true;
  return doArtistNamesMatchCrossScript(inputArtist, existingArtist).match;
}

/**
 * Returns up to 4 existing canonical artist display names from the music index
 * that closely match the user/file artist name (e.g. "سید مجید بنی فاطمه" <-> "مجید بنی‌فاطمه").
 */
export function findCanonicalArtistSuggestions(
  inputArtist: string,
  musicIndex: TrackIndexLike[],
  limit = 4,
): string[] {
  const cleanInput = String(inputArtist || '').trim();
  if (!cleanInput || isIgnoredArtistName(cleanInput)) return [];

  const inKeys = artistCandidateKeys(cleanInput);
  const inTokens = new Set(inKeys.stemKey.split(' ').filter((t) => t.length >= 2));

  // Count frequency of each exact display spelling so we recommend the most established name
  const stats = new Map<string, { display: string; count: number; score: number }>();

  for (const item of musicIndex) {
    const candidates: string[] = [];
    if (Array.isArray(item.artists)) {
      for (const a of item.artists) {
        const s = String(a || '').trim();
        if (s) candidates.push(s);
      }
    }
    const primary = String(item.artist || '').trim();
    if (primary) candidates.push(primary);

    for (const display of candidates) {
      if (isIgnoredArtistName(display)) continue;
      const dKeys = artistCandidateKeys(display);
      let score = 0;

      if (dKeys.exactKey === inKeys.exactKey) {
        // Exact match with same spelling — still record if casing/ZWNJ differs from raw input
        score = display === cleanInput ? 120 : 115;
      } else if (inKeys.baseKey && dKeys.baseKey === inKeys.baseKey) {
        score = 100;
      } else if (inKeys.stemKey && dKeys.stemKey === inKeys.stemKey) {
        score = 92;
      } else {
        const cross = doArtistNamesMatchCrossScript(cleanInput, display);
        if (cross.match) {
          score = Math.round(78 + cross.score * 16);
        } else if (inTokens.size > 0 && dKeys.stemKey) {
          const dTokens = dKeys.stemKey.split(' ').filter((t) => t.length >= 2);
          const overlap = dTokens.filter((t) => inTokens.has(t)).length;
          const maxLen = Math.max(inTokens.size, dTokens.length);
          if (overlap >= 2 && overlap / maxLen >= 0.5) {
            score = 60 + Math.round((overlap / maxLen) * 25);
          } else if (overlap === 1 && inTokens.size === 1 && dTokens.length >= 2 && dTokens.includes([...inTokens][0])) {
            score = 45;
          }
        }
      }

      if (score <= 0) continue;
      const prev = stats.get(display);
      if (prev) {
        prev.count += 1;
        prev.score = Math.max(prev.score, score);
      } else {
        stats.set(display, { display, count: 1, score });
      }
    }
  }

  return [...stats.values()]
    .sort((a, b) => b.score - a.score || b.count - a.count || a.display.localeCompare(b.display, 'fa'))
    .slice(0, limit)
    .map((e) => e.display);
}

/**
 * STRICT duplicate check for hard-blocking uploads:
 * - Same artist (exact / honorific-stripped base / stem key) AND same normalized title -> HARD BLOCK.
 * - Different artist with the same title -> ALLOWED!
 */
export function findStrictDuplicateTracks(
  title: string,
  artist: string,
  musicIndex: TrackIndexLike[],
  limit = 3,
): StrictDuplicateMatch[] {
  const titleKey = normalizeTrackTitleKey(title);
  if (!titleKey || titleKey.length < 2) return [];
  const hasRealArtist = !isIgnoredArtistName(artist);
  if (!hasRealArtist) return [];

  const matches: StrictDuplicateMatch[] = [];
  const seenPaths = new Set<string>();

  for (const item of musicIndex) {
    const itPath = String(item.path || '').trim();
    if (!itPath || seenPaths.has(itPath)) continue;

    const itTitle = String(item.title || item.name || '').trim();
    const itTitleEn = String(item.titleEn || '').trim();
    const itTitleKey = normalizeTrackTitleKey(itTitle);
    const itTitleEnKey = itTitleEn ? normalizeTrackTitleKey(itTitleEn) : '';
    if ((!itTitleKey || itTitleKey !== titleKey) && (!itTitleEnKey || itTitleEnKey !== titleKey)) continue;

    const itArtistCandidates: string[] = [];
    if (Array.isArray(item.artists)) {
      for (const a of item.artists) {
        const s = String(a || '').trim();
        if (s) itArtistCandidates.push(s);
      }
    }
    const primary = String(item.artist || '').trim();
    if (primary) itArtistCandidates.push(primary);

    const sameArtist = itArtistCandidates.some((cand) => artistsShareIdentity(artist, cand));
    if (!sameArtist) continue;

    seenPaths.add(itPath);
    matches.push({
      title: itTitle || itPath,
      artist: primary || itArtistCandidates[0] || 'Unknown',
      path: itPath,
    });
    if (matches.length >= limit) break;
  }

  return matches;
}
