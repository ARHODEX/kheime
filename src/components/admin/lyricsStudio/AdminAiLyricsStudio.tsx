import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FileAudio,
  Globe,
  Loader2,
  Lock,
  Pause,
  Play,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Unlock,
  Wrench,
} from 'lucide-react';
import {
  LYRICS_LANGUAGE_LABELS_FA,
  LYRICS_LANGUAGE_NATIVE_LABELS,
  LYRICS_LANGUAGE_SHORT_LABELS,
  type DiscoveryCategory,
  type LyricsJobRecord,
  type StudioDashboardStats,
  type StudioLyricSegment,
  type TrackLanguageSelection,
  type ValidationSummary,
} from '../../../shared/aiLyricsTypes';
import type { DiscoveryResult } from '../../../../lib/services/aiLyrics/trackDiscovery';
import {
  approveTrackDraft,
  cancelStudioJob,
  deleteAdaptiveRule,
  fetchAdaptiveRules,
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
  toggleAdaptiveRule,
  updateStudioAudioSettings,
  updateTrackLanguage,
  type AdaptiveCorrectionRule,
  type DiscoveryTrackItem,
  type TrackStudioContextPayload,
} from '../../../lib/aiLyricsStudioApi';
import {
  AdminButton,
  AdminEmptyState,
  AdminLoadingState,
  AdminModal,
  AdminSection,
  AdminStatStrip,
  adminInputClass,
  adminSelectClass,
} from '../ui/AdminPrimitives';
import { StudioAudioWaveformPlayer } from './StudioAudioWaveformPlayer';
import { StudioLyricsEditor } from './StudioLyricsEditor';
import { InlineSubtitleSearchPanel } from './InlineSubtitleSearchPanel';

type CategoryFilter =
  | 'all'
  | DiscoveryCategory
  | 'awaiting_review'
  | 'failed';

const LANG_OPTIONS: TrackLanguageSelection[] = ['auto', 'fa', 'ar', 'tr', 'az'];

function categoryShortLabel(cat: DiscoveryCategory): { label: string; cls: string } {
  switch (cat) {
    case 'missing_lyrics':
      return { label: 'بدون متن', cls: 'text-red-300/90' };
    case 'missing_timestamps':
      return { label: 'بدون زمان‌بندی', cls: 'text-amber-300/90' };
    case 'incomplete_timestamps':
      return { label: 'زمان‌بندی ناقص', cls: 'text-orange-300/90' };
    case 'complete':
      return { label: 'تکمیل‌شده', cls: 'text-emerald-300/90' };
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

function buildFallbackRag(
  ctx: TrackStudioContextPayload,
  patch: Partial<NonNullable<TrackStudioContextPayload['rag']>>,
): NonNullable<TrackStudioContextPayload['rag']> {
  return {
    version: 1,
    trackKey: ctx.track.trackKey,
    ...(ctx.track.trackId ? { trackId: ctx.track.trackId } : {}),
    title: ctx.track.title,
    artist: ctx.track.artist,
    ...(ctx.track.album ? { album: ctx.track.album } : {}),
    durationMs: ctx.track.durationMs || 0,
    draftSegments: [],
    manualCorrections: [],
    uncertainPhrases: [],
    draftStatus: 'none',
    attemptsCount: 0,
    versions: [],
    updatedAt: Date.now(),
    ...patch,
  };
}

function liveLyricsToInitialSegments(ctx: TrackStudioContextPayload): StudioLyricSegment[] {
  const lines = Array.isArray(ctx.liveLyrics?.syncedLines) ? ctx.liveLyrics.syncedLines : [];
  if (lines.length === 0) return [];
  const trackDurMs = Math.max(0, ctx.track.durationMs || 0);
  const valid = lines
    .map((l, idx) => ({
      timeSec: Number(l?.time),
      endTimeSec: Number(l?.endTime),
      text: String(l?.text || '').trim(),
      isInstrumental: Boolean(l?.isInstrumental),
      idx,
    }))
    .filter((l) => Number.isFinite(l.timeSec) && l.timeSec >= 0 && (l.text.length > 0 || l.isInstrumental))
    .sort((a, b) => a.timeSec - b.timeSec);

  return valid.map((item, i) => {
    const startMs = Math.max(0, Math.round(item.timeSec * 1000));
    const nextStartMs = i + 1 < valid.length ? Math.round(valid[i + 1].timeSec * 1000) : 0;
    const rawEnd =
      Number.isFinite(item.endTimeSec) && item.endTimeSec > item.timeSec
        ? Math.round(item.endTimeSec * 1000)
        : nextStartMs > startMs + 200
          ? nextStartMs
          : trackDurMs > startMs + 300
            ? Math.min(trackDurMs, startMs + 4000)
            : startMs + 3500;
    const endMs = Math.max(startMs + 200, trackDurMs > 1000 ? Math.min(trackDurMs, rawEnd) : rawEnd);
    return {
      id: `seg_live_${i}_${startMs}`,
      text: item.isInstrumental ? item.text || '[موسیقی / بی‌کلام]' : item.text,
      startMs,
      endMs,
      confidence: 1,
      level: 'line' as const,
      status: item.isInstrumental ? ('instrumental' as const) : ('approved' as const),
      origin: 'approved' as const,
      alignmentSource: 'manual' as const,
      acousticSupportScore: 1,
      estimated: false,
      reviewCategory: 'high_confidence' as const,
    };
  });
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

  // Operator Language Selection & Lock state
  const [selectedLang, setSelectedLang] = useState<TrackLanguageSelection>('auto');
  const [langLocked, setLangLocked] = useState(false);

  // Studio Audio Model override (includes dedicated audio transcription + all AI panel models)
  const [studioModelPref, setStudioModelPref] = useState<string>('auto');
  const [studioThinkingPref, setStudioThinkingPref] = useState<'low' | 'medium' | 'high'>('medium');

  const [monitoredJobId, setMonitoredJobId] = useState<string | null>(null);
  const [streamEpoch, setStreamEpoch] = useState(0);
  const [liveJob, setLiveJob] = useState<LyricsJobRecord | null>(null);
  // Advanced technical diagnostics collapsed by default for clean UX
  const [showDiagnostics, setShowDiagnostics] = useState(false);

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

  // Adaptive Learned Rules Modal state
  const [rulesModalOpen, setRulesModalOpen] = useState(false);
  const [rulesLangFilter, setRulesLangFilter] = useState<'all' | 'fa' | 'ar' | 'tr' | 'az'>('all');
  const [adaptiveRules, setAdaptiveRules] = useState<AdaptiveCorrectionRule[]>([]);
  const [loadingRules, setLoadingRules] = useState(false);
  const [busyRuleId, setBusyRuleId] = useState<string | null>(null);

  const flashNotice = useCallback((type: 'success' | 'error' | 'info', message: string) => {
    setNotice({ type, message });
  }, []);

  const loadAdaptiveRules = useCallback(
    async (langFilter: 'all' | 'fa' | 'ar' | 'tr' | 'az' = rulesLangFilter) => {
      setLoadingRules(true);
      try {
        const list = await fetchAdaptiveRules(langFilter);
        setAdaptiveRules(list);
      } catch (err) {
        flashNotice('error', err instanceof Error ? err.message : 'خطا در دریافت حافظه یادگیری.');
      } finally {
        setLoadingRules(false);
      }
    },
    [flashNotice, rulesLangFilter],
  );

  const handleToggleRule = async (rule: AdaptiveCorrectionRule) => {
    setBusyRuleId(rule.id);
    try {
      const updated = await toggleAdaptiveRule(rule.id, !rule.enabled);
      setAdaptiveRules((prev) => prev.map((r) => (r.id === rule.id ? updated : r)));
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'خطا در تغییر وضعیت قانون.');
    } finally {
      setBusyRuleId(null);
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    setBusyRuleId(ruleId);
    try {
      await deleteAdaptiveRule(ruleId);
      setAdaptiveRules((prev) => prev.filter((r) => r.id !== ruleId));
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'خطا در حذف قانون.');
    } finally {
      setBusyRuleId(null);
    }
  };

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
      if (typeof dash.studioPreferredModel === 'string' && dash.studioPreferredModel.trim()) {
        setStudioModelPref(dash.studioPreferredModel.trim());
      }
      if (dash.studioThinkingLevel === 'low' || dash.studioThinkingLevel === 'medium' || dash.studioThinkingLevel === 'high') {
        setStudioThinkingPref(dash.studioThinkingLevel);
      }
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
        const initialSegments =
          ctx.rag?.draftSegments && ctx.rag.draftSegments.length > 0
            ? ctx.rag.draftSegments
            : liveLyricsToInitialSegments(ctx);
        setTrackContext(ctx);
        setResolvedDurationMs(ctx.track.durationMs || 0);
        setEditedSegments(initialSegments);
        setValidation(ctx.validation);
        setActiveSegmentId(initialSegments[0]?.id || null);
        setSelectedLang(ctx.rag?.selectedLanguage || 'auto');
        setLangLocked(Boolean(ctx.rag?.languageLocked));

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

  // Ref-stabilized SSE subscription (prevents reconnect loops on every state tick)
  const selectedTrackKeyRef = useRef<string | null>(selectedTrackKey);
  selectedTrackKeyRef.current = selectedTrackKey;
  const hasUnsavedChangesRef = useRef(hasUnsavedChanges);
  hasUnsavedChangesRef.current = hasUnsavedChanges;
  const loadDashboardAndDiscoveryRef = useRef(loadDashboardAndDiscovery);
  loadDashboardAndDiscoveryRef.current = loadDashboardAndDiscovery;
  const openTrackStudioRef = useRef(openTrackStudio);
  openTrackStudioRef.current = openTrackStudio;

  useEffect(() => {
    if (!monitoredJobId) return;
    const unsub = subscribeStudioJobStream(monitoredJobId, (job, evtType) => {
      setLiveJob(job);

      const curTrackKey = selectedTrackKeyRef.current;
      const curUnsaved = hasUnsavedChangesRef.current;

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

  const handleJumpNextReview = useCallback(() => {
    const targets = editedSegments.filter(
      (s) =>
        s.status === 'uncertain' ||
        s.reviewCategory === 'uncertain' ||
        s.reviewCategory === 'conflicting' ||
        s.reviewCategory === 'invalid' ||
        Boolean(s.unintelligible),
    );
    if (targets.length === 0) return;
    const currentIdx = targets.findIndex((s) => s.id === activeSegmentId);
    const next = targets[(currentIdx + 1) % targets.length];
    handleSelectSegment(next, true);
  }, [editedSegments, activeSegmentId, handleSelectSegment]);

  const handleLanguageChange = async (nextLang: TrackLanguageSelection, nextLocked: boolean) => {
    const effLocked = nextLang === 'auto' ? false : nextLocked;
    setSelectedLang(nextLang);
    setLangLocked(effLocked);
    if (!selectedTrackKey) return;
    setBusyAction('lang');
    try {
      const res = await updateTrackLanguage(selectedTrackKey, nextLang, effLocked);
      if (res.validation) setValidation(res.validation);
      setTrackContext((prev) =>
        prev
          ? {
              ...prev,
              rag:
                res.rag ??
                (prev.rag
                  ? {
                      ...prev.rag,
                      selectedLanguage: res.selectedLanguage,
                      languageLocked: res.languageLocked,
                      detectedLanguage: res.detectedLanguage,
                      languageConfidence: res.languageConfidence,
                      languageUncertain: res.languageUncertain,
                    }
                  : buildFallbackRag(prev, {
                      selectedLanguage: res.selectedLanguage,
                      languageLocked: res.languageLocked,
                      detectedLanguage: res.detectedLanguage,
                      languageConfidence: res.languageConfidence,
                      languageUncertain: res.languageUncertain,
                    })),
            }
          : prev,
      );
      flashNotice(
        'info',
        nextLang === 'auto'
          ? 'تشخیص زبان روی حالت خودکار قرار گرفت.'
          : `زبان ترک روی «${LYRICS_LANGUAGE_LABELS_FA[nextLang]}»${effLocked ? ' قفل شد' : ' تنظیم شد'}.`,
      );
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'خطا در ذخیره تنظیم زبان.');
    } finally {
      setBusyAction(null);
    }
  };

  const fallbackAudioModels = useMemo(
    () => [
      {
        id: 'gemini-3.5-transcribe',
        label: 'Gemini 3.5 Transcribe (تخصصی استخراج صوتی)',
        description: 'مدل تخصصی تبدیل صوت و مداحی به متن روی نسخه v1beta',
        defaultThinkingLevel: 'medium' as const,
        provider: 'gemini' as const,
        badge: 'استخراج صوتی',
      },
      {
        id: 'gemini-helium',
        label: 'Gemini Helium',
        description: 'متعادل و دقیق',
        defaultThinkingLevel: 'low' as const,
        provider: 'gemini' as const,
        badge: 'پیشنهادی',
      },
      {
        id: 'gemini-3.5-flash-lite',
        label: 'Gemini 3.5 Flash Lite',
        description: 'سریع و سبک',
        defaultThinkingLevel: 'low' as const,
        provider: 'gemini' as const,
        badge: 'سریع',
      },
      {
        id: 'gemini-4-hydrogen',
        label: 'Gemini 4 Hydrogen',
        description: 'دقت زبانی بالا',
        defaultThinkingLevel: 'low' as const,
        provider: 'gemini' as const,
        badge: 'دقت بالا',
      },
      {
        id: 'gpt-6.3-astra',
        label: 'GPT-6.3 Astra (OpenAI)',
        description: 'مدل فعال OpenAI روی پروکسی OmniAI',
        defaultThinkingLevel: 'low' as const,
        provider: 'openai' as const,
        badge: 'OpenAI',
      },
    ],
    [],
  );

  const audioModelOptions =
    dashboard?.availableAudioModels && dashboard.availableAudioModels.length > 0
      ? dashboard.availableAudioModels
      : fallbackAudioModels;

  const handleStudioModelChange = async (
    nextModel: string,
    nextThinking: 'low' | 'medium' | 'high',
  ) => {
    setStudioModelPref(nextModel);
    setStudioThinkingPref(nextThinking);
    setBusyAction('model');
    try {
      await updateStudioAudioSettings({
        preferredModel: nextModel,
        thinkingLevel: nextThinking,
      });
      await loadDashboardAndDiscovery();
      const matched = audioModelOptions.find((m) => m.id === nextModel);
      const modelLabel = matched?.label || nextModel;
      flashNotice(
        'success',
        nextModel === 'auto'
          ? 'مدل استخراج روی حالت خودکار امن تنظیم شد (ارتقاء خودکار از مدل‌های Lite یا غیرصوتی به Gemini Helium).'
          : `مدل استودیو روی «${modelLabel}» (${nextThinking}) ذخیره شد.`,
      );
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات مدل صوتی.');
    } finally {
      setBusyAction(null);
    }
  };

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
      const isSameTrack = selectedTrackKey === trackKey;
      const requestedModel = studioModelPref && studioModelPref !== 'auto' ? studioModelPref : undefined;
      const job = await startStudioJob({
        trackKey,
        mode: opts?.mode || 'full',
        forceReprocess: opts?.forceReprocess,
        targetRange: opts?.targetRange,
        preserveManualCorrections: true,
        ...(requestedModel ? { requestedModel } : {}),
        ...(isSameTrack ? { requestedLanguage: selectedLang, languageLocked: langLocked } : {}),
      });
      setLiveJob(job);
      setMonitoredJobId(job.jobId);
      setStreamEpoch((e) => e + 1);
      flashNotice('info', `پردازش «${job.title}» با مدل ${job.modelUsed} آغاز شد.`);
      if (!isSameTrack) {
        await openTrackStudio(trackKey, true);
      }
      await loadDashboardAndDiscovery();
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'خطا در شروع پردازش.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveDraft = async (): Promise<boolean> => {
    if (!selectedTrackKey) return false;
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
      // Update context in-place so playback position & audio element are NEVER reset on save!
      setTrackContext((prev) =>
        prev
          ? {
              ...prev,
              validation: res.validation,
              rag:
                res.rag ??
                (prev.rag
                  ? {
                      ...prev.rag,
                      draftSegments: res.draftSegments,
                      draftStatus: res.draftStatus,
                      versions: res.versions,
                    }
                  : buildFallbackRag(prev, {
                      draftSegments: res.draftSegments,
                      draftStatus: res.draftStatus,
                      versions: res.versions,
                    })),
            }
          : prev,
      );
      void loadDashboardAndDiscovery();
      flashNotice(
        'success',
        `پیش‌نویس (${res.draftSegments.length.toLocaleString('fa-IR')} خط) ذخیره شد${!res.validation.canPublish ? ` · ${res.validation.invalidCount} خطا نیازمند اصلاح` : ''}.`,
      );
      return true;
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'خطا در ذخیره پیش‌نویس.');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleAcousticRealign = async () => {
    if (!selectedTrackKey) return;
    if (hasUnsavedChanges) {
      flashNotice('info', 'ابتدا تغییرات دستی فعلی را ذخیره کنید.');
      return;
    }
    setBusyAction('realign');
    try {
      const res = await realignTrackAcoustic(selectedTrackKey);
      setEditedSegments(res.draftSegments);
      setValidation(res.validation);
      setTrackContext((prev) =>
        prev
          ? {
              ...prev,
              validation: res.validation,
              rag: prev.rag
                ? {
                    ...prev.rag,
                    draftSegments: res.draftSegments,
                    acousticSummary: res.acousticSummary,
                  }
                : buildFallbackRag(prev, {
                    draftSegments: res.draftSegments,
                    acousticSummary: res.acousticSummary,
                    draftStatus: 'awaiting_review',
                  }),
            }
          : prev,
      );
      flashNotice('success', 'هم‌ترازی صوتی بدون مصرف Gemini انجام شد.');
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
      // Save first whenever there are unsaved changes OR the track has no persisted RAG draft yet
      const needsSaveBeforeApprove =
        hasUnsavedChanges ||
        !trackContext?.rag ||
        (trackContext.rag.draftSegments?.length || 0) === 0;
      if (needsSaveBeforeApprove) {
        const saved = await saveTrackDraft({
          trackKey: selectedTrackKey,
          segments: editedSegments,
          createSnapshot: true,
        });
        setEditedSegments(saved.draftSegments);
        setValidation(saved.validation);
        setHasUnsavedChanges(false);
        setTrackContext((prev) =>
          prev
            ? {
                ...prev,
                validation: saved.validation,
                rag:
                  saved.rag ??
                  (prev.rag
                    ? {
                        ...prev.rag,
                        draftSegments: saved.draftSegments,
                        draftStatus: saved.draftStatus,
                        versions: saved.versions,
                      }
                    : buildFallbackRag(prev, {
                        draftSegments: saved.draftSegments,
                        draftStatus: saved.draftStatus,
                        versions: saved.versions,
                      })),
              }
            : prev,
        );
      }
      const res = await approveTrackDraft(selectedTrackKey);
      setEditedSegments(res.draftSegments);
      setValidation(res.validation);
      setTrackContext((prev) =>
        prev
          ? {
              ...prev,
              validation: res.validation,
              rag:
                res.rag ??
                (prev.rag
                  ? {
                      ...prev.rag,
                      draftSegments: res.draftSegments,
                      draftStatus: res.draftStatus,
                      versions: res.versions,
                    }
                  : buildFallbackRag(prev, {
                      draftSegments: res.draftSegments,
                      draftStatus: res.draftStatus,
                      versions: res.versions,
                    })),
            }
          : prev,
      );
      void loadDashboardAndDiscovery();
      flashNotice('success', 'پیش‌نویس تأیید شد؛ آماده انتشار در کاتالوگ.');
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
      const res = await rejectTrackDraft(selectedTrackKey);
      setTrackContext((prev) =>
        prev
          ? {
              ...prev,
              rag:
                res.rag ??
                (prev.rag
                  ? { ...prev.rag, draftStatus: 'rejected' }
                  : buildFallbackRag(prev, { draftStatus: 'rejected', draftSegments: editedSegments })),
            }
          : prev,
      );
      void loadDashboardAndDiscovery();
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
      let currentStatus = trackContext?.rag?.draftStatus || 'none';
      const needsSaveBeforePublish =
        hasUnsavedChanges ||
        !trackContext?.rag ||
        (trackContext.rag.draftSegments?.length || 0) === 0;

      if (needsSaveBeforePublish) {
        const saved = await saveTrackDraft({
          trackKey: selectedTrackKey,
          segments: editedSegments,
          createSnapshot: true,
        });
        setEditedSegments(saved.draftSegments);
        setValidation(saved.validation);
        setHasUnsavedChanges(false);
        currentStatus = saved.draftStatus;
        setTrackContext((prev) =>
          prev
            ? {
                ...prev,
                validation: saved.validation,
                rag:
                  saved.rag ??
                  (prev.rag
                    ? {
                        ...prev.rag,
                        draftSegments: saved.draftSegments,
                        draftStatus: saved.draftStatus,
                        versions: saved.versions,
                      }
                    : buildFallbackRag(prev, {
                        draftSegments: saved.draftSegments,
                        draftStatus: saved.draftStatus,
                        versions: saved.versions,
                      })),
              }
            : prev,
        );
      }

      if (currentStatus !== 'approved') {
        const approved = await approveTrackDraft(selectedTrackKey);
        setEditedSegments(approved.draftSegments);
        setValidation(approved.validation);
        setTrackContext((prev) =>
          prev
            ? {
                ...prev,
                validation: approved.validation,
                rag:
                  approved.rag ??
                  (prev.rag
                    ? {
                        ...prev.rag,
                        draftSegments: approved.draftSegments,
                        draftStatus: approved.draftStatus,
                        versions: approved.versions,
                      }
                    : buildFallbackRag(prev, {
                        draftSegments: approved.draftSegments,
                        draftStatus: approved.draftStatus,
                        versions: approved.versions,
                      })),
              }
            : prev,
        );
      }

      const res = await publishTrackLyrics(selectedTrackKey);
      setTrackContext((prev) =>
        prev
          ? {
              ...prev,
              liveLyrics: res.publishedEntry,
              rag:
                res.rag ??
                (prev.rag
                  ? {
                      ...prev.rag,
                      draftStatus: res.draftStatus,
                      versions: res.versions,
                    }
                  : buildFallbackRag(prev, {
                      draftSegments: editedSegments,
                      draftStatus: res.draftStatus,
                      versions: res.versions,
                    })),
            }
          : prev,
      );
      void loadDashboardAndDiscovery();
      onCatalogChanged?.();
      flashNotice(
        'success',
        `متن منتشر شد (${res.publishedEntry.syncedLines?.length || 0} خط${res.backupCreated ? ' · بکاپ نسخه قبل ذخیره شد' : ''}).`,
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
      flashNotice('success', 'متن نوا به نسخه انتخاب‌شده بازگردانی شد.');
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : 'خطا در بازگردانی نسخه.');
    } finally {
      setBusyAction(null);
    }
  };

  const reviewCount = useMemo(
    () =>
      editedSegments.filter(
        (s) =>
          s.status === 'uncertain' ||
          s.reviewCategory === 'uncertain' ||
          s.reviewCategory === 'conflicting' ||
          s.reviewCategory === 'invalid' ||
          Boolean(s.unintelligible),
      ).length,
    [editedSegments],
  );

  const jobIsActive = isRunningJob(liveJob);
  const detectedLang = trackContext?.rag?.detectedLanguage || liveJob?.detectedLanguage;
  const detectedLangConf = trackContext?.rag?.languageConfidence ?? liveJob?.languageConfidence;
  const detectedLangUncertain = Boolean(trackContext?.rag?.languageUncertain ?? liveJob?.languageUncertain);

  return (
    <div className="space-y-5" dir="rtl">
      {/* Minimal Studio Summary Strip */}
      {dashboard ? (
        <AdminStatStrip
          cols={4}
          items={[
            {
              label: 'نیازمند متن یا زمان‌بندی',
              value: (
                dashboard.missingLyricsCount +
                dashboard.missingTimestampsCount +
                dashboard.incompleteTimestampsCount
              ).toLocaleString('fa-IR'),
              hint: `بدون متن ${dashboard.missingLyricsCount} · ساده ${dashboard.missingTimestampsCount} · ناقص ${dashboard.incompleteTimestampsCount}`,
              tone: 'warning',
            },
            {
              label: 'در انتظار بازبینی',
              value: dashboard.awaitingReviewCount.toLocaleString('fa-IR'),
              hint: `تأییدشده ${dashboard.approvedCount} · منتشرشده ${dashboard.publishedByAiCount}`,
              tone: dashboard.awaitingReviewCount > 0 ? 'accent' : 'default',
            },
            {
              label: 'تکمیل‌شده',
              value: dashboard.completeCount.toLocaleString('fa-IR'),
              hint: `از ${dashboard.totalTracks.toLocaleString('fa-IR')} نوا`,
            },
            {
              label: 'مدل صوتی فعال',
              value: dashboard.geminiConfigured ? dashboard.activeModel : 'بدون کلید API',
              hint: dashboard.geminiConfigured
                ? dashboard.audioModelAutoUpgraded
                  ? `ارتقاء خودکار از ${dashboard.configuredGlobalModel || 'flash-lite'}`
                  : `تفکر: ${dashboard.studioThinkingLevel || 'medium'}`
                : 'نیازمند GEMINI_API_KEY',
              tone: dashboard.geminiConfigured ? 'accent' : 'danger',
            },
          ]}
        />
      ) : null}

      {/* Studio Audio Model Selector (separate from fast flash-lite title translation) */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface)] text-xs">
        <div className="flex flex-wrap items-center gap-2 text-[var(--kh-text-secondary)]">
          <Sparkles size={13} className="text-[var(--kh-accent)] shrink-0" />
          <span className="font-semibold text-[var(--kh-text-primary)]">مدل استخراج صوتی:</span>
          {dashboard?.audioModelAutoUpgraded ? (
            <span className="text-amber-300">
              تنظیم عمومی روی <span className="kh-ltr font-mono">{dashboard.configuredGlobalModel}</span> بود و در حالت خودکار به <span className="kh-ltr font-mono">gemini-helium</span> ارتقاء یافت.
            </span>
          ) : studioModelPref === 'gpt-6.3-astra' ? (
            <span className="text-sky-300">
              مدل OpenAI انتخاب شده است (در نظر داشته باشید سرور فعلی OmniAI ورودی صوتی مستقیم را برای <span className="kh-ltr font-mono">gpt-6.3-astra</span> نمی‌پذیرد).
            </span>
          ) : studioModelPref === 'gemini-3.5-flash-lite' ? (
            <span className="text-emerald-300">
              <span className="kh-ltr font-mono">gemini-3.5-flash-lite</span> فعال است — همراه با تفکر عمیق (<span className="kh-ltr font-mono">high</span>)، پروتکل تخصصی فارسی/عربی/ترکی/آذری و کنترل هوشمند نرخ درخواست (ضد ۴۲۹).
            </span>
          ) : (
            <span className="text-[var(--kh-text-muted)]">
              شامل <span className="kh-ltr font-mono">gemini-3.5-flash-lite</span> (تفکر بالا + ضد ریت‌لیمیت)، <span className="kh-ltr font-mono">gemini-3.5-transcribe</span> و تمام مدل‌های فعال پنل هوش مصنوعی.
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="انتخاب مدل استخراج صوتی"
            value={studioModelPref}
            disabled={busyAction === 'model' || jobIsActive}
            onChange={(e) => {
              const next = e.target.value;
              void handleStudioModelChange(next, studioThinkingPref);
            }}
            className={`${adminSelectClass} !py-1 !text-xs`}
          >
            <option value="auto">خودکار (پیروی از تنظیم عمومی)</option>
            {audioModelOptions.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id === 'gemini-3.5-flash-lite'
                  ? `${m.label} — تفکر بالا + ضد ریت‌لیمیت`
                  : `${m.label}${m.badge ? ` (${m.badge})` : ''}`}
              </option>
            ))}
          </select>
          <select
            aria-label="انتخاب سطح تفکر صوتی"
            value={studioThinkingPref}
            disabled={busyAction === 'model' || jobIsActive}
            onChange={(e) => {
              const next = e.target.value as 'low' | 'medium' | 'high';
              void handleStudioModelChange(studioModelPref, next);
            }}
            className={`${adminSelectClass} !py-1 !text-xs`}
          >
            <option value="low">تفکر: کم</option>
            <option value="medium">تفکر: متوسط (پیشنهادی)</option>
            <option value="high">تفکر: بالا</option>
          </select>
          <AdminButton
            size="sm"
            variant="secondary"
            onClick={() => {
              setRulesModalOpen(true);
              void loadAdaptiveRules(rulesLangFilter);
            }}
            title="مشاهده و مدیریت اصلاحات واژگانی که استودیو از ویرایش‌های دستی شما یاد گرفته است"
          >
            <BookOpen size={13} />
            حافظه یادگیری
          </AdminButton>
        </div>
      </div>

      {notice ? (
        <div
          className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-[var(--kh-radius-md)] border text-xs ${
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
            className="text-[11px] opacity-75 hover:opacity-100 cursor-pointer shrink-0"
          >
            بستن
          </button>
        </div>
      ) : null}

      {/* Compact Single-Line Job Bar + Collapsible Advanced Diagnostics */}
      {liveJob ? (
        <div className="rounded-[var(--kh-radius-lg)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface)] px-4 py-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs min-w-0">
              {jobIsActive ? <Loader2 size={13} className="animate-spin text-[var(--kh-accent)] shrink-0" /> : null}
              <span className="font-semibold text-[var(--kh-text-primary)] truncate">{liveJob.title}</span>
              <span className="text-[var(--kh-text-muted)]">·</span>
              <span className={jobIsActive ? 'text-[var(--kh-accent-hover)]' : 'text-[var(--kh-text-secondary)]'}>
                {liveJob.stageLabel}
              </span>
              {liveJob.totalChunks > 0 ? (
                <>
                  <span className="text-[var(--kh-text-muted)]">·</span>
                  <span className="text-[var(--kh-text-muted)] tabular-nums">
                    قطعه {liveJob.chunksCompleted}/{liveJob.totalChunks}
                  </span>
                </>
              ) : null}
            </div>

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
                  <Pause size={12} /> توقف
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
                  <Play size={12} /> ادامه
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
                  <Square size={12} /> لغو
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
                  <RotateCcw size={12} /> تلاش مجدد
                </AdminButton>
              ) : null}
              <button
                type="button"
                onClick={() => setShowDiagnostics((v) => !v)}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-[var(--kh-text-muted)] hover:text-[var(--kh-text-primary)] cursor-pointer"
              >
                <span>جزئیات فنی</span>
                {showDiagnostics ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
              </button>
            </div>
          </div>

          {liveJob.errorMessage || liveJob.recoverableError ? (
            <div className="flex items-start gap-2 text-xs text-red-300 pt-1">
              <AlertCircle size={13} className="shrink-0 mt-0.5" />
              <span>{liveJob.errorMessage || liveJob.recoverableError}</span>
            </div>
          ) : null}

          {showDiagnostics ? (
            <div className="pt-3 border-t border-[var(--kh-border-subtle)] space-y-3 text-[11px]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--kh-text-secondary)] tabular-nums">
                <span>مدل: <strong className="kh-ltr">{liveJob.modelUsed}</strong></span>
                <span>·</span>
                <span>تفکر: <strong className="kh-ltr">{liveJob.thinkingLevel}</strong></span>
                <span>·</span>
                <span>فراخوانی‌ها: {liveJob.totalGeminiCalls}</span>
                {typeof liveJob.totalTokens === 'number' && liveJob.totalTokens > 0 ? (
                  <>
                    <span>·</span>
                    <span>توکن کل: {liveJob.totalTokens.toLocaleString('en-US')}</span>
                  </>
                ) : null}
                <span>·</span>
                <span>تخمین هزینه: ${liveJob.estimatedTotalCostUsd.toFixed(4)}</span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="space-y-1 max-h-40 overflow-y-auto custom-scrollbar">
                  <div className="font-semibold text-[var(--kh-text-primary)] mb-1">رویدادهای پردازش</div>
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
                      <span className="text-[10px] text-[var(--kh-text-muted)] kh-ltr shrink-0 tabular-nums">
                        {new Date(lg.at).toLocaleTimeString('fa-IR')}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="space-y-1 max-h-40 overflow-y-auto custom-scrollbar">
                  <div className="font-semibold text-[var(--kh-text-primary)] mb-1">
                    ردیابی درخواست‌ها ({liveJob.geminiRequests.length})
                  </div>
                  {liveJob.geminiRequests.length === 0 ? (
                    <div className="text-[var(--kh-text-muted)]">درخواستی ثبت نشده است.</div>
                  ) : (
                    liveJob.geminiRequests.map((tr) => (
                      <div key={tr.id} className="flex items-center justify-between gap-2 text-[var(--kh-text-secondary)] kh-ltr tabular-nums">
                        <span className="truncate">
                          {tr.pass} #{(tr.chunkIndex ?? 0) + 1} · {tr.status}
                        </span>
                        <span className="shrink-0">
                          {tr.audioDurationSec}s · {tr.durationMs}ms
                          {typeof tr.totalTokens === 'number' && tr.totalTokens > 0
                            ? ` · ${tr.totalTokens} tok`
                            : ''}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Focused Track Studio Workspace */}
      {selectedTrackKey ? (
        <AdminSection
          title={trackContext ? trackContext.track.title : 'در حال بارگذاری…'}
          description={
            trackContext
              ? `${trackContext.track.artist} · ${Math.floor(resolvedDurationMs / 60000)}:${String(
                  Math.floor((resolvedDurationMs % 60000) / 1000),
                ).padStart(2, '0')}`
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
                  {editedSegments.length > 0 ? 'پردازش مجدد' : 'استخراج هوشمند'}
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
                  title="استخراج تازه بدون استفاده از کش قطعات"
                >
                  <RefreshCw size={13} />
                  بدون کش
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
                  بستن
                </AdminButton>
              </div>
            ) : null
          }
        >
          {loadingContext || !trackContext ? (
            <AdminLoadingState label="در حال آماده‌سازی فایل صوتی و متن نوا…" />
          ) : (
            <div className="space-y-4">
              {/* Language Detection & Operator Lock Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--kh-border-subtle)] text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Globe size={14} className="text-[var(--kh-accent)] shrink-0" />
                  <span className="text-[var(--kh-text-muted)]">زبان تشخیص‌داده‌شده:</span>
                  {detectedLang ? (
                    <span className={`font-semibold ${detectedLangUncertain ? 'text-amber-300' : 'text-[var(--kh-text-primary)]'}`}>
                      {LYRICS_LANGUAGE_LABELS_FA[detectedLang]}
                      {typeof detectedLangConf === 'number' && detectedLangConf > 0 ? (
                        <span className="text-[var(--kh-text-muted)] font-normal mr-1 tabular-nums">
                          ({Math.round(detectedLangConf * 100)}٪)
                        </span>
                      ) : null}
                    </span>
                  ) : (
                    <span className="text-[var(--kh-text-muted)]">هنوز پردازش نشده</span>
                  )}
                  {detectedLangUncertain && detectedLang && detectedLang !== 'unknown' ? (
                    <span className="inline-flex items-center gap-1 text-[11px] text-amber-300">
                      <AlertTriangle size={12} />
                      قطعیت پایین — لطفاً بررسی یا قفل کنید
                    </span>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="studio-lang-select" className="text-[var(--kh-text-muted)]">
                    زبان رونویسی:
                  </label>
                  <select
                    id="studio-lang-select"
                    value={selectedLang}
                    disabled={busyAction === 'lang' || jobIsActive}
                    onChange={(e) => {
                      const next = e.target.value as TrackLanguageSelection;
                      void handleLanguageChange(next, next !== 'auto');
                    }}
                    className={`${adminSelectClass} !py-1 !text-xs`}
                  >
                    {LANG_OPTIONS.map((code) => (
                      <option key={code} value={code}>
                        {LYRICS_LANGUAGE_NATIVE_LABELS[code]}
                      </option>
                    ))}
                  </select>

                  {selectedLang !== 'auto' ? (
                    <button
                      type="button"
                      disabled={busyAction === 'lang' || jobIsActive}
                      onClick={() => void handleLanguageChange(selectedLang, !langLocked)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[var(--kh-radius-sm)] border text-[11px] cursor-pointer transition-colors ${
                        langLocked
                          ? 'border-[var(--kh-border-accent)] bg-[var(--kh-accent-soft)] text-[var(--kh-accent-hover)]'
                          : 'border-[var(--kh-border-subtle)] text-[var(--kh-text-muted)] hover:text-white'
                      }`}
                      title="جلوگیری از ترجمه خودکار یا تغییر زبان هنگام پردازش"
                    >
                      {langLocked ? <Lock size={11} /> : <Unlock size={11} />}
                      <span>{langLocked ? 'قفل‌شده' : 'آزاد'}</span>
                    </button>
                  ) : null}
                </div>
              </div>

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
                onJumpNextReview={handleJumpNextReview}
                reviewCount={reviewCount}
              />

              <InlineSubtitleSearchPanel
                trackKey={trackContext.track.trackKey}
                trackTitle={trackContext.track.title}
                trackArtist={trackContext.track.artist}
                durationSec={trackContext.track.durationSec}
                langHint={selectedLang}
                onDraftImported={({ draftSegments, validation: nextVal, message }) => {
                  setEditedSegments(draftSegments);
                  if (nextVal) setValidation(nextVal);
                  setHasUnsavedChanges(false);
                  setTrackContext((prev) =>
                    prev
                      ? {
                          ...prev,
                          validation: nextVal || prev.validation,
                          rag: prev.rag
                            ? {
                                ...prev.rag,
                                draftSegments,
                                draftStatus: 'awaiting_review',
                              }
                            : buildFallbackRag(prev, {
                                draftSegments,
                                draftStatus: 'awaiting_review',
                              }),
                        }
                      : prev,
                  );
                  flashNotice('success', message);
                  void loadDashboardAndDiscovery();
                }}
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
                actionNotice={notice}
                trackLanguage={selectedLang}
                languageLocked={langLocked}
                onNotice={flashNotice}
                onDismissNotice={() => setNotice(null)}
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

      {/* Clean Discovery Queue */}
      <AdminSection
        title="صف نواها"
        description="انتخاب نوا برای استخراج متن یا بازبینی و همگام‌سازی"
        actions={
          <AdminButton
            size="sm"
            variant="ghost"
            onClick={() => void loadDashboardAndDiscovery()}
            disabled={loadingDiscovery}
          >
            <RefreshCw size={13} className={loadingDiscovery ? 'animate-spin' : ''} />
            بروزرسانی
          </AdminButton>
        }
      >
        <div className="space-y-4">
          {/* Interactive Segmented Filter Tabs */}
          <div className="flex flex-wrap gap-x-5 gap-y-2 border-b border-[var(--kh-border-subtle)]">
            {(
              [
                { id: 'missing_lyrics', label: 'بدون متن', count: discovery?.counts.missing_lyrics },
                { id: 'missing_timestamps', label: 'بدون زمان‌بندی', count: discovery?.counts.missing_timestamps },
                { id: 'incomplete_timestamps', label: 'ناقص', count: discovery?.counts.incomplete_timestamps },
                { id: 'awaiting_review', label: 'در انتظار بازبینی', count: discovery?.counts.awaiting_review },
                { id: 'failed', label: 'ناموفق', count: discovery?.counts.failed },
                { id: 'complete', label: 'تکمیل‌شده', count: discovery?.counts.complete },
                { id: 'all', label: 'همه', count: discovery?.counts.all },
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
                  className={`inline-flex items-center gap-1.5 pb-2.5 text-xs border-b-2 transition-colors cursor-pointer ${
                    active
                      ? 'border-[var(--kh-accent)] text-[var(--kh-text-primary)] font-semibold'
                      : 'border-transparent text-[var(--kh-text-muted)] hover:text-[var(--kh-text-secondary)]'
                  }`}
                >
                  <span>{f.label}</span>
                  {typeof f.count === 'number' ? (
                    <span className="text-[11px] opacity-70 tabular-nums">
                      {f.count.toLocaleString('fa-IR')}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search
                size={14}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--kh-text-muted)] pointer-events-none"
              />
              <input
                type="text"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="جستجو عنوان، مداح یا شناسه…"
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
              <option value="default">اولویت پیش‌فرض</option>
              <option value="recent_processed">اخیراً پردازش‌شده</option>
              <option value="duration_asc">کوتاه‌ترین</option>
              <option value="duration_desc">طولانی‌ترین</option>
              <option value="artist">نام مداح</option>
              <option value="title">عنوان</option>
            </select>
          </div>

          {loadingDiscovery && !discovery ? (
            <AdminLoadingState label="در حال بررسی کاتالوگ…" />
          ) : !discovery || discovery.items.length === 0 ? (
            <AdminEmptyState
              icon={<FileAudio size={26} />}
              title="نوایی یافت نشد"
              description="فیلتر یا عبارت جستجو را تغییر دهید."
            />
          ) : (
            <>
              <div className="divide-y divide-[var(--kh-border-subtle)]">
                {discovery.items.map((item: DiscoveryTrackItem) => {
                  const catInfo = categoryShortLabel(item.category);
                  const isCurrentlySelected = selectedTrackKey === item.trackKey;
                  const isJobForThis = liveJob?.trackKey === item.trackKey && isRunningJob(liveJob);
                  const langLabel = item.detectedLanguage
                    ? LYRICS_LANGUAGE_SHORT_LABELS[item.detectedLanguage]
                    : null;

                  return (
                    <div
                      key={item.trackKey}
                      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 py-3 px-2 transition-colors ${
                        isCurrentlySelected ? 'bg-[var(--kh-accent-soft)]/45' : 'hover:bg-white/[0.02]'
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5 flex-1">
                        <div className="font-semibold text-sm text-[var(--kh-text-primary)] truncate">
                          {item.title}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--kh-text-muted)]">
                          <span>{item.artist}</span>
                          <span>·</span>
                          <span className="kh-ltr tabular-nums">
                            {Math.floor(item.durationSec / 60)}:{String(item.durationSec % 60).padStart(2, '0')}
                          </span>
                          <span>·</span>
                          <span className={catInfo.cls}>{catInfo.label}</span>
                          {langLabel ? (
                            <>
                              <span>·</span>
                              <span
                                className={`font-mono text-[11px] kh-ltr ${
                                  item.languageUncertain ? 'text-amber-300' : 'text-[var(--kh-text-secondary)]'
                                }`}
                              >
                                {langLabel}
                                {item.languageLocked ? '🔒' : ''}
                              </span>
                            </>
                          ) : null}
                          {item.draftStatus !== 'none' ? (
                            <>
                              <span>·</span>
                              <span className="text-[var(--kh-text-secondary)]">{item.draftStatus}</span>
                            </>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <AdminButton
                          size="sm"
                          variant="secondary"
                          onClick={() => void openTrackStudio(item.trackKey)}
                        >
                          <Wrench size={12} />
                          بازبینی
                        </AdminButton>

                        <AdminButton
                          size="sm"
                          variant={item.lyricsStatus === 'plain' ? 'secondary' : 'primary'}
                          disabled={jobIsActive || Boolean(busyAction) || isJobForThis}
                          onClick={() => void handleStartJob(item.trackKey, { mode: 'full' })}
                        >
                          {isJobForThis ? (
                            <Loader2 size={12} className="animate-spin" />
                          ) : item.lyricsStatus === 'plain' ? (
                            <Activity size={12} />
                          ) : (
                            <Sparkles size={12} />
                          )}
                          {isJobForThis ? 'در حال اجرا…' : item.lyricsStatus === 'plain' ? 'همگام‌سازی' : 'شروع AI'}
                        </AdminButton>
                      </div>
                    </div>
                  );
                })}
              </div>

              {discovery.totalPages > 1 ? (
                <div className="flex items-center justify-between text-xs text-[var(--kh-text-muted)] pt-2 border-t border-[var(--kh-border-subtle)]">
                  <span className="tabular-nums">
                    صفحه {discovery.page.toLocaleString('fa-IR')} از{' '}
                    {discovery.totalPages.toLocaleString('fa-IR')} ({discovery.total.toLocaleString('fa-IR')})
                  </span>
                  <div className="flex items-center gap-1.5">
                    <AdminButton
                      size="sm"
                      variant="ghost"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      <ChevronRight size={14} /> قبلی
                    </AdminButton>
                    <AdminButton
                      size="sm"
                      variant="ghost"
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

      <AdminModal
        open={rulesModalOpen}
        onClose={() => setRulesModalOpen(false)}
        title="حافظه یادگیری واژگانی"
        subtitle="قوانین کوتاه (۱ تا ۴ کلمه) که استودیو به‌صورت خودکار از ویرایش‌های دستی شما برای همان زبان یاد گرفته است. متن کامل نواها هرگز بین ترک‌ها منتقل نمی‌شود."
      >
        <div className="space-y-3" dir="rtl">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <select
              aria-label="فیلتر زبان حافظه یادگیری"
              value={rulesLangFilter}
              onChange={(e) => {
                const next = e.target.value as 'all' | 'fa' | 'ar' | 'tr' | 'az';
                setRulesLangFilter(next);
                void loadAdaptiveRules(next);
              }}
              className={`${adminSelectClass} !py-1 !text-xs`}
            >
              <option value="all">همه زبان‌ها</option>
              <option value="fa">فارسی (FA)</option>
              <option value="ar">عربی (AR)</option>
              <option value="tr">ترکی استانبولی (TR)</option>
              <option value="az">ترکی آذری (AZ)</option>
            </select>
            <AdminButton
              size="sm"
              variant="ghost"
              disabled={loadingRules}
              onClick={() => void loadAdaptiveRules(rulesLangFilter)}
            >
              <RefreshCw size={12} className={loadingRules ? 'animate-spin' : ''} />
              بروزرسانی
            </AdminButton>
          </div>

          {loadingRules ? (
            <AdminLoadingState label="در حال بارگذاری قوانین…" />
          ) : adaptiveRules.length === 0 ? (
            <AdminEmptyState
              title="هنوز قانونی ثبت نشده است"
              description="هر زمان خطای املایی یا نیم‌فاصله یک کلمه را دستی اصلاح و ذخیره کنید، استودیو آن را برای پردازش‌های بعدی همان زبان به خاطر می‌سپارد."
            />
          ) : (
            <div className="max-h-96 overflow-y-auto divide-y divide-[var(--kh-border-subtle)] rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)]">
              {adaptiveRules.map((rule) => (
                <div
                  key={rule.id}
                  className={`flex items-center justify-between gap-3 px-3 py-2.5 text-xs ${
                    rule.enabled ? '' : 'opacity-50'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-[var(--adm-bg-elevated)] text-[var(--kh-text-muted)]">
                        {LYRICS_LANGUAGE_SHORT_LABELS[rule.lang] || rule.lang}
                      </span>
                      <span className="line-through text-red-300/85 break-words">{rule.wrong}</span>
                      <span className="text-[var(--kh-text-muted)]">←</span>
                      <span className="text-emerald-300 font-semibold break-words">{rule.right}</span>
                    </div>
                    <div className="text-[11px] text-[var(--kh-text-muted)] tabular-nums">
                      تکرار: {rule.count.toLocaleString('fa-IR')} · نواها:{' '}
                      {(rule.trackKeys?.length || 1).toLocaleString('fa-IR')}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <AdminButton
                      size="sm"
                      variant="ghost"
                      disabled={busyRuleId === rule.id}
                      onClick={() => void handleToggleRule(rule)}
                      title={rule.enabled ? 'غیرفعال کردن قانون' : 'فعال کردن قانون'}
                    >
                      <Power size={13} className={rule.enabled ? 'text-emerald-300' : 'text-[var(--kh-text-muted)]'} />
                    </AdminButton>
                    <AdminButton
                      size="sm"
                      variant="ghost"
                      disabled={busyRuleId === rule.id}
                      onClick={() => void handleDeleteRule(rule.id)}
                      title="حذف کامل قانون"
                    >
                      <Trash2 size={13} className="text-red-300" />
                    </AdminButton>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </AdminModal>
    </div>
  );
}
