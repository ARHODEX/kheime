import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Crosshair,
  History,
  Layers,
  Merge,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Scissors,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  LYRICS_LANGUAGE_LABELS_FA,
  LYRICS_LANGUAGE_SHORT_LABELS,
  type AcousticAnalysisSummary,
  type LyricsVersionSnapshot,
  type SegmentLanguageCode,
  type StudioLyricSegment,
  type TrackLanguageSelection,
  type TrackRagManualCorrection,
  type TrackRagMemory,
  type TranscriptionCandidate,
  type ValidationSummary,
} from '../../../shared/aiLyricsTypes';
import {
  isLikelyNonPersianForPolish,
  polishPersianOrthography,
} from '../../../shared/persianOrthography';
import { AdminButton, AdminModal } from '../ui/AdminPrimitives';
import { formatMsToTimestamp } from './StudioAudioWaveformPlayer';

export interface StudioLyricsEditorProps {
  trackTitle: string;
  trackKey: string;
  durationMs: number;
  segments: StudioLyricSegment[];
  validation: ValidationSummary | null;
  draftStatus: TrackRagMemory['draftStatus'];
  acousticSummary?: AcousticAnalysisSummary | null;
  manualCorrections: TrackRagManualCorrection[];
  versions: LyricsVersionSnapshot[];
  currentTimeMs: number;
  activeSegmentId: string | null;
  autoFollow: boolean;
  hasUnsavedChanges: boolean;
  busyAction: string | null;
  jobRunning: boolean;
  actionNotice?: { type: 'success' | 'error' | 'info'; message: string } | null;
  trackLanguage?: TrackLanguageSelection;
  languageLocked?: boolean;
  onNotice?: (type: 'success' | 'error' | 'info', message: string) => void;
  onDismissNotice?: () => void;
  onAutoFollowChange: (val: boolean) => void;
  onSelectSegment: (seg: StudioLyricSegment, seekAlso?: boolean) => void;
  onChangeSegments: (next: StudioLyricSegment[]) => void;
  onSaveDraft: () => void;
  onAcousticRealign: () => void;
  onRecheckUncertain: () => void;
  onReprocessRange: (startMs: number, endMs: number) => void;
  onApproveDraft: () => void;
  onRejectDraft: () => void;
  onPublishLyrics: () => void;
  onRollbackVersion: (versionId: string) => void;
}

function getLineDirection(lang?: SegmentLanguageCode, text?: string): 'rtl' | 'ltr' {
  if (lang === 'tr' || lang === 'az') return 'ltr';
  if (lang === 'fa' || lang === 'ar') return 'rtl';
  const raw = String(text || '');
  const latinCount = (raw.match(/[A-Za-zƏəĞğİıÖöŞşÜüÇç]/g) || []).length;
  const arCount = (raw.match(/[\u0600-\u06FF]/g) || []).length;
  return latinCount > arCount ? 'ltr' : 'rtl';
}

function quietSegmentStateLabel(seg: StudioLyricSegment): { text: string; cls: string } {
  if (seg.status === 'instrumental') return { text: 'بی‌کلام', cls: 'text-[var(--kh-text-muted)]' };
  if (seg.reviewCategory === 'invalid') return { text: 'خطا', cls: 'text-red-300 font-semibold' };
  if (seg.reviewCategory === 'conflicting') return { text: 'اختلاف کاندیدا', cls: 'text-orange-300 font-semibold' };
  if (seg.unintelligible) return { text: 'نامفهوم', cls: 'text-amber-300 font-semibold' };
  if (seg.languageUncertain) return { text: 'ابهام زبان', cls: 'text-amber-300' };
  if (seg.status === 'approved') return { text: 'تأییدشده', cls: 'text-emerald-300' };
  if (seg.status === 'manually_corrected') return { text: 'اصلاح دستی', cls: 'text-[var(--kh-accent-hover)]' };
  if (seg.status === 'uncertain' || seg.reviewCategory === 'uncertain') return { text: 'نامطمئن', cls: 'text-amber-300' };
  if (seg.reviewCategory === 'high_confidence') return { text: 'مطمئن', cls: 'text-teal-300/90' };
  return { text: 'بازبینی', cls: 'text-[var(--kh-text-muted)]' };
}

function draftStatusLabel(status: TrackRagMemory['draftStatus']): { label: string; cls: string } {
  switch (status) {
    case 'approved':
      return { label: 'تأییدشده (آماده انتشار)', cls: 'text-emerald-300' };
    case 'published':
      return { label: 'منتشرشده', cls: 'text-[var(--kh-accent-hover)]' };
    case 'awaiting_review':
      return { label: 'در انتظار بازبینی', cls: 'text-amber-300' };
    case 'in_progress':
      return { label: 'در حال پردازش', cls: 'text-sky-300' };
    case 'rejected':
      return { label: 'ردشده', cls: 'text-red-300' };
    default:
      return { label: 'بدون پیش‌نویس', cls: 'text-[var(--kh-text-muted)]' };
  }
}

function candidateSourceLabel(src: TranscriptionCandidate['source']): string {
  switch (src) {
    case 'pass1':
      return 'بازشنوایی ۱';
    case 'pass2':
      return 'بازشنوایی ۲';
    case 'secondary_transcribe':
      return 'مدل دوم';
    case 'manual':
      return 'دستی';
  }
}

export function StudioLyricsEditor({
  trackTitle,
  durationMs,
  segments,
  validation,
  draftStatus,
  acousticSummary,
  manualCorrections,
  versions,
  currentTimeMs,
  activeSegmentId,
  autoFollow,
  hasUnsavedChanges,
  busyAction,
  jobRunning,
  actionNotice,
  trackLanguage,
  languageLocked,
  onNotice,
  onDismissNotice,
  onAutoFollowChange,
  onSelectSegment,
  onChangeSegments,
  onSaveDraft,
  onAcousticRealign,
  onRecheckUncertain,
  onReprocessRange,
  onApproveDraft,
  onRejectDraft,
  onPublishLyrics,
  onRollbackVersion,
}: StudioLyricsEditorProps) {
  const [inspectorTab, setInspectorTab] = useState<'review' | 'versions' | 'rag'>('review');
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);
  const [rollbackTarget, setRollbackTarget] = useState<LyricsVersionSnapshot | null>(null);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const playingSegmentId = useMemo(() => {
    const match = segments.find((s) => currentTimeMs >= s.startMs && currentTimeMs <= s.endMs);
    return match?.id || null;
  }, [segments, currentTimeMs]);

  useEffect(() => {
    if (!autoFollow || !playingSegmentId) return;
    const node = rowRefs.current[playingSegmentId];
    if (node) {
      node.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [autoFollow, playingSegmentId]);

  const updateSeg = (id: string, patch: Partial<StudioLyricSegment>) => {
    onChangeSegments(
      segments.map((s) =>
        s.id === id
          ? {
              ...s,
              ...patch,
              status: patch.status ?? (s.status === 'instrumental' ? 'instrumental' : 'manually_corrected'),
              origin: 'manually_corrected',
              alignmentSource: 'manual',
              estimated: false,
              unintelligible: false,
              uncertainReason: undefined,
            }
          : s,
      ),
    );
  };

  const applyCandidate = (segId: string, candidateText: string) => {
    updateSeg(segId, {
      text: candidateText,
      confidence: 1,
      reviewCategory: 'high_confidence',
    });
  };

  const applyLexiconSuggestion = (seg: StudioLyricSegment, wordIdx: number, suggestion: string) => {
    const parts = seg.text.trim().split(/\s+/);
    if (wordIdx < 0 || wordIdx >= parts.length) return;
    parts[wordIdx] = suggestion;
    updateSeg(seg.id, { text: parts.join(' ') });
  };

  const nudgeTime = (id: string, field: 'startMs' | 'endMs', deltaMs: number) => {
    const seg = segments.find((s) => s.id === id);
    if (!seg) return;
    const maxBound = Math.max(durationMs || 600_000, seg.endMs + 5000);
    if (field === 'startMs') {
      const nextStart = Math.max(0, Math.min(seg.endMs - 200, seg.startMs + deltaMs));
      updateSeg(id, { startMs: nextStart });
    } else {
      const nextEnd = Math.max(seg.startMs + 200, Math.min(maxBound, seg.endMs + deltaMs));
      updateSeg(id, { endMs: nextEnd });
    }
  };

  const splitSegment = (id: string) => {
    const idx = segments.findIndex((s) => s.id === id);
    if (idx < 0) return;
    const seg = segments[idx];
    const span = seg.endMs - seg.startMs;
    if (span < 500) return;
    const splitAt =
      currentTimeMs > seg.startMs + 250 && currentTimeMs < seg.endMs - 250
        ? currentTimeMs
        : Math.round((seg.startMs + seg.endMs) / 2);

    const words = seg.text.trim().split(/\s+/).filter(Boolean);
    const ratio = (splitAt - seg.startMs) / span;
    const wordCut = Math.max(1, Math.min(words.length - 1, Math.round(words.length * ratio)));
    const firstText = words.length > 1 ? words.slice(0, wordCut).join(' ') : seg.text;
    const secondText = words.length > 1 ? words.slice(wordCut).join(' ') : '…';

    const first: StudioLyricSegment = {
      ...seg,
      text: firstText,
      endMs: splitAt,
      status: 'manually_corrected',
      origin: 'manually_corrected',
      alignmentSource: 'manual',
      estimated: false,
    };
    const second: StudioLyricSegment = {
      ...seg,
      id: `seg_split_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      text: secondText,
      startMs: splitAt,
      endMs: seg.endMs,
      status: 'manually_corrected',
      origin: 'manually_corrected',
      alignmentSource: 'manual',
      estimated: false,
    };

    const next = [...segments];
    next.splice(idx, 1, first, second);
    onChangeSegments(next);
  };

  const mergeWithNext = (id: string) => {
    const idx = segments.findIndex((s) => s.id === id);
    if (idx < 0 || idx + 1 >= segments.length) return;
    const a = segments[idx];
    const b = segments[idx + 1];
    const merged: StudioLyricSegment = {
      ...a,
      text: `${a.text.trim()} ${b.text.trim()}`.trim(),
      startMs: Math.min(a.startMs, b.startMs),
      endMs: Math.max(a.endMs, b.endMs),
      status: 'manually_corrected',
      origin: 'manually_corrected',
      alignmentSource: 'manual',
      estimated: false,
    };
    const next = [...segments];
    next.splice(idx, 2, merged);
    onChangeSegments(next);
  };

  const addSegmentAfter = (idx: number) => {
    const prev = idx >= 0 ? segments[idx] : null;
    const nxt = idx + 1 < segments.length ? segments[idx + 1] : null;
    const startMs = prev ? Math.min(prev.endMs, Math.max(0, (durationMs || prev.endMs + 4000) - 500)) : 0;
    const endMs = nxt ? Math.max(startMs + 500, Math.min(nxt.startMs, startMs + 3000)) : startMs + 3000;
    const newSeg: StudioLyricSegment = {
      id: `seg_add_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      text: '',
      startMs,
      endMs,
      confidence: 1,
      level: 'line',
      status: 'manually_corrected',
      origin: 'manually_corrected',
      alignmentSource: 'manual',
      acousticSupportScore: 1,
      estimated: false,
      reviewCategory: 'high_confidence',
    };
    const copy = [...segments];
    copy.splice(idx + 1, 0, newSeg);
    onChangeSegments(copy);
  };

  const deleteSeg = (id: string) => {
    onChangeSegments(segments.filter((s) => s.id !== id));
  };

  const handlePolishPersian = () => {
    if (
      languageLocked &&
      (trackLanguage === 'ar' || trackLanguage === 'tr' || trackLanguage === 'az')
    ) {
      onNotice?.(
        'info',
        'این نوا روی زبان غیرفارسی قفل است؛ اصلاح نیم‌فاصله برای حفظ املای اصلی اجرا نشد.',
      );
      return;
    }

    let changedCount = 0;
    const next = segments.map((s) => {
      if (s.status === 'instrumental') return s;
      if (
        s.language === 'ar' ||
        s.language === 'tr' ||
        s.language === 'az' ||
        s.language === 'mixed'
      ) {
        return s;
      }
      if (isLikelyNonPersianForPolish(s.text)) return s;
      const polished = polishPersianOrthography(s.text);
      if (polished && polished !== s.text.trim()) {
        changedCount += 1;
        return {
          ...s,
          text: polished,
          status: 'manually_corrected' as const,
          origin: 'manually_corrected' as const,
          alignmentSource: 'manual' as const,
          estimated: false,
        };
      }
      return s;
    });

    if (changedCount > 0) {
      onChangeSegments(next);
      onNotice?.(
        'success',
        `نیم‌فاصله و ی/ک در ${changedCount.toLocaleString('fa-IR')} خط فارسی اصلاح شد (برای ثبت نهایی روی «ذخیره» بزنید).`,
      );
    } else {
      onNotice?.('info', 'همه خطوط فارسی از نظر نیم‌فاصله و ی/ک استاندارد هستند.');
    }
  };

  const isLockedNonPersian = Boolean(
    languageLocked && (trackLanguage === 'ar' || trackLanguage === 'tr' || trackLanguage === 'az'),
  );

  const statusInfo = draftStatusLabel(draftStatus);
  const nonInstrumentalCount = segments.filter((s) => s.status !== 'instrumental' && s.text.trim()).length;
  const conflictsCount = validation?.conflictingCount || 0;
  const issuesCount = validation?.issues.filter((i) => i.severity !== 'info').length || 0;

  return (
    <div className="space-y-4">
      {/* Quiet Status Summary & Actions Row (zero-pill metadata) */}
      <div className="flex flex-wrap items-center justify-between gap-3 py-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
          <span className={`font-semibold ${statusInfo.cls}`}>{statusInfo.label}</span>
          {validation ? (
            <>
              <span className="text-[var(--kh-text-muted)]">·</span>
              <span className={validation.canPublish ? 'text-[var(--kh-text-secondary)]' : 'text-red-300 font-semibold'}>
                {validation.canPublish
                  ? `معتبر (${validation.acousticVerifiedCount.toLocaleString('fa-IR')} صوتی)`
                  : `${validation.invalidCount.toLocaleString('fa-IR')} خطای انتشار`}
              </span>
              {conflictsCount > 0 ? (
                <>
                  <span className="text-[var(--kh-text-muted)]">·</span>
                  <span className="text-orange-300 tabular-nums">
                    {conflictsCount.toLocaleString('fa-IR')} اختلاف کاندیدا
                  </span>
                </>
              ) : null}
              {validation.uncertainCount > 0 ? (
                <>
                  <span className="text-[var(--kh-text-muted)]">·</span>
                  <span className="text-amber-300 tabular-nums">
                    {validation.uncertainCount.toLocaleString('fa-IR')} نامطمئن
                  </span>
                </>
              ) : null}
            </>
          ) : null}
          {hasUnsavedChanges ? (
            <>
              <span className="text-[var(--kh-text-muted)]">·</span>
              <span className="text-amber-300 font-semibold">تغییرات ذخیره‌نشده</span>
            </>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <AdminButton
            size="sm"
            variant="ghost"
            onClick={() => onAutoFollowChange(!autoFollow)}
          >
            {autoFollow ? '✓ اسکرول خودکار' : 'اسکرول خودکار'}
          </AdminButton>

          <AdminButton
            size="sm"
            variant="secondary"
            disabled={Boolean(busyAction) || segments.length === 0}
            onClick={onSaveDraft}
          >
            <Save size={13} />
            {busyAction === 'save' ? 'در حال ذخیره…' : 'ذخیره'}
          </AdminButton>

          <AdminButton
            size="sm"
            variant="secondary"
            disabled={Boolean(busyAction) || jobRunning || segments.length === 0}
            onClick={onAcousticRealign}
            title="هم‌ترازی مجدد تایم‌کدها با امواج صوتی بدون تماس با Gemini"
          >
            <Activity size={13} />
            هم‌ترازی صوتی
          </AdminButton>

          {!isLockedNonPersian ? (
            <AdminButton
              size="sm"
              variant="secondary"
              disabled={Boolean(busyAction) || jobRunning || segments.length === 0}
              onClick={handlePolishPersian}
              title="اصلاح خودکار نیم‌فاصله (می‌/نمی‌) و ی/ک فقط در خطوط فارسی — خطوط عربی، ترکی و آذری دست‌نخورده می‌مانند"
            >
              اصلاح نیم‌فاصله
            </AdminButton>
          ) : null}

          <AdminButton
            size="sm"
            variant="secondary"
            disabled={Boolean(busyAction) || jobRunning || segments.length === 0}
            onClick={onRecheckUncertain}
            title="بازشنوایی هدفمند خط‌های نامطمئن و دارای اختلاف"
          >
            <Sparkles size={13} />
            بازشنوایی نامطمئن‌ها
          </AdminButton>

          {draftStatus === 'approved' && !hasUnsavedChanges ? (
            <AdminButton
              size="sm"
              variant="primary"
              disabled={Boolean(busyAction) || jobRunning || nonInstrumentalCount === 0}
              onClick={() => setPublishConfirmOpen(true)}
              title="انتشار نهایی در کاتالوگ عمومی"
            >
              <Send size={13} />
              {busyAction === 'publish' ? 'در حال انتشار…' : 'انتشار در کاتالوگ'}
            </AdminButton>
          ) : (
            <>
              <AdminButton
                size="sm"
                variant="secondary"
                disabled={Boolean(busyAction) || jobRunning || nonInstrumentalCount === 0}
                onClick={onApproveDraft}
                title={
                  hasUnsavedChanges
                    ? 'تغییرات ابتدا ذخیره شده و سپس تأیید نهایی انجام می‌شود'
                    : 'تأیید نهایی پیش‌نویس'
                }
              >
                <CheckCircle2 size={13} />
                {busyAction === 'approve'
                  ? 'در حال تأیید…'
                  : hasUnsavedChanges
                    ? 'ذخیره و تأیید'
                    : 'تأیید نهایی'}
              </AdminButton>

              <AdminButton
                size="sm"
                variant="primary"
                disabled={Boolean(busyAction) || jobRunning || nonInstrumentalCount === 0}
                onClick={() => setPublishConfirmOpen(true)}
                title="ذخیره تغییرات، تأیید و انتشار مستقیم در کاتالوگ عمومی"
              >
                <Send size={13} />
                {busyAction === 'publish' ? 'در حال انتشار…' : 'ذخیره و انتشار'}
              </AdminButton>
            </>
          )}
        </div>
      </div>

      {/* Inline Editor Notice & Exact Blocking Validation Explanation (always visible where operator clicks) */}
      {actionNotice ? (
        <div
          className={`flex items-center justify-between gap-3 px-3 py-2 rounded-[var(--kh-radius-sm)] border text-xs ${
            actionNotice.type === 'success'
              ? 'bg-[var(--kh-accent-soft)] border-[var(--kh-border-accent)] text-teal-200'
              : actionNotice.type === 'error'
                ? 'bg-red-500/10 border-red-500/30 text-red-300'
                : 'bg-sky-500/10 border-sky-500/30 text-sky-200'
          }`}
        >
          <span className="leading-relaxed">{actionNotice.message}</span>
          {onDismissNotice ? (
            <button
              type="button"
              onClick={onDismissNotice}
              className="text-[11px] opacity-75 hover:opacity-100 cursor-pointer shrink-0"
            >
              بستن
            </button>
          ) : null}
        </div>
      ) : null}

      {validation && !validation.canPublish && !hasUnsavedChanges ? (
        <div className="flex items-start gap-2 px-3 py-2 rounded-[var(--kh-radius-sm)] border border-red-500/30 bg-red-500/10 text-xs text-red-300 leading-relaxed">
          <AlertTriangle size={14} className="shrink-0 mt-0.5" />
          <span>
            مانع تأیید/انتشار ({validation.invalidCount.toLocaleString('fa-IR')} خطا):{' '}
            {validation.issues
              .filter((i) => i.severity === 'error')
              .slice(0, 2)
              .map((i) => i.message)
              .join(' · ') || 'ساختار متن یا زمان‌بندی نامعتبر است.'}
          </span>
        </div>
      ) : null}

      {/* Main Workspace Split: Hairline-divided lyrics list + clean inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Lyrics Timeline Column */}
        <div className="xl:col-span-8 min-w-0">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--kh-border-default)]">
            <div className="text-xs font-semibold text-[var(--kh-text-secondary)] tabular-nums">
              متن و زمان‌بندی · {segments.length.toLocaleString('fa-IR')} سطر
            </div>
            <AdminButton size="sm" variant="ghost" onClick={() => addSegmentAfter(segments.length - 1)}>
              <Plus size={13} /> افزودن سطر
            </AdminButton>
          </div>

          <div className="max-h-[600px] overflow-y-auto divide-y divide-[var(--kh-border-subtle)] custom-scrollbar">
            {segments.length === 0 ? (
              <div className="py-14 text-center text-xs text-[var(--kh-text-muted)]">
                هنوز سطری استخراج نشده است. می‌توانید پردازش هوشمند را شروع کنید یا به‌صورت دستی سطر اضافه نمایید.
              </div>
            ) : (
              segments.map((seg, idx) => {
                const isPlayingRow = playingSegmentId === seg.id;
                const isSelected = activeSegmentId === seg.id;
                const lineDir = getLineDirection(seg.language, seg.text);
                const stateInfo = quietSegmentStateLabel(seg);
                const candidates = (seg.candidates || []).filter((c) => c.text.trim().length > 0);
                const uniqueAltCandidates = candidates.filter((c) => c.text.trim() !== seg.text.trim());
                const lexHints = (seg.wordFlags || []).filter((f) => f.reason === 'lexicon_hint' && f.suggestion);
                const hasExtras = uniqueAltCandidates.length > 0 || lexHints.length > 0 || isSelected || expandedRowId === seg.id;
                const langShort = seg.language ? LYRICS_LANGUAGE_SHORT_LABELS[seg.language] : '';

                return (
                  <div
                    key={seg.id}
                    ref={(el) => {
                      rowRefs.current[seg.id] = el;
                    }}
                    onClick={() => onSelectSegment(seg, false)}
                    className={`py-3 px-2.5 transition-colors space-y-2 ${
                      isPlayingRow
                        ? 'bg-[var(--kh-accent-soft)]'
                        : isSelected
                          ? 'bg-white/[0.03]'
                          : 'hover:bg-white/[0.02]'
                    }`}
                  >
                    {/* Quiet Single-Line Metadata & Controls */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                        <span className="font-mono text-[var(--kh-text-muted)] kh-ltr tabular-nums w-6">
                          {idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectSegment(seg, true);
                          }}
                          title="پخش از همین لحظه"
                          className="inline-flex items-center gap-1 font-mono text-[var(--kh-accent-hover)] hover:underline kh-ltr tabular-nums cursor-pointer"
                        >
                          <Play size={10} />
                          {formatMsToTimestamp(seg.startMs)} → {formatMsToTimestamp(seg.endMs)}
                        </button>
                        {langShort && seg.status !== 'instrumental' ? (
                          <>
                            <span className="text-[var(--kh-text-muted)]">·</span>
                            <span
                              className="font-mono text-[10px] text-[var(--kh-text-secondary)] kh-ltr"
                              title={seg.language ? LYRICS_LANGUAGE_LABELS_FA[seg.language] : undefined}
                            >
                              {langShort}
                              {seg.isCodeSwitched ? '⇄' : ''}
                            </span>
                          </>
                        ) : null}
                        <span className="text-[var(--kh-text-muted)]">·</span>
                        <span className={stateInfo.cls}>{stateInfo.text}</span>
                        {seg.alignmentSource === 'estimated_drift_corrected' ? (
                          <>
                            <span className="text-[var(--kh-text-muted)]">·</span>
                            <span className="text-amber-300/80">تخمینی</span>
                          </>
                        ) : null}
                      </div>

                      <div className="flex items-center gap-0.5">
                        {uniqueAltCandidates.length > 0 || lexHints.length > 0 ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedRowId((cur) => (cur === seg.id ? null : seg.id));
                            }}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-orange-300 hover:bg-white/[0.06] cursor-pointer"
                            title="مشاهده گزینه‌های جایگزین و پیشنهادهای املایی"
                          >
                            <span>
                              {uniqueAltCandidates.length > 0
                                ? `${uniqueAltCandidates.length} گزینه`
                                : `${lexHints.length} پیشنهاد`}
                            </span>
                            {expandedRowId === seg.id ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onReprocessRange(Math.max(0, seg.startMs - 2000), seg.endMs + 2000);
                          }}
                          disabled={jobRunning}
                          title="بازشنوایی فقط همین بازه"
                          className="p-1 rounded text-[var(--kh-text-muted)] hover:text-[var(--kh-accent-hover)] hover:bg-white/[0.06] disabled:opacity-35 cursor-pointer"
                        >
                          <RefreshCw size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            splitSegment(seg.id);
                          }}
                          title="تقسیم سطر در لحظه پخش"
                          className="p-1 rounded text-[var(--kh-text-muted)] hover:text-white hover:bg-white/[0.06] cursor-pointer"
                        >
                          <Scissors size={12} />
                        </button>
                        {idx + 1 < segments.length ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              mergeWithNext(seg.id);
                            }}
                            title="ادغام با سطر بعدی"
                            className="p-1 rounded text-[var(--kh-text-muted)] hover:text-white hover:bg-white/[0.06] cursor-pointer"
                          >
                            <Merge size={12} />
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            addSegmentAfter(idx);
                          }}
                          title="افزودن سطر جدید"
                          className="p-1 rounded text-[var(--kh-text-muted)] hover:text-white hover:bg-white/[0.06] cursor-pointer"
                        >
                          <Plus size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteSeg(seg.id);
                          }}
                          title="حذف سطر"
                          className="p-1 rounded text-[var(--kh-text-muted)] hover:text-red-300 hover:bg-red-500/10 cursor-pointer"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>

                    {/* Auto-direction text input (LTR for Turkish/Azerbaijani, RTL for Arabic/Persian) */}
                    <input
                      type="text"
                      dir={lineDir}
                      value={seg.text}
                      onChange={(e) => updateSeg(seg.id, { text: e.target.value })}
                      placeholder="متن خوانده‌شده در این بازه…"
                      className={`w-full rounded-[var(--kh-radius-sm)] bg-[var(--adm-bg-canvas)]/70 border border-[var(--kh-border-subtle)] focus:border-[var(--kh-accent)] focus:outline-none px-3 py-2 text-sm text-[var(--kh-text-primary)] placeholder:text-[var(--kh-text-muted)] ${
                        lineDir === 'ltr' ? 'text-left' : 'text-right'
                      }`}
                    />

                    {/* Warning message if any */}
                    {seg.uncertainReason || (seg.validationIssues && seg.validationIssues.length > 0) ? (
                      <div className="text-[11px] text-amber-300/90 leading-relaxed">
                        {seg.uncertainReason || seg.validationIssues?.[0]}
                      </div>
                    ) : null}

                    {/* Expandable Candidates, Non-Destructive Lexicon Hints & Fine Timing */}
                    {hasExtras ? (
                      <div className="space-y-2 pt-1">
                        {uniqueAltCandidates.length > 0 ? (
                          <div className="space-y-1 pr-2 border-r border-orange-400/40">
                            <div className="text-[10px] text-orange-300/90">
                              کاندیداهای جایگزین (ابتدا با صوت گوش دهید و سپس انتخاب کنید):
                            </div>
                            {uniqueAltCandidates.map((cand) => (
                              <div
                                key={cand.id}
                                className="flex items-center justify-between gap-2 text-xs py-1"
                              >
                                <span
                                  dir={getLineDirection(cand.language, cand.text)}
                                  className="text-[var(--kh-text-secondary)] flex-1 min-w-0 truncate"
                                >
                                  {cand.text}
                                  <span className="text-[10px] text-[var(--kh-text-muted)] mx-1.5">
                                    ({candidateSourceLabel(cand.source)}
                                    {typeof cand.disagreementScore === 'number'
                                      ? ` · ${Math.round(cand.disagreementScore * 100)}% تفاوت`
                                      : ''}
                                    )
                                  </span>
                                </span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    applyCandidate(seg.id, cand.text);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/[0.07] hover:bg-[var(--kh-accent-soft)] hover:text-[var(--kh-accent-hover)] text-[10px] text-[var(--kh-text-primary)] shrink-0 cursor-pointer"
                                >
                                  <Check size={10} />
                                  انتخاب
                                </button>
                              </div>
                            ))}
                          </div>
                        ) : null}

                        {lexHints.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--kh-text-muted)]">
                            <span>پیشنهاد املایی (اختیاری):</span>
                            {lexHints.slice(0, 4).map((hint, hi) => (
                              <button
                                key={`${hint.word}-${hi}`}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (hint.suggestion) {
                                    applyLexiconSuggestion(seg, hint.index, hint.suggestion);
                                  }
                                }}
                                title={hint.note}
                                className="inline-flex items-center gap-1 text-[var(--kh-accent-hover)] hover:underline cursor-pointer"
                              >
                                <span className="line-through text-[var(--kh-text-muted)]">{hint.word}</span>
                                <span>→</span>
                                <span>{hint.suggestion}</span>
                              </button>
                            ))}
                          </div>
                        ) : null}

                        {isSelected ? (
                          <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--kh-text-muted)] kh-ltr pt-0.5">
                            <div className="inline-flex items-center gap-1.5">
                              <span>Start</span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  nudgeTime(seg.id, 'startMs', -100);
                                }}
                                className="px-1 hover:text-white cursor-pointer"
                              >
                                -0.1s
                              </button>
                              <span className="font-mono text-[var(--kh-text-primary)] tabular-nums">
                                {(seg.startMs / 1000).toFixed(2)}s
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  nudgeTime(seg.id, 'startMs', 100);
                                }}
                                className="px-1 hover:text-white cursor-pointer"
                              >
                                +0.1s
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  updateSeg(seg.id, {
                                    startMs: Math.max(0, Math.min(seg.endMs - 200, Math.round(currentTimeMs))),
                                  });
                                }}
                                title="تنظیم شروع برابر با لحظه پخش"
                                className="inline-flex items-center gap-0.5 text-[var(--kh-accent-hover)] hover:underline cursor-pointer"
                              >
                                <Crosshair size={10} /> Pin
                              </button>
                            </div>

                            <div className="inline-flex items-center gap-1.5">
                              <span>End</span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  nudgeTime(seg.id, 'endMs', -100);
                                }}
                                className="px-1 hover:text-white cursor-pointer"
                              >
                                -0.1s
                              </button>
                              <span className="font-mono text-[var(--kh-text-primary)] tabular-nums">
                                {(seg.endMs / 1000).toFixed(2)}s
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  nudgeTime(seg.id, 'endMs', 100);
                                }}
                                className="px-1 hover:text-white cursor-pointer"
                              >
                                +0.1s
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  updateSeg(seg.id, {
                                    endMs: Math.round(Math.max(seg.startMs + 250, currentTimeMs)),
                                  });
                                }}
                                title="تنظیم پایان برابر با لحظه پخش"
                                className="inline-flex items-center gap-0.5 text-[var(--kh-accent-hover)] hover:underline cursor-pointer"
                              >
                                <Crosshair size={10} /> Pin
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Inspector Column (flat hairline tabs, no nested cards) */}
        <div className="xl:col-span-4 min-w-0">
          <div className="flex border-b border-[var(--kh-border-default)] gap-4">
            {[
              { id: 'review', label: 'بازبینی', icon: AlertTriangle, count: issuesCount },
              { id: 'versions', label: 'تاریخچه', icon: History, count: versions.length },
              { id: 'rag', label: 'حافظه ترک', icon: Layers, count: manualCorrections.length },
            ].map((t) => {
              const Icon = t.icon;
              const active = inspectorTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setInspectorTab(t.id as 'review' | 'versions' | 'rag')}
                  className={`inline-flex items-center gap-1.5 pb-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                    active
                      ? 'border-[var(--kh-accent)] text-[var(--kh-text-primary)]'
                      : 'border-transparent text-[var(--kh-text-muted)] hover:text-[var(--kh-text-secondary)]'
                  }`}
                >
                  <Icon size={12} />
                  <span>{t.label}</span>
                  {t.count > 0 ? (
                    <span className="text-[11px] opacity-70 tabular-nums">
                      ({t.count.toLocaleString('fa-IR')})
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="pt-3 max-h-[560px] overflow-y-auto space-y-2.5 text-xs custom-scrollbar">
            {inspectorTab === 'review' ? (
              <>
                {validation?.detectedLanguages && Object.keys(validation.detectedLanguages).length > 0 ? (
                  <div className="text-[11px] text-[var(--kh-text-secondary)] pb-2 border-b border-[var(--kh-border-subtle)] flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-[var(--kh-text-muted)]">ترکیب زبان خطوط:</span>
                    {Object.entries(validation.detectedLanguages).map(([code, count]) => (
                      <span key={code} className="tabular-nums">
                        {LYRICS_LANGUAGE_LABELS_FA[code as SegmentLanguageCode] || code}:{' '}
                        <strong className="text-[var(--kh-text-primary)]">
                          {Number(count).toLocaleString('fa-IR')}
                        </strong>
                      </span>
                    ))}
                    {(validation.codeSwitchCount || 0) > 0 ? (
                      <span className="text-sky-300 tabular-nums">
                        · {validation.codeSwitchCount?.toLocaleString('fa-IR')} خط ترکیبی
                      </span>
                    ) : null}
                  </div>
                ) : null}

                {!validation?.issues.length ? (
                  <div className="py-8 text-center text-[var(--kh-text-muted)]">
                    موردی برای بازبینی ثبت نشده است.
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--kh-border-subtle)]">
                    {validation.issues.map((iss, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => {
                          const target = iss.segmentId
                            ? segments.find((s) => s.id === iss.segmentId)
                            : undefined;
                          if (target) onSelectSegment(target, true);
                        }}
                        className={`w-full text-right py-2 text-[11px] leading-relaxed cursor-pointer hover:bg-white/[0.03] transition-colors ${
                          iss.severity === 'error'
                            ? 'text-red-300'
                            : iss.severity === 'warning'
                              ? 'text-amber-200/90'
                              : 'text-[var(--kh-text-muted)]'
                        }`}
                      >
                        {iss.message}
                      </button>
                    ))}
                  </div>
                )}

                {draftStatus === 'awaiting_review' ? (
                  <div className="pt-3 border-t border-[var(--kh-border-subtle)] flex justify-end">
                    <AdminButton size="sm" variant="danger" onClick={onRejectDraft}>
                      رد پیش‌نویس فعلی
                    </AdminButton>
                  </div>
                ) : null}
              </>
            ) : null}

            {inspectorTab === 'versions' ? (
              versions.length === 0 ? (
                <div className="py-8 text-center text-[var(--kh-text-muted)]">
                  هنوز نسخه‌ای ذخیره نشده است.
                </div>
              ) : (
                <div className="divide-y divide-[var(--kh-border-subtle)]">
                  {[...versions].reverse().map((ver) => (
                    <div key={ver.versionId} className="py-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--kh-text-primary)]">{ver.action}</span>
                        <span className="text-[10px] text-[var(--kh-text-muted)] kh-ltr tabular-nums">
                          {new Date(ver.createdAt).toLocaleString('fa-IR')}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--kh-text-muted)]">
                        {ver.note || ver.source} · {(ver.syncedLines?.length || 0).toLocaleString('fa-IR')} خط · {ver.createdBy}
                      </div>
                      <div className="pt-0.5">
                        <button
                          type="button"
                          onClick={() => setRollbackTarget(ver)}
                          disabled={Boolean(busyAction)}
                          className="inline-flex items-center gap-1 text-[11px] text-[var(--kh-accent-hover)] hover:underline disabled:opacity-40 cursor-pointer"
                        >
                          <RotateCcw size={11} />
                          بازگردانی این نسخه
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : null}

            {inspectorTab === 'rag' ? (
              <div className="space-y-3">
                {acousticSummary ? (
                  <div className="text-[11px] text-[var(--kh-text-muted)] pb-2 border-b border-[var(--kh-border-subtle)] tabular-nums">
                    آواز: {acousticSummary.vocalRegionsCount} بازه · بی‌کلام: {acousticSummary.instrumentalGapsCount} · پوشش:{' '}
                    {Math.round(acousticSummary.vocalCoverageRatio * 100)}٪ · نویز پایه: {acousticSummary.noiseFloorDb} dB
                  </div>
                ) : null}

                {manualCorrections.length === 0 ? (
                  <div className="py-6 text-center text-[var(--kh-text-muted)]">
                    هنوز اصلاح دستی ثبت نشده است.
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--kh-border-subtle)]">
                    {[...manualCorrections].reverse().slice(0, 20).map((c) => (
                      <div key={c.id} className="py-2 space-y-0.5">
                        <div className="flex items-center justify-between text-[10px] text-[var(--kh-text-muted)]">
                          <span className="kh-ltr tabular-nums">
                            {formatMsToTimestamp(c.startMs)} – {formatMsToTimestamp(c.endMs)}
                          </span>
                          <span>{c.by}</span>
                        </div>
                        {c.originalText !== c.correctedText ? (
                          <div className="text-[11px] space-y-0.5">
                            <div className="line-through text-red-300/70">{c.originalText || '—'}</div>
                            <div className="text-teal-200">{c.correctedText}</div>
                          </div>
                        ) : (
                          <div className="text-[11px] text-[var(--kh-text-secondary)]">{c.note || 'تنظیم زمان'}</div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Publish Confirmation Modal */}
      <AdminModal
        open={publishConfirmOpen}
        onClose={() => setPublishConfirmOpen(false)}
        title="تأیید انتشار نهایی در کاتالوگ"
        subtitle={trackTitle}
        footer={
          <>
            <AdminButton variant="secondary" size="sm" onClick={() => setPublishConfirmOpen(false)}>
              انصراف
            </AdminButton>
            <AdminButton
              variant="primary"
              size="sm"
              onClick={() => {
                setPublishConfirmOpen(false);
                onPublishLyrics();
              }}
            >
              <Send size={13} />
              انتشار در کاتالوگ عمومی
            </AdminButton>
          </>
        }
      >
        <div className="space-y-2.5 text-xs text-[var(--kh-text-secondary)] leading-relaxed">
          <p>
            آیا از انتشار <strong className="text-white">{nonInstrumentalCount.toLocaleString('fa-IR')} خط زمان‌بندی‌شده</strong> برای نوای «{trackTitle}» در کاتالوگ عمومی خیمه مطمئن هستید؟
          </p>
          {(hasUnsavedChanges || draftStatus !== 'approved') ? (
            <p className="text-amber-300/90">
              پیش‌نویس فعلی پیش از انتشار به‌صورت خودکار ذخیره، اعتبارسنجی و تأیید نهایی می‌شود.
            </p>
          ) : null}
          <p className="text-[var(--kh-text-muted)]">
            در صورت وجود متن قبلی، یک نسخه پشتیبان کامل پیش از انتشار در تاریخچه نسخه‌ها ذخیره خواهد شد.
          </p>
        </div>
      </AdminModal>

      {/* Rollback Confirmation Modal */}
      <AdminModal
        open={Boolean(rollbackTarget)}
        onClose={() => setRollbackTarget(null)}
        title="بازگردانی نسخه قبلی متن"
        subtitle={rollbackTarget?.note || rollbackTarget?.action}
        footer={
          <>
            <AdminButton variant="secondary" size="sm" onClick={() => setRollbackTarget(null)}>
              انصراف
            </AdminButton>
            <AdminButton
              variant="danger"
              size="sm"
              onClick={() => {
                if (rollbackTarget) onRollbackVersion(rollbackTarget.versionId);
                setRollbackTarget(null);
              }}
            >
              <Clock size={13} />
              تأیید بازگردانی
            </AdminButton>
          </>
        }
      >
        <p className="text-xs text-[var(--kh-text-secondary)] leading-relaxed">
          نسخه فعلی منتشرشده ابتدا بکاپ گرفته می‌شود و سپس متن زنده نوا به نسخه انتخاب‌شده ({(rollbackTarget?.syncedLines?.length || 0).toLocaleString('fa-IR')} خط) بازگردانی خواهد شد.
        </p>
      </AdminModal>
    </div>
  );
}
