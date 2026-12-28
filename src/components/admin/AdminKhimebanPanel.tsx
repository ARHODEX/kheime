import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Calendar,
  Check,
  CheckCircle2,
  Download,
  HardDrive,
  HeartHandshake,
  Layers,
  Loader2,
  Lock,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
  UserCheck,
  X,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';

type KhimebanRole =
  | 'overview'
  | 'devops'
  | 'content'
  | 'seo'
  | 'growth'
  | 'analytics'
  | 'crm'
  | 'security';

type PanelTab = 'overview' | 'actions' | 'weekly' | 'cache' | 'support' | 'audit';

interface Recommendation {
  id: string;
  role: KhimebanRole;
  severity: 'info' | 'low' | 'medium' | 'high' | 'critical';
  title: string;
  summary: string;
  evidence: string[];
  actionHint: string;
  confidence: number;
  status: 'open' | 'resolved' | 'dismissed';
  updatedAt: number;
  source: 'ai' | 'local_rule';
}

interface ActionDiffLine {
  field: string;
  before: string;
  after: string;
}

interface ActionProposal {
  id: string;
  role: KhimebanRole;
  kind: string;
  sensitivity: 'low' | 'medium' | 'high' | 'critical';
  title: string;
  summary: string;
  canAutoExecute: boolean;
  status: 'pending' | 'approved_executed' | 'manual_owner' | 'rejected' | 'failed';
  diffLines: ActionDiffLine[];
  createdAt: number;
  updatedAt: number;
  executedAt?: number | null;
  executedBy?: string | null;
  executionResult?: string | null;
  telegramNotifiedAt?: number | null;
  rationale?: string;
  expectedImpact?: string;
  riskNote?: string;
  evidence?: string[];
  source?: 'ai' | 'local_rule';
}

interface AnomalyItem {
  id: string;
  category: 'traffic' | 'metadata' | 'security' | 'server';
  severity: 'info' | 'low' | 'medium' | 'high' | 'critical';
  title: string;
  detail: string;
  metric: string;
}

interface ContentCalendarItem {
  id: string;
  title: string;
  window: string;
  theme: string;
  suggestedGenres: string[];
  recommendedAction: string;
}

interface WeeklyReport {
  generatedAt: number;
  periodLabel: string;
  current7dSignups: number;
  previous7dSignups: number;
  signupDeltaPercent: number | null;
  newLast24h: number;
  totalUsers: number;
  totalPlaysTracked: number;
  totalTracks: number;
  uniqueArtists: number;
  lyricsCoveragePercent: number;
  bilingualPendingIssues: number;
  topPlatforms: Array<{ platform: string; count: number }>;
  highlights: string[];
  anomalies: AnomalyItem[];
  contentCalendar: ContentCalendarItem[];
}

interface MediaCachePolicy {
  splitEnabled: boolean;
  imageBrowserMaxAgeSec: number;
  imageEdgeMaxAgeSec: number;
  thumbnailEdgeMaxAgeSec: number;
  swrSec: number;
  streamCacheMode: 'bypass_cdn' | 'private_no_store';
  streamRangeEnabled: boolean;
  sendCdnHeaders: boolean;
}

interface SupportPackageDraft {
  id: string;
  name: string;
  amountToman: number;
  interval: 'once' | 'monthly';
  description: string;
  adFreeBenefit: string;
  enabledInDraft: boolean;
}

interface ArtistSupportStagingDoc {
  updatedAt: number;
  productionEnabled: false;
  stage: 'draft_admin_only';
  adFreePolicyNote: string;
  eligibilityCriteria: string;
  platformFeePercentDraft: number;
  packages: SupportPackageDraft[];
  checklist: Array<{ id: string; label: string; done: boolean }>;
}

interface ChatMessage {
  id: string;
  sender: 'admin' | 'khimeban';
  channel: 'admin_panel' | 'telegram';
  text: string;
  createdAt: number;
  degraded?: boolean;
  citations?: string[];
}

interface StatusPayload {
  keyConfigured: boolean;
  aiEngineStatus?: 'ready' | 'missing_key' | 'circuit_open' | 'disabled';
  aiEngineMessage?: string;
  circuitOpen: boolean;
  circuitRetryInSec: number;
  config: {
    enabled: boolean;
    dailyCallLimit: number;
    timeoutMs: number;
    autoDigestHours: number;
    securityAdvisoryOnly: true;
  };
  usage: {
    dayKey: string;
    callsToday: number;
    totalCalls: number;
    lastError: string | null;
    consecutiveFailures: number;
  };
  lastAuditAt: number | null;
  lastAuditRole: KhimebanRole | null;
  recommendations: Recommendation[];
  actions: ActionProposal[];
  pendingActionsCount: number;
  executedActionsCount: number;
  aiActionsCount?: number;
  weeklyReport: WeeklyReport | null;
  mediaCachePolicy: MediaCachePolicy;
  artistSupportStaging: ArtistSupportStagingDoc;
  chatHistory: ChatMessage[];
  rag: {
    catalog: {
      totalTracks: number;
      uniqueArtists: number;
      lyricsSynced: number;
      lyricsPlain: number;
      lyricsMissing: number;
      lyricsQueuePending: number;
      missingCover: number;
      missingTitleEn: number;
    };
    bilingual: {
      pendingIssues: number;
      fakeEnFlagged: number;
      verifiedOkCount: number;
    };
    users: {
      total: number;
      newLast24h: number;
      newLast7d: number;
      previous7dSignups: number;
      newLast30d: number;
      totalPlaysTracked: number;
      topPlatforms: Array<{ platform: string; count: number }>;
    };
    system: {
      cpuPercent: number | null;
      ramPercent: number | null;
      diskPercent: number | null;
      activeStreams: number;
    };
    security: {
      status: 'clean' | 'watch' | 'alert';
      notes: string[];
      openUserReports: number;
      failedLoginsRecent: number;
    };
  };
  roles: Array<{ id: KhimebanRole; label: string }>;
}

const ROLE_LABELS: Record<KhimebanRole, string> = {
  overview: 'همه‌جانبه',
  devops: 'DevOps و سرور',
  content: 'محتوا و کاتالوگ',
  seo: 'سئو و کشف‌پذیری',
  growth: 'رشد و مارکتینگ',
  analytics: 'تحلیل رفتار کاربر',
  crm: 'CRM و نگهداشت',
  security: 'دژبان امنیتی',
};

const SEV_META: Record<Recommendation['severity'], { label: string; cls: string }> = {
  critical: { label: 'بحرانی', cls: 'text-rose-300 border-rose-500/40 bg-rose-500/15' },
  high: { label: 'بالا', cls: 'text-amber-300 border-amber-500/35 bg-amber-500/10' },
  medium: { label: 'متوسط', cls: 'text-sky-300 border-sky-500/30 bg-sky-500/10' },
  low: { label: 'کم', cls: 'text-teal-300 border-teal-500/30 bg-teal-500/10' },
  info: { label: 'اطلاع', cls: 'text-slate-300 border-white/15 bg-white/5' },
};

const ACTION_STATUS_META: Record<ActionProposal['status'], { label: string; cls: string }> = {
  pending: { label: 'منتظر تأیید', cls: 'text-amber-200 border-amber-400/35 bg-amber-500/10' },
  approved_executed: { label: 'اعمال‌شده توسط خیمه‌بان', cls: 'text-emerald-200 border-emerald-400/35 bg-emerald-500/15' },
  manual_owner: { label: 'ارجاع به اقدام دستی', cls: 'text-sky-200 border-sky-400/35 bg-sky-500/10' },
  rejected: { label: 'ردشده', cls: 'text-slate-300 border-white/15 bg-white/5' },
  failed: { label: 'خطا در اجرا', cls: 'text-rose-200 border-rose-400/35 bg-rose-500/15' },
};

function fmtFa(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  return Number(n).toLocaleString('fa-IR');
}

function triggerMarkdownDownload(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function AdminKhimebanPanel({
  adminFetch,
  isOwner,
}: {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  isOwner: boolean;
}) {
  const [tab, setTab] = useState<PanelTab>('overview');
  const [data, setData] = useState<StatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [role, setRole] = useState<KhimebanRole>('overview');
  const [auditing, setAuditing] = useState(false);
  const [auditSummary, setAuditSummary] = useState('');
  const [recFilter, setRecFilter] = useState<'open' | 'all'>('open');
  const [chatInput, setChatInput] = useState('');
  const [sending, setSending] = useState(false);
  const [savingCfg, setSavingCfg] = useState(false);
  const [generatingActions, setGeneratingActions] = useState(false);
  const [fullReviewing, setFullReviewing] = useState(false);
  const [actionsFilter, setActionsFilter] = useState<'all' | 'pending' | 'decided'>('all');
  const [aiActionsBanner, setAiActionsBanner] = useState<{ text: string; aiUsed: boolean } | null>(null);
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [refreshingWeekly, setRefreshingWeekly] = useState(false);

  const [cacheDraft, setCacheDraft] = useState<MediaCachePolicy | null>(null);
  const [savingCache, setSavingCache] = useState(false);

  const [supportDraft, setSupportDraft] = useState<ArtistSupportStagingDoc | null>(null);
  const [savingSupport, setSavingSupport] = useState(false);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/khimeban/status');
      const json = (await res.json()) as StatusPayload;
      if (!res.ok) throw new Error('load_failed');
      setData(json);
      if (json.mediaCachePolicy) setCacheDraft(json.mediaCachePolicy);
      if (json.artistSupportStaging) setSupportDraft(json.artistSupportStaging);
    } catch {
      toast.error('دریافت وضعیت خیمه‌بان ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }, [adminFetch]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleDownloadFullReport = async () => {
    try {
      const res = await adminFetch('/api/admin/khimeban/report.md');
      if (!res.ok) throw new Error('download_failed');
      const md = await res.text();
      const stamp = new Date().toISOString().slice(0, 10);
      triggerMarkdownDownload(`khimeban-overview-${stamp}.md`, md);
      toast.success('گزارش جامع Markdown دانلود شد.');
    } catch {
      toast.error('دانلود گزارش جامع ناموفق بود.');
    }
  };

  const handleDownloadActionReport = async (actionId: string) => {
    try {
      const res = await adminFetch(`/api/admin/khimeban/actions/${encodeURIComponent(actionId)}/report.md`);
      if (!res.ok) throw new Error('download_failed');
      const md = await res.text();
      triggerMarkdownDownload(`khimeban-action-${actionId}.md`, md);
      toast.success('گزارش تغییر Markdown دانلود شد.');
    } catch {
      toast.error('دانلود گزارش اقدام ناموفق بود.');
    }
  };

  const handleGenerateActions = async () => {
    setGeneratingActions(true);
    try {
      const res = await adminFetch('/api/admin/khimeban/actions/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'overview' }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || 'gen_failed');
      setAiActionsBanner({
        text: json?.message || 'پیشنهادهای اجرایی با بررسی قبل و بعد به‌روز شدند.',
        aiUsed: Boolean(json?.aiUsed),
      });
      if (json?.aiUsed) {
        toast.success('تحلیل هوشمند و پیشنهادهای قابل‌توضیح توسط Gemini AI به‌روز شدند.');
      } else if (json?.degraded) {
        toast.message(json?.message || 'بررسی قاعده‌محور داخلی انجام شد.');
      } else {
        toast.success('پیشنهادهای اجرایی با مقایسه قبل و بعد به‌روز شدند.');
      }
      await loadStatus();
    } catch {
      toast.error('به‌روزرسانی پیشنهادهای اجرایی ناموفق بود.');
    } finally {
      setGeneratingActions(false);
    }
  };

  const handleFullAiReview = async () => {
    setFullReviewing(true);
    try {
      const res = await adminFetch('/api/admin/khimeban/full-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'overview' }),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.message || 'full_review_failed');
      if (json.status) {
        setData(json.status);
        if (json.status.mediaCachePolicy) setCacheDraft(json.status.mediaCachePolicy);
        if (json.status.artistSupportStaging) setSupportDraft(json.status.artistSupportStaging);
      }
      if (json.audit?.summary) setAuditSummary(json.audit.summary);
      setAiActionsBanner({
        text: json.audit?.summary || 'بررسی کامل هوشمند روی همه بخش‌ها انجام شد.',
        aiUsed: !json.audit?.degraded,
      });
      if (json.audit?.degraded) {
        toast.message(json.audit?.message || 'بررسی کامل بر اساس داده‌های داخلی انجام شد.');
      } else {
        toast.success('بررسی کامل هوشمند روی نمای کلی، اقدام‌ها، ممیزی و گزارش هفتگی انجام شد.');
      }
    } catch {
      toast.error('اجرای بررسی کامل هوشمند ناموفق بود.');
    } finally {
      setFullReviewing(false);
    }
  };

  const handleDecideAction = async (id: string, decision: 'approve' | 'manual' | 'reject') => {
    if (!isOwner) {
      toast.error('تصمیم نهایی اقدامات خودکار در اختیار مالک سیستم است.');
      return;
    }
    setDecidingId(id);
    try {
      const res = await adminFetch(`/api/admin/khimeban/actions/${encodeURIComponent(id)}/decide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast.error(json?.message || 'ثبت تصمیم ناموفق بود.');
      } else {
        toast.success(json?.message || 'تصمیم ثبت شد.');
      }
      await loadStatus();
    } catch {
      toast.error('خطا در اجرای تصمیم.');
    } finally {
      setDecidingId(null);
    }
  };

  const handleRefreshWeekly = async () => {
    setRefreshingWeekly(true);
    try {
      const res = await adminFetch('/api/admin/khimeban/weekly-report', { method: 'POST' });
      if (!res.ok) throw new Error('weekly_failed');
      toast.success('گزارش هفتگی و تقویم محتوایی به‌روزرسانی شد.');
      await loadStatus();
    } catch {
      toast.error('بروزرسانی گزارش هفتگی ناموفق بود.');
    } finally {
      setRefreshingWeekly(false);
    }
  };

  const handleSaveCachePolicy = async () => {
    if (!cacheDraft || !isOwner) return;
    setSavingCache(true);
    try {
      const res = await adminFetch('/api/admin/khimeban/cache-policy', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cacheDraft),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || 'cache_failed');
      setCacheDraft(json.policy);
      toast.success('سیاست تفکیک کش تصویر و استریم صوت ذخیره و اعمال شد.');
      await loadStatus();
    } catch {
      toast.error('ذخیره سیاست کش ناموفق بود.');
    } finally {
      setSavingCache(false);
    }
  };

  const handleSaveSupportStaging = async () => {
    if (!supportDraft || !isOwner) return;
    setSavingSupport(true);
    try {
      const res = await adminFetch('/api/admin/khimeban/artist-support-staging', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...supportDraft, productionEnabled: false, stage: 'draft_admin_only' }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || 'support_failed');
      setSupportDraft(json.staging);
      toast.success('پیش‌نویس حمایت از مداحان (غیرپروداکشن) ذخیره شد.');
      await loadStatus();
    } catch {
      toast.error('ذخیره پیش‌نویس حمایت ناموفق بود.');
    } finally {
      setSavingSupport(false);
    }
  };

  const handleRunAudit = async (forceFresh = false) => {
    setAuditing(true);
    try {
      const res = await adminFetch('/api/admin/khimeban/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role, forceFresh }),
      });
      const json = await res.json();
      if (json.summary) setAuditSummary(json.summary);
      if (json.degraded) {
        toast.message(json.message || 'گزارش محلی خیمه‌بان بدون مصرف توکن تولید شد.');
      } else {
        toast.success(`ممیزی «${ROLE_LABELS[role]}» انجام شد.`);
      }
      await loadStatus();
    } catch {
      toast.error('خطا در اجرای ممیزی خیمه‌بان.');
    } finally {
      setAuditing(false);
    }
  };

  const handleChatSend = async (customText?: string) => {
    const q = (customText ?? chatInput).trim();
    if (!q || sending) return;
    setSending(true);
    if (!customText) setChatInput('');
    try {
      const res = await adminFetch('/api/admin/khimeban/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q, role }),
      });
      const json = await res.json();
      if (json.degraded) toast.message('پاسخ بر اساس داده‌های لحظه‌ای داخلی (حالت کم‌مصرف/ایزوله)');
      await loadStatus();
    } catch {
      toast.error('خطا در ارسال پیام به خیمه‌بان.');
    } finally {
      setSending(false);
    }
  };

  const handleRecStatus = async (id: string, status: 'open' | 'resolved' | 'dismissed') => {
    try {
      const res = await adminFetch(`/api/admin/khimeban/recommendations/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error('patch_failed');
      toast.success(status === 'resolved' ? 'به‌عنوان انجام‌شده ثبت شد.' : 'پیشنهاد رد شد.');
      await loadStatus();
    } catch {
      toast.error('خطا در به‌روزرسانی پیشنهاد.');
    }
  };

  const handleToggleEnabled = async (nextEnabled: boolean) => {
    if (!isOwner) return;
    setSavingCfg(true);
    try {
      const res = await adminFetch('/api/admin/khimeban/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      if (!res.ok) throw new Error('cfg_failed');
      toast.success(nextEnabled ? 'خیمه‌بان فعال شد.' : 'خیمه‌بان موقتاً غیرفعال شد.');
      await loadStatus();
    } catch {
      toast.error('خطا در ذخیره تنظیمات.');
    } finally {
      setSavingCfg(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-400">
        <Loader2 className="animate-spin text-teal-400" size={26} />
        <p className="text-xs">در حال اتصال به هسته خیمه‌بان...</p>
      </div>
    );
  }

  const rag = data?.rag;
  const weekly = data?.weeklyReport;
  const actions = data?.actions || [];
  const pendingActions = actions.filter((a) => a.status === 'pending');
  const recs = (data?.recommendations || []).filter((r) => recFilter === 'all' || r.status === 'open');
  const openRecCount = (data?.recommendations || []).filter((r) => r.status === 'open').length;

  const tabs: Array<{ id: PanelTab; label: string; badge?: number; icon: React.ReactNode }> = [
    { id: 'overview', label: 'نمای کلی', icon: <Layers size={14} /> },
    { id: 'actions', label: 'اقدام‌ها و تأیید', badge: pendingActions.length || undefined, icon: <Zap size={14} /> },
    { id: 'weekly', label: 'گزارش هفتگی و تقویم', icon: <Calendar size={14} /> },
    { id: 'cache', label: 'کش تصویر و استریم', icon: <HardDrive size={14} /> },
    { id: 'support', label: 'حمایت از مداحان (پیش‌نویس)', icon: <HeartHandshake size={14} /> },
    { id: 'audit', label: 'ممیزی و چت', badge: openRecCount || undefined, icon: <Sparkles size={14} /> },
  ];

  return (
    <div className="space-y-5" dir="rtl">
      {/* Header */}
      <div className="rounded-2xl bg-[var(--adm-bg-surface)] border border-white/[0.08] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5 max-w-3xl">
          <h3 className="text-base sm:text-lg font-black text-white flex items-center gap-2">
            <Bot size={20} className="text-teal-400" />
            خیمه‌بان — مرکز هوشمند عملیات، خودبهبودی با تأیید، رشد و کش رسانه
          </h3>
          <p className="text-xs text-slate-400 leading-relaxed">
            خیمه‌بان ابتدا مقایسه دقیق قبل و بعد را نشان می‌دهد؛ پس از تأیید شما تغییر را اعمال کرده و گزارش قابل‌دانلود Markdown می‌سازد.
            موارد حساسیت بالا مستقیماً در ربات تلگرام نیز برای تأیید ارسال می‌شوند و بخش امنیتی «دژبان» فقط-خواندنی است.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={fullReviewing}
            onClick={() => void handleFullAiReview()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-xs font-black disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            {fullReviewing ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
            <span>{fullReviewing ? 'در حال بررسی هوشمند...' : 'بررسی کامل هوشمند'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleDownloadFullReport()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/10 bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 text-xs font-bold cursor-pointer whitespace-nowrap"
          >
            <Download size={13} />
            <span>گزارش جامع (.md)</span>
          </button>
          {isOwner && data ? (
            <button
              type="button"
              disabled={savingCfg}
              onClick={() => void handleToggleEnabled(!data.config.enabled)}
              className={`px-3 py-2 rounded-lg border text-xs font-bold cursor-pointer whitespace-nowrap ${
                data.config.enabled
                  ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-200'
                  : 'border-white/15 bg-white/5 text-slate-300'
              }`}
            >
              {data.config.enabled ? 'فعال' : 'غیرفعال'}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void loadStatus()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/10 bg-white/[0.05] hover:bg-white/[0.1] text-xs font-bold text-slate-200 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            <span>بروزرسانی</span>
          </button>
        </div>
      </div>

      {data?.aiEngineMessage ? (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
            data.aiEngineStatus === 'ready'
              ? 'border-teal-500/25 bg-teal-500/[0.06] text-teal-100'
              : 'border-amber-500/30 bg-amber-500/[0.08] text-amber-100'
          }`}
        >
          <span>{data.aiEngineMessage}</span>
          <span className="text-[11px] opacity-80 tabular-nums">
            سهمیه امروز: {fmtFa(data.usage.callsToday)}/{fmtFa(data.config.dailyCallLimit)}
            {' · '}
            پیشنهادهای AI: {fmtFa(data.aiActionsCount || 0)}
          </span>
        </div>
      ) : null}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-white/[0.08] pb-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              tab === t.id
                ? 'bg-white/15 text-white border border-white/15'
                : 'text-slate-400 hover:text-white hover:bg-white/[0.05] border border-transparent'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
            {t.badge ? (
              <span className="px-1.5 py-0.2 rounded-md bg-amber-500/20 text-amber-200 text-[10px] font-black tabular-nums">
                {fmtFa(t.badge)}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {/* ─── TAB: OVERVIEW ─────────────────────────────────────────────────── */}
      {tab === 'overview' && rag ? (
        <div className="space-y-5">
          {/* KPIs */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            {[
              { label: 'کل نواها', value: fmtFa(rag.catalog.totalTracks), sub: `${fmtFa(rag.catalog.uniqueArtists)} مداح` },
              {
                label: 'ثبت‌نام ۷ روز / قبل',
                value: `${fmtFa(rag.users.newLast7d)} / ${fmtFa(rag.users.previous7dSignups)}`,
                sub:
                  weekly?.signupDeltaPercent == null
                    ? `۲۴h اخیر: ${fmtFa(rag.users.newLast24h)}`
                    : `رشد: ${weekly.signupDeltaPercent > 0 ? '+' : ''}${weekly.signupDeltaPercent}%`,
              },
              { label: 'CPU / RAM / Disk', value: `${rag.system.cpuPercent ?? '—'}% · ${rag.system.ramPercent ?? '—'}%`, sub: `دیسک: ${rag.system.diskPercent ?? '—'}%` },
              { label: 'اقدام منتظر تأیید', value: fmtFa(pendingActions.length), sub: `اعمال‌شده: ${fmtFa(data?.executedActionsCount)}` },
              {
                label: 'کش تصویر / استریم',
                value: data?.mediaCachePolicy?.splitEnabled ? 'تفکیک‌شده' : 'مشترک',
                sub: `Edge: ${Math.round((data?.mediaCachePolicy?.imageEdgeMaxAgeSec || 86400) / 3600)}h`,
              },
              {
                label: 'حمایت از مداحان',
                value: 'پیش‌نویس',
                sub: 'غیرفعال در پروداکشن',
              },
            ].map((k) => (
              <div key={k.label} className="rounded-xl border border-white/[0.08] bg-[var(--adm-bg-surface)] px-4 py-3">
                <div className="text-[11px] text-slate-400">{k.label}</div>
                <div className="mt-1 text-lg font-black text-white tabular-nums">{k.value}</div>
                <div className="mt-0.5 text-[10px] text-slate-500 tabular-nums">{k.sub}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            {/* Pending Actions Snapshot */}
            <section className="xl:col-span-7 rounded-2xl border border-white/[0.08] bg-[var(--adm-bg-surface)] p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-black text-white flex items-center gap-2">
                  <Zap size={16} className="text-amber-300" />
                  اقدام‌های آماده اجرا توسط خیمه‌بان ({fmtFa(pendingActions.length)})
                </h4>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={generatingActions}
                    onClick={() => void handleGenerateActions()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/10 bg-white/[0.05] hover:bg-white/[0.1] text-[11px] font-bold text-slate-200 cursor-pointer"
                  >
                    {generatingActions ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                    بررسی خودکار
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('actions')}
                    className="text-[11px] font-bold text-teal-300 hover:text-teal-200 cursor-pointer"
                  >
                    مشاهده همه و Diff ←
                  </button>
                </div>
              </div>

              {pendingActions.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/10 bg-black/20 p-5 text-center space-y-3">
                  <p className="text-xs text-slate-400">
                    هنوز پیشنهادی در صف اقدام نیست. یک بار روی بررسی کامل هوشمند بزنید تا هوش مصنوعی سئو، کش رسانه، لیریکس، رشد و وضعیت سرور را بررسی و با دلیل توضیح‌پذیر پیشنهاد دهد.
                  </p>
                  <button
                    type="button"
                    disabled={fullReviewing}
                    onClick={() => void handleFullAiReview()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-xs font-black disabled:opacity-50 cursor-pointer"
                  >
                    {fullReviewing ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                    <span>شروع بررسی هوشمند اکنون</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {pendingActions.slice(0, 4).map((act) => (
                    <div key={act.id} className="rounded-xl border border-white/[0.08] bg-black/25 p-3.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-white">{act.title}</span>
                        <span className="text-[11px] text-slate-400">
                          {act.source === 'ai' ? 'تحلیل AI' : 'قاعده داخلی'}
                          {' · '}
                          حساسیت {SEV_META[act.sensitivity].label}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-300 leading-relaxed">{act.summary}</p>
                      {act.rationale ? (
                        <p className="text-[11px] text-teal-200/90 leading-relaxed">
                          <span className="font-bold text-teal-300">دلیل پیشنهاد: </span>
                          {act.rationale}
                        </p>
                      ) : null}
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        {act.canAutoExecute ? (
                          <button
                            type="button"
                            disabled={!isOwner || decidingId === act.id}
                            onClick={() => void handleDecideAction(act.id, 'approve')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-[11px] font-black disabled:opacity-40 cursor-pointer"
                          >
                            <Check size={12} /> تأیید و اجرا
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => setTab('actions')}
                          className="text-[11px] font-bold text-slate-300 hover:text-white cursor-pointer"
                        >
                          مشاهده دلیل و مقایسه قبل/بعد
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Anomalies & Status Snapshot */}
            <section className="xl:col-span-5 rounded-2xl border border-white/[0.08] bg-[var(--adm-bg-surface)] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-black text-white flex items-center gap-2">
                  <AlertTriangle size={16} className="text-amber-300" />
                  ناهنجاری‌ها و وضعیت زیرساخت
                </h4>
                <button
                  type="button"
                  onClick={() => setTab('weekly')}
                  className="text-[11px] font-bold text-teal-300 hover:text-teal-200 cursor-pointer"
                >
                  گزارش هفتگی ←
                </button>
              </div>

              {(weekly?.anomalies || []).length === 0 ? (
                <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.07] px-3.5 py-2.5 text-xs text-emerald-200">
                  ناهنجاری بحرانی در ترافیک، متادیتا یا سرور مشاهده نشد.
                </div>
              ) : (
                <div className="space-y-2">
                  {(weekly?.anomalies || []).slice(0, 4).map((an) => (
                    <div key={an.id} className="rounded-xl border border-white/[0.07] bg-black/20 px-3 py-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-white">{an.title}</span>
                        <span className="text-[10px] font-mono text-slate-400">{an.metric}</span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">{an.detail}</p>
                    </div>
                  ))}
                </div>
              )}

              <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-3.5 py-2.5 text-[11px] text-amber-100 flex items-start gap-2">
                <Lock size={14} className="shrink-0 mt-0.5 text-amber-300" />
                <span>
                  بخش <b>حمایت مالی از مداحان (بدون تبلیغات مزاحم)</b> فقط به‌صورت زیرساخت پیش‌نویس در پنل ادمین آماده شده و در نسخه کاربری پروداکشن غیرفعال است.
                </span>
              </div>
            </section>
          </div>
        </div>
      ) : null}

      {/* ─── TAB: AUTONOMOUS ACTIONS (Explainable AI + Before / After + .md) ─ */}
      {tab === 'actions' ? (() => {
        const filteredActions = actions.filter((a) => {
          if (actionsFilter === 'pending') return a.status === 'pending';
          if (actionsFilter === 'decided') return a.status !== 'pending';
          return true;
        });
        return (
        <div className="space-y-4">
          <div className="rounded-2xl border border-white/[0.08] bg-[var(--adm-bg-surface)] p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-black text-white">پیشنهادهای اجرایی و توضیح‌پذیر خیمه‌بان</h4>
              <p className="text-xs text-slate-400 mt-0.5">
                برای هر پیشنهاد، دلیل انتخاب، تأثیر مورد انتظار، شواهد واقعی، ریسک بازگشت و مقایسه دقیق قبل و بعد نمایش داده می‌شود. پس از تصمیم، گزارش Markdown قابل دانلود است.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 rounded-xl bg-black/30 border border-white/[0.07]">
                {([
                  { id: 'all', label: `همه (${fmtFa(actions.length)})` },
                  { id: 'pending', label: `منتظر تأیید (${fmtFa(pendingActions.length)})` },
                  { id: 'decided', label: `تعیین‌تکلیف‌شده (${fmtFa(actions.length - pendingActions.length)})` },
                ] as const).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setActionsFilter(f.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                      actionsFilter === f.id ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={generatingActions}
                onClick={() => void handleGenerateActions()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-xs font-black disabled:opacity-50 cursor-pointer"
              >
                {generatingActions ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                <span>تحلیل هوشمند و تولید پیشنهاد</span>
              </button>
            </div>
          </div>

          {aiActionsBanner ? (
            <div className={`rounded-xl border px-4 py-3 text-xs leading-relaxed ${aiActionsBanner.aiUsed ? 'border-teal-500/30 bg-teal-500/[0.07] text-teal-100' : 'border-amber-500/30 bg-amber-500/[0.08] text-amber-100'}`}>
              <span className="font-black ml-1.5">
                {aiActionsBanner.aiUsed ? 'جمع‌بندی هوش مصنوعی:' : 'وضعیت تحلیل:'}
              </span>
              {aiActionsBanner.text}
            </div>
          ) : null}

          {filteredActions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/10 bg-[var(--adm-bg-surface)] py-14 px-6 text-center space-y-3">
              <p className="text-xs text-slate-400">
                {actions.length === 0
                  ? 'هنوز پیشنهادی در این بخش ثبت نشده است. روی «تحلیل هوشمند و تولید پیشنهاد» بزنید تا هوش مصنوعی کل وضعیت خیمه را بررسی کند و با دلیل توضیح‌پذیر پیشنهاد بیاورد.'
                  : 'موردی با فیلتر انتخاب‌شده وجود ندارد.'}
              </p>
              {actions.length === 0 ? (
                <button
                  type="button"
                  disabled={generatingActions}
                  onClick={() => void handleGenerateActions()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-xs font-black disabled:opacity-50 cursor-pointer"
                >
                  {generatingActions ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                  <span>شروع تحلیل هوشمند</span>
                </button>
              ) : null}
            </div>
          ) : (
            <div className="space-y-4">
              {filteredActions.map((act) => {
                const stMeta = ACTION_STATUS_META[act.status];
                return (
                  <div key={act.id} className="rounded-2xl border border-white/[0.08] bg-[var(--adm-bg-surface)] p-5 space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400">
                        <span className="font-bold text-slate-200">{ROLE_LABELS[act.role]}</span>
                        <span aria-hidden="true">·</span>
                        <span>{act.source === 'ai' ? 'تحلیل هوش مصنوعی' : 'قاعده داخلی'}</span>
                        <span aria-hidden="true">·</span>
                        <span>حساسیت {SEV_META[act.sensitivity].label}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-bold text-slate-200">{stMeta.label}</span>
                        {act.telegramNotifiedAt ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-sky-300">ارسال‌شده به تلگرام</span>
                          </>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDownloadActionReport(act.id)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-white/10 bg-white/[0.05] hover:bg-white/[0.1] text-[11px] font-bold text-slate-200 cursor-pointer"
                      >
                        <Download size={12} /> دانلود گزارش (.md)
                      </button>
                    </div>

                    <div>
                      <h5 className="text-sm font-black text-white">{act.title}</h5>
                      <p className="text-xs text-slate-300 mt-1 leading-relaxed">{act.summary}</p>
                    </div>

                    {/* Explainable AI Breakdown */}
                    {(act.rationale || act.expectedImpact || act.riskNote || (act.evidence && act.evidence.length > 0)) ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 rounded-xl border border-white/[0.06] bg-black/20 p-3.5 text-xs">
                        {act.rationale ? (
                          <div className="space-y-1">
                            <div className="text-[11px] font-bold text-teal-300">چرا این تغییر پیشنهاد می‌شود؟</div>
                            <p className="text-slate-300 leading-relaxed">{act.rationale}</p>
                          </div>
                        ) : null}
                        {act.expectedImpact ? (
                          <div className="space-y-1">
                            <div className="text-[11px] font-bold text-emerald-300">تأثیر مورد انتظار</div>
                            <p className="text-slate-300 leading-relaxed">{act.expectedImpact}</p>
                          </div>
                        ) : null}
                        {act.evidence && act.evidence.length > 0 ? (
                          <div className="space-y-1">
                            <div className="text-[11px] font-bold text-sky-300">شواهد و داده‌های واقعی</div>
                            <ul className="list-disc pr-4 text-[11px] text-slate-300 space-y-0.5">
                              {act.evidence.map((ev, i) => (
                                <li key={i}>{ev}</li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                        {act.riskNote ? (
                          <div className="space-y-1">
                            <div className="text-[11px] font-bold text-amber-300">ریسک و قابلیت بازگشت</div>
                            <p className="text-[11px] text-slate-300 leading-relaxed">{act.riskNote}</p>
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {/* Before / After Diff Table */}
                    <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-black/25">
                      <table className="w-full text-right text-xs">
                        <thead className="border-b border-white/[0.08] text-slate-400">
                          <tr>
                            <th className="px-3 py-2 font-bold">بخش</th>
                            <th className="px-3 py-2 font-bold text-rose-300">قبل (Before)</th>
                            <th className="px-3 py-2 font-bold text-emerald-300">بعد (After)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.05]">
                          {act.diffLines.map((line, idx) => (
                            <tr key={idx}>
                              <td className="px-3 py-2 text-slate-200 font-bold whitespace-nowrap">{line.field}</td>
                              <td className="px-3 py-2 text-rose-200/90 font-mono text-[11px]">{line.before}</td>
                              <td className="px-3 py-2 text-emerald-200/95 font-mono text-[11px]">{line.after}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {act.executionResult ? (
                      <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-3.5 py-2 text-xs text-slate-200">
                        {act.executionResult}
                      </div>
                    ) : null}

                    {act.status === 'pending' ? (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {act.canAutoExecute ? (
                          <button
                            type="button"
                            disabled={!isOwner || decidingId === act.id}
                            onClick={() => void handleDecideAction(act.id, 'approve')}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-xs font-black disabled:opacity-45 cursor-pointer"
                          >
                            {decidingId === act.id ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                            <span>تأیید و اعمال توسط خیمه‌بان</span>
                          </button>
                        ) : (
                          <span className="text-[11px] text-amber-200 px-2">
                            پیشنهاد مشورتی (تغییر فقط با اقدام دستی شما انجام می‌شود)
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={!isOwner || decidingId === act.id}
                          onClick={() => void handleDecideAction(act.id, 'manual')}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-sky-400/30 bg-sky-500/10 hover:bg-sky-500/20 text-sky-100 text-xs font-bold disabled:opacity-45 cursor-pointer"
                        >
                          <UserCheck size={13} /> خودم انجام می‌دم
                        </button>
                        <button
                          type="button"
                          disabled={!isOwner || decidingId === act.id}
                          onClick={() => void handleDecideAction(act.id, 'reject')}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/10 bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 text-xs font-bold disabled:opacity-45 cursor-pointer"
                        >
                          <X size={13} /> رد
                        </button>
                        {!isOwner ? (
                          <span className="text-[11px] text-slate-500">تأیید اجرا فقط برای مالک فعال است.</span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
        );
      })() : null}

      {/* ─── TAB: WEEKLY REPORT & CONTENT CALENDAR ─────────────────────────── */}
      {tab === 'weekly' && weekly ? (
        <div className="space-y-5">
          <div className="rounded-2xl border border-white/[0.08] bg-[var(--adm-bg-surface)] p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-black text-white">گزارش هفتگی رشد و تقویم محتوایی مذهبی</h4>
              <p className="text-xs text-slate-400 mt-0.5">{weekly.periodLabel}</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={refreshingWeekly}
                onClick={() => void handleRefreshWeekly()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/10 bg-white/[0.05] hover:bg-white/[0.1] text-xs font-bold text-slate-200 cursor-pointer"
              >
                <RefreshCw size={13} className={refreshingWeekly ? 'animate-spin' : ''} /> بروزرسانی گزارش
              </button>
              <button
                type="button"
                onClick={() => void handleDownloadFullReport()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-xs font-black cursor-pointer"
              >
                <Download size={13} /> خروجی Markdown
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-white/[0.08] bg-[var(--adm-bg-surface)] p-4">
              <div className="text-[11px] text-slate-400">ثبت‌نام ۷ روز اخیر</div>
              <div className="mt-1 text-2xl font-black text-white tabular-nums">{fmtFa(weekly.current7dSignups)}</div>
              <div className="mt-1 text-[11px] text-slate-400 flex items-center gap-1">
                {weekly.signupDeltaPercent != null && weekly.signupDeltaPercent >= 0 ? (
                  <TrendingUp size={13} className="text-emerald-400" />
                ) : (
                  <TrendingDown size={13} className="text-amber-400" />
                )}
                {weekly.signupDeltaPercent == null
                  ? 'داده هفته قبل کافی نیست'
                  : `${weekly.signupDeltaPercent > 0 ? '+' : ''}${weekly.signupDeltaPercent}% نسبت به هفته قبل (${fmtFa(weekly.previous7dSignups)})`}
              </div>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-[var(--adm-bg-surface)] p-4">
              <div className="text-[11px] text-slate-400">کل پخش ثبت‌شده</div>
              <div className="mt-1 text-2xl font-black text-white tabular-nums">{fmtFa(weekly.totalPlaysTracked)}</div>
              <div className="mt-1 text-[11px] text-slate-400">کل کاربران: {fmtFa(weekly.totalUsers)}</div>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-[var(--adm-bg-surface)] p-4">
              <div className="text-[11px] text-slate-400">پوشش متن نواها</div>
              <div className="mt-1 text-2xl font-black text-white tabular-nums">{fmtFa(weekly.lyricsCoveragePercent)}%</div>
              <div className="mt-1 text-[11px] text-slate-400">موارد باز دوزبانه: {fmtFa(weekly.bilingualPendingIssues)}</div>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-[var(--adm-bg-surface)] p-4">
              <div className="text-[11px] text-slate-400">منابع برتر ثبت‌نام</div>
              <div className="mt-1 space-y-1 text-xs text-slate-200">
                {(weekly.topPlatforms || []).slice(0, 3).map((p) => (
                  <div key={p.platform} className="flex justify-between">
                    <span className="truncate">{p.platform}</span>
                    <span className="font-bold tabular-nums">{fmtFa(p.count)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            {/* Content Calendar */}
            <section className="rounded-2xl border border-white/[0.08] bg-[var(--adm-bg-surface)] p-5 space-y-3">
              <h4 className="text-sm font-black text-white flex items-center gap-2">
                <Calendar size={16} className="text-teal-400" />
                تقویم محتوایی مناسب مناسبت‌های مذهبی
              </h4>
              <div className="space-y-2.5">
                {weekly.contentCalendar.map((item) => (
                  <div key={item.id} className="rounded-xl border border-white/[0.07] bg-black/25 p-3.5 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-black text-white">{item.title}</span>
                      <span className="text-[10px] font-bold text-teal-300">{item.window}</span>
                    </div>
                    <p className="text-[11px] text-slate-300">{item.theme}</p>
                    <p className="text-[11px] text-slate-400">{item.recommendedAction}</p>
                  </div>
                ))}
              </div>
            </section>

            {/* Anomalies */}
            <section className="rounded-2xl border border-white/[0.08] bg-[var(--adm-bg-surface)] p-5 space-y-3">
              <h4 className="text-sm font-black text-white flex items-center gap-2">
                <AlertTriangle size={16} className="text-amber-300" />
                ناهنجاری‌های تشخیص‌داده‌شده
              </h4>
              {weekly.anomalies.length === 0 ? (
                <p className="text-xs text-emerald-200">هیچ ناهنجاری فعالی در ترافیک، سرور یا متادیتا شناسایی نشد.</p>
              ) : (
                <div className="space-y-2.5">
                  {weekly.anomalies.map((an) => (
                    <div key={an.id} className="rounded-xl border border-white/[0.07] bg-black/25 p-3.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${SEV_META[an.severity].cls}`}>
                          {SEV_META[an.severity].label}
                        </span>
                        <span className="text-[10px] font-mono text-slate-400">{an.metric}</span>
                      </div>
                      <h5 className="text-xs font-bold text-white">{an.title}</h5>
                      <p className="text-[11px] text-slate-400">{an.detail}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      ) : null}

      {/* ─── TAB: MEDIA CACHE SPLIT (Images vs Audio Stream) ───────────────── */}
      {tab === 'cache' && cacheDraft ? (
        <section className="rounded-2xl border border-white/[0.08] bg-[var(--adm-bg-surface)] p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-black text-white flex items-center gap-2">
                <HardDrive size={16} className="text-teal-400" />
                تفکیک کش تصویر (لبه CDN پارس‌پک) و استریم صوت (سرور مبدأ)
              </h4>
              <p className="text-xs text-slate-400 mt-1">
                کاورها، بنرها و اسلایدرها با <code className="font-mono text-teal-300">CDN-Cache-Control</code> در لبه پارس‌پک کش می‌شوند؛
                مسیر <code className="font-mono text-amber-200">/api/stream</code> با <code className="font-mono text-amber-200">Accept-Ranges: bytes</code> از کش تصویر جدا می‌ماند.
              </p>
            </div>
            <button
              type="button"
              disabled={!isOwner || savingCache}
              onClick={() => void handleSaveCachePolicy()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-xs font-black disabled:opacity-45 cursor-pointer"
            >
              {savingCache ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              ذخیره سیاست کش
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <label className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-black/25 px-4 py-3 text-xs cursor-pointer">
              <span className="font-bold text-white">تفکیک کش تصویر و استریم</span>
              <input
                type="checkbox"
                checked={cacheDraft.splitEnabled}
                onChange={(e) => setCacheDraft({ ...cacheDraft, splitEnabled: e.target.checked })}
                disabled={!isOwner}
              />
            </label>
            <label className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-black/25 px-4 py-3 text-xs cursor-pointer">
              <span className="font-bold text-white">ارسال هدرهای CDN / Surrogate</span>
              <input
                type="checkbox"
                checked={cacheDraft.sendCdnHeaders}
                onChange={(e) => setCacheDraft({ ...cacheDraft, sendCdnHeaders: e.target.checked })}
                disabled={!isOwner}
              />
            </label>
            <label className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-black/25 px-4 py-3 text-xs cursor-pointer">
              <span className="font-bold text-white">پشتیبانی Range روی استریم</span>
              <input
                type="checkbox"
                checked={cacheDraft.streamRangeEnabled}
                onChange={(e) => setCacheDraft({ ...cacheDraft, streamRangeEnabled: e.target.checked })}
                disabled={!isOwner}
              />
            </label>

            <div className="rounded-xl border border-white/[0.08] bg-black/25 p-3.5 space-y-1.5">
              <label className="text-[11px] font-bold text-slate-300">TTL مرورگر تصاویر (ثانیه)</label>
              <input
                type="number"
                value={cacheDraft.imageBrowserMaxAgeSec}
                onChange={(e) => setCacheDraft({ ...cacheDraft, imageBrowserMaxAgeSec: Number(e.target.value) })}
                disabled={!isOwner}
                className="w-full rounded-lg bg-black/40 border border-white/10 px-3 py-1.5 text-xs text-white tabular-nums"
              />
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-black/25 p-3.5 space-y-1.5">
              <label className="text-[11px] font-bold text-slate-300">TTL لبه CDN تصاویر (ثانیه)</label>
              <input
                type="number"
                value={cacheDraft.imageEdgeMaxAgeSec}
                onChange={(e) => setCacheDraft({ ...cacheDraft, imageEdgeMaxAgeSec: Number(e.target.value) })}
                disabled={!isOwner}
                className="w-full rounded-lg bg-black/40 border border-white/10 px-3 py-1.5 text-xs text-white tabular-nums"
              />
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-black/25 p-3.5 space-y-1.5">
              <label className="text-[11px] font-bold text-slate-300">TTL تامبنیل‌ها در CDN (ثانیه)</label>
              <input
                type="number"
                value={cacheDraft.thumbnailEdgeMaxAgeSec}
                onChange={(e) => setCacheDraft({ ...cacheDraft, thumbnailEdgeMaxAgeSec: Number(e.target.value) })}
                disabled={!isOwner}
                className="w-full rounded-lg bg-black/40 border border-white/10 px-3 py-1.5 text-xs text-white tabular-nums"
              />
            </div>

            <div className="md:col-span-2 lg:col-span-3 rounded-xl border border-white/[0.08] bg-black/25 p-3.5 space-y-1.5">
              <label className="text-[11px] font-bold text-slate-300">رفتار کش مسیر استریم صوت (/api/stream)</label>
              <select
                value={cacheDraft.streamCacheMode}
                onChange={(e) =>
                  setCacheDraft({
                    ...cacheDraft,
                    streamCacheMode: e.target.value === 'bypass_cdn' ? 'bypass_cdn' : 'private_no_store',
                  })
                }
                disabled={!isOwner}
                className="w-full sm:w-96 rounded-lg bg-black/40 border border-white/10 px-3 py-2 text-xs text-white"
              >
                <option value="private_no_store">private, no-store (عبور مستقیم از مبدأ — پیشنهادی برای رشد پایدار)</option>
                <option value="bypass_cdn">public, max-age=0 + CDN-Cache-Control: no-store</option>
              </select>
            </div>
          </div>
        </section>
      ) : null}

      {/* ─── TAB: ARTIST SUPPORT STAGING (NON-PRODUCTION DRAFT ONLY) ───────── */}
      {tab === 'support' && supportDraft ? (
        <div className="space-y-4">
          <div className="rounded-2xl border border-amber-500/40 bg-amber-500/[0.09] p-4 flex items-start gap-3">
            <Lock size={18} className="text-amber-300 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h4 className="text-sm font-black text-amber-100">
                غیرفعال در پروداکشن — صرفاً زیرساخت پیش‌نویس در پنل ادمین
              </h4>
              <p className="text-xs text-amber-100/80 leading-relaxed">
                این بخش هیچ نمایش کاربری، دکمه پرداخت یا تبلیغی در پخش نواها ایجاد نمی‌کند. تمام بسته‌ها و سیاست‌های بدون تبلیغ
                تنها در پایگاه‌داده پیش‌نویس ذخیره می‌شوند تا هر زمان تأیید کردید به پروداکشن منتقل شوند.
              </p>
            </div>
          </div>

          <section className="rounded-2xl border border-white/[0.08] bg-[var(--adm-bg-surface)] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-black text-white flex items-center gap-2">
                <HeartHandshake size={16} className="text-teal-400" />
                طراحی بسته‌های حمایت داوطلبانه از مداحان (بدون تبلیغات مزاحم)
              </h4>
              <button
                type="button"
                disabled={!isOwner || savingSupport}
                onClick={() => void handleSaveSupportStaging()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-xs font-black disabled:opacity-45 cursor-pointer"
              >
                {savingSupport ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                ذخیره پیش‌نویس
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-[11px] font-bold text-slate-300">خط‌مشی عدم نمایش تبلیغات مزاحم</label>
                <textarea
                  rows={3}
                  value={supportDraft.adFreePolicyNote}
                  onChange={(e) => setSupportDraft({ ...supportDraft, adFreePolicyNote: e.target.value })}
                  disabled={!isOwner}
                  className="w-full rounded-xl bg-black/30 border border-white/10 p-3 text-xs text-white"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-[11px] font-bold text-slate-300">شرایط عضویت مداحان واجد شرایط</label>
                <textarea
                  rows={3}
                  value={supportDraft.eligibilityCriteria}
                  onChange={(e) => setSupportDraft({ ...supportDraft, eligibilityCriteria: e.target.value })}
                  disabled={!isOwner}
                  className="w-full rounded-xl bg-black/30 border border-white/10 p-3 text-xs text-white"
                />
              </div>
            </div>

            <div className="max-w-xs space-y-1.5">
              <label className="text-[11px] font-bold text-slate-300">کارمزد پیشنهادی پلتفرم در پیش‌نویس (٪)</label>
              <input
                type="number"
                min={0}
                max={30}
                value={supportDraft.platformFeePercentDraft}
                onChange={(e) => setSupportDraft({ ...supportDraft, platformFeePercentDraft: Number(e.target.value) })}
                disabled={!isOwner}
                className="w-full rounded-lg bg-black/30 border border-white/10 px-3 py-1.5 text-xs text-white tabular-nums"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {supportDraft.packages.map((pkg, idx) => (
                <div key={pkg.id} className="rounded-xl border border-white/[0.08] bg-black/25 p-3.5 space-y-2">
                  <input
                    value={pkg.name}
                    disabled={!isOwner}
                    onChange={(e) => {
                      const next = [...supportDraft.packages];
                      next[idx] = { ...pkg, name: e.target.value };
                      setSupportDraft({ ...supportDraft, packages: next });
                    }}
                    className="w-full bg-transparent border-b border-white/10 pb-1 text-xs font-black text-white focus:outline-none"
                  />
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      value={pkg.amountToman}
                      disabled={!isOwner}
                      onChange={(e) => {
                        const next = [...supportDraft.packages];
                        next[idx] = { ...pkg, amountToman: Number(e.target.value) };
                        setSupportDraft({ ...supportDraft, packages: next });
                      }}
                      className="flex-1 rounded-lg bg-black/40 border border-white/10 px-2.5 py-1 text-xs text-white tabular-nums"
                    />
                    <span className="text-[10px] text-slate-400">تومان ({pkg.interval === 'monthly' ? 'ماهانه' : 'یک‌بار'})</span>
                  </div>
                  <p className="text-[11px] text-slate-400">{pkg.adFreeBenefit}</p>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <h5 className="text-xs font-black text-white">چک‌لیست آمادگی برای انتقال به پروداکشن</h5>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {supportDraft.checklist.map((chk, idx) => (
                  <label
                    key={chk.id}
                    className="flex items-center gap-2.5 rounded-xl border border-white/[0.07] bg-black/20 px-3 py-2 text-xs text-slate-200 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={chk.done}
                      disabled={!isOwner}
                      onChange={(e) => {
                        const next = [...supportDraft.checklist];
                        next[idx] = { ...chk, done: e.target.checked };
                        setSupportDraft({ ...supportDraft, checklist: next });
                      }}
                    />
                    <span>{chk.label}</span>
                  </label>
                ))}
              </div>
            </div>
          </section>
        </div>
      ) : null}

      {/* ─── TAB: AUDIT & INTERACTIVE CHAT ─────────────────────────────────── */}
      {tab === 'audit' ? (
        <div className="space-y-5">
          <section className="rounded-2xl border border-white/[0.08] bg-[var(--adm-bg-surface)] p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {Object.entries(ROLE_LABELS).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setRole(id as KhimebanRole)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                      role === id ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white hover:bg-white/[0.05]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={auditing}
                onClick={() => void handleRunAudit(true)}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-xs font-black disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
              >
                {auditing ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
                <span>اجرای ممیزی «{ROLE_LABELS[role]}»</span>
              </button>
            </div>

            {auditSummary ? (
              <div className="rounded-xl border border-teal-500/25 bg-teal-500/[0.06] px-4 py-3 text-xs text-teal-100 leading-relaxed">
                {auditSummary}
              </div>
            ) : null}

            {data?.usage.lastError && data.circuitOpen ? (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-4 py-2.5 text-xs text-amber-200 flex items-center gap-2">
                <Activity size={14} className="shrink-0" />
                <span>
                  مدارشکن حفاظتی فعال است؛ خیمه‌بان تا {data.circuitRetryInSec} ثانیه دیگر فقط از قوانین محلی استفاده می‌کند و هیچ فشاری به سایت نمی‌آورد.
                </span>
              </div>
            ) : null}
          </section>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            <section className="xl:col-span-7 rounded-2xl border border-white/[0.08] bg-[var(--adm-bg-surface)] overflow-hidden flex flex-col">
              <div className="px-5 py-3.5 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-black text-white flex items-center gap-2">
                  <ShieldCheck size={16} className="text-teal-400" />
                  پیشنهادها و هشدارها ({fmtFa(openRecCount)} باز)
                </h4>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRecFilter(recFilter === 'open' ? 'all' : 'open')}
                    className="text-[11px] font-bold text-slate-300 hover:text-white cursor-pointer"
                  >
                    {recFilter === 'open' ? 'نمایش همه' : 'فقط بازها'}
                  </button>
                  {isOwner ? (
                    <button
                      type="button"
                      onClick={async () => {
                        await adminFetch('/api/admin/khimeban/recommendations?mode=resolved', { method: 'DELETE' });
                        await loadStatus();
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-400 hover:text-rose-300 cursor-pointer"
                    >
                      <Trash2 size={12} /> پاک‌سازی حل‌شده‌ها
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="divide-y divide-white/[0.05] max-h-[540px] overflow-y-auto custom-scrollbar">
                {recs.length === 0 ? (
                  <div className="py-14 text-center text-xs text-slate-500">
                    هنوز پیشنهادی ثبت نشده است. روی «اجرای ممیزی» بزنید تا خیمه‌بان وضعیت واقعی سایت را بررسی کند.
                  </div>
                ) : (
                  recs.map((rec) => {
                    const sm = SEV_META[rec.severity];
                    return (
                      <div key={rec.id} className={`p-4 space-y-2 ${rec.status !== 'open' ? 'opacity-55' : ''}`}>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${sm.cls}`}>
                              {sm.label}
                            </span>
                            <span className="text-[10px] font-bold text-slate-400">{ROLE_LABELS[rec.role]}</span>
                            <span className="text-[10px] text-slate-500">
                              {rec.source === 'ai' ? 'تحلیل AI' : 'قانون محلی'}
                            </span>
                          </div>
                          <span className="text-[10px] text-slate-500 tabular-nums">اطمینان: {fmtFa(rec.confidence)}%</span>
                        </div>
                        <h5 className="text-sm font-bold text-white">{rec.title}</h5>
                        <p className="text-xs text-slate-300 leading-relaxed">{rec.summary}</p>
                        {rec.evidence?.length ? (
                          <ul className="space-y-0.5 text-[11px] text-slate-400 list-disc pr-4">
                            {rec.evidence.map((ev, i) => (
                              <li key={i}>{ev}</li>
                            ))}
                          </ul>
                        ) : null}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <span className="text-[11px] text-teal-300">{rec.actionHint}</span>
                          {rec.status === 'open' ? (
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => void handleRecStatus(rec.id, 'resolved')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 text-[11px] font-bold cursor-pointer"
                              >
                                <Check size={12} /> انجام شد
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleRecStatus(rec.id, 'dismissed')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 text-[11px] font-bold cursor-pointer"
                              >
                                <X size={12} /> رد
                              </button>
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                              <CheckCircle2 size={12} /> {rec.status === 'resolved' ? 'انجام‌شده' : 'ردشده'}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>

            <section className="xl:col-span-5 rounded-2xl border border-white/[0.08] bg-[var(--adm-bg-surface)] flex flex-col overflow-hidden">
              <div className="px-5 py-3.5 border-b border-white/[0.06]">
                <h4 className="text-sm font-black text-white">گفت‌وگو با خیمه‌بان</h4>
                <p className="text-[11px] text-slate-400 mt-0.5">پاسخ‌دهی مستند به آمار زنده خیمه (متصل به ربات تلگرام)</p>
              </div>

              <div className="flex-1 p-4 space-y-2.5 max-h-[400px] min-h-[280px] overflow-y-auto custom-scrollbar">
                {(data?.chatHistory || []).length === 0 ? (
                  <div className="space-y-2 pt-6 text-center">
                    <p className="text-xs text-slate-500">یک سؤال عملیاتی بپرسید:</p>
                    <div className="flex flex-col gap-1.5 items-center">
                      {[
                        'الان بیشترین فشار سرور روی چیست؟',
                        'رشد کاربران ۷ روز اخیر چطور بوده؟',
                        'سه اولویت فوری محتوا و سئو خیمه چیست؟',
                      ].map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          onClick={() => void handleChatSend(prompt)}
                          className="px-3 py-1.5 rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.09] text-xs text-slate-200 cursor-pointer"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  data?.chatHistory.map((m) => (
                    <div
                      key={m.id}
                      className={`rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                        m.sender === 'admin'
                          ? 'bg-[var(--kh-accent)]/15 border border-[var(--kh-accent)]/30 text-white mr-8'
                          : 'bg-black/30 border border-white/[0.06] text-slate-200 ml-4'
                      }`}
                    >
                      <div>{m.text}</div>
                      {m.citations?.length ? (
                        <div className="mt-1.5 text-[10px] text-slate-500 font-mono" dir="ltr">
                          sources: {m.citations.join(', ')}
                        </div>
                      ) : null}
                    </div>
                  ))
                )}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleChatSend();
                }}
                className="p-3 border-t border-white/[0.06] flex items-center gap-2"
              >
                <input
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="سؤال از خیمه‌بان..."
                  className="flex-1 bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-teal-400/60"
                />
                <button
                  type="submit"
                  disabled={sending || !chatInput.trim()}
                  className="p-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] disabled:opacity-45 cursor-pointer"
                  aria-label="ارسال"
                >
                  {sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                </button>
              </form>
            </section>
          </div>
        </div>
      ) : null}
    </div>
  );
}
