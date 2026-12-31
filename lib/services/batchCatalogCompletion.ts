import fs from 'fs';
import path from 'path';
import type { Express, RequestHandler } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { containInsideStorage } from '../utils/storagePath';
import {
  ensureOptimizedTrackSidecarFromAudio,
  writeOptimizedTrackSidecar,
} from '../utils/imageOptimizer';
import {
  applyOverrideToTrack,
  bumpCatalogVersion,
  setManyTrackOverrides,
  type TrackMetadataOverride,
} from './musicMetadataOverrides';
import { catalogPathFromLyricsClientInput } from '../../src/shared/lyricsPath';
import { detectTrackOccasions } from '../../src/shared/occasions';

export type BatchCatalogScopes = {
  covers: boolean;
  occasions: boolean;
  titleEn: boolean;
  lyrics: boolean;
};

export type BatchCatalogPreview = {
  totalTracks: number;
  missingCover: number;
  missingOccasions: number;
  fillableOccasions: number;
  missingTitleEn: number;
  missingLyrics: number;
};

export type BatchCatalogLogItem = {
  at: number;
  kind: 'cover' | 'occasion' | 'titleEn' | 'lyrics' | 'info' | 'error';
  text: string;
};

export type BatchCatalogJobStatus = {
  status: 'idle' | 'running' | 'completed' | 'cancelled' | 'error';
  processed: number;
  total: number;
  fixedCovers: number;
  fixedOccasions: number;
  fixedTitleEn: number;
  fixedLyrics: number;
  skippedCount: number;
  startedAt: number | null;
  finishedAt: number | null;
  actor: string | null;
  scopes: BatchCatalogScopes;
  recentLogs: BatchCatalogLogItem[];
  errorMessage?: string | null;
};

export type BatchCatalogCompletionDeps = {
  store: MontiboxDataStore;
  storageDir: string;
  adminAuthenticate: RequestHandler;
  getMusicIndex: () => Record<string, any>[];
  loadMusicIndexCache: () => Promise<{
    version: 1;
    updatedAt: number;
    tracks: Record<string, { size: number; modified: number; track: Record<string, any> }>;
  }>;
  saveMusicIndexCache: (cache: {
    version: 1;
    updatedAt: number;
    tracks: Record<string, { size: number; modified: number; track: Record<string, any> }>;
  }) => void;
  loadLyricsDoc: () => Promise<{ entries: Record<string, any> }>;
  saveLyricsDoc: (doc: { entries: Record<string, any> }) => Promise<void>;
  mutateLyricsDoc?: (mutator: (doc: { entries: Record<string, any> }) => { doc: { entries: Record<string, any> }; result: unknown; changed?: boolean }) => Promise<unknown>;
  updateSingleLyricsMeta: (trackPath: string, hasLyrics: boolean, lyricsKind: 'synced' | 'plain' | null) => void;
  suggestTitleEn?: (titleFa: string, artist: string) => Promise<string>;
  fetchLrclibLyrics?: (track: {
    path: string;
    title: string;
    artist: string;
    album?: string;
    duration?: number;
  }) => Promise<{
    text: string;
    kind: 'synced' | 'plain';
    syncedLines?: any[];
    rawLrc?: string | null;
    lrclibId?: number | null;
  } | null>;
  logActivity?: (req: any, action: string, details?: string) => void;
};

function isLatinOnly(text: string): boolean {
  return /^[a-z0-9\s\-_.'()]+$/i.test(text);
}

function fallbackTransliterateTitle(input: string): string {
  const map: Record<string, string> = {
    'ا': 'a', 'آ': 'a', 'أ': 'a', 'إ': 'e', 'ب': 'b', 'پ': 'p', 'ت': 't', 'ث': 's',
    'ج': 'j', 'چ': 'ch', 'ح': 'h', 'خ': 'kh', 'د': 'd', 'ذ': 'z', 'ر': 'r', 'ز': 'z',
    'ژ': 'zh', 'س': 's', 'ش': 'sh', 'ص': 's', 'ض': 'z', 'ط': 't', 'ظ': 'z', 'ع': 'a',
    'غ': 'gh', 'ف': 'f', 'ق': 'gh', 'ک': 'k', 'ك': 'k', 'گ': 'g', 'ل': 'l', 'م': 'm',
    'ن': 'n', 'و': 'o', 'ه': 'h', 'ة': 'h', 'ی': 'i', 'ي': 'i', 'ئ': 'y', 'ء': '',
    '‌': ' ',
  };
  const raw = String(input || '')
    .split('')
    .map((ch) => (map[ch] !== undefined ? map[ch] : ch))
    .join('')
    .replace(/[^\x20-\x7E]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return 'Khime Track';
  return raw.replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 90);
}

function findSidecarCoverFile(storageDir: string, relPath: string): string | null {
  try {
    const abs = containInsideStorage(storageDir, relPath);
    if (!abs) return null;
    const dir = path.dirname(abs);
    const base = path.basename(abs, path.extname(abs));
    const candidates = [
      path.join(dir, `${base}.cover.webp`),
      path.join(dir, `${base}.cover.jpg`),
      path.join(dir, `${base}.cover.png`),
      path.join(dir, 'cover.webp'),
      path.join(dir, 'cover.jpg'),
      path.join(dir, 'cover.png'),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
  } catch {
    // ignore
  }
  return null;
}

export function registerBatchCatalogCompletionRoutes(app: Express, deps: BatchCatalogCompletionDeps): void {
  const {
    store,
    storageDir,
    adminAuthenticate,
    getMusicIndex,
    loadMusicIndexCache,
    saveMusicIndexCache,
    loadLyricsDoc,
    saveLyricsDoc,
    mutateLyricsDoc,
    updateSingleLyricsMeta,
    suggestTitleEn,
    fetchLrclibLyrics,
    logActivity,
  } = deps;

  let cancelRequested = false;
  const jobState: BatchCatalogJobStatus = {
    status: 'idle',
    processed: 0,
    total: 0,
    fixedCovers: 0,
    fixedOccasions: 0,
    fixedTitleEn: 0,
    fixedLyrics: 0,
    skippedCount: 0,
    startedAt: null,
    finishedAt: null,
    actor: null,
    scopes: { covers: true, occasions: true, titleEn: true, lyrics: false },
    recentLogs: [],
    errorMessage: null,
  };

  const pushLog = (kind: BatchCatalogLogItem['kind'], text: string) => {
    jobState.recentLogs.unshift({ at: Date.now(), kind, text });
    if (jobState.recentLogs.length > 40) {
      jobState.recentLogs.length = 40;
    }
  };

  const buildLyricsSet = async (): Promise<Set<string>> => {
    const doc = await loadLyricsDoc().catch(() => ({ entries: {} }));
    const set = new Set<string>();
    for (const [k, v] of Object.entries(doc?.entries || {})) {
      if (String((v as { text?: string } | null | undefined)?.text || '').trim()) {
        set.add(catalogPathFromLyricsClientInput(k));
      }
    }
    return set;
  };

  const computePreview = async (): Promise<BatchCatalogPreview> => {
    const tracks = getMusicIndex();
    const lyricsSet = await buildLyricsSet();
    let missingCover = 0;
    let missingOccasions = 0;
    let fillableOccasions = 0;
    let missingTitleEn = 0;
    let missingLyrics = 0;

    for (const t of tracks) {
      if (!t || !t.path) continue;
      const rel = String(t.path);
      const titleFa = String(t.title || t.name || '').trim();
      if (!t.hasCover) missingCover += 1;
      if (!Array.isArray(t.occasions) || t.occasions.length === 0) {
        missingOccasions += 1;
        if (detectTrackOccasions(t).length > 0) {
          fillableOccasions += 1;
        }
      }
      if (!String(t.titleEn || '').trim() && titleFa && !isLatinOnly(titleFa)) {
        missingTitleEn += 1;
      }
      if (!lyricsSet.has(catalogPathFromLyricsClientInput(rel))) {
        missingLyrics += 1;
      }
    }

    return {
      totalTracks: tracks.length,
      missingCover,
      missingOccasions,
      fillableOccasions,
      missingTitleEn,
      missingLyrics,
    };
  };

  const runBatchJob = async (scopes: BatchCatalogScopes, actor: string) => {
    cancelRequested = false;
    const tracks = getMusicIndex();
    jobState.status = 'running';
    jobState.processed = 0;
    jobState.total = tracks.length;
    jobState.fixedCovers = 0;
    jobState.fixedOccasions = 0;
    jobState.fixedTitleEn = 0;
    jobState.fixedLyrics = 0;
    jobState.skippedCount = 0;
    jobState.startedAt = Date.now();
    jobState.finishedAt = null;
    jobState.actor = actor;
    jobState.scopes = { ...scopes };
    jobState.recentLogs = [];
    jobState.errorMessage = null;

    pushLog('info', `شروع پردازش دسته‌ای برای ${tracks.length.toLocaleString('fa-IR')} نوا...`);

    try {
      const cache = await loadMusicIndexCache();
      let cacheDirty = false;
      const pendingOverrides = new Map<string, TrackMetadataOverride>();
      const lyricsSet = scopes.lyrics ? await buildLyricsSet() : new Set<string>();
      const pendingLyricsEntries = new Map<string, any>();

      const flushChunk = async () => {
        if (pendingOverrides.size > 0) {
          const snapshot = new Map(pendingOverrides);
          pendingOverrides.clear();
          await setManyTrackOverrides(store, snapshot);
        }
        if (pendingLyricsEntries.size > 0) {
          const staged = Array.from(pendingLyricsEntries.entries());
          pendingLyricsEntries.clear();
          const { mutateLyricsDoc: storeMutate } = await import('./lyricsStore');
          const runMutate = mutateLyricsDoc
            ? (fn: (d: { entries: Record<string, any> }) => any) => mutateLyricsDoc(fn)
            : (fn: (d: any) => any) => storeMutate(store, fn);
          await runMutate((latestDoc) => {
            let applied = 0;
            for (const [k, entry] of staged) {
              const existing = latestDoc.entries[k];
              if (!existing || !String(existing.text || '').trim()) {
                latestDoc.entries[k] = entry;
                applied += 1;
              }
            }
            return { doc: latestDoc, result: applied, changed: applied > 0 };
          });
        }
        if (cacheDirty) {
          cacheDirty = false;
          cache.updatedAt = Date.now();
          saveMusicIndexCache(cache);
        }
      };

      // Pre-index cover donors by album & artist for O(1) lookup
      const albumDonorCover = new Map<string, string>();
      const artistDonorCover = new Map<string, string>();
      if (scopes.covers) {
        for (const t of tracks) {
          if (!t?.path || !t.hasCover) continue;
          const donorFile = findSidecarCoverFile(storageDir, String(t.path));
          if (!donorFile) continue;
          const artistKey = String(t.artist || '').trim().toLowerCase();
          const albumKey = String(t.album || '').trim().toLowerCase();
          if (artistKey && albumKey) {
            const ak = `${artistKey}::${albumKey}`;
            if (!albumDonorCover.has(ak)) albumDonorCover.set(ak, donorFile);
          }
          if (artistKey && !artistDonorCover.has(artistKey)) {
            artistDonorCover.set(artistKey, donorFile);
          }
        }
      }

      for (let i = 0; i < tracks.length; i += 1) {
        if (cancelRequested) {
          await flushChunk();
          jobState.status = 'cancelled';
          jobState.finishedAt = Date.now();
          pushLog('info', 'عملیات تکمیل دسته‌ای به درخواست مدیر متوقف شد.');
          return;
        }

        const t = tracks[i];
        jobState.processed = i + 1;
        if (!t || !t.path) continue;

        const rel = String(t.path);
        const titleFa = String(t.title || t.name || '').trim();
        const artist = String(t.artist || '').trim();
        const album = String(t.album || '').trim();
        const trackPatch: TrackMetadataOverride = {};
        let touched = false;

        // 1. Safe Cover Completion (extract embedded cover -> album sibling -> artist sibling -> local folder cover)
        if (scopes.covers) {
          const targetAbs = containInsideStorage(storageDir, rel);
          if (targetAbs && fs.existsSync(targetAbs)) {
            if (!t.hasCover) {
              const artistKey = artist.toLowerCase();
              const albumKey = album.toLowerCase();
              const donorFile =
                (artistKey && albumKey ? albumDonorCover.get(`${artistKey}::${albumKey}`) : undefined) ||
                (artistKey ? artistDonorCover.get(artistKey) : undefined) ||
                findSidecarCoverFile(storageDir, rel);

              if (donorFile) {
                try {
                  const targetDir = path.dirname(targetAbs);
                  const targetBase = path.basename(targetAbs, path.extname(targetAbs));
                  const sidecarWebp = path.join(targetDir, `${targetBase}.cover.webp`);
                  if (!fs.existsSync(sidecarWebp)) {
                    await writeOptimizedTrackSidecar(targetAbs, donorFile);
                  }
                  trackPatch.hasCover = true;
                  trackPatch.coverBust = Date.now();
                  jobState.fixedCovers += 1;
                  touched = true;
                  pushLog('cover', `کاور «${titleFa || rel}» تکمیل و بهینه‌سازی شد.`);
                } catch {
                  // ignore individual copy error
                }
              }
            } else {
              // Ensure existing track cover has a compact .cover.webp sidecar
              await ensureOptimizedTrackSidecarFromAudio(targetAbs).catch(() => false);
            }
          }
        }

        // 2. Occasion Tag Detection (only if empty)
        if (scopes.occasions && (!Array.isArray(t.occasions) || t.occasions.length === 0)) {
          const detected = detectTrackOccasions(t);
          if (detected.length > 0) {
            trackPatch.occasions = detected;
            jobState.fixedOccasions += 1;
            touched = true;
            pushLog('occasion', `برچسب مناسبت «${titleFa || rel}» ثبت شد.`);
          }
        }

        // 3. Missing English Title Suggestion
        if (scopes.titleEn && !String(t.titleEn || '').trim() && titleFa && !isLatinOnly(titleFa)) {
          try {
            const suggested = suggestTitleEn
              ? await suggestTitleEn(titleFa, artist)
              : fallbackTransliterateTitle(titleFa);
            if (suggested && suggested.trim()) {
              trackPatch.titleEn = suggested.trim();
              jobState.fixedTitleEn += 1;
              touched = true;
              pushLog('titleEn', `عنوان انگلیسی «${titleFa}» → ${trackPatch.titleEn}`);
            }
          } catch {
            // fallback safely without failing batch
            trackPatch.titleEn = fallbackTransliterateTitle(titleFa);
            jobState.fixedTitleEn += 1;
            touched = true;
          }
        }

        if (touched) {
          pendingOverrides.set(rel, trackPatch);
          const updatedTrack = applyOverrideToTrack(tracks[i], trackPatch);
          tracks[i] = updatedTrack;
          if (cache.tracks[rel]?.track) {
            cache.tracks[rel].track = updatedTrack;
            cacheDirty = true;
          }
        }

        // 4. Optional Missing Lyrics Sync via LRCLIB (rate-polite, never fabricates)
        if (scopes.lyrics && fetchLrclibLyrics) {
          const storageKey = catalogPathFromLyricsClientInput(rel);
          if (!lyricsSet.has(storageKey)) {
            try {
              const found = await fetchLrclibLyrics({
                path: rel,
                title: String(trackPatch.titleEn || t.titleEn || titleFa),
                artist,
                album: album || undefined,
                duration: typeof t.duration === 'number' ? t.duration : undefined,
              });
              if (found && found.text.trim()) {
                pendingLyricsEntries.set(storageKey, {
                  text: found.text.trim(),
                  kind: found.kind,
                  source: 'lrclib',
                  syncedLines: found.syncedLines?.length ? found.syncedLines : undefined,
                  rawLrc: found.rawLrc ?? null,
                  lrclibId: found.lrclibId ?? undefined,
                  updatedBy: actor,
                  updatedAt: Date.now(),
                  history: [{ username: actor, at: Date.now() }],
                });
                lyricsSet.add(storageKey);
                updateSingleLyricsMeta(storageKey, true, found.kind);
                jobState.fixedLyrics += 1;
                pushLog('lyrics', `متن ${found.kind === 'synced' ? 'زمان‌بندی‌شده' : 'ساده'} «${titleFa}» پیدا شد.`);
              } else {
                jobState.skippedCount += 1;
              }
            } catch {
              jobState.skippedCount += 1;
            }
            // Polite delay between upstream LRCLIB fetches
            await new Promise((r) => setTimeout(r, 260));
          }
        }

        if (i % 40 === 39) {
          await flushChunk();
        }
      }

      await flushChunk();
      if (jobState.fixedCovers + jobState.fixedOccasions + jobState.fixedTitleEn + jobState.fixedLyrics > 0) {
        await bumpCatalogVersion(store);
      }
      jobState.status = 'completed';
      jobState.finishedAt = Date.now();
      pushLog(
        'info',
        `تکمیل دسته‌ای با موفقیت پایان یافت (کاور: ${jobState.fixedCovers}، مناسبت: ${jobState.fixedOccasions}، عنوان انگلیسی: ${jobState.fixedTitleEn}، متن: ${jobState.fixedLyrics}).`,
      );
    } catch (err: any) {
      jobState.status = 'error';
      jobState.finishedAt = Date.now();
      jobState.errorMessage = err?.message || 'خطا در اجرای تکمیل دسته‌ای';
      pushLog('error', jobState.errorMessage || 'خطای غیرمنتظره');
    }
  };

  app.get('/api/admin/catalog/batch-complete/preview', adminAuthenticate, async (_req, res) => {
    try {
      const preview = await computePreview();
      res.json({ preview, job: jobState });
    } catch (err) {
      console.error('[BatchCatalog] preview failed:', err);
      res.status(500).json({ message: 'محاسبه وضعیت نواقص کاتالوگ ناموفق بود.' });
    }
  });

  app.get('/api/admin/catalog/batch-complete/status', adminAuthenticate, async (_req, res) => {
    res.json({ job: jobState });
  });

  app.post('/api/admin/catalog/batch-complete/start', adminAuthenticate, async (req, res) => {
    if (jobState.status === 'running') {
      res.status(409).json({ message: 'یک عملیات تکمیل دسته‌ای هم‌اکنون در حال اجرا است.', job: jobState });
      return;
    }
    const rawScopes = (req.body?.scopes || {}) as Partial<BatchCatalogScopes>;
    const scopes: BatchCatalogScopes = {
      covers: rawScopes.covers !== false,
      occasions: rawScopes.occasions !== false,
      titleEn: rawScopes.titleEn !== false,
      lyrics: Boolean(rawScopes.lyrics),
    };
    if (!scopes.covers && !scopes.occasions && !scopes.titleEn && !scopes.lyrics) {
      res.status(400).json({ message: 'حداقل یک مورد برای تکمیل انتخاب کنید.' });
      return;
    }
    const actor = String((req as any)?.session?.adminUsername || (req as any)?.session?.user?.username || 'admin');
    logActivity?.(req, 'Catalog Batch Completion Started', JSON.stringify(scopes));
    void runBatchJob(scopes, actor);
    res.json({ ok: true, job: jobState });
  });

  app.post('/api/admin/catalog/batch-complete/stop', adminAuthenticate, async (req, res) => {
    if (jobState.status === 'running') {
      cancelRequested = true;
      logActivity?.(req, 'Catalog Batch Completion Stopped', 'requested by admin');
    }
    res.json({ ok: true, job: jobState });
  });
}
