import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Plug,
  PlugZap,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  Wifi,
} from 'lucide-react';

import { readAdminErrorMessage } from '../../lib/adminFetch';

type VpnPingResult = {
  ok: boolean;
  testedAt: number;
  host: string;
  port: number;
  resolvedIp?: string;
  probes: number;
  succeeded: number;
  lossPct: number;
  minMs?: number;
  avgMs?: number;
  maxMs?: number;
  jitterMs?: number;
  error?: string;
};

type VpnProfile = {
  id: string;
  name: string;
  protocol: 'vless' | 'vmess' | 'trojan' | 'ss' | 'xray-json';
  host: string;
  port: number;
  network: string;
  security: string;
  sni?: string;
  secretMasked: string;
  hasCustomOutbound: boolean;
  createdAt: number;
  lastPing?: VpnPingResult;
};

type VpnRoutingSettings = {
  routeAiApis: boolean;
  routeMessagingBots: boolean;
  routeExternalFetches: boolean;
  customProxyUrl?: string;
};

type VpnStatus = {
  xrayInstalled: boolean;
  xrayPath: string | null;
  xrayVersion: string | null;
  xrayRunning: boolean;
  localSocksUrl: string | null;
  localHttpUrl: string | null;
  activeProfileId: string | null;
  activeProxyEffectiveUrl: string | null;
  scopeNotice: string;
  lastError: string | null;
};

const PROTO_LABEL: Record<string, string> = {
  vless: 'VLESS',
  vmess: 'VMess',
  trojan: 'Trojan',
  ss: 'Shadowsocks',
  'xray-json': 'Xray JSON',
};

function fmtMs(v?: number): string {
  return typeof v === 'number' ? `${v.toLocaleString('fa-IR')} ms` : '—';
}

async function parseVpnJsonResponse<T extends { error?: string; message?: string }>(
  res: Response,
  fallbackError: string,
): Promise<T> {
  const contentType = String(res.headers.get('content-type') || '').toLowerCase();
  const rawText = await res.text();
  const trimmed = rawText.trim();

  if (trimmed && (contentType.includes('application/json') || trimmed.startsWith('{') || trimmed.startsWith('['))) {
    let parsed: T | null = null;
    try {
      parsed = JSON.parse(trimmed) as T;
    } catch {
      parsed = null;
    }
    if (parsed !== null) {
      if (!res.ok) {
        throw new Error(parsed.error || parsed.message || `${fallbackError} (HTTP ${res.status})`);
      }
      return parsed;
    }
  }

  if (!res.ok) {
    if (res.status === 404) {
      throw new Error('مسیر سرویس VPN روی سرور فعال نیست یا سرور هنوز پس از بروزرسانی ری‌استارت نشده است (HTTP 404).');
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new Error(`سرور یا پراکسی میانی هنگام اتصال Xray پاسخ معتبری برنگرداند (HTTP ${res.status}).`);
    }
    // Reuse shared admin error helper logic via synthetic response if status is 401/403/405/etc.
    const msg = await readAdminErrorMessage(
      new Response(rawText, { status: res.status, headers: res.headers }),
      fallbackError,
    );
    throw new Error(msg);
  }

  throw new Error(
    `${fallbackError} (پاسخ غیرمنتظره از سرور${trimmed.startsWith('<') ? ' — صفحه HTML به جای JSON دریافت شد' : ''})`,
  );
}

export function AdminVpnPanel({
  adminFetch,
  isOwner,
}: {
  adminFetch: (input: string, init?: RequestInit) => Promise<Response>;
  isOwner: boolean;
}) {
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<VpnStatus | null>(null);
  const [profiles, setProfiles] = useState<VpnProfile[]>([]);
  const [routing, setRouting] = useState<VpnRoutingSettings>({
    routeAiApis: true,
    routeMessagingBots: true,
    routeExternalFetches: false,
    customProxyUrl: '',
  });

  const [configInput, setConfigInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [preview, setPreview] = useState<VpnProfile | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err' | 'warn'; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/vpn/status');
      const data = await parseVpnJsonResponse<{
        status?: VpnStatus | null;
        profiles?: VpnProfile[];
        routing?: Partial<VpnRoutingSettings>;
        error?: string;
        message?: string;
      }>(res, 'دریافت وضعیت VPN ناموفق بود.');
      setStatus(data.status || null);
      setProfiles(Array.isArray(data.profiles) ? data.profiles : []);
      if (data.routing) {
        setRouting({
          routeAiApis: Boolean(data.routing.routeAiApis),
          routeMessagingBots: Boolean(data.routing.routeMessagingBots),
          routeExternalFetches: Boolean(data.routing.routeExternalFetches),
          customProxyUrl: data.routing.customProxyUrl || '',
        });
      }
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'خطا در دریافت اطلاعات' });
    } finally {
      setLoading(false);
    }
  }, [adminFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const handlePreview = async () => {
    setNotice(null);
    setPreview(null);
    if (!configInput.trim()) return;
    setBusyId('preview');
    try {
      const res = await adminFetch('/api/admin/vpn/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: configInput.trim(), name: nameInput.trim() || undefined }),
      });
      const data = await parseVpnJsonResponse<{ preview?: VpnProfile | null; error?: string; message?: string }>(
        res,
        'کانفیگ معتبر نیست.',
      );
      setPreview(data.preview || null);
      setNotice({ kind: 'ok', text: 'ساختار کانفیگ بررسی شد و امن است.' });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'خطا در بررسی کانفیگ' });
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveProfile = async () => {
    setNotice(null);
    if (!configInput.trim()) return;
    setBusyId('add');
    try {
      const res = await adminFetch('/api/admin/vpn/profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: configInput.trim(), name: nameInput.trim() || undefined }),
      });
      const data = await parseVpnJsonResponse<{ profile?: VpnProfile; error?: string; message?: string }>(
        res,
        'ذخیره کانفیگ ناموفق بود.',
      );
      setConfigInput('');
      setNameInput('');
      setPreview(null);
      setNotice({ kind: 'ok', text: `پروفایل «${data.profile?.name || ''}» با موفقیت ذخیره شد.` });
      await load();
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'خطا در ذخیره' });
    } finally {
      setBusyId(null);
    }
  };

  const handlePing = async (id: string) => {
    setNotice(null);
    setBusyId(`ping:${id}`);
    try {
      const res = await adminFetch(`/api/admin/vpn/profiles/${encodeURIComponent(id)}/ping`, { method: 'POST' });
      const data = await parseVpnJsonResponse<{ ping?: VpnPingResult; error?: string; message?: string }>(
        res,
        'تست پینگ ناموفق بود.',
      );
      setProfiles((prev) => prev.map((p) => (p.id === id ? { ...p, lastPing: data.ping } : p)));
      if (data.ping?.ok) {
        setNotice({
          kind: 'ok',
          text: `پینگ واقعی TCP موفق: میانگین ${data.ping.avgMs}ms (موفق ${data.ping.succeeded}/${data.ping.probes})`,
        });
      } else {
        setNotice({ kind: 'warn', text: data.ping?.error || 'اتصال TCP به سرور برقرار نشد.' });
      }
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'خطا در تست پینگ' });
    } finally {
      setBusyId(null);
    }
  };

  const handleConnect = async (id: string) => {
    setNotice(null);
    setBusyId(`conn:${id}`);
    try {
      const res = await adminFetch('/api/admin/vpn/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId: id }),
      });
      const data = await parseVpnJsonResponse<{ status?: VpnStatus | null; error?: string; message?: string }>(
        res,
        'اتصال Xray ناموفق بود.',
      );
      setStatus(data.status || null);
      setNotice({ kind: 'ok', text: 'تانل Xray با موفقیت راه‌اندازی شد.' });
    } catch (err) {
      setNotice({ kind: 'warn', text: err instanceof Error ? err.message : 'اتصال برقرار نشد.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleDisconnect = async () => {
    setNotice(null);
    setBusyId('disconnect');
    try {
      const res = await adminFetch('/api/admin/vpn/disconnect', { method: 'POST' });
      const data = await parseVpnJsonResponse<{ status?: VpnStatus | null; error?: string; message?: string }>(
        res,
        'قطع اتصال ناموفق بود.',
      );
      setStatus(data.status || null);
      setNotice({ kind: 'ok', text: 'اتصال پراکسی متوقف شد.' });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'خطا در قطع اتصال' });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setNotice(null);
    setBusyId(`del:${id}`);
    try {
      const res = await adminFetch(`/api/admin/vpn/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await parseVpnJsonResponse<{ ok?: boolean; error?: string; message?: string }>(res, 'حذف ناموفق بود.');
      await load();
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'خطا در حذف' });
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveRouting = async () => {
    setNotice(null);
    setBusyId('routing');
    try {
      const res = await adminFetch('/api/admin/vpn/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(routing),
      });
      await parseVpnJsonResponse<{ ok?: boolean; routing?: VpnRoutingSettings; error?: string; message?: string }>(
        res,
        'ذخیره تنظیمات ناموفق بود.',
      );
      setNotice({ kind: 'ok', text: 'تنظیمات مسیردهی خروجی ذخیره شد.' });
      await load();
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات' });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5" dir="rtl">
      {/* Honest runtime banner */}
      <div className="rounded-xl border border-white/[0.08] bg-[var(--adm-bg-surface)] p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h3 className="flex items-center gap-2 text-sm font-bold text-white">
              <Shield size={16} className="text-[var(--kh-accent-hover)]" />
              مدیریت VPN و پراکسی خروجی سرور (Xray)
            </h3>
            <p className="text-xs text-slate-300 leading-relaxed max-w-3xl">
              {status?.scopeNotice ||
                'این پراکسی فقط ترافیک خروجی سرور (APIهای هوش مصنوعی، ربات‌ها و درخواست‌های خارجی) را عبور می‌دهد؛ ترافیک ورودی کاربران از سرور میزبان یا CDN دریافت می‌شود.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {status?.xrayRunning ? (
              <button
                type="button"
                disabled={!isOwner || busyId === 'disconnect'}
                onClick={() => void handleDisconnect()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/30 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
              >
                <PlugZap size={13} /> قطع اتصال
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/[0.08]"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              بروزرسانی
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <span
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-medium ${
              status?.xrayInstalled
                ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-200'
                : 'border-amber-400/25 bg-amber-500/10 text-amber-200'
            }`}
          >
            {status?.xrayInstalled ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />}
            {status?.xrayInstalled
              ? `هسته Xray نصب است (${status.xrayVersion || status.xrayPath})`
              : 'هسته Xray روی این سرور نصب نیست (تست پینگ واقعی TCP و اعتبارسنجی کانفیگ فعال است)'}
          </span>
          <span className="rounded-lg border border-white/[0.07] bg-black/25 px-2.5 py-1 text-slate-300">
            وضعیت تانل: {status?.xrayRunning ? 'متصل روی لوکال' : 'غیرفعال'}
          </span>
          {status?.activeProxyEffectiveUrl ? (
            <span className="rounded-lg border border-white/[0.07] bg-black/25 px-2.5 py-1 font-mono text-[11px] text-sky-200 kh-ltr">
              {status.activeProxyEffectiveUrl}
            </span>
          ) : null}
        </div>
        {status?.lastError ? (
          <p className="rounded-lg border border-amber-400/20 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
            {status.lastError}
          </p>
        ) : null}
      </div>

      {notice ? (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-medium ${
            notice.kind === 'ok'
              ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
              : notice.kind === 'warn'
                ? 'border-amber-400/30 bg-amber-500/10 text-amber-100'
                : 'border-rose-400/30 bg-rose-500/10 text-rose-200'
          }`}
        >
          {notice.text}
        </div>
      ) : null}

      {/* Add Config Box */}
      <div className="rounded-xl border border-white/[0.08] bg-[var(--adm-bg-surface)] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h4 className="flex items-center gap-2 text-xs font-bold text-white">
            <Plus size={14} className="text-[var(--kh-accent-hover)]" />
            افزودن کانفیگ جدید (VLESS / VMess / Trojan / Shadowsocks / Xray JSON)
          </h4>
          {!isOwner ? (
            <span className="text-[11px] text-amber-300">افزودن و اتصال فقط برای مالک اصلی فعال است</span>
          ) : null}
        </div>

        <div className="grid gap-2.5">
          <input
            type="text"
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            disabled={!isOwner}
            placeholder="نام دلخواه سرور (اختیاری — در غیر این‌صورت از خود لینک خوانده می‌شود)"
            className="w-full rounded-lg border border-white/10 bg-[var(--adm-bg-input)] px-3 py-2 text-xs text-white placeholder:text-slate-500 outline-none focus:border-[var(--kh-border-accent)]"
          />
          <textarea
            rows={4}
            value={configInput}
            onChange={(e) => {
              setConfigInput(e.target.value);
              setPreview(null);
            }}
            disabled={!isOwner}
            dir="ltr"
            placeholder={'vless://... یا vmess://... یا trojan://... یا ss://... یا JSON استاندارد Xray'}
            className="w-full rounded-lg border border-white/10 bg-[var(--adm-bg-input)] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-[var(--kh-border-accent)]"
          />
        </div>

        {preview ? (
          <div className="rounded-lg border border-emerald-400/20 bg-emerald-500/[0.06] px-3 py-2 text-xs text-emerald-100">
            پیش‌نمایش ایمن: <strong>{preview.name}</strong> · {PROTO_LABEL[preview.protocol]} ·{' '}
            <span className="font-mono kh-ltr">{preview.host}:{preview.port}</span> · شبکه: {preview.network} · امنیت:{' '}
            {preview.security} · کلید: <span className="font-mono kh-ltr">{preview.secretMasked}</span>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!isOwner || !configInput.trim() || busyId === 'preview'}
            onClick={() => void handlePreview()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.05] px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/[0.1] disabled:opacity-50"
          >
            {busyId === 'preview' ? <Loader2 size={13} className="animate-spin" /> : <Shield size={13} />}
            اعتبارسنجی و بررسی امنیت
          </button>
          <button
            type="button"
            disabled={!isOwner || !configInput.trim() || busyId === 'add'}
            onClick={() => void handleSaveProfile()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--kh-accent)] px-4 py-2 text-xs font-bold text-white hover:bg-[var(--kh-accent-hover)] disabled:opacity-50"
          >
            {busyId === 'add' ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
            ذخیره در لیست سرورها
          </button>
        </div>
      </div>

      {/* Saved Profiles */}
      <div className="rounded-xl border border-white/[0.08] bg-[var(--adm-bg-surface)] overflow-hidden">
        <div className="border-b border-white/[0.06] px-4 py-3 flex items-center justify-between">
          <h4 className="flex items-center gap-2 text-xs font-bold text-white">
            <Wifi size={14} className="text-sky-300" />
            سرورهای ذخیره‌شده ({profiles.length.toLocaleString('fa-IR')})
          </h4>
        </div>

        {loading && profiles.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-400">
            <Loader2 size={15} className="animate-spin" /> در حال بارگذاری…
          </div>
        ) : profiles.length === 0 ? (
          <p className="py-10 text-center text-xs text-slate-400">
            هنوز هیچ کانفیگ VPN اضافه نشده است. لینک یا JSON معتبر را در کادر بالا وارد کنید.
          </p>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {profiles.map((p) => {
              const isActive = status?.xrayRunning && status.activeProfileId === p.id;
              return (
                <div key={p.id} className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-4">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-xs text-white">{p.name}</span>
                      <span className="rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] font-semibold text-indigo-200">
                        {PROTO_LABEL[p.protocol] || p.protocol}
                      </span>
                      {isActive ? (
                        <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                          متصل
                        </span>
                      ) : null}
                    </div>
                    <p className="text-[11px] text-slate-400 font-mono kh-ltr text-right">
                      {p.host}:{p.port} · {p.network}/{p.security} · {p.secretMasked}
                    </p>
                    {p.lastPing ? (
                      <p
                        className={`text-[11px] kh-num ${
                          p.lastPing.ok ? 'text-emerald-300' : 'text-amber-300'
                        }`}
                      >
                        {p.lastPing.ok
                          ? `پینگ TCP: کمترین ${fmtMs(p.lastPing.minMs)} · میانگین ${fmtMs(p.lastPing.avgMs)} · بیشترین ${fmtMs(p.lastPing.maxMs)} · جیتر ${fmtMs(p.lastPing.jitterMs)} · اتلاف ${p.lastPing.lossPct.toLocaleString('fa-IR')}٪`
                          : `تست ناموفق: ${p.lastPing.error || 'بدون پاسخ'}`}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busyId === `ping:${p.id}`}
                      onClick={() => void handlePing(p.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/25 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/20 disabled:opacity-50"
                    >
                      {busyId === `ping:${p.id}` ? <Loader2 size={13} className="animate-spin" /> : <Activity size={13} />}
                      تست پینگ
                    </button>
                    <button
                      type="button"
                      disabled={!isOwner || busyId === `conn:${p.id}` || !status?.xrayInstalled}
                      title={!status?.xrayInstalled ? 'برای اتصال کامل نیاز به نصب هسته Xray روی سرور است' : 'فعال‌سازی تانل'}
                      onClick={() => void handleConnect(p.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/25 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-45"
                    >
                      {busyId === `conn:${p.id}` ? <Loader2 size={13} className="animate-spin" /> : <Plug size={13} />}
                      اتصال
                    </button>
                    <button
                      type="button"
                      disabled={!isOwner || busyId === `del:${p.id}`}
                      onClick={() => void handleDelete(p.id)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-400/20 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20 disabled:opacity-45"
                      title="حذف پروفایل"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Outbound Routing Settings */}
      <div className="rounded-xl border border-white/[0.08] bg-[var(--adm-bg-surface)] p-4 space-y-3">
        <h4 className="text-xs font-bold text-white">تنظیمات مسیردهی خروجی سرور</h4>
        <div className="grid gap-2 sm:grid-cols-3 text-xs">
          <label className="flex items-center gap-2 rounded-lg border border-white/[0.07] bg-black/20 px-3 py-2 cursor-pointer">
            <input
              type="checkbox"
              disabled={!isOwner}
              checked={routing.routeAiApis}
              onChange={(e) => setRouting((r) => ({ ...r, routeAiApis: e.target.checked }))}
            />
            <span>APIهای هوش مصنوعی (Gemini / OpenAI)</span>
          </label>
          <label className="flex items-center gap-2 rounded-lg border border-white/[0.07] bg-black/20 px-3 py-2 cursor-pointer">
            <input
              type="checkbox"
              disabled={!isOwner}
              checked={routing.routeMessagingBots}
              onChange={(e) => setRouting((r) => ({ ...r, routeMessagingBots: e.target.checked }))}
            />
            <span>ربات تلگرام و ایتا</span>
          </label>
          <label className="flex items-center gap-2 rounded-lg border border-white/[0.07] bg-black/20 px-3 py-2 cursor-pointer">
            <input
              type="checkbox"
              disabled={!isOwner}
              checked={routing.routeExternalFetches}
              onChange={(e) => setRouting((r) => ({ ...r, routeExternalFetches: e.target.checked }))}
            />
            <span>سایر درخواست‌های خارجی</span>
          </label>
        </div>
        <div className="space-y-1.5">
          <label className="block text-[11px] text-slate-400">
            نشانی پراکسی خارجی دلخواه (اختیاری — مثلاً اگر Xray روی سرویس جداگانه‌ای اجرا می‌شود)
          </label>
          <input
            type="text"
            dir="ltr"
            disabled={!isOwner}
            value={routing.customProxyUrl || ''}
            onChange={(e) => setRouting((r) => ({ ...r, customProxyUrl: e.target.value }))}
            placeholder="http://127.0.0.1:10809 یا socks5://127.0.0.1:10808"
            className="w-full rounded-lg border border-white/10 bg-[var(--adm-bg-input)] px-3 py-2 font-mono text-xs text-white placeholder:text-slate-500 outline-none focus:border-[var(--kh-border-accent)]"
          />
        </div>
        <button
          type="button"
          disabled={!isOwner || busyId === 'routing'}
          onClick={() => void handleSaveRouting()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/15 disabled:opacity-50"
        >
          {busyId === 'routing' ? <Loader2 size={13} className="animate-spin" /> : null}
          ذخیره تنظیمات مسیردهی
        </button>
      </div>
    </div>
  );
}
