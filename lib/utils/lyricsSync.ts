/**
 * LRCLIB + LRC parsing helpers for server-side "Sync lyrics" flow.
 */

export type LrclibSearchHit = {
  id?: number;
  name?: string;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
};

export type SyncedLyricLine = { time: number; text: string };

const norm = (s: string) =>
  String(s ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

/**
 * LRCLIB-style LRC lines: [mm:ss.xx] text  or [m:ss] text
 * Returns [] if nothing parseable.
 */
export function parseLrcSyncedBody(raw: string): SyncedLyricLine[] {
  const lines: SyncedLyricLine[] = [];
  const re = /^\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)$/;
  for (const line of String(raw ?? '').split(/\r?\n/)) {
    const m = line.trim().match(re);
    if (!m) continue;
    const minutes = parseInt(m[1], 10);
    const secPart = parseFloat(m[2]);
    if (!Number.isFinite(minutes) || !Number.isFinite(secPart)) continue;
    const time = minutes * 60 + secPart;
    const text = (m[3] ?? '').trimEnd();
    if (!text) continue;
    lines.push({ time, text });
  }
  lines.sort((a, b) => a.time - b.time);
  return lines;
}

function hasLyricsBody(hit: LrclibSearchHit): boolean {
  const p = String(hit.plainLyrics ?? '').trim();
  const s = String(hit.syncedLyrics ?? '').trim();
  return !!(p || s);
}

function durationDiff(hit: LrclibSearchHit, trackSec?: number): number {
  const d = Number(hit.duration);
  if (!Number.isFinite(trackSec) || trackSec! <= 0 || !Number.isFinite(d) || d <= 0) return 1e6;
  return Math.abs(d - trackSec!);
}

/**
 * Pick a single LRCLIB hit: exact title+artist match preferred, then synced,
 * then closest duration, then plain.
 */
/** LRCLIB search returns an array; /api/get returns one object. */
export function normalizeLrclibResponse(parsed: unknown): LrclibSearchHit[] {
  if (Array.isArray(parsed)) return parsed as LrclibSearchHit[];
  if (parsed && typeof parsed === 'object') {
    const o = parsed as LrclibSearchHit;
    if (
      o.syncedLyrics ||
      o.plainLyrics ||
      o.trackName ||
      o.name ||
      typeof o.id === 'number'
    ) {
      return [o];
    }
  }
  return [];
}

export function pickBestLrclibHit(
  items: LrclibSearchHit[],
  opts: { title: string; artist: string; durationSec?: number },
): LrclibSearchHit | null {
  const wantTitle = norm(opts.title);
  const wantArtist = norm(opts.artist);
  const cand = (Array.isArray(items) ? items : []).filter((h) => {
    if (!h || h.instrumental) return false;
    return hasLyricsBody(h);
  });
  if (!cand.length) return null;

  const scored = cand.map((h, idx) => {
    const tn = norm(String(h.trackName || h.name || ''));
    const an = norm(String(h.artistName || ''));
    const exact = wantTitle && wantArtist && tn === wantTitle && an === wantArtist;
    const hasSync = !!String(h.syncedLyrics ?? '').trim();
    const hasPlain = !!String(h.plainLyrics ?? '').trim();
    const dd = durationDiff(h, opts.durationSec);
    return { h, idx, exact, hasSync, hasPlain, dd };
  });

  scored.sort((a, b) => {
    if (a.exact !== b.exact) return a.exact ? -1 : 1;
    if (a.hasSync !== b.hasSync) return a.hasSync ? -1 : 1;
    if (a.dd !== b.dd) return a.dd - b.dd;
    if (a.hasPlain !== b.hasPlain) return a.hasPlain ? -1 : 1;
    return a.idx - b.idx;
  });

  return scored[0]?.h ?? null;
}

export function plainTextFromSynced(lines: SyncedLyricLine[]): string {
  return lines.map((l) => l.text).join('\n');
}

export function synthesizeRawLrc(lines: Array<{ time: number; text: string }>): string | null {
  if (!lines.length) return null;
  return lines
    .map((l) => {
      const totalSec = Math.max(0, Number(l.time) || 0);
      const mins = Math.floor(totalSec / 60);
      const secs = (totalSec - mins * 60).toFixed(2).padStart(5, '0');
      return `[${String(mins).padStart(2, '0')}:${secs}] ${String(l.text || '').trim()}`;
    })
    .join('\n');
}