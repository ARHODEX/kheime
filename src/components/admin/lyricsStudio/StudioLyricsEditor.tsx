import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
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
import type {
  AcousticAnalysisSummary,
  LyricsVersionSnapshot,
  StudioLyricSegment,
  TrackRagManualCorrection,
  TrackRagMemory,
  ValidationSummary,
} from '../../../shared/aiLyricsTypes';
import { AdminButton, AdminModal, adminInputClass } from '../ui/AdminPrimitives';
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

function segmentStatusBadge(seg: StudioLyricSegment): { label: string; cls: string } {
  if (seg.status === 'instrumental') {
    return { label: 'بی‌کلام', cls: 'bg-white/[0.06] text-[var(--kh-text-muted)] border-white/10' };
  }
  if (seg.reviewCategory === 'invalid') {
    return { label: 'خطا', cls: 'bg-red-500/15 text-red-300 border-red-500/30' };
  }
  if (seg.status === 'approved') {
    return { label: 'تأییدشده', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
  }
  if (seg.status === 'manually_corrected') {
    return { label: 'اصلاح دستی', cls: 'bg-teal-500/15 text-teal-200 border-teal-500/35' };
  }
  if (seg.status === 'uncertain' || seg.reviewCategory === 'uncertain') {
    return { label: 'نامطمئن', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/35' };
  }
  if (seg.reviewCategory === 'high_confidence') {
    return { label: 'مطمئن', cls: 'bg-teal-500/10 text-teal-300 border-teal-500/25' };
  }
  return { label: 'نیازمند بررسی', cls: 'bg-sky-500/10 text-sky-300 border-sky-500/25' };
}

function alignmentSourceBadge(seg: StudioLyricSegment): { label: string; cls: string } {
  if (seg.alignmentSource === 'manual') {
    return { label: 'زمان دستی', cls: 'text-teal-300 border-teal-500/30 bg-teal-500/10' };
  }
  if (seg.alignmentSource === 'acoustic_onset_snapped') {
    return { label: 'تراز صوتی دقیق', cls: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10' };
  }
  if (seg.alignmentSource === 'acoustic_region_dp') {
    return { label: 'تراز منطقه‌ای صدا', cls: 'text-sky-300 border-sky-500/30 bg-sky-500/10' };
  }
  return { label: 'تراز تخمینی', cls: 'text-amber-300 border-amber-500/30 bg-amber-500/10' };
}

function draftStatusLabel(status: TrackRagMemory['draftStatus']): { label: string; cls: string } {
  switch (status) {
    case 'approved':
      return { label: 'تأییدشده (آماده انتشار)', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35' };
    case 'published':
      return { label: 'منتشرشده در کاتالوگ', cls: 'bg-teal-500/15 text-teal-200 border-teal-500/35' };
    case 'awaiting_review':
      return { label: 'در انتظار بازبینی', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/35' };
    case 'in_progress':
      return { label: 'در حال پردازش', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/35' };
    case 'rejected':
      return { label: 'ردشده', cls: 'bg-red-500/15 text-red-300 border-red-500/35' };
    default:
      return { label: 'بدون پیش‌نویس', cls: 'bg-white/[0.06] text-[var(--kh-text-muted)] border-white/10' };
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
  const [inspectorTab, setInspectorTab] = useState<'validation' | 'rag' | 'versions'>('validation');
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);
  const [rollbackTarget, setRollbackTarget] = useState<LyricsVersionSnapshot | null>(null);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Determine which segment matches live playhead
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
            }
          : s,
      ),
    );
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
    // Prefer splitting at current audio playhead if inside this segment; else midpoint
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

  const statusInfo = draftStatusLabel(draftStatus);
  const nonInstrumentalCount = segments.filter((s) => s.status !== 'instrumental' && s.text.trim()).length;

  return (
    <div className="space-y-4">
      {/* Studio Action Toolbar */}
      <div className="rounded-[var(--kh-radius-lg)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface)] p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`px-2.5 py-1 rounded-md border text-xs font-bold ${statusInfo.cls}`}>
              {statusInfo.label}
            </span>

            {validation ? (
              <span
                className={`px-2.5 py-1 rounded-md border text-xs font-semibold ${
                  validation.canPublish
                    ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                    : 'bg-red-500/10 text-red-300 border-red-500/30'
                }`}
              >
                {validation.canPublish
                  ? `ساختار معتبر (${validation.acousticVerifiedCount} صوتی / ${validation.estimatedCount} تخمینی)`
                  : `${validation.invalidCount} خطای ساختاری (اصلاح لازم)`}
              </span>
            ) : null}

            {hasUnsavedChanges ? (
              <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[11px] font-bold">
                تغییرات ذخیره‌نشده
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <AdminButton
              size="sm"
              variant={autoFollow ? 'primary' : 'secondary'}
              onClick={() => onAutoFollowChange(!autoFollow)}
            >
              اسکرول خودکار
            </AdminButton>

            <AdminButton
              size="sm"
              variant="secondary"
              disabled={Boolean(busyAction) || segments.length === 0}
              onClick={onSaveDraft}
            >
              <Save size={13} />
              {busyAction === 'save' ? 'در حال ذخیره…' : 'ذخیره پیش‌نویس'}
            </AdminButton>

            <AdminButton
              size="sm"
              variant="secondary"
              disabled={Boolean(busyAction) || jobRunning || segments.length === 0}
              onClick={onAcousticRealign}
              title="هم‌ترازی مجدد تایم‌کدها با امواج صوتی بدون تماس با Gemini API"
            >
              <Activity size={13} />
              هم‌ترازی صوتی
            </AdminButton>

            <AdminButton
              size="sm"
              variant="secondary"
              disabled={Boolean(busyAction) || jobRunning || segments.length === 0}
              onClick={onRecheckUncertain}
              title="بازشنوایی فقط خط‌های نامطمئن و کم‌اطمینان با Gemini"
            >
              <Sparkles size={13} />
              بازشنوایی نامطمئن‌ها
            </AdminButton>

            {draftStatus !== 'approved' && draftStatus !== 'published' ? (
              <AdminButton
                size="sm"
                variant="secondary"
                disabled={Boolean(busyAction) || jobRunning || !validation?.canPublish || hasUnsavedChanges}
                onClick={onApproveDraft}
                title={hasUnsavedChanges ? 'ابتدا پیش‌نویس را ذخیره کنید' : 'تأیید نهایی پیش‌نویس'}
              >
                <CheckCircle2 size={13} className="text-emerald-300" />
                تأیید نهایی
              </AdminButton>
            ) : null}

            <AdminButton
              size="sm"
              variant="primary"
              disabled={
                Boolean(busyAction) ||
                jobRunning ||
                hasUnsavedChanges ||
                draftStatus !== 'approved' ||
                !validation?.canPublish
              }
              onClick={() => setPublishConfirmOpen(true)}
              title={
                draftStatus !== 'approved'
                  ? 'ابتدا روی دکمه «تأیید نهایی» کلیک کنید'
                  : 'انتشار ایمن در کاتالوگ عمومی خیمه'
              }
            >
              <Send size={13} />
              انتشار در کاتالوگ
            </AdminButton>
          </div>
        </div>
      </div>

      {/* Main Split: Synchronized Segment List + Validation/RAG/Versions Sidebar */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Segments Editor Column */}
        <div className="xl:col-span-8 rounded-[var(--kh-radius-lg)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface)] overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--kh-border-subtle)] bg-[var(--adm-bg-canvas)]/40">
            <div className="text-xs font-bold text-[var(--kh-text-primary)]">
              بخش‌های متن و تایم‌کد ({segments.length.toLocaleString('fa-IR')} سطر)
            </div>
            <AdminButton size="sm" variant="ghost" onClick={() => addSegmentAfter(segments.length - 1)}>
              <Plus size={13} /> افزودن سطر
            </AdminButton>
          </div>

          <div className="max-h-[560px] overflow-y-auto divide-y divide-[var(--kh-border-subtle)] p-2 space-y-1.5 custom-scrollbar">
            {segments.length === 0 ? (
              <div className="py-12 text-center text-xs text-[var(--kh-text-muted)]">
                هنوز سطری وجود ندارد. می‌توانید پردازش AI را شروع کنید یا به‌صورت دستی سطر اضافه نمایید.
              </div>
            ) : (
              segments.map((seg, idx) => {
                const isPlayingRow = playingSegmentId === seg.id;
                const isSelected = activeSegmentId === seg.id;
                const stBadge = segmentStatusBadge(seg);
                const alBadge = alignmentSourceBadge(seg);

                return (
                  <div
                    key={seg.id}
                    ref={(el) => {
                      rowRefs.current[seg.id] = el;
                    }}
                    onClick={() => onSelectSegment(seg, false)}
                    className={`rounded-[var(--kh-radius-md)] border p-2.5 sm:p-3 transition-colors space-y-2 ${
                      isPlayingRow
                        ? 'border-[var(--kh-accent)] bg-[var(--kh-accent-soft)]'
                        : isSelected
                          ? 'border-[var(--kh-border-strong)] bg-[var(--adm-bg-surface-2)]'
                          : 'border-[var(--kh-border-subtle)] bg-[var(--adm-bg-canvas)]/40 hover:bg-[var(--adm-bg-surface-2)]/60'
                    }`}
                  >
                    {/* Header Row: Index, Badges, Timestamps, Action Icons */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-mono text-[var(--kh-text-muted)] kh-ltr w-6">
                          #{idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectSegment(seg, true);
                          }}
                          title="پخش از همین لحظه"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--kh-accent)]/15 text-[var(--kh-accent-hover)] hover:bg-[var(--kh-accent)]/25 text-[11px] font-mono kh-ltr cursor-pointer"
                        >
                          <Play size={10} />
                          {formatMsToTimestamp(seg.startMs)} → {formatMsToTimestamp(seg.endMs)}
                        </button>

                        <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${stBadge.cls}`}>
                          {stBadge.label}
                        </span>
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] ${alBadge.cls}`}>
                          {alBadge.label}
                        </span>
                        <span className="text-[10px] text-[var(--kh-text-muted)] kh-ltr">
                          {Math.round(seg.confidence * 100)}%
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onReprocessRange(Math.max(0, seg.startMs - 2000), seg.endMs + 2000);
                          }}
                          disabled={jobRunning}
                          title="بازپردازش هوشمند فقط همین بازه"
                          className="p-1 rounded text-[var(--kh-text-muted)] hover:text-[var(--kh-accent-hover)] hover:bg-white/[0.06] disabled:opacity-40 cursor-pointer"
                        >
                          <RefreshCw size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            splitSegment(seg.id);
                          }}
                          title="تقسیم سطر در موقعیت پخش (یا وسط)"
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
                          title="افزودن سطر زیر این خط"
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
                          className="p-1 rounded text-red-400/75 hover:text-red-300 hover:bg-red-500/10 cursor-pointer"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>

                    {/* Text Edit Input */}
                    <input
                      type="text"
                      value={seg.text}
                      onChange={(e) => updateSeg(seg.id, { text: e.target.value })}
                      placeholder="متن خوانده‌شده در این بازه..."
                      className={`${adminInputClass} text-sm font-medium`}
                    />

                    {/* Fine Timestamp Controls */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-2 kh-ltr">
                        <div className="inline-flex items-center gap-1 rounded border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-canvas)] px-1.5 py-0.5">
                          <span className="text-[var(--kh-text-muted)]">Start:</span>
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
                          <span className="font-mono text-[var(--kh-text-primary)]">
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
                                startMs: Math.min(seg.endMs - 200, Math.max(0, currentTimeMs)),
                              });
                            }}
                            title="تنظیم زمان شروع برابر با لحظه فعلی پخش"
                            className="px-1 text-[var(--kh-accent-hover)] hover:underline cursor-pointer flex items-center gap-0.5"
                          >
                            <Crosshair size={10} /> Pin
                          </button>
                        </div>

                        <div className="inline-flex items-center gap-1 rounded border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-canvas)] px-1.5 py-0.5">
                          <span className="text-[var(--kh-text-muted)]">End:</span>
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
                          <span className="font-mono text-[var(--kh-text-primary)]">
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
                                endMs: Math.max(seg.startMs + 250, currentTimeMs),
                              });
                            }}
                            title="تنظیم زمان پایان برابر با لحظه فعلی پخش"
                            className="px-1 text-[var(--kh-accent-hover)] hover:underline cursor-pointer flex items-center gap-0.5"
                          >
                            <Crosshair size={10} /> Pin
                          </button>
                        </div>
                      </div>

                      {seg.uncertainReason || (seg.validationIssues && seg.validationIssues.length > 0) ? (
                        <div className="text-amber-300/90 text-[11px]">
                          {seg.uncertainReason || seg.validationIssues?.[0]}
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Inspector: Validation / Isolated Track RAG / Versions & Rollback */}
        <div className="xl:col-span-4 rounded-[var(--kh-radius-lg)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface)] overflow-hidden">
          <div className="flex border-b border-[var(--kh-border-subtle)] bg-[var(--adm-bg-canvas)]/40 p-1.5 gap-1">
            {[
              { id: 'validation', label: 'اعتبارسنجی', icon: AlertTriangle, count: validation?.issues.length },
              { id: 'rag', label: 'حافظه اختصاصی ترک', icon: Layers, count: manualCorrections.length },
              { id: 'versions', label: 'نسخه‌ها و بازگشت', icon: History, count: versions.length },
            ].map((t) => {
              const Icon = t.icon;
              const active = inspectorTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setInspectorTab(t.id as 'validation' | 'rag' | 'versions')}
                  className={`flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                    active
                      ? 'bg-[var(--kh-accent-soft)] text-[var(--kh-accent-hover)]'
                      : 'text-[var(--kh-text-secondary)] hover:text-white'
                  }`}
                >
                  <Icon size={12} />
                  <span>{t.label}</span>
                  {typeof t.count === 'number' && t.count > 0 ? (
                    <span className="text-[10px] opacity-75">({t.count})</span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="p-3.5 max-h-[540px] overflow-y-auto space-y-3 text-xs custom-scrollbar">
            {inspectorTab === 'validation' ? (
              <>
                {validation ? (
                  <div className="grid grid-cols-2 gap-2">
                    <div className="p-2.5 rounded border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-canvas)]/50">
                      <div className="text-[11px] text-[var(--kh-text-muted)]">تأیید صوتی واقعی</div>
                      <div className="text-base font-bold text-emerald-300 mt-0.5 kh-num">
                        {validation.acousticVerifiedCount.toLocaleString('fa-IR')}
                      </div>
                    </div>
                    <div className="p-2.5 rounded border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-canvas)]/50">
                      <div className="text-[11px] text-[var(--kh-text-muted)]">تخمین / نیازمند بررسی</div>
                      <div className="text-base font-bold text-amber-300 mt-0.5 kh-num">
                        {(validation.estimatedCount + validation.uncertainCount).toLocaleString('fa-IR')}
                      </div>
                    </div>
                  </div>
                ) : null}

                {!validation?.issues.length ? (
                  <div className="py-6 text-center text-emerald-300/90">
                    هیچ خطای ساختاری یا تداخلی یافت نشد.
                  </div>
                ) : (
                  <div className="space-y-1.5">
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
                        className={`w-full text-right p-2 rounded border text-[11px] cursor-pointer transition-colors ${
                          iss.severity === 'error'
                            ? 'border-red-500/35 bg-red-500/10 text-red-200'
                            : iss.severity === 'warning'
                              ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                              : 'border-[var(--kh-border-subtle)] bg-[var(--adm-bg-canvas)]/50 text-[var(--kh-text-secondary)]'
                        }`}
                      >
                        {iss.message}
                      </button>
                    ))}
                  </div>
                )}

                {draftStatus === 'awaiting_review' ? (
                  <div className="pt-2 border-t border-[var(--kh-border-subtle)] flex justify-end">
                    <AdminButton size="sm" variant="danger" onClick={onRejectDraft}>
                      رد کردن پیش‌نویس فعلی
                    </AdminButton>
                  </div>
                ) : null}
              </>
            ) : null}

            {inspectorTab === 'rag' ? (
              <div className="space-y-3">
                <div className="p-2.5 rounded border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-canvas)]/50 space-y-1">
                  <div className="font-bold text-[var(--kh-text-primary)]">پروفایل آکوستیک ایزوله ترک</div>
                  {acousticSummary ? (
                    <div className="grid grid-cols-2 gap-1.5 text-[11px] text-[var(--kh-text-secondary)] pt-1">
                      <span>نواحی آواز: {acousticSummary.vocalRegionsCount}</span>
                      <span>فواصل بی‌کلام: {acousticSummary.instrumentalGapsCount}</span>
                      <span>پوشش آواز: {Math.round(acousticSummary.vocalCoverageRatio * 100)}%</span>
                      <span>نویز پایه: {acousticSummary.noiseFloorDb} dB</span>
                    </div>
                  ) : (
                    <div className="text-[11px] text-[var(--kh-text-muted)]">هنوز تحلیل صوتی ثبت نشده است.</div>
                  )}
                </div>

                <div>
                  <div className="font-bold text-[var(--kh-text-primary)] mb-1.5">
                    تاریخچه اصلاحات دستی ثبت‌شده در RAG ({manualCorrections.length})
                  </div>
                  {manualCorrections.length === 0 ? (
                    <div className="text-[11px] text-[var(--kh-text-muted)]">
                      هنوز اصلاح دستی برای این ترک ثبت نشده است. هر ویرایش شما پس از ذخیره در حافظه اختصاصی همین ترک حفظ می‌شود.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {[...manualCorrections].reverse().slice(0, 20).map((c) => (
                        <div
                          key={c.id}
                          className="p-2 rounded border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-canvas)]/50 space-y-1"
                        >
                          <div className="flex items-center justify-between text-[10px] text-[var(--kh-text-muted)]">
                            <span className="kh-ltr">
                              {formatMsToTimestamp(c.startMs)} – {formatMsToTimestamp(c.endMs)}
                            </span>
                            <span>{c.by}</span>
                          </div>
                          {c.originalText !== c.correctedText ? (
                            <div className="text-[11px]">
                              <div className="line-through text-red-300/70">{c.originalText || '—'}</div>
                              <div className="text-teal-200">{c.correctedText}</div>
                            </div>
                          ) : (
                            <div className="text-[11px] text-teal-200">{c.note || 'تنظیم زمان'}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : null}

            {inspectorTab === 'versions' ? (
              <div className="space-y-2">
                {versions.length === 0 ? (
                  <div className="py-6 text-center text-[var(--kh-text-muted)]">
                    هنوز هیچ نسخه‌ای در تاریخچه این ترک ذخیره نشده است.
                  </div>
                ) : (
                  [...versions].reverse().map((ver) => (
                    <div
                      key={ver.versionId}
                      className="p-2.5 rounded border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-canvas)]/50 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[var(--kh-text-primary)]">{ver.action}</span>
                        <span className="text-[10px] text-[var(--kh-text-muted)] kh-ltr">
                          {new Date(ver.createdAt).toLocaleString('fa-IR')}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--kh-text-secondary)]">
                        {ver.note || ver.source} · {ver.syncedLines?.length || 0} خط · توسط {ver.createdBy}
                      </div>
                      <div className="flex justify-end">
                        <AdminButton
                          size="sm"
                          variant="secondary"
                          onClick={() => setRollbackTarget(ver)}
                          disabled={Boolean(busyAction)}
                        >
                          <RotateCcw size={12} />
                          بازگردانی این نسخه
                        </AdminButton>
                      </div>
                    </div>
                  ))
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
            آیا مطمئن هستید که می‌خواهید <strong className="text-white">{nonInstrumentalCount} خط زمان‌بندی‌شده</strong> را برای نوای «{trackTitle}» در کاتالوگ عمومی خیمه منتشر کنید؟
          </p>
          <p className="text-[var(--kh-text-muted)]">
            در صورت وجود متن قبلی، یک نسخه پشتیبان کامل پیش از انتشار در تاریخچه نسخه‌ها ذخیره خواهد شد تا امکان بازگردانی آنی وجود داشته باشد.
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
          نسخه فعلی منتشرشده ابتدا بکاپ گرفته می‌شود و سپس متن زنده نوا به نسخه انتخاب‌شده ({rollbackTarget?.syncedLines?.length || 0} خط) بازگردانی خواهد شد.
        </p>
      </AdminModal>
    </div>
  );
}
