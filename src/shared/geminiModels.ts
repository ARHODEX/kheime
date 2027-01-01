/**
 * Canonical catalog of free-tier Gemini (@google/genai) models and optional OpenAI proxy model
 * shared across server services, Admin AI Settings, and AI Lyrics Studio.
 * All paid-tier Gemini models have been intentionally removed.
 */

export type GeminiThinkingLevel = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type AiProvider = 'gemini' | 'openai';
export type AiModelCategory =
  | 'text'
  | 'audio'
  | 'specialized';

export interface GeminiModelCatalogItem {
  id: string;
  label: string;
  description: string;
  badge: string;
  provider?: AiProvider;
  category?: AiModelCategory;
  paidTier?: boolean;
  supportsTextTasks?: boolean;
  supportsAudioStudio?: boolean;
  supportedThinkingLevels: GeminiThinkingLevel[];
  defaultThinkingLevel: GeminiThinkingLevel;
}

export const AI_MODEL_CATEGORY_LABELS_FA: Record<AiModelCategory, string> = {
  text: 'متن و استدلال چندرسانه‌ای',
  audio: 'صوت، استخراج متن و TTS',
  specialized: 'امبدینگ و تصمیم‌گیری',
};

export const GEMINI_MODEL_CATALOG: GeminiModelCatalogItem[] = [
  // ─── Free-Tier Text & Multimodal Reasoning ────────────────────────────────
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    description: 'پیشنهادی و رایگان؛ بهینه‌سازی‌شده با تفکر عمیق (high)، درک دقیق فارسی/عربی/ترکی/آذری و مقاومت بسیار بهتر در برابر خطای ۴۲۹.',
    badge: 'رایگان · پیشنهادی',
    provider: 'gemini',
    category: 'text',
    paidTier: false,
    supportsTextTasks: true,
    supportsAudioStudio: true,
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high'],
    defaultThinkingLevel: 'high',
  },
  {
    id: 'gemini-helium',
    label: 'Gemini Helium',
    description: 'رایگان؛ دقت بالا در فارسی/فینگلیش و استخراج صوتی. در صورت برخورد با محدودیت ۴۲۹ به‌صورت خودکار به Flash Lite جابه‌جا می‌شود.',
    badge: 'رایگان · جایگزین خودکار',
    provider: 'gemini',
    category: 'text',
    paidTier: false,
    supportsTextTasks: true,
    supportsAudioStudio: true,
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high'],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    description: 'رایگان؛ دقت زبانی و درک بافت بالاتر برای عنوان‌های ادبی، شعر و نام‌های ترکیبی.',
    badge: 'رایگان · دقت بالا',
    provider: 'gemini',
    category: 'text',
    paidTier: false,
    supportsTextTasks: true,
    supportsAudioStudio: true,
    supportedThinkingLevels: ['low', 'medium', 'high'],
    defaultThinkingLevel: 'low',
  },

  // ─── Free-Tier Audio, Transcription & Speech (TTS / Live) ─────────────────
  {
    id: 'gemini-3.5-transcribe',
    label: 'Gemini 3.5 Transcribe',
    description: 'رایگان؛ استخراج تخصصی متن صوت و مداحی روی v1beta همراه با زمان‌بندی خودکار دومرحله‌ای توسط Gemini 3.5 Flash Lite.',
    badge: 'رایگان · استخراج + سینک هوشمند',
    provider: 'gemini',
    category: 'audio',
    paidTier: false,
    supportsTextTasks: false,
    supportsAudioStudio: true,
    supportedThinkingLevels: [],
    defaultThinkingLevel: 'medium',
  },
  {
    id: 'gemini-3.5-transcribe-live',
    label: 'Gemini 3.5 Transcribe Live',
    description: 'رایگان؛ رونویسی زنده صوت به متن با تأخیر کم از طریق Live API.',
    badge: 'رایگان · زنده',
    provider: 'gemini',
    category: 'audio',
    paidTier: false,
    supportsTextTasks: false,
    supportsAudioStudio: false,
    supportedThinkingLevels: [],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'gemini-4-live',
    label: 'Gemini 4 Live',
    description: 'رایگان؛ گفت‌وگوی زنده صوتی و تصویری بیدرنگ (Native Audio / Live API).',
    badge: 'رایگان · مکالمه زنده',
    provider: 'gemini',
    category: 'audio',
    paidTier: false,
    supportsTextTasks: false,
    supportsAudioStudio: false,
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high'],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'gemini-4-live-translate',
    label: 'Gemini 4 Live Translate',
    description: 'رایگان؛ ترجمه هم‌زمان گفتار به گفتار در لحظه از طریق Live API.',
    badge: 'رایگان · ترجمه زنده',
    provider: 'gemini',
    category: 'audio',
    paidTier: false,
    supportsTextTasks: false,
    supportsAudioStudio: false,
    supportedThinkingLevels: [],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'gemini-3.8-flash-lite-tts',
    label: 'Gemini 3.8 Flash Lite TTS',
    description: 'رایگان؛ تبدیل سریع متن به گفتار (Text-to-Speech) برای قرائت و اعلان‌های صوتی.',
    badge: 'رایگان · TTS سریع',
    provider: 'gemini',
    category: 'audio',
    paidTier: false,
    supportsTextTasks: false,
    supportsAudioStudio: false,
    supportedThinkingLevels: [],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'gemini-3.8-flash-tts',
    label: 'Gemini 3.8 Flash TTS',
    description: 'رایگان؛ تبدیل متن به گفتار با طراحی صدا و چندگوینده (Voice Design).',
    badge: 'رایگان · TTS پیشرفته',
    provider: 'gemini',
    category: 'audio',
    paidTier: false,
    supportsTextTasks: false,
    supportsAudioStudio: false,
    supportedThinkingLevels: [],
    defaultThinkingLevel: 'low',
  },

  // ─── Free-Tier Embeddings & Decisions ─────────────────────────────────────
  {
    id: 'gemini-embedding-2',
    label: 'Gemini Embedding 2',
    description: 'رایگان؛ تولید بردارهای معنایی (Embeddings) برای متن و ورودی چندرسانه‌ای در جست‌وجو و RAG.',
    badge: 'رایگان · امبدینگ',
    provider: 'gemini',
    category: 'specialized',
    paidTier: false,
    supportsTextTasks: false,
    supportsAudioStudio: false,
    supportedThinkingLevels: [],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'gemini-decision-2',
    label: 'Gemini Decision 2',
    description: 'رایگان؛ ارزیابی، دسته‌بندی کالیبره‌شده و امتیازدهی معیار (Decisions API v2).',
    badge: 'رایگان · تصمیم‌گیری v2',
    provider: 'gemini',
    category: 'specialized',
    paidTier: false,
    supportsTextTasks: false,
    supportsAudioStudio: false,
    supportedThinkingLevels: [],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'gemini-decision-1',
    label: 'Gemini Decision 1',
    description: 'رایگان؛ نسخه اول مدل ارزیابی و طبقه‌بندی کالیبره‌شده (Decisions API v1).',
    badge: 'رایگان · تصمیم‌گیری v1',
    provider: 'gemini',
    category: 'specialized',
    paidTier: false,
    supportsTextTasks: false,
    supportsAudioStudio: false,
    supportedThinkingLevels: [],
    defaultThinkingLevel: 'low',
  },

  // ─── OpenAI Proxy Model (Optional External Provider) ──────────────────────
  {
    id: 'gpt-6.3-astra',
    label: 'GPT-6.3 Astra (OpenAI)',
    description: 'مدل خارجی اختیاری روی پروکسی OmniAI (/v1/responses) در صورت تنظیم کلید اختصاصی.',
    badge: 'OpenAI',
    provider: 'openai',
    category: 'text',
    paidTier: false,
    supportsTextTasks: true,
    supportsAudioStudio: true,
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high'],
    defaultThinkingLevel: 'low',
  },
];

const SPECIALIZED_NON_TEXT_SET = new Set(
  GEMINI_MODEL_CATALOG.filter((m) => m.supportsTextTasks === false).map((m) => m.id.toLowerCase()),
);

const SPECIALIZED_NON_AUDIO_STUDIO_SET = new Set(
  GEMINI_MODEL_CATALOG.filter((m) => m.supportsAudioStudio === false).map((m) => m.id.toLowerCase()),
);

export function getGeminiCatalogItem(model: string): GeminiModelCatalogItem | undefined {
  const low = String(model || '').trim().toLowerCase();
  if (!low) return undefined;
  return GEMINI_MODEL_CATALOG.find((m) => m.id.toLowerCase() === low);
}

export function isTextTaskCompatibleModel(model: string): boolean {
  const low = String(model || '').trim().toLowerCase();
  if (!low) return true;
  if (SPECIALIZED_NON_TEXT_SET.has(low)) return false;
  return true;
}

export function isAudioStudioTranscriptionModel(model: string): boolean {
  const low = String(model || '').trim().toLowerCase();
  if (!low) return false;
  if (SPECIALIZED_NON_AUDIO_STUDIO_SET.has(low)) return false;
  return true;
}
