import React, { useState, useEffect } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  AdminButton,
  AdminEmptyState,
  AdminLoadingState,
  AdminPageHeader,
  AdminSection,
  AdminStatStrip,
} from './admin/ui/AdminPrimitives';

function formatGiB(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '۰ گیگابایت';
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export default function Monitoring() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);

  const fetchData = async () => {
    try {
      const res = await fetch('/api/admin/monitoring');
      if (res.ok) {
        const json = await res.json();
        setData(json);
        setFetchedAt(Date.now());
      }
    } catch (err) {
      console.error('Failed to fetch monitoring data', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchData();
    const interval = setInterval(fetchData, 20000);
    return () => clearInterval(interval);
  }, []);

  const mem = data?.mem;
  const usedBytes = mem?.active ?? mem?.used ?? 0;
  const totalBytes = mem?.total ?? 0;
  const ramPct = usedBytes && totalBytes ? Math.round((usedBytes / totalBytes) * 100) : 0;
  const ramHint =
    totalBytes > 0 ? (
      <>
        <span className="kh-ltr inline-block">{formatGiB(usedBytes)}</span> از{' '}
        <span className="kh-ltr inline-block">{formatGiB(totalBytes)}</span>
      </>
    ) : undefined;

  if (loading && !data) {
    return (
      <div className="max-w-[1440px] mx-auto">
        <AdminSection>
          <AdminLoadingState label="در حال بارگذاری داده‌های پایش…" />
        </AdminSection>
      </div>
    );
  }

  return (
    <div className="max-w-[1440px] mx-auto space-y-6" dir="rtl">
      <AdminPageHeader
        title="نظارت سرور"
        description="پایش لحظه‌ای منابع سخت‌افزاری، شبکه و فرایندهای پرمصرف حافظه"
        meta={
          fetchedAt
            ? `آخرین نمونه: ${new Date(fetchedAt).toLocaleString('fa-IR', { dateStyle: 'medium', timeStyle: 'medium' })}`
            : undefined
        }
        actions={
          <AdminButton variant="secondary" size="sm" onClick={() => void fetchData()}>
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden />
            به‌روزرسانی
          </AdminButton>
        }
      />

      <AdminStatStrip
        cols={4}
        items={[
          {
            label: 'بار پردازنده (CPU)',
            value: `${Math.round(data?.cpu?.currentLoad || 0).toLocaleString('fa-IR')}٪`,
            tone: (data?.cpu?.currentLoad || 0) > 85 ? 'danger' : (data?.cpu?.currentLoad || 0) > 65 ? 'warning' : 'default',
          },
          {
            label: 'مصرف حافظه (RAM)',
            value: `${ramPct.toLocaleString('fa-IR')}٪`,
            hint: ramHint,
            tone: ramPct > 85 ? 'danger' : ramPct > 70 ? 'warning' : 'default',
          },
          {
            label: 'فضای دیسک',
            value: `${data?.fsSize?.[0] ? Math.round(data.fsSize[0].use).toLocaleString('fa-IR') : '۰'}٪`,
          },
          {
            label: 'ورودی شبکه',
            value: (
              <span className="kh-ltr inline-block">
                {data?.network?.[0] ? Math.round(data.network[0].rx_sec / 1024).toLocaleString('fa-IR') : '۰'} KB/s
              </span>
            ),
            tone: 'accent',
          },
        ]}
      />

      <AdminSection title="پرمصرف‌ترین فرایندها (حافظه)" noPadding>
        {data?.topMemProcesses?.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="admin-stack w-full text-right">
              <thead>
                <tr className="text-[var(--kh-text-muted)] text-xs bg-black/20 border-b border-[var(--kh-border-subtle)]">
                  <th className="py-2.5 px-5">نام فرایند</th>
                  <th className="py-2.5 px-5">پورت</th>
                  <th className="py-2.5 px-5">رم (٪)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--kh-border-subtle)]">
                {data.topMemProcesses.map((p: any, i: number) => (
                  <tr key={i} className="hover:bg-white/[0.02] transition-colors">
                    <td className="py-3 px-5 text-[13px] font-semibold text-[var(--kh-text-primary)]" data-label="نام">
                      {p.name}
                    </td>
                    <td className="py-3 px-5 font-mono text-xs text-[var(--kh-text-muted)] kh-ltr" data-label="پورت">
                      {p.port}
                    </td>
                    <td className="py-3 px-5 font-mono text-xs text-[var(--kh-text-primary)] kh-num" data-label="رم ٪">
                      {p.mem ? p.mem.toFixed(1) : '0.0'}٪
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <AdminEmptyState title="داده‌ای برای فرایندها ثبت نشده" />
        )}
      </AdminSection>

      <AdminSection title="ظرفیت تقریبی">
        <p className="text-[13px] text-[var(--kh-text-secondary)] leading-7 max-w-3xl">
          یک فرایند Node + Socket.IO روی سرور کوچک (۲ هسته و ۲ تا ۴ گیگابایت رم) معمولاً چند{' '}
          <span className="text-[var(--kh-text-primary)] font-semibold">صد</span> شنونده همزمان با بار سبک را پشتیبانی می‌کند.
          نزدیک <span className="text-[var(--kh-text-primary)] font-semibold">۱ تا ۲ هزار</span> اتصال همزمان معمولاً نیازمند پروفایل،
          بهینه‌سازی و مقیاس افقی است. هنگام تست بار، مصرف رم و جدول فرایندها را پایش کنید.
        </p>
      </AdminSection>
    </div>
  );
}
