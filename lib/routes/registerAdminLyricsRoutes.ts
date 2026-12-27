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
import { normalizeLrclibResponse, type LrclibSearchHit } from '../utils/lyricsSync';

const gzip = promisify(zlib.gzip);

function meiliId(trackPath: string): string {
  return Buffer.from(trackPath).toString('base64').replace(/[^a-zA-Z0-9]/g, '');
}

export type AdminLyricsRouteDeps = {
  store: MontiboxDataStore;
  adminAuthenticate: (req: Request, res: Response, next: () => void) => void;
  getMusicIndex: () => CatalogTrackRow[];
  loadLyricsDoc: () => Promise<{ entries: Record<string, LyricsBulkEntry> }>;
  saveLyricsDoc: (doc: { entries: Record<string, LyricsBulkEntry> }) => Promise<void>;
  invalidateLyricsDocCache: () => void;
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
    invalidateLyricsDocCache,
    adminUsername,
  } = deps;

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

        const doc = await loadLyricsDoc();
        // Snapshot updatedAt per entry so we can detect what changed after import
        const beforeTs = new Map(
          Object.entries(doc.entries).map(([p, e]) => [p, e.updatedAt]),
        );
        const overwrite = String(req.query.overwrite ?? req.body?.overwrite ?? '1') !== '0';
        const stats = applyLyricsBulkImport({
          payload,
          tracks,
          lyricsDoc: doc,
          adminUser: adminUsername(req),
          overwrite,
        });

        await saveLyricsDoc(doc);
        invalidateLyricsDocCache();

        // Fire-and-forget: sync new/updated entries to Meilisearch
        void (async () => {
          try {
            const index = meili.index(LYRICS_INDEX);
            const trackIndex = new Map(
              (tracks as Record<string, unknown>[]).map((t) => [String(t.path || ''), t]),
            );
            const meiliDocs = Object.entries(doc.entries)
              .filter(([p, e]) => e.text && (!beforeTs.has(p) || beforeTs.get(p) !== e.updatedAt))
              .map(([p, e]) => {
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
          storedTotal: Object.keys(doc.entries).length,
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
}