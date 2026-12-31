import fsp from 'fs/promises';
import { GoogleGenAI } from '@google/genai';
import {
  getEffectiveGeminiConfig,
  normalizeThinkingLevelForModel,
  recordGeminiTranslationUsage,
  type GeminiAiConfig,
} from '../geminiSettings';
import type {
  AcousticAnalysisSummary,
  GeminiRequestTrace,
  StudioLyricSegment,
  TrackRagMemory,
} from '../../../src/shared/aiLyricsTypes';
import type { AudioChunkSpec } from './audioProcessor';
import { buildTrackRagPromptContext } from './trackRagMemory';

let cachedAudioGeminiClient: { apiKey: string; timeoutMs: number; client: GoogleGenAI } | null = null;

function getSharedGeminiClient(apiKey: string, timeoutMs: number): GoogleGenAI {
  if (
    cachedAudioGeminiClient &&
    cachedAudioGeminiClient.apiKey === apiKey &&
    cachedAudioGeminiClient.timeoutMs === timeoutMs
  ) {
    return cachedAudioGeminiClient.client;
  }
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: timeoutMs,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  cachedAudioGeminiClient = { apiKey, timeoutMs, client };
  return client;
}

const LYRICS_EXTRACTION_SYSTEM_INSTRUCTION = `You are an expert Persian, Arabic, and Shia religious lamentation / elegy (نوحه، مرثیه، مداحی، مناجات) audio transcription specialist working inside Khime AI Lyrics Studio.

CRITICAL RULES — FOLLOW STRICTLY:
1. Primary Evidence: Listen directly to the provided audio file. NEVER invent, guess, paraphrase, or hallucinate lyrics based on track titles or artist names.
2. Exact Transcription: Preserve exact spoken/sung words in their original language (Persian, Arabic religious phrases, Turkish/Azeri if present). Preserve repeated refrains (شور/زمزمه/ترجیع‌بند) every time they are sung.
3. No Fabrication for Unclear Audio: If a word or phrase is indistinct, overlapped by crowd noise, weeping, or heavy sineh-zani, set status to "uncertain", provide your closest phonetic/lexical hearing with a short "uncertainReason", and lower confidence below 0.55.
4. Instrumental / Silence Separation: NEVER transcribe lyrics during instrumental music, pauses, or drum/chest-beating interludes without vocals. Either omit silent gaps or emit a segment with status "instrumental" and text "[موسیقی / بی‌کلام]".
5. Coarse Local Timestamps: Provide approxStartSec and approxEndSec relative to the START (0.0s) of THIS audio clip so our independent acoustic waveform alignment layer can anchor them to exact vocal onsets.
6. Line Granularity: Break lyrics into natural sung lines/couplets (typically 2 to 8 seconds per line). Do not merge entire verses into one 30-second block.
7. Output strictly valid JSON matching the requested schema.`;

const SEGMENT_EXTRACTION_SCHEMA = {
  type: 'object',
  properties: {
    language: { type: 'string', description: 'Primary detected vocal language (e.g. fa, ar, fa+ar, tr, az)' },
    hasVocals: { type: 'boolean', description: 'False if clip contains only silence or pure instrumental without singing' },
    segments: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'Exact transcribed line as sung/spoken' },
          approxStartSec: { type: 'number', description: 'Approximate start time in seconds relative to start of this audio clip (0.0)' },
          approxEndSec: { type: 'number', description: 'Approximate end time in seconds relative to start of this audio clip' },
          confidence: { type: 'number', description: 'Confidence between 0.0 and 1.0' },
          status: { type: 'string', enum: ['recognized', 'uncertain', 'instrumental'] },
          uncertainReason: { type: 'string', description: 'Required explanation if status is uncertain' },
          performer: { type: 'string', description: 'Optional performer/speaker role if multiple singers alternate (e.g. مداح / جمع)' },
          isRepeated: { type: 'boolean', description: 'True if line is a repeated refrain or chorus' },
        },
        required: ['text', 'approxStartSec', 'approxEndSec', 'confidence', 'status'],
      },
    },
  },
  required: ['hasVocals', 'segments'],
} as const;

export type GeminiRawSegmentOut = {
  text: string;
  approxStartSec: number;
  approxEndSec: number;
  confidence: number;
  status: 'recognized' | 'uncertain' | 'instrumental';
  uncertainReason?: string;
  performer?: string;
  isRepeated?: boolean;
};

/**
 * Rough cost estimation in USD based on audio duration & output size
 * for operator visibility & quota control.
 */
export function estimateGeminiAudioCallCostUsd(audioDurationSec: number, model: string): number {
  const low = model.toLowerCase();
  // ~32 tokens/sec of audio input + compact JSON output
  const ratePerMin = low.includes('lite') ? 0.0005 : low.includes('helium') ? 0.0011 : 0.0022;
  return Number(((Math.max(1, audioDurationSec) / 60) * ratePerMin).toFixed(5));
}

function makeSegmentId(chunkIndex: number, idx: number, startMs: number): string {
  return `seg_${chunkIndex}_${idx}_${startMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function parseGeminiSegmentsPayload(rawJsonText: string): {
  hasVocals: boolean;
  language?: string;
  segments: GeminiRawSegmentOut[];
} {
  const cleaned = String(rawJsonText || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  if (!cleaned) {
    throw new Error('پاسخ خالی از مدل Gemini دریافت شد.');
  }

  const parsed = JSON.parse(cleaned) as {
    hasVocals?: unknown;
    language?: unknown;
    segments?: Array<Record<string, unknown>>;
  };

  const rawList = Array.isArray(parsed.segments) ? parsed.segments : [];
  const segments: GeminiRawSegmentOut[] = [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const text = String(item.text || '')
      .replace(/ي/g, 'ی')
      .replace(/ك/g, 'ک')
      .trim();
    const s = Number(item.approxStartSec);
    const e = Number(item.approxEndSec);
    const statusRaw = String(item.status || 'recognized').toLowerCase();
    const status: GeminiRawSegmentOut['status'] =
      statusRaw === 'instrumental'
        ? 'instrumental'
        : statusRaw === 'uncertain'
          ? 'uncertain'
          : 'recognized';

    if (!text && status !== 'instrumental') continue;
    if (!Number.isFinite(s) || !Number.isFinite(e)) continue;

    const confRaw = Number(item.confidence);
    const confidence = Number.isFinite(confRaw) ? Math.max(0, Math.min(1, confRaw)) : 0.72;

    segments.push({
      text: status === 'instrumental' ? '[موسیقی / بی‌کلام]' : text,
      approxStartSec: Math.max(0, s),
      approxEndSec: Math.max(s + 0.35, e),
      confidence,
      status,
      ...(item.uncertainReason ? { uncertainReason: String(item.uncertainReason).trim().slice(0, 180) } : {}),
      ...(item.performer ? { performer: String(item.performer).trim().slice(0, 60) } : {}),
      ...(typeof item.isRepeated === 'boolean' ? { isRepeated: item.isRepeated } : {}),
    });
  }

  return {
    hasVocals: Boolean(parsed.hasVocals ?? segments.length > 0),
    language: typeof parsed.language === 'string' ? parsed.language : undefined,
    segments,
  };
}

/**
 * Resolves effective Gemini runtime config reusing existing `geminiSettings.ts`.
 */
export async function resolveStudioGeminiRuntime(): Promise<{
  apiKey: string;
  config: GeminiAiConfig;
  model: string;
  thinkingLevel: 'minimal' | 'low' | 'medium' | 'high';
  timeoutMs: number;
}> {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  const config = await getEffectiveGeminiConfig();
  const model = config.model || 'gemini-helium';
  const thinkingLevel = normalizeThinkingLevelForModel(model, config.thinkingLevel || 'low');
  // Audio processing chunks need at least 60-90s HTTP budget while staying bounded
  const timeoutMs = Math.max(45_000, Math.min(120_000, Math.round(config.timeoutMs || 75_000)));
  return { apiKey, config, model, thinkingLevel, timeoutMs };
}

export function extractUsageTokensFromInteraction(interaction: unknown): {
  inputTokens?: number;
  outputTokens?: number;
  thoughtTokens?: number;
  cachedTokens?: number;
  totalTokens?: number;
} {
  if (!interaction || typeof interaction !== 'object') return {};
  const usage = (interaction as { usage?: Record<string, unknown> }).usage;
  if (!usage || typeof usage !== 'object') return {};

  const num = (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined;

  const inputTokens = num(usage.total_input_tokens ?? usage.initial_input_tokens);
  const outputTokens = num(usage.total_output_tokens);
  const thoughtTokens = num(usage.total_thought_tokens);
  const cachedTokens = num(usage.total_cached_tokens);
  const totalTokens = num(usage.total_tokens);

  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(thoughtTokens !== undefined ? { thoughtTokens } : {}),
    ...(cachedTokens !== undefined ? { cachedTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
  };
}

/**
 * PASS 1 / PASS 2: Processes an individual audio chunk using Gemini Multimodal Interactions API,
 * grounded in acoustic vocal hints + strict isolated Track RAG memory.
 */
export async function extractLyricsChunkWithGemini(opts: {
  chunk: AudioChunkSpec;
  trackTitle: string;
  trackArtist: string;
  totalDurationMs: number;
  acousticSummary?: AcousticAnalysisSummary;
  ragMemory: TrackRagMemory | null;
  passName: string;
  uncertainFocusLines?: StudioLyricSegment[];
  signal?: AbortSignal;
}): Promise<{
  segments: StudioLyricSegment[];
  trace: GeminiRequestTrace;
}> {
  const runtime = await resolveStudioGeminiRuntime();
  if (!runtime.apiKey) {
    throw new Error('کلید GEMINI_API_KEY در تنظیمات سرور مقداردهی نشده است.');
  }
  if (!runtime.config.enabled) {
    throw new Error('سرویس هوش مصنوعی Gemini در تنظیمات پنل مدیریت غیرفعال است.');
  }

  const chunkDurationSec = Math.max(1, (opts.chunk.endMs - opts.chunk.startMs) / 1000);
  const started = Date.now();

  if (opts.signal?.aborted) {
    const reason = String(opts.signal.reason || 'CANCELLED');
    throw new Error(reason === 'PAUSED' ? 'PAUSED' : 'CANCELLED');
  }

  const audioBuffer = await fsp.readFile(opts.chunk.filePath);
  const audioBase64 = audioBuffer.toString('base64');

  // Build concise acoustic region hints inside this chunk (converted to chunk-local seconds)
  const localAcousticHints: string[] = [];
  if (opts.acousticSummary) {
    const localRegions = opts.acousticSummary.regions.filter(
      (r) =>
        r.kind !== 'instrumental_or_gap' &&
        r.endMs >= opts.chunk.startMs &&
        r.startMs <= opts.chunk.endMs,
    );
    if (localRegions.length > 0) {
      localAcousticHints.push(
        `Detected acoustic vocal energy windows inside this ${chunkDurationSec.toFixed(1)}s clip (chunk-local seconds):`,
      );
      for (const r of localRegions.slice(0, 18)) {
        const ls = Math.max(0, (r.startMs - opts.chunk.startMs) / 1000).toFixed(2);
        const le = Math.min(chunkDurationSec, (r.endMs - opts.chunk.startMs) / 1000).toFixed(2);
        localAcousticHints.push(`- Vocal energy region: ${ls}s to ${le}s`);
      }
    }
  }

  const ragContext = buildTrackRagPromptContext(
    opts.ragMemory,
    opts.chunk.startMs,
    opts.chunk.endMs,
  );

  const uncertainPrompt =
    opts.uncertainFocusLines && opts.uncertainFocusLines.length > 0
      ? [
          'REFINEMENT TARGET — Focus especially on re-listening to these previously uncertain/low-confidence intervals (times in chunk-local seconds):',
          ...opts.uncertainFocusLines.map((u) => {
            const ls = Math.max(0, (u.startMs - opts.chunk.startMs) / 1000).toFixed(2);
            const le = Math.min(chunkDurationSec, (u.endMs - opts.chunk.startMs) / 1000).toFixed(2);
            return `- [${ls}s - ${le}s] prior attempt: "${u.text}" (reason: ${u.uncertainReason || 'unclear'})`;
          }),
        ].join('\n')
      : '';

  const textPrompt = [
    `Listen carefully to this ${chunkDurationSec.toFixed(1)}-second audio clip from track "${opts.trackTitle}" (Reciter/Artist metadata: "${opts.trackArtist || 'نامشخص'}").`,
    `This clip corresponds to global track window ${(opts.chunk.startMs / 1000).toFixed(1)}s – ${(opts.chunk.endMs / 1000).toFixed(1)}s out of ${(opts.totalDurationMs / 1000).toFixed(1)}s total.`,
    ...localAcousticHints,
    ragContext,
    uncertainPrompt,
    'Transcribe every audible vocal line faithfully in chunk-local timestamps (0.0s = start of this clip). Do NOT invent lyrics during silent or instrumental sections.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const callAbort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const onParentAbort = () => {
    const reason = String(opts.signal?.reason || 'CANCELLED');
    callAbort.abort(reason === 'PAUSED' ? 'PAUSED' : 'CANCELLED');
  };
  if (opts.signal) {
    opts.signal.addEventListener('abort', onParentAbort, { once: true });
  }

  try {
    const ai = getSharedGeminiClient(runtime.apiKey, runtime.timeoutMs);

    const requestPromise = ai.interactions.create(
      {
        model: runtime.model,
        input: [
          {
            type: 'audio',
            mime_type: opts.chunk.mimeType,
            data: audioBase64,
          },
          {
            type: 'text',
            text: textPrompt,
          },
        ],
        system_instruction: LYRICS_EXTRACTION_SYSTEM_INSTRUCTION,
        generation_config: {
          thinking_level: runtime.thinkingLevel,
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: SEGMENT_EXTRACTION_SCHEMA as unknown as Record<string, unknown>,
        },
        store: false,
      },
      {
        timeout: runtime.timeoutMs,
        signal: callAbort.signal,
        fetchOptions: { signal: callAbort.signal },
      },
    );

    const timeoutOrAbortPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const timeoutErr = new Error(
          `مهلت انتظار پاسخ Gemini (${Math.round(runtime.timeoutMs / 1000)}s) تمام شد.`,
        );
        callAbort.abort('TIMEOUT');
        reject(timeoutErr);
      }, runtime.timeoutMs + 2500);
      timer.unref?.();

      if (callAbort.signal.aborted) {
        const reason = String(callAbort.signal.reason || 'CANCELLED');
        reject(new Error(reason === 'PAUSED' ? 'PAUSED' : reason === 'TIMEOUT' ? 'مهلت انتظار پاسخ Gemini تمام شد.' : 'CANCELLED'));
        return;
      }
      callAbort.signal.addEventListener(
        'abort',
        () => {
          const reason = String(callAbort.signal.reason || 'CANCELLED');
          if (reason === 'TIMEOUT') {
            reject(new Error(`مهلت انتظار پاسخ Gemini (${Math.round(runtime.timeoutMs / 1000)}s) تمام شد.`));
          } else {
            reject(new Error(reason === 'PAUSED' ? 'PAUSED' : 'CANCELLED'));
          }
        },
        { once: true },
      );
    });

    const interaction = await Promise.race([requestPromise, timeoutOrAbortPromise]);
    const durationMs = Date.now() - started;
    const rawOut = String((interaction as { output_text?: string | null })?.output_text || '');
    const parsed = parseGeminiSegmentsPayload(rawOut);
    const tokenUsage = extractUsageTokensFromInteraction(interaction);

    const globalSegments: StudioLyricSegment[] = parsed.segments.map((seg, idx) => {
      const globalStart = Math.max(
        opts.chunk.startMs,
        Math.min(opts.chunk.endMs - 250, Math.round(opts.chunk.startMs + seg.approxStartSec * 1000)),
      );
      const globalEnd = Math.max(
        globalStart + 350,
        Math.min(opts.chunk.endMs, Math.round(opts.chunk.startMs + seg.approxEndSec * 1000)),
      );

      return {
        id: makeSegmentId(opts.chunk.chunkIndex, idx, globalStart),
        text: seg.text,
        startMs: globalStart,
        endMs: globalEnd,
        confidence: seg.confidence,
        level: 'line',
        status: seg.status,
        origin: 'raw_ai',
        // Marked estimated until independent waveform aligner grounds it!
        alignmentSource: 'estimated_drift_corrected',
        acousticSupportScore: 0,
        estimated: true,
        reviewCategory: seg.status === 'uncertain' ? 'uncertain' : 'needs_review',
        ...(seg.uncertainReason ? { uncertainReason: seg.uncertainReason } : {}),
        ...(seg.performer ? { performer: seg.performer } : {}),
        ...(typeof seg.isRepeated === 'boolean' ? { isRepeated: seg.isRepeated } : {}),
        chunkIndex: opts.chunk.chunkIndex,
      };
    });

    const estimatedCostUsd = estimateGeminiAudioCallCostUsd(chunkDurationSec, runtime.model);
    recordGeminiTranslationUsage({
      model: runtime.model,
      thinkingLevel: runtime.thinkingLevel,
      sourceTitle: `[AudioLyrics] ${opts.trackTitle} (#${opts.chunk.chunkIndex + 1})`,
      resultTitle: `${globalSegments.length} lines`,
      status: 'ok',
      durationMs,
      ...tokenUsage,
    });

    const trace: GeminiRequestTrace = {
      id: `gem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      at: Date.now(),
      pass: opts.passName,
      model: runtime.model,
      chunkIndex: opts.chunk.chunkIndex,
      status: 'ok',
      durationMs,
      audioDurationSec: Number(chunkDurationSec.toFixed(1)),
      estimatedCostUsd,
      ...tokenUsage,
    };

    return { segments: globalSegments, trace };
  } catch (err) {
    const durationMs = Date.now() - started;
    const msg = err instanceof Error ? err.message : String(err);
    const isCancel = msg === 'CANCELLED' || msg === 'PAUSED' || Boolean(opts.signal?.aborted);
    const isTimeout = /timeout|timed out|deadline|مهلت انتظار/i.test(msg);

    if (!isCancel) {
      recordGeminiTranslationUsage({
        model: runtime.model,
        thinkingLevel: runtime.thinkingLevel,
        sourceTitle: `[AudioLyrics] ${opts.trackTitle} (#${opts.chunk.chunkIndex + 1})`,
        status: isTimeout ? 'timeout' : 'error',
        durationMs,
        error: msg,
      });
    }

    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    if (opts.signal) {
      opts.signal.removeEventListener('abort', onParentAbort);
    }
  }
}
