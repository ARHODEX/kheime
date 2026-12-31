/**
 * HTTP helpers for Khime crowd-sourced lyrics (GET / PUT handled elsewhere in UI).
 * Keeps fetch + URL shaping out of large React components.
 */

import { catalogPathFromLyricsClientInput } from '../shared/lyricsPath';

export type LyricsSource = 'lrclib' | 'lyrics.ovh' | 'manual' | 'import' | 'gemini_ai' | null;
export type LyricsKind = 'plain' | 'synced';

export interface LyricsPayload {
  text: string;
  kind: LyricsKind;
  source: LyricsSource;
  syncedLines: { time: number; text: string }[] | null;
  rawLrc?: string | null;
  lrclibId?: number | null;
  updatedBy: string | null;
  updatedAt: number | null;
}

export interface LrclibCandidate {
  id: number | null;
  trackName: string;
  artistName: string;
  albumName: string;
  duration: number | null;
  hasSynced: boolean;
  hasPlain: boolean;
  syncedLyrics: string | null;
  plainLyrics: string | null;
}

const emptyPayload = (): LyricsPayload => ({
  text: '',
  kind: 'plain',
  source: null,
  syncedLines: null,
  rawLrc: null,
  lrclibId: null,
  updatedBy: null,
  updatedAt: null,
});

/** Plain or synced lyrics as one display string for compact UI (e.g. mobile player). */
export function lyricsDisplayText(data: LyricsPayload): string {
  const plain = data.text?.trim();
  if (plain) return plain;
  if (data.syncedLines?.length) {
    return data.syncedLines
      .map((l) => l.text?.trim())
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

/** Normalizes GET /api/lyrics JSON into a stable client shape. */
export function normalizeLyricsJson(data: unknown): LyricsPayload {
  if (!data || typeof data !== 'object') return emptyPayload();
  const o = data as Record<string, unknown>;
  const sl = o.syncedLines;
  const syncedLines = Array.isArray(sl)
    ? (sl as { time: number; text: string }[]).filter(
        (x) => x && typeof x.time === 'number' && typeof x.text === 'string',
      )
    : null;
  const kind: LyricsKind = o.kind === 'synced' || (syncedLines && syncedLines.length > 0) ? 'synced' : 'plain';
  const src = o.source;
  const source: LyricsSource =
    src === 'lrclib' || src === 'lyrics.ovh' || src === 'manual' || src === 'import' || src === 'gemini_ai'
      ? src
      : null;
  return {
    text: String(o.text ?? ''),
    kind,
    source,
    syncedLines: syncedLines && syncedLines.length ? syncedLines : null,
    rawLrc: typeof o.rawLrc === 'string' && o.rawLrc.trim() ? o.rawLrc : null,
    lrclibId: typeof o.lrclibId === 'number' ? o.lrclibId : null,
    updatedBy: typeof o.updatedBy === 'string' ? o.updatedBy : null,
    updatedAt: typeof o.updatedAt === 'number' ? o.updatedAt : null,
  };
}

/** Fetches lyrics for a catalog track path (uses canonical key server-side). */
export async function fetchLyricsForPath(path: string, signal?: AbortSignal): Promise<LyricsPayload> {
  const key = catalogPathFromLyricsClientInput(path);
  try {
    const res = await fetch(`/api/lyrics?path=${encodeURIComponent(key)}&_=${Date.now()}`, {
      signal,
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      console.warn('[lyrics client] GET failed', res.status, t.slice(0, 200));
      return emptyPayload();
    }
    const data = await res.json();
    return normalizeLyricsJson(data);
  } catch {
    return emptyPayload();
  }
}

/** Saves manual or LRC-synced lyrics (PUT /api/lyrics). Auto-detects synced LRC lines on server. */
export async function saveLyricsForPath(opts: {
  path: string;
  text: string;
  source?: LyricsSource;
  rawLrc?: string | null;
  lrclibId?: number | null;
  signal?: AbortSignal;
}): Promise<LyricsPayload> {
  const res = await fetch('/api/lyrics', {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      path: catalogPathFromLyricsClientInput(opts.path),
      text: opts.text,
      source: opts.source || 'manual',
      ...(opts.rawLrc ? { rawLrc: opts.rawLrc } : {}),
      ...(opts.lrclibId ? { lrclibId: opts.lrclibId } : {}),
    }),
    signal: opts.signal,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({} as { error?: string }));
    throw new Error(body.error || 'save_failed');
  }
  return normalizeLyricsJson(await res.json());
}

/** Searches LRCLIB (https://lrclib.net/docs) by English track title for admin candidate selection. */
export async function searchLrclibCandidates(opts: {
  titleEn: string;
  artist?: string;
  albumEn?: string;
  duration?: number | null;
}): Promise<LrclibCandidate[]> {
  const res = await fetch('/api/admin/lyrics/search-lrclib', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(opts),
  });
  const data = await res.json().catch(() => ({} as { candidates?: LrclibCandidate[]; message?: string; error?: string }));
  if (!res.ok) {
    throw new Error(data.message || data.error || 'lrclib_search_failed');
  }
  return Array.isArray(data.candidates) ? data.candidates : [];
}

/**
 * Manually forces a fresh upstream fetch (LRCLIB / lyrics.ovh) for an admin-selected track,
 * bypassing the permanent MongoDB lyrics cache and overwriting the cached entry when found.
 */
export async function forceRefreshLyricsForPath(opts: {
  path: string;
  titleEn?: string;
  title?: string;
  artist?: string;
  albumEn?: string;
  album?: string;
  duration?: number | null;
}): Promise<{
  ok: boolean;
  cached?: boolean;
  kind?: LyricsKind;
  source?: LyricsSource;
  text?: string;
  syncedLines?: { time: number; text: string }[] | null;
  rawLrc?: string | null;
  lrclibId?: number | null;
  message?: string;
  error?: string;
}> {
  const res = await fetch('/api/lyrics/sync', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      path: catalogPathFromLyricsClientInput(opts.path),
      titleEn: opts.titleEn || undefined,
      title: opts.title || undefined,
      artist: opts.artist || undefined,
      albumEn: opts.albumEn || undefined,
      album: opts.album || undefined,
      duration: opts.duration || undefined,
      forceRefresh: true,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    cached?: boolean;
    kind?: LyricsKind;
    source?: LyricsSource;
    text?: string;
    syncedLines?: { time: number; text: string }[] | null;
    rawLrc?: string | null;
    lrclibId?: number | null;
    message?: string;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.message || data.error || 'lyrics_refresh_failed');
  }
  return {
    ok: Boolean(data.ok),
    cached: Boolean(data.cached),
    kind: data.kind,
    source: data.source ?? null,
    text: data.text,
    syncedLines: data.syncedLines ?? null,
    rawLrc: data.rawLrc ?? null,
    lrclibId: data.lrclibId ?? null,
    message: data.message,
    error: data.error,
  };
}

