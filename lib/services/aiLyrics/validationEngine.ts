import type {
  AcousticAnalysisSummary,
  StudioLyricSegment,
  ValidationIssue,
  ValidationReviewCategory,
  ValidationSummary,
} from '../../../src/shared/aiLyricsTypes';

/**
 * Independent Structural & Acoustic Alignment Validation Engine.
 * Never assumes Gemini's output or raw timestamps are valid without verification.
 */
export function validateLyricsSegments(
  rawSegments: StudioLyricSegment[],
  opts: {
    durationMs: number;
    acousticSummary?: AcousticAnalysisSummary | null;
  },
): {
  segments: StudioLyricSegment[];
  summary: ValidationSummary;
} {
  const durationMs = Math.max(0, Math.round(Number(opts.durationMs) || 0));
  const acoustic = opts.acousticSummary || null;
  const issues: ValidationIssue[] = [];

  const sorted = [...rawSegments].sort((a, b) => a.startMs - b.startMs);

  let highConfidenceCount = 0;
  let needsReviewCount = 0;
  let uncertainCount = 0;
  let invalidCount = 0;
  let estimatedCount = 0;
  let acousticVerifiedCount = 0;
  let confSum = 0;
  let acousticSum = 0;

  const validatedSegments: StudioLyricSegment[] = sorted.map((seg, idx) => {
    const segIssues: string[] = [];
    const text = String(seg.text || '').trim();
    const startMs = Math.round(Number(seg.startMs) || 0);
    const endMs = Math.round(Number(seg.endMs) || 0);
    const confidence = Math.max(0, Math.min(1, Number(seg.confidence) || 0));
    const acousticSupportScore = Math.max(0, Math.min(1, Number(seg.acousticSupportScore) || 0));
    const estimated = Boolean(seg.estimated);

    let hasInvalidError = false;
    let hasWarning = false;

    if (!text && seg.status !== 'instrumental') {
      hasInvalidError = true;
      const msg = 'متن این بخش خالی یا نامعتبر است.';
      segIssues.push(msg);
      issues.push({
        segmentId: seg.id,
        segmentIndex: idx,
        code: 'EMPTY_TEXT',
        severity: 'error',
        message: `خط ${idx + 1}: ${msg}`,
      });
    }

    if (startMs < 0 || endMs <= startMs) {
      hasInvalidError = true;
      const msg = 'زمان شروع باید کمتر از زمان پایان و غیرمنفی باشد.';
      segIssues.push(msg);
      issues.push({
        segmentId: seg.id,
        segmentIndex: idx,
        code: 'INVALID_RANGE',
        severity: 'error',
        message: `خط ${idx + 1}: ${msg}`,
      });
    }

    if (durationMs > 0 && (startMs > durationMs || endMs > durationMs + 500)) {
      hasInvalidError = true;
      const msg = 'زمان‌بندی از طول کل فایل صوتی فراتر رفته است.';
      segIssues.push(msg);
      issues.push({
        segmentId: seg.id,
        segmentIndex: idx,
        code: 'OUT_OF_DURATION',
        severity: 'error',
        message: `خط ${idx + 1}: ${msg}`,
      });
    }

    if (idx > 0) {
      const prev = sorted[idx - 1];
      if (startMs < prev.startMs) {
        hasInvalidError = true;
        const msg = 'ترتیب زمانی بخش‌ها صعودی نیست.';
        segIssues.push(msg);
        issues.push({
          segmentId: seg.id,
          segmentIndex: idx,
          code: 'OUT_OF_ORDER',
          severity: 'error',
          message: `خط ${idx + 1}: ${msg}`,
        });
      } else if (startMs < prev.endMs - 150) {
        hasWarning = true;
        const overlapMs = prev.endMs - startMs;
        const msg = `هم‌پوشانی زمانی با خط قبلی (${overlapMs}ms).`;
        segIssues.push(msg);
        issues.push({
          segmentId: seg.id,
          segmentIndex: idx,
          code: 'OVERLAP',
          severity: 'warning',
          message: `خط ${idx + 1}: ${msg}`,
        });
      }

      const gapMs = startMs - prev.endMs;
      if (gapMs > 18_000 && acoustic) {
        const hasVocalInGap = acoustic.regions.some(
          (r) => r.kind === 'vocal' && r.startMs >= prev.endMs + 1500 && r.endMs <= startMs - 1500 && r.endMs - r.startMs >= 2500,
        );
        if (hasVocalInGap) {
          hasWarning = true;
          const msg = `در فاصله ${Math.round(gapMs / 1000)} ثانیه‌ای قبل از این خط، صدای آواز شناسایی شده اما متنی ثبت نشده است.`;
          segIssues.push(msg);
          issues.push({
            segmentId: seg.id,
            segmentIndex: idx,
            code: 'UNEXPLAINED_GAP',
            severity: 'warning',
            message: `خط ${idx + 1}: ${msg}`,
          });
        }
      }
    }

    const durSec = Math.max(0.1, (endMs - startMs) / 1000);
    const charCount = text.replace(/\s+/g, '').length;
    if (charCount > 0 && seg.status !== 'instrumental') {
      const charsPerSec = charCount / durSec;
      if (charsPerSec > 28 && charCount >= 10) {
        hasWarning = true;
        const msg = `سرعت بیان غیرطبیعی بالا (${charsPerSec.toFixed(1)} کاراکتر/ثانیه) — احتمال کوتاهی بیش از حد بازه.`;
        segIssues.push(msg);
        issues.push({
          segmentId: seg.id,
          segmentIndex: idx,
          code: 'SUSPICIOUS_SPEED_FAST',
          severity: 'warning',
          message: `خط ${idx + 1}: ${msg}`,
        });
      } else if (durSec > 14 && charsPerSec < 1.1 && seg.status !== 'manually_corrected') {
        hasWarning = true;
        const msg = `بازه زمانی بسیار طولانی (${durSec.toFixed(1)}s) نسبت به طول متن — احتمال دربرگرفتن سکوت یا موسیقی.`;
        segIssues.push(msg);
        issues.push({
          segmentId: seg.id,
          segmentIndex: idx,
          code: 'SUSPICIOUS_SPEED_SLOW',
          severity: 'warning',
          message: `خط ${idx + 1}: ${msg}`,
        });
      }
    }

    if (acoustic && seg.status !== 'instrumental') {
      const insideGap = acoustic.instrumentalGaps.some(
        (g) => startMs >= g.startMs + 250 && endMs <= g.endMs - 250,
      );
      if (insideGap || (acousticSupportScore < 0.25 && seg.alignmentSource !== 'manual')) {
        hasWarning = true;
        const msg = 'شواهد صوتی آواز در این بازه بسیار ضعیف است (احتمال بخش بی‌کلام یا انحراف زمانی).';
        segIssues.push(msg);
        issues.push({
          segmentId: seg.id,
          segmentIndex: idx,
          code: 'INSTRUMENTAL_BLEED',
          severity: 'warning',
          message: `خط ${idx + 1}: ${msg}`,
        });
      }
    }

    if (seg.status === 'uncertain') {
      hasWarning = true;
      const msg = seg.uncertainReason || 'عبارت نامطمئن — نیازمند بازبینی انسانی.';
      segIssues.push(msg);
      issues.push({
        segmentId: seg.id,
        segmentIndex: idx,
        code: 'UNCERTAIN_PHRASE',
        severity: 'warning',
        message: `خط ${idx + 1}: ${msg}`,
      });
    } else if (confidence < 0.68 && seg.status !== 'manually_corrected' && seg.status !== 'approved') {
      hasWarning = true;
      const msg = `اطمینان پایین مدل (${Math.round(confidence * 100)}%).`;
      segIssues.push(msg);
      issues.push({
        segmentId: seg.id,
        segmentIndex: idx,
        code: 'LOW_CONFIDENCE',
        severity: 'warning',
        message: `خط ${idx + 1}: ${msg}`,
      });
    }

    if (estimated && seg.alignmentSource !== 'manual') {
      issues.push({
        segmentId: seg.id,
        segmentIndex: idx,
        code: 'ESTIMATED_ALIGNMENT',
        severity: 'info',
        message: `خط ${idx + 1}: زمان‌بندی تخمینی است و تأیید کامل صوتی ندارد.`,
      });
    }

    let reviewCategory: ValidationReviewCategory;
    if (hasInvalidError) {
      reviewCategory = 'invalid';
      invalidCount += 1;
    } else if (seg.status === 'uncertain' || (confidence < 0.55 && seg.status !== 'manually_corrected' && seg.status !== 'approved')) {
      reviewCategory = 'uncertain';
      uncertainCount += 1;
    } else if (
      seg.status === 'manually_corrected' ||
      seg.status === 'approved' ||
      (!hasWarning && !estimated && confidence >= 0.8 && acousticSupportScore >= 0.55)
    ) {
      reviewCategory = 'high_confidence';
      highConfidenceCount += 1;
    } else {
      reviewCategory = 'needs_review';
      needsReviewCount += 1;
    }

    if (estimated && seg.alignmentSource !== 'manual') {
      estimatedCount += 1;
    } else if (acousticSupportScore >= 0.55 || seg.alignmentSource === 'manual') {
      acousticVerifiedCount += 1;
    }

    confSum += confidence;
    acousticSum += acousticSupportScore;

    const nextOrigin =
      seg.status === 'approved'
        ? 'approved'
        : seg.status === 'manually_corrected'
          ? 'manually_corrected'
          : reviewCategory === 'high_confidence' && !hasInvalidError
            ? 'validated'
            : seg.origin || 'raw_ai';

    return {
      ...seg,
      startMs,
      endMs: durationMs > 0 ? Math.min(endMs, durationMs) : endMs,
      confidence,
      acousticSupportScore,
      estimated,
      reviewCategory,
      origin: nextOrigin,
      validationIssues: segIssues,
    };
  });

  const nonInstrumentalCount = validatedSegments.filter((s) => s.status !== 'instrumental').length;
  const total = validatedSegments.length;
  const overallCategory: ValidationReviewCategory =
    invalidCount > 0 || nonInstrumentalCount === 0
      ? 'invalid'
      : uncertainCount > 0
        ? 'uncertain'
        : needsReviewCount > Math.ceil(total * 0.25)
          ? 'needs_review'
          : 'high_confidence';

  const valid = invalidCount === 0 && nonInstrumentalCount > 0;
  // Never automatically allow publish if structural errors exist or no lyric lines exist
  const canPublish = valid;

  return {
    segments: validatedSegments,
    summary: {
      valid,
      canPublish,
      overallCategory,
      totalSegments: total,
      highConfidenceCount,
      needsReviewCount,
      uncertainCount,
      invalidCount,
      estimatedCount,
      acousticVerifiedCount,
      averageConfidence: total > 0 ? Number((confSum / total).toFixed(3)) : 0,
      averageAcousticSupport: total > 0 ? Number((acousticSum / total).toFixed(3)) : 0,
      issues,
    },
  };
}
