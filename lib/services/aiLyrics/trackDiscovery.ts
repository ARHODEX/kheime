import type { MontiboxDataStore } from '../../persistence/montiboxDataStore';
import { catalogPathFromLyricsClientInput, findLyricsEntry } from '../../../src/shared/lyricsPath';
import type {
  DiscoveryCategory,
  DiscoveryTrackItem,
  LyricsJobRecord,
  LyricsStudioJobState,
  TrackRagMemory,
} from '../../../src/shared/aiLyricsTypes';
import { parseLrcSyncedBody } from '../../utils/lyricsSync';
import type { LyricsDoc } from '../lyricsStore';

export type DiscoveryQuery = {
  category?: DiscoveryCategory | 'all' | 'awaiting_review' | 'failed';
  q?: string;
  sort?: 'default' | 'title' | 'artist' | 'duration_desc' | 'duration_asc' | 'recent_processed';
  page?: number;
  pageSize?: number;
};

export interface DiscoveryResult {
  items: DiscoveryTrackItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  counts: {
    all: number;
    missing_lyrics: number;
    missing_timestamps: number;
    incomplete_timestamps: number;
    complete: number;
    awaiting_review: number;
    failed: number;
  };
}

/**
 * Pure read-only evaluator classifying a track's lyrics & timestamp health
 * into Category A (missing_lyrics), B (missing_timestamps), C (incomplete_timestamps), or D (complete).
 */
export function classifyTrackLyricsHealth(
  entry: Record<string, unknown> | null | undefined,
  durationSec: number,
): {
  category: DiscoveryCategory;
  lyricsStatus: 'none' | 'plain' | 'synced';
  timestampStatus: 'missing' | 'incomplete' | 'valid';
  timestampIssues: string[];
} {
  if (!entry) {
    return {
      category: 'missing_lyrics',
      lyricsStatus: 'none',
      timestampStatus: 'missing',
      timestampIssues: ['هیچ متنی برای این نوا ثبت نشده است.'],
    };
  }

  const rawText = String(entry.text ?? '').trim();
  const rawLrc = String(entry.rawLrc ?? '').trim();
  const storedSynced = Array.isArray(entry.syncedLines)
    ? (entry.syncedLines as Array<{ time?: unknown; text?: unknown }>)
    : [];

  const parsedLrc = rawLrc
    ? parseLrcSyncedBody(rawLrc)
    : rawText && /\[\d+:\d+/.test(rawText)
      ? parseLrcSyncedBody(rawText)
      : [];

  const effectiveLines =
    storedSynced.length > 0
      ? storedSynced
          .map((l) => ({ time: Number(l?.time), text: String(l?.text ?? '').trim() }))
          .filter((l) => l.text.length > 0)
      : parsedLrc;

  const hasPlainText = rawText.length > 0;

  if (!hasPlainText && effectiveLines.length === 0) {
    return {
      category: 'missing_lyrics',
      lyricsStatus: 'none',
      timestampStatus: 'missing',
      timestampIssues: ['متن ثبت‌شده خالی است.'],
    };
  }

  if (effectiveLines.length === 0) {
    return {
      category: 'missing_timestamps',
      lyricsStatus: 'plain',
      timestampStatus: 'missing',
      timestampIssues: ['متن ساده دارد اما فاقد زمان‌بندی (Synced) است.'],
    };
  }

  // Category C checks: malformed, too few lines vs plain text, invalid/descending timestamps, overrun
  const issues: string[] = [];
  const plainLineCount = rawText
    ? rawText.split(/\r?\n/).filter((l) => l.trim().length > 0).length
    : 0;

  if (effectiveLines.length < 2) {
    issues.push('تعداد خطوط زمان‌دار کمتر از حد استاندارد است (کمتر از ۲ خط).');
  }
  if (plainLineCount >= 4 && effectiveLines.length < Math.floor(plainLineCount * 0.6)) {
    issues.push(`تنها ${effectiveLines.length} از ${plainLineCount} خط دارای تایم‌کد معتبر هستند.`);
  }

  let prevTime = -1;
  let invalidOrderCount = 0;
  let overrunCount = 0;
  let nanCount = 0;

  for (const line of effectiveLines) {
    if (!Number.isFinite(line.time) || line.time < 0) {
      nanCount += 1;
      continue;
    }
    if (line.time < prevTime) {
      invalidOrderCount += 1;
    }
    prevTime = line.time;
    if (durationSec > 10 && line.time > durationSec + 5) {
      overrunCount += 1;
    }
  }

  if (nanCount > 0) issues.push(`${nanCount} خط دارای زمان نامعتبر یا منفی است.`);
  if (invalidOrderCount > 0) issues.push(`${invalidOrderCount} مورد عدم ترتیب صعودی در زمان‌بندی وجود دارد.`);
  if (overrunCount > 0) issues.push(`${overrunCount} خط زمان‌بندی فراتر از طول کل ترک دارد.`);

  if (
    durationSec >= 90 &&
    effectiveLines.length >= 2 &&
    Number.isFinite(effectiveLines[effectiveLines.length - 1].time) &&
    effectiveLines[effectiveLines.length - 1].time < durationSec * 0.35
  ) {
    issues.push('زمان‌بندی در بخش ابتدایی قطع شده و ادامه ترک پوشش داده نشده است.');
  }

  if (issues.length > 0) {
    return {
      category: 'incomplete_timestamps',
      lyricsStatus: 'synced',
      timestampStatus: 'incomplete',
      timestampIssues: issues,
    };
  }

  return {
    category: 'complete',
    lyricsStatus: 'synced',
    timestampStatus: 'valid',
    timestampIssues: [],
  };
}

/**
 * Pure Read-Only Discovery Engine:
 * Inspects musicIndex + lyrics document + persisted Studio jobs/RAG memories
 * without modifying any catalog or lyrics records.
 */
export async function discoverCatalogLyricsStatus(
  opts: {
    store: MontiboxDataStore;
    musicIndex: Array<Record<string, unknown>>;
    lyricsDoc: LyricsDoc;
    jobsByTrack: Map<string, LyricsJobRecord>;
    ragIndexMap: Map<
      string,
      Pick<
        TrackRagMemory,
        | 'draftStatus'
        | 'lastProcessedAt'
        | 'attemptsCount'
        | 'lastJobId'
        | 'detectedLanguage'
        | 'languageLocked'
        | 'languageUncertain'
      >
    >;
  },
  query: DiscoveryQuery = {},
): Promise<DiscoveryResult> {
  const counts = {
    all: 0,
    missing_lyrics: 0,
    missing_timestamps: 0,
    incomplete_timestamps: 0,
    complete: 0,
    awaiting_review: 0,
    failed: 0,
  };

  const rows: DiscoveryTrackItem[] = [];

  for (const t of opts.musicIndex) {
    if (!t || !t.path) continue;
    const rawPath = String(t.path);
    const trackKey = catalogPathFromLyricsClientInput(rawPath);
    if (!trackKey) continue;

    const durationSec = Math.max(0, Math.round(Number(t.duration) || 0));
    const found = findLyricsEntry(opts.lyricsDoc as unknown as { entries: Record<string, Record<string, unknown>> }, trackKey);
    const health = classifyTrackLyricsHealth(found.entry as Record<string, unknown> | null, durationSec);

    const job = opts.jobsByTrack.get(trackKey);
    const rag = opts.ragIndexMap.get(trackKey);

    let processingStatus: LyricsStudioJobState = job?.state || 'DISCOVERED';
    if (!job) {
      if (rag?.draftStatus === 'awaiting_review') processingStatus = 'AWAITING_REVIEW';
      else if (rag?.draftStatus === 'approved') processingStatus = 'APPROVED';
      else if (rag?.draftStatus === 'published') processingStatus = 'PUBLISHED';
      else if (health.category !== 'complete') processingStatus = 'READY';
    }

    counts.all += 1;
    counts[health.category] += 1;
    if (processingStatus === 'AWAITING_REVIEW' || rag?.draftStatus === 'awaiting_review') {
      counts.awaiting_review += 1;
    }
    if (processingStatus === 'FAILED') {
      counts.failed += 1;
    }

    rows.push({
      trackKey,
      trackId: t.trackId ? String(t.trackId) : undefined,
      mediaAssetId: t.mediaAssetId ? String(t.mediaAssetId) : undefined,
      title: String(t.title || t.name || trackKey.split('/').pop() || 'نوا')
        .replace(/\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i, '')
        .trim(),
      titleEn: t.titleEn ? String(t.titleEn).trim() : undefined,
      artist: String(t.artist || 'نامشخص').trim(),
      album: t.album ? String(t.album).trim() : undefined,
      durationSec,
      durationMs: durationSec * 1000,
      category: health.category,
      lyricsStatus: health.lyricsStatus,
      timestampStatus: health.timestampStatus,
      timestampIssues: health.timestampIssues,
      processingStatus,
      lastProcessedAt: job?.completedAt || job?.updatedAt || rag?.lastProcessedAt || null,
      attemptsCount: Math.max(job?.attempts || 0, rag?.attemptsCount || 0),
      draftStatus: rag?.draftStatus || 'none',
      lastJobId: job?.jobId || rag?.lastJobId,
      ...(job?.detectedLanguage || rag?.detectedLanguage
        ? { detectedLanguage: job?.detectedLanguage || rag?.detectedLanguage }
        : {}),
      ...(typeof (job?.languageLocked ?? rag?.languageLocked) === 'boolean'
        ? { languageLocked: job?.languageLocked ?? rag?.languageLocked }
        : {}),
      ...(typeof (job?.languageUncertain ?? rag?.languageUncertain) === 'boolean'
        ? { languageUncertain: job?.languageUncertain ?? rag?.languageUncertain }
        : {}),
      hasCover: Boolean(t.hasCover),
    });
  }

  let filtered = rows;
  const cat = query.category || 'all';
  if (cat === 'awaiting_review') {
    filtered = filtered.filter((r) => r.processingStatus === 'AWAITING_REVIEW' || r.draftStatus === 'awaiting_review');
  } else if (cat === 'failed') {
    filtered = filtered.filter((r) => r.processingStatus === 'FAILED');
  } else if (cat !== 'all') {
    filtered = filtered.filter((r) => r.category === cat);
  } else {
    // By default in queue discovery ('all' vs explicit 'complete'), keep everything searchable;
    // callers filter for queue candidates or 'complete'.
  }

  const q = String(query.q || '').trim().toLowerCase();
  if (q) {
    filtered = filtered.filter((r) =>
      `${r.title} ${r.titleEn || ''} ${r.artist} ${r.album || ''} ${r.trackId || ''} ${r.trackKey}`
        .toLowerCase()
        .includes(q),
    );
  }

  const sort = query.sort || 'default';
  filtered.sort((a, b) => {
    if (sort === 'title') return a.title.localeCompare(b.title, 'fa');
    if (sort === 'artist') return a.artist.localeCompare(b.artist, 'fa');
    if (sort === 'duration_desc') return b.durationSec - a.durationSec;
    if (sort === 'duration_asc') return a.durationSec - b.durationSec;
    if (sort === 'recent_processed') return (b.lastProcessedAt || 0) - (a.lastProcessedAt || 0);
    // Default queue priority: A (missing_lyrics) -> B (missing_timestamps) -> C (incomplete) -> D (complete)
    const prio: Record<DiscoveryCategory, number> = {
      missing_lyrics: 0,
      missing_timestamps: 1,
      incomplete_timestamps: 2,
      complete: 3,
    };
    if (prio[a.category] !== prio[b.category]) return prio[a.category] - prio[b.category];
    return a.title.localeCompare(b.title, 'fa');
  });

  const pageSize = Math.max(1, Math.min(100, Number(query.pageSize) || 25));
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.max(1, Math.min(totalPages, Number(query.page) || 1));
  const offset = (page - 1) * pageSize;

  return {
    items: filtered.slice(offset, offset + pageSize),
    total,
    page,
    pageSize,
    totalPages,
    counts,
  };
}
