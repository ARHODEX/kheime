import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  RefreshCw,
  RotateCcw,
  Save,
  Smartphone,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  AdminButton,
  AdminSection,
  adminInputClass,
  adminTextareaClass,
} from './ui/AdminPrimitives';

type AdminFetchFn = (input: string, init?: RequestInit) => Promise<Response>;

interface AppDeepLinksConfigDto {
  version: 1;
  androidPackageName: string;
  androidSha256Fingerprints: string[];
  iosTeamId: string;
  iosBundleId: string;
  iosExtraAppIds: string[];
  linkPaths: string[];
  canonicalShareOrigin: string;
  updatedAt: number;
  updatedBy?: string;
}

interface LiveProbeItem {
  path: string;
  ok: boolean;
  status: number;
  redirected: boolean;
  contentType: string;
  validJson: boolean;
  error?: string;
}

const DEFAULT_PATHS = ['/s/*', '/track/*', '/playlist/*', '/album/*', '/artist/*'];

function normalizeShaPreview(rawText: string): { valid: string[]; invalid: string[] } {
  const valid: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  const lines = rawText
    .split(/[\r\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const line of lines) {
    if (line.startsWith('#') || line.startsWith('//')) continue;
    const upper = line.toUpperCase();
    if (/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(upper)) {
      if (!seen.has(upper)) {
        seen.add(upper);
        valid.push(upper);
      }
      continue;
    }
    const stripped = upper.replace(/[:\s-]/g, '');
    if (/^[0-9A-F]{64}$/.test(stripped)) {
      const pairs: string[] = [];
      for (let i = 0; i < 64; i += 2) pairs.push(stripped.slice(i, i + 2));
      const formatted = pairs.join(':');
      if (!seen.has(formatted)) {
        seen.add(formatted);
        valid.push(formatted);
      }
      continue;
    }
    invalid.push(line);
  }
  return { valid, invalid };
}

export function AdminDeepLinksSection({ adminFetch }: { adminFetch: AdminFetchFn }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);

  const [androidPackageName, setAndroidPackageName] = useState('com.khime.app');
  const [fingerprintsText, setFingerprintsText] = useState('');
  const [iosTeamId, setIosTeamId] = useState('7YM2XL68J7');
  const [iosBundleId, setIosBundleId] = useState('com.khime.app');
  const [iosExtraAppIdsText, setIosExtraAppIdsText] = useState('');
  const [linkPathsText, setLinkPathsText] = useState(DEFAULT_PATHS.join('\n'));
  const [canonicalShareOrigin, setCanonicalShareOrigin] = useState('');
  const [updatedAt, setUpdatedAt] = useState<number>(0);
  const [updatedBy, setUpdatedBy] = useState<string>('');

  const [previewTab, setPreviewTab] = useState<'assetlinks' | 'aasa'>('assetlinks');
  const [probeResults, setProbeResults] = useState<LiveProbeItem[] | null>(null);

  const applyConfigToForm = useCallback((cfg: AppDeepLinksConfigDto) => {
    setAndroidPackageName(cfg.androidPackageName || 'com.khime.app');
    setFingerprintsText((cfg.androidSha256Fingerprints || []).join('\n'));
    setIosTeamId(cfg.iosTeamId || '7YM2XL68J7');
    setIosBundleId(cfg.iosBundleId || 'com.khime.app');
    setIosExtraAppIdsText((cfg.iosExtraAppIds || []).join('\n'));
    setLinkPathsText((cfg.linkPaths?.length ? cfg.linkPaths : DEFAULT_PATHS).join('\n'));
    setCanonicalShareOrigin(cfg.canonicalShareOrigin || '');
    setUpdatedAt(Number(cfg.updatedAt || 0));
    setUpdatedBy(cfg.updatedBy || '');
  }, []);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/app-deep-links');
      if (!res.ok) throw new Error('load_failed');
      const data = await res.json();
      if (data?.config) applyConfigToForm(data.config);
    } catch {
      toast.error('خطا در دریافت تنظیمات لینک مستقیم اپلیکیشن');
    } finally {
      setLoading(false);
    }
  }, [adminFetch, applyConfigToForm]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const parsedFingerprints = useMemo(
    () => normalizeShaPreview(fingerprintsText),
    [fingerprintsText],
  );

  const parsedPaths = useMemo(
    () =>
      linkPathsText
        .split(/[\r\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    [linkPathsText],
  );

  const parsedExtraAppIds = useMemo(
    () =>
      iosExtraAppIdsText
        .split(/[\r\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    [iosExtraAppIdsText],
  );

  const liveAssetLinksJson = useMemo(() => {
    const payload = [
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: androidPackageName.trim() || 'com.khime.app',
          sha256_cert_fingerprints: parsedFingerprints.valid,
        },
      },
    ];
    return JSON.stringify(payload, null, 2);
  }, [androidPackageName, parsedFingerprints.valid]);

  const liveAasaJson = useMemo(() => {
    const team = iosTeamId.trim().toUpperCase();
    const bundle = iosBundleId.trim();
    const primary = team && bundle ? `${team}.${bundle}` : bundle;
    const appIDs = Array.from(new Set([primary, ...parsedExtraAppIds].filter(Boolean)));
    const components = (parsedPaths.length ? parsedPaths : DEFAULT_PATHS).map((p) => ({
      '/': p,
    }));
    return JSON.stringify(
      {
        applinks: {
          apps: [],
          details: appIDs.length ? [{ appIDs, components }] : [],
        },
      },
      null,
      2,
    );
  }, [iosTeamId, iosBundleId, parsedExtraAppIds, parsedPaths]);

  const activeJsonString = previewTab === 'assetlinks' ? liveAssetLinksJson : liveAasaJson;

  const handleSave = async () => {
    if (parsedFingerprints.invalid.length > 0) {
      toast.error(`فرمت اثر انگشت SHA-256 نامعتبر است: ${parsedFingerprints.invalid[0]}`);
      return;
    }
    setSaving(true);
    try {
      const res = await adminFetch('/api/admin/app-deep-links', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          androidPackageName: androidPackageName.trim(),
          androidSha256Fingerprints: parsedFingerprints.valid,
          iosTeamId: iosTeamId.trim().toUpperCase(),
          iosBundleId: iosBundleId.trim(),
          iosExtraAppIds: parsedExtraAppIds,
          linkPaths: parsedPaths,
          canonicalShareOrigin: canonicalShareOrigin.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.message || 'ذخیره تنظیمات لینک مستقیم ناموفق بود');
        return;
      }
      if (data?.config) applyConfigToForm(data.config);
      toast.success('فایل‌های assetlinks.json و apple-app-site-association با موفقیت به‌روزرسانی شدند');
    } catch {
      toast.error('خطای ارتباط با سرور هنگام ذخیره');
    } finally {
      setSaving(false);
    }
  };

  const runLiveProbe = async () => {
    setProbing(true);
    const targets = ['/.well-known/assetlinks.json', '/.well-known/apple-app-site-association'];
    try {
      const results: LiveProbeItem[] = await Promise.all(
        targets.map(async (p) => {
          try {
            const res = await fetch(p, {
              method: 'GET',
              cache: 'no-store',
              redirect: 'manual',
              headers: { Accept: 'application/json' },
            });
            const ct = res.headers.get('content-type') || '';
            const text = await res.text();
            let validJson = false;
            try {
              JSON.parse(text);
              validJson = true;
            } catch {
              validJson = false;
            }
            const isRedirect = res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400);
            const ok = res.status === 200 && !isRedirect && ct.toLowerCase().includes('application/json') && validJson;
            return {
              path: p,
              ok,
              status: res.status,
              redirected: isRedirect,
              contentType: ct || '—',
              validJson,
            };
          } catch (err) {
            return {
              path: p,
              ok: false,
              status: 0,
              redirected: false,
              contentType: '—',
              validJson: false,
              error: err instanceof Error ? err.message : 'Network error',
            };
          }
        }),
      );
      setProbeResults(results);
      if (results.every((r) => r.ok)) {
        toast.success('هر دو مسیر /.well-known با کد ۲۰۰ و خروجی JSON معتبر آماده هستند');
      } else {
        toast.warning('یکی از مسیرها هنوز کامل تایید نشد — جزئیات زیر فرم را بررسی کنید');
      }
    } finally {
      setProbing(false);
    }
  };

  const handleCopyPreview = async () => {
    try {
      await navigator.clipboard.writeText(activeJsonString);
      toast.success('محتوای JSON کپی شد');
    } catch {
      toast.error('امکان کپی به کلیپ‌بورد نبود');
    }
  };

  const handleResetDefaults = () => {
    setAndroidPackageName('com.khime.app');
    setIosTeamId('7YM2XL68J7');
    setIosBundleId('com.khime.app');
    setLinkPathsText(DEFAULT_PATHS.join('\n'));
    toast.info('مقادیر پیش‌فرض خیمه بازگردانی شدند — برای اعمال روی سرور ذخیره کنید.');
  };

  return (
    <AdminSection
      title="لینک‌های مستقیم اپلیکیشن (Deep Links & .well-known)"
      description="تنظیم اثر انگشت اندروید و شناسه‌های iOS برای باز شدن خودکار لینک‌های اشتراک در اپ خیمه بدون نیاز به تغییر کد یا ریستارت سرور."
      actions={
        <div className="flex items-center gap-2">
          <AdminButton
            size="sm"
            variant="ghost"
            onClick={() => void loadConfig()}
            disabled={loading || saving}
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden />
            بارگذاری مجدد
          </AdminButton>
          <AdminButton
            size="sm"
            variant="secondary"
            onClick={() => void runLiveProbe()}
            disabled={probing}
          >
            <Link2 size={14} aria-hidden />
            {probing ? 'در حال بررسی…' : 'تست زنده'}
          </AdminButton>
        </div>
      }
    >
      <div className="space-y-6">
        {/* Android Section */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Smartphone size={15} className="text-[var(--kh-accent)]" aria-hidden />
              <h4 className="text-[13px] font-bold text-[var(--kh-text-primary)]">
                اندروید — Digital Asset Links
              </h4>
            </div>
            <a
              href="/.well-known/assetlinks.json"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-mono text-[var(--kh-accent)] hover:underline kh-ltr"
            >
              /.well-known/assetlinks.json
              <ExternalLink size={12} aria-hidden />
            </a>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">
                نام پکیج اندروید (<span className="font-mono kh-ltr">package_name</span>)
              </label>
              <input
                type="text"
                value={androidPackageName}
                onChange={(e) => setAndroidPackageName(e.target.value)}
                placeholder="com.khime.app"
                className={`${adminInputClass} font-mono kh-ltr`}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">
                دامنه اصلی اشتراک‌گذاری (اختیاری)
              </label>
              <input
                type="url"
                value={canonicalShareOrigin}
                onChange={(e) => setCanonicalShareOrigin(e.target.value)}
                placeholder="https://web.khime.app"
                className={`${adminInputClass} font-mono kh-ltr`}
              />
              <p className="mt-1 text-[11px] text-[var(--kh-text-muted)]">
                در صورت خالی ماندن، به‌طور خودکار از دامنه فعال درخواست استفاده می‌شود.
              </p>
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label className="text-xs font-medium text-[var(--kh-text-secondary)]">
                اثر انگشت‌های SHA-256 امضای اندروید (هر کلید در یک خط)
              </label>
              <span className="text-[11px] kh-num text-[var(--kh-text-muted)]">
                {parsedFingerprints.valid.length.toLocaleString('fa-IR')} اثر انگشت معتبر
              </span>
            </div>
            <textarea
              rows={3}
              value={fingerprintsText}
              onChange={(e) => setFingerprintsText(e.target.value)}
              placeholder={'AA:BB:CC:DD:... (Google Play App Signing SHA-256)\n11:22:33:44:... (اختیاری: Upload / Debug Key)'}
              className={`${adminTextareaClass} font-mono text-xs kh-ltr`}
            />
            {parsedFingerprints.invalid.length > 0 ? (
              <p className="mt-1.5 flex items-center gap-1.5 text-xs text-amber-300">
                <AlertTriangle size={14} className="shrink-0" aria-hidden />
                <span>
                  فرمت نادرست در خط: <code className="font-mono kh-ltr">{parsedFingerprints.invalid[0]}</code> (باید ۶۴ کاراکتر هگز با یا بدون <code className="kh-ltr">:</code> باشد).
                </span>
              </p>
            ) : parsedFingerprints.valid.length === 0 ? (
              <p className="mt-1.5 text-xs text-amber-300/90">
                هنوز اثر انگشت SHA-256 از تیم موبایل (Google Play Console ← App signing) وارد نشده است؛ تا زمان ثبت، آرایه خالی با وضعیت ۲۰۰ سرو می‌شود.
              </p>
            ) : null}
          </div>
        </div>

        {/* iOS Section */}
        <div className="pt-5 border-t border-[var(--kh-border-subtle)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Smartphone size={15} className="text-[var(--kh-accent)]" aria-hidden />
              <h4 className="text-[13px] font-bold text-[var(--kh-text-primary)]">
                iOS — Universal Links (بدون پسوند json.)
              </h4>
            </div>
            <a
              href="/.well-known/apple-app-site-association"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-mono text-[var(--kh-accent)] hover:underline kh-ltr"
            >
              /.well-known/apple-app-site-association
              <ExternalLink size={12} aria-hidden />
            </a>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">
                Apple Team ID
              </label>
              <input
                type="text"
                value={iosTeamId}
                onChange={(e) => setIosTeamId(e.target.value.toUpperCase())}
                placeholder="7YM2XL68J7"
                maxLength={10}
                className={`${adminInputClass} font-mono uppercase kh-ltr`}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">
                iOS Bundle ID
              </label>
              <input
                type="text"
                value={iosBundleId}
                onChange={(e) => setIosBundleId(e.target.value)}
                placeholder="com.khime.app"
                className={`${adminInputClass} font-mono kh-ltr`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">
                مسیرهای مجاز بازشدن در اپ (<span className="font-mono kh-ltr">components</span>)
              </label>
              <textarea
                rows={4}
                value={linkPathsText}
                onChange={(e) => setLinkPathsText(e.target.value)}
                placeholder={'/s/*\n/track/*\n/playlist/*\n/album/*\n/artist/*'}
                className={`${adminTextareaClass} font-mono text-xs kh-ltr`}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">
                سایر App IDهای iOS (اختیاری، هر مورد یک خط)
              </label>
              <textarea
                rows={4}
                value={iosExtraAppIdsText}
                onChange={(e) => setIosExtraAppIdsText(e.target.value)}
                placeholder="TEAMID1234.com.khime.app.staging"
                className={`${adminTextareaClass} font-mono text-xs kh-ltr`}
              />
              <p className="mt-1 text-[11px] text-[var(--kh-text-muted)]">
                App ID اصلی به‌صورت خودکار به‌شکل{' '}
                <code className="font-mono text-[var(--kh-text-secondary)] kh-ltr">
                  {iosTeamId || '7YM2XL68J7'}.{iosBundleId || 'com.khime.app'}
                </code>{' '}
                ساخته می‌شود.
              </p>
            </div>
          </div>
        </div>

        {/* Action Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="flex flex-wrap items-center gap-2">
            <AdminButton
              variant="primary"
              disabled={saving || loading}
              onClick={() => void handleSave()}
            >
              <Save size={15} aria-hidden />
              {saving ? 'در حال ذخیره و انتشار…' : 'ذخیره و انتشار در .well-known'}
            </AdminButton>
            <AdminButton
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={handleResetDefaults}
            >
              <RotateCcw size={14} aria-hidden />
              پیش‌فرض‌های خیمه
            </AdminButton>
          </div>
          {updatedAt > 0 ? (
            <span className="text-xs text-[var(--kh-text-muted)] kh-num">
              آخرین تغییر: {new Date(updatedAt).toLocaleString('fa-IR')}
              {updatedBy ? ` · توسط ${updatedBy}` : ''}
            </span>
          ) : null}
        </div>

        {/* Live Probe Results */}
        {probeResults ? (
          <div className="pt-4 border-t border-[var(--kh-border-subtle)] space-y-2">
            <p className="text-xs font-semibold text-[var(--kh-text-secondary)]">نتیجه بررسی زنده سرور:</p>
            <div className="space-y-1.5">
              {probeResults.map((r) => (
                <div
                  key={r.path}
                  className="flex flex-wrap items-center justify-between gap-2 text-xs py-1.5 border-b border-[var(--kh-border-subtle)] last:border-b-0"
                >
                  <div className="flex items-center gap-2">
                    {r.ok ? (
                      <CheckCircle2 size={14} className="text-emerald-400 shrink-0" aria-hidden />
                    ) : (
                      <AlertTriangle size={14} className="text-amber-300 shrink-0" aria-hidden />
                    )}
                    <span className="font-mono text-[var(--kh-text-primary)] kh-ltr">{r.path}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--kh-text-muted)] font-mono kh-ltr kh-num">
                    <span>HTTP {r.status || 'ERR'}</span>
                    <span>·</span>
                    <span>{r.redirected ? 'Redirected!' : 'No redirect'}</span>
                    <span>·</span>
                    <span>{r.contentType}</span>
                    <span>·</span>
                    <span>{r.validJson ? 'Valid JSON' : r.error || 'Invalid JSON'}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* Live JSON Preview */}
        <div className="pt-4 border-t border-[var(--kh-border-subtle)] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 rounded-[var(--kh-radius-md)] bg-[var(--adm-bg-input)] border border-[var(--kh-border-subtle)]">
              <button
                type="button"
                onClick={() => setPreviewTab('assetlinks')}
                className={`px-3 py-1 text-xs font-mono rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 kh-ltr ${
                  previewTab === 'assetlinks'
                    ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] font-bold'
                    : 'text-[var(--kh-text-secondary)] hover:text-[var(--kh-text-primary)]'
                }`}
              >
                assetlinks.json
              </button>
              <button
                type="button"
                onClick={() => setPreviewTab('aasa')}
                className={`px-3 py-1 text-xs font-mono rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 kh-ltr ${
                  previewTab === 'aasa'
                    ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] font-bold'
                    : 'text-[var(--kh-text-secondary)] hover:text-[var(--kh-text-primary)]'
                }`}
              >
                apple-app-site-association
              </button>
            </div>

            <AdminButton size="sm" variant="ghost" onClick={() => void handleCopyPreview()}>
              <Copy size={13} aria-hidden />
              کپی JSON
            </AdminButton>
          </div>

          <pre className="kh-ltr text-left font-mono text-xs leading-5 overflow-x-auto rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-black/30 p-3.5 text-[var(--kh-text-primary)]">
            {activeJsonString}
          </pre>
        </div>
      </div>
    </AdminSection>
  );
}
