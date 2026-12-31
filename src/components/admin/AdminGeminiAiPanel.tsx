import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Database,
  Eraser,
  Gauge,
  Languages,
  Loader2,
  Play,
  RefreshCw,
  Save,
  Server,
  ShieldAlert,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { AdminBilingualAiPanel } from './AdminBilingualAiPanel';
import { AdminNonPersianTitlesPanel } from './AdminNonPersianTitlesPanel';

type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

type ModelCatalogItem = {
  id: string;
  label: string;
  description: string;
  badge: string;
  provider?: 'gemini' | 'openai';
  supportedThinkingLevels: ThinkingLevel[];
  defaultThinkingLevel: ThinkingLevel;
};

type GeminiConfig = {
  enabled: boolean;
  model: string;
  thinkingLevel: ThinkingLevel;
  timeoutMs: number;
  cacheEnabled: boolean;
  cacheTtlHours: number;
  openaiBaseUrl?: string;
};

type ModelUsageBucket = {
  requests: number;
  succeeded: number;
  failed: number;
  timeouts: number;
  totalDurationMs: number;
};

type DailyBucket = {
  date: string;
  requests: number;
  succeeded: number;
  failed: number;
  cacheHits: number;
};

type UsageLog = {
  id: string;
  at: number;
  model: string;
  thinkingLevel: string;
  sourceTitle: string;
  resultTitle?: string;
  status: 'ok' | 'cache' | 'error' | 'timeout';
  durationMs: number;
  isTest?: boolean;
  error?: string;
};

type GeminiUsage = {
  totalRequests: number;
  succeeded: number;
  failed: number;
  timeouts: number;
  cacheHits: number;
  totalDurationMs: number;
  avgDurationMs: number;
  lastRequestAt: number | null;
  lastSuccessAt: number | null;
  lastErrorAt: number | null;
  lastErrorMessage: string | null;
  lastModelUsed: string | null;
  byModel: Record<string, ModelUsageBucket>;
  daily: DailyBucket[];
  recentLogs: UsageLog[];
};

type GeminiPayload = {
  version: number;
  updatedAt: number;
  updatedBy: string;
  keyConfigured: boolean;
  geminiKeyConfigured?: boolean;
  openaiKeyConfigured?: boolean;
  openaiBaseUrl?: string;
  config: GeminiConfig;
  models: ModelCatalogItem[];
  usage: GeminiUsage;
  cacheEntries: number;
};

type TestResult = {
  ok: boolean;
  sampleTitle: string;
  titleFa?: string;
  model: string;
  thinkingLevel: string;
  durationMs: number;
  reason?: string;
  message?: string;
};

type Props = {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  isOwner: boolean;
};

const THINKING_LABELS: Record<ThinkingLevel, { title: string; hint: string }> = {
  minimal: { title: 'Minimal', hint: 'سریع‌ترین (کمترین تأخیر)' },
  low: { title: 'Low', hint: 'پیشنهادی (متعادل)' },
  medium: { title: 'Medium', hint: 'دقیق‌تر' },
  high: { title: 'High', hint: 'عمیق‌ترین (کندتر)' },
};

const inputCls =
  'w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-xl px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-teal-400/70 transition-colors';

function formatMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} ثانیه`;
}

function formatDateFa(ts: number | null): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' });
  } catch {
    return new Date(ts).toLocaleString();
  }
}

export function AdminGeminiAiPanel({ adminFetch, isOwner }: Props) {
  const [subTab, setSubTab] = useState<'settings' | 'bilingual'>('settings');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [resettingUsage, setResettingUsage] = useState(false);
  const [confirmResetUsage, setConfirmResetUsage] = useState(false);
  const [data, setData] = useState<GeminiPayload | null>(null);
  const [draft, setDraft] = useState<GeminiConfig | null>(null);
  const [customModelMode, setCustomModelMode] = useState(false);
  const [sampleTitle, setSampleTitle] = useState('The Night of Tears');
  const [sampleArtist, setSampleArtist] = useState('');
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/ai/settings');
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j?.message || 'دریافت تنظیمات هوش مصنوعی ناموفق بود.');
      }
      const json = (await res.json()) as GeminiPayload;
      setData(json);
      setDraft({ ...json.config });
      setCustomModelMode(!json.models.some((m) => m.id === json.config.model));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در بارگذاری تنظیمات هوش مصنوعی');
    } finally {
      setLoading(false);
    }
  }, [adminFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const activeModelMeta = useMemo(() => {
    if (!data || !draft) return null;
    return data.models.find((m) => m.id === draft.model) || null;
  }, [data, draft]);

  const modelRows = useMemo(() => {
    if (!data) return [];
    return (Object.entries(data.usage.byModel) as Array<[string, ModelUsageBucket]>)
      .map(([model, bucket]) => {
        const total = bucket.succeeded + bucket.failed;
        return {
          model,
          ...bucket,
          avgMs: total > 0 ? Math.round(bucket.totalDurationMs / total) : 0,
          successRate: total > 0 ? Math.round((bucket.succeeded / total) * 100) : 0,
        };
      })
      .sort((a, b) => b.requests - a.requests);
  }, [data]);

  const save = async () => {
    if (!draft || !isOwner) return;
    setSaving(true);
    try {
      const res = await adminFetch('/api/admin/ai/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.message || 'ذخیره تنظیمات با خطا مواجه شد.');
      }
      const payload = json as GeminiPayload;
      setData(payload);
      setDraft({ ...payload.config });
      setCustomModelMode(!payload.models.some((m) => m.id === payload.config.model));
      toast.success('تنظیمات مدل هوش مصنوعی ذخیره و فوراً اعمال شد.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات');
    } finally {
      setSaving(false);
    }
  };

  const runTest = async () => {
    if (!draft || !isOwner) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await adminFetch('/api/admin/ai/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sampleTitle: sampleTitle.trim() || 'The Night of Tears',
          artistContext: sampleArtist.trim() || undefined,
          model: draft.model,
          thinkingLevel: draft.thinkingLevel,
          timeoutMs: draft.timeoutMs,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as TestResult;
      setTestResult(json);
      if (res.ok && json.ok) {
        toast.success(`تست موفق در ${formatMs(json.durationMs)}`);
      } else {
        toast.error(json.message || 'تست مدل ناموفق بود.');
      }
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در اجرای تست زنده');
    } finally {
      setTesting(false);
    }
  };

  const clearCache = async () => {
    if (!isOwner) return;
    setClearingCache(true);
    try {
      const res = await adminFetch('/api/admin/ai/cache/clear', { method: 'POST' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.message || 'پاک‌سازی کش ناموفق بود.');
      setData((prev) => (prev ? { ...prev, cacheEntries: json.cacheEntries ?? 0 } : prev));
      toast.success(`${json.removed ?? 0} مورد از کش ترجمه پاک شد.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در پاک‌سازی کش');
    } finally {
      setClearingCache(false);
    }
  };

  const resetUsage = async () => {
    if (!isOwner) return;
    setResettingUsage(true);
    try {
      const res = await adminFetch('/api/admin/ai/usage/reset', { method: 'POST' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.message || 'پاک‌سازی آمار ناموفق بود.');
      setData(json as GeminiPayload);
      setConfirmResetUsage(false);
      toast.success('آمار مصرف و گزارش‌های ترجمه بازنشانی شد.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در بازنشانی آمار');
    } finally {
      setResettingUsage(false);
    }
  };

  if (loading || !draft || !data) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="animate-spin text-teal-400" size={32} />
      </div>
    );
  }

  const realApiCalls = data.usage.succeeded + data.usage.failed;
  const successRate = realApiCalls > 0 ? Math.round((data.usage.succeeded / realApiCalls) * 100) : null;

  return (
    <div className="space-y-6 font-sans" dir="rtl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-black text-white flex items-center gap-2">
            <Sparkles size={20} className="text-teal-300" />
            مدیریت هوش مصنوعی (Gemini)
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            انتخاب مدل فعال، تنظیم سطح تفکر، مهلت انتظار (Timeout)، مدیریت کش و پایش زنده مصرف ترجمه‌ی هوشمند در ربات تلگرام. تغییرات بلافاصله بدون نیاز به ری‌استارت سرور اعمال می‌شوند.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading || saving}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-white/15 bg-white/5 text-slate-200 hover:bg-white/10 text-xs font-bold"
          >
            <RefreshCw size={14} /> بازخوانی
          </button>
          {subTab === 'settings' && isOwner ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void save()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] font-bold text-sm disabled:opacity-50"
            >
              {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
              ذخیره تنظیمات
            </button>
          ) : null}
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/[0.08]">
        <button
          type="button"
          onClick={() => setSubTab('settings')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold transition-colors whitespace-nowrap ${
            subTab === 'settings' ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)]' : 'text-slate-300 hover:text-white'
          }`}
        >
          <Gauge size={14} /> تنظیمات مدل و مصرف API
        </button>
        <button
          type="button"
          onClick={() => setSubTab('bilingual')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold transition-colors whitespace-nowrap ${
            subTab === 'bilingual' ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)]' : 'text-slate-300 hover:text-white'
          }`}
        >
          <Languages size={14} /> اسکن و دوزبانه‌سازی (فارسی / انگلیسی)
        </button>
      </div>

      {subTab === 'bilingual' ? (
        <AdminBilingualAiPanel adminFetch={adminFetch} isOwner={isOwner} />
      ) : (
      <>
      {/* Read-only server keys status */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {/* Gemini API Key */}
        <div className="rounded-2xl border border-white/10 bg-[var(--kh-bg-elevated)] p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                data.geminiKeyConfigured ?? data.keyConfigured
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
              }`}
            >
              <Server size={18} />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-black text-white flex flex-wrap items-center gap-2">
                سرویس Gemini (<code dir="ltr" className="text-xs font-mono text-teal-300">GEMINI_API_KEY</code>)
                {data.geminiKeyConfigured ?? data.keyConfigured ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                    <CheckCircle2 size={11} /> متصل
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                    <AlertTriangle size={11} /> تنظیم‌نشده
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                مدل‌های گوگل (Gemini Helium و Gemini 4 Hydrogen)
              </p>
            </div>
          </div>
        </div>

        {/* OpenAI API Key */}
        <div className="rounded-2xl border border-white/10 bg-[var(--kh-bg-elevated)] p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                data.openaiKeyConfigured
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
              }`}
            >
              <Sparkles size={18} />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-black text-white flex flex-wrap items-center gap-2">
                سرویس OpenAI (<code dir="ltr" className="text-xs font-mono text-sky-300">OPENAI_API_KEY</code>)
                {data.openaiKeyConfigured ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                    <CheckCircle2 size={11} /> متصل
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                    <AlertTriangle size={11} /> تنظیم‌نشده
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                پروکسی: <code dir="ltr" className="font-mono text-slate-300">{data.openaiBaseUrl || 'https://sub.omniai.cc/v1'}</code> (مدل فعال: <code dir="ltr" className="font-mono text-sky-300">gpt-6.3-astra</code>)
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="rounded-2xl bg-[var(--kh-bg-elevated)] border border-white/10 p-4">
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <Activity size={13} className="text-teal-300" /> کل درخواست‌ها
          </div>
          <div className="text-2xl font-black text-white mt-1.5 tabular-nums">
            {data.usage.totalRequests.toLocaleString('fa-IR')}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">
            مدل فعلی: <span dir="ltr" className="font-mono text-slate-300">{data.config.model}</span>
          </div>
        </div>

        <div className="rounded-2xl bg-[var(--kh-bg-elevated)] border border-white/10 p-4">
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <CheckCircle2 size={13} className="text-emerald-400" /> پاسخ موفق
          </div>
          <div className="text-2xl font-black text-emerald-300 mt-1.5 tabular-nums">
            {data.usage.succeeded.toLocaleString('fa-IR')}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">
            نرخ موفقیت: {successRate !== null ? `${successRate.toLocaleString('fa-IR')}٪` : '—'}
          </div>
        </div>

        <div className="rounded-2xl bg-[var(--kh-bg-elevated)] border border-white/10 p-4">
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <AlertTriangle size={13} className="text-rose-400" /> خطا / تایم‌اوت
          </div>
          <div className="text-2xl font-black text-rose-300 mt-1.5 tabular-nums">
            {data.usage.failed.toLocaleString('fa-IR')}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">
            تایم‌اوت: {data.usage.timeouts.toLocaleString('fa-IR')}
          </div>
        </div>

        <div className="rounded-2xl bg-[var(--kh-bg-elevated)] border border-white/10 p-4">
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <Database size={13} className="text-sky-400" /> برخورد کش
          </div>
          <div className="text-2xl font-black text-sky-300 mt-1.5 tabular-nums">
            {data.usage.cacheHits.toLocaleString('fa-IR')}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">
            ذخیره فعلی در حافظه: {data.cacheEntries.toLocaleString('fa-IR')} مورد
          </div>
        </div>

        <div className="rounded-2xl bg-[var(--kh-bg-elevated)] border border-white/10 p-4 col-span-2 lg:col-span-1">
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <Clock size={13} className="text-amber-300" /> میانگین زمان پاسخ
          </div>
          <div className="text-2xl font-black text-amber-200 mt-1.5 tabular-nums">
            {formatMs(data.usage.avgDurationMs)}
          </div>
          <div className="text-[10px] text-slate-500 mt-1 truncate">
            آخرین اجرا: {formatDateFa(data.usage.lastRequestAt)}
          </div>
        </div>
      </div>

      {/* Model & Performance Configuration */}
      <section className="bg-[var(--kh-bg-elevated)] rounded-2xl border border-white/10 p-4 sm:p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-black text-teal-300 flex items-center gap-2">
            <Gauge size={16} /> پیکربندی مدل، سرعت و مهلت انتظار
          </h3>
          <label className="inline-flex items-center gap-2.5 text-xs font-bold text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              disabled={!isOwner}
              checked={draft.enabled}
              onChange={(e) => setDraft((prev) => (prev ? { ...prev, enabled: e.target.checked } : prev))}
              className="accent-teal-400 w-4 h-4"
            />
            ترجمه‌ی هوشمند در ربات تلگرام فعال باشد
          </label>
        </div>

        {/* Preset Model Cards */}
        <div className="space-y-2.5">
          <div className="text-xs font-bold text-slate-300">انتخاب مدل هوش مصنوعی (مدل‌های Gemini و OpenAI)</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {data.models.map((m) => {
              const selected = !customModelMode && draft.model === m.id;
              const isOpenAi = m.provider === 'openai';
              return (
                <button
                  key={m.id}
                  type="button"
                  disabled={!isOwner}
                  onClick={() => {
                    setCustomModelMode(false);
                    setDraft((prev) =>
                      prev
                        ? {
                            ...prev,
                            model: m.id,
                            thinkingLevel: m.supportedThinkingLevels.includes(prev.thinkingLevel)
                              ? prev.thinkingLevel
                              : m.defaultThinkingLevel,
                          }
                        : prev,
                    );
                  }}
                  className={`text-right rounded-xl border p-3.5 transition-all disabled:opacity-60 ${
                    selected
                      ? isOpenAi
                        ? 'border-sky-400/80 bg-sky-500/10 ring-1 ring-sky-400/50'
                        : 'border-teal-400/70 bg-teal-500/10 ring-1 ring-teal-400/50'
                      : 'border-white/10 bg-black/20 hover:border-white/25'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-black text-white">{m.label}</span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        isOpenAi ? 'bg-sky-500/20 text-sky-200 border border-sky-400/30' : 'bg-white/10 text-teal-200'
                      }`}
                    >
                      {m.badge}
                    </span>
                  </div>
                  <div dir="ltr" className="text-[11px] font-mono text-slate-400 mt-1 text-left">
                    {m.id}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-2 leading-relaxed">{m.description}</p>
                </button>
              );
            })}
          </div>

          <div className="pt-1 flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                disabled={!isOwner}
                checked={customModelMode}
                onChange={(e) => setCustomModelMode(e.target.checked)}
                className="accent-teal-400"
              />
              استفاده از شناسه مدل سفارشی (مثلاً نسخه‌های پیش‌نمایش یا مدل‌های حساب پولی)
            </label>
            {customModelMode ? (
              <input
                dir="ltr"
                disabled={!isOwner}
                value={draft.model}
                onChange={(e) => setDraft((prev) => (prev ? { ...prev, model: e.target.value.trim() } : prev))}
                placeholder="gemini-helium"
                className={`${inputCls} max-w-xs font-mono text-xs`}
              />
            ) : null}
          </div>
        </div>

        {/* Thinking, Timeout & Cache */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
          <div className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
              <Zap size={13} className="text-teal-300" /> سطح تفکر (Thinking Level)
            </span>
            <select
              disabled={!isOwner}
              value={draft.thinkingLevel}
              onChange={(e) =>
                setDraft((prev) =>
                  prev ? { ...prev, thinkingLevel: e.target.value as ThinkingLevel } : prev,
                )
              }
              className={inputCls}
            >
              {(['minimal', 'low', 'medium', 'high'] as ThinkingLevel[]).map((lvl) => {
                const supported = activeModelMeta
                  ? activeModelMeta.supportedThinkingLevels.includes(lvl)
                  : true;
                return (
                  <option key={lvl} value={lvl} disabled={!supported}>
                    {THINKING_LABELS[lvl].title} — {THINKING_LABELS[lvl].hint}
                    {!supported ? ' (پشتیبانی نمی‌شود)' : ''}
                  </option>
                );
              })}
            </select>
            <p className="text-[11px] text-slate-500">
              برای ترجمه سریع عنوان‌ها، مقدار <span dir="ltr" className="font-mono">low</span> یا{' '}
              <span dir="ltr" className="font-mono">minimal</span> توصیه می‌شود.
            </p>
          </div>

          <div className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
              <Clock size={13} className="text-teal-300" /> مهلت انتظار درخواست (ثانیه)
            </span>
            <input
              type="number"
              dir="ltr"
              min={15}
              max={120}
              disabled={!isOwner}
              value={Math.round(draft.timeoutMs / 1000)}
              onChange={(e) => {
                const secs = Math.max(15, Math.min(120, Number(e.target.value) || 60));
                setDraft((prev) => (prev ? { ...prev, timeoutMs: secs * 1000 } : prev));
              }}
              className={`${inputCls} font-mono`}
            />
            <p className="text-[11px] text-slate-500">
              بین ۱۵ تا ۱۲۰ ثانیه. برای سرورهایی با تأخیر بالا، ۶۰ ثانیه مناسب است.
            </p>
          </div>

          <div className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
              <Database size={13} className="text-teal-300" /> مدت نگهداری کش (ساعت)
            </span>
            <div className="flex items-center gap-2">
              <input
                type="number"
                dir="ltr"
                min={1}
                max={72}
                disabled={!isOwner || !draft.cacheEnabled}
                value={draft.cacheTtlHours}
                onChange={(e) =>
                  setDraft((prev) =>
                    prev
                      ? { ...prev, cacheTtlHours: Math.max(1, Math.min(72, Number(e.target.value) || 6)) }
                      : prev,
                  )
                }
                className={`${inputCls} font-mono disabled:opacity-50`}
              />
              {isOwner ? (
                <button
                  type="button"
                  disabled={clearingCache}
                  onClick={() => void clearCache()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-bold text-slate-200 shrink-0 disabled:opacity-50"
                  title="پاک‌سازی کش ترجمه"
                >
                  {clearingCache ? <Loader2 size={13} className="animate-spin" /> : <Eraser size={13} />}
                  پاک‌سازی
                </button>
              ) : null}
            </div>
            <label className="inline-flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer pt-0.5">
              <input
                type="checkbox"
                disabled={!isOwner}
                checked={draft.cacheEnabled}
                onChange={(e) =>
                  setDraft((prev) => (prev ? { ...prev, cacheEnabled: e.target.checked } : prev))
                }
                className="accent-teal-400"
              />
              ذخیره نتایج تکراری در حافظه (کاهش مصرف API)
            </label>
          </div>
        </div>
      </section>

      {/* Live Model Test */}
      <section className="bg-[var(--kh-bg-elevated)] rounded-2xl border border-white/10 p-4 sm:p-5 space-y-4">
        <h3 className="text-sm font-black text-teal-300 flex items-center gap-2">
          <Play size={15} /> تست زنده مدل و بررسی سرعت پاسخ
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-[1fr_220px_auto] gap-3 items-end">
          <label className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300">عنوان انگلیسی یا فینگلیش نمونه</span>
            <input
              dir="ltr"
              disabled={!isOwner}
              value={sampleTitle}
              onChange={(e) => setSampleTitle(e.target.value)}
              placeholder="The Night of Tears"
              className={`${inputCls} font-mono text-xs`}
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300">نام مداح/هنرمند (اختیاری)</span>
            <input
              disabled={!isOwner}
              value={sampleArtist}
              onChange={(e) => setSampleArtist(e.target.value)}
              placeholder="مثلاً محمود کریمی"
              className={inputCls}
            />
          </label>
          {isOwner ? (
            <button
              type="button"
              disabled={testing || !data.keyConfigured}
              onClick={() => void runTest()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-teal-400/40 bg-teal-500/15 text-teal-200 hover:bg-teal-500/25 text-xs font-bold disabled:opacity-50"
            >
              {testing ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
              اجرای تست با تنظیمات فعلی
            </button>
          ) : null}
        </div>
        {testResult ? (
          <div
            className={`rounded-xl border p-3.5 text-xs space-y-1.5 ${
              testResult.ok
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-100'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
              <span>{testResult.ok ? '✅ ترجمه موفق بود' : '❌ تست ناموفق بود'}</span>
              <span dir="ltr" className="font-mono text-[11px] opacity-90">
                {testResult.model} · {testResult.thinkingLevel} · {formatMs(testResult.durationMs)}
              </span>
            </div>
            {testResult.ok && testResult.titleFa ? (
              <div className="text-sm font-black text-white">عنوان پیشنهادی: {testResult.titleFa}</div>
            ) : (
              <div>{testResult.message || 'پاسخ نامعتبر از سرور دریافت شد.'}</div>
            )}
          </div>
        ) : null}
      </section>

      {/* Usage Chart & Per-Model Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-[var(--kh-bg-elevated)] rounded-2xl border border-white/10 p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-black text-white">روند مصرف ۱۴ روز اخیر</h3>
          {data.usage.daily.length === 0 ? (
            <div className="text-xs text-slate-500 py-14 text-center">
              هنوز درخواستی ثبت نشده است.
            </div>
          ) : (
            <div className="h-56 w-full" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.usage.daily} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
                  <XAxis
                    dataKey="date"
                    tick={{ fill: '#94a3b8', fontSize: 10 }}
                    tickFormatter={(v) => String(v).slice(5)}
                  />
                  <YAxis tick={{ fill: '#94a3b8', fontSize: 10 }} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: 12,
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="succeeded" name="موفق" stackId="a" fill="#2dd4bf" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="cacheHits" name="کش" stackId="a" fill="#38bdf8" />
                  <Bar dataKey="failed" name="خطا" stackId="a" fill="#fb7185" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="bg-[var(--kh-bg-elevated)] rounded-2xl border border-white/10 p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-black text-white">آمار مصرف به تفکیک مدل</h3>
          {modelRows.length === 0 ? (
            <div className="text-xs text-slate-500 py-14 text-center">
              هنوز هیچ فراخوانی API برای مدل‌ها ثبت نشده است.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-slate-400 border-b border-white/10">
                    <th className="text-right py-2 font-bold">مدل</th>
                    <th className="text-center py-2 font-bold">درخواست</th>
                    <th className="text-center py-2 font-bold">موفقیت</th>
                    <th className="text-center py-2 font-bold">تایم‌اوت</th>
                    <th className="text-left py-2 font-bold">میانگین</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {modelRows.map((row) => (
                    <tr key={row.model}>
                      <td className="py-2.5 font-mono text-teal-200 text-left" dir="ltr">
                        {row.model}
                      </td>
                      <td className="py-2.5 text-center text-white tabular-nums">
                        {row.requests.toLocaleString('fa-IR')}
                      </td>
                      <td className="py-2.5 text-center text-emerald-300 tabular-nums">
                        {row.successRate.toLocaleString('fa-IR')}٪
                      </td>
                      <td className="py-2.5 text-center text-rose-300 tabular-nums">
                        {row.timeouts.toLocaleString('fa-IR')}
                      </td>
                      <td className="py-2.5 text-left text-slate-300 tabular-nums">
                        {formatMs(row.avgMs)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Recent Logs */}
      <section className="bg-[var(--kh-bg-elevated)] rounded-2xl border border-white/10 p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-black text-white">آخرین درخواست‌های ترجمه هوشمند</h3>
          {isOwner && data.usage.totalRequests > 0 ? (
            confirmResetUsage ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={resettingUsage}
                  onClick={() => void resetUsage()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-500/20 border border-rose-500/40 text-rose-200 text-xs font-bold disabled:opacity-50"
                >
                  {resettingUsage ? <Loader2 size={12} className="animate-spin" /> : null}
                  تأیید بازنشانی
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmResetUsage(false)}
                  className="px-2.5 py-1.5 rounded-lg bg-white/5 text-slate-300 text-xs"
                >
                  انصراف
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmResetUsage(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20 text-xs font-bold"
              >
                <Trash2 size={12} /> بازنشانی آمار
              </button>
            )
          ) : null}
        </div>

        {data.usage.recentLogs.length === 0 ? (
          <div className="text-xs text-slate-500 py-10 text-center">
            هنوز گزارشی ثبت نشده است.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-[var(--kh-bg-elevated)]">
                <tr className="text-slate-400 border-b border-white/10">
                  <th className="text-right py-2 font-bold">زمان</th>
                  <th className="text-right py-2 font-bold">عنوان اصلی</th>
                  <th className="text-right py-2 font-bold">نتیجه / خطا</th>
                  <th className="text-center py-2 font-bold">مدل</th>
                  <th className="text-center py-2 font-bold">وضعیت</th>
                  <th className="text-left py-2 font-bold">زمان پاسخ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {data.usage.recentLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 text-slate-400 whitespace-nowrap">
                      {formatDateFa(log.at)}
                    </td>
                    <td className="py-2.5 text-slate-200 font-mono text-[11px] max-w-[180px] truncate" dir="ltr" title={log.sourceTitle}>
                      {log.sourceTitle}
                    </td>
                    <td className="py-2.5 max-w-[220px] truncate" title={log.resultTitle || log.error || ''}>
                      {log.resultTitle ? (
                        <span className="text-white font-bold">
                          {log.resultTitle}
                          {log.isTest ? <span className="mr-1.5 text-[10px] text-amber-300">(تست)</span> : null}
                        </span>
                      ) : (
                        <span className="text-rose-300">{log.error || '—'}</span>
                      )}
                    </td>
                    <td className="py-2.5 text-center font-mono text-[11px] text-slate-300" dir="ltr">
                      {log.model}
                    </td>
                    <td className="py-2.5 text-center">
                      {log.status === 'ok' ? (
                        <span className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                          موفق
                        </span>
                      ) : log.status === 'cache' ? (
                        <span className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/15 text-sky-300 border border-sky-500/30">
                          کش
                        </span>
                      ) : log.status === 'timeout' ? (
                        <span className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                          تایم‌اوت
                        </span>
                      ) : (
                        <span className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-300 border border-rose-500/30">
                          خطا
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 text-left text-slate-300 tabular-nums whitespace-nowrap">
                      {log.status === 'cache' ? '—' : formatMs(log.durationMs)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data.updatedAt ? (
          <p className="text-[11px] text-slate-500 pt-1">
            آخرین بروزرسانی تنظیمات: {formatDateFa(data.updatedAt)} توسط{' '}
            <span className="text-slate-300 font-bold">{data.updatedBy || 'owner'}</span>
          </p>
        ) : null}
      </section>
      </>
      )}

      {/* Non-Persian Track Title Scanner & Translation Queue */}
      <AdminNonPersianTitlesPanel isOwner={isOwner} />
    </div>
  );
}
