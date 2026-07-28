import type { UserRow } from '../persistence/montiboxDataStore';

/** Normalize genre list from DB, legacy profile fields, or picked-for-you cache. */
export function normalizeGenreList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .filter((g): g is string => typeof g === 'string')
        .map((g) => g.trim())
        .filter(Boolean),
    ),
  ).slice(0, 12);
}

/**
 * Read preferred genres for a user row (Mongo or files).
 * Supports legacy shapes so old accounts keep working after upgrades.
 */
export function extractUserPreferredGenres(row: UserRow | null | undefined): string[] {
  if (!row) return [];

  const fromPrefs = normalizeGenreList(row.preferences?.genres);
  if (fromPrefs.length) return fromPrefs;

  const profile = row.profile as {
    genres?: unknown;
    preferredGenres?: unknown;
    favoriteGenres?: unknown;
    musicGenres?: unknown;
  } | undefined;
  const fromProfile = normalizeGenreList(
    profile?.genres ??
      profile?.preferredGenres ??
      profile?.favoriteGenres ??
      profile?.musicGenres,
  );
  if (fromProfile.length) return fromProfile;

  const fromPicked = normalizeGenreList(row.pickedForYou?.preferredGenres);
  if (fromPicked.length) return fromPicked;

  const legacyTop = normalizeGenreList((row as { genres?: unknown }).genres);
  if (legacyTop.length) return legacyTop;

  return [];
}

/** Merge extracted genres into preferences for persistence. */
export function mergeUserPreferences(row: UserRow): { genres?: string[]; [key: string]: unknown } {
  const genres = extractUserPreferredGenres(row);
  return {
    ...(row.preferences && typeof row.preferences === 'object' ? row.preferences : {}),
    genres,
  };
}
