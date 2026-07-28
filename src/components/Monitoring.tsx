import React, { useState, useEffect } from 'react';
import { Activity, Cpu, HardDrive, Network, RefreshCw } from 'lucide-react';

function formatGiB(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '۰ گیگابایت';
  return `${(bytes / 1024 ** 3).toFixed(2)} گیگابایت`;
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
  const ramPct =
    usedBytes && totalBytes ? Math.round((usedBytes / totalBytes) * 100) : 0;
  const ramLabel =
    totalBytes > 0
      ? `${ramPct.toLocaleString('fa-IR')}٪ · ${formatGiB(usedBytes)} از ${formatGiB(totalBytes)}`
      : `${ramPct.toLocaleString('fa-IR')}٪`;

  if (loading && !data) {
    return <div className="text-slate-500 italic">در حال بارگذاری داده‌های پایش…</div>;
  }

  return (
    <div className="space-y-6" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-500">
        <span>
          آخرین نمونه:{' '}
          <span className="font-mono text-slate-300">
            {fetchedAt
              ? new Date(fetchedAt).toLocaleString('fa-IR', { dateStyle: 'medium', timeStyle: 'medium' })
              : '—'}
          </span>
        </span>
        <button
          type="button"
          onClick={() => void fetchData()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-bold text-slate-300 hover:bg-white/5"
        >
          <RefreshCw size={14} /> به‌روزرسانی
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <StatCard title="بار CPU" value={`${Math.round(data?.cpu?.currentLoad || 0).toLocaleString('fa-IR')}٪`} icon={<Cpu />} />
        <StatCard title="رم" value={ramLabel} icon={<Activity />} />
        <StatCard
          title="فضای دیسک"
          value={`${data?.fsSize?.[0] ? Math.round(data.fsSize[0].use).toLocaleString('fa-IR') : 0}٪`}
          icon={<HardDrive />}
        />
        <StatCard
          title="ورودی شبکه"
          value={`${data?.network?.[0] ? Math.round(data.network[0].rx_sec / 1024).toLocaleString('fa-IR') : 0} کیلوبایت/ث`}
          icon={<Network />}
        />
      </div>

      <div className="bg-[#1e293b] p-6 rounded-2xl border border-white/5 shadow-xl">
        <h3 className="text-lg font-black text-white mb-2">ظرفیت تقریبی (غیر الزام‌آور)</h3>
        <p className="text-sm text-slate-400 leading-relaxed max-w-3xl">
          یک فرایند Node + Socket.IO روی VPS کوچک (مثلاً ۲ هسته و ۲–۴ گیگابایت رم) معمولاً چند{' '}
          <span className="text-slate-200 font-semibold">صد</span> شنونده همزمان با بار سبک را تحمل می‌کند.
          نزدیک{' '}
          <span className="text-slate-200 font-semibold">۱ تا ۲ هزار</span> اتصال همزمان معمولاً نیاز به
          پروفایل، تنظیم و مقیاس افقی دارد. این فقط تخمین بتا است — کارت رم و جدول فرایندها را هنگام
          تست بار رصد کنید.
        </p>
      </div>

      <div className="bg-[#1e293b] p-6 rounded-2xl border border-white/5 shadow-xl">
        <h3 className="text-lg font-black text-white mb-6">پرمصرف‌ترین فرایندها (رم)</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-right">
            <thead>
              <tr className="text-slate-500 text-xs font-black uppercase tracking-widest bg-black/20">
                <th className="py-3 px-4">نام</th>
                <th className="py-3 px-4">پورت</th>
                <th className="py-3 px-4">رم ٪</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {data?.topMemProcesses?.length > 0 ? (
                data.topMemProcesses.map((p: any, i: number) => (
                  <tr key={i} className="hover:bg-white/5">
                    <td className="py-3 px-4 text-sm font-bold text-white">{p.name}</td>
                    <td className="py-3 px-4 font-mono text-sm text-slate-400">{p.port}</td>
                    <td className="py-3 px-4 font-mono text-sm text-white">
                      {p.mem ? p.mem.toFixed(1) : '0.0'}٪
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={3} className="py-4 text-center text-slate-500">
                    داده‌ای برای فرایندها نیست
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function StatCard({ title, value, icon }: { title: string; value: string; icon: React.ReactNode }) {
  return (
    <div className="bg-[#1e293b] p-6 rounded-2xl border border-white/5 shadow-lg">
      <div className="flex items-center justify-between mb-4">
        <div className="p-3 bg-blue-600/10 rounded-xl text-blue-500">{icon}</div>
        <span className="text-xs font-black text-slate-500 uppercase">{title}</span>
      </div>
      <p className="text-2xl sm:text-3xl font-black text-white leading-tight break-words">{value}</p>
    </div>
  );
}
