/** Latest catalog tracks by release / upload metadata (newest first). */

export const LATEST_UPLOADS_PREVIEW_LIMIT = 9;
export const LATEST_UPLOADS_PREVIEW_DESKTOP_LIMIT = 20;
export const LATEST_UPLOADS_PLAYLIST_LIMIT = 50;

export type MusicIndexTrack = {
  path?: string;
  modified?: number;
  /** Unix ms — set once on first index, never overwritten by edits */
  createdDate?: number;
  createdAt?: number;
  uploadDate?: number | string;
  releaseDate?: number | string;
  title?: string;
  titleEn?: string;
  name?: string;
  artist?: string;
  artistEn?: string;
  album?: string;
  albumEn?: string;
  duration?: number | null;
  hasCover?: boolean;
  coverBust?: number;
  genres?: string[];
  category?: string;
  created_date?: string | null;
};

export function trackReleaseTimestamp(track: MusicIndexTrack): number {
  // Priority: explicit ISO date string → unified createdAt/createdDate (ms) → legacy fields → mtime
  const raw = [track.created_date, track.createdAt, track.createdDate, track.uploadDate, track.releaseDate, track.modified];
  for (const v of raw) {
    if (v == null || v === '') continue;
    const n = typeof v === 'number' ? v : Date.parse(String(v));
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
}

export function getLatestUploadedTracks(
  musicIndex: MusicIndexTrack[],
  limit: number,
): MusicIndexTrack[] {
  const cap = Math.max(1, Math.min(100, limit));
  return [...musicIndex]
    .filter((t) => String(t.path || '').trim())
    .sort((a, b) => trackReleaseTimestamp(b) - trackReleaseTimestamp(a))
    .slice(0, cap);
}

export function serializeLatestUploadTrack(track: MusicIndexTrack) {
  const path = String(track.path || '').trim();
  const title = String(track.title || track.name || path.split('/').pop() || 'بدون عنوان').trim();
  const titleEn = track.titleEn ? String(track.titleEn).trim() : undefined;
  const artist = String(track.artist || 'نامشخص').trim();
  const artistEn = track.artistEn ? String(track.artistEn).trim() : undefined;
  const albumEn = track.albumEn ? String(track.albumEn).trim() : undefined;
  const ts = trackReleaseTimestamp(track);
  const createdDateMs = Number(track.createdAt || track.createdDate || ts || 0) || undefined;
  const createdDateIso =
    track.created_date != null && String(track.created_date).trim()
      ? String(track.created_date).trim()
      : createdDateMs
        ? new Date(createdDateMs).toISOString().slice(0, 10)
        : undefined;
  return {
    path,
    title,
    ...(titleEn ? { titleEn } : {}),
    name: title,
    artist,
    ...(artistEn ? { artistEn } : {}),
    album: track.album != null ? String(track.album) : undefined,
    ...(albumEn ? { albumEn } : {}),
    duration: track.duration ?? null,
    modified: ts || Number(track.modified || 0) || undefined,
    createdDate: createdDateMs,
    createdAt: createdDateMs,
    uploadDate: track.uploadDate != null ? track.uploadDate : undefined,
    releaseDate: track.releaseDate != null ? track.releaseDate : undefined,
    hasCover: Boolean(track.hasCover),
    ...(track.coverBust ? { coverBust: track.coverBust } : {}),
    cover: path && track.hasCover ? `/api/cover?file=${encodeURIComponent(path)}${track.coverBust ? `&v=${track.coverBust}` : ''}` : null,
    genres: Array.isArray(track.genres) ? track.genres : [],
    category: track.category != null ? String(track.category) : undefined,
    created_date: createdDateIso,
  };
}
