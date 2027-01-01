import crypto from 'crypto';
import type { MontiboxDataStore } from '../../persistence/montiboxDataStore';
import { atomicMutateAppDocument } from '../../persistence/atomicDocHelper';
import { catalogPathFromLyricsClientInput } from '../../../src/shared/lyricsPath';
import type {
  LyricsVersionSnapshot,
  StudioLyricSegment,
  TrackRagManualCorrection,
  TrackRagMemory,
} from '../../../src/shared/aiLyricsTypes';

const RAG_DOC_PREFIX = 'ai_lyrics_rag_';
const RAG_INDEX_DOC_ID = 'ai_lyrics_rag_index';
const MAX_VERSIONS_PER_TRACK = 20;
const MAX_CORRECTIONS_PER_TRACK = 100;

export type TrackRagIndexEntry = Pick<
  TrackRagMemory,
  | 'trackKey'
  | 'draftStatus'
  | 'lastProcessedAt'
  | 'attemptsCount'
  | 'lastJobId'
  | 'detectedLanguage'
  | 'languageLocked'
  | 'languageUncertain'
> & { updatedAt: number };

export function trackKeyToRagDocId(rawTrackKey: string): string {
  const canon = catalogPathFromLyricsClientInput(rawTrackKey);
  const hash = crypto.createHash('sha256').update(canon).digest('hex').slice(0, 32);
  return `${RAG_DOC_PREFIX}${hash}`;
}

export function createEmptyTrackRagMemory(input: {
  trackKey: string;
  trackId?: string;
  title: string;
  artist: string;
  album?: string;
  durationMs: number;
}): TrackRagMemory {
  const canon = catalogPathFromLyricsClientInput(input.trackKey);
  return {
    version: 1,
    trackKey: canon,
    ...(input.trackId ? { trackId: input.trackId } : {}),
    title: input.title,
    artist: input.artist,
    ...(input.album ? { album: input.album } : {}),
    durationMs: Math.max(0, Math.round(input.durationMs || 0)),
    draftSegments: [],
    manualCorrections: [],
    uncertainPhrases: [],
    draftStatus: 'none',
    attemptsCount: 0,
    versions: [],
    updatedAt: Date.now(),
  };
}

/**
 * Loads strictly isolated RAG memory belonging exclusively to `trackKey`.
 * Never mixes or returns data from another track.
 */
export async function loadTrackRagMemory(
  store: MontiboxDataStore,
  rawTrackKey: string,
): Promise<TrackRagMemory | null> {
  const canon = catalogPathFromLyricsClientInput(rawTrackKey);
  if (!canon) return null;
  const docId = trackKeyToRagDocId(canon);
  const doc = await store.loadAppDocument<TrackRagMemory | null>(docId);
  if (!doc || typeof doc !== 'object') return null;
  // Strict isolation check: verify stored trackKey matches requested track
  if (catalogPathFromLyricsClientInput(doc.trackKey) !== canon) {
    return null;
  }
  return doc;
}

export async function loadRagIndexMap(
  store: MontiboxDataStore,
): Promise<Map<string, TrackRagIndexEntry>> {
  const raw = await store.loadAppDocument<{ entries?: Record<string, TrackRagIndexEntry> } | null>(
    RAG_INDEX_DOC_ID,
  );
  const map = new Map<string, TrackRagIndexEntry>();
  if (raw?.entries && typeof raw.entries === 'object') {
    for (const [k, v] of Object.entries(raw.entries)) {
      if (!v || typeof v !== 'object') continue;
      map.set(catalogPathFromLyricsClientInput(k), v);
    }
  }
  return map;
}

function normalizeRagMemory(memory: TrackRagMemory, canon: string): TrackRagMemory {
  const uncertainPhrases = (memory.draftSegments || [])
    .filter(
      (s) =>
        s.status === 'uncertain' ||
        s.reviewCategory === 'uncertain' ||
        s.reviewCategory === 'conflicting' ||
        Boolean(s.unintelligible),
    )
    .map((s) => ({
      segmentId: s.id,
      text: s.text,
      startMs: s.startMs,
      endMs: s.endMs,
      reason:
        s.uncertainReason ||
        (s.reviewCategory === 'conflicting'
          ? 'اختلاف بین کاندیداهای بازشنوایی'
          : s.unintelligible
            ? 'صدای نامفهوم'
            : 'عبارت نیازمند بازبینی انسانی'),
      resolved: false,
    }));

  // Compact older version snapshots (> newest 5) to keep MongoDB documents comfortably small
  const rawVersions = (memory.versions || []).slice(-MAX_VERSIONS_PER_TRACK);
  const compactCutoff = Math.max(0, rawVersions.length - 5);
  const versions = rawVersions.map((snap, idx) => {
    if (idx >= compactCutoff || !Array.isArray(snap.segments)) return snap;
    return {
      ...snap,
      segments: snap.segments.map((seg) => ({
        ...seg,
        candidates: undefined,
        wordFlags: undefined,
        validationIssues: undefined,
      })),
    };
  });

  return {
    ...memory,
    version: 1,
    trackKey: canon,
    uncertainPhrases,
    manualCorrections: (memory.manualCorrections || []).slice(-MAX_CORRECTIONS_PER_TRACK),
    versions,
    updatedAt: Date.now(),
  };
}

async function upsertRagIndexEntry(store: MontiboxDataStore, normalized: TrackRagMemory): Promise<void> {
  await atomicMutateAppDocument<{ version?: number; entries?: Record<string, TrackRagIndexEntry> }, void>(
    store,
    RAG_INDEX_DOC_ID,
    (current) => {
      const entries =
        current?.entries && typeof current.entries === 'object' ? { ...current.entries } : {};
      entries[normalized.trackKey] = {
        trackKey: normalized.trackKey,
        draftStatus: normalized.draftStatus,
        lastProcessedAt: normalized.lastProcessedAt,
        attemptsCount: normalized.attemptsCount,
        lastJobId: normalized.lastJobId,
        detectedLanguage: normalized.detectedLanguage,
        languageLocked: normalized.languageLocked,
        languageUncertain: normalized.languageUncertain,
        updatedAt: normalized.updatedAt,
      };
      return {
        next: { version: 1, entries },
        result: undefined,
        write: true,
      };
    },
  );
}

/**
 * Persists track-isolated RAG memory and updates the discovery index atomically across processes.
 */
export async function saveTrackRagMemory(
  store: MontiboxDataStore,
  memory: TrackRagMemory,
): Promise<TrackRagMemory> {
  const canon = catalogPathFromLyricsClientInput(memory.trackKey);
  const normalized = normalizeRagMemory(memory, canon);
  await store.saveAppDocument(trackKeyToRagDocId(canon), normalized);
  await upsertRagIndexEntry(store, normalized);
  return normalized;
}

/**
 * Atomic cross-process read-modify-write for an isolated Track RAG document.
 */
export async function mutateTrackRagMemory<R = TrackRagMemory>(
  store: MontiboxDataStore,
  rawTrackKey: string,
  mutator: (current: TrackRagMemory | null) => Promise<{ memory: TrackRagMemory; result: R; write?: boolean }> | { memory: TrackRagMemory; result: R; write?: boolean },
): Promise<R> {
  const canon = catalogPathFromLyricsClientInput(rawTrackKey);
  const docId = trackKeyToRagDocId(canon);
  let savedNormalized: TrackRagMemory | null = null;

  const result = await atomicMutateAppDocument<TrackRagMemory, R>(store, docId, async (current) => {
    const validCurrent =
      current && typeof current === 'object' && catalogPathFromLyricsClientInput(current.trackKey) === canon
        ? current
        : null;
    const out = await mutator(validCurrent);
    if (out.write === false) {
      savedNormalized = null;
      return { next: out.memory, result: out.result, write: false };
    }
    const normalized = normalizeRagMemory(out.memory, canon);
    savedNormalized = normalized;
    return { next: normalized, result: out.result, write: true };
  });

  if (savedNormalized) {
    try {
      await upsertRagIndexEntry(store, savedNormalized);
    } catch (err) {
      console.warn(`[trackRagMemory] Non-fatal index update warning for "${canon}":`, err);
    }
  }
  return result;
}

export function appendRagVersionSnapshot(
  memory: TrackRagMemory,
  snapshot: LyricsVersionSnapshot,
): TrackRagMemory {
  const versions = [...(memory.versions || []), snapshot].slice(-MAX_VERSIONS_PER_TRACK);
  return {
    ...memory,
    versions,
  };
}

export function recordManualCorrectionsDiff(
  memory: TrackRagMemory,
  prevSegments: StudioLyricSegment[],
  nextSegments: StudioLyricSegment[],
  actor: string,
): TrackRagMemory {
  const prevById = new Map(prevSegments.map((s) => [s.id, s]));
  const addedCorrections: TrackRagManualCorrection[] = [];
  const now = Date.now();

  for (const seg of nextSegments) {
    const old = prevById.get(seg.id);
    if (!old) continue;
    const textChanged = old.text.trim() !== seg.text.trim();
    const timingChanged = Math.abs(old.startMs - seg.startMs) >= 120 || Math.abs(old.endMs - seg.endMs) >= 120;
    if (textChanged || timingChanged) {
      addedCorrections.push({
        id: `corr_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        segmentId: seg.id,
        originalText: old.text,
        correctedText: seg.text,
        startMs: seg.startMs,
        endMs: seg.endMs,
        at: now,
        by: actor,
        note: textChanged && timingChanged ? 'اصلاح متن و زمان' : textChanged ? 'اصلاح متن' : 'اصلاح زمان',
      });
    }
  }

  return {
    ...memory,
    manualCorrections: [...(memory.manualCorrections || []), ...addedCorrections].slice(
      -MAX_CORRECTIONS_PER_TRACK,
    ),
  };
}

/**
 * Builds isolated, track-scoped prompt context from THIS track's RAG memory ONLY.
 * Explicitly instructs Gemini that source audio remains the primary source of truth.
 */
export function buildTrackRagPromptContext(
  memory: TrackRagMemory | null,
  windowStartMs: number,
  windowEndMs: number,
): string {
  if (!memory) return '';

  const lines: string[] = [];
  lines.push(`TRACK_CONTEXT (isolated to track "${memory.title}" by "${memory.artist}", duration ${Math.round(memory.durationMs / 1000)}s):`);

  if (memory.languageLocked && memory.selectedLanguage && memory.selectedLanguage !== 'auto') {
    lines.push(
      `Operator-locked track language: "${memory.selectedLanguage}" — transcribe strictly in this language and orthography; NEVER translate into Persian.`,
    );
  } else if (memory.detectedLanguage && memory.detectedLanguage !== 'unknown') {
    lines.push(
      `Previously observed language on this track: "${memory.detectedLanguage}" (verify directly from audio — switch per segment if code-switching occurs).`,
    );
  }

  // Nearby operator manual corrections (within +-35s of current window)
  const nearbyCorrections = (memory.manualCorrections || [])
    .filter((c) => c.endMs >= windowStartMs - 35_000 && c.startMs <= windowEndMs + 35_000)
    .slice(-12);

  if (nearbyCorrections.length > 0) {
    lines.push('Verified operator manual corrections in or near this time window (preserve exact wording/spelling if heard in audio):');
    for (const c of nearbyCorrections) {
      lines.push(
        `- [${(c.startMs / 1000).toFixed(2)}s - ${(c.endMs / 1000).toFixed(2)}s] Corrected from "${c.originalText}" -> "${c.correctedText}"`,
      );
    }
  }

  // Preceding continuity lines immediately before windowStartMs
  const precedingSegments = (memory.draftSegments || [])
    .filter((s) => s.endMs <= windowStartMs + 12_000 && s.endMs >= windowStartMs - 25_000 && s.status !== 'instrumental')
    .slice(-5);

  if (precedingSegments.length > 0) {
    lines.push('Immediately preceding lines for continuity across chunk overlap:');
    for (const s of precedingSegments) {
      lines.push(
        `- [${(s.startMs / 1000).toFixed(2)}s - ${(s.endMs / 1000).toFixed(2)}s] (${s.status}): ${s.text}`,
      );
    }
  }

  // Recurring refrain / chorus lines observed earlier in THIS track for spelling & tashkeel consistency
  const refrainCounts = new Map<string, { text: string; count: number; lang?: string }>();
  for (const s of memory.draftSegments || []) {
    if (s.status === 'instrumental' || s.status === 'uncertain') continue;
    const cleaned = String(s.text || '').trim();
    if (cleaned.length < 6 || cleaned.length > 140) continue;
    const norm = cleaned.replace(/[\u064B-\u065F\u0670\u200c\s]+/g, ' ').trim().toLowerCase();
    const prev = refrainCounts.get(norm);
    if (prev) {
      prev.count += 1;
      // Prefer version with richer Arabic tashkeel or approved/corrected status
      if (s.status === 'approved' || s.status === 'manually_corrected' || cleaned.length > prev.text.length) {
        prev.text = cleaned;
      }
    } else {
      refrainCounts.set(norm, { text: cleaned, count: 1, lang: s.language });
    }
  }
  const recurringRefrains = [...refrainCounts.values()]
    .filter((x) => x.count >= 2)
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);
  if (recurringRefrains.length > 0) {
    lines.push('Recurring chorus/refrain lines already heard in this track (keep exact spelling, ZWNJ & Arabic tashkeel consistent ONLY if actually sung again here):');
    for (const r of recurringRefrains) {
      lines.push(`- (×${r.count}${r.lang ? `, ${r.lang}` : ''}): ${r.text}`);
    }
  }

  // Existing approved/corrected lines inside this exact window
  const lockedInsideWindow = (memory.draftSegments || []).filter(
    (s) =>
      (s.status === 'manually_corrected' || s.status === 'approved') &&
      s.endMs >= windowStartMs &&
      s.startMs <= windowEndMs,
  );
  if (lockedInsideWindow.length > 0) {
    lines.push('Human-locked segments inside this window (keep anchored unless re-evaluating):');
    for (const s of lockedInsideWindow.slice(0, 10)) {
      lines.push(`- [${(s.startMs / 1000).toFixed(2)}s - ${(s.endMs / 1000).toFixed(2)}s] ${s.text}`);
    }
  }

  // Verified track glossary (unique corrected terms from this track's manual corrections)
  const glossaryTerms = [...new Set((memory.manualCorrections || []).map((c) => c.correctedText.trim()).filter((t) => t.length >= 3 && t.length <= 60))].slice(-8);
  if (glossaryTerms.length > 0) {
    lines.push(`Track-verified phrasing glossary: ${glossaryTerms.map((t) => `"${t}"`).join(' · ')}`);
  }

  if (lines.length <= 1) return '';
  lines.push('IMPORTANT: Audio is always the primary ground truth. Use context only to resolve unclear pronunciation, preserve Arabic tashkeel on prayers/duas, or preserve operator corrections.');
  return lines.join('\n');
}
