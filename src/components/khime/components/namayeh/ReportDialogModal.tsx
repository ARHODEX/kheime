import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, FileText, Loader2, X } from 'lucide-react';
import {
  getReportReasonsForKind,
  type ReportCategoryKind,
} from '../../../../shared/reportReasons';

export type StructuredReportSubmission = {
  reason: string;
  reasonCode: string;
  reasonLabel: string;
  details: string;
  suggestedLyrics?: string;
  language?: string;
};

type Props = {
  open: boolean;
  kind?: ReportCategoryKind;
  targetTitle?: string;
  targetKindLabel?: string;
  onClose: () => void;
  onSubmit: (reason: string, structured: StructuredReportSubmission) => Promise<void> | void;
};

export function ReportDialogModal({
  open,
  kind = 'track',
  targetTitle,
  targetKindLabel = 'محتوا',
  onClose,
  onSubmit,
}: Props) {
  const presets = useMemo(() => getReportReasonsForKind(kind), [kind]);
  const [selectedCode, setSelectedCode] = useState<string>('');
  const [details, setDetails] = useState('');
  const [suggestedLyrics, setSuggestedLyrics] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const selectedPreset = useMemo(
    () => presets.find((p) => p.code === selectedCode) || null,
    [presets, selectedCode],
  );

  useEffect(() => {
    if (open) {
      setSelectedCode('');
      setDetails('');
      setSuggestedLyrics('');
      setSubmitting(false);
    }
  }, [open, kind]);

  useEffect(() => {
    if (!open || submitting) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const canSubmit = Boolean(selectedCode || details.trim() || suggestedLyrics.trim());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    const reasonLabel = selectedPreset?.label || 'سایر موارد';
    const reasonCode = selectedPreset?.code || 'other';
    const cleanDetails = details.trim();
    const cleanLyrics = suggestedLyrics.trim();
    const parts = [selectedPreset?.label, cleanDetails].filter(Boolean);
    const reason = parts.join(' — ') || (cleanLyrics ? 'پیشنهاد متن شعر' : 'گزارش کاربر');
    const lang = typeof navigator !== 'undefined' ? navigator.language || 'fa' : 'fa';
    setSubmitting(true);
    try {
      await onSubmit(reason, {
        reason,
        reasonCode,
        reasonLabel,
        details: cleanDetails,
        ...(cleanLyrics ? { suggestedLyrics: cleanLyrics } : {}),
        language: lang,
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[var(--kh-z-modal)] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label={`گزارش ${targetKindLabel}`}
      onClick={() => !submitting && onClose()}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-[var(--kh-bg-elevated)] border border-[var(--kh-border-default)] rounded-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
      >
        <div className="px-5 py-3.5 border-b border-[var(--kh-border-subtle)] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle size={18} className="text-amber-400 shrink-0" aria-hidden />
            <h3 className="text-sm sm:text-base font-black text-[var(--kh-text-primary)] truncate">
              گزارش {targetKindLabel}
            </h3>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] -ml-2 rounded-xl flex items-center justify-center text-[var(--kh-text-muted)] hover:bg-[var(--kh-bg-hover)] hover:text-[var(--kh-text-primary)] transition-colors"
            aria-label="بستن"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto custom-scrollbar">
          {targetTitle ? (
            <div className="rounded-xl bg-white/[0.04] border border-white/8 px-3.5 py-2.5 text-xs text-gray-300">
              <span className="text-gray-500">مورد انتخاب‌شده: </span>
              <span className="font-bold text-white">{targetTitle}</span>
            </div>
          ) : null}

          <div className="space-y-2">
            <p className="text-xs font-bold text-gray-300">علت گزارش را انتخاب کنید:</p>
            <div className="grid grid-cols-1 gap-1.5">
              {presets.map((preset) => {
                const active = selectedCode === preset.code;
                return (
                  <button
                    key={preset.code}
                    type="button"
                    onClick={() => setSelectedCode(active ? '' : preset.code)}
                    className={`w-full text-right px-3.5 py-2.5 rounded-xl border text-xs font-bold transition-colors min-h-[42px] ${
                      active
                        ? 'bg-amber-500/20 border-amber-400/50 text-amber-100'
                        : 'bg-white/[0.03] border-white/8 text-gray-300 hover:bg-white/[0.06]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          {selectedPreset?.allowsSuggestedLyrics ? (
            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-teal-300 flex items-center gap-1.5">
                <FileText size={13} />
                متن شعر پیشنهادی یا اصلاحی شما
              </span>
              <textarea
                rows={4}
                maxLength={12000}
                value={suggestedLyrics}
                onChange={(e) => setSuggestedLyrics(e.target.value)}
                placeholder="اگر متن کامل یا اصلاح‌شده این نوا را دارید اینجا بنویسید…"
                className="w-full bg-black/40 border border-teal-400/30 rounded-xl px-3.5 py-2.5 text-sm text-white outline-none focus:border-teal-400 resize-y leading-7"
              />
            </label>
          ) : null}

          <label className="block space-y-1.5">
            <span className="text-xs font-bold text-gray-300">
              {selectedPreset?.requiresDetails && !selectedPreset?.allowsSuggestedLyrics
                ? 'توضیحات (لطفاً بنویسید)'
                : 'توضیحات تکمیلی (اختیاری)'}
            </span>
            <textarea
              rows={3}
              maxLength={2000}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder={selectedPreset?.placeholder || 'لطفاً جزئیات بیشتر را بنویسید…'}
              className="w-full bg-black/40 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white outline-none focus:border-amber-400/50 resize-none"
            />
          </label>
        </div>

        <div className="px-5 py-3.5 border-t border-[var(--kh-border-subtle)] flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl bg-[var(--kh-bg-surface)] hover:bg-[var(--kh-bg-hover)] text-xs font-bold text-[var(--kh-text-secondary)] min-h-[44px]"
          >
            انصراف
          </button>
          <button
            type="submit"
            disabled={submitting || !canSubmit}
            className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-black text-xs font-black min-h-[44px] inline-flex items-center gap-1.5"
          >
            {submitting ? <Loader2 size={14} className="animate-spin" /> : null}
            {submitting ? 'در حال ارسال…' : 'ثبت گزارش'}
          </button>
        </div>
      </form>
    </div>
  );
}
