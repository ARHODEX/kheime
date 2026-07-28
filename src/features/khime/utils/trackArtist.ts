import type { Track } from '../types';

/** Username for artist profile navigation when embedded on track metadata. */
export function trackArtistUsername(track: Track): string | undefined {
  const u = (track.addedByUsername || track.uploadedBy || '').trim();
  return u || undefined;
}
