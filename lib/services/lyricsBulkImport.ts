import { catalogPathFromLyricsClientInput, normalizeLyricsPath } from '../../src/shared/lyricsPath';

export type CatalogTrackRow = {
  path: string;
  title?: string;
  name?: string;
  artist?: string;
  artists?: string[];
};

export type ImportLyricsItem = {
  music_name?: string;
  title?: string;
  lyrics?: string;
  artists?: Array<{ name?: string } | string>;
  files?: { audio_file?: string };
  /** ISO date string e.g. "2026-04-02" — written to track metadata override when present */
  created_date?: string;
  /** Playlist assignments from the import JSON */
  playlists?: Array<{ id: number; name: string }>;
};

export type ImportLyricsPayload = {
  artists?: Array<{
    name?: string;
    items?: ImportLyricsItem[];
  }>;
  items?: ImportLyricsItem[];
};

export type LyricsBulkEntry = {
  text: string;
  kind: 'plain';
  source: 'manual';
  updatedBy: string;
  updatedAt: number;
  history: { username: string; at: number }[];
};

export type LyricsBulkMatchResult = {
  importItems: number;
  withLyrics: number;
  matched: number;
  saved: number;
  unmatched: number;
  skippedEmptyLyrics: number;
  duplicateMatches: number;
  unmatchedSamples: Array<{ title: string; artist: string; reason: string }>;
  /** Tracks whose created_date was found in the import JSON and should be persisted */
  createdDateUpdates: Array<{ path: string; created_date: string }>;
  /** Playlist assignments extracted from the import JSON */
  playlistUpdates: Array<{ trackPath: string; playlists: Array<{ id: number; name: string }> }>;
};

/** Normalize title/artist for fuzzy catalog matching. */
export function normalizeLyricsMatchKey(s: string): string {
  let t = String(s || '').trim().toLowerCase();
  try {
    t = decodeURIComponent(t);
  } catch {
    /* ignore */
  }
  t = t.replace(/\.(mp3|flac|m4a|wav|ogg|aac)$/i, '');
  t = t.replace(/^\d+[_\-\s]+/, '');
  t = t.replace(/\\/g, '/');
  t = t.replace(/[._\-–—،,;:!?()[\]{}«»"'`]+/g, ' ');
  t = t.replace(/\s+/g, ' ').trim();
  return t;
}

function fileBaseKey(audioFile: string): string {
  const norm = normalizeLyricsPath(audioFile);
  const base = norm.split('/').pop() || norm;
  return normalizeLyricsMatchKey(base);
}

function itemTitle(item: ImportLyricsItem): string {
  return String(item.music_name || item.title || '').trim();
}

function itemArtists(item: ImportLyricsItem, fallbackArtist?: string): string[] {
  const names = new Set<string>();
  if (fallbackArtist?.trim()) names.add(fallbackArtist.trim());
  for (const a of item.artists || []) {
    if (typeof a === 'string') {
      if (a.trim()) names.add(a.trim());
    } else if (a?.name?.trim()) {
      names.add(a.name.trim());
    }
  }
  return [...names];
}

/** Flatten supported JSON shapes into import rows. */
export function flattenImportPayload(payload: ImportLyricsPayload): ImportLyricsItem[] {
  const out: ImportLyricsItem[] = [];
  if (Array.isArray(payload.items)) {
    out.push(...payload.items);
  }
  for (const artist of payload.artists || []) {
    const fallback = String(artist.name || '').trim();
    for (const item of artist.items || []) {
      out.push({ ...item, artists: item.artists?.length ? item.artists : fallback ? [{ name: fallback }] : [] });
    }
  }
  return out;
}

type TrackIndex = {
  byTitleArtist: Map<string, CatalogTrackRow[]>;
  byTitle: Map<string, CatalogTrackRow[]>;
  byFileBase: Map<string, CatalogTrackRow[]>;
};

export function buildCatalogTrackIndex(tracks: CatalogTrackRow[]): TrackIndex {
  const byTitleArtist = new Map<string, CatalogTrackRow[]>();
  const byTitle = new Map<string, CatalogTrackRow[]>();
  const byFileBase = new Map<string, CatalogTrackRow[]>();

  const push = (map: Map<string, CatalogTrackRow[]>, key: string, track: CatalogTrackRow) => {
    if (!key) return;
    const list = map.get(key) || [];
    list.push(track);
    map.set(key, list);
  };

  for (const track of tracks) {
    const path = normalizeLyricsPath(track.path || '');
    if (!path) continue;
    const title = String(track.title || track.name || path.split('/').pop() || '').trim();
    const primaryArtist = String(track.artist || '').trim();
    const titleKey = normalizeLyricsMatchKey(title);
    const taKey = normalizeLyricsMatchKey(`${title}|${primaryArtist}`);
    push(byTitleArtist, taKey, track);
    push(byTitle, titleKey, track);
    push(byFileBase, fileBaseKey(path), track);

    for (const a of track.artists || []) {
      const an = String(a || '').trim();
      if (!an || an === primaryArtist) continue;
      push(byTitleArtist, normalizeLyricsMatchKey(`${title}|${an}`), track);
    }
  }

  return { byTitleArtist, byTitle, byFileBase };
}

function pickUnique(candidates: CatalogTrackRow[]): CatalogTrackRow | null {
  const seen = new Set<string>();
  const unique: CatalogTrackRow[] = [];
  for (const t of candidates) {
    const p = normalizeLyricsPath(t.path);
    if (!p || seen.has(p)) continue;
    seen.add(p);
    unique.push(t);
  }
  if (unique.length === 1) return unique[0]!;
  return null;
}

export function matchImportItemToTrack(
  item: ImportLyricsItem,
  index: TrackIndex,
  parentArtist?: string,
): { track: CatalogTrackRow | null; reason: string } {
  const title = itemTitle(item);
  const lyrics = String(item.lyrics || '').trim();
  if (!lyrics) return { track: null, reason: 'no_lyrics' };
  if (!title) return { track: null, reason: 'no_title' };

  const audioFile = String(item.files?.audio_file || '').trim();
  if (audioFile) {
    const fb = fileBaseKey(audioFile);
    const byFile = index.byFileBase.get(fb);
    const picked = byFile ? pickUnique(byFile) : null;
    if (picked) return { track: picked, reason: 'file_base' };
  }

  const artists = itemArtists(item, parentArtist);
  for (const artistName of artists) {
    const key = normalizeLyricsMatchKey(`${title}|${artistName}`);
    const list = index.byTitleArtist.get(key);
    const picked = list ? pickUnique(list) : null;
    if (picked) return { track: picked, reason: 'title_artist' };
  }

  const titleKey = normalizeLyricsMatchKey(title);
  const byTitle = index.byTitle.get(titleKey);
  const pickedTitle = byTitle ? pickUnique(byTitle) : null;
  if (pickedTitle) return { track: pickedTitle, reason: 'title_unique' };

  if (byTitle && byTitle.length > 1) return { track: null, reason: 'ambiguous_title' };
  return { track: null, reason: 'not_found' };
}

export function applyLyricsBulkImport(opts: {
  payload: ImportLyricsPayload;
  tracks: CatalogTrackRow[];
  lyricsDoc: { entries: Record<string, LyricsBulkEntry> };
  adminUser: string;
  overwrite?: boolean;
}): LyricsBulkMatchResult {
  const { payload, tracks, lyricsDoc, adminUser, overwrite = true } = opts;
  const flat = flattenImportPayload(payload);
  const index = buildCatalogTrackIndex(tracks);

  const result: LyricsBulkMatchResult = {
    importItems: flat.length,
    withLyrics: 0,
    matched: 0,
    saved: 0,
    unmatched: 0,
    skippedEmptyLyrics: 0,
    duplicateMatches: 0,
    unmatchedSamples: [],
    createdDateUpdates: [],
    playlistUpdates: [],
  };

  const parentByItem = new Map<ImportLyricsItem, string>();
  for (const artist of payload.artists || []) {
    const name = String(artist.name || '').trim();
    for (const item of artist.items || []) {
      parentByItem.set(item, name);
    }
  }

  for (const item of flat) {
    const lyrics = String(item.lyrics || '').trim();
    if (!lyrics) {
      result.skippedEmptyLyrics += 1;
      continue;
    }
    result.withLyrics += 1;

    const { track, reason } = matchImportItemToTrack(item, index, parentByItem.get(item));
    if (!track?.path) {
      result.unmatched += 1;
      if (result.unmatchedSamples.length < 30) {
        const artists = itemArtists(item, parentByItem.get(item));
        result.unmatchedSamples.push({
          title: itemTitle(item),
          artist: artists[0] || '—',
          reason,
        });
      }
      continue;
    }

    result.matched += 1;
    const storageKey = catalogPathFromLyricsClientInput(track.path);
    if (!storageKey) {
      result.unmatched += 1;
      continue;
    }

    // Collect created_date if present and valid (YYYY-MM-DD)
    const rawDate = String(item.created_date || '').trim();
    if (rawDate && !isNaN(Date.parse(rawDate))) {
      result.createdDateUpdates.push({ path: track.path, created_date: rawDate });
    }

    // Collect playlist assignments if present
    if (Array.isArray(item.playlists) && item.playlists.length > 0) {
      const validPlaylists = item.playlists.filter(
        (p) => p && typeof p.name === 'string' && p.name.trim(),
      );
      if (validPlaylists.length > 0) {
        result.playlistUpdates.push({ trackPath: track.path, playlists: validPlaylists });
      }
    }

    const prev = lyricsDoc.entries[storageKey];
    if (prev?.text?.trim() && !overwrite) continue;

    const history = (prev?.history || []).slice(-9);
    history.push({ username: adminUser, at: Date.now() });
    lyricsDoc.entries[storageKey] = {
      text: lyrics.slice(0, 20000),
      kind: 'plain',
      source: 'manual',
      updatedBy: adminUser,
      updatedAt: Date.now(),
      history,
    };
    result.saved += 1;
  }

  return result;
}

export type ExportLyricsPayload = {
  format: 'khime-lyrics-export-v1';
  exportedAt: number;
  entry_count: number;
  audio_slot_count: number;
  artist_count: number;
  artists: Array<{
    rank: number;
    name: string;
    downloaded_count: number;
    items: Array<{
      music_name: string;
      artists: Array<{ name: string }>;
      lyrics: string;
      files: { audio_file: string };
      catalog_path: string;
    }>;
  }>;
};

export function buildLyricsExportPayload(
  tracks: CatalogTrackRow[],
  entries: Record<string, LyricsBulkEntry>,
): ExportLyricsPayload {
  const trackByPath = new Map<string, CatalogTrackRow>();
  for (const t of tracks) {
    const p = catalogPathFromLyricsClientInput(t.path);
    if (p) trackByPath.set(p, t);
  }

  const byArtist = new Map<
    string,
    ExportLyricsPayload['artists'][0]['items']
  >();

  for (const [rawKey, entry] of Object.entries(entries)) {
    const text = String(entry.text || '').trim();
    if (!text) continue;
    const path = catalogPathFromLyricsClientInput(rawKey);
    const track = trackByPath.get(path);
    const artistName = String(track?.artist || 'نامشخص').trim() || 'نامشخص';
    const title = String(track?.title || track?.name || path.split('/').pop() || path).trim();
    const list = byArtist.get(artistName) || [];
    list.push({
      music_name: title,
      artists: [{ name: artistName }],
      lyrics: text,
      files: { audio_file: path },
      catalog_path: path,
    });
    byArtist.set(artistName, list);
  }

  const artists = [...byArtist.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], 'fa'))
    .map(([name, items], i) => ({
      rank: i + 1,
      name,
      downloaded_count: items.length,
      items,
    }));

  const audio_slot_count = artists.reduce((n, a) => n + a.items.length, 0);

  return {
    format: 'khime-lyrics-export-v1',
    exportedAt: Date.now(),
    entry_count: audio_slot_count,
    audio_slot_count,
    artist_count: artists.length,
    artists,
  };
}
