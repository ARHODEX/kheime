import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Disc3,
  FileAudio,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Wrench,
} from 'lucide-react';
import type {
  DiscoveryCategory,
  LyricsJobRecord,
  LyricsStudioJobState,
  StudioDashboardStats,
  StudioLyricSegment,
  ValidationSummary,
} from '../../../shared/aiLyricsTypes';
import type { DiscoveryResult } from '../../../../lib/services/aiLyrics/trackDiscovery';
import {
  approveTrackDraft,
  cancelStudioJob,
  fetchDiscoveryTracks,
  fetchStudioDashboard,
  fetchStudioJobs,
  fetchTrackStudioContext,
  pauseStudioJob,
  publishTrackLyrics,
  realignTrackAcoustic,
  rejectTrackDraft,
  resumeStudioJob,
  retryStudioJob,
  rollbackTrackLyrics,
  saveTrackDraft,
  startStudioJob,
  subscribeStudioJobStream,
  type DiscoveryTrackItem,
  type TrackStudioContextPayload,
} from '../../../lib/aiLyricsStudioApi';
import {
  AdminButton,
  AdminEmptyState,
  AdminLoadingState,
  AdminSection,
  AdminStatStrip,
  adminInputClass,
  adminSelectClass,
} from '../ui/AdminPrimitives';
import { StudioAudioWaveformPlayer } from './StudioAudioWaveformPlayer';
import { StudioLyricsEditor } from './StudioLyricsEditor';

type CategoryFilter =
  | 'all'
  | DiscoveryCategory
  | 'awaiting_review'
  | 'failed';

const STAGE_STEPS: Array<{ state: LyricsStudioJobState; label: string }> = [
  { state: 'DOWNLOADING_AUDIO', label: 'خواندن صوت' },
  { state: 'ANALYZING_AUDIO', label: 'تحلیل موج' },
  { state: 'EXTRACTING_LYRICS', label: 'استخراج AI' },
  { state: 'ALIGNING_TIMESTAMPS', label: 'تراز زمان' },
  { state: 'VALIDATING', label: 'اعتبارسنجی' },
  { state: 'AWAITING_REVIEW', label: 'آماده بازبینی' },
];

function categoryBadge(cat: DiscoveryCategory): { label: string; cls: string } {
  switch (cat) {
    case 'missing_lyrics':
      return { label: 'بدون متن (A)', cls: 'bg-red-500/15 text-red-300 border-red-500/30' };
    case 'missing_timestamps':
      return { label: 'بدون زمان‌بندی (B)', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
    case 'incomplete_timestamps':
      return { label: 'زمان‌بندی ناقص (C)', cls: 'bg-orange-500/15 text-orange-300 border-orange-500/30' };
    case 'complete':
      return { label: 'تکمیل‌شده (D)', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
  }
}

function isRunningJob(job: LyricsJobRecord | null): boolean {
  if (!job || job.paused) return false;
  return (
    job.state === 'QUEUED' ||
    job.state === 'DOWNLOADING_AUDIO' ||
    job.state === 'ANALYZING_AUDIO' ||
    job.state === 'EXTRACTING_LYRICS' ||
    job.state === 'ALIGNING_TIMESTAMPS' ||
    job.state === 'VALIDATING'
  );
}

export function AdminAiLyricsStudio({ onCatalogChanged }: { onCatalogChanged?: () => void }) {
  const [dashboard, setDashboard] = useState<StudioDashboardStats | null>(null);
  const [discovery, setDiscovery] = useState<DiscoveryResult | null>(null);
  const [category, setCategory] = useState<CategoryFilter>('missing_lyrics');
  const [searchQ, setSearchQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [sortBy, setSortBy] = useState<'default' | 'title' | 'artist' | 'duration_desc' | 'duration_asc' | 'recent_processed'>('default');
  const [page, setPage] = useState(1);
  const [loadingDiscovery, setLoadingDiscovery] = useState(true);

  const [selectedTrackKey, setSelectedTrackKey] = useState<string | null>(null);
  const [trackContext, setTrackContext] = useState<TrackStudioContextPayload | null>(null);
  const [loadingContext, setLoadingContext] = useState(false);

  const [monitoredJobId, setMonitoredJobId] = useState<string | null>(null);
  const [streamEpoch, setStreamEpoch] = useState(0);
  const [liveJob, setLiveJob] = useState<LyricsJobRecord | null>(null);
  const [showJobLogs, setShowJobLogs] = useState(false);

  // Studio Editor & Player states
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [editedSegments, setEditedSegments] = useState<StudioLyricSegment[]>([]);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [validation, setValidation] = useState<ValidationSummary | null>(null);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [resolvedDurationMs, setResolvedDurationMs] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loopActiveSegment, setLoopActiveSegment] = useState(false);
  const [activeSegmentId, setActiveSegmentId] = useState<string | null>(null);
  const [autoFollow, setAutoFollow] = useState(true);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  const flashNotice = useCallback((type: 'success' | 'error' | 'info', message: string) => {
    setNotice({ type, message });
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQ(searchQ.trim());
      setPage(1);
    }, 280);
    return () => clearTimeout(t);
  }, [searchQ]);

  const loadDashboardAndDiscovery = useCallback(async () => {
    setLoadingDiscovery(true);
    try {
      const [dash, disc, jobsSummary] = await Promise.all([
        fetchStudioDashboard(),
        fetchDiscoveryTracks({
          category,
          q: debouncedQ,
          sort: sortBy,
          page,
          pageSize: 20,
        }),
        fetchStudioJobs(),
      ]);
      setDashboard(dash);
      setDiscovery(disc);
      if (jobsSummary.activeJobId) {
        setMonitoredJobId((prev) => prev || jobsSummary.activeJobId);
      }
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'خطا در بارگذاری داده‌های استودیو.');
    } finally {
      setLoadingDiscovery(false);
    }
  }, [category, debouncedQ, sortBy, page, flashNotice]);

  useEffect(() => {
    void loadDashboardAndDiscovery();
  }, [loadDashboardAndDiscovery]);

  const openTrackStudio = useCallback(
    async (trackKey: string, preserveActiveJobMonitor = false) => {
      setSelectedTrackKey(trackKey);
      setLoadingContext(true);
      setIsPlaying(false);
      setCurrentTimeMs(0);
      setHasUnsavedChanges(false);
      try {
        const ctx = await fetchTrackStudioContext(trackKey);
        setTrackContext(ctx);
        setResolvedDurationMs(ctx.track.durationMs || 0);
        setEditedSegments(ctx.rag?.draftSegments || []);
        setValidation(ctx.validation);
        setActiveSegmentId(ctx.rag?.draftSegments?.[0]?.id || null);

        if (!preserveActiveJobMonitor) {
          const latestJob = ctx.jobs?.[0] || null;
          setLiveJob(latestJob);
          setMonitoredJobId(latestJob?.jobId || ctx.activeJobId || null);
        }
      } catch (err) {
        flashNotice('error', err instanceof Error ? err.message : 'خطا در باز کردن پرونده نوا.');
      } finally {
        setLoadingContext(false);
      }
    },
    [flashNotice],
  );

  const selectedTrackKeyRef = useRef<string | null>(selectedTrackKey);
  selectedTrackKeyRef.current = selectedTrackKey;
  const hasUnsavedChangesRef = useRef(hasUnsavedChanges);
  hasUnsavedChangesRef.current = hasUnsavedChanges;
  const loadDashboardAndDiscoveryRef = useRef(loadDashboardAndDiscovery);
  loadDashboardAndDiscoveryRef.current = loadDashboardAndDiscovery;
  const openTrackStudioRef = useRef(openTrackStudio);
  openTrackStudioRef.current = openTrackStudio;

  // Subscribe to SSE live job updates only when `monitoredJobId` or `streamEpoch` changes
  useEffect(() => {
    if (!monitoredJobId) return;
    const unsub = subscribeStudioJobStream(monitoredJobId, (job, evtType) => {
      setLiveJob(job);

      const curTrackKey = selectedTrackKeyRef.current;
      const curUnsaved = hasUnsavedChangesRef.current;

      // Update live segments progressively if editing the same track and user hasn't made unsaved changes
      if (
        curTrackKey &&
        job.trackKey === curTrackKey &&
        !curUnsaved &&
        Array.isArray(job.segments) &&
        job.segments.length > 0
      ) {
        setEditedSegments(job.segments);
        if (job.validation) setValidation(job.validation);
      }

      if (evtType === 'completed' || evtType === 'failed' || evtType === 'cancelled') {
        void loadDashboardAndDiscoveryRef.current();
        if (curTrackKey && job.trackKey === curTrackKey) {
          void openTrackStudioRef.current(curTrackKey, true);
        }
      }
    });
    return unsub;
  }, [monitoredJobId, streamEpoch]);

  const handleSeekMs = useCallback((ms: number) => {
    const clamped = Math.max(0, ms);
    setCurrentTimeMs(clamped);
    if (audioRef.current) {
      audioRef.current.currentTime = clamped / 1000;
    }
  }, []);

  const handleSelectSegment = useCallback(
    (seg: StudioLyricSegment, seekAlso = false) => {
      setActiveSegmentId(seg.id);
      if (seekAlso) {
        handleSeekMs(seg.startMs);
        if (audioRef.current && audioRef.current.paused) {
          void audioRef.current.play().catch(() => {});
        }
      }
    },
    [handleSeekMs],
  );

  const handleJumpNextUncertain = useCallback(() => {
    const uncertains = editedSegments.filter(
      (s) => s.status === 'uncertain' || s.reviewCategory === 'uncertain' || s.reviewCategory === 'invalid',
    );
    if (uncertains.length === 0) return;
    const currentIdx = uncertains.findIndex((s) => s.id === activeSegmentId);
    const next = uncertains[(currentIdx + 1) % uncertains.length];
    handleSelectSegment(next, true);
  }, [editedSegments, activeSegmentId, handleSelectSegment]);

  const handleStartJob = async (
    trackKey: string,
    opts?: {
      mode?: 'full' | 'range_reprocess' | 'recheck_timestamps' | 'recheck_uncertain';
      forceReprocess?: boolean;
      targetRange?: { startMs: number; endMs: number };
    },
  ) => {
    setBusyAction(`start:${trackKey}`);
    try {
      const job = await startStudioJob({
        trackKey,
        mode: opts?.mode || 'full',
        forceReprocess: opts?.forceReprocess,
        targetRange: opts?.targetRange,
        preserveManualCorrections: true,
      });
      setLiveJob(job);
      setMonitoredJobId(job.jobId);
      setStreamEpoch((e) => e + 1);
      setShowJobLogs(true);
      flashNotice('info', `پردازش هوشمند برای «${job.title}» آغاز شد.`);
      if (selectedTrackKey !== trackKey) {
        await openTrackStudio(trackKey, true);
      }
      await loadDashboardAndDiscovery();
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'خطا در شروع پردازش.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveDraft = async () => {
    if (!selectedTrackKey) return;
    setBusyAction('save');
    try {
      const res = await saveTrackDraft({
        trackKey: selectedTrackKey,
        segments: editedSegments,
        createSnapshot: true,
      });
      setEditedSegments(res.draftSegments);
      setValidation(res.validation);
      setHasUnsavedChanges(false);
      await openTrackStudio(selectedTrackKey, true);
      flashNotice('success', `پیش‌نویس با ${res.draftSegments.length} خط ذخیره و اعتبارسنجی شد.`);
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'خطا در ذخیره پیش‌نویس.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAcousticRealign = async () => {
    if (!selectedTrackKey) return;
    if (hasUnsavedChanges) {
      flashNotice('info', 'ابتدا تغییرات دستی فعلی را ذخیره کنید تا هم‌ترازی با آن‌ها ترکیب شود.');
      return;
    }
    setBusyAction('realign');
    try {
      const res = await realignTrackAcoustic(selectedTrackKey);
      setEditedSegments(res.draftSegments);
      setValidation(res.validation);
      await openTrackStudio(selectedTrackKey, true);
      flashNotice('success', 'هم‌ترازی مجدد با امواج صدا (بدون مصرف Gemini API) انجام شد.');
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'خطا در هم‌ترازی صوتی.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleApproveDraft = async () => {
    if (!selectedTrackKey) return;
    setBusyAction('approve');
    try {
      const res = await approveTrackDraft(selectedTrackKey);
      setEditedSegments(res.draftSegments);
      setValidation(res.validation);
      await openTrackStudio(selectedTrackKey, true);
      await loadDashboardAndDiscovery();
      flashNotice('success', 'پیش‌نویس تأیید نهایی شد؛ اکنون می‌توانید در کاتالوگ منتشر کنید.');
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'خطا در تأیید پیش‌نویس.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRejectDraft = async () => {
    if (!selectedTrackKey) return;
    setBusyAction('reject');
    try {
      await rejectTrackDraft(selectedTrackKey);
      await openTrackStudio(selectedTrackKey, true);
      await loadDashboardAndDiscovery();
      flashNotice('info', 'پیش‌نویس رد شد.');
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'خطا در رد پیش‌نویس.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePublishLyrics = async () => {
    if (!selectedTrackKey) return;
    setBusyAction('publish');
    try {
      const res = await publishTrackLyrics(selectedTrackKey);
      await openTrackStudio(selectedTrackKey, true);
      await loadDashboardAndDiscovery();
      onCatalogChanged?.();
      flashNotice(
        'success',
        `متن همگام‌شده با موفقیت در کاتالوگ عمومی منتشر شد (${res.publishedEntry.syncedLines?.length || 0} خط${res.backupCreated ? ' + بکاپ نسخه قبل ذخیره شد' : ''}).`,
      );
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'خطا در انتشار متن.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRollbackVersion = async (versionId: string) => {
    if (!selectedTrackKey) return;
    setBusyAction('rollback');
    try {
      await rollbackTrackLyrics(selectedTrackKey, versionId);
      await openTrackStudio(selectedTrackKey, true);
      await loadDashboardAndDiscovery();
      onCatalogChanged?.();
      flashNotice('success', 'متن نوا با موفقیت به نسخه انتخاب‌شده بازگردانی شد.');
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'خطا در بازگردانی نسخه.');
    } finally {
      setBusyAction(null);
    }
  };

  const uncertainCount = useMemo(
    () =>
      editedSegments.filter(
        (s) => s.status === 'uncertain' || s.reviewCategory === 'uncertain' || s.reviewCategory === 'invalid',
      ).length,
    [editedSegments],
  );

  const jobIsActive = isRunningJob(liveJob);
  const currentStageIdx = useMemo(() => {
    if (!liveJob) return -1;
    return STAGE_STEPS.findIndex((s) => s.state === liveJob.state);
  }, [liveJob]);

  return (
    <div className="space-y-5" dir="rtl">
      {/* Studio Overview KPIs */}
      {dashboard ? (
        <AdminStatStrip
          cols={4}
          items={[
            {
              label: 'فاقد متن و تایم‌کد (دسته A / B / C)',
              value: (
                dashboard.missingLyricsCount +
                dashboard.missingTimestampsCount +
                dashboard.incompleteTimestampsCount
              ).toLocaleString('fa-IR'),
              hint: `بدون متن: ${dashboard.missingLyricsCount} · ساده: ${dashboard.missingTimestampsCount} · ناقص: ${dashboard.incompleteTimestampsCount}`,
              tone: 'warning',
            },
            {
              label: 'نیازمند بازبینی انسانی',
              value: dashboard.awaitingReviewCount.toLocaleString('fa-IR'),
              hint: `تأییدشده: ${dashboard.approvedCount} · منتشرشده AI: ${dashboard.publishedByAiCount}`,
              tone: dashboard.awaitingReviewCount > 0 ? 'accent' : 'default',
            },
            {
              label: 'نواهای تکمیل‌شده (دارای Sync)',
              value: dashboard.completeCount.toLocaleString('fa-IR'),
              hint: `از مجموع ${dashboard.totalTracks.toLocaleString('fa-IR')} نوا در کاتالوگ`,
            },
            {
              label: 'وضعیت Gemini و مصرف استودیو',
              value: dashboard.geminiConfigured ? dashboard.activeModel : 'غیرفعال / بدون کلید',
              hint: `${dashboard.totalGeminiCalls.toLocaleString('fa-IR')} فراخوانی · تخمین هزینه $${dashboard.estimatedCostUsd.toFixed(4)}`,
              tone: dashboard.geminiConfigured ? 'accent' : 'danger',
            },
          ]}
        />
      ) : null}

      {notice ? (
        <div
          className={`flex items-center justify-between gap-3 p-3 rounded-[var(--kh-radius-md)] border text-xs font-semibold ${
            notice.type === 'success'
              ? 'bg-[var(--kh-accent-soft)] border-[var(--kh-border-accent)] text-teal-200'
              : notice.type === 'error'
                ? 'bg-red-500/10 border-red-500/30 text-red-300'
                : 'bg-sky-500/10 border-sky-500/30 text-sky-200'
          }`}
        >
          <span>{notice.message}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[11px] opacity-75 hover:opacity-100 cursor-pointer"
          >
            بستن
          </button>
        </div>
      ) : null}

      {/* Live Job Pipeline Monitor (Visible whenever a job is active or inspected) */}
      {liveJob ? (
        <AdminSection
          title={`پایش زنده پردازش: ${liveJob.title}`}
          description={`وضعیت: ${liveJob.stageLabel} · مدل: ${liveJob.modelUsed} · تلاش #${liveJob.attempts}${
            liveJob.totalChunks > 0 ? ` · قطعه ${liveJob.chunksCompleted}/${liveJob.totalChunks}` : ''
          }`}
          actions={
            <div className="flex flex-wrap items-center gap-1.5">
              {jobIsActive ? (
                <AdminButton
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    const updated = await pauseStudioJob(liveJob.jobId);
                    setLiveJob(updated);
                  }}
                >
                  <Pause size={13} /> توقف موقت
                </AdminButton>
              ) : null}

              {liveJob.paused ? (
                <AdminButton
                  size="sm"
                  variant="primary"
                  onClick={async () => {
                    const updated = await resumeStudioJob(liveJob.jobId);
                    setLiveJob(updated);
                    setMonitoredJobId(updated.jobId);
                    setStreamEpoch((e) => e + 1);
                  }}
                >
                  <Play size={13} /> ادامه از چک‌پوینت
                </AdminButton>
              ) : null}

              {jobIsActive || liveJob.paused ? (
                <AdminButton
                  size="sm"
                  variant="danger"
                  onClick={async () => {
                    const updated = await cancelStudioJob(liveJob.jobId);
                    setLiveJob(updated);
                    void loadDashboardAndDiscovery();
                  }}
                >
                  <Square size={13} /> لغو
                </AdminButton>
              ) : null}

              {liveJob.state === 'FAILED' || liveJob.state === 'CANCELLED' ? (
                <AdminButton
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    const updated = await retryStudioJob(liveJob.jobId);
                    setLiveJob(updated);
                    setMonitoredJobId(updated.jobId);
                    setStreamEpoch((e) => e + 1);
                  }}
                >
                  <RotateCcw size={13} /> تلاش مجدد
                </AdminButton>
              ) : null}

              <AdminButton
                size="sm"
                variant="ghost"
                onClick={() => setShowJobLogs((v) => !v)}
              >
                {showJobLogs ? 'بستن گزارش جزئیات' : `جزئیات و لاگ (${liveJob.logs.length})`}
              </AdminButton>
            </div>
          }
        >
          <div className="space-y-3">
            {/* Stepper */}
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
              {STAGE_STEPS.map((st, idx) => {
                const isDone =
                  liveJob.state === 'APPROVED' ||
                  liveJob.state === 'PUBLISHED' ||
                  (currentStageIdx > idx && currentStageIdx >= 0) ||
                  (liveJob.state === 'AWAITING_REVIEW' && idx <= STAGE_STEPS.length - 1);
                const isCurrent = liveJob.state === st.state;
                return (
                  <div
                    key={st.state}
                    className={`flex items-center gap-1.5 px-2.5 py-2 rounded-md border text-[11px] font-semibold ${
                      isCurrent && jobIsActive
                        ? 'border-[var(--kh-accent)] bg-[var(--kh-accent-soft)] text-[var(--kh-accent-hover)]'
                        : isDone
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                          : 'border-[var(--kh-border-subtle)] bg-[var(--adm-bg-canvas)]/40 text-[var(--kh-text-muted)]'
                    }`}
                  >
                    {isCurrent && jobIsActive ? (
                      <Loader2 size={12} className="animate-spin shrink-0" />
                    ) : isDone ? (
                      <CheckCircle2 size={12} className="shrink-0" />
                    ) : (
                      <Cpu size={12} className="shrink-0 opacity-60" />
                    )}
                    <span className="truncate">{st.label}</span>
                  </div>
                );
              })}
            </div>

            {liveJob.errorMessage || liveJob.recoverableError ? (
              <div className="flex items-start gap-2 p-2.5 rounded border border-red-500/30 bg-red-500/10 text-xs text-red-200">
                <AlertCircle size={14} className="shrink-0 mt-0.5" />
                <span>{liveJob.errorMessage || liveJob.recoverableError}</span>
              </div>
            ) : null}

            {showJobLogs ? (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1">
                <div className="max-h-44 overflow-y-auto rounded border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-canvas)] p-2.5 space-y-1 text-[11px] custom-scrollbar">
                  {liveJob.logs.slice().reverse().map((lg) => (
                    <div key={lg.id} className="flex items-start justify-between gap-2 text-[var(--kh-text-secondary)]">
                      <span
                        className={
                          lg.level === 'error'
                            ? 'text-red-300'
                            : lg.level === 'warn'
                              ? 'text-amber-300'
                              : lg.level === 'success'
                                ? 'text-emerald-300'
                                : ''
                        }
                      >
                        {lg.message}
                      </span>
                      <span className="text-[10px] text-[var(--kh-text-muted)] kh-ltr shrink-0">
                        {new Date(lg.at).toLocaleTimeString('fa-IR')}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="max-h-44 overflow-y-auto rounded border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-canvas)] p-2.5 space-y-1 text-[11px] custom-scrollbar">
                  <div className="font-bold text-[var(--kh-text-primary)] mb-1">
                    گزارش تماس‌های Gemini ({liveJob.geminiRequests.length})
                  </div>
                  {liveJob.geminiRequests.length === 0 ? (
                    <div className="text-[var(--kh-text-muted)]">هنوز درخواستی ثبت نشده است.</div>
                  ) : (
                    liveJob.geminiRequests.map((tr) => (
                      <div key={tr.id} className="flex items-center justify-between gap-2 text-[var(--kh-text-secondary)] kh-ltr">
                        <span>
                          {tr.pass} #{(tr.chunkIndex ?? 0) + 1} · {tr.status}
                        </span>
                        <span>
                          {tr.audioDurationSec}s · {tr.durationMs}ms
                          {typeof tr.totalTokens === 'number' && tr.totalTokens > 0
                            ? ` · ${tr.totalTokens.toLocaleString('en-US')} tok`
                            : ''}
                          {' '}· ${tr.estimatedCostUsd.toFixed(4)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </AdminSection>
      ) : null}

      {/* Integrated Track Studio Editor (when a track is opened) */}
      {selectedTrackKey ? (
        <AdminSection
          title={trackContext ? `میز کار استودیو: ${trackContext.track.title}` : 'در حال بارگذاری استودیو…'}
          description={
            trackContext
              ? `${trackContext.track.artist} · زمان کل: ${Math.floor(resolvedDurationMs / 60000)}:${String(
                  Math.floor((resolvedDurationMs % 60000) / 1000),
                ).padStart(2, '0')} · کلید کاتالوگ: ${trackContext.track.trackKey}`
              : undefined
          }
          actions={
            trackContext ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <AdminButton
                  size="sm"
                  variant="primary"
                  disabled={jobIsActive || Boolean(busyAction)}
                  onClick={() => void handleStartJob(trackContext.track.trackKey, { mode: 'full' })}
                >
                  <Sparkles size={13} />
                  {editedSegments.length > 0 ? 'پردازش مجدد کامل AI' : 'شروع استخراج هوشمند AI'}
                </AdminButton>
                <AdminButton
                  size="sm"
                  variant="secondary"
                  disabled={jobIsActive || Boolean(busyAction)}
                  onClick={() =>
                    void handleStartJob(trackContext.track.trackKey, {
                      mode: 'full',
                      forceReprocess: true,
                    })
                  }
                  title="نادیده گرفتن کش قطعات و استخراج تازه از ابتدا"
                >
                  <RefreshCw size={13} />
                  استخراج بدون کش
                </AdminButton>
                <AdminButton
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setSelectedTrackKey(null);
                    setTrackContext(null);
                    setIsPlaying(false);
                  }}
                >
                  بستن میز کار
                </AdminButton>
              </div>
            ) : null
          }
        >
          {loadingContext || !trackContext ? (
            <AdminLoadingState label="در حال آماده‌سازی فایل صوتی و حافظه اختصاصی نوا…" />
          ) : (
            <div className="space-y-4">
              <StudioAudioWaveformPlayer
                streamUrl={trackContext.track.streamUrl}
                trackTitle={trackContext.track.title}
                trackArtist={trackContext.track.artist}
                durationMs={resolvedDurationMs}
                acousticSummary={trackContext.rag?.acousticSummary}
                segments={editedSegments}
                activeSegmentId={activeSegmentId}
                currentTimeMs={currentTimeMs}
                isPlaying={isPlaying}
                playbackRate={playbackRate}
                loopActiveSegment={loopActiveSegment}
                audioRef={audioRef}
                onTimeUpdateMs={setCurrentTimeMs}
                onPlayingChange={setIsPlaying}
                onDurationResolvedMs={(ms) => setResolvedDurationMs(ms)}
                onPlaybackRateChange={setPlaybackRate}
                onLoopToggle={() => setLoopActiveSegment((v) => !v)}
                onSeekMs={handleSeekMs}
                onJumpNextUncertain={handleJumpNextUncertain}
                uncertainCount={uncertainCount}
              />

              <StudioLyricsEditor
                trackTitle={trackContext.track.title}
                trackKey={trackContext.track.trackKey}
                durationMs={resolvedDurationMs}
                segments={editedSegments}
                validation={validation}
                draftStatus={trackContext.rag?.draftStatus || 'none'}
                acousticSummary={trackContext.rag?.acousticSummary}
                manualCorrections={trackContext.rag?.manualCorrections || []}
                versions={trackContext.rag?.versions || []}
                currentTimeMs={currentTimeMs}
                activeSegmentId={activeSegmentId}
                autoFollow={autoFollow}
                hasUnsavedChanges={hasUnsavedChanges}
                busyAction={busyAction}
                jobRunning={jobIsActive}
                onAutoFollowChange={setAutoFollow}
                onSelectSegment={handleSelectSegment}
                onChangeSegments={(next) => {
                  setEditedSegments(next);
                  setHasUnsavedChanges(true);
                }}
                onSaveDraft={() => void handleSaveDraft()}
                onAcousticRealign={() => void handleAcousticRealign()}
                onRecheckUncertain={() =>
                  void handleStartJob(trackContext.track.trackKey, { mode: 'recheck_uncertain' })
                }
                onReprocessRange={(startMs, endMs) =>
                  void handleStartJob(trackContext.track.trackKey, {
                    mode: 'range_reprocess',
                    targetRange: { startMs, endMs },
                  })
                }
                onApproveDraft={() => void handleApproveDraft()}
                onRejectDraft={() => void handleRejectDraft()}
                onPublishLyrics={() => void handlePublishLyrics()}
                onRollbackVersion={(vid) => void handleRollbackVersion(vid)}
              />
            </div>
          )}
        </AdminSection>
      ) : null}

      {/* Track Discovery & Operator-Controlled Processing Queue */}
      <AdminSection
        title="صف کشف و انتخاب نوا برای پردازش AI (فقط خواندنی و کنترل‌شده)"
        description="نواهایی که فاقد متن، فاقد زمان‌بندی یا دارای خطای همگام‌سازی هستند شناسایی شده‌اند. پردازش فقط به صورت تک‌به‌تک و با دستور شما آغاز می‌شود."
        actions={
          <AdminButton
            size="sm"
            variant="secondary"
            onClick={() => void loadDashboardAndDiscovery()}
            disabled={loadingDiscovery}
          >
            <RefreshCw size={13} className={loadingDiscovery ? 'animate-spin' : ''} />
            بروزرسانی صف
          </AdminButton>
        }
      >
        <div className="space-y-4">
          {/* Filter Category Pills + Search & Sort */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'missing_lyrics', label: 'بدون متن (A)', count: discovery?.counts.missing_lyrics },
                { id: 'missing_timestamps', label: 'بدون زمان‌بندی (B)', count: discovery?.counts.missing_timestamps },
                { id: 'incomplete_timestamps', label: 'زمان‌بندی ناقص (C)', count: discovery?.counts.incomplete_timestamps },
                { id: 'awaiting_review', label: 'در انتظار بازبینی', count: discovery?.counts.awaiting_review },
                { id: 'failed', label: 'ناموفق', count: discovery?.counts.failed },
                { id: 'complete', label: 'تکمیل‌شده (D)', count: discovery?.counts.complete },
                { id: 'all', label: 'همه کاتالوگ', count: discovery?.counts.all },
              ] as Array<{ id: CategoryFilter; label: string; count?: number }>
            ).map((f) => {
              const active = category === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setCategory(f.id);
                    setPage(1);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-semibold cursor-pointer transition-colors ${
                    active
                      ? 'bg-[var(--kh-accent-soft)] border-[var(--kh-border-accent)] text-[var(--kh-accent-hover)]'
                      : 'border-[var(--kh-border-subtle)] bg-[var(--adm-bg-canvas)]/50 text-[var(--kh-text-secondary)] hover:text-white'
                  }`}
                >
                  <span>{f.label}</span>
                  {typeof f.count === 'number' ? (
                    <span className="text-[11px] opacity-80 kh-num">
                      ({f.count.toLocaleString('fa-IR')})
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search
                size={15}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--kh-text-muted)] pointer-events-none"
              />
              <input
                type="text"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="جستجو بر اساس عنوان نوا، مداح، آلبوم یا شناسه…"
                className={`${adminInputClass} pr-9`}
              />
            </div>

            <select
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value as typeof sortBy);
                setPage(1);
              }}
              className={adminSelectClass}
            >
              <option value="default">مرتب‌سازی پیش‌فرض اولویت</option>
              <option value="recent_processed">اخیراً پردازش‌شده</option>
              <option value="duration_asc">کوتاه‌ترین زمان</option>
              <option value="duration_desc">طولانی‌ترین زمان</option>
              <option value="artist">نام مداح</option>
              <option value="title">عنوان نوا</option>
            </select>
          </div>

          {loadingDiscovery && !discovery ? (
            <AdminLoadingState label="در حال اسکن سلامت متون کاتالوگ…" />
          ) : !discovery || discovery.items.length === 0 ? (
            <AdminEmptyState
              icon={<FileAudio size={28} />}
              title="نوایی در این دسته پیدا نشد"
              description="با فیلتر دیگری جستجو کنید یا دسته‌بندی دیگری را انتخاب نمایید."
            />
          ) : (
            <>
              <div className="divide-y divide-[var(--kh-border-subtle)] rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] overflow-hidden">
                {discovery.items.map((item: DiscoveryTrackItem) => {
                  const catBadge = categoryBadge(item.category);
                  const isCurrentlySelected = selectedTrackKey === item.trackKey;
                  const isJobForThis = liveJob?.trackKey === item.trackKey && isRunningJob(liveJob);

                  return (
                    <div
                      key={item.trackKey}
                      className={`flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-3 sm:px-4 transition-colors ${
                        isCurrentlySelected
                          ? 'bg-[var(--kh-accent-soft)]/50'
                          : 'bg-[var(--adm-bg-canvas)]/30 hover:bg-[var(--adm-bg-surface-2)]/60'
                      }`}
                    >
                      <div className="min-w-0 space-y-1 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Disc3 size={14} className="text-[var(--kh-accent)] shrink-0" />
                          <span className="font-bold text-sm text-[var(--kh-text-primary)] truncate">
                            {item.title}
                          </span>
                          <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${catBadge.cls}`}>
                            {catBadge.label}
                          </span>
                          {item.draftStatus !== 'none' ? (
                            <span className="px-2 py-0.5 rounded border border-[var(--kh-border-default)] bg-[var(--adm-bg-surface)] text-[10px] text-[var(--kh-text-secondary)]">
                              وضعیت استودیو: {item.draftStatus}
                            </span>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--kh-text-muted)]">
                          <span>{item.artist}</span>
                          <span className="kh-ltr">
                            {Math.floor(item.durationSec / 60)}:{String(item.durationSec % 60).padStart(2, '0')}
                          </span>
                          {item.timestampIssues[0] ? (
                            <span className="text-amber-300/85 text-[11px]">{item.timestampIssues[0]}</span>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <AdminButton
                          size="sm"
                          variant="secondary"
                          onClick={() => void openTrackStudio(item.trackKey)}
                        >
                          <Wrench size={13} />
                          باز کردن استودیو
                        </AdminButton>

                        {item.lyricsStatus === 'plain' || item.category === 'incomplete_timestamps' ? (
                          <AdminButton
                            size="sm"
                            variant="secondary"
                            disabled={jobIsActive || Boolean(busyAction)}
                            onClick={() =>
                              void handleStartJob(item.trackKey, { mode: 'full' })
                            }
                            title="استخراج و همگام‌سازی مجدد با صدای واقعی"
                          >
                            <Activity size={13} />
                            همگام‌سازی هوشمند
                          </AdminButton>
                        ) : null}

                        <AdminButton
                          size="sm"
                          variant="primary"
                          disabled={jobIsActive || Boolean(busyAction) || isJobForThis}
                          onClick={() => void handleStartJob(item.trackKey, { mode: 'full' })}
                        >
                          {isJobForThis ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : (
                            <Sparkles size={13} />
                          )}
                          {isJobForThis ? 'در حال پردازش…' : 'شروع پردازش AI'}
                        </AdminButton>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Pagination */}
              {discovery.totalPages > 1 ? (
                <div className="flex items-center justify-between text-xs text-[var(--kh-text-muted)] pt-1">
                  <span>
                    نمایش صفحه {discovery.page.toLocaleString('fa-IR')} از{' '}
                    {discovery.totalPages.toLocaleString('fa-IR')} ({discovery.total.toLocaleString('fa-IR')} مورد)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <AdminButton
                      size="sm"
                      variant="secondary"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      <ChevronRight size={14} /> قبلی
                    </AdminButton>
                    <AdminButton
                      size="sm"
                      variant="secondary"
                      disabled={page >= discovery.totalPages}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      بعدی <ChevronLeft size={14} />
                    </AdminButton>
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>
      </AdminSection>
    </div>
  );
}
