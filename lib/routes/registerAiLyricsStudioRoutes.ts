import type { Express, NextFunction, Request, RequestHandler, Response } from 'express';
import rateLimit from 'express-rate-limit';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  catalogPathFromLyricsClientInput,
  findLyricsEntry,
} from '../../src/shared/lyricsPath';
import type {
  JobProcessingMode,
  LyricsJobRecord,
  StudioLyricSegment,
  TrackLanguageSelection,
  TrackRagMemory,
} from '../../src/shared/aiLyricsTypes';
import { loadLyricsDoc } from '../services/lyricsStore';
import { discoverCatalogLyricsStatus } from '../services/aiLyrics/trackDiscovery';
import { loadRagIndexMap, loadTrackRagMemory } from '../services/aiLyrics/trackRagMemory';
import { validateLyricsSegments } from '../services/aiLyrics/validationEngine';
import { LYRICS_INDEX, meili } from '../services/meiliClient';
import {
  STUDIO_AUDIO_MODEL_CATALOG,
  isAllowedStudioAudioModel,
  loadStudioAudioSettings,
  saveStudioAudioSettings,
} from '../services/aiLyrics/geminiAudioEngine';
import {
  deleteAdaptiveCorrectionRule,
  listAdaptiveCorrectionRules,
  toggleAdaptiveCorrectionRule,
} from '../services/aiLyrics/adaptiveCorrections';
import {
  approveTrackLyricsDraft,
  cancelLyricsStudioJob,
  getStudioDashboardStats,
  loadJobsDoc,
  pauseLyricsStudioJob,
  publishApprovedLyrics,
  realignTrackAcoustically,
  rejectTrackLyricsDraft,
  resumeLyricsStudioJob,
  retryLyricsStudioJob,
  rollbackTrackLyricsVersion,
  saveTrackDraftEdits,
  setTrackLanguagePreference,
  startLyricsStudioJob,
  subscribeJobEvents,
  type StudioCatalogTrack,
  type StudioPublishDeps,
} from '../services/aiLyrics/jobOrchestrator';

export type AiLyricsStudioRouteDeps = {
  store: MontiboxDataStore;
  storageDir: string;
  adminAuthenticate: RequestHandler;
  getMusicIndex: () => StudioCatalogTrack[];
  onLyricsMetaChanged?: (trackPath: string, hasLyrics: boolean, lyricsKind: 'synced' | 'plain' | null) => void;
  generateLyricsPage?: (trackKey: string) => Promise<unknown>;
  invalidateSitemapCache?: () => void;
  adminUsername: (req: Request) => string;
  getAdminPermissions?: (username: string) => Promise<{ panel?: { lyrics?: boolean; ai?: boolean } } | null>;
  logActivity?: (req: Request, action: string, details?: string) => void;
};

function requireStudioPermission(
  getAdminPermissions?: (username: string) => Promise<{ panel?: { lyrics?: boolean; ai?: boolean } } | null>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const sess = req.session as unknown as {
      adminRole?: 'owner' | 'limited';
      adminPermissions?: { panel?: { lyrics?: boolean; ai?: boolean } };
    } | undefined;
    const role = req.adminAuth?.role || sess?.adminRole;

    if (role !== 'limited') {
      next();
      return;
    }

    const checkPerms = (perms?: { panel?: { lyrics?: boolean; ai?: boolean } } | null): boolean =>
      Boolean(perms?.panel?.lyrics || perms?.panel?.ai);

    if (sess?.adminPermissions) {
      if (!checkPerms(sess.adminPermissions)) {
        res.status(403).json({
          error: 'forbidden_studio_permission',
          message: 'شما مجوز دسترسی به استودیو هوشمند لیریکس را ندارید.',
        });
        return;
      }
      next();
      return;
    }

    const uname = req.adminAuth?.username;
    if (!uname || !getAdminPermissions) {
      res.status(403).json({
        error: 'forbidden_studio_permission',
        message: 'شما مجوز دسترسی به استودیو هوشمند لیریکس را ندارید.',
      });
      return;
    }

    void getAdminPermissions(uname)
      .then((perms) => {
        if (!checkPerms(perms)) {
          res.status(403).json({
            error: 'forbidden_studio_permission',
            message: 'شما مجوز دسترسی به استودیو هوشمند لیریکس را ندارید.',
          });
          return;
        }
        next();
      })
      .catch(() => {
        res.status(403).json({
          error: 'forbidden_studio_permission',
          message: 'شما مجوز دسترسی به استودیو هوشمند لیریکس را ندارید.',
        });
      });
  };
}

const VALID_MODES = new Set<JobProcessingMode>([
  'full',
  'range_reprocess',
  'refine_segments',
  'recheck_timestamps',
  'recheck_uncertain',
]);

const VALID_TRACK_LANGS = new Set<TrackLanguageSelection>(['auto', 'fa', 'ar', 'tr', 'az']);

function toPublicRag(rag: TrackRagMemory | null): (Omit<TrackRagMemory, 'cachedRawChunks'> & { cachedRawChunksCount?: number }) | null {
  if (!rag) return null;
  const { cachedRawChunks, ...rest } = rag;
  return {
    ...rest,
    cachedRawChunksCount: cachedRawChunks?.length || 0,
  };
}

function syncPublishedLyricsToMeiliNonBlocking(
  getMusicIndex: () => StudioCatalogTrack[],
  trackKey: string,
  text: string,
): void {
  const cleanText = String(text || '').trim();
  if (!cleanText) return;
  void (async () => {
    try {
      const canon = catalogPathFromLyricsClientInput(trackKey);
      const track = getMusicIndex().find(
        (t) => t?.path && catalogPathFromLyricsClientInput(t.path) === canon,
      ) as (StudioCatalogTrack & { coverUrl?: string; createdDate?: number; created_date?: string }) | undefined;
      const id = Buffer.from(canon).toString('base64').replace(/[^a-zA-Z0-9]/g, '');
      await meili.index(LYRICS_INDEX).addDocuments([
        {
          id,
          path: canon,
          title: String(track?.title || track?.name || ''),
          artist: String(track?.artist || ''),
          lyrics: cleanText,
          coverUrl: String(track?.coverUrl || ''),
          createdDate: Number(track?.createdDate || track?.created_date || 0),
        },
      ]);
    } catch {
      /* non-fatal when Meilisearch is disabled or unavailable */
    }
  })();
}

export function registerAiLyricsStudioRoutes(app: Express, deps: AiLyricsStudioRouteDeps): void {
  const { store, storageDir, adminAuthenticate, getMusicIndex, adminUsername, getAdminPermissions, logActivity } = deps;

  const publishDeps: StudioPublishDeps = {
    store,
    storageDir,
    getMusicIndex,
    onLyricsMetaChanged: deps.onLyricsMetaChanged,
    generateLyricsPage: deps.generateLyricsPage,
    invalidateSitemapCache: deps.invalidateSitemapCache,
  };

  const studioJobStartLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 18,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: 'rate_limit_exceeded',
      message: 'تعداد درخواست‌های شروع پردازش در یک دقیقه بیش از حد مجاز است. کمی صبر کنید.',
    },
  });

  const guard = [adminAuthenticate, requireStudioPermission(getAdminPermissions)];

  // 1) Dashboard Overview KPIs
  app.get('/api/admin/lyrics-studio/dashboard', ...guard, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const lyricsDoc = await loadLyricsDoc(store);
      const stats = await getStudioDashboardStats({
        store,
        musicIndex: getMusicIndex(),
        lyricsDoc,
      });
      res.json({ success: true, stats });
    } catch (err) {
      console.error('[lyrics-studio/dashboard]', err);
      res.status(500).json({ error: 'dashboard_failed', message: 'خطا در دریافت آمار استودیو.' });
    }
  });

  // 1b) Studio Audio Model Settings (separate from global title-translation model)
  app.get('/api/admin/lyrics-studio/settings', ...guard, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const settings = await loadStudioAudioSettings(store);
      res.json({
        success: true,
        settings,
        models: STUDIO_AUDIO_MODEL_CATALOG,
      });
    } catch (err) {
      console.error('[lyrics-studio/settings GET]', err);
      res.status(500).json({ error: 'settings_read_failed', message: 'خطا در خواندن تنظیمات مدل صوتی استودیو.' });
    }
  });

  app.put('/api/admin/lyrics-studio/settings', ...guard, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const preferredModel = String(body.preferredModel || 'auto').trim();
      if (!isAllowedStudioAudioModel(preferredModel)) {
        const allowedList = STUDIO_AUDIO_MODEL_CATALOG.map((m) => m.id).join('، ');
        return res.status(400).json({
          error: 'invalid_studio_model',
          message: `مدل انتخاب‌شده معتبر نیست. مدل‌های مجاز: ${allowedList} (یا auto).`,
        });
      }
      const rawThinking = String(body.thinkingLevel || 'medium').trim();
      const thinkingLevel: 'low' | 'medium' | 'high' =
        rawThinking === 'low' || rawThinking === 'high' ? rawThinking : 'medium';

      const saved = await saveStudioAudioSettings(
        store,
        { preferredModel, thinkingLevel },
        adminUsername(req),
      );
      logActivity?.(req, 'AI Lyrics Studio Settings Updated', `model=${saved.preferredModel} thinking=${saved.thinkingLevel}`);
      res.json({ success: true, settings: saved, models: STUDIO_AUDIO_MODEL_CATALOG });
    } catch (err) {
      console.error('[lyrics-studio/settings PUT]', err);
      res.status(400).json({
        error: 'settings_save_failed',
        message: err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات مدل صوتی.',
      });
    }
  });

  // 2) Read-only Track Discovery & Category Queue (A/B/C/D)
  app.get('/api/admin/lyrics-studio/discovery', ...guard, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const category = String(req.query.category || 'all') as
        | 'all'
        | 'missing_lyrics'
        | 'missing_timestamps'
        | 'incomplete_timestamps'
        | 'complete'
        | 'awaiting_review'
        | 'failed';
      const q = String(req.query.q || '').trim();
      const sort = String(req.query.sort || 'default') as
        | 'default'
        | 'title'
        | 'artist'
        | 'duration_desc'
        | 'duration_asc'
        | 'recent_processed';
      const page = Math.max(1, Number(req.query.page) || 1);
      const pageSize = Math.max(1, Math.min(100, Number(req.query.pageSize) || 25));

      const lyricsDoc = await loadLyricsDoc(store);
      const jobsDoc = await loadJobsDoc(store);
      const ragIndexMap = await loadRagIndexMap(store);

      const jobsByTrack = new Map<string, LyricsJobRecord>();
      for (const j of jobsDoc.jobs) {
        const k = catalogPathFromLyricsClientInput(j.trackKey);
        if (!jobsByTrack.has(k)) jobsByTrack.set(k, j);
      }

      const result = await discoverCatalogLyricsStatus(
        {
          store,
          musicIndex: getMusicIndex() as unknown as Array<Record<string, unknown>>,
          lyricsDoc,
          jobsByTrack,
          ragIndexMap,
        },
        { category, q, sort, page, pageSize },
      );

      res.json({ success: true, ...result });
    } catch (err) {
      console.error('[lyrics-studio/discovery]', err);
      res.status(500).json({ error: 'discovery_failed', message: 'خطا در اسکن کاتالوگ نواها.' });
    }
  });

  // 3) Full Studio Context for ONE Track (catalog meta, live lyrics, isolated RAG, validation, recent jobs)
  app.get('/api/admin/lyrics-studio/tracks/context', ...guard, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const rawKey = String(req.query.trackKey || req.query.path || '').trim();
      if (!rawKey) {
        return res.status(400).json({ error: 'track_key_required', message: 'شناسه یا مسیر نوا ارسال نشده است.' });
      }

      const tracks = getMusicIndex();
      const canonInput = catalogPathFromLyricsClientInput(rawKey);
      const canonNfc = canonInput.replace(/^\/+/, '').normalize('NFC');
      const track =
        tracks.find(
          (t) =>
            (t.path && catalogPathFromLyricsClientInput(t.path) === canonInput) ||
            (t.trackId && String(t.trackId) === rawKey),
        ) ||
        tracks.find(
          (t) =>
            t.path &&
            catalogPathFromLyricsClientInput(t.path).replace(/^\/+/, '').normalize('NFC') === canonNfc,
        );
      if (!track || !track.path) {
        return res.status(404).json({ error: 'track_not_found', message: 'نوا در کاتالوگ یافت نشد.' });
      }

      const trackKey = catalogPathFromLyricsClientInput(track.path);
      const lyricsDoc = await loadLyricsDoc(store);
      const liveFound = findLyricsEntry(
        lyricsDoc as unknown as { entries: Record<string, Record<string, unknown>> },
        trackKey,
      );
      const rag = await loadTrackRagMemory(store, trackKey);
      const jobsDoc = await loadJobsDoc(store);
      const trackJobs = jobsDoc.jobs.filter(
        (j) => catalogPathFromLyricsClientInput(j.trackKey) === trackKey,
      );

      const durationMs = Math.max(
        rag?.durationMs || 0,
        rag?.audioInfo?.durationMs || 0,
        Math.round((Number(track.duration) || 0) * 1000),
      );

      const validation = rag?.draftSegments?.length
        ? validateLyricsSegments(rag.draftSegments, {
            durationMs,
            acousticSummary: rag.acousticSummary,
            expectedLanguage: rag.selectedLanguage,
            languageLocked: rag.languageLocked,
          }).summary
        : null;

      res.json({
        success: true,
        track: {
          trackKey,
          trackId: track.trackId,
          mediaAssetId: track.mediaAssetId,
          title: String(track.title || track.name || trackKey),
          titleEn: track.titleEn,
          artist: String(track.artist || 'نامشخص'),
          album: track.album,
          durationSec: Math.round(durationMs / 1000),
          durationMs,
          hasCover: Boolean(track.hasCover),
          streamUrl: `/api/stream?file=${encodeURIComponent(trackKey)}`,
        },
        liveLyrics: liveFound.entry || null,
        rag: toPublicRag(rag),
        validation,
        jobs: trackJobs.slice(0, 15),
        activeJobId: jobsDoc.activeJobId,
      });
    } catch (err) {
      console.error('[lyrics-studio/tracks/context]', err);
      res.status(500).json({ error: 'context_failed', message: 'خطا در بارگذاری پرونده نوا.' });
    }
  });

  // 4) List Jobs
  app.get('/api/admin/lyrics-studio/jobs', ...guard, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const doc = await loadJobsDoc(store);
      res.json({
        success: true,
        activeJobId: doc.activeJobId,
        jobs: doc.jobs.slice(0, 60).map((j) => ({
          ...j,
          // Trim segments inside overview listing for compact payload
          segmentsCount: j.segments?.length || 0,
          segments: undefined,
          acousticSummary: undefined,
        })),
      });
    } catch (err) {
      console.error('[lyrics-studio/jobs]', err);
      res.status(500).json({ error: 'jobs_list_failed' });
    }
  });

  // 5) Get Single Job Detail
  app.get('/api/admin/lyrics-studio/jobs/:jobId', ...guard, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const jobId = String(req.params.jobId || '').trim();
      const doc = await loadJobsDoc(store);
      const job = doc.jobs.find((j) => j.jobId === jobId);
      if (!job) {
        return res.status(404).json({ error: 'job_not_found', message: 'پردازش مورد نظر یافت نشد.' });
      }
      res.json({ success: true, job });
    } catch (err) {
      console.error('[lyrics-studio/jobs/:jobId]', err);
      res.status(500).json({ error: 'job_read_failed' });
    }
  });

  // 6) Real-time SSE Job Progress Stream
  app.get('/api/admin/lyrics-studio/jobs/:jobId/stream', ...guard, async (req, res) => {
    const jobId = String(req.params.jobId || '').trim();
    const doc = await loadJobsDoc(store);
    const initial = doc.jobs.find((j) => j.jobId === jobId);
    if (!initial) {
      return res.status(404).json({ error: 'job_not_found' });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (eventType: string, payload: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${eventType}\n`);
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    // Emit immediate snapshot on connect
    sendEvent('snapshot', initial);

    const unsubscribe = subscribeJobEvents(jobId, (evt) => {
      sendEvent(evt.type, evt.payload);
    });

    const keepalive = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': ping\n\n');
      }
    }, 15_000);
    keepalive.unref?.();

    req.on('close', () => {
      clearInterval(keepalive);
      unsubscribe();
      if (!res.writableEnded) res.end();
    });
  });

  // 7) Start Operator-Initiated Job (Single Track)
  app.post('/api/admin/lyrics-studio/jobs', ...guard, studioJobStartLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const trackKey = String(body.trackKey || body.path || '').trim();
      if (!trackKey) {
        return res.status(400).json({ error: 'track_key_required', message: 'مسیر یا شناسه نوا مشخص نشده است.' });
      }

      const rawMode = String(body.mode || 'full') as JobProcessingMode;
      const mode: JobProcessingMode = VALID_MODES.has(rawMode) ? rawMode : 'full';
      const forceReprocess = Boolean(body.forceReprocess);
      const preserveManualCorrections = body.preserveManualCorrections !== false;

      let targetRange: { startMs: number; endMs: number } | undefined;
      if (body.targetRange && typeof body.targetRange === 'object') {
        const tr = body.targetRange as { startMs?: unknown; endMs?: unknown };
        const s = Number(tr.startMs);
        const e = Number(tr.endMs);
        if (Number.isFinite(s) && Number.isFinite(e) && e > s && s >= 0) {
          targetRange = { startMs: Math.round(s), endMs: Math.round(e) };
        }
      }

      const targetSegmentIds = Array.isArray(body.targetSegmentIds)
        ? body.targetSegmentIds.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 60)
        : undefined;

      const rawLang = String(body.requestedLanguage || '').trim().toLowerCase() as TrackLanguageSelection;
      const requestedLanguage: TrackLanguageSelection | undefined = VALID_TRACK_LANGS.has(rawLang)
        ? rawLang
        : undefined;
      const languageLocked =
        typeof body.languageLocked === 'boolean' ? body.languageLocked : undefined;

      const rawModel = String(body.requestedModel || '').trim();
      const requestedModel =
        rawModel && rawModel !== 'auto' && isAllowedStudioAudioModel(rawModel)
          ? rawModel
          : undefined;

      const actor = adminUsername(req);
      const { job } = await startLyricsStudioJob(publishDeps, {
        trackKey,
        mode,
        forceReprocess,
        preserveManualCorrections,
        requestedLanguage,
        languageLocked,
        requestedModel,
        targetRange,
        targetSegmentIds,
        createdBy: actor,
      });

      logActivity?.(req, 'AI Lyrics Studio Job Started', `track=${job.trackKey} mode=${mode} model=${job.modelUsed} jobId=${job.jobId}`);
      res.status(202).json({ success: true, job });
    } catch (err) {
      const e = err as Error & { code?: string; status?: number };
      const status = e.status || (e.code === 'track_not_found' ? 404 : e.code?.includes('gemini') ? 400 : 500);
      res.status(status).json({ error: e.code || 'job_start_failed', message: e.message });
    }
  });

  // 8) Job Lifecycle Controls: Pause / Resume / Cancel / Retry
  app.post('/api/admin/lyrics-studio/jobs/:jobId/pause', ...guard, async (req, res) => {
    try {
      const job = await pauseLyricsStudioJob(store, String(req.params.jobId || ''));
      res.json({ success: true, job });
    } catch (err) {
      res.status(404).json({ error: 'pause_failed', message: err instanceof Error ? err.message : 'خطا در توقف پردازش.' });
    }
  });

  app.post('/api/admin/lyrics-studio/jobs/:jobId/resume', ...guard, async (req, res) => {
    try {
      const job = await resumeLyricsStudioJob(publishDeps, String(req.params.jobId || ''), adminUsername(req));
      res.json({ success: true, job });
    } catch (err) {
      res.status(400).json({ error: 'resume_failed', message: err instanceof Error ? err.message : 'خطا در ادامه پردازش.' });
    }
  });

  app.post('/api/admin/lyrics-studio/jobs/:jobId/cancel', ...guard, async (req, res) => {
    try {
      const job = await cancelLyricsStudioJob(store, String(req.params.jobId || ''), adminUsername(req));
      res.json({ success: true, job });
    } catch (err) {
      res.status(404).json({ error: 'cancel_failed', message: err instanceof Error ? err.message : 'خطا در لغو پردازش.' });
    }
  });

  app.post('/api/admin/lyrics-studio/jobs/:jobId/retry', ...guard, async (req, res) => {
    try {
      const job = await retryLyricsStudioJob(publishDeps, String(req.params.jobId || ''), adminUsername(req));
      res.json({ success: true, job });
    } catch (err) {
      res.status(400).json({ error: 'retry_failed', message: err instanceof Error ? err.message : 'خطا در تلاش مجدد.' });
    }
  });

  // 9) Save Operator Manual Draft Edits + Record RAG Corrections
  app.put('/api/admin/lyrics-studio/tracks/draft', ...guard, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const trackKey = String(body.trackKey || body.path || '').trim();
      if (!trackKey) {
        return res.status(400).json({ error: 'track_key_required', message: 'مسیر نوا مشخص نشده است.' });
      }
      if (!Array.isArray(body.segments)) {
        return res.status(400).json({ error: 'segments_required', message: 'لیست بخش‌های متن ارسال نشده است.' });
      }
      if (body.segments.length > 2500) {
        return res.status(400).json({ error: 'too_many_segments', message: 'تعداد بخش‌ها از حد مجاز بیشتر است.' });
      }

      const result = await saveTrackDraftEdits(store, {
        trackKey,
        segments: body.segments as StudioLyricSegment[],
        actor: adminUsername(req),
        musicIndex: getMusicIndex(),
        note: typeof body.note === 'string' ? body.note.slice(0, 180) : undefined,
        createSnapshot: body.createSnapshot !== false,
      });

      res.json({
        success: true,
        draftSegments: result.rag.draftSegments,
        draftStatus: result.rag.draftStatus,
        manualCorrectionsCount: result.rag.manualCorrections.length,
        versions: result.rag.versions,
        validation: result.validation,
        rag: toPublicRag(result.rag),
      });
    } catch (err) {
      console.error('[lyrics-studio/tracks/draft]', err);
      res.status(400).json({ error: 'draft_save_failed', message: err instanceof Error ? err.message : 'خطا در ذخیره پیش‌نویس.' });
    }
  });

  // 9b) Operator Track Language Preference / Lock
  app.put('/api/admin/lyrics-studio/tracks/language', ...guard, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const trackKey = String(body.trackKey || body.path || '').trim();
      if (!trackKey) {
        return res.status(400).json({ error: 'track_key_required', message: 'مسیر نوا مشخص نشده است.' });
      }
      const rawLang = String(body.language || 'auto').trim().toLowerCase() as TrackLanguageSelection;
      const language: TrackLanguageSelection = VALID_TRACK_LANGS.has(rawLang) ? rawLang : 'auto';
      const locked = Boolean(body.locked) && language !== 'auto';

      const result = await setTrackLanguagePreference(
        store,
        trackKey,
        language,
        locked,
        adminUsername(req),
        getMusicIndex(),
      );

      res.json({
        success: true,
        selectedLanguage: result.rag.selectedLanguage || 'auto',
        languageLocked: Boolean(result.rag.languageLocked),
        detectedLanguage: result.rag.detectedLanguage,
        languageConfidence: result.rag.languageConfidence,
        languageUncertain: result.rag.languageUncertain,
        validation: result.validation,
        rag: toPublicRag(result.rag),
      });
    } catch (err) {
      res.status(400).json({
        error: 'language_update_failed',
        message: err instanceof Error ? err.message : 'خطا در ذخیره تنظیم زبان نوا.',
      });
    }
  });

  // 10) Independent Acoustic Waveform Re-alignment (Zero Gemini API calls)
  app.post('/api/admin/lyrics-studio/tracks/realign-acoustic', ...guard, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const trackKey = String(req.body?.trackKey || req.body?.path || '').trim();
      if (!trackKey) {
        return res.status(400).json({ error: 'track_key_required' });
      }
      const result = await realignTrackAcoustically(publishDeps, trackKey, adminUsername(req));
      res.json({
        success: true,
        draftSegments: result.rag.draftSegments,
        acousticSummary: result.acousticSummary,
        validation: result.validation,
      });
    } catch (err) {
      res.status(400).json({
        error: 'realign_failed',
        message: err instanceof Error ? err.message : 'خطا در هم‌ترازی آکوستیک.',
      });
    }
  });

  // 11) Explicit Operator Approval Gate
  app.post('/api/admin/lyrics-studio/tracks/approve', ...guard, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const trackKey = String(req.body?.trackKey || req.body?.path || '').trim();
      if (!trackKey) return res.status(400).json({ error: 'track_key_required' });
      const note = typeof req.body?.note === 'string' ? req.body.note.slice(0, 180) : undefined;
      const result = await approveTrackLyricsDraft(store, trackKey, adminUsername(req), note, {
        musicIndex: getMusicIndex(),
      });
      logActivity?.(req, 'AI Lyrics Draft Approved', `track=${trackKey}`);
      res.json({
        success: true,
        draftStatus: result.rag.draftStatus,
        draftSegments: result.rag.draftSegments,
        versions: result.rag.versions,
        validation: result.validation,
        rag: toPublicRag(result.rag),
      });
    } catch (err) {
      console.error('[lyrics-studio/tracks/approve]', err);
      res.status(400).json({
        error: 'approve_failed',
        message: err instanceof Error ? err.message : 'خطا در تأیید پیش‌نویس.',
      });
    }
  });

  // 12) Reject Draft
  app.post('/api/admin/lyrics-studio/tracks/reject', ...guard, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const trackKey = String(req.body?.trackKey || req.body?.path || '').trim();
      if (!trackKey) return res.status(400).json({ error: 'track_key_required' });
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 200) : undefined;
      const rag = await rejectTrackLyricsDraft(store, trackKey, adminUsername(req), reason);
      res.json({ success: true, draftStatus: rag.draftStatus, rag: toPublicRag(rag) });
    } catch (err) {
      res.status(400).json({
        error: 'reject_failed',
        message: err instanceof Error ? err.message : 'خطا در رد پیش‌نویس.',
      });
    }
  });

  // 13) Safe Publish Approved Lyrics to Khime Catalog + Backup + Verification
  app.post('/api/admin/lyrics-studio/tracks/publish', ...guard, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const trackKey = String(req.body?.trackKey || req.body?.path || '').trim();
      if (!trackKey) return res.status(400).json({ error: 'track_key_required' });
      const result = await publishApprovedLyrics(publishDeps, trackKey, adminUsername(req));
      syncPublishedLyricsToMeiliNonBlocking(getMusicIndex, result.rag.trackKey, result.publishedEntry.text);
      logActivity?.(
        req,
        'AI Lyrics Published',
        `track=${trackKey} lines=${result.publishedEntry.syncedLines?.length || 0} backup=${result.backupCreated}`,
      );
      res.json({
        success: true,
        draftStatus: result.rag.draftStatus,
        publishedEntry: result.publishedEntry,
        backupCreated: result.backupCreated,
        versions: result.rag.versions,
        rag: toPublicRag(result.rag),
      });
    } catch (err) {
      console.error('[lyrics-studio/tracks/publish]', err);
      res.status(400).json({
        error: 'publish_failed',
        message: err instanceof Error ? err.message : 'خطا در انتشار نهایی متن.',
      });
    }
  });

  // 14) Rollback Live Lyrics to a Saved Version Snapshot
  app.post('/api/admin/lyrics-studio/tracks/rollback', ...guard, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const trackKey = String(req.body?.trackKey || req.body?.path || '').trim();
      const versionId = String(req.body?.versionId || '').trim();
      if (!trackKey || !versionId) {
        return res.status(400).json({ error: 'params_required', message: 'مسیر نوا و شناسه نسخه الزامی است.' });
      }
      const result = await rollbackTrackLyricsVersion(publishDeps, trackKey, versionId, adminUsername(req));
      syncPublishedLyricsToMeiliNonBlocking(getMusicIndex, result.rag.trackKey, result.restoredEntry.text);
      logActivity?.(req, 'AI Lyrics Rollback', `track=${trackKey} version=${versionId}`);
      res.json({
        success: true,
        restoredEntry: result.restoredEntry,
        draftSegments: result.rag.draftSegments,
        versions: result.rag.versions,
        rag: toPublicRag(result.rag),
      });
    } catch (err) {
      res.status(400).json({
        error: 'rollback_failed',
        message: err instanceof Error ? err.message : 'خطا در بازگردانی نسخه.',
      });
    }
  });

  // 15) Adaptive Corrections Memory (list, toggle, delete)
  app.get('/api/admin/lyrics-studio/adaptive-rules', ...guard, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const lang = typeof req.query.lang === 'string' ? req.query.lang.trim() : undefined;
      const rules = await listAdaptiveCorrectionRules(store, lang);
      res.json({ success: true, rules });
    } catch (err) {
      console.error('[lyrics-studio/adaptive-rules GET]', err);
      res.status(500).json({
        error: 'adaptive_rules_load_failed',
        message: err instanceof Error ? err.message : 'خطا در دریافت حافظه یادگیری.',
      });
    }
  });

  app.patch('/api/admin/lyrics-studio/adaptive-rules/:id', ...guard, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const ruleId = String(req.params.id || '').trim();
      const enabled = typeof req.body?.enabled === 'boolean' ? req.body.enabled : undefined;
      const { rule } = await toggleAdaptiveCorrectionRule(store, ruleId, enabled);
      if (!rule) {
        return res.status(404).json({ error: 'rule_not_found', message: 'قانون مورد نظر یافت نشد.' });
      }
      logActivity?.(req, 'AI Lyrics Adaptive Rule Toggled', `id=${rule.id} enabled=${rule.enabled}`);
      res.json({ success: true, rule });
    } catch (err) {
      console.error('[lyrics-studio/adaptive-rules PATCH]', err);
      res.status(400).json({
        error: 'adaptive_rule_toggle_failed',
        message: err instanceof Error ? err.message : 'خطا در تغییر وضعیت قانون.',
      });
    }
  });

  app.delete('/api/admin/lyrics-studio/adaptive-rules/:id', ...guard, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const ruleId = String(req.params.id || '').trim();
      const { deleted } = await deleteAdaptiveCorrectionRule(store, ruleId);
      if (!deleted) {
        return res.status(404).json({ error: 'rule_not_found', message: 'قانون مورد نظر یافت نشد.' });
      }
      logActivity?.(req, 'AI Lyrics Adaptive Rule Deleted', `id=${ruleId}`);
      res.json({ success: true, deleted: true });
    } catch (err) {
      console.error('[lyrics-studio/adaptive-rules DELETE]', err);
      res.status(400).json({
        error: 'adaptive_rule_delete_failed',
        message: err instanceof Error ? err.message : 'خطا در حذف قانون.',
      });
    }
  });
}
