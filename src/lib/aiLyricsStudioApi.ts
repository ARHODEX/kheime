import { adminFetch } from './adminFetch';
import type {
  AcousticAnalysisSummary,
  DiscoveryTrackItem,
  JobProcessingMode,
  LyricsJobRecord,
  LyricsVersionSnapshot,
  StudioDashboardStats,
  StudioLyricSegment,
  TrackLanguageSelection,
  TrackRagMemory,
  ValidationSummary,
} from '../shared/aiLyricsTypes';
import type { DiscoveryQuery, DiscoveryResult } from '../../lib/services/aiLyrics/trackDiscovery';
import type { LyricsEntry } from '../../lib/services/lyricsStore';
import type { AdaptiveCorrectionRule } from '../../lib/services/aiLyrics/adaptiveCorrections';

async function parseJsonOrThrow<T>(res: Response, fallbackMsg: string): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { message?: string; error?: string };
  if (!res.ok) {
    throw new Error(data.message || data.error || fallbackMsg);
  }
  return data;
}

export async function fetchStudioDashboard(): Promise<StudioDashboardStats> {
  const res = await adminFetch('/api/admin/lyrics-studio/dashboard');
  const data = await parseJsonOrThrow<{ stats: StudioDashboardStats }>(res, 'خطا در دریافت آمار استودیو');
  return data.stats;
}

export async function fetchDiscoveryTracks(query: DiscoveryQuery): Promise<DiscoveryResult> {
  const params = new URLSearchParams();
  if (query.category) params.set('category', query.category);
  if (query.q) params.set('q', query.q);
  if (query.sort) params.set('sort', query.sort);
  if (query.page) params.set('page', String(query.page));
  if (query.pageSize) params.set('pageSize', String(query.pageSize));
  const res = await adminFetch(`/api/admin/lyrics-studio/discovery?${params.toString()}`);
  return parseJsonOrThrow<DiscoveryResult>(res, 'خطا در دریافت لیست کشف نواها');
}

export interface TrackStudioContextPayload {
  track: {
    trackKey: string;
    trackId?: string;
    mediaAssetId?: string;
    title: string;
    titleEn?: string;
    artist: string;
    album?: string;
    durationSec: number;
    durationMs: number;
    hasCover: boolean;
    streamUrl: string;
  };
  liveLyrics: LyricsEntry | null;
  rag: (Omit<TrackRagMemory, 'cachedRawChunks'> & { cachedRawChunksCount?: number }) | null;
  validation: ValidationSummary | null;
  jobs: LyricsJobRecord[];
  activeJobId: string | null;
}

export async function fetchTrackStudioContext(trackKey: string): Promise<TrackStudioContextPayload> {
  const res = await adminFetch(
    `/api/admin/lyrics-studio/tracks/context?trackKey=${encodeURIComponent(trackKey)}`,
  );
  return parseJsonOrThrow<TrackStudioContextPayload>(res, 'خطا در دریافت پرونده استودیو');
}

export async function fetchStudioJobs(): Promise<{
  activeJobId: string | null;
  jobs: Array<Omit<LyricsJobRecord, 'segments' | 'acousticSummary'> & { segmentsCount: number }>;
}> {
  const res = await adminFetch('/api/admin/lyrics-studio/jobs');
  return parseJsonOrThrow(res, 'خطا در دریافت لیست پردازش‌ها');
}

export async function fetchStudioJob(jobId: string): Promise<LyricsJobRecord> {
  const res = await adminFetch(`/api/admin/lyrics-studio/jobs/${encodeURIComponent(jobId)}`);
  const data = await parseJsonOrThrow<{ job: LyricsJobRecord }>(res, 'خطا در دریافت وضعیت پردازش');
  return data.job;
}

export async function startStudioJob(payload: {
  trackKey: string;
  mode?: JobProcessingMode;
  forceReprocess?: boolean;
  preserveManualCorrections?: boolean;
  requestedLanguage?: TrackLanguageSelection;
  languageLocked?: boolean;
  requestedModel?: string;
  targetRange?: { startMs: number; endMs: number };
  targetSegmentIds?: string[];
}): Promise<LyricsJobRecord> {
  const res = await adminFetch('/api/admin/lyrics-studio/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonOrThrow<{ job: LyricsJobRecord }>(res, 'خطا در شروع پردازش هوشمند');
  return data.job;
}

export async function updateStudioAudioSettings(payload: {
  preferredModel: string;
  thinkingLevel: 'low' | 'medium' | 'high';
}): Promise<{
  settings: {
    preferredModel: string;
    thinkingLevel: 'low' | 'medium' | 'high';
  };
}> {
  const res = await adminFetch('/api/admin/lyrics-studio/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res, 'خطا در ذخیره تنظیمات مدل صوتی استودیو');
}

export async function updateTrackLanguage(
  trackKey: string,
  language: TrackLanguageSelection,
  locked: boolean,
): Promise<{
  selectedLanguage: TrackLanguageSelection;
  languageLocked: boolean;
  detectedLanguage?: TrackRagMemory['detectedLanguage'];
  languageConfidence?: number;
  languageUncertain?: boolean;
  validation: ValidationSummary | null;
  rag?: TrackStudioContextPayload['rag'];
}> {
  const res = await adminFetch('/api/admin/lyrics-studio/tracks/language', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trackKey, language, locked }),
  });
  return parseJsonOrThrow(res, 'خطا در ذخیره تنظیم زبان نوا');
}

export async function pauseStudioJob(jobId: string): Promise<LyricsJobRecord> {
  const res = await adminFetch(`/api/admin/lyrics-studio/jobs/${encodeURIComponent(jobId)}/pause`, {
    method: 'POST',
  });
  const data = await parseJsonOrThrow<{ job: LyricsJobRecord }>(res, 'خطا در توقف پردازش');
  return data.job;
}

export async function resumeStudioJob(jobId: string): Promise<LyricsJobRecord> {
  const res = await adminFetch(`/api/admin/lyrics-studio/jobs/${encodeURIComponent(jobId)}/resume`, {
    method: 'POST',
  });
  const data = await parseJsonOrThrow<{ job: LyricsJobRecord }>(res, 'خطا در ادامه پردازش');
  return data.job;
}

export async function cancelStudioJob(jobId: string): Promise<LyricsJobRecord> {
  const res = await adminFetch(`/api/admin/lyrics-studio/jobs/${encodeURIComponent(jobId)}/cancel`, {
    method: 'POST',
  });
  const data = await parseJsonOrThrow<{ job: LyricsJobRecord }>(res, 'خطا در لغو پردازش');
  return data.job;
}

export async function retryStudioJob(jobId: string): Promise<LyricsJobRecord> {
  const res = await adminFetch(`/api/admin/lyrics-studio/jobs/${encodeURIComponent(jobId)}/retry`, {
    method: 'POST',
  });
  const data = await parseJsonOrThrow<{ job: LyricsJobRecord }>(res, 'خطا در تلاش مجدد پردازش');
  return data.job;
}

export async function saveTrackDraft(payload: {
  trackKey: string;
  segments: StudioLyricSegment[];
  note?: string;
  createSnapshot?: boolean;
}): Promise<{
  draftSegments: StudioLyricSegment[];
  draftStatus: TrackRagMemory['draftStatus'];
  manualCorrectionsCount: number;
  versions: LyricsVersionSnapshot[];
  validation: ValidationSummary;
  rag?: TrackStudioContextPayload['rag'];
}> {
  const res = await adminFetch('/api/admin/lyrics-studio/tracks/draft', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res, 'خطا در ذخیره پیش‌نویس');
}

export async function realignTrackAcoustic(trackKey: string): Promise<{
  draftSegments: StudioLyricSegment[];
  acousticSummary: AcousticAnalysisSummary;
  validation: ValidationSummary;
}> {
  const res = await adminFetch('/api/admin/lyrics-studio/tracks/realign-acoustic', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trackKey }),
  });
  return parseJsonOrThrow(res, 'خطا در هم‌ترازی آکوستیک');
}

export async function approveTrackDraft(trackKey: string, note?: string): Promise<{
  draftStatus: TrackRagMemory['draftStatus'];
  draftSegments: StudioLyricSegment[];
  versions: LyricsVersionSnapshot[];
  validation: ValidationSummary;
  rag?: TrackStudioContextPayload['rag'];
}> {
  const res = await adminFetch('/api/admin/lyrics-studio/tracks/approve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trackKey, note }),
  });
  return parseJsonOrThrow(res, 'خطا در تأیید پیش‌نویس');
}

export async function rejectTrackDraft(
  trackKey: string,
  reason?: string,
): Promise<{ draftStatus: TrackRagMemory['draftStatus']; rag?: TrackStudioContextPayload['rag'] }> {
  const res = await adminFetch('/api/admin/lyrics-studio/tracks/reject', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trackKey, reason }),
  });
  return parseJsonOrThrow(res, 'خطا در رد پیش‌نویس');
}

export async function publishTrackLyrics(trackKey: string): Promise<{
  draftStatus: TrackRagMemory['draftStatus'];
  publishedEntry: LyricsEntry;
  backupCreated: boolean;
  versions: LyricsVersionSnapshot[];
  rag?: TrackStudioContextPayload['rag'];
}> {
  const res = await adminFetch('/api/admin/lyrics-studio/tracks/publish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trackKey }),
  });
  return parseJsonOrThrow(res, 'خطا در انتشار متن در کاتالوگ');
}

export async function rollbackTrackLyrics(trackKey: string, versionId: string): Promise<{
  restoredEntry: LyricsEntry;
  draftSegments: StudioLyricSegment[];
  versions: LyricsVersionSnapshot[];
  rag?: TrackStudioContextPayload['rag'];
}> {
  const res = await adminFetch('/api/admin/lyrics-studio/tracks/rollback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trackKey, versionId }),
  });
  return parseJsonOrThrow(res, 'خطا در بازگردانی نسخه');
}

/**
 * Opens an authenticated SSE connection for live job progress, with resilient automatic polling fallback.
 */
export function subscribeStudioJobStream(
  jobId: string,
  onJobUpdate: (job: LyricsJobRecord, eventType: string) => void,
  onError?: () => void,
): () => void {
  let closed = false;
  let es: EventSource | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;

  const stopPollingFallback = () => {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  const closeAll = () => {
    closed = true;
    es?.close();
    es = null;
    stopPollingFallback();
  };

  const isTerminalState = (state: LyricsJobRecord['state']) =>
    state === 'AWAITING_REVIEW' ||
    state === 'APPROVED' ||
    state === 'PUBLISHED' ||
    state === 'FAILED' ||
    state === 'CANCELLED';

  const startPollingFallback = () => {
    if (pollTimer || closed) return;
    pollTimer = setInterval(async () => {
      if (closed) return;
      try {
        const job = await fetchStudioJob(jobId);
        onJobUpdate(job, 'poll');
        if (isTerminalState(job.state)) {
          closeAll();
        }
      } catch {
        /* ignore transient poll error */
      }
    }, 2200);
  };

  try {
    es = new EventSource(`/api/admin/lyrics-studio/jobs/${encodeURIComponent(jobId)}/stream`, {
      withCredentials: true,
    });
    es.onopen = () => {
      stopPollingFallback();
    };
    const events = ['snapshot', 'job_update', 'stage_change', 'chunk_done', 'completed', 'failed', 'cancelled', 'paused'];
    for (const evt of events) {
      es.addEventListener(evt, (e: MessageEvent) => {
        if (closed) return;
        try {
          const parsed = JSON.parse(e.data) as LyricsJobRecord;
          onJobUpdate(parsed, evt);
          if (evt === 'completed' || evt === 'failed' || evt === 'cancelled') {
            closeAll();
          }
        } catch {
          /* ignore */
        }
      });
    }
    es.onerror = () => {
      if (closed) return;
      onError?.();
      startPollingFallback();
    };
  } catch {
    startPollingFallback();
  }

  return closeAll;
}

export async function fetchAdaptiveRules(lang?: string): Promise<AdaptiveCorrectionRule[]> {
  const qs = lang && lang !== 'all' ? `?lang=${encodeURIComponent(lang)}` : '';
  const res = await adminFetch(`/api/admin/lyrics-studio/adaptive-rules${qs}`);
  const data = await parseJsonOrThrow<{ rules: AdaptiveCorrectionRule[] }>(res, 'خطا در دریافت حافظه یادگیری');
  return data.rules || [];
}

export async function toggleAdaptiveRule(
  ruleId: string,
  enabled?: boolean,
): Promise<AdaptiveCorrectionRule> {
  const res = await adminFetch(`/api/admin/lyrics-studio/adaptive-rules/${encodeURIComponent(ruleId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(typeof enabled === 'boolean' ? { enabled } : {}),
  });
  const data = await parseJsonOrThrow<{ rule: AdaptiveCorrectionRule }>(res, 'خطا در تغییر وضعیت قانون');
  return data.rule;
}

export async function deleteAdaptiveRule(ruleId: string): Promise<void> {
  const res = await adminFetch(`/api/admin/lyrics-studio/adaptive-rules/${encodeURIComponent(ruleId)}`, {
    method: 'DELETE',
  });
  await parseJsonOrThrow(res, 'خطا در حذف قانون');
}

export type { AdaptiveCorrectionRule, DiscoveryTrackItem };
