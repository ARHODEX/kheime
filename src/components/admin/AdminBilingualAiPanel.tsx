import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Database,
  Globe2,
  Languages,
  Loader2,
  RefreshCw,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';

type BilingualScope = 'tracks' | 'albums' | 'artists' | 'genres' | 'playlists' | 'namayehs' | 'site_settings';
type ScopeDisplayMode = 'fa' | 'en' | 'bilingual';
type ScanFilter = 'all' | 'missing_en' | 'missing_fa' | 'missing_fa_pure_en' | 'has_en_check' | 'unscanned';
type Verdict = 'ok' | 'fake_or_mismatch' | 'finglish' | 'missing_en' | 'missing_fa' | 'needs_review';
type AuditStatus = 'pending' | 'approved' | 'rejected' | 'applied';

interface UiTextEntry {
  key: string;
  group: string;
  label: string;
  fa: string;
  en: string;
}

interface BilingualConfig {
  version: 1;
  updatedAt: number;
  updatedBy: string;
  scopeDisplayModes: Record<BilingualScope, ScopeDisplayMode>;
  verifyExistingEnglish: boolean;
  uiTexts: UiTextEntry[];
}

interface AuditItem {
  id: string;
  scope: BilingualScope;
  targetKey: string;
  context?: string;
  currentFa: string;
  currentEn: string;
  verdict: Verdict;
  isExistingEnFake: boolean;
  confidence: number;
  reason: string;
  suggestedFa: string;
  suggestedEn: string;
  status: AuditStatus;
  scannedAt: number;
  model: string;
}

interface ScopeSummary {
  scope: BilingualScope;
  total: number;
  withBoth: number;
  missingEn: number;
  missingFa: number;
  pendingIssues: number;
  fakeFlagged: number;
  verifiedOk?: number;
}

interface OverviewPayload {
  keyConfigured: boolean;
  config: BilingualConfig;
  audit: {
    version: 1;
    updatedAt: number;
    lastScanAt: number | null;
    lastScanScope: BilingualScope | null;
    lastScanModel: string | null;
    items: AuditItem[];
  };
  summaries: ScopeSummary[];
}

type Props = {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  isOwner: boolean;
};

const SCOPE_META: Record<BilingualScope, { label: string; hint: string }> = {
  tracks: { label: 'نواها و ترک‌ها', hint: 'عنوان فارسی و انگلیسی (تشخیص عنوان فیک)' },
  albums: { label: 'آلبوم‌ها', hint: 'نام فارسی و انگلیسی مجموعه‌ها' },
  artists: { label: 'هنرمندان و مداحان', hint: 'نام هنری فارسی و لاتین (ثبت‌شده + کاتالوگ)' },
  genres: { label: 'سبک‌ها و ژانرها', hint: 'نام فارسی و انگلیسی سبک‌های کاتالوگ' },
  playlists: { label: 'پلی‌لیست‌ها و کتابخانه‌ها', hint: 'نام فهرست‌های پخش ویژه' },
  namayehs: { label: 'نمایه‌ها', hint: 'عنوان فارسی و انگلیسی نمایه' },
  site_settings: { label: 'تنظیمات سایت و PWA', hint: 'متن‌های منو، بخش‌ها و اپلیکیشن' },
};

const VERDICT_META: Record<Verdict, { label: string; cls: string }> = {
  ok: { label: 'صحیح و منطبق', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  fake_or_mismatch: { label: 'انگلیسی فیک / نامطابق', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
  finglish: { label: 'فینگلیش', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  missing_en: { label: 'فاقد انگلیسی', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  missing_fa: { label: 'فاقد فارسی', cls: 'bg-purple-500/15 text-purple-300 border-purple-500/30' },
  needs_review: { label: 'نیازمند بررسی', cls: 'bg-slate-500/15 text-slate-300 border-slate-500/30' },
};

const STATUS_META: Record<AuditStatus, { label: string; cls: string }> = {
  pending: { label: 'در انتظار', cls: 'text-amber-300' },
  approved: { label: 'تأییدشده', cls: 'text-teal-300' },
  rejected: { label: 'ردشده', cls: 'text-slate-500' },
  applied: { label: 'اعمال‌شده', cls: 'text-emerald-300' },
};

const inputCls =
  'w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-xl px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-teal-400/70 transition-colors';

function fmtFa(n: number): string {
  return Number(n || 0).toLocaleString('fa-IR');
}

export function AdminBilingualAiPanel({ adminFetch, isOwner }: Props) {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [configDraft, setConfigDraft] = useState<BilingualConfig | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);

  const [scanScope, setScanScope] = useState<BilingualScope>('tracks');
  const [scanFilter, setScanFilter] = useState<ScanFilter>('unscanned');
  const [scanLimit, setScanLimit] = useState(25);
  const [forceRescan, setForceRescan] = useState(false);
  const [scanning, setScanning] = useState(false);

  const [viewScopeFilter, setViewScopeFilter] = useState<'all' | BilingualScope>('all');
  const [viewVerdictFilter, setViewVerdictFilter] = useState<'all' | 'issues' | 'fake' | 'approved'>('issues');
  const [lastScanStats, setLastScanStats] = useState<{
    scannedCount: number;
    addedOrUpdated: number;
    verifiedOkCount: number;
    skippedAlreadyVerified: number;
    remainingUnscanned: number;
    fakeFound: number;
  } | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [applying, setApplying] = useState(false);
  const [savingItemId, setSavingItemId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [edits, setEdits] = useState<Record<string, { fa: string; en: string }>>({});

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/bilingual/overview');
      const json = (await res.json()) as OverviewPayload & { message?: string };
      if (!res.ok) throw new Error(json.message || 'load_failed');
      setData(json);
      setConfigDraft(json.config);
    } catch (err) {
      toast.error(err instanceof Error && err.message !== 'load_failed' ? err.message : 'دریافت گزارش دوزبانه‌سازی ناموفق بود');
    } finally {
      setLoading(false);
    }
  }, [adminFetch]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleSaveConfig = async () => {
    if (!configDraft || !isOwner) return;
    setSavingConfig(true);
    try {
      const res = await adminFetch('/api/admin/bilingual/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scopeDisplayModes: configDraft.scopeDisplayModes,
          verifyExistingEnglish: configDraft.verifyExistingEnglish,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { config?: BilingualConfig; message?: string };
      if (!res.ok) throw new Error(json.message || 'save_failed');
      if (json.config) setConfigDraft(json.config);
      toast.success('تنظیمات زبان نمایش بخش‌ها ذخیره و در سیستم بکاپ ثبت شد');
      await loadOverview();
    } catch (err) {
      toast.error(err instanceof Error && err.message !== 'save_failed' ? err.message : 'ذخیره تنظیمات ناموفق بود');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleRunScan = async () => {
    setScanning(true);
    try {
      const res = await adminFetch('/api/admin/bilingual/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: scanScope,
          filter: scanFilter,
          limit: scanLimit,
          forceRescan,
          verifyExistingEnglish: configDraft?.verifyExistingEnglish ?? true,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        scannedCount?: number;
        addedOrUpdated?: number;
        fakeFound?: number;
        verifiedOkCount?: number;
        skippedAlreadyVerified?: number;
        remainingUnscanned?: number;
        durationMs?: number;
        message?: string;
      };
      if (!res.ok || json.ok === false) {
        throw new Error(json.message || 'scan_failed');
      }
      setLastScanStats({
        scannedCount: Number(json.scannedCount ?? 0),
        addedOrUpdated: Number(json.addedOrUpdated ?? 0),
        verifiedOkCount: Number(json.verifiedOkCount ?? 0),
        skippedAlreadyVerified: Number(json.skippedAlreadyVerified ?? 0),
        remainingUnscanned: Number(json.remainingUnscanned ?? 0),
        fakeFound: Number(json.fakeFound ?? 0),
      });
      if ((json.scannedCount ?? 0) === 0) {
        toast.message(json.message || 'مورد جدیدی با این فیلتر برای اسکن پیدا نشد');
      } else {
        const parts = [`${fmtFa(json.scannedCount ?? 0)} مورد جدید بررسی شد`];
        if ((json.addedOrUpdated ?? 0) > 0) parts.push(`${fmtFa(json.addedOrUpdated ?? 0)} مورد نیازمند اصلاح`);
        if ((json.verifiedOkCount ?? 0) > 0) parts.push(`${fmtFa(json.verifiedOkCount ?? 0)} مورد سالم (رد شد)`);
        if ((json.fakeFound ?? 0) > 0) parts.push(`${fmtFa(json.fakeFound ?? 0)} انگلیسی فیک`);
        toast.success(parts.join(' · '));
        setViewScopeFilter(scanScope);
        setViewVerdictFilter('issues');
      }
      await loadOverview();
    } catch (err) {
      toast.error(err instanceof Error && err.message !== 'scan_failed' ? err.message : 'اجرای اسکن Gemini ناموفق بود');
    } finally {
      setScanning(false);
    }
  };

  const updateItem = async (
    item: AuditItem,
    patch: { suggestedFa?: string; suggestedEn?: string; status?: AuditStatus },
  ) => {
    setSavingItemId(item.id);
    try {
      const res = await adminFetch(`/api/admin/bilingual/items/${encodeURIComponent(item.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const json = (await res.json().catch(() => ({}))) as { item?: AuditItem; message?: string };
      if (!res.ok) throw new Error(json.message || 'update_failed');
      if (json.item) {
        setData((prev) =>
          prev
            ? {
                ...prev,
                audit: {
                  ...prev.audit,
                  items: prev.audit.items.map((x) => (x.id === item.id ? json.item! : x)),
                },
              }
            : prev,
        );
      }
      toast.success(
        patch.status === 'approved'
          ? 'آیتم تأیید شد'
          : patch.status === 'rejected'
            ? 'آیتم رد شد'
            : 'تغییرات ذخیره شد',
      );
    } catch (err) {
      toast.error(err instanceof Error && err.message !== 'update_failed' ? err.message : 'ذخیره ناموفق بود');
    } finally {
      setSavingItemId(null);
    }
  };

  const handleApplySelected = async (idsToApply: string[]) => {
    if (!isOwner) {
      toast.error('فقط مالک پنل می‌تواند تغییرات را روی کاتالوگ زنده اعمال کند');
      return;
    }
    if (idsToApply.length === 0) {
      toast.error('هیچ موردی انتخاب نشده است');
      return;
    }
    setApplying(true);
    try {
      const res = await adminFetch('/api/admin/bilingual/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemIds: idsToApply }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        appliedCount?: number;
        failedCount?: number;
        message?: string;
      };
      if (!res.ok) throw new Error(json.message || 'apply_failed');
      toast.success(
        `${fmtFa(json.appliedCount ?? 0)} مورد روی سایت اعمال شد` +
          ((json.failedCount ?? 0) > 0 ? ` (${fmtFa(json.failedCount ?? 0)} مورد ناموفق)` : ''),
      );
      setSelectedIds(new Set());
      await loadOverview();
    } catch (err) {
      toast.error(err instanceof Error && err.message !== 'apply_failed' ? err.message : 'اعمال تغییرات ناموفق بود');
    } finally {
      setApplying(false);
    }
  };

  const handleClearResolved = async () => {
    if (!isOwner) return;
    setClearing(true);
    try {
      const res = await adminFetch('/api/admin/bilingual/items?mode=resolved', { method: 'DELETE' });
      const json = (await res.json().catch(() => ({}))) as { removed?: number; message?: string };
      if (!res.ok) throw new Error(json.message || 'clear_failed');
      toast.success(`${fmtFa(json.removed ?? 0)} مورد اعمال/ردشده از صف ممیزی پاک شد`);
      await loadOverview();
    } catch (err) {
      toast.error(err instanceof Error && err.message !== 'clear_failed' ? err.message : 'پاک‌سازی ناموفق بود');
    } finally {
      setClearing(false);
    }
  };

  const filteredItems = useMemo(() => {
    const all = data?.audit.items || [];
    return all.filter((item) => {
      if (viewScopeFilter !== 'all' && item.scope !== viewScopeFilter) return false;
      if (viewVerdictFilter === 'issues') return item.verdict !== 'ok' && item.status !== 'applied';
      if (viewVerdictFilter === 'fake') return item.isExistingEnFake;
      if (viewVerdictFilter === 'approved') return item.status === 'approved';
      return true;
    });
  }, [data?.audit.items, viewScopeFilter, viewVerdictFilter]);

  const approvedCount = useMemo(
    () => (data?.audit.items || []).filter((i) => i.status === 'approved').length,
    [data?.audit.items],
  );

  if (loading && !data) {
    return (
      <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-400">
        <Loader2 className="animate-spin text-teal-400" size={28} />
        <p className="text-xs">در حال بررسی وضعیت دوزبانه کل سایت...</p>
      </div>
    );
  }

  return (
    <div className="space-y-5" dir="rtl">
      {/* Header notice */}
      <div className="rounded-2xl bg-[var(--kh-bg-elevated)] border border-white/10 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <h3 className="text-base font-black text-white flex items-center gap-2">
            <Languages size={18} className="text-teal-400" />
            اسکن هوشمند و مدیریت دوزبانه (فارسی / انگلیسی)
          </h3>
          <p className="text-xs text-slate-400 leading-relaxed max-w-3xl">
            این بخش فقط در پنل مدیریت فعال است (در پلیر کاربران نمایش داده نمی‌شود) و با استفاده از همان مدل و کلید Gemini فعلی،
            عنوان نواها، آلبوم‌ها، هنرمندان، پلی‌لیست‌ها، نمایه‌ها و متون رابط کاربری/PWA را اسکن می‌کند. تمرکز بررسی روی نام‌ها و
            تشخیص عنوان‌های انگلیسی فیک/نامطابق است و با متن شعر و لیریکس کاری ندارد.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <span
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-500/10 border border-teal-500/25 text-[11px] font-bold text-teal-300"
            title="تمام تنظیمات و نتایج ممیزی در app_documents ذخیره شده و در بکاپ MongoDB و JSON قرار می‌گیرند."
          >
            <Database size={13} />
            متصل به سیستم بکاپ
          </span>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            بروزرسانی
          </button>
        </div>
      </div>

      {/* Scope Inventory & Language Mode Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {(data?.summaries || []).map((sum) => {
          const meta = SCOPE_META[sum.scope];
          const mode = configDraft?.scopeDisplayModes[sum.scope] || 'fa';
          return (
            <div
              key={sum.scope}
              className="rounded-2xl bg-[var(--kh-bg-elevated)] border border-white/10 p-4 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="text-sm font-black text-white">{meta.label}</h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">{meta.hint}</p>
                </div>
                <span className="shrink-0 text-xs font-black text-teal-300 tabular-nums">
                  {fmtFa(sum.total)} مورد
                </span>
              </div>

              <div className="grid grid-cols-4 gap-2 text-center text-[11px]">
                <div className="rounded-xl bg-[var(--kh-bg-canvas)] border border-white/5 p-2">
                  <div className="font-black text-emerald-300 tabular-nums">{fmtFa(sum.withBoth)}</div>
                  <div className="text-slate-500 mt-0.5">دوزبانه</div>
                </div>
                <div className="rounded-xl bg-[var(--kh-bg-canvas)] border border-white/5 p-2">
                  <div className="font-black text-teal-300 tabular-nums">{fmtFa(sum.verifiedOk ?? 0)}</div>
                  <div className="text-slate-500 mt-0.5">تأییدشده</div>
                </div>
                <div className="rounded-xl bg-[var(--kh-bg-canvas)] border border-white/5 p-2">
                  <div className="font-black text-sky-300 tabular-nums">{fmtFa(sum.missingEn)}</div>
                  <div className="text-slate-500 mt-0.5">فاقد EN</div>
                </div>
                <div className="rounded-xl bg-[var(--kh-bg-canvas)] border border-white/5 p-2">
                  <div className={`font-black tabular-nums ${sum.fakeFlagged > 0 ? 'text-rose-300' : 'text-slate-400'}`}>
                    {fmtFa(sum.fakeFlagged)}
                  </div>
                  <div className="text-slate-500 mt-0.5">EN فیک</div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-slate-400">زبان هدف بخش:</span>
                <select
                  disabled={!isOwner}
                  value={mode}
                  onChange={(e) => {
                    const nextMode = e.target.value as ScopeDisplayMode;
                    setConfigDraft((prev) =>
                      prev
                        ? { ...prev, scopeDisplayModes: { ...prev.scopeDisplayModes, [sum.scope]: nextMode } }
                        : prev,
                    );
                  }}
                  className="bg-[var(--kh-bg-canvas)] border border-white/10 rounded-lg px-2.5 py-1 text-[11px] font-bold text-white outline-none disabled:opacity-50"
                >
                  <option value="fa">فارسی (پیش‌فرض)</option>
                  <option value="en">انگلیسی</option>
                  <option value="bilingual">دوزبانه (فارسی + EN)</option>
                </select>
              </div>
            </div>
          );
        })}
      </div>

      {/* Config Save & Scan Controls */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 rounded-2xl bg-[var(--kh-bg-elevated)] border border-white/10 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-black text-white flex items-center gap-2">
              <Sparkles size={16} className="text-teal-400" />
              اجرای اسکن هوشمند با Gemini
            </h4>
            {!data?.keyConfigured ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-300">
                <ShieldAlert size={13} /> کلید GEMINI_API_KEY روی سرور تنظیم نشده
              </span>
            ) : null}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block text-[11px] font-bold text-slate-400">
              بخش مورد اسکن
              <select
                value={scanScope}
                onChange={(e) => setScanScope(e.target.value as BilingualScope)}
                className={`${inputCls} mt-1`}
              >
                {Object.entries(SCOPE_META).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-[11px] font-bold text-slate-400">
              فیلتر اسکن
              <select
                value={scanFilter}
                onChange={(e) => setScanFilter(e.target.value as ScanFilter)}
                className={`${inputCls} mt-1`}
              >
                <option value="unscanned">اسکن‌نشده‌ها</option>
                <option value="has_en_check">بررسی صحت عنوان انگلیسی فعلی</option>
                <option value="missing_en">فاقد عنوان انگلیسی</option>
                <option value="missing_fa">فاقد عنوان فارسی (فینگلیش)</option>
                <option value="missing_fa_pure_en">فاقد عنوان فارسی (عنوان کاملاً انگلیسی)</option>
                <option value="all">همه موارد</option>
              </select>
            </label>

            <label className="block text-[11px] font-bold text-slate-400">
              تعداد در هر اسکن
              <select
                value={scanLimit}
                onChange={(e) => setScanLimit(Number(e.target.value))}
                className={`${inputCls} mt-1`}
              >
                <option value={10}>۱۰ مورد (سریع)</option>
                <option value={25}>۲۵ مورد (پیشنهادی)</option>
                <option value={50}>۵۰ مورد</option>
                <option value={100}>۱۰۰ مورد</option>
                <option value={200}>۲۰۰ مورد (حداکثر)</option>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={configDraft?.verifyExistingEnglish ?? true}
                  onChange={(e) =>
                    setConfigDraft((prev) =>
                      prev ? { ...prev, verifyExistingEnglish: e.target.checked } : prev,
                    )
                  }
                  className="rounded accent-teal-500"
                />
                تشخیص عنوان‌های انگلیسی فیک، تگ تلگرام یا نامطابق با عنوان فارسی
              </label>

              <label className="inline-flex items-center gap-2 text-xs text-amber-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={forceRescan}
                  onChange={(e) => setForceRescan(e.target.checked)}
                  className="rounded accent-amber-500"
                />
                اسکن مجدد اجباری (شامل موارد تأییدشده یا داخل صف)
              </label>
            </div>

            <button
              type="button"
              disabled={scanning || !data?.keyConfigured}
              onClick={() => void handleRunScan()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-xs font-black disabled:opacity-50"
            >
              {scanning ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
              {scanning ? 'در حال اسکن با Gemini...' : 'شروع اسکن هوشمند'}
            </button>
          </div>
          {lastScanStats ? (
            <div className="rounded-xl border border-white/10 bg-black/25 px-3.5 py-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-300 tabular-nums">
              <span>جدید بررسی‌شده: <strong className="text-white">{fmtFa(lastScanStats.scannedCount)}</strong></span>
              <span>نیازمند اصلاح: <strong className="text-amber-300">{fmtFa(lastScanStats.addedOrUpdated)}</strong></span>
              <span>سالم (بدون تکرار): <strong className="text-emerald-300">{fmtFa(lastScanStats.verifiedOkCount)}</strong></span>
              <span>ردشده قبلی/تکراری: <strong className="text-slate-400">{fmtFa(lastScanStats.skippedAlreadyVerified)}</strong></span>
              <span>باقیمانده بررسی‌نشده: <strong className="text-sky-300">{fmtFa(lastScanStats.remainingUnscanned)}</strong></span>
            </div>
          ) : null}
        </div>

        <div className="rounded-2xl bg-[var(--kh-bg-elevated)] border border-white/10 p-5 flex flex-col justify-between gap-4">
          <div className="space-y-1.5">
            <h4 className="text-sm font-black text-white flex items-center gap-2">
              <Globe2 size={16} className="text-sky-400" />
              ذخیره سیاست زبان بخش‌ها
            </h4>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              تعیین کنید کدام بخش‌ها فارسی، انگلیسی یا دوزبانه باشند. کل تنظیمات و خروجی اسکن در دیتابیس ذخیره و در بکاپ‌ها لحاظ می‌شود.
            </p>
          </div>

          <button
            type="button"
            disabled={!isOwner || savingConfig}
            onClick={() => void handleSaveConfig()}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-white text-xs font-black disabled:opacity-50"
          >
            {savingConfig ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
            ذخیره تنظیمات زبان
          </button>
        </div>
      </div>

      {/* Audit Results Table */}
      <div className="rounded-2xl bg-[var(--kh-bg-elevated)] border border-white/10 p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-black text-white">
              نتایج ممیزی دوزبانه ({fmtFa(filteredItems.length)})
            </h4>
            <select
              value={viewScopeFilter}
              onChange={(e) => setViewScopeFilter(e.target.value as 'all' | BilingualScope)}
              className="bg-[var(--kh-bg-canvas)] border border-white/10 rounded-lg px-2.5 py-1 text-xs font-bold text-slate-200 outline-none"
            >
              <option value="all">همه بخش‌ها</option>
              {Object.entries(SCOPE_META).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
            <select
              value={viewVerdictFilter}
              onChange={(e) => setViewVerdictFilter(e.target.value as typeof viewVerdictFilter)}
              className="bg-[var(--kh-bg-canvas)] border border-white/10 rounded-lg px-2.5 py-1 text-xs font-bold text-slate-200 outline-none"
            >
              <option value="all">همه وضعیت‌ها</option>
              <option value="issues">موارد نیازمند اصلاح</option>
              <option value="fake">فقط انگلیسی‌های فیک / نامطابق</option>
              <option value="approved">تأییدشده (آماده اعمال)</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isOwner && approvedCount > 0 ? (
              <button
                type="button"
                disabled={applying}
                onClick={() => {
                  const ids = (data?.audit.items || [])
                    .filter((i) => i.status === 'approved')
                    .map((i) => i.id);
                  void handleApplySelected(ids);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/30 text-emerald-300 text-xs font-black disabled:opacity-50"
              >
                {applying ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                اعمال همه تأییدشده‌ها ({fmtFa(approvedCount)})
              </button>
            ) : null}
            {isOwner && selectedIds.size > 0 ? (
              <button
                type="button"
                disabled={applying}
                onClick={() => void handleApplySelected(Array.from(selectedIds))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-xs font-black disabled:opacity-50"
              >
                اعمال انتخاب‌شده‌ها ({fmtFa(selectedIds.size)})
              </button>
            ) : null}
            {isOwner ? (
              <button
                type="button"
                disabled={clearing}
                onClick={() => void handleClearResolved()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 text-xs font-bold disabled:opacity-50"
                title="پاک‌کردن موارد اعمال‌شده یا ردشده از صف"
              >
                <Trash2 size={13} /> پاک‌سازی صف
              </button>
            ) : null}
          </div>
        </div>

        {filteredItems.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500 border border-dashed border-white/10 rounded-xl">
            هنوز موردی در این فیلتر ثبت نشده است. از بخش بالا یک اسکن هوشمند اجرا کنید.
          </div>
        ) : (
          <div className="space-y-2.5 max-h-[540px] overflow-y-auto">
            {filteredItems.map((item) => {
              const vMeta = VERDICT_META[item.verdict];
              const sMeta = STATUS_META[item.status];
              const edit = edits[item.id] || { fa: item.suggestedFa, en: item.suggestedEn };
              const isDirty = edit.fa !== item.suggestedFa || edit.en !== item.suggestedEn;
              const isSelected = selectedIds.has(item.id);
              const busy = savingItemId === item.id;

              return (
                <div
                  key={item.id}
                  className={`rounded-xl border p-3.5 space-y-2.5 ${
                    item.isExistingEnFake
                      ? 'bg-rose-500/[0.04] border-rose-500/30'
                      : 'bg-[var(--kh-bg-canvas)] border-white/10'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={item.status === 'applied'}
                        onChange={(e) => {
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(item.id);
                            else next.delete(item.id);
                            return next;
                          });
                        }}
                        className="rounded accent-teal-500"
                      />
                      <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-[10px] font-bold text-slate-300">
                        {SCOPE_META[item.scope].label}
                      </span>
                      <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${vMeta.cls}`}>
                        {item.isExistingEnFake ? <AlertTriangle size={10} className="inline ml-1" /> : null}
                        {vMeta.label}
                      </span>
                      <span className={`text-[10px] font-bold ${sMeta.cls}`}>{sMeta.label}</span>
                      {item.context ? (
                        <span className="text-[11px] text-slate-500 truncate max-w-[180px]">{item.context}</span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2 text-[10px] text-slate-500">
                      <span>اطمینان: {fmtFa(item.confidence)}٪</span>
                      <span className="font-mono" dir="ltr">{item.model}</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-slate-400">
                        <span>عنوان فارسی پیشنهادی</span>
                        <span className="text-slate-500 truncate max-w-[200px]">فعلی: {item.currentFa || '—'}</span>
                      </div>
                      <input
                        className={inputCls}
                        value={edit.fa}
                        onChange={(e) =>
                          setEdits((prev) => ({
                            ...prev,
                            [item.id]: { ...edit, fa: e.target.value },
                          }))
                        }
                        placeholder="عنوان فارسی..."
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-slate-400">
                        <span>عنوان انگلیسی پیشنهادی</span>
                        <span className={`truncate max-w-[200px] ${item.isExistingEnFake ? 'text-rose-300 font-bold' : 'text-slate-500'}`} dir="ltr">
                          فعلی: {item.currentEn || '—'}
                        </span>
                      </div>
                      <input
                        dir="ltr"
                        className={`${inputCls} text-left`}
                        value={edit.en}
                        onChange={(e) =>
                          setEdits((prev) => ({
                            ...prev,
                            [item.id]: { ...edit, en: e.target.value },
                          }))
                        }
                        placeholder="English title..."
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <p className="text-[11px] text-slate-400">{item.reason || '—'}</p>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isDirty ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void updateItem(item, { suggestedFa: edit.fa, suggestedEn: edit.en })}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 text-[11px] font-bold"
                        >
                          <Save size={12} /> ذخیره ویرایش
                        </button>
                      ) : null}
                      {item.status !== 'approved' && item.status !== 'applied' ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void updateItem(item, {
                              suggestedFa: edit.fa,
                              suggestedEn: edit.en,
                              status: 'approved',
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-500/15 hover:bg-teal-500/25 text-teal-300 text-[11px] font-bold"
                        >
                          <Check size={12} /> تأیید
                        </button>
                      ) : null}
                      {item.status !== 'rejected' && item.status !== 'applied' ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void updateItem(item, { status: 'rejected' })}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-slate-400 text-[11px] font-bold"
                        >
                          <X size={12} /> رد
                        </button>
                      ) : null}
                      {isOwner && item.status !== 'applied' && item.status !== 'rejected' ? (
                        <button
                          type="button"
                          disabled={applying || busy}
                          onClick={async () => {
                            if (isDirty) {
                              await updateItem(item, { suggestedFa: edit.fa, suggestedEn: edit.en });
                            }
                            await handleApplySelected([item.id]);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-[11px] font-black disabled:opacity-50"
                        >
                          اعمال روی سایت
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
