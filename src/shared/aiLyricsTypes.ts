/**
 * Shared types for Khime AI Lyrics Studio.
 * Used across server processing engines, API routes, and Admin Studio UI.
 */

export type DiscoveryCategory =
  | 'missing_lyrics'
  | 'missing_timestamps'
  | 'incomplete_timestamps'
  | 'complete';

export type LyricsStudioJobState =
  | 'DISCOVERED'
  | 'READY'
  | 'QUEUED'
  | 'DOWNLOADING_AUDIO'
  | 'ANALYZING_AUDIO'
  | 'EXTRACTING_LYRICS'
  | 'ALIGNING_TIMESTAMPS'
  | 'VALIDATING'
  | 'AWAITING_REVIEW'
  | 'APPROVED'
  | 'PUBLISHED'
  | 'FAILED'
  | 'CANCELLED';

export type SegmentRecognitionStatus =
  | 'recognized'
  | 'uncertain'
  | 'instrumental'
  | 'manually_corrected'
  | 'approved';

export type SegmentOriginStage =
  | 'raw_ai'
  | 'validated'
  | 'manually_corrected'
  | 'approved';

export type AlignmentSource =
  | 'acoustic_onset_snapped'
  | 'acoustic_region_dp'
  | 'estimated_drift_corrected'
  | 'manual';

export type ValidationReviewCategory =
  | 'high_confidence'
  | 'needs_review'
  | 'uncertain'
  | 'conflicting'
  | 'invalid';

export type SegmentLanguageCode = 'fa' | 'ar' | 'tr' | 'az' | 'mixed' | 'unknown';
export type TrackLanguageSelection = 'auto' | 'fa' | 'ar' | 'tr' | 'az';

export const LYRICS_LANGUAGE_LABELS_FA: Record<SegmentLanguageCode | 'auto', string> = {
  auto: 'تشخیص خودکار',
  fa: 'فارسی',
  ar: 'عربی',
  tr: 'ترکی استانبولی',
  az: 'ترکی آذربایجانی',
  mixed: 'ترکیبی (چندزبانه)',
  unknown: 'نامشخص',
};

export const LYRICS_LANGUAGE_SHORT_LABELS: Record<SegmentLanguageCode | 'auto', string> = {
  auto: 'AUTO',
  fa: 'FA',
  ar: 'AR',
  tr: 'TR',
  az: 'AZ',
  mixed: 'MIX',
  unknown: '?',
};

export const LYRICS_LANGUAGE_NATIVE_LABELS: Record<TrackLanguageSelection, string> = {
  auto: 'خودکار (Auto)',
  fa: 'فارسی (FA)',
  ar: 'العربية (AR)',
  tr: 'Türkçe (TR)',
  az: 'Azərbaycan dili (AZ)',
};

export interface TranscriptionCandidate {
  id: string;
  text: string;
  source: 'pass1' | 'pass2' | 'secondary_transcribe' | 'manual';
  model?: string;
  confidence: number;
  language?: SegmentLanguageCode;
  disagreementScore?: number;
  note?: string;
  at: number;
}

export interface SegmentWordFlag {
  word: string;
  index: number;
  reason: 'uncertain' | 'conflict' | 'lexicon_hint' | 'orthography';
  note?: string;
  suggestion?: string;
}

export interface WordTimestamp {
  word: string;
  startMs: number;
  endMs: number;
  confidence: number;
  estimated: boolean;
  alignmentSource: AlignmentSource;
  language?: SegmentLanguageCode;
  uncertain?: boolean;
  alternatives?: string[];
}

export interface StudioLyricSegment {
  id: string;
  text: string;
  startMs: number;
  endMs: number;
  confidence: number;
  level: 'word' | 'phrase' | 'line';
  status: SegmentRecognitionStatus;
  origin: SegmentOriginStage;
  alignmentSource: AlignmentSource;
  acousticSupportScore: number;
  estimated: boolean;
  reviewCategory: ValidationReviewCategory;
  uncertainReason?: string;
  unintelligible?: boolean;
  language?: SegmentLanguageCode;
  languageConfidence?: number;
  languageUncertain?: boolean;
  isCodeSwitched?: boolean;
  candidates?: TranscriptionCandidate[];
  wordFlags?: SegmentWordFlag[];
  performer?: string;
  isRepeated?: boolean;
  chunkIndex?: number;
  words?: WordTimestamp[];
  validationIssues?: string[];
}

export interface AudioTechnicalInfo {
  durationMs: number;
  format: string;
  codec: string;
  sampleRate: number;
  channels: number;
  bitRate: number;
  fileSizeBytes: number;
}

export interface AcousticRegion {
  id: string;
  startMs: number;
  endMs: number;
  peakDb: number;
  meanDb: number;
  pauseBeforeMs: number;
  pauseAfterMs: number;
  syllableOnsetsMs: number[];
  kind: 'vocal' | 'quiet_vocal' | 'instrumental_or_gap';
}

export interface AcousticAnalysisSummary {
  durationMs: number;
  noiseFloorDb: number;
  vocalThresholdDb: number;
  leadingSilenceMs: number;
  trailingSilenceMs: number;
  vocalRegionsCount: number;
  instrumentalGapsCount: number;
  vocalCoverageRatio: number;
  regions: AcousticRegion[];
  instrumentalGaps: Array<{ startMs: number; endMs: number }>;
  /** Downsampled RMS envelope [0..1] for UI waveform visualization (max ~240 bars). */
  waveformPeaks: number[];
}

export interface ValidationIssue {
  segmentId?: string;
  segmentIndex?: number;
  code:
    | 'INVALID_RANGE'
    | 'OUT_OF_DURATION'
    | 'OUT_OF_ORDER'
    | 'OVERLAP'
    | 'EMPTY_TEXT'
    | 'SUSPICIOUS_SPEED_FAST'
    | 'SUSPICIOUS_SPEED_SLOW'
    | 'INSTRUMENTAL_BLEED'
    | 'LOW_CONFIDENCE'
    | 'UNCERTAIN_PHRASE'
    | 'ESTIMATED_ALIGNMENT'
    | 'UNEXPLAINED_GAP'
    | 'LANGUAGE_UNCERTAIN'
    | 'SCRIPT_MISMATCH'
    | 'PERSIAN_ORTHOGRAPHY_IN_ARABIC'
    | 'ARABIC_TASHKEEL_MISSING'
    | 'TR_AZ_ORTHOGRAPHY_WARNING'
    | 'TRANSLATION_SUSPECTED'
    | 'CANDIDATE_CONFLICT'
    | 'UNINTELLIGIBLE_AUDIO';
  severity: 'error' | 'warning' | 'info';
  message: string;
}

export interface ValidationSummary {
  valid: boolean;
  canPublish: boolean;
  overallCategory: ValidationReviewCategory;
  totalSegments: number;
  highConfidenceCount: number;
  needsReviewCount: number;
  uncertainCount: number;
  conflictingCount?: number;
  unintelligibleCount?: number;
  languageUncertainCount?: number;
  codeSwitchCount?: number;
  detectedLanguages?: Partial<Record<SegmentLanguageCode, number>>;
  invalidCount: number;
  estimatedCount: number;
  acousticVerifiedCount: number;
  averageConfidence: number;
  averageAcousticSupport: number;
  issues: ValidationIssue[];
}

export interface ProcessingLogEntry {
  id: string;
  at: number;
  stage: LyricsStudioJobState;
  level: 'info' | 'warn' | 'error' | 'success';
  message: string;
  chunkIndex?: number;
}

export interface GeminiRequestTrace {
  id: string;
  at: number;
  pass: string;
  model: string;
  chunkIndex?: number;
  status: 'ok' | 'error' | 'timeout' | 'skipped_cache';
  durationMs: number;
  audioDurationSec: number;
  estimatedCostUsd: number;
  inputTokens?: number;
  outputTokens?: number;
  thoughtTokens?: number;
  cachedTokens?: number;
  totalTokens?: number;
  retryCount?: number;
  error?: string;
}

export type JobProcessingMode =
  | 'full'
  | 'range_reprocess'
  | 'refine_segments'
  | 'recheck_timestamps'
  | 'recheck_uncertain';

export interface LyricsJobRecord {
  jobId: string;
  trackKey: string;
  trackId?: string;
  title: string;
  artist: string;
  album?: string;
  state: LyricsStudioJobState;
  mode: JobProcessingMode;
  modelUsed: string;
  requestedModel?: string;
  thinkingLevel: string;
  preserveManualCorrections: boolean;
  targetRange?: { startMs: number; endMs: number };
  targetSegmentIds?: string[];
  attempts: number;
  maxRetries: number;
  paused: boolean;
  cancelRequested: boolean;
  createdAt: number;
  startedAt?: number;
  updatedAt: number;
  completedAt?: number;
  createdBy: string;
  stageLabel: string;
  currentChunkIndex: number;
  totalChunks: number;
  chunksCompleted: number;
  audioInfo?: AudioTechnicalInfo;
  acousticSummary?: AcousticAnalysisSummary;
  segments: StudioLyricSegment[];
  validation?: ValidationSummary;
  logs: ProcessingLogEntry[];
  geminiRequests: GeminiRequestTrace[];
  estimatedTotalCostUsd: number;
  totalGeminiCalls: number;
  totalInputTokens?: number;
  totalOutputTokens?: number;
  totalThoughtTokens?: number;
  totalCachedTokens?: number;
  totalTokens?: number;
  retryCount?: number;
  requestedLanguage?: TrackLanguageSelection;
  languageLocked?: boolean;
  detectedLanguage?: SegmentLanguageCode;
  languageConfidence?: number;
  languageUncertain?: boolean;
  detectedLanguages?: Partial<Record<SegmentLanguageCode, number>>;
  errorMessage?: string;
  recoverableError?: string;
}

export interface TrackRagManualCorrection {
  id: string;
  segmentId?: string;
  originalText: string;
  correctedText: string;
  startMs: number;
  endMs: number;
  at: number;
  by: string;
  note?: string;
}

export interface LyricsVersionSnapshot {
  versionId: string;
  createdAt: number;
  createdBy: string;
  action: 'ai_draft' | 'manual_edit' | 'approved' | 'published' | 'pre_publish_backup' | 'rollback';
  source: string;
  kind: 'plain' | 'synced';
  text: string;
  rawLrc: string | null;
  syncedLines?: Array<{ time: number; endTime?: number; text: string; isInstrumental?: boolean }>;
  segments?: StudioLyricSegment[];
  jobId?: string;
  modelUsed?: string;
  note?: string;
}

export interface TrackRagMemory {
  version: 1;
  trackKey: string;
  trackId?: string;
  title: string;
  artist: string;
  album?: string;
  durationMs: number;
  audioInfo?: AudioTechnicalInfo;
  acousticSummary?: AcousticAnalysisSummary;
  audioFingerprint?: string;
  cachedRawChunks?: Array<{
    chunkIndex: number;
    startMs: number;
    endMs: number;
    segments: StudioLyricSegment[];
    modelUsed: string;
    extractedAt: number;
  }>;
  draftSegments: StudioLyricSegment[];
  manualCorrections: TrackRagManualCorrection[];
  uncertainPhrases: Array<{
    segmentId: string;
    text: string;
    startMs: number;
    endMs: number;
    reason: string;
    resolved: boolean;
  }>;
  draftStatus: 'none' | 'in_progress' | 'awaiting_review' | 'approved' | 'published' | 'rejected';
  lastJobId?: string;
  lastProcessedAt?: number;
  attemptsCount: number;
  selectedLanguage?: TrackLanguageSelection;
  languageLocked?: boolean;
  detectedLanguage?: SegmentLanguageCode;
  languageConfidence?: number;
  languageUncertain?: boolean;
  detectedLanguages?: Partial<Record<SegmentLanguageCode, number>>;
  codeSwitchSegmentsCount?: number;
  versions: LyricsVersionSnapshot[];
  updatedAt: number;
}

export interface DiscoveryTrackItem {
  trackKey: string;
  trackId?: string;
  mediaAssetId?: string;
  title: string;
  titleEn?: string;
  artist: string;
  album?: string;
  durationSec: number;
  durationMs: number;
  category: DiscoveryCategory;
  lyricsStatus: 'none' | 'plain' | 'synced';
  timestampStatus: 'missing' | 'incomplete' | 'valid';
  timestampIssues: string[];
  processingStatus: LyricsStudioJobState;
  lastProcessedAt: number | null;
  attemptsCount: number;
  draftStatus: TrackRagMemory['draftStatus'];
  lastJobId?: string;
  detectedLanguage?: SegmentLanguageCode;
  languageLocked?: boolean;
  languageUncertain?: boolean;
  hasCover: boolean;
}

export interface StudioDashboardStats {
  totalTracks: number;
  missingLyricsCount: number;
  missingTimestampsCount: number;
  incompleteTimestampsCount: number;
  completeCount: number;
  awaitingReviewCount: number;
  approvedCount: number;
  publishedByAiCount: number;
  failedJobsCount: number;
  activeJobId: string | null;
  activeTrackKey: string | null;
  totalGeminiCalls: number;
  estimatedCostUsd: number;
  geminiConfigured: boolean;
  activeModel: string;
  configuredGlobalModel?: string;
  studioPreferredModel?: string | null;
  studioThinkingLevel?: 'low' | 'medium' | 'high';
  audioModelAutoUpgraded?: boolean;
  availableAudioModels?: Array<{
    id: string;
    label: string;
    description: string;
    defaultThinkingLevel: 'low' | 'medium' | 'high';
    provider?: 'gemini' | 'openai';
    badge?: string;
  }>;
}
