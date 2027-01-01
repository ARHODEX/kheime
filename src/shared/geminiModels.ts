/**
 * Canonical catalog of supported Gemini (@google/genai) and OpenAI models
 * shared across server services, Admin AI Settings, and AI Lyrics Studio.
 */

export type GeminiThinkingLevel = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type AiProvider = 'gemini' | 'openai';
export type AiModelCategory =
  | 'text'
  | 'audio'
  | 'image'
  | 'video'
  | 'music'
  | 'specialized'
  | 'agent';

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
  image: 'تولید و ویرایش تصویر',
  video: 'ویدئو و جهان تعاملی',
  music: 'تولید موسیقی (Lyria)',
  specialized: 'امبدینگ و تصمیم‌گیری',
  agent: 'عامل‌های هوشمند (Agents)',
};

export const GEMINI_MODEL_CATALOG: GeminiModelCatalogItem[] = [
  // ─── Text & Multimodal Reasoning ──────────────────────────────────────────
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    description: 'پیشنهادی برای کلید رایگان؛ بهینه‌سازی‌شده با تفکر عمیق (high)، درک دقیق فارسی/عربی/ترکی/آذری و مقاومت بسیار بهتر در برابر خطای ۴۲۹.',
    badge: 'پیشنهادی',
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
    description: 'دقت بالا در فارسی/فینگلیش و استخراج صوتی؛ روی کلید رایگان ممکن است به محدودیت ۴۲۹ بخورد (مجهز به جابه‌جایی خودکار به Flash Lite).',
    badge: 'جایگزین خودکار',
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
    description: 'دقت زبانی و درک بافت بالاتر برای عنوان‌های ادبی، شعر و نام‌های ترکیبی.',
    badge: 'دقت بالا',
    provider: 'gemini',
    category: 'text',
    paidTier: false,
    supportsTextTasks: true,
    supportsAudioStudio: true,
    supportedThinkingLevels: ['low', 'medium', 'high'],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon (Pro)',
    description: 'مدل پیشرفته استدلال، تحلیل پیچیده و چندرسانه‌ای دقیق برای متن‌های دشوار (نیازمند کلید پولی).',
    badge: 'حرفه‌ای · پولی',
    provider: 'gemini',
    category: 'text',
    paidTier: true,
    supportsTextTasks: true,
    supportsAudioStudio: true,
    supportedThinkingLevels: ['low', 'medium', 'high'],
    defaultThinkingLevel: 'medium',
  },
  {
    id: 'gemini-4-argon',
    label: 'Gemini 4 Argon',
    description: 'مدل نسل ۴ با دقت بالا برای وظایف تحلیلی و چندرسانه‌ای (نیازمند کلید پولی).',
    badge: 'نسل ۴ · پولی',
    provider: 'gemini',
    category: 'text',
    paidTier: true,
    supportsTextTasks: true,
    supportsAudioStudio: true,
    supportedThinkingLevels: ['low', 'medium', 'high'],
    defaultThinkingLevel: 'medium',
  },
  {
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon',
    description: 'عمیق‌ترین سطح استدلال و تحلیل ساختاری در خانواده Gemini 4 (نیازمند کلید پولی).',
    badge: 'استدلال عمیق · پولی',
    provider: 'gemini',
    category: 'text',
    paidTier: true,
    supportsTextTasks: true,
    supportsAudioStudio: true,
    supportedThinkingLevels: ['low', 'medium', 'high'],
    defaultThinkingLevel: 'medium',
  },

  // ─── Audio, Transcription & Speech (TTS / Live) ───────────────────────────
  {
    id: 'gemini-3.5-transcribe',
    label: 'Gemini 3.5 Transcribe',
    description: 'مدل تخصصی تبدیل فایل‌های صوتی و مداحی به متن دقیق روی v1beta.',
    badge: 'استخراج صوتی',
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
    description: 'مدل رونویسی زنده صوت به متن با تأخیر کم از طریق Live API.',
    badge: 'زنده · صوت به متن',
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
    description: 'مدل گفت‌وگوی زنده صوتی و تصویری بیدرنگ (Native Audio / Live API).',
    badge: 'مکالمه زنده',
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
    description: 'مدل ترجمه هم‌زمان گفتار به گفتار در لحظه از طریق Live API.',
    badge: 'ترجمه زنده صوت',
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
    description: 'مدل سریع تبدیل متن به گفتار (Text-to-Speech) برای قرائت و اعلان‌های صوتی.',
    badge: 'TTS سریع',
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
    description: 'مدل پیشرفته تبدیل متن به گفتار با طراحی صدا و چندگوینده (Voice Design).',
    badge: 'TTS پیشرفته',
    provider: 'gemini',
    category: 'audio',
    paidTier: false,
    supportsTextTasks: false,
    supportsAudioStudio: false,
    supportedThinkingLevels: [],
    defaultThinkingLevel: 'low',
  },

  // ─── Image Generation & Editing ───────────────────────────────────────────
  {
    id: 'gemini-3.1-flash-lite-image',
    label: 'Gemini 3.1 Flash Lite Image',
    description: 'تولید و ویرایش سریع تصویر (Nano Banana / Flash Image؛ نیازمند کلید پولی).',
    badge: 'تصویر سریع · پولی',
    provider: 'gemini',
    category: 'image',
    paidTier: true,
    supportsTextTasks: false,
    supportsAudioStudio: false,
    supportedThinkingLevels: [],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'gemini-nano-banana-3',
    label: 'Gemini Nano Banana 3',
    description: 'تولید و ویرایش تصویر با کیفیت بالا تا وضوح 4K (نیازمند کلید پولی).',
    badge: 'تصویر 4K · پولی',
    provider: 'gemini',
    category: 'image',
    paidTier: true,
    supportsTextTasks: false,
    supportsAudioStudio: false,
    supportedThinkingLevels: [],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'gemini-3-pro-image',
    label: 'Gemini 3 Pro Image',
    description: 'مدل حرفه‌ای تولید و ویرایش تصویر (Nano Banana Pro؛ نیازمند کلید پولی).',
    badge: 'تصویر حرفه‌ای · پولی',
    provider: 'gemini',
    category: 'image',
    paidTier: true,
    supportsTextTasks: false,
    supportsAudioStudio: false,
    supportedThinkingLevels: [],
    defaultThinkingLevel: 'low',
  },

  // ─── Video & Interactive World ────────────────────────────────────────────
  {
    id: 'gemini-omni-1.2-flash',
    label: 'Gemini Omni 1.2 Flash',
    description: 'تولید، ویرایش و گسترش ویدئو روی v1beta (Veo / Omni Flash؛ نیازمند کلید پولی).',
    badge: 'ویدئو · پولی',
    provider: 'gemini',
    category: 'video',
    paidTier: true,
    supportsTextTasks: false,
    supportsAudioStudio: false,
    supportedThinkingLevels: [],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'genie-4',
    label: 'Genie 4',
    description: 'مدل تولید جهان تعاملی زنده 720p/24fps + صوت استریو روی Live Interactions (پولی).',
    badge: 'جهان تعاملی · پولی',
    provider: 'gemini',
    category: 'video',
    paidTier: true,
    supportsTextTasks: false,
    supportsAudioStudio: false,
    supportedThinkingLevels: [],
    defaultThinkingLevel: 'low',
  },

  // ─── Music Generation (Lyria) ─────────────────────────────────────────────
  {
    id: 'lyria-4',
    label: 'Lyria 4',
    description: 'تولید قطعات موسیقی کامل و ویرایش چندلایه (v1beta؛ نیازمند کلید پولی).',
    badge: 'موسیقی · پولی',
    provider: 'gemini',
    category: 'music',
    paidTier: true,
    supportsTextTasks: false,
    supportsAudioStudio: false,
    supportedThinkingLevels: [],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'lyria-3.5',
    label: 'Lyria 3.5',
    description: 'تولید موسیقی کامل از روی تصویر و متن تا ۳ دقیقه (v1beta؛ نیازمند کلید پولی).',
    badge: 'تصویر به موسیقی · پولی',
    provider: 'gemini',
    category: 'music',
    paidTier: true,
    supportsTextTasks: false,
    supportsAudioStudio: false,
    supportedThinkingLevels: [],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'lyria-3-clip-preview',
    label: 'Lyria 3 Clip Preview',
    description: 'تولید کلیپ‌ها و لوپ‌های کوتاه ۳۰ ثانیه‌ای موسیقی (v1beta؛ نیازمند کلید پولی).',
    badge: 'کلیپ ۳۰ثانیه · پولی',
    provider: 'gemini',
    category: 'music',
    paidTier: true,
    supportsTextTasks: false,
    supportsAudioStudio: false,
    supportedThinkingLevels: [],
    defaultThinkingLevel: 'low',
  },

  // ─── Embeddings & Decisions ───────────────────────────────────────────────
  {
    id: 'gemini-embedding-2',
    label: 'Gemini Embedding 2',
    description: 'تولید بردارهای معنایی (Embeddings) برای متن و ورودی چندرسانه‌ای در جست‌وجو و RAG.',
    badge: 'امبدینگ',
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
    description: 'مدل ارزیابی، دسته‌بندی کالیبره‌شده و امتیازدهی معیار (Decisions API v2).',
    badge: 'تصمیم‌گیری v2',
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
    description: 'نسخه اول مدل ارزیابی و طبقه‌بندی کالیبره‌شده (Decisions API v1).',
    badge: 'تصمیم‌گیری v1',
    provider: 'gemini',
    category: 'specialized',
    paidTier: false,
    supportsTextTasks: false,
    supportsAudioStudio: false,
    supportedThinkingLevels: [],
    defaultThinkingLevel: 'low',
  },

  // ─── Managed Agents ───────────────────────────────────────────────────────
  {
    id: 'antigravity-preview-09-2026',
    label: 'Antigravity Agent',
    description: 'عامل هوشمند همه‌کاره با اجرای کد، مدیریت فایل و دسترسی وب (نیازمند کلید پولی).',
    badge: 'عامل هوشمند · پولی',
    provider: 'gemini',
    category: 'agent',
    paidTier: true,
    supportsTextTasks: false,
    supportsAudioStudio: false,
    supportedThinkingLevels: ['low', 'medium', 'high'],
    defaultThinkingLevel: 'medium',
  },
  {
    id: 'deep-research-preview-04-2026',
    label: 'Deep Research Agent',
    description: 'عامل پژوهش عمیق سریع و تعاملی با جست‌وجو و مستندسازی چندمرحله‌ای (پولی).',
    badge: 'پژوهش عمیق · پولی',
    provider: 'gemini',
    category: 'agent',
    paidTier: true,
    supportsTextTasks: false,
    supportsAudioStudio: false,
    supportedThinkingLevels: ['medium', 'high'],
    defaultThinkingLevel: 'high',
  },
  {
    id: 'deep-research-max-preview-04-2026',
    label: 'Deep Research Max Agent',
    description: 'عامل پژوهش عمیق با حداکثر جامعیت برای گزارش‌های تحلیلی گسترده (پولی).',
    badge: 'پژوهش حداکثری · پولی',
    provider: 'gemini',
    category: 'agent',
    paidTier: true,
    supportsTextTasks: false,
    supportsAudioStudio: false,
    supportedThinkingLevels: ['high'],
    defaultThinkingLevel: 'high',
  },

  // ─── OpenAI Proxy Model ───────────────────────────────────────────────────
  {
    id: 'gpt-6.3-astra',
    label: 'GPT-6.3 Astra (OpenAI)',
    description: 'مدل فعال و تاییدشده OpenAI Astra روی پروکسی OmniAI (/v1/responses) با دقت بالا در ترجمه و درک بافت مذهبی.',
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
