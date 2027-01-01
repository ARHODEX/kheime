import fsp from 'fs/promises';
import { GoogleGenAI } from '@google/genai';
import type { MontiboxDataStore } from '../../persistence/montiboxDataStore';
import {
  GEMINI_MODEL_CATALOG,
  getEffectiveGeminiConfig,
  normalizeThinkingLevelForModel,
  recordGeminiTranslationUsage,
  type GeminiAiConfig,
  type GeminiThinkingLevel,
} from '../geminiSettings';
import type {
  AcousticAnalysisSummary,
  GeminiRequestTrace,
  SegmentLanguageCode,
  SegmentWordFlag,
  StudioLyricSegment,
  TrackLanguageSelection,
  TrackRagMemory,
  TranscriptionCandidate,
} from '../../../src/shared/aiLyricsTypes';
import type { AudioChunkSpec } from './audioProcessor';
import {
  getLexiconPromptTerms,
  identifySegmentLanguage,
  preserveOrthographyForLanguage,
} from './multilingualEngine';
import { buildTrackRagPromptContext } from './trackRagMemory';
import { loadAdaptiveCorrectionsPromptContext } from './adaptiveCorrections';
import {
  isOpenAiModel,
  getOpenAiApiKey,
  callOpenAiChatCompletion,
} from '../openAiClient';
import {
  isRateLimitError,
  recordGeminiRateLimitHit,
  recordGeminiRateLimitSuccess,
  scheduleGeminiSlot,
} from './geminiRateLimiter';
import {
  executeGeminiInteractionWithFallback,
  extractInteractionText,
} from '../geminiTextExecutor';

let cachedAudioGeminiClient: { apiKey: string; timeoutMs: number; client: GoogleGenAI } | null = null;
let cachedTranscribeClient: { apiKey: string; timeoutMs: number; client: GoogleGenAI } | null = null;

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

/**
 * Dedicated v1beta client for `gemini-3.5-transcribe` per official SDK requirements.
 * Never falls back to fabricated output if unavailable or unconfigured.
 */
function getDedicatedTranscribeClient(apiKey: string, timeoutMs: number): GoogleGenAI {
  if (
    cachedTranscribeClient &&
    cachedTranscribeClient.apiKey === apiKey &&
    cachedTranscribeClient.timeoutMs === timeoutMs
  ) {
    return cachedTranscribeClient.client;
  }
  const client = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      timeout: timeoutMs,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  cachedTranscribeClient = { apiKey, timeoutMs, client };
  return client;
}

const VALID_SEGMENT_LANGS = new Set<SegmentLanguageCode>([
  'fa',
  'ar',
  'tr',
  'az',
  'mixed',
  'unknown',
]);

function coerceSegmentLanguage(raw: unknown): SegmentLanguageCode | undefined {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return undefined;
  if (VALID_SEGMENT_LANGS.has(s as SegmentLanguageCode)) return s as SegmentLanguageCode;
  if (s === 'fa+ar' || s === 'ar+fa' || s === 'tr+az' || s === 'az+tr' || s.includes('+')) return 'mixed';
  if (s.startsWith('ara') || s === 'arabic') return 'ar';
  if (s.startsWith('tur') && !s.includes('az')) return 'tr';
  if (s.startsWith('aze') || s === 'azeri' || s === 'azerbaijani') return 'az';
  if (s.startsWith('per') || s === 'farsi' || s === 'persian') return 'fa';
  return undefined;
}

export const STUDIO_AUDIO_SETTINGS_DOC_ID = 'ai_lyrics_studio_settings';

export interface StudioAudioModelSpec {
  id: string;
  label: string;
  description: string;
  defaultThinkingLevel: 'low' | 'medium' | 'high';
  provider?: 'gemini' | 'openai';
  badge?: string;
}

const DEDICATED_STUDIO_AUDIO_MODELS: StudioAudioModelSpec[] = [
  {
    id: 'gemini-3.5-transcribe',
    label: 'Gemini 3.5 Transcribe (تخصصی استخراج صوتی)',
    description: 'مدل تخصصی تبدیل صوت و مداحی به متن (Audio Transcription) روی v1beta؛ همراه با همگام‌سازی خودکار روی موج صوتی.',
    defaultThinkingLevel: 'medium',
    provider: 'gemini',
    badge: 'استخراج صوتی',
  },
];

function clampStudioThinkingLevel(level: GeminiThinkingLevel): 'low' | 'medium' | 'high' {
  if (level === 'low' || level === 'high') return level;
  return 'medium';
}

export const STUDIO_AUDIO_MODEL_CATALOG: StudioAudioModelSpec[] = [
  ...DEDICATED_STUDIO_AUDIO_MODELS,
  ...GEMINI_MODEL_CATALOG.map((m) => ({
    id: m.id,
    label: m.label,
    description: m.description,
    defaultThinkingLevel: clampStudioThinkingLevel(m.defaultThinkingLevel),
    provider: m.provider || ('gemini' as const),
    badge: m.badge,
  })),
];

export function isAllowedStudioAudioModel(model: string): boolean {
  const m = String(model || '').trim();
  if (!m) return false;
  if (m === 'auto') return true;
  return STUDIO_AUDIO_MODEL_CATALOG.some((item) => item.id === m);
}

export interface StudioAudioSettings {
  preferredModel: string;
  thinkingLevel: 'low' | 'medium' | 'high';
  updatedAt?: number;
  updatedBy?: string;
}

export function isWeakLiteAudioModel(model: string): boolean {
  const low = String(model || '').trim().toLowerCase();
  if (!low) return true;
  return low.includes('flash-lite') || low.includes('-lite');
}

export function isFlashLitePrecisionModel(model: string): boolean {
  const low = String(model || '').trim().toLowerCase();
  return low.includes('flash-lite');
}

/**
 * Dedicated precision protocol layered onto Flash Lite models (e.g. `gemini-3.5-flash-lite`)
 * to prevent rushing, hallucination, broken Persian ZWNJ morphology, missing Arabic tashkeel,
 * or Azerbaijani/Turkish script confusion.
 */
export function buildFlashLitePrecisionOverlay(requestedLanguage?: TrackLanguageSelection): string {
  const lang = requestedLanguage && requestedLanguage !== 'auto' ? requestedLanguage : 'auto';
  return [
    '',
    'FLASH-LITE HIGH-ACCURACY SELF-VERIFICATION PROTOCOL (DO NOT RUSH — USE FULL INTERNAL REASONING):',
    'Before emitting JSON, mentally perform these 5 checks on EVERY single line:',
    '1. [LANGUAGE LOCK]: Classify the exact audible language of each phrase independently (`fa` / `ar` / `tr` / `az` / `mixed`). NEVER translate Arabic, Turkish, or Azerbaijani into Persian.',
    '2. [PERSIAN ORTHOGRAPHY — `fa`]: Use Persian letters `ی` and `ک` ONLY. Apply standard ZWNJ half-space (`می‌آیم`, `می‌شود`, `می‌روم`, `نمی‌دانم`, `خانه‌ها`, `دل‌های`, `عاشقانهٔ`). NEVER place Arabic harakat/tashkeel (َ ِ ُ ّ ْ) on Persian words. If unsure of a syllable in noisy audio, lower confidence and provide `alternativeTexts` rather than guessing.',
    '3. [ARABIC FULL TASHKEEL — `ar` & ARABIC DUAS IN `mixed`]: Use Arabic letters `ي ك ة ى أ إ ؤ ئ ء`. Place COMPLETE spoken tashkeel from the actual audio: fatha (َ), kasra (ِ), damma (ُ), sukun (ْ), shadda (ّ), tanwin (ً ٍ ٌ), dagger alif (ٰ), and combined shadda+vowel (`َّ` `ِّ` `ُّ` `ّٰ`). Canonical check: `اللَّهُمَّ رَبَّ النُّورِ الْعَظِيمِ`, `بِسْمِ اللَّهِ الرَّحْمٰنِ الرَّحِيمِ`, `السَّلَامُ عَلَيْكَ يَا أَبَا عَبْدِ اللَّهِ`. Never drop shadda or swap fathah/kasrah/dammah.',
    '4. [AZERBAIJANI vs TURKISH CONTRAST]: Azerbaijani (`az`) uses `ə q x` (`mən, sən, deyil, üçün, qədər, ürək, ağlaram, Hüseyn`); Turkish (`tr`) uses `e k h` (`ben, sen, değil, için, kadar, yürek, ağlarım`). Listen for /æ/ (`ə`) and uvular /q/ /x/ to separate `az` from `tr` — never mix their spellings in one word.',
    `5. [ANTI-HALLUCINATION & TIMING]: Verify every line has audible singing/speech at the reported start/end second (0.0s = start of clip). Mark instrumental pauses honestly; never invent verses during silence, crowd noise, or chest-beating (sinezani). Active lock: "${lang}".`,
  ].join('\n');
}

export async function loadStudioAudioSettings(
  store?: MontiboxDataStore,
): Promise<StudioAudioSettings> {
  const fallback: StudioAudioSettings = {
    preferredModel: 'auto',
    thinkingLevel: 'medium',
  };
  if (!store) return fallback;
  try {
    const raw = await store.loadAppDocument<Partial<StudioAudioSettings> | null>(
      STUDIO_AUDIO_SETTINGS_DOC_ID,
    );
    if (!raw || typeof raw !== 'object') return fallback;
    const rawModel = String(raw.preferredModel || 'auto').trim();
    const preferredModel: StudioAudioSettings['preferredModel'] =
      isAllowedStudioAudioModel(rawModel) ? rawModel : 'auto';
    const rawThinking = String(raw.thinkingLevel || 'medium').trim();
    const thinkingLevel: StudioAudioSettings['thinkingLevel'] =
      rawThinking === 'low' || rawThinking === 'high' ? rawThinking : 'medium';
    return {
      preferredModel,
      thinkingLevel,
      ...(typeof raw.updatedAt === 'number' ? { updatedAt: raw.updatedAt } : {}),
      ...(typeof raw.updatedBy === 'string' ? { updatedBy: raw.updatedBy } : {}),
    };
  } catch {
    return fallback;
  }
}

export async function saveStudioAudioSettings(
  store: MontiboxDataStore,
  input: Partial<StudioAudioSettings>,
  actor: string,
): Promise<StudioAudioSettings> {
  const current = await loadStudioAudioSettings(store);
  const rawModel = String(input.preferredModel ?? current.preferredModel).trim();
  const preferredModel: StudioAudioSettings['preferredModel'] =
    isAllowedStudioAudioModel(rawModel) ? rawModel : 'auto';
  const rawThinking = String(input.thinkingLevel ?? current.thinkingLevel).trim();
  const thinkingLevel: StudioAudioSettings['thinkingLevel'] =
    rawThinking === 'low' || rawThinking === 'high' ? rawThinking : 'medium';

  const saved: StudioAudioSettings = {
    preferredModel,
    thinkingLevel,
    updatedAt: Date.now(),
    updatedBy: actor,
  };
  await store.saveAppDocument(STUDIO_AUDIO_SETTINGS_DOC_ID, saved);
  return saved;
}

/**
 * Builds a strict, anti-translation multilingual system instruction.
 * Core contract: TRANSCRIPTION ONLY — never translate, paraphrase, or normalize across languages.
 */
export function buildMultilingualSystemInstruction(
  requestedLanguage?: TrackLanguageSelection,
): string {
  const langTarget = requestedLanguage && requestedLanguage !== 'auto' ? requestedLanguage : null;

  const lockDirective = langTarget
    ? langTarget === 'ar'
      ? `\nOPERATOR LANGUAGE LOCK: ARABIC (ar).\nTranscribe STRICTLY in Arabic script and orthography. Do NOT translate into Persian. Preserve dialectal words spoken in the audio (Iraqi/Gulf/Levantine/etc.) without silently rewriting them into Modern Standard Arabic. Use Arabic letters ي, ك, ة, ى, أ, إ, ؤ, ئ, ء — NEVER convert them to Persian ی or ک. Use natural Arabic punctuation (، ؟ !). Double-check word boundaries and hamza placement against the actual audio.\nFULL ARABIC TASHKEEL (التشكيل الكامل / إعراب صوتي — MANDATORY FOR ARABIC, ESPECIALLY DUAS & PRAYERS):\nPlace ALL spoken Arabic vowel and consonant diacritics accurately from the actual recitation audio:\n- Fatha (َ), Kasra (ِ), Damma (ُ), Sukun (ْ), Shadda (ّ), Tanwin (ً ٍ ٌ), Dagger Alif (ٰ), and combined Shadda+vowel marks (َّ / ِّ / ُّ / ّٰ).\n- Examples of expected accuracy: «اللَّهُمَّ رَبَّ النُّورِ الْعَظِيمِ», «بِسْمِ اللَّهِ الرَّحْمٰنِ الرَّحِيمِ», «لَبَّيْكَ يَا حُسَيْنُ», «اللّٰهُ».\n- Follow the reciter's exact audible vowelization and case endings (do not guess wrong fathah/kasrah/dammah or drop shaddas; mark pausal endings with sukun ْ where actually paused). For dialectal Arabic lines (Iraqi/Gulf), vocalize them according to how they are actually sung/pronounced rather than forcing MSA.`
      : langTarget === 'tr'
        ? `\nOPERATOR LANGUAGE LOCK: TURKISH — TÜRKİYE (tr).\nTranscribe STRICTLY in standard Turkish Latin orthography (ı, İ, ğ, ş, ç, ö, ü). Do NOT translate into Persian, do NOT transliterate into Arabic/Persian script, and do NOT confuse with Azerbaijani (do not emit ə/Ə unless clearly mixed/Azerbaijani).`
        : langTarget === 'az'
          ? `\nOPERATOR LANGUAGE LOCK: AZERBAIJANI TURKISH (az).\nTranscribe STRICTLY in Azerbaijani Latin orthography (ə, Ə, ğ, ı, İ, ö, ş, ü, x, q). Treat Azerbaijani as an independent language — do NOT normalize or rewrite it into Türkiye Turkish (do not turn mən/sən/deyil/üçün/qədər/kərbəla into ben/sen/değil/için/kadar/kerbela), do NOT translate into Persian, and do NOT transliterate into Arabic/Persian script.`
          : `\nOPERATOR LANGUAGE LOCK: PERSIAN (fa).\nTranscribe STRICTLY in natural, orthographically accurate Persian (use Persian ی/ک). Preserve EVERY Persian verb prefix/suffix and half-space (ZWNJ U+200C) cleanly — for example: «می‌آیم», «نمی‌روم», «می‌سوزد», «می‌گویم», «می‌خوانم», «دل‌ها», «خیمه‌گاه». NEVER split verbs into broken fragments like «می ایم», «می», or «یم», and NEVER replace a present-tense verb like «می‌آیم» with «آمد». Do NOT add Arabic tashkeel/harakat (َ ِ ُ ّ ْ ً ٍ ٌ ٰ) to Persian words. If an embedded Arabic religious phrase, dua, or refrain is sung in Arabic, keep that exact Arabic phrase verbatim in Arabic script WITH full accurate Arabic tashkeel (َ ِ ُ ّ ْ ً ٍ ٌ ٰ, e.g. «اللَّهُمَّ رَبَّ النُّورِ الْعَظِيمِ») and mark its segment language as "ar" or "mixed".`
    : `\nLANGUAGE IDENTIFICATION: AUTO.\nIdentify the EXACT spoken/sung language of the track AND of each segment independently from: "fa" (Persian), "ar" (Arabic), "tr" (Turkish Türkiye), "az" (Azerbaijani Turkish), "mixed" (code-switching within a line), or "unknown" (genuinely ambiguous). Never assume Persian by default. Apply FULL Arabic tashkeel/harakat (َ ِ ُ ّ ْ ً ٍ ٌ ٰ — including shadda+vowel َّ/ِّ/ُّ and dagger alif ٰ as in «اللَّهُمَّ رَبَّ النُّورِ الْعَظِيمِ») STRICTLY to Arabic lines and Arabic prayers/duas ONLY — NEVER add Arabic tashkeel to Persian words.`;

  const lexiconTerms = getLexiconPromptTerms(requestedLanguage);
  const lexiconBlock =
    lexiconTerms.length > 0
      ? `\nREFERENCE DEVOTIONAL TERMINOLOGY (spelling aid ONLY — audio always wins; never insert a term that is not actually sung):\n- ${lexiconTerms.join('\n- ')}`
      : '';

  return `You are an expert multilingual audio transcription specialist for Persian (fa), Arabic (ar), Turkish (tr), Azerbaijani Turkish (az), and Shia devotional lamentations (نوحه، مرثیه، مداحی، لطمية، عزاء، mersiye، mərsiyə) working inside Khime AI Lyrics Studio.

CRITICAL RULES — TRANSCRIPTION ONLY, NEVER TRANSLATION:
1. Primary Evidence: Listen directly to the provided audio file. NEVER invent, guess, paraphrase, summarize, or hallucinate lyrics from titles or artist names.
2. NEVER TRANSLATE: Output MUST stay in the EXACT language spoken/sung in the audio. NEVER translate Arabic, Turkish, or Azerbaijani audio into Persian.
3. Preserve Original Orthography, Morphology & Punctuation:
   - Persian (fa): Use standard Persian letters (ی، ک، پ، چ، ژ، گ) and proper half-space ZWNJ (نیم‌فاصله U+200C) for verb prefixes and plural/compound suffixes (e.g., «می‌آیم»، «نمی‌روم»، «می‌سوزد»، «نمی‌دانم»، «دل‌های»، «خیمه‌گاه»). NEVER break Persian verbs into detached morphemes («می» / «یم» / «ایم») or alter verb tense («می‌آیم» ≠ «آمد»). Do NOT put Arabic tashkeel/harakat (َ ِ ُ ّ ْ) on Persian words. Use clean Persian punctuation («،»، «؟»، «!»). Keep embedded Arabic prayers/refrains verbatim in Arabic script with full Arabic tashkeel.
   - Arabic (ar): ALWAYS preserve Arabic letters (ي, ك, ة, ى, أ, إ, ؤ, ئ, ء) — never convert ي/ك to Persian ی/ک. ALWAYS include full, accurate Arabic tashkeel/harakat (فَتْحَة َ، كَسْرَة ِ، ضَمَّة ُ، سُكُون ْ، شَدَّة ّ، تَنْوِين ً ٍ ٌ، أَلِف خَنْجَرِيَّة ٰ، and shadda+vowel َّ/ِّ/ُّ/ّٰ) matching the actual recitation — especially in prayers/duas/ziyarat (e.g., «اللَّهُمَّ رَبَّ النُّورِ الْعَظِيمِ», «بِسْمِ اللَّهِ الرَّحْمٰنِ الرَّحِيمِ»). Do NOT omit shaddas or case-ending vowels audible in the recitation. Preserve Iraqi/Gulf/dialectal pronunciation faithfully rather than silently forcing MSA. Maintain accurate word boundaries, hamzas, and Arabic punctuation (، ؟ !).
   - Turkish Türkiye (tr): ALWAYS preserve Turkish Latin diacritics (ı, İ, ğ, ş, ç, ö, ü). Do NOT output Persian/Arabic script for Turkish speech.
   - Azerbaijani (az): ALWAYS preserve Azerbaijani Latin orthography (ə, Ə, ğ, ı, İ, ö, ş, ü, x, q). Keep it strictly distinct from Türkiye Turkish — do not normalize Azerbaijani into Turkish.
4. Code-Switching: When a track or line switches between languages (e.g. Arabic refrain inside Persian/Azerbaijani elegy, or Turkish & Azerbaijani alternation), transcribe each portion in its actual spoken language and set segment "language" to the matching code ("fa", "ar", "tr", "az", or "mixed").
5. Uncertainty & Unintelligible Audio: NEVER fabricate confident words over indistinct singing, weeping, crowd noise, or heavy chest-beating/percussion. Set status to "uncertain" (and unintelligible=true if unrecoverable), lower confidence below 0.55, explain in "uncertainReason", and list plausible phonetic alternatives in "alternativeTexts" when genuinely ambiguous.
6. Repeated Refrains: Preserve repeated refrains/choruses every time they are sung.
7. Instrumental / Silence Separation: NEVER emit lyrics during silence or pure instrumental/percussion gaps. Emit status "instrumental" with text "[موسیقی / بی‌کلام]" or omit pure silence.
8. Strict Acoustic Timestamps: Provide approxStartSec and approxEndSec relative to 0.0s (start of THIS clip) anchored tightly to the EXACT audible onset of the first syllable and offset of the last syllable of each sung line. Do NOT include long pauses, breaths, or silence before/after a line, and do NOT let timestamps drift cumulatively across consecutive lines.
9. Clean Poetic Line Granularity: Break lyrics into complete, natural sung hemistichs/lines/phrases (typically 2–7 seconds per line), never splitting mid-word or awkwardly mid-clause.
10. Output strictly valid JSON matching the requested schema.${lockDirective}${lexiconBlock}`;
}

const SEGMENT_EXTRACTION_SCHEMA = {
  type: 'object',
  properties: {
    language: {
      type: 'string',
      enum: ['fa', 'ar', 'tr', 'az', 'mixed', 'unknown'],
      description: 'Primary detected vocal language of this clip',
    },
    hasVocals: {
      type: 'boolean',
      description: 'False if clip contains only silence or pure instrumental without singing',
    },
    segments: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: {
            type: 'string',
            description:
              'Exact verbatim transcribed line in the ORIGINAL spoken language (NEVER translated). For Arabic ("ar", especially duas/prayers), include full accurate Arabic tashkeel/diacritics (َ ِ ُ ّ ْ ً ٍ ٌ ٰ and shadda+vowel َّ/ِّ/ُّ) matching the recitation (e.g. "اللَّهُمَّ رَبَّ النُّورِ الْعَظِيمِ"). Do NOT add Arabic tashkeel to Persian words.',
          },
          language: {
            type: 'string',
            enum: ['fa', 'ar', 'tr', 'az', 'mixed', 'unknown'],
            description: 'Detected language of this specific line',
          },
          languageConfidence: {
            type: 'number',
            description: 'Confidence in segment language identification (0.0 to 1.0)',
          },
          approxStartSec: {
            type: 'number',
            description: 'Approximate start time in seconds relative to start of this audio clip (0.0)',
          },
          approxEndSec: {
            type: 'number',
            description: 'Approximate end time in seconds relative to start of this audio clip',
          },
          confidence: { type: 'number', description: 'Transcription confidence between 0.0 and 1.0' },
          status: { type: 'string', enum: ['recognized', 'uncertain', 'instrumental'] },
          unintelligible: {
            type: 'boolean',
            description: 'True when vocals are present but too distorted/masked to transcribe reliably',
          },
          uncertainReason: {
            type: 'string',
            description: 'Short explanation if status is uncertain or unintelligible',
          },
          alternativeTexts: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional plausible alternative transcriptions when audio is ambiguous',
          },
          performer: {
            type: 'string',
            description: 'Optional performer/speaker role if multiple singers alternate (e.g. مداح / جمع)',
          },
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
  language?: SegmentLanguageCode;
  languageConfidence?: number;
  approxStartSec: number;
  approxEndSec: number;
  confidence: number;
  status: 'recognized' | 'uncertain' | 'instrumental';
  unintelligible?: boolean;
  uncertainReason?: string;
  alternativeTexts?: string[];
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

function parseGeminiSegmentsPayload(
  rawJsonText: string,
  requestedLanguage?: TrackLanguageSelection,
): {
  hasVocals: boolean;
  language?: SegmentLanguageCode;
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

  const clipLang = coerceSegmentLanguage(parsed.language);
  const rawList = Array.isArray(parsed.segments) ? parsed.segments : [];
  const segments: GeminiRawSegmentOut[] = [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const statusRaw = String(item.status || 'recognized').toLowerCase();
    const unintelligible = Boolean(item.unintelligible);
    const status: GeminiRawSegmentOut['status'] =
      statusRaw === 'instrumental'
        ? 'instrumental'
        : statusRaw === 'uncertain' || unintelligible
          ? 'uncertain'
          : 'recognized';

    const rawText = String(item.text || '').trim();
    const modelSegLang = coerceSegmentLanguage(item.language);
    const effectiveHint =
      modelSegLang && modelSegLang !== 'unknown'
        ? modelSegLang
        : clipLang && clipLang !== 'unknown'
          ? clipLang
          : requestedLanguage && requestedLanguage !== 'auto'
            ? requestedLanguage
            : undefined;

    // Detect script/language BEFORE any normalization so Arabic/Turkish/Azerbaijani are NEVER corrupted
    const detected = status === 'instrumental' ? null : identifySegmentLanguage(rawText, effectiveHint);
    const resolvedLang: SegmentLanguageCode | undefined =
      status === 'instrumental'
        ? undefined
        : modelSegLang && modelSegLang !== 'unknown'
          ? detected?.isCodeSwitched
            ? 'mixed'
            : modelSegLang
          : detected?.language;

    // Preserve Arabic ي/ك/ة/أ/إ, Turkish ı/İ/ğ/ş/ç/ö/ü, Azerbaijani ə/Ə/x/q — ONLY normalize pure Persian!
    const text =
      status === 'instrumental'
        ? '[موسیقی / بی‌کلام]'
        : preserveOrthographyForLanguage(rawText, resolvedLang);

    const s = Number(item.approxStartSec);
    const e = Number(item.approxEndSec);

    if (!text && status !== 'instrumental') continue;
    if (!Number.isFinite(s) || !Number.isFinite(e)) continue;

    const confRaw = Number(item.confidence);
    let confidence = Number.isFinite(confRaw) ? Math.max(0, Math.min(1, confRaw)) : 0.72;
    if (unintelligible) confidence = Math.min(confidence, 0.4);

    const langConfRaw = Number(item.languageConfidence);
    const languageConfidence =
      Number.isFinite(langConfRaw) && langConfRaw >= 0 && langConfRaw <= 1
        ? Number(langConfRaw.toFixed(2))
        : detected?.confidence;

    const alternativeTexts = Array.isArray(item.alternativeTexts)
      ? item.alternativeTexts
          .map((alt) => preserveOrthographyForLanguage(String(alt || ''), resolvedLang))
          .filter((alt) => alt.length > 0 && alt !== text)
          .slice(0, 4)
      : undefined;

    segments.push({
      text,
      ...(resolvedLang ? { language: resolvedLang } : {}),
      ...(languageConfidence !== undefined ? { languageConfidence } : {}),
      approxStartSec: Math.max(0, s),
      approxEndSec: Math.max(s + 0.35, e),
      confidence,
      status,
      ...(unintelligible ? { unintelligible: true } : {}),
      ...(item.uncertainReason ? { uncertainReason: String(item.uncertainReason).trim().slice(0, 220) } : {}),
      ...(alternativeTexts && alternativeTexts.length > 0 ? { alternativeTexts } : {}),
      ...(item.performer ? { performer: String(item.performer).trim().slice(0, 60) } : {}),
      ...(typeof item.isRepeated === 'boolean' ? { isRepeated: item.isRepeated } : {}),
    });
  }

  return {
    hasVocals: Boolean(parsed.hasVocals ?? segments.length > 0),
    language: clipLang,
    segments,
  };
}

function parsePlainTranscribeOutputToSegments(
  rawText: string,
  chunkDurationSec: number,
  requestedLanguage?: TrackLanguageSelection,
): {
  hasVocals: boolean;
  language?: SegmentLanguageCode;
  segments: GeminiRawSegmentOut[];
} {
  return splitTranscriptDeterministicallyToTimedLines(rawText, chunkDurationSec, [], requestedLanguage);
}

/**
 * Returns true when Stage 1 `gemini-3.5-transcribe` output looks un-synced
 * (e.g. a 3-minute song dumped into 3 giant paragraphs or missing line timestamps).
 */
export function shouldRunFlashLiteAlignment(
  rawText: string,
  parsed: { segments: GeminiRawSegmentOut[] },
  chunkDurationSec: number,
): boolean {
  if (!parsed.segments || parsed.segments.length === 0) return false;
  const trimmed = String(rawText || '').trim();
  const wasPlainText = !/^\s*(\{|```json)/i.test(trimmed);
  if (wasPlainText) return true;

  const avgLineLen =
    parsed.segments.reduce((sum, s) => sum + String(s.text || '').length, 0) / parsed.segments.length;
  const hasGiantLine = parsed.segments.some((s) => String(s.text || '').length > 88);
  const tooFewForDuration = chunkDurationSec >= 20 && parsed.segments.length < Math.max(4, Math.floor(chunkDurationSec / 14));
  return hasGiantLine || avgLineLen > 72 || tooFewForDuration;
}

/**
 * Deterministic clause/sentence splitter weighted by character length and acoustic vocal windows.
 * Guarantees `gemini-3.5-transcribe` NEVER dumps 3 huge un-synced paragraphs even if Flash Lite is down.
 */
export function splitTranscriptDeterministicallyToTimedLines(
  rawText: string,
  chunkDurationSec: number,
  acousticWindows: Array<{ startSec: number; endSec: number }> = [],
  requestedLanguage?: TrackLanguageSelection,
): {
  hasVocals: boolean;
  language?: SegmentLanguageCode;
  segments: GeminiRawSegmentOut[];
} {
  const cleanedRaw = String(rawText || '')
    .replace(/```(?:json)?[\s\S]*?```/gi, (m) => m.replace(/```(?:json)?|```/gi, ''))
    .replace(/^\[[^\]]+\]\s*/gm, '')
    .trim();

  if (!cleanedRaw) {
    return {
      hasVocals: false,
      language: requestedLanguage && requestedLanguage !== 'auto' ? requestedLanguage : undefined,
      segments: [],
    };
  }

  // First break on newlines, then break long paragraphs into natural verse/clause lines
  const rawLines = cleanedRaw
    .split(/\r?\n+/)
    .map((line) => line.replace(/^[-•*]\s*/, '').trim())
    .filter((line) => line.length > 0 && !/^\[?(موسیقی|بی‌کلام|instrumental|silence)\]?$/i.test(line));

  const lines: string[] = [];
  for (const line of rawLines) {
    if (line.length <= 68) {
      lines.push(line);
      continue;
    }
    // Split on Persian/Arabic/Latin punctuation boundaries first
    const byPunct = line
      .split(/(?<=[.!?؟؛،,;:\n])\s+/)
      .map((part) => part.replace(/^[\s،,.;؛]+|[\s،,.;؛]+$/g, '').trim())
      .filter(Boolean);

    const queue = byPunct.length > 1 ? byPunct : [line];
    for (const part of queue) {
      if (part.length <= 68) {
        lines.push(part);
        continue;
      }
      // Break remaining very long clauses evenly into poetic ~6-9 word phrases
      const words = part.split(/\s+/).filter(Boolean);
      const targetWords = Math.max(5, Math.min(9, Math.ceil(words.length / Math.ceil(words.length / 7))));
      for (let i = 0; i < words.length; i += targetWords) {
        const chunk = words.slice(i, i + targetWords).join(' ').trim();
        if (chunk) lines.push(chunk);
      }
    }
  }

  if (lines.length === 0) {
    return {
      hasVocals: false,
      language: requestedLanguage && requestedLanguage !== 'auto' ? requestedLanguage : undefined,
      segments: [],
    };
  }

  const effectiveHint =
    requestedLanguage && requestedLanguage !== 'auto' ? requestedLanguage : undefined;
  const safeDur = Math.max(2, Number(chunkDurationSec) || 30);

  // Use real vocal acoustic windows when present, else span full chunk duration minus small margins
  const usableWindows = acousticWindows
    .filter((w) => Number.isFinite(w.startSec) && Number.isFinite(w.endSec) && w.endSec > w.startSec + 0.5)
    .sort((a, b) => a.startSec - b.startSec);

  const totalVocalSpan = usableWindows.reduce((s, w) => s + (w.endSec - w.startSec), 0);
  const startBase = usableWindows.length > 0 ? usableWindows[0].startSec : Math.min(0.4, safeDur * 0.02);
  const endLimit = usableWindows.length > 0 ? usableWindows[usableWindows.length - 1].endSec : safeDur;
  const effectiveSpan = Math.max(1.2, totalVocalSpan > 2 ? totalVocalSpan : endLimit - startBase);

  const weights = lines.map((l) => Math.max(4, l.replace(/\s+/g, '').length));
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;

  // Helper: map a vocal-offset [0..effectiveSpan] onto actual chunk timeline across gaps
  const mapVocalOffset = (offset: number): number => {
    if (usableWindows.length === 0 || totalVocalSpan <= 2) {
      return Math.min(safeDur, Math.max(0, startBase + offset));
    }
    let rem = Math.max(0, offset);
    for (const w of usableWindows) {
      const len = w.endSec - w.startSec;
      if (rem <= len) return Math.min(safeDur, w.startSec + rem);
      rem -= len;
    }
    return Math.min(safeDur, usableWindows[usableWindows.length - 1].endSec);
  };

  let cursor = 0;
  const segments: GeminiRawSegmentOut[] = lines.map((rawLine, idx) => {
    const det = identifySegmentLanguage(rawLine, effectiveHint);
    const resolvedLang = det.language;
    const text = preserveOrthographyForLanguage(rawLine, resolvedLang);
    const durSlice = (weights[idx] / totalWeight) * effectiveSpan;
    const approxStartSec = Number(mapVocalOffset(cursor).toFixed(2));
    cursor += durSlice;
    const approxEndSec = Number(
      Math.min(safeDur, Math.max(approxStartSec + 0.45, mapVocalOffset(cursor))).toFixed(2),
    );
    return {
      text,
      ...(resolvedLang ? { language: resolvedLang } : {}),
      ...(det.confidence !== undefined ? { languageConfidence: det.confidence } : {}),
      approxStartSec,
      approxEndSec,
      confidence: 0.78,
      status: 'recognized',
    };
  });

  const firstLang = segments.find((s) => s.language && s.language !== 'unknown')?.language;
  return {
    hasVocals: segments.length > 0,
    language: effectiveHint || firstLang,
    segments,
  };
}

/**
 * Stage 2 intelligent alignment: takes verbatim `gemini-3.5-transcribe` text +
 * acoustic vocal windows + chunk duration and uses `gemini-3.5-flash-lite` (high thinking)
 * to split long paragraphs into timed verse/sentence lines with accurate timestamps.
 */
async function alignTranscriptWithFlashLite(opts: {
  apiKey: string;
  rawTranscript: string;
  chunkDurationSec: number;
  acousticWindows: Array<{ startSec: number; endSec: number }>;
  localAcousticHints: string[];
  effectiveLang: TrackLanguageSelection;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<{
  hasVocals: boolean;
  language?: SegmentLanguageCode;
  segments: GeminiRawSegmentOut[];
  modelUsed: string;
} | null> {
  const alignSysPrompt = [
    'You are a precision lyric & speech timestamp aligner for Persian/Arabic/Turkish/Azerbaijani religious audio (madahi/nohe/dua).',
    'You receive a verbatim transcript produced by `gemini-3.5-transcribe`, which often merges a 1–3 minute clip into just 2–4 giant un-synced paragraphs.',
    'YOUR JOB:',
    '1. Split the verbatim transcript into clean, natural poetic verses / spoken lines (typically 4–10 words / 20–68 characters per line).',
    '2. Preserve EVERY WORD accurately in the exact original script (NEVER translate, NEVER drop words, NEVER summarize, NEVER add words not in the transcript).',
    '3. Keep Persian `ی`/`ک` and ZWNJ (`می‌روم`, `شب‌های`) with NO Arabic tashkeel on Persian words. Keep FULL Arabic tashkeel strictly on Arabic dua/prayer lines.',
    '4. Assign realistic, strictly non-overlapping, monotonically increasing chunk-local timestamps (`approxStartSec`, `approxEndSec` in seconds from `0.0` to `chunkDurationSec`) aligned tightly to the provided vocal acoustic windows and skipping silence/instrumental gaps.',
    '5. Output strictly valid JSON matching the requested schema.',
  ].join('\n');

  const userPayload = JSON.stringify({
    chunkDurationSec: Number(opts.chunkDurationSec.toFixed(2)),
    languageLock: opts.effectiveLang,
    vocalAcousticWindows: opts.acousticWindows.map((w) => ({
      startSec: Number(w.startSec.toFixed(2)),
      endSec: Number(w.endSec.toFixed(2)),
    })),
    acousticNotes: opts.localAcousticHints,
    verbatimTranscript: opts.rawTranscript,
  });

  try {
    const exec = await executeGeminiInteractionWithFallback({
      apiKey: opts.apiKey,
      requestedModel: 'gemini-3.5-flash-lite',
      requestedThinking: 'high',
      timeoutMs: Math.min(opts.timeoutMs, 45_000),
      systemInstruction: alignSysPrompt,
      input: userPayload,
      taskKind: 'assistant',
      signal: opts.signal,
      responseFormat: {
        type: 'text',
        mime_type: 'application/json',
        schema: SEGMENT_EXTRACTION_SCHEMA as unknown as Record<string, unknown>,
      },
    });
    const alignedRaw = extractInteractionText(exec.interaction);
    if (!alignedRaw) return null;
    const parsed = parseGeminiSegmentsPayload(alignedRaw, opts.effectiveLang);
    if (!parsed.segments || parsed.segments.length < 2) return null;
    return {
      ...parsed,
      modelUsed: exec.modelUsed,
    };
  } catch (err) {
    console.warn(
      '[geminiAudioEngine] Stage 2 Flash Lite alignment fallback triggered:',
      err instanceof Error ? err.message : String(err),
    );
    return null;
  }
}

/**
 * Resolves effective Gemini runtime config for AI Lyrics Studio.
 * Respects `gemini-3.5-flash-lite` whenever explicitly selected, set as Studio preference,
 * or configured globally — upgrading its thinking level to `high` automatically for
 * maximum Persian/Arabic/Azerbaijani/Turkish transcription accuracy while avoiding Helium RPM limits.
 * Only text-only OpenAI models are auto-upgraded away in `auto` mode.
 */
export async function resolveStudioGeminiRuntime(opts?: {
  store?: MontiboxDataStore;
  overrideModel?: string;
  overrideThinkingLevel?: GeminiThinkingLevel;
}): Promise<{
  apiKey: string;
  config: GeminiAiConfig;
  model: string;
  configuredGlobalModel: string;
  studioPreferredModel: StudioAudioSettings['preferredModel'];
  autoUpgradedFrom?: string;
  thinkingLevel: GeminiThinkingLevel;
  timeoutMs: number;
}> {
  const config = await getEffectiveGeminiConfig();
  const studioSettings = await loadStudioAudioSettings(opts?.store);
  const configuredGlobalModel = config.model || 'gemini-helium';

  let chosenModel = '';
  let autoUpgradedFrom: string | undefined;

  const explicit = String(opts?.overrideModel || '').trim();
  if (explicit && isAllowedStudioAudioModel(explicit) && explicit !== 'auto') {
    chosenModel = explicit;
  } else if (
    studioSettings.preferredModel !== 'auto' &&
    isAllowedStudioAudioModel(studioSettings.preferredModel)
  ) {
    chosenModel = studioSettings.preferredModel;
  } else if (isOpenAiModel(configuredGlobalModel)) {
    // Auto-upgrade away from text-only OpenAI models for native audio transcription
    chosenModel = 'gemini-helium';
    autoUpgradedFrom = configuredGlobalModel;
  } else {
    chosenModel = configuredGlobalModel;
  }

  const isOpenAi = isOpenAiModel(chosenModel);
  const apiKey = isOpenAi ? getOpenAiApiKey() : String(process.env.GEMINI_API_KEY || '').trim();

  // Force HIGH thinking on Flash Lite in AI Lyrics Studio so it never rushes on minimal/low.
  const isFlashLite = isFlashLitePrecisionModel(chosenModel);
  const desiredThinking: GeminiThinkingLevel = isFlashLite
    ? 'high'
    : opts?.overrideThinkingLevel ||
      studioSettings.thinkingLevel ||
      (config.thinkingLevel && config.thinkingLevel !== 'minimal' ? config.thinkingLevel : 'high');
  const rawThinking = desiredThinking === 'minimal' ? 'high' : desiredThinking;
  const thinkingLevel = normalizeThinkingLevelForModel(chosenModel, rawThinking);

  // Give Flash Lite high-thinking & audio chunks generous bounded HTTP budget
  const baseTimeout = Math.round(config.timeoutMs || (isFlashLite ? 90_000 : 75_000));
  const timeoutMs = Math.max(45_000, Math.min(120_000, baseTimeout));
  return {
    apiKey,
    config,
    model: chosenModel,
    configuredGlobalModel,
    studioPreferredModel: studioSettings.preferredModel,
    ...(autoUpgradedFrom ? { autoUpgradedFrom } : {}),
    thinkingLevel,
    timeoutMs,
  };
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
  requestedLanguage?: TrackLanguageSelection;
  overrideModel?: string;
  store?: MontiboxDataStore;
  uncertainFocusLines?: StudioLyricSegment[];
  signal?: AbortSignal;
}): Promise<{
  segments: StudioLyricSegment[];
  detectedClipLanguage?: SegmentLanguageCode;
  trace: GeminiRequestTrace;
}> {
  const runtime = await resolveStudioGeminiRuntime({
    store: opts.store,
    overrideModel: opts.overrideModel,
  });
  const isTargetOpenAi = isOpenAiModel(runtime.model);
  if (!runtime.apiKey) {
    throw new Error(
      isTargetOpenAi
        ? 'کلید OPENAI_API_KEY در متغیرهای محیطی سرور مقداردهی نشده است.'
        : 'کلید GEMINI_API_KEY در تنظیمات سرور مقداردهی نشده است.',
    );
  }
  if (!runtime.config.enabled) {
    throw new Error('سرویس هوش مصنوعی در تنظیمات پنل مدیریت غیرفعال است.');
  }

  const effectiveLang: TrackLanguageSelection =
    opts.requestedLanguage && opts.requestedLanguage !== 'auto'
      ? opts.requestedLanguage
      : opts.ragMemory?.languageLocked && opts.ragMemory.selectedLanguage && opts.ragMemory.selectedLanguage !== 'auto'
        ? opts.ragMemory.selectedLanguage
        : 'auto';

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
          'REFINEMENT TARGET — Focus especially on re-listening to these previously uncertain/conflicting intervals (times in chunk-local seconds). If audio still does not confirm clearly, set status="uncertain" and include alternativeTexts:',
          ...opts.uncertainFocusLines.map((u) => {
            const ls = Math.max(0, (u.startMs - opts.chunk.startMs) / 1000).toFixed(2);
            const le = Math.min(chunkDurationSec, (u.endMs - opts.chunk.startMs) / 1000).toFixed(2);
            return `- [${ls}s - ${le}s] prior attempt (${u.language || 'auto'}): "${u.text}" (reason: ${u.uncertainReason || 'unclear'})`;
          }),
        ].join('\n')
      : '';

  const langPromptNote =
    effectiveLang === 'ar'
      ? 'Operator language lock is "ar" (Arabic). Transcribe verbatim in Arabic ONLY — NEVER translate into Persian. Include FULL, accurate Arabic tashkeel/diacritics (فَتْحَة َ، كَسْرَة ِ، ضَمَّة ُ، شَدَّة ّ، سُكُون ْ، تَنْوِين ً ٍ ٌ، أَلِف خَنْجَرِيَّة ٰ, including combined shadda+vowel َّ / ِّ / ُّ / ّٰ) derived from the actual recitation audio (e.g., "اللَّهُمَّ رَبَّ النُّورِ الْعَظِيمِ").'
      : effectiveLang === 'fa'
        ? 'Operator language lock is "fa" (Persian). Transcribe verbatim in Persian ONLY with proper ی/ک and half-space ZWNJ (no Arabic tashkeel on Persian words). If any Arabic dua/phrase is sung inside the clip, keep it verbatim in Arabic script WITH full accurate Arabic tashkeel (َ ِ ُ ّ ْ ً ٍ ٌ ٰ) and mark its language as "ar" or "mixed".'
        : effectiveLang !== 'auto'
          ? `Operator language lock is "${effectiveLang}". Transcribe verbatim in "${effectiveLang}" ONLY — NEVER translate into Persian.`
          : 'Detect the exact language spoken in the clip and per line (fa / ar / tr / az / mixed). NEVER translate into Persian. Apply full accurate Arabic tashkeel (َ ِ ُ ّ ْ ً ٍ ٌ ٰ) STRICTLY to Arabic lines and prayers/duas ONLY — never to Persian words.';

  const adaptiveContext = await loadAdaptiveCorrectionsPromptContext(opts.store, effectiveLang);

  const textPrompt = [
    `Listen carefully to this ${chunkDurationSec.toFixed(1)}-second audio clip from track "${opts.trackTitle}" (Reciter/Artist metadata: "${opts.trackArtist || 'نامشخص'}").`,
    `This clip corresponds to global track window ${(opts.chunk.startMs / 1000).toFixed(1)}s – ${(opts.chunk.endMs / 1000).toFixed(1)}s out of ${(opts.totalDurationMs / 1000).toFixed(1)}s total.`,
    langPromptNote,
    adaptiveContext,
    ...localAcousticHints,
    ragContext,
    uncertainPrompt,
    'Transcribe every audible vocal line verbatim in chunk-local timestamps (0.0s = start of this clip). Do NOT invent lyrics during silent or instrumental sections, and do NOT paraphrase or translate.',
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

  const systemInstruction = isFlashLitePrecisionModel(runtime.model)
    ? `${buildMultilingualSystemInstruction(effectiveLang)}\n${buildFlashLitePrecisionOverlay(effectiveLang)}`
    : buildMultilingualSystemInstruction(effectiveLang);

  try {
    let rawOut = '';
    let durationMs = 0;
    let tokenUsage: { inputTokens?: number; outputTokens?: number; totalTokens?: number } = {};

    let parsed: {
      hasVocals: boolean;
      language?: SegmentLanguageCode;
      segments: GeminiRawSegmentOut[];
    };

    if (isOpenAiModel(runtime.model)) {
      let completion;
      try {
        completion = await callOpenAiChatCompletion({
          model: runtime.model,
          messages: [
            {
              role: 'system',
              content:
                systemInstruction +
                '\n\nYou MUST respond with valid JSON containing {"hasVocals": boolean, "language": string, "segments": [{"text": string, "approxStartSec": number, "approxEndSec": number, "confidence": number, "status": "recognized" | "uncertain" | "instrumental", "language"?: string, "languageConfidence"?: number, "uncertainReason"?: string, "alternativeTexts"?: string[]}]}',
            },
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: textPrompt,
                },
                {
                  type: 'input_audio',
                  input_audio: {
                    data: audioBase64,
                    format: opts.chunk.mimeType.includes('wav') ? 'wav' : 'mp3',
                  },
                },
              ],
            },
          ],
          response_format: { type: 'json_object' },
          timeoutMs: runtime.timeoutMs,
          signal: callAbort.signal,
          customBaseUrl: runtime.config.openaiBaseUrl,
        });
      } catch (openAiErr) {
        const msg = openAiErr instanceof Error ? openAiErr.message : String(openAiErr);
        if (/does not support audio|audio input/i.test(msg)) {
          throw new Error(
            `مدل «${runtime.model}» از ورودی صوتی مستقیم پشتیبانی نمی‌کند؛ لطفاً برای استخراج صوتی از مدل‌های Gemini (مانند gemini-3.5-transcribe، gemini-helium یا gemini-4-hydrogen) استفاده کنید.`,
          );
        }
        throw openAiErr;
      }

      durationMs = completion.durationMs;
      rawOut = completion.content;
      tokenUsage = completion.usage;
      parsed = parseGeminiSegmentsPayload(rawOut, effectiveLang);
    } else if (runtime.model === 'gemini-3.5-transcribe') {
      await scheduleGeminiSlot({ signal: callAbort.signal });
      const audioAi = getDedicatedTranscribeClient(runtime.apiKey, runtime.timeoutMs);
      const transcribePrompt = [
        systemInstruction,
        textPrompt,
        'Output each sung/spoken line on its own line in the exact original language, OR valid JSON matching {"hasVocals": boolean, "language": string, "segments": [...]}.',
      ]
        .filter(Boolean)
        .join('\n\n');

      const requestPromise = audioAi.interactions.create(
        {
          model: 'gemini-3.5-transcribe',
          input: [
            {
              type: 'audio',
              mime_type: opts.chunk.mimeType,
              data: audioBase64,
            },
            {
              type: 'text',
              text: transcribePrompt,
            },
          ],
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
      durationMs = Date.now() - started;
      rawOut = extractInteractionText(interaction);
      tokenUsage = extractUsageTokensFromInteraction(interaction);
      if (!rawOut) {
        throw new Error('پاسخ خالی از مدل Gemini 3.5 Transcribe دریافت شد.');
      }

      // Compute chunk-local vocal windows from acousticSummary for Stage 2 alignment
      const chunkStartSec = opts.chunk.startMs / 1000;
      const chunkEndSec = opts.chunk.endMs / 1000;
      const acousticWindows = (opts.acousticSummary?.regions || [])
        .filter((r) => r.kind === 'vocal' || r.kind === 'quiet_vocal')
        .map((r) => ({
          startSec: Math.max(0, r.startMs / 1000 - chunkStartSec),
          endSec: Math.min(chunkDurationSec, r.endMs / 1000 - chunkStartSec),
        }))
        .filter((w) => w.endSec > w.startSec + 0.4 && w.startSec < chunkEndSec - chunkStartSec);

      if (/^\s*(\{|```json)/i.test(rawOut)) {
        try {
          parsed = parseGeminiSegmentsPayload(rawOut, effectiveLang);
        } catch {
          parsed = splitTranscriptDeterministicallyToTimedLines(rawOut, chunkDurationSec, acousticWindows, effectiveLang);
        }
      } else {
        parsed = splitTranscriptDeterministicallyToTimedLines(rawOut, chunkDurationSec, acousticWindows, effectiveLang);
      }

      // Automatic Stage 2: refine un-synced transcribe output into accurate timed verse lines via gemini-3.5-flash-lite
      if (shouldRunFlashLiteAlignment(rawOut, parsed, chunkDurationSec) && !callAbort.signal.aborted) {
        const aligned = await alignTranscriptWithFlashLite({
          apiKey: runtime.apiKey,
          rawTranscript: rawOut,
          chunkDurationSec,
          acousticWindows,
          localAcousticHints,
          effectiveLang,
          timeoutMs: runtime.timeoutMs,
          signal: callAbort.signal,
        });
        if (aligned && aligned.segments.length >= 2) {
          parsed = {
            hasVocals: aligned.hasVocals,
            language: aligned.language,
            segments: aligned.segments,
          };
          runtime.model = `gemini-3.5-transcribe+${aligned.modelUsed}`;
          durationMs = Date.now() - started;
        }
      }
    } else {
      await scheduleGeminiSlot({ signal: callAbort.signal });
      const ai = getSharedGeminiClient(runtime.apiKey, runtime.timeoutMs);

      const buildAudioCall = (targetModel: string, targetThinking: GeminiThinkingLevel, sysInst: string) =>
        ai.interactions.create(
          {
            model: targetModel,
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
            system_instruction: sysInst,
            generation_config: {
              thinking_level: targetThinking,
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

      let interaction: unknown;
      try {
        interaction = await Promise.race([
          buildAudioCall(runtime.model, runtime.thinkingLevel, systemInstruction),
          timeoutOrAbortPromise,
        ]);
      } catch (primaryErr) {
        if (
          !isFlashLitePrecisionModel(runtime.model) &&
          isRateLimitError(primaryErr) &&
          !callAbort.signal.aborted
        ) {
          console.warn(
            `[geminiAudioEngine] ${runtime.model} hit 429 on chunk #${opts.chunk.chunkIndex + 1} — falling back to gemini-3.5-flash-lite (high thinking + multilingual overlay)`,
          );
          recordGeminiRateLimitHit(primaryErr);
          const fallbackModel = 'gemini-3.5-flash-lite';
          const fallbackSysInst = `${buildMultilingualSystemInstruction(effectiveLang)}\n${buildFlashLitePrecisionOverlay(effectiveLang)}`;
          runtime.model = fallbackModel;
          runtime.thinkingLevel = 'high';
          await scheduleGeminiSlot({ signal: callAbort.signal });
          interaction = await Promise.race([
            buildAudioCall(fallbackModel, 'high', fallbackSysInst),
            timeoutOrAbortPromise,
          ]);
        } else {
          throw primaryErr;
        }
      }
      durationMs = Date.now() - started;
      rawOut = String((interaction as { output_text?: string | null })?.output_text || '');
      tokenUsage = extractUsageTokensFromInteraction(interaction);
      parsed = parseGeminiSegmentsPayload(rawOut, effectiveLang);
    }
    const passSource: TranscriptionCandidate['source'] = opts.passName.startsWith('pass2')
      ? 'pass2'
      : 'pass1';
    const nowTs = Date.now();

    const globalSegments: StudioLyricSegment[] = parsed.segments.map((seg, idx) => {
      const globalStart = Math.max(
        opts.chunk.startMs,
        Math.min(opts.chunk.endMs - 250, Math.round(opts.chunk.startMs + seg.approxStartSec * 1000)),
      );
      const globalEnd = Math.max(
        globalStart + 350,
        Math.min(opts.chunk.endMs, Math.round(opts.chunk.startMs + seg.approxEndSec * 1000)),
      );

      const segId = makeSegmentId(opts.chunk.chunkIndex, idx, globalStart);
      const candidates: TranscriptionCandidate[] =
        seg.status === 'instrumental'
          ? []
          : [
              {
                id: `cand_${passSource}_${idx}_${nowTs.toString(36)}`,
                text: seg.text,
                source: passSource,
                model: runtime.model,
                confidence: seg.confidence,
                language: seg.language,
                at: nowTs,
              },
              ...(seg.alternativeTexts || []).map((alt, aiIdx) => ({
                id: `cand_alt_${idx}_${aiIdx}_${nowTs.toString(36)}`,
                text: alt,
                source: passSource,
                model: runtime.model,
                confidence: Number(Math.max(0.25, seg.confidence - 0.12).toFixed(2)),
                language: seg.language,
                note: 'گزینه جایگزین پیشنهادی مدل',
                at: nowTs,
              })),
            ];

      const wordFlags: SegmentWordFlag[] = [];
      if (seg.status === 'uncertain' && seg.unintelligible) {
        const firstWord = seg.text.split(/\s+/)[0];
        if (firstWord) {
          wordFlags.push({
            word: firstWord,
            index: 0,
            reason: 'uncertain',
            note: seg.uncertainReason || 'بخش نامفهوم در صوت اصلی',
          });
        }
      }

      return {
        id: segId,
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
        ...(seg.unintelligible ? { unintelligible: true } : {}),
        ...(seg.language ? { language: seg.language } : {}),
        ...(seg.languageConfidence !== undefined ? { languageConfidence: seg.languageConfidence } : {}),
        ...(seg.language === 'mixed' ? { isCodeSwitched: true } : {}),
        ...(candidates.length > 0 ? { candidates } : {}),
        ...(wordFlags.length > 0 ? { wordFlags } : {}),
        ...(seg.uncertainReason ? { uncertainReason: seg.uncertainReason } : {}),
        ...(seg.performer ? { performer: seg.performer } : {}),
        ...(typeof seg.isRepeated === 'boolean' ? { isRepeated: seg.isRepeated } : {}),
        chunkIndex: opts.chunk.chunkIndex,
      };
    });

    if (!isOpenAiModel(runtime.model)) {
      recordGeminiRateLimitSuccess();
    }

    const estimatedCostUsd = estimateGeminiAudioCallCostUsd(chunkDurationSec, runtime.model);
    recordGeminiTranslationUsage({
      model: runtime.model,
      thinkingLevel: runtime.thinkingLevel,
      sourceTitle: `[AudioLyrics] ${opts.trackTitle} (#${opts.chunk.chunkIndex + 1})`,
      resultTitle: `${globalSegments.length} lines (${parsed.language || effectiveLang})`,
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

    return {
      segments: globalSegments,
      ...(parsed.language ? { detectedClipLanguage: parsed.language } : {}),
      trace,
    };
  } catch (err) {
    const durationMs = Date.now() - started;
    const msg = err instanceof Error ? err.message : String(err);
    const isCancel = msg === 'CANCELLED' || msg === 'PAUSED' || Boolean(opts.signal?.aborted);
    const isTimeout = /timeout|timed out|deadline|مهلت انتظار/i.test(msg);

    if (!isCancel && !isOpenAiModel(runtime.model) && isRateLimitError(err)) {
      recordGeminiRateLimitHit(err);
    }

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

/**
 * Optional secondary independent transcription pass using `gemini-3.5-transcribe` on `v1beta`.
 * Returns raw verbatim text ONLY when live API responds cleanly; never fabricates output.
 */
export async function transcribeAudioChunkWithDedicatedModel(opts: {
  chunk: AudioChunkSpec;
  requestedLanguage?: TrackLanguageSelection;
  signal?: AbortSignal;
}): Promise<{ text: string; model: string; durationMs: number } | null> {
  const runtime = await resolveStudioGeminiRuntime();
  if (!runtime.apiKey || !runtime.config.enabled) return null;
  if (opts.signal?.aborted) return null;

  const started = Date.now();
  const model = 'gemini-3.5-transcribe';
  try {
    await scheduleGeminiSlot({ signal: opts.signal });
    const audioBuffer = await fsp.readFile(opts.chunk.filePath);
    const audioAi = getDedicatedTranscribeClient(runtime.apiKey, Math.min(runtime.timeoutMs, 60_000));
    const langHint =
      opts.requestedLanguage && opts.requestedLanguage !== 'auto'
        ? `Transcribe strictly verbatim in language "${opts.requestedLanguage}" without translating into Persian.`
        : 'Transcribe strictly verbatim in the original spoken language (Arabic, Turkish, Azerbaijani, or Persian) without translating.';

    const interaction = await audioAi.interactions.create(
      {
        model,
        input: [
          {
            type: 'audio',
            mime_type: opts.chunk.mimeType,
            data: audioBuffer.toString('base64'),
          },
          {
            type: 'text',
            text: langHint,
          },
        ],
        store: false,
      },
      {
        timeout: Math.min(runtime.timeoutMs, 60_000),
        signal: opts.signal,
        fetchOptions: opts.signal ? { signal: opts.signal } : undefined,
      },
    );

    const rawText = String((interaction as { output_text?: string | null })?.output_text || '').trim();
    if (!rawText) return null;
    const det = identifySegmentLanguage(rawText, opts.requestedLanguage);
    return {
      text: preserveOrthographyForLanguage(rawText, det.language),
      model,
      durationMs: Date.now() - started,
    };
  } catch {
    // Graceful opt-out: secondary model is optional and must never break primary pipeline
    return null;
  }
}

export { parseGeminiSegmentsPayload };
