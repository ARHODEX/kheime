/**
 * Canonical path for lyrics API keys so GET/PUT stay aligned with how tracks
 * are addressed from the client (slashes, encoding, OS-specific separators).
 */
export function normalizeLyricsPath(p: string): string {
    let s = String(p ?? '').trim();
    if (!s) return '';
    try {
        s = decodeURIComponent(s);
    } catch {
        /* ignore malformed escape sequences */
    }
    s = s.replace(/\\/g, '/');
    s = s.replace(/\/{2,}/g, '/');
    return s.trim();
}

/**
 * Map whatever the player sends (catalog path, encoded path, or `/api/stream?file=...`)
 * to the same on-disk key used in the music index and lyrics document.
 */
export type LyricsEntryLike = { text?: string; [key: string]: unknown };

/** Find stored lyrics entry — tolerant of legacy keys / casing. */
export function findLyricsEntry(
    doc: { entries: Record<string, LyricsEntryLike> },
    rawPath: string,
): { storageKey: string; entry: LyricsEntryLike | null } {
    const canon = catalogPathFromLyricsClientInput(rawPath);
    if (!canon) return { storageKey: '', entry: null };

    if (doc.entries[canon]) return { storageKey: canon, entry: doc.entries[canon] };

    const canonLower = canon.toLowerCase();
    const canonBase = canon.split('/').pop()?.toLowerCase() || '';

    for (const k of Object.keys(doc.entries)) {
        const nk = catalogPathFromLyricsClientInput(k);
        if (nk === canon || nk.toLowerCase() === canonLower) {
            return { storageKey: k, entry: doc.entries[k] };
        }
        const nBase = nk.split('/').pop()?.toLowerCase() || '';
        if (canonBase && nBase === canonBase) {
            return { storageKey: k, entry: doc.entries[k] };
        }
    }

    return { storageKey: canon, entry: null };
}

export function catalogPathFromLyricsClientInput(raw: string): string {
    const t = String(raw ?? '').trim();
    if (!t) return '';
    const qIdx = t.indexOf('?');
    if (qIdx >= 0) {
        const qs = t.slice(qIdx + 1);
        try {
            const file = new URLSearchParams(qs).get('file');
            if (file) return normalizeLyricsPath(file);
        } catch {
            /* ignore */
        }
    }
    try {
        const u = new URL(t, 'http://127.0.0.1');
        const file = u.searchParams.get('file');
        if (file && (u.pathname.includes('stream') || u.pathname.includes('/api/stream'))) {
            return normalizeLyricsPath(file);
        }
    } catch {
        /* ignore */
    }
    return normalizeLyricsPath(t);
}
