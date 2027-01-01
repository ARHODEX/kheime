import crypto from 'crypto';
import { EventEmitter } from 'events';
import path from 'path';
import type { MontiboxDataStore } from '../../persistence/montiboxDataStore';
import {
  atomicAcquireLease,
  atomicMutateAppDocument,
  atomicReadLease,
  atomicReleaseLease,
  atomicRenewLease,
} from '../../persistence/atomicDocHelper';
import {
  catalogPathFromLyricsClientInput,
  findLyricsEntry,
} from '../../../src/shared/lyricsPath';
import type {
  AcousticAnalysisSummary,
  AudioTechnicalInfo,
  GeminiRequestTrace,
  JobProcessingMode,
  LyricsJobRecord,
  LyricsStudioJobState,
  LyricsVersionSnapshot,
  ProcessingLogEntry,
  StudioDashboardStats,
  StudioLyricSegment,
  TrackLanguageSelection,
  TrackRagMemory,
  ValidationSummary,
} from '../../../src/shared/aiLyricsTypes';
import {
  loadLyricsDoc,
  mutateLyricsDoc,
  type LyricsDoc,
  type LyricsEntry,
} from '../lyricsStore';
import { synthesizeRawLrc, plainTextFromSynced } from '../../utils/lyricsSync';
import {
  prepareAudioWorkspace,
  buildOverlappingChunkPlan,
  extractAudioChunkFile,
  type AudioChunkSpec,
  type AudioTempWorkspace,
} from './audioProcessor';
import {
  analyzePcmWaveform,
  alignSegmentsWithWaveform,
} from './audioAlignmentEngine';
import {
  STUDIO_AUDIO_MODEL_CATALOG,
  extractLyricsChunkWithGemini,
  isWeakLiteAudioModel,
  loadStudioAudioSettings,
  resolveStudioGeminiRuntime,
} from './geminiAudioEngine';
import { isOpenAiModel } from '../openAiClient';
import {
  isRateLimitError,
  parseRetryAfterMs,
  recordGeminiRateLimitHit,
} from './geminiRateLimiter';
import {
  appendRagVersionSnapshot,
  createEmptyTrackRagMemory,
  loadRagIndexMap,
  loadTrackRagMemory,
  mutateTrackRagMemory,
  recordManualCorrectionsDiff,
} from './trackRagMemory';
import { validateLyricsSegments } from './validationEngine';
import { invalidateSsrMetaCache } from '../seoService';
import {
  generateFocusLyricsWithFallback,
  loadFocusLyricSeoDoc,
  mergePreservingLockedEntries,
  saveFocusLyricSeoDoc,
} from '../focusLyricSeo';
import {
  identifySegmentLanguage,
  identifyTrackLanguage,
  preserveOrthographyForLanguage,
  reconcileTranscriptionCandidates,
} from './multilingualEngine';
import { recordAdaptiveCorrectionsFromDiff } from './adaptiveCorrections';

const JOBS_DOC_ID = 'ai_lyrics_jobs';
const ACTIVE_JOB_LEASE_KEY = 'ai_lyrics_studio_active';
const DEFAULT_JOB_LEASE_TTL_MS = 30_000;
const TRACK_LOCK_TTL_MS = 25_000;
const MAX_JOBS_HISTORY = 60;
const FULL_JOB_PAYLOAD_KEEP = 15;
const PROCESS_OWNER_PREFIX = `proc_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;

export type JobsStoreDoc = {
  version: 1;
  activeJobId: string | null;
  jobs: LyricsJobRecord[];
};

export type StudioCatalogTrack = {
  path: string;
  trackId?: string;
  mediaAssetId?: string;
  title?: string;
  titleEn?: string;
  name?: string;
  artist?: string;
  album?: string;
  duration?: number;
  hasCover?: boolean;
};

export type OrchestratorAdapters = {
  prepareAudioWorkspace?: typeof prepareAudioWorkspace;
  analyzePcmWaveform?: typeof analyzePcmWaveform;
  extractAudioChunkFile?: typeof extractAudioChunkFile;
  extractLyricsChunkWithGemini?: typeof extractLyricsChunkWithGemini;
  resolveStudioGeminiRuntime?: typeof resolveStudioGeminiRuntime;
  leaseTtlMs?: number;
  retryBaseDelayMs?: number;
};

export type StartJobRequest = {
  trackKey: string;
  mode?: JobProcessingMode;
  forceReprocess?: boolean;
  preserveManualCorrections?: boolean;
  requestedLanguage?: TrackLanguageSelection;
  languageLocked?: boolean;
  requestedModel?: string;
  targetRange?: { startMs: number; endMs: number };
  targetSegmentIds?: string[];
  createdBy: string;
};

export type StudioPublishDeps = {
  store: MontiboxDataStore;
  storageDir: string;
  getMusicIndex: () => StudioCatalogTrack[];
  onLyricsMetaChanged?: (trackPath: string, hasLyrics: boolean, lyricsKind: 'synced' | 'plain' | null) => void;
  generateLyricsPage?: (trackKey: string) => Promise<unknown>;
  invalidateSitemapCache?: () => void;
  adapters?: OrchestratorAdapters;
};

const studioEvents = new EventEmitter();
studioEvents.setMaxListeners(100);

const activeAbortControllers = new Map<string, AbortController>();
const inFlightJobIds = new Set<string>();

function makeLeaseOwnerId(jobId: string): string {
  return `${PROCESS_OWNER_PREFIX}:${jobId}:${crypto.randomBytes(4).toString('hex')}`;
}

function trackPublishLeaseKey(canonTrackKey: string): string {
  const hash = crypto.createHash('sha256').update(canonTrackKey).digest('hex').slice(0, 16);
  return `ai_lyrics_track_${hash}`;
}

async function withTrackPublishLock<T>(
  store: MontiboxDataStore,
  canonTrackKey: string,
  fn: () => Promise<T>,
  opts?: { waitTimeoutMs?: number; leaseTtlMs?: number },
): Promise<T> {
  const leaseKey = trackPublishLeaseKey(canonTrackKey);
  const ownerId = `${PROCESS_OWNER_PREFIX}:pub:${crypto.randomBytes(4).toString('hex')}`;
  const ttlMs = Math.max(3000, opts?.leaseTtlMs ?? TRACK_LOCK_TTL_MS);
  const deadline = Date.now() + Math.max(2000, opts?.waitTimeoutMs ?? 12_000);

  let acquired = false;
  while (!acquired) {
    const res = await atomicAcquireLease(store, leaseKey, ownerId, ttlMs, { trackKey: canonTrackKey });
    if (res.acquired) {
      acquired = true;
      break;
    }
    if (Date.now() >= deadline) {
      throw new Error(`عملیات انتشار یا بازگردانی هم‌زمان دیگری برای «${canonTrackKey}» در حال انجام است؛ لطفاً لحظاتی دیگر تلاش کنید.`);
    }
    await new Promise((r) => setTimeout(r, 35 + Math.floor(Math.random() * 45)));
  }

  const renewMs = Math.max(500, Math.floor(ttlMs / 3));
  const timer = setInterval(() => {
    void atomicRenewLease(store, leaseKey, ownerId, ttlMs).catch(() => {});
  }, renewMs);
  timer.unref?.();

  try {
    return await fn();
  } finally {
    clearInterval(timer);
    await atomicReleaseLease(store, leaseKey, ownerId).catch(() => {});
  }
}

export function subscribeJobEvents(
  jobId: string,
  listener: (event: { type: string; jobId: string; payload: unknown }) => void,
): () => void {
  const handler = (evt: { type: string; jobId: string; payload: unknown }) => {
    if (evt.jobId === jobId) listener(evt);
  };
  studioEvents.on('event', handler);
  return () => studioEvents.off('event', handler);
}

export function subscribeStudioEvents(
  listener: (event: { type: string; jobId: string; payload: unknown }) => void,
): () => void {
  studioEvents.on('event', listener);
  return () => studioEvents.off('event', listener);
}

function emitJobEvent(type: string, jobId: string, payload: unknown): void {
  studioEvents.emit('event', { type, jobId, payload });
}

function makeLog(
  stage: LyricsStudioJobState,
  level: ProcessingLogEntry['level'],
  message: string,
  chunkIndex?: number,
): ProcessingLogEntry {
  return {
    id: `log_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    at: Date.now(),
    stage,
    level,
    message,
    ...(typeof chunkIndex === 'number' ? { chunkIndex } : {}),
  };
}

export async function loadJobsDoc(store: MontiboxDataStore): Promise<JobsStoreDoc> {
  const raw = await store.loadAppDocument<Partial<JobsStoreDoc> | null>(JOBS_DOC_ID);
  if (!raw || typeof raw !== 'object') {
    return { version: 1, activeJobId: null, jobs: [] };
  }
  const jobs = Array.isArray(raw.jobs) ? (raw.jobs as LyricsJobRecord[]) : [];
  return {
    version: 1,
    activeJobId: typeof raw.activeJobId === 'string' ? raw.activeJobId : null,
    jobs: jobs.slice(0, MAX_JOBS_HISTORY),
  };
}

function compactJobsList(jobs: LyricsJobRecord[]): LyricsJobRecord[] {
  const sliced = jobs.slice(0, MAX_JOBS_HISTORY);
  return sliced.map((j, idx) => {
    if (idx < FULL_JOB_PAYLOAD_KEEP || isActiveJobState(j.state)) return j;
    // Older completed jobs keep compact logs/stats; authoritative drafts live in per-track RAG docs
    if (!j.segments?.length && !j.acousticSummary) return j;
    return {
      ...j,
      segments: [],
      acousticSummary: undefined,
      logs: Array.isArray(j.logs) ? j.logs.slice(-40) : [],
    };
  });
}

async function mutateJobsDoc<T>(
  store: MontiboxDataStore,
  mutator: (doc: JobsStoreDoc) => Promise<T> | T,
): Promise<T> {
  return atomicMutateAppDocument<Partial<JobsStoreDoc>, T>(store, JOBS_DOC_ID, async (raw) => {
    const doc: JobsStoreDoc =
      raw && typeof raw === 'object'
        ? {
            version: 1,
            activeJobId: typeof raw.activeJobId === 'string' ? raw.activeJobId : null,
            jobs: Array.isArray(raw.jobs) ? (raw.jobs as LyricsJobRecord[]).slice(0, MAX_JOBS_HISTORY) : [],
          }
        : { version: 1, activeJobId: null, jobs: [] };

    const result = await mutator(doc);
    return {
      next: {
        version: 1,
        activeJobId: doc.activeJobId,
        jobs: compactJobsList(doc.jobs),
      },
      result,
      write: true,
    };
  });
}

export function isActiveJobState(state: LyricsStudioJobState): boolean {
  return (
    state === 'QUEUED' ||
    state === 'DOWNLOADING_AUDIO' ||
    state === 'ANALYZING_AUDIO' ||
    state === 'EXTRACTING_LYRICS' ||
    state === 'ALIGNING_TIMESTAMPS' ||
    state === 'VALIDATING'
  );
}

const STAGE_LABELS: Record<LyricsStudioJobState, string> = {
  DISCOVERED: 'شناسایی‌شده',
  READY: 'آماده پردازش',
  QUEUED: 'در صف پردازش',
  DOWNLOADING_AUDIO: 'خواندن و بررسی فایل صوتی',
  ANALYZING_AUDIO: 'تحلیل آکوستیک و موج صوتی',
  EXTRACTING_LYRICS: 'استخراج متن با هوش مصنوعی Gemini',
  ALIGNING_TIMESTAMPS: 'تراز زمان‌بندی با امواج صدا',
  VALIDATING: 'اعتبارسنجی ساختار و کیفیت',
  AWAITING_REVIEW: 'در انتظار بازبینی و ویرایش',
  APPROVED: 'تأییدشده (آماده انتشار)',
  PUBLISHED: 'منتشرشده در کاتالوگ',
  FAILED: 'ناموفق',
  CANCELLED: 'لغوشده',
};

function findTrackInCatalog(
  musicIndex: StudioCatalogTrack[],
  rawTrackKey: string,
): StudioCatalogTrack | null {
  const canon = catalogPathFromLyricsClientInput(rawTrackKey);
  const canonNfc = canon.replace(/^\/+/, '').normalize('NFC');
  for (const t of musicIndex) {
    if (!t) continue;
    if (t.path && catalogPathFromLyricsClientInput(t.path) === canon) return t;
    if (t.trackId && (String(t.trackId) === rawTrackKey || String(t.trackId) === canon)) return t;
  }
  if (canonNfc) {
    for (const t of musicIndex) {
      if (!t?.path) continue;
      const tNfc = catalogPathFromLyricsClientInput(t.path).replace(/^\/+/, '').normalize('NFC');
      if (tNfc === canonNfc) return t;
    }
  }
  return null;
}

function normalizeTextForOverlapDedup(text: string): string {
  return String(text || '')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[،؛:.!؟\-ـ\s]+/g, '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .trim();
}

/**
 * Merges overlapping chunk segments deterministically without dropping legitimate
 * repeated refrains inside the same chunk while eliminating cross-chunk seam duplicates.
 * Preserves human-locked (`manually_corrected` / `approved`) segments when enabled.
 */
export function mergeChunkSegmentsAndLocked(
  chunkPlan: Array<{ chunkIndex: number; startMs: number; endMs: number; overlapStartMs: number; overlapEndMs: number }>,
  chunkResults: Map<number, StudioLyricSegment[]>,
  existingSegments: StudioLyricSegment[],
  preserveManual: boolean,
): StudioLyricSegment[] {
  const locked = preserveManual
    ? existingSegments.filter(
        (s) => s.status === 'manually_corrected' || s.status === 'approved' || s.alignmentSource === 'manual',
      )
    : [];

  const collected: StudioLyricSegment[] = [];

  for (const chunk of chunkPlan) {
    const segs = [...(chunkResults.get(chunk.chunkIndex) || [])].sort((a, b) => a.startMs - b.startMs);
    for (const seg of segs) {
      const midMs = (seg.startMs + seg.endMs) / 2;
      const inOwnCore =
        chunkPlan.length === 1 ||
        (midMs >= chunk.overlapStartMs - 150 && midMs <= chunk.overlapEndMs + 150);

      // Avoid losing a line that straddles cleanly outside core unless another chunk already emitted it
      const nearSeamEdge =
        chunkPlan.length > 1 &&
        ((midMs >= chunk.startMs && midMs < chunk.overlapStartMs - 150 && chunk.overlapStartMs - seg.endMs < 2000) ||
          (midMs > chunk.overlapEndMs + 150 && midMs <= chunk.endMs && seg.startMs - chunk.overlapEndMs < 2000));

      if (!inOwnCore && !nearSeamEdge) continue;

      // Cross-chunk deduplication ONLY: NEVER strip legitimate repeated refrains inside the SAME chunk!
      const bNorm = normalizeTextForOverlapDedup(seg.text);
      const duplicateCrossChunk = collected.find((prev) => {
        if (prev.chunkIndex === undefined || seg.chunkIndex === undefined || prev.chunkIndex === seg.chunkIndex) {
          return false;
        }
        const timeDiff = Math.abs(prev.startMs - seg.startMs);
        const overlapMs = Math.min(prev.endMs, seg.endMs) - Math.max(prev.startMs, seg.startMs);
        if (timeDiff > 1500 && overlapMs <= 250) return false;
        const aNorm = normalizeTextForOverlapDedup(prev.text);
        return (
          aNorm === bNorm ||
          (aNorm.length >= 6 && bNorm.length >= 6 && (aNorm.includes(bNorm) || bNorm.includes(aNorm)))
        );
      });

      if (duplicateCrossChunk) continue;
      if (!inOwnCore) continue;

      // Avoid overwriting manually locked segments at same time window
      const collidesWithLocked = locked.some(
        (l) => Math.min(l.endMs, seg.endMs) - Math.max(l.startMs, seg.startMs) > 350,
      );
      if (collidesWithLocked) continue;

      collected.push(seg);
    }
  }

  return [...locked, ...collected].sort((a, b) => a.startMs - b.startMs);
}

/**
 * Merges targeted range/uncertain reprocess results cleanly back into existing draft segments.
 * Never deletes manual/approved or adjacent `high_confidence` lines when refining uncertain windows,
 * and never wipes existing valid lines if Pass-2 returns empty output.
 */
export function mergeRefinedRangeIntoSegments(
  existing: StudioLyricSegment[],
  refined: StudioLyricSegment[],
  windowStartMs: number,
  windowEndMs: number,
  preserveManual: boolean,
  targetSegmentIds?: string[],
): StudioLyricSegment[] {
  const usableRefined = refined.filter(
    (s) => s && (s.status === 'instrumental' || String(s.text || '').trim().length > 0),
  );
  const usableVocalRefined = usableRefined.filter((s) => s.status !== 'instrumental');

  // If Pass-2 / targeted refinement yielded no usable lyric lines at all, preserve existing lines safely
  if (usableVocalRefined.length === 0) {
    return [...existing].sort((a, b) => a.startMs - b.startMs);
  }

  const targetSet =
    Array.isArray(targetSegmentIds) && targetSegmentIds.length > 0
      ? new Set(targetSegmentIds)
      : null;

  const isLockedSeg = (seg: StudioLyricSegment) =>
    preserveManual &&
    (seg.status === 'manually_corrected' || seg.status === 'approved' || seg.alignmentSource === 'manual');

  // Reconcile disagreements on targeted/Pass-2 segments instead of silently overwriting Pass-1 output!
  if (targetSet) {
    const nextById = new Map<string, StudioLyricSegment>();
    for (const seg of existing) nextById.set(seg.id, seg);

    const addedUnmatched: StudioLyricSegment[] = [];
    for (const incoming of usableVocalRefined) {
      let matchedTarget: StudioLyricSegment | undefined;
      let bestOverlap = 0;
      for (const id of targetSet) {
        const cand = nextById.get(id);
        if (!cand || isLockedSeg(cand)) continue;
        const ov = Math.min(cand.endMs, incoming.endMs) - Math.max(cand.startMs, incoming.startMs);
        const minDur = Math.max(1, Math.min(cand.endMs - cand.startMs, incoming.endMs - incoming.startMs));
        if (ov > bestOverlap && (ov > 300 || ov / minDur >= 0.35)) {
          bestOverlap = ov;
          matchedTarget = cand;
        }
      }
      if (matchedTarget) {
        nextById.set(
          matchedTarget.id,
          reconcileTranscriptionCandidates(matchedTarget, incoming, 'pass2', incoming.candidates?.[0]?.model),
        );
      } else {
        addedUnmatched.push(incoming);
      }
    }

    const nonCollidingAdded = addedUnmatched.filter((r) => {
      return !Array.from(nextById.values()).some((k) => {
        const ov = Math.min(k.endMs, r.endMs) - Math.max(k.startMs, r.startMs);
        const minDur = Math.max(1, Math.min(k.endMs - k.startMs, r.endMs - r.startMs));
        return ov > 350 || ov / minDur >= 0.45;
      });
    });

    return [...Array.from(nextById.values()), ...nonCollidingAdded].sort((a, b) => a.startMs - b.startMs);
  }

  const kept = existing.filter((seg) => {
    if (isLockedSeg(seg)) return true;

    const mid = (seg.startMs + seg.endMs) / 2;
    const insideWindow = mid >= windowStartMs && mid <= windowEndMs;
    if (!insideWindow) return true;

    // Explicit range reprocess (no targetSet): preserve adjacent high_confidence lines unless the refined batch
    // itself covers that exact line (> 55% time overlap) with usable content.
    if (seg.reviewCategory === 'high_confidence' && seg.status === 'recognized' && seg.confidence >= 0.8) {
      const segDur = Math.max(1, seg.endMs - seg.startMs);
      const replacedByRefined = usableVocalRefined.some((r) => {
        const ov = Math.min(seg.endMs, r.endMs) - Math.max(seg.startMs, r.startMs);
        return ov / segDur >= 0.55;
      });
      return !replacedByRefined;
    }

    return false;
  });

  const nonCollidingRefined = usableRefined.filter((r) => {
    const collidesWithKeptProtected = kept.some((k) => {
      const protectedSeg =
        isLockedSeg(k) ||
        (k.reviewCategory === 'high_confidence' && k.status === 'recognized' && k.confidence >= 0.8);
      if (!protectedSeg) return false;
      const ov = Math.min(k.endMs, r.endMs) - Math.max(k.startMs, r.startMs);
      const minDur = Math.max(1, Math.min(k.endMs - k.startMs, r.endMs - r.startMs));
      return ov > 350 || ov / minDur >= 0.45;
    });
    return !collidesWithKeptProtected;
  });

  return [...kept, ...nonCollidingRefined].sort((a, b) => a.startMs - b.startMs);
}

/**
 * Recovers interrupted jobs safely after server restart or expired lease without losing checkpoints.
 */
export async function recoverAiLyricsJobs(store: MontiboxDataStore): Promise<number> {
  const activeLease = await atomicReadLease(store, ACTIVE_JOB_LEASE_KEY);
  let recovered = 0;
  await mutateJobsDoc(store, async (doc) => {
    for (const job of doc.jobs) {
      if (isActiveJobState(job.state) && !job.paused) {
        if (activeLease && activeLease.meta?.jobId === job.jobId && activeLease.expiresAt > Date.now()) {
          continue;
        }
        job.paused = true;
        job.updatedAt = Date.now();
        job.recoverableError =
          'پردازش به‌دلیل راه‌اندازی مجدد سرور یا انقضای قفل متوقف شد؛ چک‌پوینت ذخیره شده و می‌توانید ادامه (Resume) دهید.';
        job.logs.push(
          makeLog(job.state, 'warn', job.recoverableError, job.currentChunkIndex),
        );
        if (job.logs.length > 200) job.logs = job.logs.slice(-200);
        recovered += 1;
      }
    }
    if (!activeLease || activeLease.expiresAt <= Date.now()) {
      doc.activeJobId = null;
    }
  });
  return recovered;
}

/**
 * Computes live dashboard KPIs for Khime AI Lyrics Studio.
 */
export async function getStudioDashboardStats(deps: {
  store: MontiboxDataStore;
  musicIndex: StudioCatalogTrack[];
  lyricsDoc: LyricsDoc;
}): Promise<StudioDashboardStats> {
  const { discoverCatalogLyricsStatus } = await import('./trackDiscovery');
  const jobsDoc = await loadJobsDoc(deps.store);
  const ragIndexMap = await loadRagIndexMap(deps.store);
  const activeLease = await atomicReadLease(deps.store, ACTIVE_JOB_LEASE_KEY);

  const jobsByTrack = new Map<string, LyricsJobRecord>();
  for (const job of jobsDoc.jobs) {
    const k = catalogPathFromLyricsClientInput(job.trackKey);
    if (!jobsByTrack.has(k)) jobsByTrack.set(k, job);
  }

  const discovery = await discoverCatalogLyricsStatus(
    {
      store: deps.store,
      musicIndex: deps.musicIndex as unknown as Array<Record<string, unknown>>,
      lyricsDoc: deps.lyricsDoc,
      jobsByTrack,
      ragIndexMap,
    },
    { page: 1, pageSize: 1 },
  );

  let approvedCount = 0;
  let publishedByAiCount = 0;
  for (const rag of ragIndexMap.values()) {
    if (rag.draftStatus === 'approved') approvedCount += 1;
    if (rag.draftStatus === 'published') publishedByAiCount += 1;
  }

  let totalGeminiCalls = 0;
  let estimatedCostUsd = 0;
  for (const job of jobsDoc.jobs) {
    totalGeminiCalls += job.totalGeminiCalls || 0;
    estimatedCostUsd += job.estimatedTotalCostUsd || 0;
  }

  const runtime = await resolveStudioGeminiRuntime({ store: deps.store }).catch(() => ({
    apiKey: '',
    model: 'gemini-helium',
    configuredGlobalModel: 'gemini-helium',
    studioPreferredModel: 'auto' as const,
    autoUpgradedFrom: undefined as string | undefined,
    thinkingLevel: 'medium' as const,
    config: { enabled: false },
  }));
  const studioSettings = await loadStudioAudioSettings(deps.store);

  const activeJob = jobsDoc.activeJobId
    ? jobsDoc.jobs.find((j) => j.jobId === jobsDoc.activeJobId)
    : undefined;
  const activeAlive = Boolean(
    activeJob &&
      isActiveJobState(activeJob.state) &&
      !activeJob.paused &&
      (!activeLease || activeLease.expiresAt > Date.now()),
  );

  return {
    totalTracks: discovery.counts.all,
    missingLyricsCount: discovery.counts.missing_lyrics,
    missingTimestampsCount: discovery.counts.missing_timestamps,
    incompleteTimestampsCount: discovery.counts.incomplete_timestamps,
    completeCount: discovery.counts.complete,
    awaitingReviewCount: discovery.counts.awaiting_review,
    approvedCount,
    publishedByAiCount,
    failedJobsCount: discovery.counts.failed,
    activeJobId: activeAlive ? activeJob!.jobId : null,
    activeTrackKey: activeAlive ? activeJob!.trackKey : null,
    totalGeminiCalls,
    estimatedCostUsd: Number(estimatedCostUsd.toFixed(4)),
    geminiConfigured: Boolean(runtime.apiKey && runtime.config.enabled),
    activeModel: runtime.model,
    configuredGlobalModel: runtime.configuredGlobalModel,
    studioPreferredModel: studioSettings.preferredModel,
    studioThinkingLevel: studioSettings.thinkingLevel,
    audioModelAutoUpgraded: Boolean(runtime.autoUpgradedFrom),
    availableAudioModels: STUDIO_AUDIO_MODEL_CATALOG,
  };
}

/**
 * Starts a single operator-initiated job for ONE specific track, guarded by
 * a cross-process distributed lease (`ai_lyrics_studio_active`).
 * Never triggers bulk automation automatically.
 */
export async function startLyricsStudioJob(
  deps: StudioPublishDeps,
  req: StartJobRequest,
): Promise<{ job: LyricsJobRecord; errorCode?: string }> {
  const track = findTrackInCatalog(deps.getMusicIndex(), req.trackKey);
  if (!track || !track.path) {
    const err = new Error('نوای انتخاب‌شده در کاتالوگ سرور یافت نشد.') as Error & { code?: string };
    err.code = 'track_not_found';
    throw err;
  }

  const canonKey = catalogPathFromLyricsClientInput(track.path);
  const mode: JobProcessingMode = req.mode || 'full';
  const preserveManualCorrections = req.preserveManualCorrections !== false;
  const runtimeResolver = deps.adapters?.resolveStudioGeminiRuntime || resolveStudioGeminiRuntime;
  const runtime = await runtimeResolver({
    store: deps.store,
    overrideModel: req.requestedModel,
  });

  if (mode !== 'recheck_timestamps' && !runtime.apiKey) {
    const isOpenAi = isOpenAiModel(runtime.model);
    const err = new Error(
      isOpenAi
        ? 'کلید OPENAI_API_KEY در متغیرهای محیطی سرور تنظیم نشده است.'
        : 'کلید GEMINI_API_KEY در سرور تنظیم نشده است.',
    ) as Error & { code?: string };
    err.code = isOpenAi ? 'openai_not_configured' : 'gemini_not_configured';
    throw err;
  }
  if (mode !== 'recheck_timestamps' && !runtime.config.enabled) {
    const err = new Error('سرویس Gemini در تنظیمات هوش مصنوعی پنل غیرفعال است.') as Error & { code?: string };
    err.code = 'gemini_disabled';
    throw err;
  }

  const leaseTtlMs = Math.max(500, deps.adapters?.leaseTtlMs ?? DEFAULT_JOB_LEASE_TTL_MS);
  const activeLease = await atomicReadLease(deps.store, ACTIVE_JOB_LEASE_KEY);
  const nowCheck = Date.now();
  const provisionalJobId = `lyjob_${nowCheck.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const leaseOwnerId = makeLeaseOwnerId(provisionalJobId);

  // Fast pre-check before touching jobs doc
  if (activeLease && activeLease.expiresAt > nowCheck) {
    const leaseTrack = typeof activeLease.meta?.trackKey === 'string' ? activeLease.meta.trackKey : '';
    const sameTrack = leaseTrack ? catalogPathFromLyricsClientInput(leaseTrack) === canonKey : false;
    const err = new Error(
      sameTrack
        ? 'این نوا هم‌اکنون یک پردازش فعال در حال اجرا دارد.'
        : 'هم‌اکنون پردازش نوای دیگری در حال اجراست. ابتدا آن را متوقف کنید یا تا پایان منتظر بمانید.',
    ) as Error & { code?: string; status?: number };
    err.code = sameTrack ? 'duplicate_track_job' : 'active_job_in_progress';
    err.status = 409;
    throw err;
  }

  // Acquire distributed cross-process lock BEFORE marking activeJobId
  const leaseAttempt = await atomicAcquireLease(deps.store, ACTIVE_JOB_LEASE_KEY, leaseOwnerId, leaseTtlMs, {
    jobId: provisionalJobId,
    trackKey: canonKey,
  });
  if (!leaseAttempt.acquired) {
    const holderTrack = typeof leaseAttempt.holder?.meta?.trackKey === 'string' ? leaseAttempt.holder.meta.trackKey : '';
    const sameTrack = holderTrack ? catalogPathFromLyricsClientInput(holderTrack) === canonKey : false;
    const err = new Error(
      sameTrack
        ? 'این نوا هم‌اکنون یک پردازش فعال در حال اجرا دارد.'
        : 'هم‌اکنون پردازش نوای دیگری در حال اجراست. ابتدا آن را متوقف کنید یا تا پایان منتظر بمانید.',
    ) as Error & { code?: string; status?: number };
    err.code = sameTrack ? 'duplicate_track_job' : 'active_job_in_progress';
    err.status = 409;
    throw err;
  }

  let createdJob: LyricsJobRecord;
  try {
    createdJob = await mutateJobsDoc(deps.store, async (doc) => {
      // Recover any stale active job whose distributed lease already expired
      if (doc.activeJobId) {
        const running = doc.jobs.find((j) => j.jobId === doc.activeJobId);
        if (running && isActiveJobState(running.state) && !running.paused) {
          running.paused = true;
          running.updatedAt = Date.now();
          running.recoverableError =
            'قفل پردازش قبلی منقضی شده بود و به‌صورت خودکار برای جلوگیری از تداخل متوقف شد.';
          running.logs.push(makeLog(running.state, 'warn', running.recoverableError, running.currentChunkIndex));
        }
        doc.activeJobId = null;
      }

      const existingRag = await loadTrackRagMemory(deps.store, canonKey);
      const now = Date.now();
      const effectiveReqLang: TrackLanguageSelection =
        req.requestedLanguage && req.requestedLanguage !== 'auto'
          ? req.requestedLanguage
          : existingRag?.languageLocked && existingRag.selectedLanguage
            ? existingRag.selectedLanguage
            : req.requestedLanguage || existingRag?.selectedLanguage || 'auto';
      const effectiveLangLocked =
        typeof req.languageLocked === 'boolean'
          ? req.languageLocked && effectiveReqLang !== 'auto'
          : Boolean(existingRag?.languageLocked && effectiveReqLang !== 'auto');

      const newJob: LyricsJobRecord = {
        jobId: provisionalJobId,
        trackKey: canonKey,
        ...(track.trackId ? { trackId: String(track.trackId) } : {}),
        title: String(track.title || track.name || path.basename(track.path)).trim(),
        artist: String(track.artist || 'نامشخص').trim(),
        ...(track.album ? { album: String(track.album).trim() } : {}),
        state: 'QUEUED',
        mode,
        modelUsed: mode === 'recheck_timestamps' ? 'acoustic-dsp' : runtime.model,
        ...(mode !== 'recheck_timestamps' && runtime.model ? { requestedModel: runtime.model } : {}),
        thinkingLevel: runtime.thinkingLevel,
        preserveManualCorrections,
        requestedLanguage: effectiveReqLang,
        languageLocked: effectiveLangLocked,
        ...(req.targetRange ? { targetRange: req.targetRange } : {}),
        ...(req.targetSegmentIds ? { targetSegmentIds: req.targetSegmentIds } : {}),
        attempts: (existingRag?.attemptsCount || 0) + 1,
        maxRetries: 2,
        paused: false,
        cancelRequested: false,
        createdAt: now,
        updatedAt: now,
        createdBy: req.createdBy,
        stageLabel: STAGE_LABELS.QUEUED,
        currentChunkIndex: 0,
        totalChunks: 0,
        chunksCompleted: 0,
        segments: existingRag?.draftSegments ? [...existingRag.draftSegments] : [],
        logs: [
          makeLog(
            'QUEUED',
            'info',
            `شروع پردازش توسط ${req.createdBy} (حالت: ${mode}، مدل: ${mode === 'recheck_timestamps' ? 'acoustic-dsp' : runtime.model}، تفکر: ${runtime.thinkingLevel}، زبان: ${effectiveReqLang}${effectiveLangLocked ? ' [قفل]' : ''}${runtime.autoUpgradedFrom ? ` · ارتقاء خودکار از ${runtime.autoUpgradedFrom}` : ''})`,
          ),
        ],
        geminiRequests: [],
        estimatedTotalCostUsd: 0,
        totalGeminiCalls: 0,
      };

      doc.activeJobId = provisionalJobId;
      doc.jobs.unshift(newJob);
      if (doc.jobs.length > MAX_JOBS_HISTORY) doc.jobs.length = MAX_JOBS_HISTORY;
      return newJob;
    });
  } catch (err) {
    await atomicReleaseLease(deps.store, ACTIVE_JOB_LEASE_KEY, leaseOwnerId).catch(() => {});
    throw err;
  }

  // Launch background execution without blocking HTTP response
  void executeJobPipeline(deps, createdJob.jobId, Boolean(req.forceReprocess), leaseOwnerId);
  return { job: createdJob };
}

export async function pauseLyricsStudioJob(
  store: MontiboxDataStore,
  jobId: string,
): Promise<LyricsJobRecord> {
  const controller = activeAbortControllers.get(jobId);
  const updated = await mutateJobsDoc(store, async (doc) => {
    const job = doc.jobs.find((j) => j.jobId === jobId);
    if (!job) throw new Error('پردازش مورد نظر یافت نشد.');
    if (!isActiveJobState(job.state)) return job;
    job.paused = true;
    job.updatedAt = Date.now();
    job.logs.push(makeLog(job.state, 'warn', 'درخواست توقف موقت (Pause) ثبت شد.'));
    if (doc.activeJobId === jobId) doc.activeJobId = null;
    return job;
  });
  controller?.abort('PAUSED');
  const existingLease = await atomicReadLease(store, ACTIVE_JOB_LEASE_KEY).catch(() => null);
  if (existingLease && existingLease.meta?.jobId === jobId) {
    await atomicReleaseLease(store, ACTIVE_JOB_LEASE_KEY, existingLease.ownerId).catch(() => {});
  }
  emitJobEvent('paused', jobId, updated);
  return updated;
}

export async function resumeLyricsStudioJob(
  deps: StudioPublishDeps,
  jobId: string,
  actor: string,
): Promise<LyricsJobRecord> {
  const leaseTtlMs = Math.max(500, deps.adapters?.leaseTtlMs ?? DEFAULT_JOB_LEASE_TTL_MS);
  const leaseOwnerId = makeLeaseOwnerId(jobId);

  const existingLease = await atomicReadLease(deps.store, ACTIVE_JOB_LEASE_KEY);
  if (existingLease && existingLease.expiresAt > Date.now()) {
    throw new Error('پردازش فعال دیگری در حال اجراست و امکان ادامه هم‌زمان وجود ندارد.');
  }

  const acquired = await atomicAcquireLease(deps.store, ACTIVE_JOB_LEASE_KEY, leaseOwnerId, leaseTtlMs, {
    jobId,
  });
  if (!acquired.acquired) {
    throw new Error('پردازش فعال دیگری هم‌اکنون قفل اجرا را در اختیار دارد.');
  }

  let job: LyricsJobRecord;
  try {
    job = await mutateJobsDoc(deps.store, async (doc) => {
      const target = doc.jobs.find((j) => j.jobId === jobId);
      if (!target) throw new Error('پردازش مورد نظر یافت نشد.');
      if (doc.activeJobId && doc.activeJobId !== jobId) {
        const running = doc.jobs.find((j) => j.jobId === doc.activeJobId);
        if (running && isActiveJobState(running.state) && !running.paused) {
          running.paused = true;
          running.updatedAt = Date.now();
        }
      }
      if (!isActiveJobState(target.state) && target.state !== 'FAILED') {
        return target;
      }
      target.paused = false;
      target.cancelRequested = false;
      target.recoverableError = undefined;
      target.errorMessage = undefined;
      if (target.state === 'FAILED') {
        target.state = 'QUEUED';
        target.stageLabel = STAGE_LABELS.QUEUED;
        target.attempts += 1;
      }
      target.updatedAt = Date.now();
      target.logs.push(makeLog(target.state, 'info', `ادامه پردازش از چک‌پوینت توسط ${actor}.`));
      doc.activeJobId = jobId;
      return target;
    });
  } catch (err) {
    await atomicReleaseLease(deps.store, ACTIVE_JOB_LEASE_KEY, leaseOwnerId).catch(() => {});
    throw err;
  }

  if (isActiveJobState(job.state)) {
    void executeJobPipeline(deps, job.jobId, false, leaseOwnerId);
  } else {
    await atomicReleaseLease(deps.store, ACTIVE_JOB_LEASE_KEY, leaseOwnerId).catch(() => {});
  }
  return job;
}

export async function cancelLyricsStudioJob(
  store: MontiboxDataStore,
  jobId: string,
  actor: string,
): Promise<LyricsJobRecord> {
  const controller = activeAbortControllers.get(jobId);
  const updated = await mutateJobsDoc(store, async (doc) => {
    const job = doc.jobs.find((j) => j.jobId === jobId);
    if (!job) throw new Error('پردازش مورد نظر یافت نشد.');
    if (
      job.state === 'PUBLISHED' ||
      job.state === 'APPROVED' ||
      job.state === 'CANCELLED'
    ) {
      return job;
    }
    job.cancelRequested = true;
    job.paused = false;
    job.state = 'CANCELLED';
    job.stageLabel = STAGE_LABELS.CANCELLED;
    job.completedAt = Date.now();
    job.updatedAt = Date.now();
    job.logs.push(makeLog('CANCELLED', 'warn', `لغو پردازش توسط ${actor}.`));
    if (doc.activeJobId === jobId) doc.activeJobId = null;
    return job;
  });
  controller?.abort('CANCELLED');
  const existingLease = await atomicReadLease(store, ACTIVE_JOB_LEASE_KEY).catch(() => null);
  if (existingLease && existingLease.meta?.jobId === jobId) {
    await atomicReleaseLease(store, ACTIVE_JOB_LEASE_KEY, existingLease.ownerId).catch(() => {});
  }
  emitJobEvent('cancelled', jobId, updated);
  return updated;
}

export async function retryLyricsStudioJob(
  deps: StudioPublishDeps,
  jobId: string,
  actor: string,
): Promise<LyricsJobRecord> {
  const leaseTtlMs = Math.max(500, deps.adapters?.leaseTtlMs ?? DEFAULT_JOB_LEASE_TTL_MS);
  const leaseOwnerId = makeLeaseOwnerId(jobId);

  const existingLease = await atomicReadLease(deps.store, ACTIVE_JOB_LEASE_KEY);
  if (existingLease && existingLease.expiresAt > Date.now()) {
    throw new Error('پردازش فعال دیگری در حال اجراست و امکان تلاش مجدد هم‌زمان وجود ندارد.');
  }

  const acquired = await atomicAcquireLease(deps.store, ACTIVE_JOB_LEASE_KEY, leaseOwnerId, leaseTtlMs, {
    jobId,
  });
  if (!acquired.acquired) {
    throw new Error('پردازش فعال دیگری هم‌اکنون قفل اجرا را در اختیار دارد.');
  }

  let job: LyricsJobRecord;
  try {
    job = await mutateJobsDoc(deps.store, async (doc) => {
      const target = doc.jobs.find((j) => j.jobId === jobId);
      if (!target) throw new Error('پردازش مورد نظر یافت نشد.');
      if (doc.activeJobId && doc.activeJobId !== jobId) {
        const running = doc.jobs.find((j) => j.jobId === doc.activeJobId);
        if (running && isActiveJobState(running.state) && !running.paused) {
          running.paused = true;
          running.updatedAt = Date.now();
        }
      }
      target.state = 'QUEUED';
      target.stageLabel = STAGE_LABELS.QUEUED;
      target.paused = false;
      target.cancelRequested = false;
      target.errorMessage = undefined;
      target.recoverableError = undefined;
      target.attempts += 1;
      target.updatedAt = Date.now();
      target.logs.push(makeLog('QUEUED', 'info', `تلاش مجدد (تلاش #${target.attempts}) توسط ${actor}.`));
      doc.activeJobId = jobId;
      return target;
    });
  } catch (err) {
    await atomicReleaseLease(deps.store, ACTIVE_JOB_LEASE_KEY, leaseOwnerId).catch(() => {});
    throw err;
  }

  void executeJobPipeline(deps, job.jobId, false, leaseOwnerId);
  return job;
}

export function classifyGeminiRetryability(err: unknown): {
  retryable: boolean;
  reason: string;
} {
  const msg = err instanceof Error ? err.message : String(err || '');
  const status =
    err && typeof err === 'object' && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : err && typeof err === 'object' && 'statusCode' in err
        ? Number((err as { statusCode?: unknown }).statusCode)
        : NaN;

  if (
    msg === 'CANCELLED' ||
    msg === 'PAUSED' ||
    msg === 'LEASE_LOST' ||
    (err instanceof Error && err.name === 'AbortError')
  ) {
    return { retryable: false, reason: 'aborted' };
  }

  if (
    status === 400 ||
    status === 401 ||
    status === 403 ||
    status === 404 ||
    /GEMINI_API_KEY|غیرفعال است|INVALID_ARGUMENT|PERMISSION_DENIED|UNAUTHENTICATED|API_KEY_INVALID/i.test(msg) ||
    /\b(400|401|403)\b/.test(msg)
  ) {
    return { retryable: false, reason: 'permanent_client_or_auth_error' };
  }

  if (
    status === 429 ||
    status === 408 ||
    (Number.isFinite(status) && status >= 500 && status <= 599) ||
    err instanceof SyntaxError ||
    /JSON|Unexpected token|Unexpected end|پاسخ خالی از مدل Gemini|RESOURCE_EXHAUSTED|UNAVAILABLE|DEADLINE_EXCEEDED|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|fetch failed|network|socket hang up|timeout|timed out|مهلت انتظار|\b(429|500|502|503|504)\b/i.test(
      msg,
    )
  ) {
    return { retryable: true, reason: 'transient_or_malformed_response' };
  }

  return { retryable: false, reason: 'non_retryable_error' };
}

async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    const r = String(signal.reason || 'CANCELLED');
    throw new Error(r === 'PAUSED' ? 'PAUSED' : r === 'LEASE_LOST' ? 'LEASE_LOST' : 'CANCELLED');
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, Math.max(0, ms));
    timer.unref?.();
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      const r = String(signal?.reason || 'CANCELLED');
      reject(new Error(r === 'PAUSED' ? 'PAUSED' : r === 'LEASE_LOST' ? 'LEASE_LOST' : 'CANCELLED'));
    };
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function accumulateTraceTelemetry(job: LyricsJobRecord, trace: GeminiRequestTrace): void {
  job.geminiRequests.push(trace);
  job.totalGeminiCalls += 1;
  job.estimatedTotalCostUsd = Number((job.estimatedTotalCostUsd + (trace.estimatedCostUsd || 0)).toFixed(5));
  if (typeof trace.inputTokens === 'number') {
    job.totalInputTokens = (job.totalInputTokens || 0) + trace.inputTokens;
  }
  if (typeof trace.outputTokens === 'number') {
    job.totalOutputTokens = (job.totalOutputTokens || 0) + trace.outputTokens;
  }
  if (typeof trace.thoughtTokens === 'number') {
    job.totalThoughtTokens = (job.totalThoughtTokens || 0) + trace.thoughtTokens;
  }
  if (typeof trace.cachedTokens === 'number') {
    job.totalCachedTokens = (job.totalCachedTokens || 0) + trace.cachedTokens;
  }
  if (typeof trace.totalTokens === 'number') {
    job.totalTokens = (job.totalTokens || 0) + trace.totalTokens;
  }
  if (typeof trace.retryCount === 'number' && trace.retryCount > 0) {
    job.retryCount = (job.retryCount || 0) + trace.retryCount;
  }
}

/**
 * Main asynchronous multi-pass orchestrator execution with cross-process lease heartbeat,
 * bounded transient retries, checkpoint persistence, progressive SSE updates,
 * independent PCM alignment, and isolated Track RAG saving.
 */
async function executeJobPipeline(
  deps: StudioPublishDeps,
  jobId: string,
  forceReprocess: boolean,
  acquiredLeaseOwnerId?: string,
): Promise<void> {
  const existingCtrl = activeAbortControllers.get(jobId);
  if (existingCtrl && !existingCtrl.signal.aborted) {
    if (acquiredLeaseOwnerId) {
      await atomicReleaseLease(deps.store, ACTIVE_JOB_LEASE_KEY, acquiredLeaseOwnerId).catch(() => {});
    }
    return;
  }
  inFlightJobIds.add(jobId);

  const controller = new AbortController();
  activeAbortControllers.set(jobId, controller);
  let workspace: AudioTempWorkspace | null = null;

  const leaseTtlMs = Math.max(500, deps.adapters?.leaseTtlMs ?? DEFAULT_JOB_LEASE_TTL_MS);
  const retryBaseDelayMs = Math.max(20, deps.adapters?.retryBaseDelayMs ?? 450);
  const leaseOwnerId = acquiredLeaseOwnerId || makeLeaseOwnerId(jobId);
  let ownsLease = Boolean(acquiredLeaseOwnerId);

  if (!ownsLease) {
    const res = await atomicAcquireLease(deps.store, ACTIVE_JOB_LEASE_KEY, leaseOwnerId, leaseTtlMs, {
      jobId,
    });
    if (!res.acquired) {
      if (activeAbortControllers.get(jobId) === controller) {
        activeAbortControllers.delete(jobId);
        inFlightJobIds.delete(jobId);
      }
      return;
    }
    ownsLease = true;
  }

  let leaseLost = false;
  const heartbeatIntervalMs = Math.max(200, Math.floor(leaseTtlMs / 3));
  const heartbeatTimer = setInterval(() => {
    void atomicRenewLease(deps.store, ACTIVE_JOB_LEASE_KEY, leaseOwnerId, leaseTtlMs)
      .then((ok) => {
        if (!ok && !controller.signal.aborted) {
          leaseLost = true;
          controller.abort('LEASE_LOST');
        }
      })
      .catch(() => {});
  }, heartbeatIntervalMs);
  heartbeatTimer.unref?.();

  const prepAudio = deps.adapters?.prepareAudioWorkspace || prepareAudioWorkspace;
  const analyzePcm = deps.adapters?.analyzePcmWaveform || analyzePcmWaveform;
  const extractChunk = deps.adapters?.extractAudioChunkFile || extractAudioChunkFile;
  const extractGemini = deps.adapters?.extractLyricsChunkWithGemini || extractLyricsChunkWithGemini;

  const updateJob = async (
    patcher: (job: LyricsJobRecord, doc: JobsStoreDoc) => void,
    eventType = 'job_update',
  ): Promise<LyricsJobRecord> => {
    const updated = await mutateJobsDoc(deps.store, (doc) => {
      const job = doc.jobs.find((j) => j.jobId === jobId);
      if (!job) throw new Error('JOB_DISAPPEARED');
      patcher(job, doc);
      job.updatedAt = Date.now();
      if (job.logs.length > 250) job.logs = job.logs.slice(-250);
      return job;
    });
    emitJobEvent(eventType, jobId, updated);
    return updated;
  };

  const checkPausedOrCancelled = async (): Promise<void> => {
    if (leaseLost) throw new Error('LEASE_LOST');
    if (controller.signal.aborted) {
      const reason = String(controller.signal.reason || 'CANCELLED');
      throw new Error(reason === 'PAUSED' ? 'PAUSED' : reason === 'LEASE_LOST' ? 'LEASE_LOST' : 'CANCELLED');
    }
    const doc = await loadJobsDoc(deps.store);
    const current = doc.jobs.find((j) => j.jobId === jobId);
    if (!current || current.cancelRequested || current.state === 'CANCELLED') {
      throw new Error('CANCELLED');
    }
    if (current.paused) {
      throw new Error('PAUSED');
    }
  };

  const callGeminiChunkWithRetry = async (
    geminiOpts: Parameters<typeof extractLyricsChunkWithGemini>[0],
    maxRetries: number,
  ) => {
    const baseRetryCap = Math.max(0, Math.min(5, Math.round(maxRetries)));
    const isTestFastMode = retryBaseDelayMs < 200;
    let attempt = 0;

    while (true) {
      await checkPausedOrCancelled();
      try {
        const res = await extractGemini(geminiOpts);
        return {
          ...res,
          trace: {
            ...res.trace,
            retryCount: attempt,
          },
        };
      } catch (err) {
        await checkPausedOrCancelled().catch((ctrlErr) => {
          throw ctrlErr;
        });

        const cls = classifyGeminiRetryability(err);
        const rateLimited = isRateLimitError(err);
        const effectiveCap = rateLimited ? Math.max(baseRetryCap, 4) : baseRetryCap;
        const msg = err instanceof Error ? err.message : String(err);

        let plannedDelayMs = 0;
        if (cls.retryable && attempt < effectiveCap) {
          if (rateLimited && !isTestFastMode) {
            const suggested = parseRetryAfterMs(err);
            const adaptive = recordGeminiRateLimitHit(err, Math.max(4500, retryBaseDelayMs * 3));
            plannedDelayMs = Math.max(suggested || 0, adaptive);
          } else {
            const jitter = Math.floor(Math.random() * Math.min(250, retryBaseDelayMs));
            plannedDelayMs = retryBaseDelayMs * Math.pow(2, attempt) + jitter;
          }
        }

        await updateJob((j) => {
          accumulateTraceTelemetry(j, {
            id: `gem_err_${Date.now().toString(36)}_${attempt}`,
            at: Date.now(),
            pass: geminiOpts.passName,
            model: j.modelUsed,
            chunkIndex: geminiOpts.chunk.chunkIndex,
            status: /timeout|مهلت انتظار/i.test(msg) ? 'timeout' : 'error',
            durationMs: 0,
            audioDurationSec: Number(((geminiOpts.chunk.endMs - geminiOpts.chunk.startMs) / 1000).toFixed(1)),
            estimatedCostUsd: 0,
            retryCount: attempt,
            error: msg.slice(0, 220),
          });
          if (cls.retryable && attempt < effectiveCap) {
            const waitLabel =
              plannedDelayMs >= 1000
                ? `${Math.ceil(plannedDelayMs / 1000)} ثانیه`
                : `${plannedDelayMs}ms`;
            j.logs.push(
              makeLog(
                'EXTRACTING_LYRICS',
                'warn',
                rateLimited
                  ? `محدودیت نرخ (429) در قطعه #${geminiOpts.chunk.chunkIndex + 1} — انتظار هوشمند ${waitLabel} و تلاش مجدد ${attempt + 1}/${effectiveCap}...`
                  : `خطای موقت در قطعه #${geminiOpts.chunk.chunkIndex + 1} (${msg.slice(0, 90)}) — تلاش مجدد ${attempt + 1}/${effectiveCap}...`,
                geminiOpts.chunk.chunkIndex,
              ),
            );
          }
        });

        if (!cls.retryable || attempt >= effectiveCap) {
          throw err;
        }

        attempt += 1;
        await sleepWithAbort(plannedDelayMs, controller.signal);
      }
    }
  };

  try {
    let job = await updateJob((j) => {
      if (!j.startedAt) j.startedAt = Date.now();
      j.state = 'DOWNLOADING_AUDIO';
      j.stageLabel = STAGE_LABELS.DOWNLOADING_AUDIO;
      j.logs.push(makeLog('DOWNLOADING_AUDIO', 'info', 'بررسی فایل صوتی اصلی و آماده‌سازی فضای کاری موقت...'));
    }, 'stage_change');

    // Load or initialize isolated Track RAG memory ONLY for this track
    let rag = await mutateTrackRagMemory(deps.store, job.trackKey, (existing) => {
      const base =
        existing ||
        createEmptyTrackRagMemory({
          trackKey: job.trackKey,
          trackId: job.trackId,
          title: job.title,
          artist: job.artist,
          album: job.album,
          durationMs: 0,
        });
      const next: TrackRagMemory = {
        ...base,
        draftStatus: 'in_progress',
        lastJobId: job.jobId,
        attemptsCount: job.attempts,
        selectedLanguage: job.requestedLanguage || base.selectedLanguage || 'auto',
        languageLocked:
          typeof job.languageLocked === 'boolean' ? job.languageLocked : Boolean(base.languageLocked),
      };
      return { memory: next, result: next, write: true };
    });

    await checkPausedOrCancelled();

    // STAGE 1: Prepare isolated audio workspace (16kHz mono PCM, source untouched)
    workspace = await prepAudio(deps.storageDir, job.trackKey, job.jobId, controller.signal);
    const audioInfo: AudioTechnicalInfo = workspace.audioInfo;
    const audioFingerprint = `${audioInfo.fileSizeBytes}:${audioInfo.durationMs}`;

    await checkPausedOrCancelled();

    // STAGE 2: Independent Acoustic Waveform & VAD Analysis
    job = await updateJob((j) => {
      j.state = 'ANALYZING_AUDIO';
      j.stageLabel = STAGE_LABELS.ANALYZING_AUDIO;
      j.audioInfo = audioInfo;
      j.logs.push(
        makeLog(
          'ANALYZING_AUDIO',
          'info',
          `مشخصات صوتی: ${Math.round(audioInfo.durationMs / 1000)}s (${audioInfo.codec}/${audioInfo.sampleRate}Hz). آغاز تحلیل آکوستیک موج...`,
        ),
      );
    }, 'stage_change');

    const { summary: acousticSummary, profile } = await analyzePcm(
      workspace.pcmPath,
      audioInfo.durationMs,
    );

    rag = await mutateTrackRagMemory(deps.store, job.trackKey, (existing) => {
      const base = existing || rag;
      const next: TrackRagMemory = {
        ...base,
        durationMs: acousticSummary.durationMs,
        audioInfo,
        acousticSummary,
      };
      return { memory: next, result: next, write: true };
    });

    job = await updateJob((j) => {
      j.acousticSummary = acousticSummary;
      j.logs.push(
        makeLog(
          'ANALYZING_AUDIO',
          'success',
          `تحلیل آکوستیک کامل شد: ${acousticSummary.vocalRegionsCount} بازه آواز، ${acousticSummary.instrumentalGapsCount} فاصله بی‌کلام، نویز پایه ${acousticSummary.noiseFloorDb}dB.`,
        ),
      );
    });

    await checkPausedOrCancelled();

    let workingSegments: StudioLyricSegment[] = [...(rag.draftSegments || job.segments || [])];

    // STAGE 3: Multi-Pass Gemini Audio Lyrics Extraction (skipped on acoustic-only recheck_timestamps)
    if (job.mode !== 'recheck_timestamps') {
      if (job.mode === 'full') {
        const chunkPlan = buildOverlappingChunkPlan(acousticSummary.durationMs);
        const canReuseCache =
          !forceReprocess &&
          rag.audioFingerprint === audioFingerprint &&
          Array.isArray(rag.cachedRawChunks) &&
          rag.cachedRawChunks.length > 0 &&
          rag.cachedRawChunks.every((c) => {
            const cachedModel = String(c.modelUsed || '');
            // Never reuse cached chunks produced by a weak lite model or a different upgraded model
            if (isWeakLiteAudioModel(cachedModel) && !isWeakLiteAudioModel(job.modelUsed)) {
              return false;
            }
            if (job.requestedModel && cachedModel && cachedModel !== job.requestedModel) {
              return false;
            }
            return true;
          });

        const chunkMap = new Map<number, StudioLyricSegment[]>();
        const updatedCachedChunks: NonNullable<TrackRagMemory['cachedRawChunks']> = canReuseCache
          ? [...(rag.cachedRawChunks || [])]
          : [];

        if (canReuseCache) {
          for (const cached of updatedCachedChunks) {
            chunkMap.set(cached.chunkIndex, cached.segments);
          }
        }

        job = await updateJob((j) => {
          j.state = 'EXTRACTING_LYRICS';
          j.stageLabel = STAGE_LABELS.EXTRACTING_LYRICS;
          j.totalChunks = chunkPlan.length;
          j.chunksCompleted = chunkMap.size;
          j.logs.push(
            makeLog(
              'EXTRACTING_LYRICS',
              'info',
              `مرحله ۱ از ۲ (استخراج کامل از صدا): ${chunkPlan.length} قطعه زمانی هم‌پوشان (${chunkMap.size} قطعه در چک‌پوینت/کش موجود).`,
            ),
          );
        }, 'stage_change');

        for (const planItem of chunkPlan) {
          await checkPausedOrCancelled();

          if (chunkMap.has(planItem.chunkIndex)) {
            const cachedSegs = chunkMap.get(planItem.chunkIndex) || [];
            const trace: GeminiRequestTrace = {
              id: `gem_cache_${planItem.chunkIndex}_${Date.now().toString(36)}`,
              at: Date.now(),
              pass: 'pass1_cached_checkpoint',
              model: job.modelUsed,
              chunkIndex: planItem.chunkIndex,
              status: 'skipped_cache',
              durationMs: 0,
              audioDurationSec: Number(((planItem.endMs - planItem.startMs) / 1000).toFixed(1)),
              estimatedCostUsd: 0,
            };
            workingSegments = mergeChunkSegmentsAndLocked(
              chunkPlan,
              chunkMap,
              workingSegments,
              job.preserveManualCorrections,
            );
            await updateJob((j) => {
              j.currentChunkIndex = planItem.chunkIndex;
              j.chunksCompleted = chunkMap.size;
              j.geminiRequests.push(trace);
              j.segments = workingSegments;
              j.logs.push(
                makeLog(
                  'EXTRACTING_LYRICS',
                  'info',
                  `قطعه #${planItem.chunkIndex + 1} از چک‌پوینت ذخیره شده بازیابی شد (${cachedSegs.length} خط).`,
                  planItem.chunkIndex,
                ),
              );
            }, 'chunk_done');
            continue;
          }

          await updateJob((j) => {
            j.currentChunkIndex = planItem.chunkIndex;
            j.logs.push(
              makeLog(
                'EXTRACTING_LYRICS',
                'info',
                `در حال پردازش صوتی قطعه ${planItem.chunkIndex + 1} از ${chunkPlan.length} (${(planItem.startMs / 1000).toFixed(1)}s–${(planItem.endMs / 1000).toFixed(1)}s)...`,
                planItem.chunkIndex,
              ),
            );
          });

          const audioChunk: AudioChunkSpec = await extractChunk(workspace, planItem, controller.signal);
          const { segments: rawSegs, trace } = await callGeminiChunkWithRetry(
            {
              chunk: audioChunk,
              trackTitle: job.title,
              trackArtist: job.artist,
              totalDurationMs: acousticSummary.durationMs,
              acousticSummary,
              ragMemory: rag,
              passName: 'pass1_chunk_transcription',
              requestedLanguage: job.requestedLanguage,
              overrideModel: job.requestedModel,
              store: deps.store,
              signal: controller.signal,
            },
            job.maxRetries,
          );

          chunkMap.set(planItem.chunkIndex, rawSegs);
          updatedCachedChunks.push({
            chunkIndex: planItem.chunkIndex,
            startMs: planItem.startMs,
            endMs: planItem.endMs,
            segments: rawSegs,
            modelUsed: trace.model,
            extractedAt: Date.now(),
          });

          workingSegments = mergeChunkSegmentsAndLocked(
            chunkPlan,
            chunkMap,
            workingSegments,
            job.preserveManualCorrections,
          );

          // Persist chunk checkpoint immediately into isolated Track RAG
          rag = await mutateTrackRagMemory(deps.store, job.trackKey, (existing) => {
            const base = existing || rag;
            const next: TrackRagMemory = {
              ...base,
              audioFingerprint,
              cachedRawChunks: updatedCachedChunks,
              draftSegments: workingSegments,
            };
            return { memory: next, result: next, write: true };
          });

          job = await updateJob((j) => {
            j.chunksCompleted = chunkMap.size;
            j.segments = workingSegments;
            accumulateTraceTelemetry(j, trace);
            j.logs.push(
              makeLog(
                'EXTRACTING_LYRICS',
                'success',
                `قطعه ${planItem.chunkIndex + 1}/${chunkPlan.length} استخراج شد (${rawSegs.length} خط، ${trace.durationMs}ms).`,
                planItem.chunkIndex,
              ),
            );
          }, 'chunk_done');
        }

        // PASS 2: Selective refinement ONLY for uncertain / low-confidence segments (capped at 3 windows)
        const uncertainTargets = workingSegments.filter(
          (s) =>
            s.status === 'uncertain' ||
            (s.confidence < 0.6 && s.status !== 'manually_corrected' && s.status !== 'approved' && s.status !== 'instrumental'),
        );
        if (uncertainTargets.length > 0) {
          const pass2Windows = buildTargetedRefinementWindows(uncertainTargets, acousticSummary.durationMs).slice(0, 3);
          for (const win of pass2Windows) {
            await checkPausedOrCancelled();
            const chunkItem = {
              chunkIndex: 900 + win.idx,
              startMs: win.startMs,
              endMs: win.endMs,
              overlapStartMs: win.startMs,
              overlapEndMs: win.endMs,
            };
            const audioChunk = await extractChunk(workspace, chunkItem, controller.signal);
            const { segments: refinedSegs, trace } = await callGeminiChunkWithRetry(
              {
                chunk: audioChunk,
                trackTitle: job.title,
                trackArtist: job.artist,
                totalDurationMs: acousticSummary.durationMs,
                acousticSummary,
                ragMemory: rag,
                passName: 'pass2_uncertain_refinement',
                requestedLanguage: job.requestedLanguage,
                overrideModel: job.requestedModel,
                store: deps.store,
                uncertainFocusLines: win.items,
                signal: controller.signal,
              },
              Math.min(1, job.maxRetries),
            );

            workingSegments = mergeRefinedRangeIntoSegments(
              workingSegments,
              refinedSegs,
              win.startMs,
              win.endMs,
              job.preserveManualCorrections,
              win.items.map((it) => it.id),
            );
            job = await updateJob((j) => {
              j.segments = workingSegments;
              accumulateTraceTelemetry(j, trace);
              j.logs.push(
                makeLog(
                  'EXTRACTING_LYRICS',
                  'info',
                  `بازبینی هدفمند مرحله ۲ برای بازه ${(win.startMs / 1000).toFixed(1)}s–${(win.endMs / 1000).toFixed(1)}s انجام شد.`,
                ),
              );
            });
          }
        }
      } else {
        // Targeted modes: 'range_reprocess' | 'refine_segments' | 'recheck_uncertain'
        let targetStartMs = Math.max(0, job.targetRange?.startMs ?? 0);
        let targetEndMs = Math.min(
          acousticSummary.durationMs,
          job.targetRange?.endMs ?? acousticSummary.durationMs,
        );
        let focusItems: StudioLyricSegment[] = [];

        if (job.mode === 'refine_segments' && job.targetSegmentIds?.length) {
          const picked = workingSegments.filter((s) => job.targetSegmentIds?.includes(s.id));
          if (picked.length > 0) {
            focusItems = picked;
            targetStartMs = Math.max(0, Math.min(...picked.map((p) => p.startMs)) - 2500);
            targetEndMs = Math.min(acousticSummary.durationMs, Math.max(...picked.map((p) => p.endMs)) + 2500);
          }
        } else if (job.mode === 'recheck_uncertain') {
          focusItems = workingSegments.filter(
            (s) => s.status === 'uncertain' || s.reviewCategory === 'uncertain' || s.confidence < 0.65,
          );
          if (focusItems.length > 0) {
            targetStartMs = Math.max(0, Math.min(...focusItems.map((p) => p.startMs)) - 2000);
            targetEndMs = Math.min(acousticSummary.durationMs, Math.max(...focusItems.map((p) => p.endMs)) + 2000);
          }
        }

        if (targetEndMs <= targetStartMs + 500) {
          targetEndMs = Math.min(acousticSummary.durationMs, targetStartMs + 10_000);
        }

        const chunkPlan = buildOverlappingChunkPlan(acousticSummary.durationMs, {
          rangeStartMs: targetStartMs,
          rangeEndMs: targetEndMs,
        });

        job = await updateJob((j) => {
          j.state = 'EXTRACTING_LYRICS';
          j.stageLabel = STAGE_LABELS.EXTRACTING_LYRICS;
          j.totalChunks = chunkPlan.length;
          j.chunksCompleted = 0;
          j.logs.push(
            makeLog(
              'EXTRACTING_LYRICS',
              'info',
              `بازپردازش هدفمند (${job.mode}) در بازه ${(targetStartMs / 1000).toFixed(1)}s تا ${(targetEndMs / 1000).toFixed(1)}s...`,
            ),
          );
        }, 'stage_change');

        const extractedBatch: StudioLyricSegment[] = [];
        for (const item of chunkPlan) {
          await checkPausedOrCancelled();
          const audioChunk = await extractChunk(workspace, item, controller.signal);
          const { segments: rawSegs, trace } = await callGeminiChunkWithRetry(
            {
              chunk: audioChunk,
              trackTitle: job.title,
              trackArtist: job.artist,
              totalDurationMs: acousticSummary.durationMs,
              acousticSummary,
              ragMemory: rag,
              passName: `targeted_${job.mode}`,
              requestedLanguage: job.requestedLanguage,
              overrideModel: job.requestedModel,
              store: deps.store,
              uncertainFocusLines: focusItems,
              signal: controller.signal,
            },
            job.maxRetries,
          );
          extractedBatch.push(...rawSegs);
          job = await updateJob((j) => {
            j.currentChunkIndex = item.chunkIndex;
            j.chunksCompleted += 1;
            accumulateTraceTelemetry(j, trace);
          }, 'chunk_done');
        }

        workingSegments = mergeRefinedRangeIntoSegments(
          workingSegments,
          extractedBatch,
          targetStartMs,
          targetEndMs,
          job.preserveManualCorrections,
          focusItems.length > 0 ? focusItems.map((f) => f.id) : job.targetSegmentIds,
        );
      }
    }

    await checkPausedOrCancelled();

    // STAGE 4: Independent Acoustic Waveform Alignment Layer
    job = await updateJob((j) => {
      j.state = 'ALIGNING_TIMESTAMPS';
      j.stageLabel = STAGE_LABELS.ALIGNING_TIMESTAMPS;
      j.logs.push(
        makeLog(
          'ALIGNING_TIMESTAMPS',
          'info',
          'تطبیق و لنگراندازی مستقل تایم‌کدها با لبه انرژی آواز و تشخیص بخش‌های بی‌کلام...',
        ),
      );
    }, 'stage_change');

    const alignedSegments = alignSegmentsWithWaveform(workingSegments, acousticSummary, profile, {
      preserveManualCorrections: job.preserveManualCorrections,
    });

    await checkPausedOrCancelled();

    // STAGE 5: Structural & Acoustic Validation
    job = await updateJob((j) => {
      j.state = 'VALIDATING';
      j.stageLabel = STAGE_LABELS.VALIDATING;
      j.segments = alignedSegments;
    }, 'stage_change');

    const { segments: validatedSegments, summary: validation } = validateLyricsSegments(alignedSegments, {
      durationMs: acousticSummary.durationMs,
      acousticSummary,
      expectedLanguage: job.requestedLanguage,
      languageLocked: job.languageLocked,
    });

    const trackLang = identifyTrackLanguage(
      validatedSegments,
      job.requestedLanguage,
      job.languageLocked,
    );

    const syncedLinesForSnap = validatedSegments
      .filter((s) => s.status !== 'instrumental')
      .map((s) => ({
        time: Number((s.startMs / 1000).toFixed(2)),
        endTime: Number((s.endMs / 1000).toFixed(2)),
        text: s.text,
      }));

    const draftSnap: LyricsVersionSnapshot = {
      versionId: `ver_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      createdAt: Date.now(),
      createdBy: job.createdBy,
      action: 'ai_draft',
      source: 'gemini_ai',
      kind: 'synced',
      text: plainTextFromSynced(syncedLinesForSnap),
      rawLrc: synthesizeRawLrc(syncedLinesForSnap),
      syncedLines: syncedLinesForSnap,
      segments: validatedSegments,
      jobId: job.jobId,
      modelUsed: job.modelUsed,
      note: `پیش‌نویس هوشمند (${trackLang.detectedLanguage.toUpperCase()}، ${validation.highConfidenceCount} مطمئن، ${validation.uncertainCount} نامطمئن، ${validation.conflictingCount || 0} اختلاف)`,
    };

    rag = await mutateTrackRagMemory(deps.store, job.trackKey, (existing) => {
      const base = existing || rag;
      const next = appendRagVersionSnapshot(
        {
          ...base,
          durationMs: acousticSummary.durationMs,
          audioInfo,
          acousticSummary,
          audioFingerprint,
          draftSegments: validatedSegments,
          draftStatus: 'awaiting_review',
          lastJobId: job.jobId,
          lastProcessedAt: Date.now(),
          selectedLanguage: job.requestedLanguage || base.selectedLanguage || 'auto',
          languageLocked:
            typeof job.languageLocked === 'boolean' ? job.languageLocked : Boolean(base.languageLocked),
          detectedLanguage: trackLang.detectedLanguage,
          languageConfidence: trackLang.languageConfidence,
          languageUncertain: trackLang.languageUncertain,
          detectedLanguages: trackLang.detectedLanguages,
          codeSwitchSegmentsCount: trackLang.codeSwitchSegmentsCount,
        },
        draftSnap,
      );
      return { memory: next, result: next, write: true };
    });

    await updateJob((j, doc) => {
      j.state = 'AWAITING_REVIEW';
      j.stageLabel = STAGE_LABELS.AWAITING_REVIEW;
      j.segments = validatedSegments;
      j.validation = validation;
      j.detectedLanguage = trackLang.detectedLanguage;
      j.languageConfidence = trackLang.languageConfidence;
      j.languageUncertain = trackLang.languageUncertain;
      j.detectedLanguages = trackLang.detectedLanguages;
      j.completedAt = Date.now();
      j.logs.push(
        makeLog(
          'AWAITING_REVIEW',
          'success',
          `پردازش تکمیل شد: ${validatedSegments.length} خط | زبان: ${trackLang.detectedLanguage.toUpperCase()} (${Math.round(trackLang.languageConfidence * 100)}٪) | ${validation.acousticVerifiedCount} تایید صوتی، ${validation.conflictingCount || 0} اختلاف، ${validation.uncertainCount} نامطمئن، ${validation.invalidCount} خطا.`,
        ),
      );
      if (doc.activeJobId === jobId) doc.activeJobId = null;
    }, 'completed');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isSuperseded = activeAbortControllers.get(jobId) !== controller;
    const isAbortErr =
      controller.signal.aborted ||
      (err instanceof Error && (err.name === 'AbortError' || /The operation was aborted|ABORT_ERR/i.test(msg)));
    const abortReason = controller.signal.reason;

    if (isSuperseded) {
      return;
    }

    if (msg === 'LEASE_LOST' || abortReason === 'LEASE_LOST' || leaseLost) {
      await mutateJobsDoc(deps.store, (doc) => {
        const j = doc.jobs.find((x) => x.jobId === jobId);
        if (j && isActiveJobState(j.state)) {
          j.paused = true;
          j.recoverableError = 'قفل اجرایی پردازش به دلیل تأخیر یا تصاحب منقضی شد؛ کار متوقف شد.';
          j.logs.push(makeLog(j.state, 'warn', j.recoverableError));
        }
        if (doc.activeJobId === jobId) doc.activeJobId = null;
      }).catch(() => {});
      return;
    }

    if (msg === 'PAUSED' || abortReason === 'PAUSED') {
      return;
    }

    if (msg === 'CANCELLED' || abortReason === 'CANCELLED') {
      await mutateJobsDoc(deps.store, (doc) => {
        const j = doc.jobs.find((x) => x.jobId === jobId);
        if (j && j.state !== 'CANCELLED' && j.cancelRequested) {
          j.state = 'CANCELLED';
          j.stageLabel = STAGE_LABELS.CANCELLED;
          j.completedAt = Date.now();
          j.updatedAt = Date.now();
        }
        if (j && j.cancelRequested && doc.activeJobId === jobId) doc.activeJobId = null;
      }).catch(() => {});
      return;
    }

    if (isAbortErr) {
      return;
    }

    const failedJob = await mutateJobsDoc(deps.store, (doc) => {
      const j = doc.jobs.find((x) => x.jobId === jobId);
      if (!j || j.state === 'CANCELLED') return null;
      j.state = 'FAILED';
      j.stageLabel = STAGE_LABELS.FAILED;
      j.errorMessage = msg;
      j.completedAt = Date.now();
      j.updatedAt = Date.now();
      j.logs.push(makeLog('FAILED', 'error', `خطا در پردازش: ${msg}`));
      if (doc.activeJobId === jobId) doc.activeJobId = null;
      return j;
    }).catch(() => null);
    if (failedJob) emitJobEvent('failed', jobId, failedJob);
  } finally {
    clearInterval(heartbeatTimer);
    if (activeAbortControllers.get(jobId) === controller) {
      activeAbortControllers.delete(jobId);
      inFlightJobIds.delete(jobId);
    }
    if (ownsLease) {
      await atomicReleaseLease(deps.store, ACTIVE_JOB_LEASE_KEY, leaseOwnerId).catch(() => {});
    }
    if (workspace) {
      await workspace.cleanup().catch(() => {});
    }
  }
}

function buildTargetedRefinementWindows(
  uncertainSegments: StudioLyricSegment[],
  durationMs: number,
): Array<{ idx: number; startMs: number; endMs: number; items: StudioLyricSegment[] }> {
  const sorted = [...uncertainSegments].sort((a, b) => a.startMs - b.startMs);
  const windows: Array<{ idx: number; startMs: number; endMs: number; items: StudioLyricSegment[] }> = [];

  for (const seg of sorted) {
    const padStart = Math.max(0, seg.startMs - 3000);
    const padEnd = Math.min(durationMs, seg.endMs + 3000);
    const last = windows[windows.length - 1];
    if (last && padStart <= last.endMs + 4000 && last.endMs - last.startMs < 35_000) {
      last.endMs = Math.min(durationMs, Math.max(last.endMs, padEnd));
      last.items.push(seg);
    } else {
      windows.push({
        idx: windows.length,
        startMs: padStart,
        endMs: Math.max(padStart + 4000, padEnd),
        items: [seg],
      });
    }
  }
  return windows;
}

/**
 * Saves operator edits cleanly in isolated Track RAG memory, records diff history,
 * marks modified segments as `manually_corrected`, and re-runs structural validation.
 */
export async function saveTrackDraftEdits(
  store: MontiboxDataStore,
  input: {
    trackKey: string;
    segments: StudioLyricSegment[];
    actor: string;
    musicIndex?: StudioCatalogTrack[];
    note?: string;
    createSnapshot?: boolean;
  },
): Promise<{
  rag: TrackRagMemory;
  validation: ValidationSummary;
}> {
  const canon = catalogPathFromLyricsClientInput(input.trackKey);
  const track = input.musicIndex ? findTrackInCatalog(input.musicIndex, canon) : null;

  let prevSegmentsForLearning: StudioLyricSegment[] = [];
  const { rag, validation } = await mutateTrackRagMemory(store, canon, (current) => {
    const base =
      current ||
      createEmptyTrackRagMemory({
        trackKey: canon,
        trackId: track?.trackId,
        title: String(track?.title || track?.name || path.basename(canon)),
        artist: String(track?.artist || 'نامشخص'),
        album: track?.album,
        durationMs: Math.round((Number(track?.duration) || 0) * 1000),
      });

    const prevSegments = base.draftSegments || [];
    prevSegmentsForLearning = prevSegments;
    const prevMap = new Map(prevSegments.map((s) => [s.id, s]));

    const knownDurationMs = Math.max(
      base.durationMs || 0,
      base.audioInfo?.durationMs || 0,
      Math.round((Number(track?.duration) || 0) * 1000),
    );

    const hasAnyRealLine = input.segments.some(
      (s) => s.status === 'instrumental' || String(s.text || '').trim().length > 0,
    );
    const filteredIncoming = hasAnyRealLine
      ? input.segments.filter((s) => s.status === 'instrumental' || String(s.text || '').trim().length > 0)
      : input.segments;

    const seenIds = new Set<string>();
    const normalizedIncoming: StudioLyricSegment[] = filteredIncoming.map((seg, idx) => {
      let safeId = String(seg.id || '').trim() || `seg_manual_${Date.now().toString(36)}_${idx}`;
      if (seenIds.has(safeId)) {
        safeId = `${safeId}_${idx}`;
      }
      seenIds.add(safeId);

      const old = prevMap.get(seg.id);
      const rawText = String(seg.text || '').trim();
      const segHint =
        base.languageLocked && base.selectedLanguage && base.selectedLanguage !== 'auto'
          ? base.selectedLanguage
          : seg.language;
      const det = seg.status === 'instrumental' ? null : identifySegmentLanguage(rawText, segHint);
      // Preserve Arabic ي/ك, Turkish ı/İ/ğ/ş/ç/ö/ü, Azerbaijani ə/Ə/x/q — normalize Persian ی/ک and ZWNJ only for Persian lines!
      const orthoLang =
        base.languageLocked &&
        base.selectedLanguage === 'fa' &&
        det &&
        det.language !== 'ar' &&
        det.language !== 'tr' &&
        det.language !== 'az' &&
        !det.isCodeSwitched
          ? 'fa'
          : det?.language || seg.language;
      const cleanText =
        seg.status === 'instrumental'
          ? rawText || '[موسیقی / بی‌کلام]'
          : preserveOrthographyForLanguage(rawText, orthoLang);
      const rawStart = Number(seg.startMs);
      const rawEnd = Number(seg.endMs);
      let startMs = Number.isFinite(rawStart) ? Math.max(0, Math.round(rawStart)) : 0;
      let endMs = Number.isFinite(rawEnd) ? Math.max(startMs + 150, Math.round(rawEnd)) : startMs + 500;
      // Safely clamp ANY overshoot beyond known audio duration (VBR header mismatch / AI drift)
      if (knownDurationMs > 1000 && endMs > knownDurationMs) {
        endMs = knownDurationMs;
        if (startMs >= endMs - 100) {
          startMs = Math.max(0, endMs - 150);
        }
      }

      const modified =
        !old ||
        old.text.trim() !== cleanText ||
        Math.abs(old.startMs - startMs) >= 40 ||
        Math.abs(old.endMs - endMs) >= 40 ||
        seg.status === 'manually_corrected';

      return {
        ...seg,
        id: safeId,
        text: cleanText,
        startMs,
        endMs,
        confidence: modified ? 1 : seg.confidence,
        status: seg.status === 'instrumental' ? 'instrumental' : modified ? 'manually_corrected' : seg.status,
        origin: modified ? 'manually_corrected' : seg.origin,
        alignmentSource: modified ? 'manual' : seg.alignmentSource,
        estimated: modified ? false : seg.estimated,
        unintelligible: modified ? false : seg.unintelligible,
        uncertainReason: modified ? undefined : seg.uncertainReason,
        ...(det && seg.status !== 'instrumental'
          ? { language: seg.language && seg.language !== 'unknown' && det.uncertain ? seg.language : det.language }
          : {}),
      };
    });

    normalizedIncoming.sort((a, b) => (a.startMs !== b.startMs ? a.startMs - b.startMs : a.endMs - b.endMs));

    const durationMs = Math.max(
      knownDurationMs,
      normalizedIncoming.length > 0 ? Math.max(...normalizedIncoming.map((s) => s.endMs)) : 0,
    );

    const { segments: validated, summary } = validateLyricsSegments(normalizedIncoming, {
      durationMs,
      acousticSummary: base.acousticSummary,
      expectedLanguage: base.selectedLanguage,
      languageLocked: base.languageLocked,
      allowOperatorLanguageOverride: true,
    });
    const trackLang = identifyTrackLanguage(validated, base.selectedLanguage, base.languageLocked);

    let nextRag = recordManualCorrectionsDiff(base, prevSegments, validated, input.actor);
    const segmentsChanged =
      prevSegments.length !== validated.length ||
      validated.some((seg, i) => {
        const old = prevSegments[i];
        return (
          !old ||
          old.text.trim() !== seg.text.trim() ||
          Math.abs(old.startMs - seg.startMs) >= 40 ||
          Math.abs(old.endMs - seg.endMs) >= 40
        );
      });
    const nextDraftStatus: TrackRagMemory['draftStatus'] =
      base.draftStatus === 'none' || base.draftStatus === 'rejected'
        ? 'awaiting_review'
        : base.draftStatus === 'published' && segmentsChanged
          ? 'awaiting_review'
          : base.draftStatus === 'approved' && (!summary.canPublish || segmentsChanged)
            ? 'awaiting_review'
            : base.draftStatus;
    nextRag = {
      ...nextRag,
      durationMs,
      draftSegments: validated,
      detectedLanguage: trackLang.detectedLanguage,
      languageConfidence: trackLang.languageConfidence,
      languageUncertain: trackLang.languageUncertain,
      detectedLanguages: trackLang.detectedLanguages,
      codeSwitchSegmentsCount: trackLang.codeSwitchSegmentsCount,
      draftStatus: nextDraftStatus,
    };

    if (input.createSnapshot) {
      const syncLines = validated
        .filter((s) => s.status !== 'instrumental')
        .map((s) => ({
          time: Number((s.startMs / 1000).toFixed(2)),
          endTime: Number((s.endMs / 1000).toFixed(2)),
          text: s.text,
        }));
      nextRag = appendRagVersionSnapshot(nextRag, {
        versionId: `ver_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        createdAt: Date.now(),
        createdBy: input.actor,
        action: 'manual_edit',
        source: 'manual',
        kind: 'synced',
        text: plainTextFromSynced(syncLines),
        rawLrc: synthesizeRawLrc(syncLines),
        syncedLines: syncLines,
        segments: validated,
        note: input.note || 'ویرایش دستی در استودیو',
      });
    }

    return {
      memory: nextRag,
      result: { rag: nextRag, validation: summary },
      write: true,
    };
  });

  // Sync latest segments into the most recent job record for this track (non-fatal if jobs doc contends)
  try {
    await mutateJobsDoc(store, (doc) => {
      const job = doc.jobs.find((j) => catalogPathFromLyricsClientInput(j.trackKey) === canon);
      if (job && !isActiveJobState(job.state)) {
        job.segments = rag.draftSegments;
        job.validation = validation;
        job.updatedAt = Date.now();
      }
    });
  } catch (err) {
    console.warn(`[ai-lyrics-studio] Non-fatal jobs sync warning on save for "${canon}":`, err);
  }

  // Learn concise word/short-phrase substitutions (never full lines) for future tracks of the same language
  if (prevSegmentsForLearning.length > 0) {
    try {
      await recordAdaptiveCorrectionsFromDiff(
        store,
        canon,
        prevSegmentsForLearning,
        rag.draftSegments,
        input.actor,
      );
    } catch (learnErr) {
      console.warn(`[ai-lyrics-studio] Non-fatal adaptive learning warning for "${canon}":`, learnErr);
    }
  }

  return { rag, validation };
}

/**
 * Re-runs independent acoustic waveform analysis + alignment WITHOUT calling Gemini API,
 * snapping un-locked segments cleanly to real audio onset/offset edges.
 */
export async function realignTrackAcoustically(
  deps: StudioPublishDeps,
  trackKey: string,
  actor: string,
): Promise<{
  rag: TrackRagMemory;
  validation: ValidationSummary;
  acousticSummary: AcousticAnalysisSummary;
}> {
  const canon = catalogPathFromLyricsClientInput(trackKey);
  const rag = await loadTrackRagMemory(deps.store, canon);
  if (!rag || !rag.draftSegments.length) {
    throw new Error('پیش‌نویس متنی برای هم‌ترازی صوتی این نوا یافت نشد.');
  }

  const prepAudio = deps.adapters?.prepareAudioWorkspace || prepareAudioWorkspace;
  const analyzePcm = deps.adapters?.analyzePcmWaveform || analyzePcmWaveform;

  const ws = await prepAudio(deps.storageDir, canon, `realign_${Date.now()}`);
  try {
    const { summary, profile } = await analyzePcm(ws.pcmPath, ws.audioInfo.durationMs);
    const aligned = alignSegmentsWithWaveform(rag.draftSegments, summary, profile, {
      preserveManualCorrections: true,
    });
    const { segments: validated, summary: validation } = validateLyricsSegments(aligned, {
      durationMs: summary.durationMs,
      acousticSummary: summary,
      expectedLanguage: rag.selectedLanguage,
      languageLocked: rag.languageLocked,
    });

    const nextRag = await mutateTrackRagMemory(deps.store, canon, (current) => {
      const base = current || rag;
      const mergedSegs = alignSegmentsWithWaveform(base.draftSegments, summary, profile, {
        preserveManualCorrections: true,
      });
      const reval = validateLyricsSegments(mergedSegs, {
        durationMs: summary.durationMs,
        acousticSummary: summary,
        expectedLanguage: base.selectedLanguage,
        languageLocked: base.languageLocked,
      });
      const updated: TrackRagMemory = {
        ...base,
        durationMs: summary.durationMs,
        audioInfo: ws.audioInfo,
        acousticSummary: summary,
        draftSegments: reval.segments,
      };
      return { memory: updated, result: updated, write: true };
    });

    await mutateJobsDoc(deps.store, (doc) => {
      const job = doc.jobs.find((j) => catalogPathFromLyricsClientInput(j.trackKey) === canon);
      if (job && !isActiveJobState(job.state)) {
        job.acousticSummary = summary;
        job.segments = nextRag.draftSegments;
        job.validation = validation;
        job.logs.push(makeLog(job.state, 'info', `هم‌ترازی مجدد آکوستیک بدون فراخوانی Gemini توسط ${actor}.`));
        job.updatedAt = Date.now();
      }
    });

    return { rag: nextRag, validation, acousticSummary: summary };
  } finally {
    await ws.cleanup().catch(() => {});
  }
}

/**
 * Operator explicitly approves the reviewed draft (step before publishing to production).
 */
export async function approveTrackLyricsDraft(
  store: MontiboxDataStore,
  trackKey: string,
  actor: string,
  note?: string,
  opts?: { musicIndex?: StudioCatalogTrack[] },
): Promise<{ rag: TrackRagMemory; validation: ValidationSummary }> {
  const canon = catalogPathFromLyricsClientInput(trackKey);
  const track = opts?.musicIndex ? findTrackInCatalog(opts.musicIndex, canon) : null;

  const { rag: nextRag, validation } = await mutateTrackRagMemory(store, canon, (current) => {
    if (!current || !current.draftSegments.length) {
      throw new Error('پیش‌نویس قابل تأییدی برای این نوا وجود ندارد.');
    }

    const hasAnyRealLine = current.draftSegments.some(
      (s) => s.status === 'instrumental' || String(s.text || '').trim().length > 0,
    );
    const cleanedSource = hasAnyRealLine
      ? current.draftSegments.filter((s) => s.status === 'instrumental' || String(s.text || '').trim().length > 0)
      : current.draftSegments;

    const knownDurationMs = Math.max(
      current.durationMs || 0,
      current.audioInfo?.durationMs || 0,
      Math.round((Number(track?.duration) || 0) * 1000),
    );

    const sanitizedSegments = cleanedSource
      .map((s) => {
        const rawStart = Number(s.startMs);
        const rawEnd = Number(s.endMs);
        let startMs = Number.isFinite(rawStart) ? Math.max(0, Math.round(rawStart)) : 0;
        let endMs = Number.isFinite(rawEnd) ? Math.max(startMs + 150, Math.round(rawEnd)) : startMs + 500;
        if (knownDurationMs > 1000 && endMs > knownDurationMs) {
          endMs = knownDurationMs;
          if (startMs >= endMs - 100) startMs = Math.max(0, endMs - 150);
        }
        return { ...s, startMs, endMs };
      })
      .sort((a, b) => (a.startMs !== b.startMs ? a.startMs - b.startMs : a.endMs - b.endMs));

    const effectiveDurationMs = Math.max(
      knownDurationMs,
      sanitizedSegments.length > 0 ? Math.max(...sanitizedSegments.map((s) => s.endMs)) : 0,
    );

    const { segments: validated, summary } = validateLyricsSegments(sanitizedSegments, {
      durationMs: effectiveDurationMs,
      acousticSummary: current.acousticSummary,
      expectedLanguage: current.selectedLanguage,
      languageLocked: current.languageLocked,
      allowOperatorLanguageOverride: true,
    });

    if (!summary.canPublish) {
      const blockingDetails = summary.issues
        .filter((i) => i.severity === 'error')
        .slice(0, 3)
        .map((i) => i.message)
        .join(' | ');
      throw new Error(
        `پیش‌نویس دارای ${summary.invalidCount} خطای ساختاری است و قابل تأیید نیست${blockingDetails ? `: ${blockingDetails}` : '.'}`,
      );
    }

    const approvedSegments: StudioLyricSegment[] = validated.map((s) => ({
      ...s,
      status: s.status === 'instrumental' ? 'instrumental' : 'approved',
      origin: 'approved',
      estimated: false,
    }));

    const syncLines = approvedSegments
      .filter((s) => s.status !== 'instrumental')
      .map((s) => ({
        time: Number((s.startMs / 1000).toFixed(2)),
        endTime: Number((s.endMs / 1000).toFixed(2)),
        text: s.text,
      }));

    const snap: LyricsVersionSnapshot = {
      versionId: `ver_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      createdAt: Date.now(),
      createdBy: actor,
      action: 'approved',
      source: 'gemini_ai',
      kind: 'synced',
      text: plainTextFromSynced(syncLines),
      rawLrc: synthesizeRawLrc(syncLines),
      syncedLines: syncLines,
      segments: approvedSegments,
      jobId: current.lastJobId,
      note: note || 'تأیید نهایی پیش‌نویس توسط مدیر',
    };

    const next = appendRagVersionSnapshot(
      {
        ...current,
        durationMs: effectiveDurationMs,
        draftSegments: approvedSegments,
        draftStatus: 'approved',
      },
      snap,
    );

    return {
      memory: next,
      result: { rag: next, validation: summary },
      write: true,
    };
  });

  try {
    await mutateJobsDoc(store, (doc) => {
      const job = doc.jobs.find((j) => catalogPathFromLyricsClientInput(j.trackKey) === canon);
      if (job && !isActiveJobState(job.state)) {
        job.state = 'APPROVED';
        job.stageLabel = STAGE_LABELS.APPROVED;
        job.segments = nextRag.draftSegments;
        job.validation = validation;
        job.logs.push(makeLog('APPROVED', 'success', `پیش‌نویس توسط ${actor} تأیید شد.`));
        job.updatedAt = Date.now();
      }
    });
  } catch (err) {
    console.warn(`[ai-lyrics-studio] Non-fatal jobs sync warning on approve for "${canon}":`, err);
  }

  return { rag: nextRag, validation };
}

export async function rejectTrackLyricsDraft(
  store: MontiboxDataStore,
  trackKey: string,
  actor: string,
  reason?: string,
): Promise<TrackRagMemory> {
  const canon = catalogPathFromLyricsClientInput(trackKey);
  const nextRag = await mutateTrackRagMemory(store, canon, (current) => {
    if (!current) {
      throw new Error('رکورد پیش‌نویس یافت نشد.');
    }
    const next: TrackRagMemory = {
      ...current,
      draftStatus: 'rejected',
    };
    return { memory: next, result: next, write: true };
  });
  await mutateJobsDoc(store, (doc) => {
    const job = doc.jobs.find((j) => catalogPathFromLyricsClientInput(j.trackKey) === canon);
    if (job && !isActiveJobState(job.state)) {
      job.logs.push(makeLog(job.state, 'warn', `پیش‌نویس توسط ${actor} رد شد${reason ? `: ${reason}` : ''}.`));
      job.updatedAt = Date.now();
    }
  });
  return nextRag;
}

/**
 * Safely publishes an APPROVED draft into Khime's canonical `'lyrics'` collection:
 * - Acquires a per-track distributed lease so same-track races (publish/rollback) serialize cleanly,
 *   while independent tracks publish concurrently via atomic `mutateLyricsDoc` without lost updates.
 * - Never overwrites live lyrics unless explicitly approved & validated.
 * - Backs up any existing live lyrics into version history atomically.
 * - Verifies persistence via explicit readback before reporting success.
 */
export async function publishApprovedLyrics(
  deps: StudioPublishDeps,
  trackKey: string,
  actor: string,
): Promise<{
  rag: TrackRagMemory;
  publishedEntry: LyricsEntry;
  backupCreated: boolean;
}> {
  const canon = catalogPathFromLyricsClientInput(trackKey);
  const track = findTrackInCatalog(deps.getMusicIndex(), canon);
  if (!track) {
    throw new Error('نوا در کاتالوگ پیدا نشد؛ انتشار متوقف شد.');
  }

  return withTrackPublishLock(
    deps.store,
    canon,
    async () => {
      const rag = await loadTrackRagMemory(deps.store, canon);
      if (!rag) {
        throw new Error('پیش‌نویس تاییدشده‌ای برای این نوا یافت نشد.');
      }
      if (rag.draftStatus !== 'approved') {
        throw new Error('پیش از انتشار در کاتالوگ، پیش‌نویس باید ابتدا تأیید (Approve) شود.');
      }

      const knownDurationMs = Math.max(
        rag.durationMs || 0,
        rag.audioInfo?.durationMs || 0,
        Math.round((Number(track.duration) || 0) * 1000),
      );
      const nonEmptyDraft = rag.draftSegments.filter(
        (s) => s.status === 'instrumental' || String(s.text || '').trim().length > 0,
      );
      const sanitizedDraft = (nonEmptyDraft.length > 0 ? nonEmptyDraft : rag.draftSegments)
        .map((s) => {
          const rawStart = Number(s.startMs);
          const rawEnd = Number(s.endMs);
          let startMs = Number.isFinite(rawStart) ? Math.max(0, Math.round(rawStart)) : 0;
          let endMs = Number.isFinite(rawEnd) ? Math.max(startMs + 150, Math.round(rawEnd)) : startMs + 500;
          if (knownDurationMs > 1000 && endMs > knownDurationMs) {
            endMs = knownDurationMs;
            if (startMs >= endMs - 100) startMs = Math.max(0, endMs - 150);
          }
          return { ...s, startMs, endMs };
        })
        .sort((a, b) => (a.startMs !== b.startMs ? a.startMs - b.startMs : a.endMs - b.endMs));
      const effectiveDurationMs = Math.max(
        knownDurationMs,
        sanitizedDraft.length > 0 ? Math.max(...sanitizedDraft.map((s) => s.endMs)) : 0,
      );
      const { segments: validated, summary: validation } = validateLyricsSegments(sanitizedDraft, {
        durationMs: effectiveDurationMs,
        acousticSummary: rag.acousticSummary,
        expectedLanguage: rag.selectedLanguage,
        languageLocked: rag.languageLocked,
        allowOperatorLanguageOverride: true,
      });
      if (!validation.canPublish) {
        const blockingDetails = validation.issues
          .filter((i) => i.severity === 'error')
          .slice(0, 3)
          .map((i) => i.message)
          .join(' | ');
        throw new Error(
          `پیش‌نویس معیارهای اعتبارسنجی انتشار را پاس نکرد${blockingDetails ? `: ${blockingDetails}` : '.'}`,
        );
      }

      const syncedLines = validated
        .filter((s) => s.status !== 'instrumental' && s.text.trim().length > 0)
        .map((s) => ({
          time: Number((s.startMs / 1000).toFixed(2)),
          endTime: Number((s.endMs / 1000).toFixed(2)),
          text: s.text.trim(),
        }));

      if (syncedLines.length === 0) {
        throw new Error('هیچ خط متنی معتبری برای انتشار وجود ندارد.');
      }

      const rawLrc = synthesizeRawLrc(syncedLines);
      const plainText = plainTextFromSynced(syncedLines);
      const publishNow = Date.now();

      // Atomically read latest 'lyrics' doc, back up previous entry if present, write canon entry,
      // and explicitly verify readback via `mutateLyricsDoc`
      const { publishedEntry, backupSnap } = await mutateLyricsDoc<{
        publishedEntry: LyricsEntry;
        backupSnap: LyricsVersionSnapshot | null;
      }>(deps.store, (doc) => {
        const existingFound = findLyricsEntry(
          doc as unknown as { entries: Record<string, Record<string, unknown>> },
          canon,
        );
        let backup: LyricsVersionSnapshot | null = null;

        if (existingFound.entry && existingFound.storageKey) {
          const prev = existingFound.entry as unknown as LyricsEntry;
          backup = {
            versionId: `bak_${publishNow.toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
            createdAt: publishNow,
            createdBy: actor,
            action: 'pre_publish_backup',
            source: String(prev.source || 'manual'),
            kind: prev.kind === 'synced' ? 'synced' : 'plain',
            text: String(prev.text || ''),
            rawLrc: prev.rawLrc ?? null,
            syncedLines: Array.isArray(prev.syncedLines) ? prev.syncedLines : undefined,
            note: 'نسخه پشتیبان خودکار پیش از انتشار خروجی استودیو AI',
          };
          if (existingFound.storageKey !== canon) {
            delete doc.entries[existingFound.storageKey];
          }
        }

        const prevHistory = existingFound.entry
          ? (((existingFound.entry as unknown as LyricsEntry).history || []).slice(-9))
          : [];

        const entryTs = Math.max(
          publishNow,
          existingFound.entry ? Number((existingFound.entry as unknown as LyricsEntry).updatedAt || 0) + 1 : publishNow,
        );

        const nextEntry: LyricsEntry = {
          text: plainText,
          kind: 'synced',
          source: 'gemini_ai',
          syncedLines,
          rawLrc,
          updatedBy: actor,
          updatedAt: entryTs,
          history: [...prevHistory, { username: actor, at: entryTs }],
        };

        doc.entries[canon] = nextEntry;
        return {
          doc,
          result: { publishedEntry: nextEntry, backupSnap: backup },
          changed: true,
          verify: [{ key: canon, expectedUpdatedAt: nextEntry.updatedAt }],
        };
      });

      deps.onLyricsMetaChanged?.(canon, true, 'synced');
      invalidateSsrMetaCache();
      deps.invalidateSitemapCache?.();
      if (deps.generateLyricsPage) {
        void deps.generateLyricsPage(canon).catch(() => {});
      }
      // Non-blocking background refresh of Focus Lyric SEO entries (auto-falls back to deterministic if Gemini unavailable)
      void (async () => {
        try {
          const out = await generateFocusLyricsWithFallback({
            store: deps.store,
            track: {
              ...(track as unknown as Record<string, unknown>),
              path: String(track.path || canon),
            },
            lyricsText: plainText,
            syncedLines,
            mode: 'auto',
          });
          const curDoc = await loadFocusLyricSeoDoc(deps.store);
          const key = out.group.trackKey || canon;
          await saveFocusLyricSeoDoc(deps.store, {
            version: 1,
            updatedAt: Date.now(),
            groups: {
              ...curDoc.groups,
              [key]: mergePreservingLockedEntries(curDoc.groups[key], out.group),
            },
          });
          invalidateSsrMetaCache();
          deps.invalidateSitemapCache?.();
        } catch {
          // Non-fatal: deterministic fallback protects production SEO
        }
      })();

      const pubSnap: LyricsVersionSnapshot = {
        versionId: `pub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        createdAt: Date.now(),
        createdBy: actor,
        action: 'published',
        source: 'gemini_ai',
        kind: 'synced',
        text: plainText,
        rawLrc,
        syncedLines,
        segments: validated,
        jobId: rag.lastJobId,
        note: 'انتشار نهایی در کاتالوگ عمومی خیمه',
      };

      const nextRag = await mutateTrackRagMemory(deps.store, canon, (current) => {
        let base = current || rag;
        if (backupSnap) {
          base = appendRagVersionSnapshot(base, backupSnap);
        }
        const updated = appendRagVersionSnapshot({ ...base, draftStatus: 'published' }, pubSnap);
        return { memory: updated, result: updated, write: true };
      });

      try {
        await mutateJobsDoc(deps.store, (jDoc) => {
          const job = jDoc.jobs.find((j) => catalogPathFromLyricsClientInput(j.trackKey) === canon);
          if (job && !isActiveJobState(job.state)) {
            job.state = 'PUBLISHED';
            job.stageLabel = STAGE_LABELS.PUBLISHED;
            job.logs.push(makeLog('PUBLISHED', 'success', `متن همگام‌سازی‌شده با موفقیت توسط ${actor} منتشر شد (${syncedLines.length} خط).`));
            job.updatedAt = Date.now();
          }
        });
      } catch (err) {
        console.warn(`[ai-lyrics-studio] Non-fatal jobs sync warning on publish for "${canon}":`, err);
      }

      return { rag: nextRag, publishedEntry, backupCreated: Boolean(backupSnap) };
    },
    { leaseTtlMs: deps.adapters?.leaseTtlMs },
  );
}

/**
 * Rolls back live lyrics for a track to a specific saved LyricsVersionSnapshot atomically.
 */
export async function rollbackTrackLyricsVersion(
  deps: StudioPublishDeps,
  trackKey: string,
  versionId: string,
  actor: string,
): Promise<{ rag: TrackRagMemory; restoredEntry: LyricsEntry }> {
  const canon = catalogPathFromLyricsClientInput(trackKey);

  return withTrackPublishLock(
    deps.store,
    canon,
    async () => {
      const rag = await loadTrackRagMemory(deps.store, canon);
      if (!rag) {
        throw new Error('تاریخچه نسخه‌ای برای این نوا پیدا نشد.');
      }
      const target = (rag.versions || []).find((v) => v.versionId === versionId);
      if (!target) {
        throw new Error('نسخه درخواستی برای بازگردانی یافت نشد.');
      }

      const restoredSource: LyricsEntry['source'] =
        target.source === 'lrclib' ||
        target.source === 'lyrics.ovh' ||
        target.source === 'import' ||
        target.source === 'gemini_ai' ||
        target.source === 'manager'
          ? target.source
          : 'manual';

      const rbNow = Date.now();
      const { restoredEntry, backupSnap } = await mutateLyricsDoc<{
        restoredEntry: LyricsEntry;
        backupSnap: LyricsVersionSnapshot | null;
      }>(deps.store, (doc) => {
        const existing = findLyricsEntry(
          doc as unknown as { entries: Record<string, Record<string, unknown>> },
          canon,
        );
        let backup: LyricsVersionSnapshot | null = null;
        if (existing.entry) {
          const prev = existing.entry as unknown as LyricsEntry;
          backup = {
            versionId: `bak_${rbNow.toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
            createdAt: rbNow,
            createdBy: actor,
            action: 'pre_publish_backup',
            source: String(prev.source || 'manual'),
            kind: prev.kind === 'synced' ? 'synced' : 'plain',
            text: String(prev.text || ''),
            rawLrc: prev.rawLrc ?? null,
            syncedLines: Array.isArray(prev.syncedLines) ? prev.syncedLines : undefined,
            note: `پشتیبان پیش از بازگردانی به نسخه ${target.versionId}`,
          };
          if (existing.storageKey && existing.storageKey !== canon) {
            delete doc.entries[existing.storageKey];
          }
        }

        const prevHist = existing.entry
          ? (((existing.entry as unknown as LyricsEntry).history || []).slice(-9))
          : [];
        const entryTs = Math.max(
          rbNow,
          existing.entry ? Number((existing.entry as unknown as LyricsEntry).updatedAt || 0) + 1 : rbNow,
        );

        const nextEntry: LyricsEntry = {
          text: target.text,
          kind: target.kind,
          source: restoredSource,
          ...(target.kind === 'synced' && Array.isArray(target.syncedLines) ? { syncedLines: target.syncedLines } : {}),
          rawLrc: target.rawLrc ?? null,
          updatedBy: actor,
          updatedAt: entryTs,
          history: [...prevHist, { username: actor, at: entryTs }],
        };

        doc.entries[canon] = nextEntry;
        return {
          doc,
          result: { restoredEntry: nextEntry, backupSnap: backup },
          changed: true,
          verify: [{ key: canon, expectedUpdatedAt: nextEntry.updatedAt }],
        };
      });

      deps.onLyricsMetaChanged?.(canon, Boolean(target.text), target.kind);
      deps.invalidateSitemapCache?.();
      if (deps.generateLyricsPage) {
        void deps.generateLyricsPage(canon).catch(() => {});
      }

      const nextRag = await mutateTrackRagMemory(deps.store, canon, (current) => {
        let base = current || rag;
        if (backupSnap) {
          base = appendRagVersionSnapshot(base, backupSnap);
        }
        const updated = appendRagVersionSnapshot(
          {
            ...base,
            ...(Array.isArray(target.segments) ? { draftSegments: target.segments } : {}),
            draftStatus: 'published',
          },
          {
            ...target,
            versionId: `rb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
            createdAt: Date.now(),
            createdBy: actor,
            action: 'rollback',
            note: `بازگردانی از نسخه ${target.versionId}`,
          },
        );
        return { memory: updated, result: updated, write: true };
      });

      return { rag: nextRag, restoredEntry };
    },
    { leaseTtlMs: deps.adapters?.leaseTtlMs },
  );
}

/**
 * Persists operator language preference/lock for a track inside isolated RAG memory
 * and immediately re-runs validation so anti-translation/orthography warnings update live.
 */
export async function setTrackLanguagePreference(
  store: MontiboxDataStore,
  trackKey: string,
  language: TrackLanguageSelection,
  locked: boolean,
  actor: string,
  musicIndex?: StudioCatalogTrack[],
): Promise<{
  rag: TrackRagMemory;
  validation: ValidationSummary | null;
}> {
  const canon = catalogPathFromLyricsClientInput(trackKey);
  const track = musicIndex ? findTrackInCatalog(musicIndex, canon) : null;
  const effectiveLock = Boolean(locked && language !== 'auto');

  const out = await mutateTrackRagMemory(store, canon, (current) => {
    const base =
      current ||
      createEmptyTrackRagMemory({
        trackKey: canon,
        trackId: track?.trackId,
        title: String(track?.title || track?.name || path.basename(canon)),
        artist: String(track?.artist || 'نامشخص'),
        album: track?.album,
        durationMs: Math.round((Number(track?.duration) || 0) * 1000),
      });

    let nextSegments = base.draftSegments || [];
    let validation: ValidationSummary | null = null;

    if (nextSegments.length > 0) {
      const reval = validateLyricsSegments(nextSegments, {
        durationMs: base.durationMs || base.audioInfo?.durationMs || 0,
        acousticSummary: base.acousticSummary,
        expectedLanguage: language,
        languageLocked: effectiveLock,
      });
      nextSegments = reval.segments;
      validation = reval.summary;
    }

    const trackLang = nextSegments.length > 0
      ? identifyTrackLanguage(nextSegments, language, effectiveLock)
      : null;

    const nextRag: TrackRagMemory = {
      ...base,
      selectedLanguage: language,
      languageLocked: effectiveLock,
      draftSegments: nextSegments,
      ...(trackLang
        ? {
            detectedLanguage: trackLang.detectedLanguage,
            languageConfidence: trackLang.languageConfidence,
            languageUncertain: trackLang.languageUncertain,
            detectedLanguages: trackLang.detectedLanguages,
            codeSwitchSegmentsCount: trackLang.codeSwitchSegmentsCount,
          }
        : {}),
    };

    return {
      memory: nextRag,
      result: { rag: nextRag, validation },
      write: true,
    };
  });

  await mutateJobsDoc(store, (doc) => {
    const job = doc.jobs.find((j) => catalogPathFromLyricsClientInput(j.trackKey) === canon);
    if (job && !isActiveJobState(job.state)) {
      job.requestedLanguage = language;
      job.languageLocked = effectiveLock;
      if (out.validation) {
        job.segments = out.rag.draftSegments;
        job.validation = out.validation;
      }
      if (out.rag.detectedLanguage) {
        job.detectedLanguage = out.rag.detectedLanguage;
        job.languageConfidence = out.rag.languageConfidence;
        job.languageUncertain = out.rag.languageUncertain;
        job.detectedLanguages = out.rag.detectedLanguages;
      }
      job.logs.push(
        makeLog(
          job.state,
          'info',
          `تنظیم زبان توسط ${actor}: ${language}${effectiveLock ? ' (قفل‌شده)' : ' (خودکار/آزاد)'}.`,
        ),
      );
      job.updatedAt = Date.now();
    }
  });

  return out;
}
