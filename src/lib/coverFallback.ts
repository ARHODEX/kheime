import type { SyntheticEvent } from 'react';

/** Default artwork when a track or playlist cover fails to load. */
export const DEFAULT_COVER_FALLBACK_URL = '/khime.png';

export function trackCoverSrc(path: string): string {
  const p = String(path || '').trim();
  if (!p) return DEFAULT_COVER_FALLBACK_URL;
  return `/api/cover?file=${encodeURIComponent(p)}`;
}

export function applyCoverImageFallback(event: SyntheticEvent<HTMLImageElement, Event>) {
  const img = event.currentTarget;
  if (img.dataset.fallbackApplied === '1') return;
  img.dataset.fallbackApplied = '1';
  img.src = DEFAULT_COVER_FALLBACK_URL;
  img.classList.add('is-default-cover');
}
