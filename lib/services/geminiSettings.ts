import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  getOpenAiApiKey,
  getOpenAiBaseUrl,
  isOpenAiConfigured,
  isOpenAiModel,
} from './openAiClient';

export const GEMINI_AI_DOC_ID = 'gemini_ai_config';

export type GeminiThinkingLevel = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type AiProvider = 'gemini' | 'openai';

export interface GeminiModelCatalogItem {
  id: string;
  label: string;
  description: string;
  badge: string;
  provider?: AiProvider;
  supportedThinkingLevels: GeminiThinkingLevel[];
  defaultThinkingLevel: GeminiThinkingLevel;
}

export const GEMINI_MODEL_CATALOG: GeminiModelCatalogItem[] = [
  {
    id: 'gemini-helium',
    label: 'Gemini Helium',
    description: 'بهترین تعادل بین دقت ترجمه فارسی/فینگلیش و سازگاری با کلید رایگان (پیشنهادی).',
    badge: 'پیشنهادی',
    provider: 'gemini',
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high'],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    description: 'سریع‌ترین پاسخ‌دهی و مصرف سبک‌تر؛ مناسب برای آپلودهای پی‌درپی و تعداد بالا.',
    badge: 'سریع',
    provider: 'gemini',
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high'],
    defaultThinkingLevel: 'minimal',
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    description: 'دقت زبانی و درک بافت بالاتر برای عنوان‌های ادبی، شعر و نام‌های ترکیبی.',
    badge: 'دقت بالا',
    provider: 'gemini',
    supportedThinkingLevels: ['low', 'medium', 'high'],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'gpt-4o',
    label: 'GPT-4o (OpenAI)',
    description: 'مدل پرچمدار و هوشمند OpenAI با درک زبانی عمیق، دقت ترجمه فوق‌العاده و پشتیبانی صوتی.',
    badge: 'OpenAI',
    provider: 'openai',
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high'],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'gpt-4o-mini',
    label: 'GPT-4o Mini (OpenAI)',
    description: 'مدل سریع، ارزان و سبک OpenAI؛ مناسب برای پردازش‌های پرتکرار و ترجمه‌های مکرر.',
    badge: 'سریع OpenAI',
    provider: 'openai',
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high'],
    defaultThinkingLevel: 'minimal',
  },
  {
    id: 'gpt-6',
    label: 'GPT-6 (Astra)',
    description: 'مدل پرچمدار نسل جدید GPT-6 Astra با بافت 1,050,000 توکن.',
    badge: 'OpenAI',
    provider: 'openai',
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    defaultThinkingLevel: 'medium',
  },
  {
    id: 'gpt-6-astra',
    label: 'GPT-6 Astra',
    description: 'نسخه بهینه‌شده Astra برای تحلیل‌های پیچیده و استخراج دقیق.',
    badge: 'OpenAI',
    provider: 'openai',
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    defaultThinkingLevel: 'medium',
  },
  {
    id: 'gpt-6.3',
    label: 'GPT-6.3',
    description: 'نسخه پیشرفته GPT-6.3 با دقت استثنایی در ترجمه و پردازش صوتی.',
    badge: 'OpenAI',
    provider: 'openai',
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    defaultThinkingLevel: 'medium',
  },
  {
    id: 'gpt-6.1-terra',
    label: 'GPT-6.1 Terra',
    description: 'مدل قدرتمند Terra با سرعت بالا و контекست یک میلیون توکن.',
    badge: 'OpenAI',
    provider: 'openai',
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    defaultThinkingLevel: 'medium',
  },
  {
    id: 'gpt-6.1-sol',
    label: 'GPT-6.1 Sol',
    description: 'مدل تخصصی Sol با بهینه‌سازی زبانی و پشتیبانی از واریانت‌های متنوع.',
    badge: 'OpenAI',
    provider: 'openai',
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    defaultThinkingLevel: 'medium',
  },
  {
    id: 'gpt-6-sol',
    label: 'GPT-6 Sol',
    description: 'نسخه پایه Sol برای پردازش‌های سنگین.',
    badge: 'OpenAI',
    provider: 'openai',
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    defaultThinkingLevel: 'medium',
  },
  {
    id: 'gpt-6-luna',
    label: 'GPT-6 Luna',
    description: 'مدل خلاق و دقیق Luna.',
    badge: 'OpenAI',
    provider: 'openai',
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    defaultThinkingLevel: 'medium',
  },
  {
    id: 'gpt-5.6',
    label: 'GPT-5.6 (Sol)',
    description: 'مدل قدرتمند سری GPT-5.6.',
    badge: 'OpenAI',
    provider: 'openai',
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'gpt-5.6-sol',
    label: 'GPT-5.6 Sol',
    description: 'نسخه Sol از سری ۵.۶.',
    badge: 'OpenAI',
    provider: 'openai',
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'gpt-5.6-terra',
    label: 'GPT-5.6 Terra',
    description: 'نسخه Terra از سری ۵.۶.',
    badge: 'OpenAI',
    provider: 'openai',
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'gpt-5.6-luna',
    label: 'GPT-5.6 Luna',
    description: 'نسخه Luna از سری ۵.۶.',
    badge: 'OpenAI',
    provider: 'openai',
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'gpt-5.5',
    label: 'GPT-5.5',
    description: 'مدل استاندارد پیشرفته GPT-5.5.',
    badge: 'OpenAI',
    provider: 'openai',
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh'],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'gpt-5.2',
    label: 'GPT-5.2',
    description: 'مدل پرسرعت و دقیق GPT-5.2.',
    badge: 'OpenAI',
    provider: 'openai',
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh'],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'gpt-5.4',
    label: 'GPT-5.4',
    description: 'مدل پیشرفته سری GPT-5 از سرویس ابری OmniAI با پنجره بافت یک میلیون توکن.',
    badge: 'OmniAI',
    provider: 'openai',
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh'],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'gpt-5.4-mini',
    label: 'GPT-5.4 Mini',
    description: 'نسخه سبک و اقتصادی GPT-5.4.',
    badge: 'OpenAI',
    provider: 'openai',
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh'],
    defaultThinkingLevel: 'minimal',
  },
  {
    id: 'gpt-5.3-codex-spark',
    label: 'GPT-5.3 Codex Spark',
    description: 'مدل تخصصی کدنویسی و پردازش متن.',
    badge: 'Codex',
    provider: 'openai',
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh'],
    defaultThinkingLevel: 'low',
  },
  {
    id: 'codex-mini-latest',
    label: 'Codex Mini',
    description: 'مدل سبک کدکس.',
    badge: 'Codex',
    provider: 'openai',
    supportedThinkingLevels: ['minimal', 'low', 'medium'],
    defaultThinkingLevel: 'low',
  },
];

const DEPRECATED_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
  'lyria-realtime-exp',
]);

const VALID_THINKING_LEVELS: GeminiThinkingLevel[] = ['minimal', 'low', 'medium', 'high'];

export interface GeminiAiConfig {
  enabled: boolean;
  model: string;
  thinkingLevel: GeminiThinkingLevel;
  timeoutMs: number;
  cacheEnabled: boolean;
  cacheTtlHours: number;
  openaiBaseUrl?: string;
}

export interface GeminiModelUsageBucket {
  requests: number;
  succeeded: number;
  failed: number;
  timeouts: number;
  totalDurationMs: number;
  totalInputTokens?: number;
  totalOutputTokens?: number;
  totalTokens?: number;
}

export interface GeminiDailyUsageBucket {
  date: string; // YYYY-MM-DD
  requests: number;
  succeeded: number;
  failed: number;
  cacheHits: number;
}

export interface GeminiUsageLogEntry {
  id: string;
  at: number;
  model: string;
  thinkingLevel: string;
  sourceTitle: string;
  resultTitle?: string;
  status: 'ok' | 'cache' | 'error' | 'timeout';
  durationMs: number;
  inputTokens?: number;
  outputTokens?: number;
  thoughtTokens?: number;
  cachedTokens?: number;
  totalTokens?: number;
  isTest?: boolean;
  error?: string;
}

export interface GeminiUsageStats {
  totalRequests: number;
  succeeded: number;
  failed: number;
  timeouts: number;
  cacheHits: number;
  totalDurationMs: number;
  avgDurationMs: number;
  totalInputTokens?: number;
  totalOutputTokens?: number;
  totalTokens?: number;
  lastRequestAt: number | null;
  lastSuccessAt: number | null;
  lastErrorAt: number | null;
  lastErrorMessage: string | null;
  lastModelUsed: string | null;
  byModel: Record<string, GeminiModelUsageBucket>;
  daily: GeminiDailyUsageBucket[];
  recentLogs: GeminiUsageLogEntry[];
}

interface StoredGeminiDoc {
  version: 1;
  updatedAt: number;
  updatedBy: string;
  config: Partial<GeminiAiConfig>;
  usage: Partial<GeminiUsageStats>;
}

export interface GeminiPublicSettingsPayload {
  version: 1;
  updatedAt: number;
  updatedBy: string;
  keyConfigured: boolean;
  geminiKeyConfigured: boolean;
  openaiKeyConfigured: boolean;
  openaiBaseUrl: string;
  config: GeminiAiConfig;
  models: GeminiModelCatalogItem[];
  usage: GeminiUsageStats;
}

const MAX_RECENT_LOGS = 40;
const MAX_DAILY_BUCKETS = 14;
const SAVE_DEBOUNCE_MS = 2_000;

function readEnvDefaultModel(): string {
  const raw = String(process.env.GEMINI_TRANSLATE_MODEL || '').trim();
  if (raw && !DEPRECATED_MODELS.has(raw.toLowerCase()) && /^[a-z0-9][a-z0-9._-]{2,80}$/i.test(raw)) {
    return raw;
  }
  return 'gemini-helium';
}

function readEnvDefaultTimeoutMs(): number {
  const raw = Number(process.env.GEMINI_TRANSLATE_TIMEOUT_MS);
  if (!Number.isFinite(raw) || raw <= 0) return 60_000;
  return Math.max(15_000, Math.min(120_000, Math.round(raw)));
}

export function getDefaultGeminiConfig(): GeminiAiConfig {
  return {
    enabled: true,
    model: readEnvDefaultModel(),
    thinkingLevel: 'low',
    timeoutMs: readEnvDefaultTimeoutMs(),
    cacheEnabled: true,
    cacheTtlHours: 6,
  };
}

function createEmptyUsage(): GeminiUsageStats {
  return {
    totalRequests: 0,
    succeeded: 0,
    failed: 0,
    timeouts: 0,
    cacheHits: 0,
    totalDurationMs: 0,
    avgDurationMs: 0,
    lastRequestAt: null,
    lastSuccessAt: null,
    lastErrorAt: null,
    lastErrorMessage: null,
    lastModelUsed: null,
    byModel: {},
    daily: [],
    recentLogs: [],
  };
}

export function validateGeminiModelId(raw: unknown): string {
  const model = String(raw ?? '').trim();
  if (!model) {
    throw new Error('نام مدل نمی‌تواند خالی باشد.');
  }
  if (!/^[a-z0-9][a-z0-9._-]{2,80}$/i.test(model)) {
    throw new Error('شناسه مدل نامعتبر است. فقط حروف انگلیسی، اعداد، خط تیره و نقطه مجاز است.');
  }
  if (DEPRECATED_MODELS.has(model.toLowerCase())) {
    throw new Error(`مدل «${model}» منسوخ شده و پشتیبانی نمی‌شود. لطفاً از مدل‌های جدید مثل gemini-helium استفاده کنید.`);
  }
  return model;
}

export function normalizeThinkingLevelForModel(
  model: string,
  level: GeminiThinkingLevel,
): GeminiThinkingLevel {
  const safeLevel: GeminiThinkingLevel = VALID_THINKING_LEVELS.includes(level) ? level : 'low';
  const lowModel = model.toLowerCase();
  const disallowsMinimal =
    lowModel === 'gemini-4-hydrogen' ||
    lowModel === 'gemini-4-neon' ||
    lowModel === 'gemini-4-argon' ||
    lowModel === 'gemini-4-carbon';
  if (disallowsMinimal && safeLevel === 'minimal') {
    return 'low';
  }
  return safeLevel;
}

function normalizeConfig(partial?: Partial<GeminiAiConfig>): GeminiAiConfig {
  const defaults = getDefaultGeminiConfig();
  let model = defaults.model;
  if (partial?.model) {
    try {
      model = validateGeminiModelId(partial.model);
    } catch {
      model = defaults.model;
    }
  }
  const thinkingRaw = String(partial?.thinkingLevel || defaults.thinkingLevel) as GeminiThinkingLevel;
  const thinkingLevel = normalizeThinkingLevelForModel(model, thinkingRaw);
  const timeoutRaw = Number(partial?.timeoutMs);
  const timeoutMs = Number.isFinite(timeoutRaw) && timeoutRaw > 0
    ? Math.max(15_000, Math.min(120_000, Math.round(timeoutRaw)))
    : defaults.timeoutMs;
  const ttlRaw = Number(partial?.cacheTtlHours);
  const cacheTtlHours = Number.isFinite(ttlRaw) && ttlRaw > 0
    ? Math.max(1, Math.min(72, Math.round(ttlRaw)))
    : defaults.cacheTtlHours;

  return {
    enabled: partial?.enabled !== undefined ? Boolean(partial.enabled) : defaults.enabled,
    model,
    thinkingLevel,
    timeoutMs,
    cacheEnabled: partial?.cacheEnabled !== undefined ? Boolean(partial.cacheEnabled) : defaults.cacheEnabled,
    cacheTtlHours,
  };
}

function normalizeUsage(raw?: Partial<GeminiUsageStats>): GeminiUsageStats {
  const empty = createEmptyUsage();
  if (!raw || typeof raw !== 'object') return empty;
  const totalRequests = Math.max(0, Number(raw.totalRequests) || 0);
  const succeeded = Math.max(0, Number(raw.succeeded) || 0);
  const failed = Math.max(0, Number(raw.failed) || 0);
  const timeouts = Math.max(0, Number(raw.timeouts) || 0);
  const cacheHits = Math.max(0, Number(raw.cacheHits) || 0);
  const totalDurationMs = Math.max(0, Number(raw.totalDurationMs) || 0);
  const apiCalls = succeeded + failed;

  const byModel: Record<string, GeminiModelUsageBucket> = {};
  if (raw.byModel && typeof raw.byModel === 'object') {
    for (const [k, v] of Object.entries(raw.byModel)) {
      if (!v || typeof v !== 'object') continue;
      byModel[String(k).slice(0, 80)] = {
        requests: Math.max(0, Number(v.requests) || 0),
        succeeded: Math.max(0, Number(v.succeeded) || 0),
        failed: Math.max(0, Number(v.failed) || 0),
        timeouts: Math.max(0, Number(v.timeouts) || 0),
        totalDurationMs: Math.max(0, Number(v.totalDurationMs) || 0),
        ...(typeof v.totalInputTokens === 'number' && Number.isFinite(v.totalInputTokens)
          ? { totalInputTokens: Math.max(0, Math.round(v.totalInputTokens)) }
          : {}),
        ...(typeof v.totalOutputTokens === 'number' && Number.isFinite(v.totalOutputTokens)
          ? { totalOutputTokens: Math.max(0, Math.round(v.totalOutputTokens)) }
          : {}),
        ...(typeof v.totalTokens === 'number' && Number.isFinite(v.totalTokens)
          ? { totalTokens: Math.max(0, Math.round(v.totalTokens)) }
          : {}),
      };
    }
  }

  const daily: GeminiDailyUsageBucket[] = Array.isArray(raw.daily)
    ? raw.daily
        .filter((d) => d && typeof d.date === 'string')
        .slice(-MAX_DAILY_BUCKETS)
        .map((d) => ({
          date: String(d.date).slice(0, 10),
          requests: Math.max(0, Number(d.requests) || 0),
          succeeded: Math.max(0, Number(d.succeeded) || 0),
          failed: Math.max(0, Number(d.failed) || 0),
          cacheHits: Math.max(0, Number(d.cacheHits) || 0),
        }))
    : [];

  const recentLogs: GeminiUsageLogEntry[] = Array.isArray(raw.recentLogs)
    ? raw.recentLogs
        .filter((l) => l && typeof l === 'object' && typeof l.sourceTitle === 'string')
        .slice(0, MAX_RECENT_LOGS)
        .map((l) => ({
          id: String(l.id || `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
          at: Number(l.at) || Date.now(),
          model: String(l.model || 'gemini-helium').slice(0, 80),
          thinkingLevel: String(l.thinkingLevel || 'low').slice(0, 20),
          sourceTitle: String(l.sourceTitle || '').slice(0, 140),
          resultTitle: l.resultTitle ? String(l.resultTitle).slice(0, 140) : undefined,
          status:
            l.status === 'ok' || l.status === 'cache' || l.status === 'timeout' ? l.status : 'error',
          durationMs: Math.max(0, Math.round(Number(l.durationMs) || 0)),
          ...(typeof l.inputTokens === 'number' && Number.isFinite(l.inputTokens) ? { inputTokens: l.inputTokens } : {}),
          ...(typeof l.outputTokens === 'number' && Number.isFinite(l.outputTokens) ? { outputTokens: l.outputTokens } : {}),
          ...(typeof l.thoughtTokens === 'number' && Number.isFinite(l.thoughtTokens) ? { thoughtTokens: l.thoughtTokens } : {}),
          ...(typeof l.cachedTokens === 'number' && Number.isFinite(l.cachedTokens) ? { cachedTokens: l.cachedTokens } : {}),
          ...(typeof l.totalTokens === 'number' && Number.isFinite(l.totalTokens) ? { totalTokens: l.totalTokens } : {}),
          isTest: Boolean(l.isTest),
          error: l.error ? String(l.error).slice(0, 240) : undefined,
        }))
    : [];

  return {
    totalRequests,
    succeeded,
    failed,
    timeouts,
    cacheHits,
    totalDurationMs,
    avgDurationMs: apiCalls > 0 ? Math.round(totalDurationMs / apiCalls) : 0,
    ...(typeof raw.totalInputTokens === 'number' && Number.isFinite(raw.totalInputTokens)
      ? { totalInputTokens: Math.max(0, Math.round(raw.totalInputTokens)) }
      : {}),
    ...(typeof raw.totalOutputTokens === 'number' && Number.isFinite(raw.totalOutputTokens)
      ? { totalOutputTokens: Math.max(0, Math.round(raw.totalOutputTokens)) }
      : {}),
    ...(typeof raw.totalTokens === 'number' && Number.isFinite(raw.totalTokens)
      ? { totalTokens: Math.max(0, Math.round(raw.totalTokens)) }
      : {}),
    lastRequestAt: raw.lastRequestAt ? Number(raw.lastRequestAt) : null,
    lastSuccessAt: raw.lastSuccessAt ? Number(raw.lastSuccessAt) : null,
    lastErrorAt: raw.lastErrorAt ? Number(raw.lastErrorAt) : null,
    lastErrorMessage: raw.lastErrorMessage ? String(raw.lastErrorMessage).slice(0, 240) : null,
    lastModelUsed: raw.lastModelUsed ? String(raw.lastModelUsed).slice(0, 80) : null,
    byModel,
    daily,
    recentLogs,
  };
}

let boundStore: MontiboxDataStore | null = null;
let loadedOnce = false;
let loadPromise: Promise<void> | null = null;
let currentState: {
  updatedAt: number;
  updatedBy: string;
  config: GeminiAiConfig;
  usage: GeminiUsageStats;
} = {
  updatedAt: 0,
  updatedBy: '',
  config: getDefaultGeminiConfig(),
  usage: createEmptyUsage(),
};
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function todayDateKey(ts: number): string {
  try {
    // Use Iran local calendar date (YYYY-MM-DD) for clear admin reporting
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Tehran',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toISOString().slice(0, 10);
  }
}

async function ensureLoaded(store?: MontiboxDataStore | null): Promise<void> {
  const target = store || boundStore;
  if (!target || loadedOnce) return;
  if (loadPromise) {
    await loadPromise;
    return;
  }
  loadPromise = (async () => {
    try {
      const raw = await target.loadAppDocument<Partial<StoredGeminiDoc> | null>(GEMINI_AI_DOC_ID);
      if (raw && typeof raw === 'object') {
        currentState = {
          updatedAt: Number(raw.updatedAt || 0),
          updatedBy: String(raw.updatedBy || ''),
          config: normalizeConfig(raw.config),
          usage: normalizeUsage(raw.usage),
        };
      }
      loadedOnce = true;
    } catch {
      loadedOnce = true;
    } finally {
      loadPromise = null;
    }
  })();
  await loadPromise;
}

function toStoredDoc(): StoredGeminiDoc {
  return {
    version: 1,
    updatedAt: currentState.updatedAt,
    updatedBy: currentState.updatedBy,
    config: currentState.config,
    usage: currentState.usage,
  };
}

function schedulePersist(): void {
  if (!boundStore) return;
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    if (!boundStore) return;
    void boundStore.saveAppDocument(GEMINI_AI_DOC_ID, toStoredDoc()).catch((err) => {
      console.warn('[geminiSettings] failed to persist usage stats:', err instanceof Error ? err.message : err);
    });
  }, SAVE_DEBOUNCE_MS);
  if (typeof (persistTimer as NodeJS.Timeout).unref === 'function') {
    (persistTimer as NodeJS.Timeout).unref();
  }
}

export function bindGeminiSettingsStore(store: MontiboxDataStore): void {
  boundStore = store;
  loadedOnce = false;
  void ensureLoaded(store);
}

export async function getEffectiveGeminiConfig(): Promise<GeminiAiConfig> {
  await ensureLoaded();
  return { ...currentState.config };
}

export function recordGeminiTranslationUsage(entry: {
  model: string;
  thinkingLevel: string;
  sourceTitle: string;
  resultTitle?: string;
  status: 'ok' | 'cache' | 'error' | 'timeout';
  durationMs: number;
  inputTokens?: number;
  outputTokens?: number;
  thoughtTokens?: number;
  cachedTokens?: number;
  totalTokens?: number;
  isTest?: boolean;
  error?: string;
}): void {
  const now = Date.now();
  const usage = currentState.usage;
  const safeDuration = Math.max(0, Math.round(entry.durationMs || 0));
  const safeModel = String(entry.model || currentState.config.model).slice(0, 80);

  const validToken = (n: unknown): number | undefined =>
    typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.round(n) : undefined;
  const inTok = validToken(entry.inputTokens);
  const outTok = validToken(entry.outputTokens);
  const thTok = validToken(entry.thoughtTokens);
  const caTok = validToken(entry.cachedTokens);
  const totTok = validToken(entry.totalTokens);

  usage.totalRequests += 1;
  usage.lastRequestAt = now;
  usage.lastModelUsed = safeModel;

  if (inTok !== undefined) usage.totalInputTokens = (usage.totalInputTokens || 0) + inTok;
  if (outTok !== undefined) usage.totalOutputTokens = (usage.totalOutputTokens || 0) + outTok;
  if (totTok !== undefined) usage.totalTokens = (usage.totalTokens || 0) + totTok;

  if (entry.status === 'cache') {
    usage.cacheHits += 1;
  } else if (entry.status === 'ok') {
    usage.succeeded += 1;
    usage.lastSuccessAt = now;
    usage.totalDurationMs += safeDuration;
  } else {
    usage.failed += 1;
    if (entry.status === 'timeout') usage.timeouts += 1;
    usage.lastErrorAt = now;
    usage.lastErrorMessage = entry.error ? String(entry.error).slice(0, 240) : entry.status;
    usage.totalDurationMs += safeDuration;
  }

  const apiCalls = usage.succeeded + usage.failed;
  usage.avgDurationMs = apiCalls > 0 ? Math.round(usage.totalDurationMs / apiCalls) : 0;

  if (entry.status !== 'cache') {
    if (!usage.byModel[safeModel]) {
      usage.byModel[safeModel] = {
        requests: 0,
        succeeded: 0,
        failed: 0,
        timeouts: 0,
        totalDurationMs: 0,
      };
    }
    const bucket = usage.byModel[safeModel];
    bucket.requests += 1;
    if (entry.status === 'ok') bucket.succeeded += 1;
    else {
      bucket.failed += 1;
      if (entry.status === 'timeout') bucket.timeouts += 1;
    }
    bucket.totalDurationMs += safeDuration;
    if (inTok !== undefined) bucket.totalInputTokens = (bucket.totalInputTokens || 0) + inTok;
    if (outTok !== undefined) bucket.totalOutputTokens = (bucket.totalOutputTokens || 0) + outTok;
    if (totTok !== undefined) bucket.totalTokens = (bucket.totalTokens || 0) + totTok;
  }

  const dateKey = todayDateKey(now);
  let dayBucket = usage.daily.find((d) => d.date === dateKey);
  if (!dayBucket) {
    dayBucket = { date: dateKey, requests: 0, succeeded: 0, failed: 0, cacheHits: 0 };
    usage.daily.push(dayBucket);
    if (usage.daily.length > MAX_DAILY_BUCKETS) {
      usage.daily = usage.daily.slice(-MAX_DAILY_BUCKETS);
    }
  }
  dayBucket.requests += 1;
  if (entry.status === 'cache') dayBucket.cacheHits += 1;
  else if (entry.status === 'ok') dayBucket.succeeded += 1;
  else dayBucket.failed += 1;

  usage.recentLogs.unshift({
    id: `${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    at: now,
    model: safeModel,
    thinkingLevel: String(entry.thinkingLevel || 'low').slice(0, 20),
    sourceTitle: String(entry.sourceTitle || '').slice(0, 140),
    resultTitle: entry.resultTitle ? String(entry.resultTitle).slice(0, 140) : undefined,
    status: entry.status,
    durationMs: safeDuration,
    ...(inTok !== undefined ? { inputTokens: inTok } : {}),
    ...(outTok !== undefined ? { outputTokens: outTok } : {}),
    ...(thTok !== undefined ? { thoughtTokens: thTok } : {}),
    ...(caTok !== undefined ? { cachedTokens: caTok } : {}),
    ...(totTok !== undefined ? { totalTokens: totTok } : {}),
    isTest: Boolean(entry.isTest),
    error: entry.error ? String(entry.error).slice(0, 240) : undefined,
  });
  if (usage.recentLogs.length > MAX_RECENT_LOGS) {
    usage.recentLogs = usage.recentLogs.slice(0, MAX_RECENT_LOGS);
  }

  schedulePersist();
}

export async function getGeminiPublicPayload(
  store: MontiboxDataStore,
): Promise<GeminiPublicSettingsPayload> {
  boundStore = store;
  await ensureLoaded(store);
  const geminiKeyConfigured = Boolean(String(process.env.GEMINI_API_KEY || '').trim());
  const openaiKeyConfigured = isOpenAiConfigured();
  const effectiveBaseUrl = getOpenAiBaseUrl(currentState.config.openaiBaseUrl);

  return {
    version: 1,
    updatedAt: currentState.updatedAt,
    updatedBy: currentState.updatedBy,
    keyConfigured: geminiKeyConfigured || openaiKeyConfigured,
    geminiKeyConfigured,
    openaiKeyConfigured,
    openaiBaseUrl: effectiveBaseUrl,
    config: { ...currentState.config },
    models: GEMINI_MODEL_CATALOG,
    usage: {
      ...currentState.usage,
      byModel: { ...currentState.usage.byModel },
      daily: [...currentState.usage.daily],
      recentLogs: [...currentState.usage.recentLogs],
    },
  };
}

export async function updateGeminiSettings(
  store: MontiboxDataStore,
  patch: Partial<GeminiAiConfig>,
  actor: string,
): Promise<GeminiPublicSettingsPayload> {
  boundStore = store;
  await ensureLoaded(store);

  const nextModel =
    patch.model !== undefined ? validateGeminiModelId(patch.model) : currentState.config.model;

  const rawThinking =
    patch.thinkingLevel !== undefined ? patch.thinkingLevel : currentState.config.thinkingLevel;
  if (!VALID_THINKING_LEVELS.includes(rawThinking)) {
    throw new Error('سطح تفکر (Thinking Level) نامعتبر است.');
  }
  const nextThinkingLevel = normalizeThinkingLevelForModel(nextModel, rawThinking);

  const nextTimeoutMs =
    patch.timeoutMs !== undefined
      ? Math.max(15_000, Math.min(120_000, Math.round(Number(patch.timeoutMs) || 60_000)))
      : currentState.config.timeoutMs;

  const nextCacheTtlHours =
    patch.cacheTtlHours !== undefined
      ? Math.max(1, Math.min(72, Math.round(Number(patch.cacheTtlHours) || 6)))
      : currentState.config.cacheTtlHours;

  const nextOpenAiBaseUrl =
    patch.openaiBaseUrl !== undefined
      ? String(patch.openaiBaseUrl || '').trim() || undefined
      : currentState.config.openaiBaseUrl;

  currentState = {
    updatedAt: Date.now(),
    updatedBy: String(actor || 'owner').slice(0, 64),
    config: {
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : currentState.config.enabled,
      model: nextModel,
      thinkingLevel: nextThinkingLevel,
      timeoutMs: nextTimeoutMs,
      cacheEnabled:
        patch.cacheEnabled !== undefined ? Boolean(patch.cacheEnabled) : currentState.config.cacheEnabled,
      cacheTtlHours: nextCacheTtlHours,
      ...(nextOpenAiBaseUrl ? { openaiBaseUrl: nextOpenAiBaseUrl } : {}),
    },
    usage: currentState.usage,
  };

  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  await store.saveAppDocument(GEMINI_AI_DOC_ID, toStoredDoc());
  return getGeminiPublicPayload(store);
}

export async function resetGeminiUsageStats(
  store: MontiboxDataStore,
  actor: string,
): Promise<GeminiPublicSettingsPayload> {
  boundStore = store;
  await ensureLoaded(store);
  currentState.usage = createEmptyUsage();
  currentState.updatedAt = Date.now();
  currentState.updatedBy = String(actor || 'owner').slice(0, 64);
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  await store.saveAppDocument(GEMINI_AI_DOC_ID, toStoredDoc());
  return getGeminiPublicPayload(store);
}
