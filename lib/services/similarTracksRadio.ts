import { detectTrackOccasions, normalizeFaSearchText } from '../../src/shared/occasions';
import { projectTrack } from './suggestionsHelper';

export interface SimilarRadioResult {
  seedPath: string;
  seedTitle: string;
  label: string;
  tracks: ReturnType<typeof projectTrack>[];
}

function splitArtistTokens(raw: unknown): Set<string> {
  const clean = normalizeFaSearchText(raw);
  if (!clean) return new Set();
  return new Set(
    clean
      .split(/[,،/&|]+|\s+و\s+|\s+با\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2),
  );
}

function normalizeGenres(genres: unknown): Set<string> {
  if (!Array.isArray(genres)) return new Set();
  return new Set(
    genres
      .map((g) => normalizeFaSearchText(g))
      .filter((g) => g.length >= 2),
  );
}

function titleWords(raw: unknown): Set<string> {
  const clean = normalizeFaSearchText(raw);
  if (!clean) return new Set();
  return new Set(
    clean
      .split(/\s+/)
      .map((w) => w.trim())
      .filter((w) => w.length >= 3),
  );
}

/**
 * Compute an endless similar-track radio queue seeded from a single track.
 * Scores candidates by shared genres, artists, detected religious occasions,
 * album affinity, and light lexical overlap, then applies diversity capping
 * so consecutive tracks don't feel stuck on the same album/artist.
 */
export function buildSimilarTracksRadio(
  musicIndex: any[],
  seedPath: string,
  options?: {
    excludePaths?: Iterable<string>;
    limit?: number;
  },
): SimilarRadioResult {
  const limit = Math.max(4, Math.min(40, Number(options?.limit) || 18));
  const exclude = new Set<string>();
  if (seedPath) exclude.add(seedPath);
  if (options?.excludePaths) {
    for (const p of options.excludePaths) {
      if (p) exclude.add(String(p));
    }
  }

  const seed = musicIndex.find((t) => t?.path === seedPath) || null;
  if (!seed) {
    // Fallback: fresh diverse mix when seed isn't found in index
    const pool = musicIndex
      .filter((t) => t?.path && !exclude.has(t.path))
      .sort((a, b) => (Number(b.modified) || 0) - (Number(a.modified) || 0))
      .slice(0, limit * 2);
    return {
      seedPath,
      seedTitle: '',
      label: 'رادیو پیشنهادی خیمه',
      tracks: pool.slice(0, limit).map(projectTrack),
    };
  }

  const seedGenres = normalizeGenres(seed.genres);
  const seedArtists = splitArtistTokens(seed.artist);
  const seedOccasions = new Set(detectTrackOccasions(seed));
  const seedAlbum = normalizeFaSearchText(seed.album);
  const seedWords = titleWords(seed.title || seed.name);

  type Scored = { track: any; score: number; primaryArtist: string; albumKey: string };
  const scored: Scored[] = [];

  for (const t of musicIndex) {
    if (!t?.path || exclude.has(t.path)) continue;

    let score = 0;

    // 1. Shared genres (highest mood/style signal)
    const tGenres = normalizeGenres(t.genres);
    let genreOverlap = 0;
    for (const g of seedGenres) {
      if (tGenres.has(g)) genreOverlap += 1;
    }
    if (genreOverlap > 0) {
      score += 4 + Math.min(genreOverlap - 1, 2) * 1.5;
    }

    // 2. Shared religious occasion
    if (seedOccasions.size > 0) {
      const tOccasions = detectTrackOccasions(t);
      let occOverlap = 0;
      for (const occ of tOccasions) {
        if (seedOccasions.has(occ)) occOverlap += 1;
      }
      if (occOverlap > 0) {
        score += 3 + Math.min(occOverlap - 1, 2) * 1.0;
      }
    }

    // 3. Same artist / collaborator (moderate boost, capped by diversity below)
    const tArtists = splitArtistTokens(t.artist);
    let artistOverlap = 0;
    for (const a of seedArtists) {
      if (tArtists.has(a)) artistOverlap += 1;
    }
    if (artistOverlap > 0) {
      score += 3.2;
    }

    // 4. Same album
    const tAlbum = normalizeFaSearchText(t.album);
    if (seedAlbum && tAlbum && seedAlbum === tAlbum) {
      score += 1.4;
    }

    // 5. Light title/theme word overlap
    if (seedWords.size > 0) {
      const tWords = titleWords(t.title || t.name);
      let wordOverlap = 0;
      for (const w of seedWords) {
        if (tWords.has(w)) wordOverlap += 1;
      }
      score += Math.min(wordOverlap, 3) * 0.6;
    }

    // 6. Small boost for tracks with cover art and small deterministic jitter
    if (t.hasCover) score += 0.35;
    score += Math.random() * 1.15;

    const primaryArtist = [...tArtists][0] || normalizeFaSearchText(t.artist) || 'unknown';
    const albumKey = tAlbum || t.path;
    scored.push({ track: t, score, primaryArtist, albumKey });
  }

  scored.sort((a, b) => b.score - a.score);

  // Two-pass diversity picker: avoid >2 from same artist or >2 from same album in top queue
  const picked: any[] = [];
  const pickedPaths = new Set<string>();
  const artistCounts = new Map<string, number>();
  const albumCounts = new Map<string, number>();
  let lastArtist = '';

  const topPool = scored.slice(0, Math.min(scored.length, limit * 5));
  for (const item of topPool) {
    if (picked.length >= limit) break;
    const ac = artistCounts.get(item.primaryArtist) || 0;
    const alc = albumCounts.get(item.albumKey) || 0;
    if (ac >= 3 || alc >= 2) continue;
    if (picked.length > 0 && item.primaryArtist === lastArtist && item.primaryArtist !== 'unknown') continue;
    picked.push(item.track);
    pickedPaths.add(item.track.path);
    artistCounts.set(item.primaryArtist, ac + 1);
    albumCounts.set(item.albumKey, alc + 1);
    lastArtist = item.primaryArtist;
  }

  // Second pass fill if diversity constraints were tight
  if (picked.length < limit) {
    for (const item of topPool) {
      if (picked.length >= limit) break;
      if (pickedPaths.has(item.track.path)) continue;
      picked.push(item.track);
      pickedPaths.add(item.track.path);
    }
  }

  const seedTitle = String(seed.title || seed.name || '').trim();
  const primaryGenre = Array.isArray(seed.genres) && seed.genres[0] ? String(seed.genres[0]).trim() : '';
  const label = primaryGenre
    ? `رادیو مشابه · ${primaryGenre}`
    : seedTitle
      ? `رادیو مشابه · ${seedTitle}`
      : 'رادیو هوشمند خیمه';

  return {
    seedPath,
    seedTitle,
    label,
    tracks: picked.map(projectTrack),
  };
}
