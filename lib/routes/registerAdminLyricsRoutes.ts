import zlib from 'zlib';
import { promisify } from 'util';
import type { Express, Request, Response } from 'express';
import multer from 'multer';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { meili, LYRICS_INDEX } from '../services/meiliClient';
import { sanitizeHighlightHtml } from '../../src/shared/highlightHtml';
import {
  applyLyricsBulkImport,
  buildLyricsExportPayload,
  flattenImportPayload,
  type CatalogTrackRow,
  type ImportLyricsPayload,
  type LyricsBulkEntry,
} from '../services/lyricsBulkImport';
import { setTrackOverride } from '../services/musicMetadataOverrides';
import {
  buildLrclibGetUrl,
  buildLrclibQuerySearchUrl,
  buildLrclibSearchUrl,
  DEFAULT_LYRICS_SETTINGS,
  fetchLyricsUrlDirect,
} from '../services/lyricsFetcher';
import {
  normalizeLrclibResponse,
  parseLrcSyncedBody,
  pickBestLrclibHit,
  plainTextFromSynced,
  type LrclibSearchHit,
} from '../utils/lyricsSync';
import { catalogPathFromLyricsClientInput } from '../../src/shared/lyricsPath';

import { mutateLyricsDoc as storeMutateLyricsDoc, type LyricsDoc } from '../services/lyricsStore';

const gzip = promisify(zlib.gzip);

function meiliId(trackPath: string): string {
  return Buffer.from(trackPath).toString('base64').replace(/[^a-zA-Z0-9]/g, '');
}

export type AdminLyricsMutator<T = unknown> = (doc: { entries: Record<string, LyricsBulkEntry> }) =>
  | Promise<{ doc: { entries: Record<string, LyricsBulkEntry> }; result: T; changed?: boolean; verify?: Array<{ key: string; expectedUpdatedAt: number | null }> }>
  | { doc: { entries: Record<string, LyricsBulkEntry> }; result: T; changed?: boolean; verify?: Array<{ key: string; expectedUpdatedAt: number | null }> };

export type AdminLyricsRouteDeps = {
  store: MontiboxDataStore;
  adminAuthenticate: (req: Request, res: Response, next: () => void) => void;
  getMusicIndex: () => CatalogTrackRow[];
  loadLyricsDoc: () => Promise<{ entries: Record<string, LyricsBulkEntry> }>;
  saveLyricsDoc: (doc: { entries: Record<string, LyricsBulkEntry> }) => Promise<void>;
  mutateLyricsDoc?: <T = unknown>(mutator: AdminLyricsMutator<T>) => Promise<T>;
  invalidateLyricsDocCache: () => void;
  onLyricsMetaChanged?: (path: string, hasLyrics: boolean, lyricsKind: 'synced' | 'plain' | null) => void;
  adminUsername: (req: Request) => string;
  uploadsDir: string;
};

const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 32 * 1024 * 1024 },
});

function parseImportBody(raw: unknown): ImportLyricsPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as ImportLyricsPayload;
  if (Array.isArray(o.artists) || Array.isArray(o.items)) return o;
  return null;
}

export function registerAdminLyricsRoutes(app: Express, deps: AdminLyricsRouteDeps) {
  const {
    store,
    adminAuthenticate,
    getMusicIndex,
    loadLyricsDoc,
    saveLyricsDoc,
    mutateLyricsDoc,
    invalidateLyricsDocCache,
    onLyricsMetaChanged,
    adminUsername,
  } = deps;

  const runAtomicLyricsMutation = async <T>(mutator: AdminLyricsMutator<T>): Promise<T> => {
    if (mutateLyricsDoc) return mutateLyricsDoc(mutator);
    return storeMutateLyricsDoc(store, mutator as unknown as Parameters<typeof storeMutateLyricsDoc<T>>[1]);
  };

  app.post(
    '/api/admin/lyrics/import',
    adminAuthenticate,
    importUpload.single('file'),
    async (req, res) => {
      res.setHeader('Cache-Control', 'private, no-store');
      try {
        let payload: ImportLyricsPayload | null = null;

        if (req.file?.buffer?.length) {
          const text = req.file.buffer.toString('utf8');
          payload = parseImportBody(JSON.parse(text));
        } else if (req.body && typeof req.body === 'object') {
          payload = parseImportBody(req.body);
        }

        if (!payload) {
          return res.status(400).json({
            error: 'invalid_payload',
            message: 'JSON ???? ???? artists[] ?? items[] ????.',
          });
        }

        const flat = flattenImportPayload(payload);
        if (!flat.length) {
          return res.status(400).json({ error: 'empty_import', message: '??? ????? ?? ???? ????.' });
        }

        const tracks = getMusicIndex();
        if (!tracks.length) {
          return res.status(503).json({ error: 'catalog_not_ready', message: '?????? ????? ???? ????? ????.' });
        }

        const overwrite = String(req.query.overwrite ?? req.body?.overwrite ?? '1') !== '0';
        const adminActor = adminUsername(req);
        const { stats, changedEntries, totalKeys } = await runAtomicLyricsMutation((doc) => {
          const beforeTs = new Map(
            Object.entries(doc.entries).map(([p, e]) => [p, e.updatedAt]),
          );
          const importStats = applyLyricsBulkImport({
            payload,
            tracks,
            lyricsDoc: doc,
            adminUser: adminActor,
            overwrite,
          });
          const changed = Object.entries(doc.entries).filter(
            ([p, e]) => e.text && (!beforeTs.has(p) || beforeTs.get(p) !== e.updatedAt),
          );
          return {
            doc,
            result: {
              stats: importStats,
              changedEntries: changed,
              totalKeys: Object.keys(doc.entries).length,
            },
          };
        });

        // Fire-and-forget: sync new/updated entries to Meilisearch
        void (async () => {
          try {
            const index = meili.index(LYRICS_INDEX);
            const trackIndex = new Map(
              (tracks as Record<string, unknown>[]).map((t) => [String(t.path || ''), t]),
            );
            const meiliDocs = changedEntries.map(([p, e]) => {
                const t = trackIndex.get(p) as Record<string, unknown> | undefined;
                return {
                  id: meiliId(p),
                  path: p,
                  title: String(t?.title || t?.name || ''),
                  artist: String(t?.artist || ''),
                  lyrics: e.text,
                  coverUrl: String(t?.coverUrl || ''),
                  createdDate: Number(t?.createdDate || t?.created_date || 0),
                };
              });
            if (meiliDocs.length) await index.addDocuments(meiliDocs);
          } catch (e) {
            console.error('[meili] index update failed:', e);
          }
        })();

        // Persist created_date from the import JSON — JSON is the source of truth, always overwrite.
        if (stats.createdDateUpdates.length > 0) {
          const idx = getMusicIndex() as Record<string, unknown>[];
          for (const { path, created_date } of stats.createdDateUpdates) {
            const parsedMs = new Date(created_date).getTime();
            if (isNaN(parsedMs)) continue;
            await setTrackOverride(store, path, { created_date, createdDate: parsedMs });
            const key = path.replace(/\\/g, '/').replace(/^\/+/, '');
            const entry = idx.find((t) =>
              String(t.path || '').replace(/\\/g, '/').replace(/^\/+/, '') === key,
            );
            if (entry) {
              (entry as Record<string, unknown>).created_date = created_date;
              (entry as Record<string, unknown>).createdDate = parsedMs;
            }
          }
        }

        // Process playlist assignments from import JSON
        let playlistAssignmentsCount = 0;
        if (stats.playlistUpdates.length > 0) {
          const cfgRaw = (await store.loadAppDocument<any>('suggestions_config')) || {};
          const playlists: any[] = Array.isArray(cfgRaw.customDailyPlaylists)
            ? cfgRaw.customDailyPlaylists.map((p: any) => ({ ...p, paths: Array.isArray(p.paths) ? [...p.paths] : [] }))
            : [];
          for (const { trackPath, playlists: pls } of stats.playlistUpdates) {
            const normPath = trackPath.replace(/\\/g, '/').replace(/^\/+/, '');
            for (const pl of pls) {
              const plName = String(pl.name || '').trim().toLowerCase();
              const match = playlists.find(
                (p: any) => String(p.name || '').trim().toLowerCase() === plName,
              );
              if (!match) continue;
              if (!match.paths.includes(normPath)) {
                match.paths.push(normPath);
                playlistAssignmentsCount += 1;
              }
            }
          }
          if (playlistAssignmentsCount > 0) {
            await store.saveAppDocument('suggestions_config', { ...cfgRaw, customDailyPlaylists: playlists });
          }
        }

        res.json({
          success: true,
          stats: {
            ...stats,
            createdDateUpdatesCount: stats.createdDateUpdates.length,
            playlistAssignmentsCount,
          },
          storedTotal: totalKeys,
        });
      } catch (err) {
        console.error('[admin/lyrics/import]', err);
        const msg = err instanceof SyntaxError ? '???? JSON ????? ????.' : 'import_failed';
        res.status(500).json({ error: msg });
      }
    },
  );

  app.post('/api/admin/meili/sync-lyrics', adminAuthenticate, async (req, res) => {
    const t0 = Date.now();
    try {
      const { indexAllLyricsToMeili } = await import('../services/meiliIndexer');
      const { indexed } = await indexAllLyricsToMeili(
        store,
        getMusicIndex() as Record<string, unknown>[],
      );
      res.json({ success: true, indexed, took: Date.now() - t0 });
    } catch (err) {
      console.error('[admin/meili/sync-lyrics]', err);
      res.status(500).json({ error: 'sync_failed' });
    }
  });

  // Search stored lyrics text (+ title/artist). Tries Meilisearch first; if the Meili
  // container is down it falls back to an in-memory scan so admin search never goes fully
  // dark. Query: ?q=<text>&limit=&offset=.
  app.get('/api/admin/lyrics/search', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const q = String(req.query.q || '').trim();
    const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    if (!q || q.length < 2) return res.json({ hits: [], total: 0, query: q, source: 'none' });

    // 1) Meilisearch (fast, typo-tolerant)
    try {
      const results = await meili.index(LYRICS_INDEX).search(q, {
        limit,
        offset,
        attributesToSearchOn: ['title', 'artist', 'lyrics'],
        attributesToHighlight: ['lyrics'],
        highlightPreTag: '<mark>',
        highlightPostTag: '</mark>',
        attributesToCrop: ['lyrics'],
        cropLength: 30,
      });
      const hits = (results.hits as Array<Record<string, unknown>>).map((h) => ({
        path: String(h.path || ''),
        title: String(h.title || ''),
        artist: String(h.artist || ''),
        coverUrl: String(h.coverUrl || ''),
        snippet: sanitizeHighlightHtml(String(((h as { _formatted?: Record<string, unknown> })._formatted?.lyrics as string) || '')),
      }));
      return res.json({ hits, total: results.estimatedTotalHits ?? hits.length, query: q, source: 'meili' });
    } catch (err) {
      console.warn('[admin/lyrics/search] meili unavailable, falling back to in-memory scan:', (err as Error)?.message || err);
    }

    // 2) In-memory fallback — substring scan over stored lyrics + title/artist.
    try {
      const needle = q.toLowerCase();
      const doc = await loadLyricsDoc();
      const entries = doc.entries || {};
      const tracks = getMusicIndex() as Array<Record<string, unknown>>;
      const matches: Array<{ path: string; title: string; artist: string; coverUrl: string; snippet: string }> = [];
      for (const t of tracks) {
        const path = String(t.path || '');
        if (!path) continue;
        const title = String(t.title || t.name || '');
        const artist = String(t.artist || '');
        const text = String(entries[path]?.text || '');
        const inMeta = title.toLowerCase().includes(needle) || artist.toLowerCase().includes(needle);
        const pos = text.toLowerCase().indexOf(needle);
        if (!inMeta && pos < 0) continue;
        let snippet = '';
        if (pos >= 0) {
          const start = Math.max(0, pos - 30);
          snippet = (start > 0 ? '…' : '') + text.slice(start, pos + needle.length + 30).trim() + '…';
        }
        matches.push({ path, title, artist, coverUrl: String(t.coverUrl || ''), snippet });
      }
      const total = matches.length;
      return res.json({ hits: matches.slice(offset, offset + limit), total, query: q, source: 'memory' });
    } catch (err2) {
      console.error('[admin/lyrics/search] fallback failed:', err2);
      return res.status(500).json({ error: 'search_failed', hits: [], total: 0, query: q });
    }
  });

  app.get('/api/admin/lyrics/export', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const format = String(req.query.format || 'json').toLowerCase();
      const doc = await loadLyricsDoc();
      const tracks = getMusicIndex();
      const payload = buildLyricsExportPayload(tracks, doc.entries || {});
      const json = JSON.stringify(payload);
      const stamp = new Date().toISOString().slice(0, 10);

      if (format === 'gzip' || format === 'gz') {
        const compressed = await gzip(Buffer.from(json, 'utf8'), { level: 9 });
        res.setHeader('Content-Type', 'application/gzip');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="khime-lyrics-${stamp}.json.gz"`,
        );
        return res.send(compressed);
      }

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="khime-lyrics-${stamp}.json"`);
      res.send(json);
    } catch (err) {
      console.error('[admin/lyrics/export]', err);
      res.status(500).json({ error: 'export_failed' });
    }
  });

  // Search LRCLIB (https://lrclib.net/docs) directly by English track title (with optional artist/album/duration)
  app.post('/api/admin/lyrics/search-lrclib', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const titleEn = String(req.body?.titleEn || req.body?.title || '').trim().slice(0, 220);
      const artist = String(req.body?.artist || '').trim().slice(0, 180);
      const album = String(req.body?.albumEn || req.body?.album || '').trim().slice(0, 180);
      const durationRaw = Number(req.body?.duration);
      const durationSec = Number.isFinite(durationRaw) && durationRaw > 0 ? durationRaw : undefined;
      if (!titleEn) {
        return res.status(400).json({ error: 'title_required', message: 'عنوان انگلیسی ترک برای جستجو در LRCLIB لازم است.' });
      }

      const settings = DEFAULT_LYRICS_SETTINGS();
      const baseUrl = settings.lyricsProviderBaseUrl;
      const urlsToTry: string[] = [];
      if (artist) {
        urlsToTry.push(buildLrclibGetUrl(baseUrl, titleEn, artist, { albumName: album, durationSec }));
        urlsToTry.push(buildLrclibSearchUrl(baseUrl, titleEn, artist, album));
      }
      urlsToTry.push(buildLrclibQuerySearchUrl(baseUrl, titleEn));

      const seenIds = new Set<string>();
      const candidates: Array<{
        id: number | null;
        trackName: string;
        artistName: string;
        albumName: string;
        duration: number | null;
        hasSynced: boolean;
        hasPlain: boolean;
        syncedLyrics: string | null;
        plainLyrics: string | null;
      }> = [];

      for (const url of urlsToTry) {
        const result = await fetchLyricsUrlDirect({
          url,
          maxTimeSec: 12,
          responseFormat: 'lrclib',
          extraAllowedOrigin: baseUrl,
        });
        if (result.status !== 'success' || !result.parsedJson) continue;
        const hits: LrclibSearchHit[] = normalizeLrclibResponse(result.parsedJson);
        for (const h of hits) {
          if (h.instrumental) continue;
          const synced = String(h.syncedLyrics ?? '').trim() || null;
          const plain = String(h.plainLyrics ?? '').trim() || null;
          if (!synced && !plain) continue;
          const key = `${h.id ?? ''}|${String(h.trackName || h.name || '').toLowerCase()}|${String(h.artistName || '').toLowerCase()}`;
          if (seenIds.has(key)) continue;
          seenIds.add(key);
          candidates.push({
            id: typeof h.id === 'number' ? h.id : null,
            trackName: String(h.trackName || h.name || '').trim(),
            artistName: String(h.artistName || '').trim(),
            albumName: String(h.albumName || '').trim(),
            duration: Number.isFinite(Number(h.duration)) && Number(h.duration) > 0 ? Math.round(Number(h.duration)) : null,
            hasSynced: Boolean(synced),
            hasPlain: Boolean(plain),
            syncedLyrics: synced,
            plainLyrics: plain,
          });
        }
        // Stop early if we already found exact synced hits
        if (candidates.some((c) => c.hasSynced) && urlsToTry.indexOf(url) === 0) break;
      }

      candidates.sort((a, b) => {
        if (a.hasSynced !== b.hasSynced) return a.hasSynced ? -1 : 1;
        if (durationSec && a.duration && b.duration) {
          return Math.abs(a.duration - durationSec) - Math.abs(b.duration - durationSec);
        }
        return 0;
      });

      return res.json({
        success: true,
        query: { titleEn, artist, album, durationSec },
        candidates: candidates.slice(0, 15),
      });
    } catch (err) {
      console.error('[admin/lyrics/search-lrclib]', err);
      return res.status(500).json({ error: 'lrclib_search_failed', message: 'خطا در جستجو از LRCLIB.' });
    }
  });

  // ---------------------------------------------------------------------------
  // Bulk LRCLIB Auto-Scan & Lyrics Management System
  // ---------------------------------------------------------------------------
  type ScanMode = 'missing_only' | 'missing_and_plain' | 'all';
  type ScanResultStatus = 'synced' | 'plain' | 'not_found' | 'no_english_title' | 'skipped' | 'error';
  type MatchLevel = 'strong' | 'partial' | 'mismatch';

  type LyricsReviewQueueItem = {
    id: string;
    path: string;
    key: string;
    title: string;
    titleEn: string;
    artist: string;
    existingKind: 'synced' | 'plain' | null;
    matchedTitle: string;
    matchedArtist: string;
    artistConfidence: number;
    titleConfidence: number;
    matchLevel: MatchLevel;
    mismatchWarning: string | null;
    entry: StoredLyricsScanEntry;
    previewSnippet: string;
    createdAt: number;
    createdBy: string;
  };

  type LyricsReviewQueueDoc = {
    version: 1;
    updatedAt: number;
    items: LyricsReviewQueueItem[];
  };

  const LYRICS_REVIEW_QUEUE_DOC_ID = 'lyrics_review_queue';
  const MAX_REVIEW_QUEUE = 500;

  type ScanResultItem = {
    path: string;
    title: string;
    titleEn: string;
    artist: string;
    status: ScanResultStatus;
    matchedTitle?: string;
    matchedArtist?: string;
    matchLevel?: MatchLevel;
    artistConfidence?: number;
    mismatchWarning?: string | null;
    queuedForReview?: boolean;
    message?: string;
    timestamp: number;
  };
  type BulkScanJob = {
    status: 'idle' | 'running' | 'paused' | 'completed' | 'stopped';
    mode: ScanMode;
    allowPlainFallback: boolean;
    startedAt: number | null;
    finishedAt: number | null;
    total: number;
    processed: number;
    foundSynced: number;
    foundPlain: number;
    notFound: number;
    noEnglishTitle: number;
    skipped: number;
    errors: number;
    currentTrack: { path: string; title: string; titleEn: string; artist: string } | null;
    results: ScanResultItem[];
    adminUser: string;
  };

  const scanJob: BulkScanJob = {
    status: 'idle',
    mode: 'missing_only',
    allowPlainFallback: true,
    startedAt: null,
    finishedAt: null,
    total: 0,
    processed: 0,
    foundSynced: 0,
    foundPlain: 0,
    notFound: 0,
    noEnglishTitle: 0,
    skipped: 0,
    errors: 0,
    currentTrack: null,
    results: [],
    adminUser: 'admin',
  };

  const PERSIAN_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
  const LATIN_WORD_RE = /[a-zA-Z]{2,}/;

  function resolveEnglishTitleForLrclib(t: Record<string, unknown>): string {
    const explicit = String(t.titleEn || '').trim();
    if (explicit && LATIN_WORD_RE.test(explicit)) return explicit;
    const rawTitle = String(t.title || '').trim();
    if (rawTitle && LATIN_WORD_RE.test(rawTitle) && !PERSIAN_RE.test(rawTitle)) return rawTitle;
    return '';
  }

  function resolveLyricsKind(entry: unknown): 'synced' | 'plain' | null {
    if (!entry || typeof entry !== 'object') return null;
    const e = entry as { text?: unknown; kind?: unknown; syncedLines?: unknown };
    const text = String(e.text || '').trim();
    const hasSynced = Array.isArray(e.syncedLines) && e.syncedLines.length > 0;
    if (!text && !hasSynced) return null;
    return e.kind === 'synced' || hasSynced ? 'synced' : 'plain';
  }

  function computeCatalogLyricsStats(
    tracks: Array<Record<string, unknown>>,
    entries: Record<string, unknown>,
  ) {
    let syncedCount = 0;
    let plainCount = 0;
    let missingCount = 0;
    let withTitleEnCount = 0;
    for (const t of tracks) {
      const p = String(t.path || '');
      if (!p) continue;
      const key = catalogPathFromLyricsClientInput(p);
      const entry = entries[key] ?? entries[p];
      const kind = resolveLyricsKind(entry);
      if (kind === 'synced') syncedCount += 1;
      else if (kind === 'plain') plainCount += 1;
      else missingCount += 1;
      if (resolveEnglishTitleForLrclib(t)) withTitleEnCount += 1;
    }
    return {
      totalTracks: tracks.length,
      syncedCount,
      plainCount,
      missingCount,
      withTitleEnCount,
    };
  }

  function sleepMs(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  type StoredLyricsScanEntry = {
    text: string;
    kind: 'synced' | 'plain';
    source: 'lrclib' | 'lyrics.ovh' | 'manual' | 'import';
    syncedLines?: { time: number; text: string }[];
    rawLrc?: string | null;
    lrclibId?: number | null;
    updatedBy: string;
    updatedAt: number;
  };

  const HONORIFIC_RE = /^(haj|haji|hajj|karbalaei|karbalai|karbalaee|seyyed|seyed|sayyed|sayed|syed|ostad|sheikh|shaykh|mullah|mulla|ahang|madah|maddah|noheh|حاج|حاجی|کربلایی|سید|استاد|شیخ|ملا|مرحوم)$/i;

  function normalizeMatchTokens(raw: string): string[] {
    const cleaned = String(raw || '')
      .toLowerCase()
      .replace(/ي/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/[\u200c\u200f]/g, ' ')
      .replace(/[^a-z0-9\u0600-\u06ff\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned) return [];
    return cleaned
      .split(' ')
      .map((t) => t.trim())
      .filter((t) => t.length >= 2 && !HONORIFIC_RE.test(t));
  }

  function tokenOverlapScore(aRaw: string, bRaw: string): number {
    const a = normalizeMatchTokens(aRaw);
    const b = normalizeMatchTokens(bRaw);
    if (!a.length || !b.length) return 0;
    const aJoined = a.join(' ');
    const bJoined = b.join(' ');
    if (aJoined === bJoined) return 100;
    if (aJoined.includes(bJoined) || bJoined.includes(aJoined)) return 88;
    const bSet = new Set(b);
    let hit = 0;
    for (const tok of a) {
      if (bSet.has(tok) || b.some((bt) => bt.length >= 4 && tok.length >= 4 && (bt.includes(tok) || tok.includes(bt)))) {
        hit += 1;
      }
    }
    const maxLen = Math.max(a.length, b.length);
    const minLen = Math.min(a.length, b.length);
    const jaccard = hit / Math.max(1, maxLen + minLen - hit);
    const recall = hit / Math.max(1, minLen);
    return Math.min(100, Math.round((jaccard * 0.55 + recall * 0.45) * 100));
  }

  function computeArtistTitleMatch(params: {
    trackArtist: string;
    trackTitleEn: string;
    matchedArtist: string;
    matchedTitle: string;
  }): {
    artistConfidence: number;
    titleConfidence: number;
    matchLevel: MatchLevel;
    mismatchWarning: string | null;
  } {
    const { trackArtist, trackTitleEn, matchedArtist, matchedTitle } = params;
    const titleConfidence = tokenOverlapScore(trackTitleEn, matchedTitle);
    const hasArtistInfo = Boolean(trackArtist.trim()) && Boolean(matchedArtist.trim());
    const trackArtistHasLatin = /[a-z]{2,}/i.test(trackArtist);
    const matchedArtistHasLatin = /[a-z]{2,}/i.test(matchedArtist);
    const trackArtistHasFa = PERSIAN_RE.test(trackArtist);
    const matchedArtistHasFa = PERSIAN_RE.test(matchedArtist);
    const crossScriptArtist =
      (trackArtistHasFa && !trackArtistHasLatin && matchedArtistHasLatin && !matchedArtistHasFa) ||
      (matchedArtistHasFa && !matchedArtistHasLatin && trackArtistHasLatin && !trackArtistHasFa);

    let artistConfidence = 0;
    if (!hasArtistInfo) {
      artistConfidence = 0;
    } else if (crossScriptArtist) {
      // Cross-script comparison cannot reliably prove equality without transliteration — warn admin!
      artistConfidence = 35;
    } else {
      artistConfidence = tokenOverlapScore(trackArtist, matchedArtist);
    }

    let matchLevel: MatchLevel = 'partial';
    let mismatchWarning: string | null = null;

    if (!hasArtistInfo) {
      matchLevel = titleConfidence >= 75 ? 'partial' : 'mismatch';
      mismatchWarning = 'نام مداح در کاتالوگ یا LRCLIB ثبت نشده؛ حتماً پیش از تأیید بررسی کنید.';
    } else if (crossScriptArtist) {
      matchLevel = 'partial';
      mismatchWarning = `تطبیق مداح بین فارسی و لاتین (${trackArtist} ↔ ${matchedArtist}) نیازمند بررسی دستی است.`;
    } else if (artistConfidence < 45) {
      matchLevel = 'mismatch';
      mismatchWarning = `هشدار عدم تطبیق مداح! ترک متعلق به «${trackArtist}» است ولی لیریکس برای «${matchedArtist}» پیدا شده.`;
    } else if (artistConfidence >= 70 && titleConfidence >= 70) {
      matchLevel = 'strong';
      mismatchWarning = null;
    } else if (titleConfidence < 40) {
      matchLevel = 'mismatch';
      mismatchWarning = `عنوان تطبیق‌یافته («${matchedTitle}») شباهت کمی با «${trackTitleEn}» دارد.`;
    } else {
      matchLevel = 'partial';
      mismatchWarning = `تطبیق نسبی (${artistConfidence}% مداح / ${titleConfidence}% عنوان) — پیش از ذخیره بررسی شود.`;
    }

    return { artistConfidence, titleConfidence, matchLevel, mismatchWarning };
  }

  function makeQueueId(key: string): string {
    return Buffer.from(key).toString('base64url').slice(0, 48);
  }

  function makePreviewSnippet(entry: StoredLyricsScanEntry): string {
    const raw = String(entry.text || '').trim();
    if (!raw) return '';
    return raw.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 5).join('\n').slice(0, 320);
  }

  async function loadReviewQueue(): Promise<LyricsReviewQueueDoc> {
    const raw = await store.loadAppDocument<Partial<LyricsReviewQueueDoc> | null>(LYRICS_REVIEW_QUEUE_DOC_ID);
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) {
      return { version: 1, updatedAt: 0, items: [] };
    }
    return {
      version: 1,
      updatedAt: Number(raw.updatedAt || 0),
      items: (raw.items as LyricsReviewQueueItem[]).slice(0, MAX_REVIEW_QUEUE),
    };
  }

  async function saveReviewQueue(doc: LyricsReviewQueueDoc): Promise<void> {
    doc.updatedAt = Date.now();
    if (doc.items.length > MAX_REVIEW_QUEUE) {
      doc.items = doc.items.slice(0, MAX_REVIEW_QUEUE);
    }
    await store.saveAppDocument(LYRICS_REVIEW_QUEUE_DOC_ID, doc);
  }

  function upsertReviewQueueItem(doc: LyricsReviewQueueDoc, item: LyricsReviewQueueItem): void {
    const idx = doc.items.findIndex((x) => x.key === item.key || x.id === item.id);
    if (idx >= 0) {
      doc.items[idx] = item;
    } else {
      doc.items.unshift(item);
    }
    if (doc.items.length > MAX_REVIEW_QUEUE) {
      doc.items.length = MAX_REVIEW_QUEUE;
    }
  }

  async function autoFetchBestLyricsForTrack(
    track: Record<string, unknown>,
    allowPlainFallback: boolean,
  ): Promise<{
    status: ScanResultStatus;
    entry?: StoredLyricsScanEntry;
    matchedTitle?: string;
    matchedArtist?: string;
    artistConfidence?: number;
    titleConfidence?: number;
    matchLevel?: MatchLevel;
    mismatchWarning?: string | null;
    message?: string;
  }> {
    const titleEn = resolveEnglishTitleForLrclib(track);
    if (!titleEn) {
      return { status: 'no_english_title', message: 'عنوان انگلیسی در متادیتا ثبت نشده است.' };
    }

    const artist = String(track.artist || '').trim().slice(0, 180);
    const album = String(track.albumEn || track.album || '').trim().slice(0, 180);
    const durationRaw = Number(track.duration);
    const durationSec = Number.isFinite(durationRaw) && durationRaw > 0 ? durationRaw : undefined;

    const settings = DEFAULT_LYRICS_SETTINGS();
    const baseUrl = settings.lyricsProviderBaseUrl;
    const urlsToTry: string[] = [];
    if (artist) {
      urlsToTry.push(buildLrclibGetUrl(baseUrl, titleEn, artist, { albumName: album, durationSec }));
      urlsToTry.push(buildLrclibSearchUrl(baseUrl, titleEn, artist, album));
    }
    urlsToTry.push(buildLrclibQuerySearchUrl(baseUrl, titleEn));

    const collected: LrclibSearchHit[] = [];
    let hadNetworkError = false;

    for (const url of urlsToTry) {
      try {
        const result = await fetchLyricsUrlDirect({
          url,
          maxTimeSec: 12,
          responseFormat: 'lrclib',
          extraAllowedOrigin: baseUrl,
        });
        if (result.status !== 'success' || !result.parsedJson) {
          if (result.status === 'error') hadNetworkError = true;
          continue;
        }
        const hits = normalizeLrclibResponse(result.parsedJson);
        for (const h of hits) {
          if (h && !h.instrumental) collected.push(h);
        }
        // Stop early if exact /api/get already delivered synced lyrics
        if (
          urlsToTry.indexOf(url) === 0 &&
          hits.some((h) => !h.instrumental && String(h.syncedLyrics ?? '').trim())
        ) {
          break;
        }
      } catch {
        hadNetworkError = true;
      }
    }

    const filteredCandidates = allowPlainFallback
      ? collected
      : collected.filter((h) => Boolean(String(h.syncedLyrics ?? '').trim()));

    const best = pickBestLrclibHit(filteredCandidates, {
      title: titleEn,
      artist,
      durationSec,
    });

    if (!best) {
      if (hadNetworkError && collected.length === 0) {
        return { status: 'error', message: 'خطای موقت در ارتباط با LRCLIB.' };
      }
      return {
        status: 'not_found',
        message: allowPlainFallback
          ? 'نتیجه‌ای در LRCLIB پیدا نشد.'
          : 'نسخه زمان‌دار در LRCLIB پیدا نشد.',
      };
    }

    const matchedTitle = String(best.trackName || best.name || '').trim();
    const matchedArtist = String(best.artistName || '').trim();
    const matchInfo = computeArtistTitleMatch({
      trackArtist: artist,
      trackTitleEn: titleEn,
      matchedArtist,
      matchedTitle,
    });

    const rawSynced = String(best.syncedLyrics ?? '').trim();
    const rawPlain = String(best.plainLyrics ?? '').trim();
    const parsedSynced = rawSynced ? parseLrcSyncedBody(rawSynced) : [];

    if (parsedSynced.length >= 2) {
      return {
        status: 'synced',
        matchedTitle,
        matchedArtist,
        ...matchInfo,
        entry: {
          text: plainTextFromSynced(parsedSynced),
          kind: 'synced',
          source: 'lrclib',
          syncedLines: parsedSynced,
          rawLrc: rawSynced,
          lrclibId: typeof best.id === 'number' ? best.id : null,
          updatedBy: scanJob.adminUser || 'admin',
          updatedAt: Date.now(),
        },
        message: matchInfo.mismatchWarning
          ? 'متن زمان‌دار (E) در صف تأیید ثبت شد — نیازمند بررسی تطبیق.'
          : 'متن زمان‌دار (E) به صف تأیید اضافه شد.',
      };
    }

    if (allowPlainFallback && rawPlain) {
      return {
        status: 'plain',
        matchedTitle,
        matchedArtist,
        ...matchInfo,
        entry: {
          text: rawPlain,
          kind: 'plain',
          source: 'lrclib',
          syncedLines: undefined,
          rawLrc: null,
          lrclibId: typeof best.id === 'number' ? best.id : null,
          updatedBy: scanJob.adminUser || 'admin',
          updatedAt: Date.now(),
        },
        message: matchInfo.mismatchWarning
          ? 'متن ساده (T) در صف تأیید ثبت شد — نیازمند بررسی تطبیق.'
          : 'متن ساده (T) به صف تأیید اضافه شد.',
      };
    }

    return { status: 'not_found', message: 'نتیجه معتبری برای بررسی یافت نشد.' };
  }

  let activeScanToken = 0;

  const isScanStopped = () => scanJob.status === 'stopped';
  const isScanPaused = () => scanJob.status === 'paused';

  async function runBulkScanLoop(
    token: number,
    queue: Array<Record<string, unknown>>,
    allowPlainFallback: boolean,
    adminUser: string,
  ) {
    const doc = await loadLyricsDoc();
    if (!doc.entries || typeof doc.entries !== 'object') {
      (doc as { entries: Record<string, LyricsBulkEntry> }).entries = {};
    }
    const reviewQueue = await loadReviewQueue();
    let unsavedQueueChanges = 0;

    const flushQueue = async () => {
      if (unsavedQueueChanges === 0) return;
      await saveReviewQueue(reviewQueue);
      unsavedQueueChanges = 0;
    };

    try {
      for (const track of queue) {
        if (token !== activeScanToken || isScanStopped()) break;

        while (isScanPaused() && token === activeScanToken) {
          await sleepMs(350);
        }
        if (token !== activeScanToken || isScanStopped()) break;

        const rawPath = String(track.path || '');
        const key = catalogPathFromLyricsClientInput(rawPath);
        const title = String(track.title || track.name || rawPath);
        const titleEn = resolveEnglishTitleForLrclib(track);
        const artist = String(track.artist || '').trim();

        scanJob.currentTrack = { path: rawPath, title, titleEn, artist };

        const existingEntry = (doc.entries as Record<string, unknown>)[key] ?? (doc.entries as Record<string, unknown>)[rawPath];
        const existingKind = resolveLyricsKind(existingEntry);

        let result;
        if (scanJob.mode === 'missing_only' && existingKind) {
          result = { status: 'skipped' as ScanResultStatus, message: 'دارای متن قبلی' };
        } else if (scanJob.mode === 'missing_and_plain' && existingKind === 'synced') {
          result = { status: 'skipped' as ScanResultStatus, message: 'قبلاً زمان‌دار (E) دارد' };
        } else {
          result = await autoFetchBestLyricsForTrack(track, allowPlainFallback);
        }

        if (token !== activeScanToken || isScanStopped()) break;

        let queuedForReview = false;
        if ((result.status === 'synced' || result.status === 'plain') && result.entry) {
          const shouldQueue =
            scanJob.mode !== 'missing_and_plain' ||
            existingKind !== 'plain' ||
            result.status === 'synced';
          if (shouldQueue) {
            result.entry.updatedBy = adminUser;
            upsertReviewQueueItem(reviewQueue, {
              id: makeQueueId(key),
              path: rawPath,
              key,
              title,
              titleEn,
              artist,
              existingKind,
              matchedTitle: result.matchedTitle || '',
              matchedArtist: result.matchedArtist || '',
              artistConfidence: result.artistConfidence ?? 0,
              titleConfidence: result.titleConfidence ?? 0,
              matchLevel: result.matchLevel || 'partial',
              mismatchWarning: result.mismatchWarning ?? null,
              entry: result.entry,
              previewSnippet: makePreviewSnippet(result.entry),
              createdAt: Date.now(),
              createdBy: adminUser,
            });
            queuedForReview = true;
            unsavedQueueChanges += 1;
            if (result.status === 'synced') scanJob.foundSynced += 1;
            else scanJob.foundPlain += 1;
            if (unsavedQueueChanges >= 4) {
              await flushQueue();
            }
          } else {
            result = { status: 'skipped', message: 'نسخه زمان‌دار جدیدتری یافت نشد' };
            scanJob.skipped += 1;
          }
        } else if (result.status === 'no_english_title') {
          scanJob.noEnglishTitle += 1;
        } else if (result.status === 'not_found') {
          scanJob.notFound += 1;
        } else if (result.status === 'skipped') {
          scanJob.skipped += 1;
        } else {
          scanJob.errors += 1;
        }

        scanJob.processed += 1;
        scanJob.results.unshift({
          path: rawPath,
          title,
          titleEn,
          artist,
          status: result.status,
          matchedTitle: result.matchedTitle,
          matchedArtist: result.matchedArtist,
          matchLevel: result.matchLevel,
          artistConfidence: result.artistConfidence,
          mismatchWarning: result.mismatchWarning,
          queuedForReview,
          message: result.message,
          timestamp: Date.now(),
        });
        if (scanJob.results.length > 500) {
          scanJob.results.length = 500;
        }

        if (result.status !== 'skipped' && result.status !== 'no_english_title') {
          await sleepMs(320);
        }
      }

      await flushQueue();
      if (token === activeScanToken && scanJob.status !== 'stopped') {
        scanJob.status = 'completed';
      }
    } catch (err) {
      console.error('[admin/lyrics/bulk-scan]', err);
      await flushQueue().catch(() => undefined);
      if (token === activeScanToken) {
        scanJob.status = 'stopped';
      }
    } finally {
      if (token === activeScanToken) {
        scanJob.currentTrack = null;
        scanJob.finishedAt = Date.now();
      }
    }
  }

  app.get('/api/admin/lyrics/scan-status', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const resultStatus = String(req.query.resultStatus || 'all');
    const tracks = getMusicIndex() as Array<Record<string, unknown>>;
    const doc = await loadLyricsDoc().catch(() => ({ entries: {} }));
    const stats = computeCatalogLyricsStats(tracks, (doc?.entries ?? {}) as Record<string, unknown>);
    const filteredResults =
      resultStatus === 'all'
        ? scanJob.results
        : scanJob.results.filter((r) => r.status === resultStatus);

    res.json({
      job: {
        status: scanJob.status,
        mode: scanJob.mode,
        allowPlainFallback: scanJob.allowPlainFallback,
        startedAt: scanJob.startedAt,
        finishedAt: scanJob.finishedAt,
        total: scanJob.total,
        processed: scanJob.processed,
        foundSynced: scanJob.foundSynced,
        foundPlain: scanJob.foundPlain,
        notFound: scanJob.notFound,
        noEnglishTitle: scanJob.noEnglishTitle,
        skipped: scanJob.skipped,
        errors: scanJob.errors,
        currentTrack: scanJob.currentTrack,
        results: filteredResults.slice(0, 200),
      },
      stats,
    });
  });

  app.post('/api/admin/lyrics/scan-start', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    if (scanJob.status === 'running' || scanJob.status === 'paused') {
      return res.status(409).json({
        error: 'scan_already_running',
        message: 'یک اسکن خودکار در حال اجراست. ابتدا آن را متوقف کنید.',
      });
    }

    const rawMode = String(req.body?.mode || 'missing_only');
    const mode: ScanMode =
      rawMode === 'missing_and_plain' || rawMode === 'all' ? rawMode : 'missing_only';
    const allowPlainFallback = req.body?.allowPlainFallback !== false;
    const requestedPaths = Array.isArray(req.body?.paths)
      ? new Set(req.body.paths.map((p: unknown) => catalogPathFromLyricsClientInput(String(p || ''))))
      : null;

    const allTracks = getMusicIndex() as Array<Record<string, unknown>>;
    const doc = await loadLyricsDoc().catch(() => ({ entries: {} }));
    const entries = (doc?.entries ?? {}) as Record<string, unknown>;

    const queue = allTracks.filter((t) => {
      const p = String(t.path || '');
      if (!p) return false;
      const key = catalogPathFromLyricsClientInput(p);
      if (requestedPaths && !requestedPaths.has(key)) return false;
      const kind = resolveLyricsKind(entries[key] ?? entries[p]);
      if (mode === 'missing_only') return !kind;
      if (mode === 'missing_and_plain') return kind !== 'synced';
      return true;
    });

    if (!queue.length) {
      return res.json({
        success: true,
        started: false,
        total: 0,
        message: 'هیچ نوایی مطابق با حالت انتخاب‌شده برای اسکن باقی نمانده است.',
      });
    }

    activeScanToken += 1;
    const token = activeScanToken;
    const user = adminUsername(req);

    scanJob.status = 'running';
    scanJob.mode = mode;
    scanJob.allowPlainFallback = allowPlainFallback;
    scanJob.startedAt = Date.now();
    scanJob.finishedAt = null;
    scanJob.total = queue.length;
    scanJob.processed = 0;
    scanJob.foundSynced = 0;
    scanJob.foundPlain = 0;
    scanJob.notFound = 0;
    scanJob.noEnglishTitle = 0;
    scanJob.skipped = 0;
    scanJob.errors = 0;
    scanJob.currentTrack = null;
    scanJob.results = [];
    scanJob.adminUser = user;

    void runBulkScanLoop(token, queue, allowPlainFallback, user);

    res.json({
      success: true,
      started: true,
      total: queue.length,
      mode,
      allowPlainFallback,
    });
  });

  app.post('/api/admin/lyrics/scan-pause', adminAuthenticate, (_req, res) => {
    if (scanJob.status === 'running') scanJob.status = 'paused';
    res.json({ success: true, status: scanJob.status });
  });

  app.post('/api/admin/lyrics/scan-resume', adminAuthenticate, (_req, res) => {
    if (scanJob.status === 'paused') scanJob.status = 'running';
    res.json({ success: true, status: scanJob.status });
  });

  app.post('/api/admin/lyrics/scan-stop', adminAuthenticate, (_req, res) => {
    if (scanJob.status === 'running' || scanJob.status === 'paused') {
      scanJob.status = 'stopped';
      activeScanToken += 1;
      scanJob.currentTrack = null;
      scanJob.finishedAt = Date.now();
    }
    res.json({ success: true, status: scanJob.status });
  });

  app.get('/api/admin/lyrics/overview', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const filter = String(req.query.filter || 'all');
    const q = String(req.query.q || '').trim().toLowerCase();
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(10, Number(req.query.pageSize) || 25));

    const allTracks = getMusicIndex() as Array<Record<string, unknown>>;
    const doc = await loadLyricsDoc().catch(() => ({ entries: {} }));
    const entries = (doc?.entries ?? {}) as Record<string, unknown>;
    const stats = computeCatalogLyricsStats(allTracks, entries);

    let items = allTracks
      .map((t) => {
        const rawPath = String(t.path || '');
        if (!rawPath) return null;
        const key = catalogPathFromLyricsClientInput(rawPath);
        const entry = (entries[key] ?? entries[rawPath]) as
          | { source?: string; updatedAt?: number; updatedBy?: string }
          | undefined;
        const lyricsKind = resolveLyricsKind(entry);
        const title = String(t.title || t.name || rawPath);
        const titleEn = resolveEnglishTitleForLrclib(t);
        const artist = String(t.artist || '');
        const album = String(t.album || '');
        const albumEn = String(t.albumEn || '');
        return {
          path: rawPath,
          title,
          titleEn: titleEn || String(t.titleEn || ''),
          hasEnglishTitle: Boolean(titleEn),
          artist,
          album,
          albumEn,
          duration: Number(t.duration) || 0,
          hasCover: Boolean(t.hasCover),
          hasLyrics: Boolean(lyricsKind),
          lyricsKind,
          source: entry?.source || null,
          updatedAt: typeof entry?.updatedAt === 'number' ? entry.updatedAt : null,
          updatedBy: typeof entry?.updatedBy === 'string' ? entry.updatedBy : null,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    if (filter === 'synced') items = items.filter((x) => x.lyricsKind === 'synced');
    else if (filter === 'plain') items = items.filter((x) => x.lyricsKind === 'plain');
    else if (filter === 'missing') items = items.filter((x) => !x.lyricsKind);
    else if (filter === 'with_en') items = items.filter((x) => x.hasEnglishTitle && !x.lyricsKind);

    if (q) {
      items = items.filter((x) =>
        `${x.title} ${x.titleEn} ${x.artist} ${x.album} ${x.albumEn} ${x.path}`.toLowerCase().includes(q),
      );
    }

    const total = items.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * pageSize;

    res.json({
      items: items.slice(start, start + pageSize),
      total,
      page: safePage,
      pageSize,
      totalPages,
      stats,
    });
  });

  app.post('/api/admin/lyrics/auto-fetch-one', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const rawPath = String(req.body?.path || '').trim();
      if (!rawPath) {
        return res.status(400).json({ error: 'path_required', message: 'مسیر نوا ارسال نشده است.' });
      }
      const allowPlainFallback = req.body?.allowPlainFallback !== false;
      const key = catalogPathFromLyricsClientInput(rawPath);
      const track = (getMusicIndex() as Array<Record<string, unknown>>).find(
        (t) => catalogPathFromLyricsClientInput(String(t.path || '')) === key,
      );
      if (!track) {
        return res.status(404).json({ error: 'track_not_found', message: 'نوا در کاتالوگ پیدا نشد.' });
      }

      const result = await autoFetchBestLyricsForTrack(track, allowPlainFallback);
      if ((result.status === 'synced' || result.status === 'plain') && result.entry) {
        const doc = await loadLyricsDoc();
        const existingKind = resolveLyricsKind((doc.entries as Record<string, unknown>)[key] ?? (doc.entries as Record<string, unknown>)[rawPath]);
        const user = adminUsername(req);
        result.entry.updatedBy = user;
        const queueDoc = await loadReviewQueue();
        const queueItem: LyricsReviewQueueItem = {
          id: makeQueueId(key),
          path: rawPath,
          key,
          title: String(track.title || track.name || rawPath),
          titleEn: resolveEnglishTitleForLrclib(track),
          artist: String(track.artist || '').trim(),
          existingKind,
          matchedTitle: result.matchedTitle || '',
          matchedArtist: result.matchedArtist || '',
          artistConfidence: result.artistConfidence ?? 0,
          titleConfidence: result.titleConfidence ?? 0,
          matchLevel: result.matchLevel || 'partial',
          mismatchWarning: result.mismatchWarning ?? null,
          entry: result.entry,
          previewSnippet: makePreviewSnippet(result.entry),
          createdAt: Date.now(),
          createdBy: user,
        };
        upsertReviewQueueItem(queueDoc, queueItem);
        await saveReviewQueue(queueDoc);
        return res.json({
          success: true,
          queuedForReview: true,
          queueItemId: queueItem.id,
          status: result.status,
          lyricsKind: result.entry.kind,
          matchedTitle: result.matchedTitle,
          matchedArtist: result.matchedArtist,
          matchLevel: queueItem.matchLevel,
          artistConfidence: queueItem.artistConfidence,
          mismatchWarning: queueItem.mismatchWarning,
          message: queueItem.mismatchWarning
            ? `در صف تأیید ثبت شد (هشدار تطبیق مداح: ${queueItem.matchedArtist || 'نامشخص'})`
            : 'در صف تأیید لیریکس ثبت شد — پس از بررسی تأیید کنید.',
        });
      }

      return res.json({
        success: false,
        status: result.status,
        message: result.message || 'متن مناسب یافت نشد.',
      });
    } catch (err) {
      console.error('[admin/lyrics/auto-fetch-one]', err);
      return res.status(500).json({ error: 'auto_fetch_failed', message: 'خطا در دریافت خودکار لیریکس.' });
    }
  });

  app.get('/api/admin/lyrics/review-queue', adminAuthenticate, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const queueDoc = await loadReviewQueue();
      const items = [...queueDoc.items].sort((a, b) => b.createdAt - a.createdAt);
      let strong = 0;
      let partial = 0;
      let mismatch = 0;
      for (const it of items) {
        if (it.matchLevel === 'strong') strong += 1;
        else if (it.matchLevel === 'mismatch') mismatch += 1;
        else partial += 1;
      }
      res.json({
        items: items.map((it) => ({
          id: it.id,
          path: it.path,
          key: it.key,
          title: it.title,
          titleEn: it.titleEn,
          artist: it.artist,
          existingKind: it.existingKind,
          matchedTitle: it.matchedTitle,
          matchedArtist: it.matchedArtist,
          artistConfidence: it.artistConfidence,
          titleConfidence: it.titleConfidence,
          matchLevel: it.matchLevel,
          mismatchWarning: it.mismatchWarning,
          lyricsKind: it.entry.kind,
          previewSnippet: it.previewSnippet,
          createdAt: it.createdAt,
          createdBy: it.createdBy,
        })),
        counts: {
          total: items.length,
          strong,
          partial,
          mismatch,
        },
        updatedAt: queueDoc.updatedAt,
      });
    } catch (err) {
      console.error('[admin/lyrics/review-queue GET]', err);
      res.status(500).json({ error: 'queue_load_failed', message: 'خطا در دریافت صف تأیید لیریکس.' });
    }
  });

  app.post('/api/admin/lyrics/review-queue/approve', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const onlyStrong = Boolean(req.body?.onlyStrong);
      const ids = Array.isArray(req.body?.ids)
        ? new Set(req.body.ids.map((x: unknown) => String(x || '').trim()).filter(Boolean))
        : null;

      const queueDoc = await loadReviewQueue();
      const targets = queueDoc.items.filter((it) => {
        if (onlyStrong) return it.matchLevel === 'strong';
        if (ids && ids.size > 0) return ids.has(it.id);
        return false;
      });

      if (!targets.length) {
        return res.status(400).json({ error: 'no_items_selected', message: 'هیچ موردی برای تأیید انتخاب نشده است.' });
      }

      const user = adminUsername(req);
      const approvedIds = await runAtomicLyricsMutation((lyricsDoc) => {
        if (!lyricsDoc.entries || typeof lyricsDoc.entries !== 'object') {
          (lyricsDoc as { entries: Record<string, LyricsBulkEntry> }).entries = {};
        }
        const idsDone = new Set<string>();
        const verifySpecs: Array<{ key: string; expectedUpdatedAt: number | null }> = [];
        for (const it of targets) {
          const prev = (lyricsDoc.entries as Record<string, { updatedAt?: number }>)[it.key];
          const now = Math.max(Date.now(), (prev?.updatedAt || 0) + 1);
          const savedEntry: StoredLyricsScanEntry = {
            ...it.entry,
            updatedBy: user,
            updatedAt: now,
          };
          (lyricsDoc.entries as Record<string, unknown>)[it.key] = savedEntry;
          onLyricsMetaChanged?.(it.path, true, savedEntry.kind);
          verifySpecs.push({ key: it.key, expectedUpdatedAt: now });
          idsDone.add(it.id);
        }
        return { doc: lyricsDoc, result: idsDone, verify: verifySpecs };
      });

      queueDoc.items = queueDoc.items.filter((it) => !approvedIds.has(it.id));
      await saveReviewQueue(queueDoc);

      res.json({
        success: true,
        approvedCount: approvedIds.size,
        remainingCount: queueDoc.items.length,
      });
    } catch (err) {
      console.error('[admin/lyrics/review-queue/approve]', err);
      res.status(500).json({ error: 'approve_failed', message: 'خطا در تأیید و ذخیره لیریکس.' });
    }
  });

  app.delete('/api/admin/lyrics/review-queue/:id', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const id = String(req.params.id || '').trim();
      const queueDoc = await loadReviewQueue();
      const before = queueDoc.items.length;
      queueDoc.items = queueDoc.items.filter((it) => it.id !== id);
      if (queueDoc.items.length !== before) {
        await saveReviewQueue(queueDoc);
      }
      res.json({ success: true, removed: before - queueDoc.items.length, remainingCount: queueDoc.items.length });
    } catch (err) {
      console.error('[admin/lyrics/review-queue/:id DELETE]', err);
      res.status(500).json({ error: 'queue_delete_failed' });
    }
  });

  app.delete('/api/admin/lyrics/review-queue', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const onlyMismatch = String(req.query.onlyMismatch || '') === '1';
      const queueDoc = await loadReviewQueue();
      const before = queueDoc.items.length;
      if (onlyMismatch) {
        queueDoc.items = queueDoc.items.filter((it) => it.matchLevel !== 'mismatch');
      } else {
        queueDoc.items = [];
      }
      await saveReviewQueue(queueDoc);
      res.json({ success: true, removed: before - queueDoc.items.length, remainingCount: queueDoc.items.length });
    } catch (err) {
      console.error('[admin/lyrics/review-queue DELETE]', err);
      res.status(500).json({ error: 'queue_clear_failed' });
    }
  });

  app.delete('/api/admin/lyrics/entry', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const rawPath = String(req.body?.path || req.query?.path || '').trim();
      if (!rawPath) return res.status(400).json({ error: 'path_required' });
      const key = catalogPathFromLyricsClientInput(rawPath);
      await runAtomicLyricsMutation((doc) => {
        const entries = (doc.entries ?? {}) as Record<string, unknown>;
        delete entries[key];
        delete entries[rawPath];
        return {
          doc,
          result: true,
          verify: [{ key, expectedUpdatedAt: null }],
        };
      });
      onLyricsMetaChanged?.(rawPath, false, null);
      return res.json({ success: true });
    } catch (err) {
      console.error('[admin/lyrics/entry delete]', err);
      return res.status(500).json({ error: 'delete_failed' });
    }
  });
}