/**
 * HTTP helpers for Khime crowd-sourced lyrics (GET / PUT handled elsewhere in UI).
 * Keeps fetch + URL shaping out of large React components.
 */

import { catalogPathFromLyricsClientInput } from '../shared/lyricsPath';

export type LyricsSource = 'lrclib' | 'lyrics.ovh' | 'manual' | null;
export type LyricsKind = 'plain' | 'synced';

export interface LyricsPayload {
  text: string;
  kind: LyricsKind;
  source: LyricsSource;
  syncedLines: { time: number; text: string }[] | null;
  updatedBy: string | null;
  updatedAt: number | null;
}

const emptyPayload = (): LyricsPayload => ({
  text: '',
  kind: 'plain',
  source: null,
  syncedLines: null,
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
  const kind = o.kind === 'synced' ? 'synced' : 'plain';
  const src = o.source;
  const source: LyricsSource =
    src === 'lrclib' || src === 'lyrics.ovh' || src === 'manual' ? src : null;
  const sl = o.syncedLines;
  const syncedLines = Array.isArray(sl)
    ? (sl as { time: number; text: string }[]).filter(
        (x) => x && typeof x.time === 'number' && typeof x.text === 'string',
      )
    : null;
  return {
    text: String(o.text ?? ''),
    kind,
    source,
    syncedLines: syncedLines && syncedLines.length ? syncedLines : null,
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
